import {usesSharedDesignSystem} from 'forge/utils/componentSystem';
import {useWorkspaceStyle} from '../WorkspaceStyleProvider.jsx';
import {Icon as UnifiedIcon} from 'forge/components';
import WorkspaceOutputState from '../WorkspaceOutputState.jsx';
import {readReportSection, rememberReportSection} from '../../services/workspaceSession.js';
import {normalizeCanonicalReportAssembly, inlineReportWorkspaceDescriptor} from '../../services/workspaceAdapters.js';
import {ConversationViewContext} from '../../context/ConversationViewContext.js';
// RichContent – renders assistant message content with syntax-highlighted code,
// Blueprint tables, Recharts charts, Mermaid diagrams, and inline markdown.
// Parsing and classification logic comes from the SDK's pluggable richContent module.

import React from 'react';
import { autoType, csvParse } from 'd3-dsv';
import CodeBlock from './CodeBlock.jsx';
import Mermaid from './Mermaid';
import {Button, Dialog, Spinner, Tooltip} from '@blueprintjs/core';
import { Table as BpTable, Column as BpColumn, Cell as BpCell, ColumnHeaderCell as BpColumnHeaderCell } from '@blueprintjs/table';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  AreaChart,
  Area,
  BarChart,
  Bar,
  ScatterChart,
  Scatter,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip as RcTooltip,
  Legend as RcLegend,
} from 'recharts';

// Import all parsing/rendering utilities from SDK
import {
  describeContent,
  normalizeChartSpec,
  buildChartSeries,
  renderMarkdownBlock,
  renderMarkdownCellHTML,
  describeFence,
} from 'agently-core-ui-sdk';
import { getFeedEntityAliasVersion, rewriteFeedEntityAliases, subscribeFeedEntityAliases } from '../../services/feedEntityAliases';
import { DashboardBlock, ReportRuntime, ForgeThemeBoundary, Icon as ForgeIcon, Button as ForgeButton, Typography, ReviewTable } from 'forge/components';
import { buildDraftReportExportRequest, compileInlineReport, materializeInlineReport, applyInlineReportTableSelections, applyInlineReportFilterValues } from 'forge/reporting';
import {
  buildStandaloneDashboardDocument,
  captureDashboardChartSvgs,
  downloadDashboardHtml,
} from 'forge/core';
import {
  FORGE_UI_FENCE,
  FORGE_DATA_FENCE,
  FORGE_REPORT_FENCE,
  applyForgeDataBlocks,
  assembleForgeReportEvents,
  createPlannerTableActionPayload,
  materializeForgeData,
  parseForgeFenceBody,
  rowsToCsv,
  validateForgeDataBlock,
  validateForgeUIBlock,
} from '../../services/forgeFenceContract.js';
import { isStreamDebugEnabled } from '../../services/debugFlags';
import { dispatchForgeUIAction } from '../../services/forgeUIActions.js';
import { getReportExportArtifact, getReportExportStatus, submitReportExportRequest } from '../../services/reportExportService.js';
import { emitReportUIEvent } from '../../services/reportEventService.js';
import { fetchDatasource } from '../lookups/client.js';

const DASHBOARD_BLOCK_KINDS = [
  'dashboard.summary',
  'dashboard.compare',
  'dashboard.kpiTable',
  'dashboard.filters',
  'dashboard.timeline',
  'dashboard.composition',
  'dashboard.dimensions',
  'dashboard.geoMap',
  'dashboard.messages',
  'dashboard.status',
  'dashboard.feed',
  'dashboard.table',
  'dashboard.report',
  'dashboard.detail',
  'dashboard.badges',
];

function isForgeUIFence(fence = {}) {
  return String(fence?.lang || '').trim().toLowerCase() === FORGE_UI_FENCE;
}

function isForgeDataFence(fence = {}) {
  return String(fence?.lang || '').trim().toLowerCase() === FORGE_DATA_FENCE;
}

function isForgeReportFence(fence = {}) {
  return String(fence?.lang || '').trim().toLowerCase() === FORGE_REPORT_FENCE;
}


function hasTrailingOpenForgeFence(content = '', lang = '') {
  const source = String(content || '');
  const normalizedLang = String(lang || '').trim().toLowerCase();
  if (!source || !normalizedLang) return false;
  const openPattern = new RegExp('```(?:' + normalizedLang + ')(?:\\r?\\n|(?=[\\[{]))[\\s\\S]*$', 'i');
  const closedPattern = new RegExp('```(?:' + normalizedLang + ')(?:\\r?\\n|(?=[\\[{]))[\\s\\S]*?```', 'ig');
  const matches = [...source.matchAll(closedPattern)];
  const lastClosedEnd = matches.length > 0 ? matches[matches.length - 1].index + matches[matches.length - 1][0].length : 0;
  const tail = source.slice(lastClosedEnd);
  return openPattern.test(tail);
}

function detectStreamingForgeFenceText(text = '') {
  const source = String(text || '');
  if (hasTrailingOpenForgeFence(source, FORGE_UI_FENCE)) return FORGE_UI_FENCE;
  if (hasTrailingOpenForgeFence(source, FORGE_DATA_FENCE)) return FORGE_DATA_FENCE;
  if (hasTrailingOpenForgeFence(source, FORGE_REPORT_FENCE)) return FORGE_REPORT_FENCE;
  return '';
}

function ForgeFenceLoading({ dataSourceCount = 0, blockCount = 0 }) {
  return (
    <div
      className="app-forge-fence-loading"
      role="status"
      aria-live="polite"
      aria-label="Building report"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 8,
        padding: '10px 12px',
        borderRadius: 12,
        border: "1px solid var(--app-border, #d8e1ee)",
        background: "var(--app-surface, #f7faff)",
        color: "var(--app-text-secondary, #48607a)",
        fontSize: 13,
        fontWeight: 600,
        margin: '6px 0'
      }}
    >
      <Spinner size={14} aria-hidden="true" />
      <span>Building report</span>
      {dataSourceCount > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <UnifiedIcon name="database"  />
          <span>{dataSourceCount} data source{dataSourceCount === 1 ? '' : 's'}</span>
        </>
      ) : null}
      {blockCount > 0 ? (
        <>
          <span aria-hidden="true">·</span>
          <UnifiedIcon name="layout-grid"  />
          <span>{blockCount} block{blockCount === 1 ? '' : 's'}</span>
        </>
      ) : null}
    </div>
  );
}

function titleizeDashboardKey(value = '') {
  return String(value || '')
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (match) => match.toUpperCase());
}

function createStaticSignal(value) {
  return {
    value,
    peek: () => value,
  };
}

function normalizeDashboardDataSources(dataSources = []) {
  return (Array.isArray(dataSources) ? dataSources : []).map((entry) => {
    if (!entry || typeof entry !== 'object') return entry;
    if (Array.isArray(entry.collection)) return entry;
    const csv = String(entry.csv || '').trim();
    if (!csv) return entry;
    try {
      return { ...entry, collection: csvParse(csv, autoType) };
    } catch (_) {
      return entry;
    }
  });
}

function aggregateDashboardMetric(collection = [], key = '') {
  const values = (Array.isArray(collection) ? collection : [])
    .map((row) => row?.[key])
    .filter((value) => value !== undefined && value !== null && value !== '');
  if (!values.length) return null;
  if (values.every((value) => typeof value === 'number')) {
    if (key === 'ctr' || key === 'vtr') {
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    }
    return values.reduce((sum, value) => sum + value, 0);
  }
  return values[0];
}

function inferMetricFormat(key = '', value) {
  const name = String(key || '').trim().toLowerCase();
  if (name === 'ctr' || name === 'vtr' || name.endsWith('_ctr') || name.endsWith('_vtr')) {
    return 'percent';
  }
  if (typeof value === 'number' && value > 0 && value < 1) {
    return 'percent';
  }
  return undefined;
}

const DEFAULT_DASHBOARD_PALETTE = ['#137cbd', '#0f9960', '#d9822b', '#8f3985', '#c23030'];

function normalizeMetricValue(value) {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry ?? '').trim()).filter(Boolean).join(', ');
  }
  return value;
}

function dashboardColumnKey(column) {
  if (typeof column === 'string') {
    return String(column).trim();
  }
  return String(column?.key || column?.field || column?.id || '').trim();
}

function dashboardSeriesKey(entry) {
  if (typeof entry === 'string') {
    return String(entry).trim();
  }
  return String(entry?.key || entry?.value || entry?.id || '').trim();
}

function resolveDashboardSelector(root, selector = '') {
  const path = String(selector || '').trim();
  if (!path) return undefined;
  const segments = path.split('.').filter(Boolean);
  let current = root;
  for (const segment of segments) {
    if (current == null) return undefined;
    if (Array.isArray(current) && /^\d+$/.test(segment)) {
      current = current[Number(segment)];
      continue;
    }
    current = current?.[segment];
  }
  return current;
}

function aggregateRowsByDimension(collection = [], dimension = '', metrics = []) {
  const grouped = new Map();
  for (const row of Array.isArray(collection) ? collection : []) {
    const groupValue = row?.[dimension];
    if (groupValue === undefined || groupValue === null || groupValue === '') {
      continue;
    }
    const key = String(groupValue);
    if (!grouped.has(key)) {
      grouped.set(key, { __count: 0 });
    }
    const bucket = grouped.get(key);
    bucket.__count += 1;
    for (const metric of metrics) {
      const value = row?.[metric];
      if (typeof value !== 'number') {
        if (bucket[metric] == null && value != null) {
          bucket[metric] = value;
        }
        continue;
      }
      if (metric === 'ctr' || metric === 'vtr') {
        bucket[metric] = (bucket[metric] || 0) + value;
      } else {
        bucket[metric] = (bucket[metric] || 0) + value;
      }
    }
  }
  const rows = [];
  for (const [groupValue, bucket] of grouped.entries()) {
    const row = { [dimension]: groupValue };
    for (const metric of metrics) {
      const value = bucket[metric];
      if (typeof value === 'number' && (metric === 'ctr' || metric === 'vtr') && bucket.__count > 0) {
        row[metric] = value / bucket.__count;
      } else {
        row[metric] = value ?? null;
      }
    }
    rows.push(row);
  }
  return rows;
}

export function normalizeDashboardPayload(payload) {
  if (!isDashboardPayload(payload)) return payload;
  const dataSources = normalizeDashboardDataSources(payload?.dataSources);
  const metrics = { ...(payload?.metrics || {}) };
  const normalizedBlocks = (Array.isArray(payload?.blocks) ? payload.blocks : []).map((block, index) => {
    const sourceID = block?.dataSourceRef || block?.dataSource;
    const source = dataSources.find((entry) => entry && (entry.id === sourceID || entry.name === sourceID)) || null;
    const collection = Array.isArray(source?.collection) ? source.collection : [];
    const keyBase = `block_${index}`;

    if (block?.kind === 'dashboard.summary' && Array.isArray(block.metrics) && collection.length) {
      if (block.metrics.some((metric) => typeof metric === 'object' && metric !== null)) {
        const target = {};
        const normalizedMetrics = [];
        for (const metric of block.metrics) {
          if (!metric || typeof metric !== 'object') continue;
          const id = String(metric.id || metric.field || metric.metricKey || metric.key || metric.label || '').trim();
          if (!id) continue;
          const selector = String(metric.selector || '').trim();
          const rawValue = selector ? resolveDashboardSelector(collection, selector) : aggregateDashboardMetric(collection, id);
          target[id] = normalizeMetricValue(rawValue ?? null);
          normalizedMetrics.push({
            ...metric,
            id,
            selector: `${keyBase}.${id}`,
            label: String(metric.label || '').trim() || titleizeDashboardKey(id),
            format: metric.format || inferMetricFormat(id, target[id]),
          });
        }
        if (normalizedMetrics.length > 0) {
          metrics[keyBase] = target;
          return {
            ...block,
            metrics: normalizedMetrics,
          };
        }
      }
      const target = {};
      for (const metric of block.metrics) {
        if (typeof metric !== 'string') continue;
        target[metric] = aggregateDashboardMetric(collection, metric);
      }
      metrics[keyBase] = target;
      return {
        ...block,
        metrics: Object.keys(target).map((metric) => ({
          id: metric,
          label: metric.toUpperCase(),
          selector: `${keyBase}.${metric}`,
          format: inferMetricFormat(metric, target[metric]),
        })),
      };
    }

    if (block?.kind === 'dashboard.summary' && Array.isArray(block.items)) {
      const target = {};
      const itemLabels = {};
      const itemFormats = {};
      const sourceRow = collection[0] || null;
      for (const item of block.items) {
        const metricKey = String(item?.metricKey || item?.id || item?.label || '').trim();
        if (!metricKey) continue;
        const valueField = String(item?.valueField || item?.field || '').trim();
        const rawValue = valueField && sourceRow ? sourceRow?.[valueField] : item?.value;
        target[metricKey] = normalizeMetricValue(rawValue ?? null);
        const label = String(item?.label || '').trim();
        if (label) itemLabels[metricKey] = label;
        if (String(item?.format || '').trim()) itemFormats[metricKey] = String(item.format).trim();
      }
      metrics[keyBase] = target;
      return {
        ...block,
        metrics: Object.keys(target).map((metric) => ({
          id: metric,
          label: itemLabels[metric] || titleizeDashboardKey(metric),
          selector: `${keyBase}.${metric}`,
          format: itemFormats[metric] || inferMetricFormat(metric, target[metric]),
        })),
      };
    }

    if (block?.kind === 'dashboard.kpiTable' && Array.isArray(block.columns)) {
      const columnKeys = block.columns.map(dashboardColumnKey).filter(Boolean);
      if (Array.isArray(block.rows)) {
        return {
          ...block,
          columns: columnKeys,
          rows: block.rows.map((row) =>
            Array.isArray(row) ? row : columnKeys.map((column) => row?.[column])
          ),
        };
      }
      if (!collection.length) {
        return {
          ...block,
          columns: columnKeys,
        };
      }
      return {
        ...block,
        columns: columnKeys,
        rows: collection.map((row) => columnKeys.map((column) => row?.[column])),
      };
    }

    if (block?.kind === 'dashboard.kpiTable' && !Array.isArray(block.columns)) {
      const inferredColumns = Array.isArray(block.rows) && block.rows.length > 0
        ? Object.keys(block.rows[0] || {})
        : collection.length > 0
          ? (() => {
              if (collection.every((row) => row && typeof row === 'object' && ('label' in row) && ('value' in row))) {
                return ['label', 'value'];
              }
              return Object.keys(collection[0] || {});
            })()
          : [];
      const columnKeys = inferredColumns.filter(Boolean);
      if (!columnKeys.length) {
        return block;
      }
      const sourceRows = Array.isArray(block.rows) && block.rows.length > 0 ? block.rows : collection;
      return {
        ...block,
        columns: columnKeys,
        rows: sourceRows.map((row) =>
          Array.isArray(row) ? row : columnKeys.map((column) => row?.[column])
        ),
      };
    }

    if (block?.kind === 'dashboard.compare' && Array.isArray(block.metrics) && collection.length) {
      const compareMetrics = {};
      const compareItems = [];
      const rowField = block.groupBy || block.dimension || 'order';
      const rows = Array.isArray(block.rows) && block.rows.length > 0
        ? block.rows
        : Array.from(new Set(collection.map((row) => row?.[rowField]).filter((value) => value !== undefined && value !== null))).slice(0, 2);
      if (rows.length < 2) {
        return block;
      }
      const aggregatedRows = aggregateRowsByDimension(collection, rowField, block.metrics);
      for (const metric of block.metrics) {
        const currentRow = aggregatedRows.find((row) => String(row?.[rowField]) === String(rows[0]));
        const previousRow = aggregatedRows.find((row) => String(row?.[rowField]) === String(rows[1]));
        compareMetrics[metric] = {
          current: currentRow?.[metric] ?? null,
          previous: previousRow?.[metric] ?? null,
        };
        compareItems.push({
          id: metric,
          label: titleizeDashboardKey(metric),
          current: `${keyBase}.${metric}.current`,
          previous: `${keyBase}.${metric}.previous`,
          currentLabel: String(rows[0] ?? '').trim(),
          previousLabel: String(rows[1] ?? '').trim(),
          deltaLabel: String(rows[1] ?? '').trim() ? `vs ${String(rows[1]).trim()}` : 'vs previous',
          format: metric === 'ctr' || metric === 'vtr' ? 'percent' : undefined,
        });
      }
      metrics[keyBase] = compareMetrics;
      return {
        ...block,
        groupBy: rowField,
        items: compareItems,
      };
    }

    if (block?.kind === 'dashboard.compare' && Array.isArray(block.items) && collection.length) {
      const compareMetrics = {};
      const compareItems = [];
      for (const item of block.items) {
        const id = String(item?.id || item?.label || '').trim();
        if (!id) continue;
        const currentValue = typeof item?.current === 'string'
          ? resolveDashboardSelector(collection, item.current)
          : item?.current;
        const previousValue = typeof item?.previous === 'string'
          ? resolveDashboardSelector(collection, item.previous)
          : item?.previous;
        compareMetrics[id] = {
          current: currentValue ?? null,
          previous: previousValue ?? null,
        };
        compareItems.push({
          ...item,
          id,
          current: `${keyBase}.${id}.current`,
          previous: `${keyBase}.${id}.previous`,
          deltaLabel: item?.deltaLabel || 'vs previous',
        });
      }
      if (compareItems.length > 0) {
        metrics[keyBase] = compareMetrics;
        return {
          ...block,
          items: compareItems,
        };
      }
    }

    if (block?.kind === 'dashboard.dimensions' && collection.length) {
      const dimensionField = dashboardColumnKey(block.dimension || block.groupBy || block.seriesColumn || 'dimension');
      const metricsSpec = (Array.isArray(block.metrics) ? block.metrics : [])
        .map((metric) => {
          if (typeof metric === 'string') {
            return { key: metric, label: titleizeDashboardKey(metric), format: inferMetricFormat(metric, collection?.[0]?.[metric]) };
          }
          const key = String(metric?.key || metric?.field || metric?.id || metric?.metricKey || metric?.label || '').trim();
          if (!key) return null;
          return {
            ...metric,
            key,
            label: String(metric?.label || '').trim() || titleizeDashboardKey(key),
            format: metric?.format || inferMetricFormat(key, collection?.[0]?.[key]),
          };
        })
        .filter(Boolean);
      return {
        ...block,
        dimension: {
          ...(block.dimension || {}),
          key: dimensionField,
          field: dimensionField,
          label: String(block?.dimension?.label || '').trim() || titleizeDashboardKey(dimensionField),
        },
        metric: metricsSpec[0] || block.metric || {},
        metrics: metricsSpec,
      };
    }

    if (block?.kind === 'dashboard.timeline' && !block.chart && sourceID) {
      const chartType = String(block.chartType || 'line').trim().toLowerCase() || 'line';
      if (block.timeColumn && block.seriesColumn && block.valueColumn && collection.length) {
        const transformedCollection = collection.map((row) => ({
          ...row,
          series: [row?.[block.groupBy], row?.[block.seriesColumn]].filter(Boolean).join(' · '),
        }));
        return {
          ...block,
          dataSourceRef: sourceID,
          __collection: transformedCollection,
          chart: {
            type: chartType,
            xAxis: {
              dataKey: block.timeColumn,
              label: titleizeDashboardKey(block.timeColumn),
              tickFormat: 'MM/dd',
            },
            yAxis: {
              label: titleizeDashboardKey(block.valueColumn),
            },
            cartesianGrid: {
              strokeDasharray: '3 3',
            },
            series: {
              nameKey: 'series',
              valueKey: block.valueColumn,
              values: [{ label: titleizeDashboardKey(block.valueColumn), name: titleizeDashboardKey(block.valueColumn), value: block.valueColumn }],
              palette: DEFAULT_DASHBOARD_PALETTE,
            },
          },
        };
      }
      const timelineMetricSeries = Array.isArray(block.metrics)
        ? block.metrics
            .map((metric) => {
              if (typeof metric === 'string') return metric;
              if (!metric || typeof metric !== 'object') return '';
              return metric.key || metric.field || metric.value || '';
            })
            .map(dashboardSeriesKey)
            .filter(Boolean)
        : [];
      const rawSeries = Array.isArray(block.series)
        ? block.series
        : (timelineMetricSeries.length > 0
            ? timelineMetricSeries
            : (block.valueColumn ? [block.valueColumn] : ['value']));
      const seriesValues = rawSeries
        .map(dashboardSeriesKey)
        .filter(Boolean);
      const dateKey = block.dateField || block.timeColumn || block.timeKey || 'date';
      const splitKey = block.groupBy || block.seriesColumn || 'split';
      const valueKey = block.valueColumn || 'value';
      const isLongFormSplitSeries = collection.length > 0
        && (block.dateField || block.timeColumn || block.timeKey)
        && !block.groupBy
        && !block.seriesColumn
        && seriesValues.length > 0
        && collection.some((row) => row?.[splitKey] != null)
        && collection.some((row) => row?.[valueKey] != null)
        && collection.some((row) => seriesValues.includes(dashboardSeriesKey(row?.[splitKey])));
      if (isLongFormSplitSeries) {
        const transformedCollection = collection
          .filter((row) => seriesValues.includes(dashboardSeriesKey(row?.[splitKey])))
          .map((row) => ({
            [dateKey]: row?.[dateKey],
            series: titleizeDashboardKey(dashboardSeriesKey(row?.[splitKey])),
            value: row?.[valueKey],
          }));
        return {
          ...block,
          dataSourceRef: sourceID,
          __collection: transformedCollection,
          chart: {
            type: chartType,
            xAxis: {
              dataKey: dateKey,
              label: titleizeDashboardKey(dateKey),
              tickFormat: 'MM/dd',
            },
            yAxis: {
              label: titleizeDashboardKey(valueKey),
            },
            cartesianGrid: {
              strokeDasharray: '3 3',
            },
            series: {
              nameKey: 'series',
              valueKey: 'value',
              values: seriesValues.map((entry) => ({ label: titleizeDashboardKey(entry), name: titleizeDashboardKey(entry), value: entry })),
              palette: DEFAULT_DASHBOARD_PALETTE,
            },
          },
        };
      }
      if ((block.dateField || block.timeColumn || block.timeKey) && seriesValues.length > 0 && !block.groupBy && !block.seriesColumn) {
        const transformedCollection = collection.flatMap((row) =>
          seriesValues.map((entry) => ({
            [dateKey]: row?.[dateKey],
            series: titleizeDashboardKey(entry),
            value: row?.[entry],
          }))
        );
        return {
          ...block,
          dataSourceRef: sourceID,
          __collection: transformedCollection,
          chart: {
            type: chartType,
            xAxis: {
              dataKey: dateKey,
              label: titleizeDashboardKey(dateKey),
              tickFormat: 'MM/dd',
            },
            yAxis: {
              label: titleizeDashboardKey(seriesValues[0] || 'value'),
            },
            cartesianGrid: {
              strokeDasharray: '3 3',
            },
            series: {
              nameKey: 'series',
              valueKey: 'value',
              values: seriesValues.map((entry) => ({ label: titleizeDashboardKey(entry), name: titleizeDashboardKey(entry), value: entry })),
              palette: DEFAULT_DASHBOARD_PALETTE,
            },
          },
        };
      }
      return {
        ...block,
        dataSourceRef: sourceID,
        mapping: {
          dateColumn: block.dateField || block.timeColumn || block.timeKey || 'date',
          seriesColumns: [block.groupBy || block.seriesColumn || 'order', ...seriesValues],
        },
        chart: {
          type: chartType,
          xAxis: {
            dataKey: block.dateField || block.timeColumn || block.timeKey || 'date',
            label: titleizeDashboardKey(block.dateField || block.timeColumn || block.timeKey || 'date'),
            tickFormat: 'MM/dd',
          },
          yAxis: {
            label: titleizeDashboardKey(seriesValues[0] || 'value'),
          },
          cartesianGrid: {
            strokeDasharray: '3 3',
          },
          series: {
            nameKey: block.groupBy || block.seriesColumn || 'order',
            valueKey: seriesValues[0] || 'value',
            values: seriesValues.map((entry) => ({ label: titleizeDashboardKey(entry), name: titleizeDashboardKey(entry), value: entry })),
            palette: DEFAULT_DASHBOARD_PALETTE,
          },
        },
      };
    }

    if (block?.kind === 'dashboard.timeline' && block?.chart && Array.isArray(block.chart.series) && sourceID) {
      const chartType = String(block.chart.type || block.chart.chartType || block.chartType || 'line').trim().toLowerCase() || 'line';
      const dateKey = block.chart.xField || block.dateField || block.timeColumn || block.timeKey || 'date';
      const seriesDefs = block.chart.series
        .map((entry) => {
          const value = entry?.yField || entry?.field || entry?.value || entry?.key;
          if (!value) return null;
          return {
            label: entry?.label || entry?.name || titleizeDashboardKey(value),
            name: entry?.name || entry?.label || titleizeDashboardKey(value),
            value,
            type: entry?.kind || entry?.type || chartType,
            format: entry?.format || inferMetricFormat(value, collection?.[0]?.[value]),
            axis: entry?.axis || 'left',
            color: entry?.color,
          };
        })
        .filter(Boolean);
      const transformedCollection = collection.flatMap((row) =>
        seriesDefs.map((entry) => ({
          [dateKey]: row?.[dateKey],
          series: entry.label,
          value: row?.[entry.value],
        }))
      );
      return {
        ...block,
        dataSourceRef: sourceID,
        __collection: transformedCollection,
        chart: {
          type: chartType,
          xAxis: {
            dataKey: dateKey,
            label: titleizeDashboardKey(dateKey),
            tickFormat: block.chart.tickFormat || 'MM/dd',
          },
          yAxis: {
            label: titleizeDashboardKey(seriesDefs[0]?.value || 'value'),
          },
          cartesianGrid: {
            strokeDasharray: '3 3',
          },
          series: {
            nameKey: 'series',
            valueKey: 'value',
            values: seriesDefs,
            palette: block.chart.palette || DEFAULT_DASHBOARD_PALETTE,
          },
        },
      };
    }

    if (block?.kind === 'dashboard.timeline' && block?.chart && !Array.isArray(block.chart.series) && sourceID) {
      const chartType = String(block.chart.type || block.chart.kind || block.chart.chartType || block.chartType || 'line').trim().toLowerCase() || 'line';
      const xKey = block.chart.xField || block.dateField || block.timeColumn || block.timeKey || 'date';
      const yKey = block.chart.yField || block.chart.valueField || block.valueColumn || 'value';
      const splitKey = block.chart.seriesField || block.groupBy || block.seriesColumn || '';
      const hasSplitSeries = splitKey && collection.some((row) => row?.[splitKey] != null);

      if (hasSplitSeries) {
        const transformedCollection = collection.map((row) => ({
          [xKey]: row?.[xKey],
          series: titleizeDashboardKey(String(row?.[splitKey] ?? 'value')),
          value: row?.[yKey],
        }));
        const values = Array.from(new Set(
          transformedCollection
            .map((row) => row?.series)
            .filter(Boolean)
        )).map((label) => ({
          label,
          name: label,
          value: label,
          format: block.chart.format || inferMetricFormat(yKey, collection?.[0]?.[yKey]),
        }));
        return {
          ...block,
          dataSourceRef: sourceID,
          __collection: transformedCollection,
          chart: {
            type: chartType,
            xAxis: {
              dataKey: xKey,
              label: titleizeDashboardKey(xKey),
              tickFormat: block.chart.tickFormat,
            },
            yAxis: {
              label: titleizeDashboardKey(yKey),
            },
            cartesianGrid: {
              strokeDasharray: '3 3',
            },
            series: {
              nameKey: 'series',
              valueKey: 'value',
              values,
              palette: block.chart.palette || DEFAULT_DASHBOARD_PALETTE,
            },
          },
        };
      }

      return {
        ...block,
        dataSourceRef: sourceID,
        chart: {
          type: chartType,
          xAxis: {
            dataKey: xKey,
            label: titleizeDashboardKey(xKey),
            tickFormat: block.chart.tickFormat,
          },
          yAxis: {
            label: titleizeDashboardKey(yKey),
          },
          cartesianGrid: {
            strokeDasharray: '3 3',
          },
          series: {
            nameKey: xKey,
            valueKey: yKey,
            values: [{
              label: block.chart.label || titleizeDashboardKey(yKey),
              value: yKey,
              format: block.chart.format || inferMetricFormat(yKey, collection?.[0]?.[yKey]),
            }],
            palette: block.chart.palette || DEFAULT_DASHBOARD_PALETTE,
          },
        },
      };
    }

    if (block?.kind === 'dashboard.messages' && Array.isArray(block.messages) && !Array.isArray(block.items)) {
      return {
        ...block,
        items: block.messages.map((message, messageIndex) => {
          if (typeof message === 'string') {
            return { severity: 'info', title: `Note ${messageIndex + 1}`, body: message };
          }
          return {
            severity: message?.severity || message?.type || 'info',
            title: message?.title || `Note ${messageIndex + 1}`,
            body: message?.body || message?.text || '',
          };
        }),
      };
    }

    return block;
  });

  return {
    ...payload,
    metrics,
    dataSources,
    blocks: normalizedBlocks,
  };
}

function isDashboardPayload(value) {
  if (!value || typeof value !== 'object') return false;
  const blocks = Array.isArray(value.blocks) ? value.blocks : [];
  if (!blocks.length) return false;
  return blocks.some((block) => DASHBOARD_BLOCK_KINDS.includes(String(block?.kind || '').trim()));
}

function sanitizeForgeScopeSegment(value = '') {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function resolveForgeScope(payload = {}, messageId = '') {
  const explicit = sanitizeForgeScopeSegment(payload?.scope || payload?.dashboardScope || '');
  if (explicit) return `scope:${explicit}`;
  const message = sanitizeForgeScopeSegment(messageId || '');
  if (message) return `msg:${message}`;
  return 'msg:unknown';
}

function scopedForgeDashboardKey(scopeKey = '') {
  return `forge-ui:${scopeKey || 'msg:unknown'}`;
}

function scopedForgeDataSourceId(scopeKey = '', localId = '') {
  const normalized = sanitizeForgeScopeSegment(localId || '');
  return `${scopedForgeDashboardKey(scopeKey)}:ds:${normalized || 'data'}`;
}

export function scopeForgeDashboardPayload(payload = {}, dataBlocks = [], messageId = '') {
  const scopeKey = resolveForgeScope(payload, messageId);
  const dashboardKey = scopedForgeDashboardKey(scopeKey);
  const scopedDataBlocks = [];
  const dataSourceIdMap = new Map();

  for (const rawBlock of Array.isArray(dataBlocks) ? dataBlocks : []) {
    const normalized = validateForgeDataBlock(rawBlock);
    const localId = String(normalized.id || '').trim();
    const scopedId = scopedForgeDataSourceId(scopeKey, localId);
    dataSourceIdMap.set(localId, scopedId);
    scopedDataBlocks.push({
      ...normalized,
      id: scopedId,
      scope: normalized.scope || payload?.scope || payload?.dashboardScope || undefined,
    });
  }

  const ui = validateForgeUIBlock(payload);
  const scopedBlocks = (Array.isArray(ui.blocks) ? ui.blocks : []).map((block) => {
    const localRef = String(block?.dataSourceRef || block?.dataSource || '').trim();
    const scopedRef = localRef ? (dataSourceIdMap.get(localRef) || scopedForgeDataSourceId(scopeKey, localRef)) : '';
    return {
      ...block,
      scope: block?.scope || ui.scope || ui.dashboardScope || undefined,
      dataSourceRef: scopedRef || block?.dataSourceRef,
      dataSource: scopedRef || block?.dataSource,
    };
  });

  return {
    scopeKey,
    dashboardKey,
    scopedDataBlocks,
    scopedPayload: {
      ...ui,
      scope: ui.scope || ui.dashboardScope || undefined,
      dashboardScope: ui.dashboardScope || ui.scope || undefined,
      blocks: scopedBlocks,
    },
  };
}

function buildForgeDataSources(store = {}) {
  return Object.values(store).map((entry) => ({
    id: entry?.id,
    name: entry?.id,
    collection: Array.isArray(entry?.rows) ? entry.rows : [],
  }));
}

function buildForgeDashboardContext(payload, dataStore, block, dashboardKey) {
  const sourceID = block?.dataSourceRef || block?.dataSource;
  const source = sourceID ? dataStore?.[sourceID] : null;
  const collection = Array.isArray(block?.__collection)
    ? block.__collection
    : Array.isArray(source?.rows) ? source.rows : [];
  return {
    dashboardKey,
    identity: { windowId: dashboardKey, dashboardKey },
    locale: 'en-US',
    signals: {
      metrics: createStaticSignal(payload?.metrics || {}),
      collection: createStaticSignal(collection),
      control: createStaticSignal({}),
      selection: createStaticSignal({}),
    },
    handlers: {
      dataSource: {
        setSelected: () => {},
        getSelection: () => ({ selected: null }),
      },
    },
  };
}

// buildForgeExportContext produces a forge-compatible context shape that
// resolves any dataSourceRef via `.Context(dsRef)`. The forge dashboard export
// pipeline (buildDashboardExportModel) calls this to look up per-block data.
function buildForgeExportContext(payload, dataStore, dashboardKey) {
  const resolve = (dsRef) => {
    const source = dsRef ? dataStore?.[dsRef] : null;
    const collection = Array.isArray(source?.rows) ? source.rows : [];
    const metrics = payload?.metrics || {};
    return {
      dashboardKey,
      identity: { windowId: dashboardKey, dataSourceRef: dsRef || null, dashboardKey },
      locale: 'en-US',
      dashboardFilters: {},
      dashboardSelection: {},
      signals: {
        metrics: createStaticSignal(metrics),
        collection: createStaticSignal(collection),
        control: createStaticSignal({}),
        selection: createStaticSignal({}),
      },
      Context(nextDsRef) {
        return resolve(nextDsRef || dsRef);
      },
    };
  };
  return resolve(null);
}

function sanitizeDownloadFilename(title = '') {
  const base = String(title || 'dashboard')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'dashboard'}.html`;
}

function PlannerTableBlock({ ui, block, dataStore }) {
  const sourceID = String(block?.dataSourceRef || '').trim();
  const source = sourceID ? dataStore?.[sourceID] : null;
  const originalRows = React.useMemo(
    () => (Array.isArray(source?.rows) ? source.rows : []).map((row) => ({ ...row })),
    [source]
  );
  const [rows, setRows] = React.useState(originalRows);

  React.useEffect(() => {
    setRows(originalRows);
  }, [originalRows]);

  const selectionField = String(block?.selection?.field || 'selected').trim() || 'selected';
  const dispatchAction = (action = null) => {
    const actionPayload = createPlannerTableActionPayload(ui, block, action, rows, originalRows);
    const callback = actionPayload.callback || {};
    const eventName = String(actionPayload.eventName || callback?.eventName || 'planner_table_submit').trim() || 'planner_table_submit';
    const detail = {
      ...actionPayload,
      callback,
      eventName,
    };
    dispatchForgeUIAction(detail);
  };

  const handleSubmit = () => dispatchAction(block?.actions?.[0] || null);
  const handlePreview = () => dispatchAction(block?.actions?.[1] || null);

  const downloadCsv = () => {
    if (typeof window === 'undefined') return;
    const csv = rowsToCsv(rows, block?.columns || []);
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${String(block?.id || 'planner-table').trim() || 'planner-table'}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return <ReviewTable id={String(block?.id || 'planner-table')} title={block?.title || 'Planner table'}
    description={block?.subtitle} rows={rows} originalRows={originalRows} columns={block?.columns || []}
    selectionField={selectionField} selectionLabelFields={block?.selection?.labelFields} onRowsChange={setRows} onDownload={downloadCsv}
    actions={Array.isArray(block?.actions) && block.actions.length ? <>
      {block.actions[1] ? <ForgeButton variant="secondary" size="compact" onClick={handlePreview}
        id={`preview-${block.id}`} data-forge-preview={block.id}>{block.actions[1].label || 'Preview'}</ForgeButton> : null}
      <ForgeButton variant="primary" size="compact" onClick={handleSubmit} id={`submit-${block.id}`}
        data-forge-submit={block.id}>{block.actions[0]?.label || 'Submit'}</ForgeButton>
    </> : null}/>;
}

// ForgeRenderErrorBoundary isolates a forge-ui fence render failure so a single
// malformed block can't crash the whole chat transcript. It shows a friendly
// inline message and logs details to the console for debugging.
class ForgeRenderErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.warn('forge-ui render failed', error?.message || error, info);
    this.props.onError?.(error);
  }
  render() {
    if (this.state.error) {
      if (this.props.fallback) return this.props.fallback;
      const msg = this.state.error?.message || String(this.state.error);
      return (
        <div
          role="note"
          style={{
            padding: '10px 12px',
            borderRadius: 8,
            border: "1px solid var(--app-border, #f5c542)",
            background: "var(--app-surface-soft, #fff5d6)",
            color: "var(--agently-theme-status-warning-foreground, #8a5d00)",
            fontSize: 13,
            lineHeight: 1.45,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 2 }}>
            Component cannot be loaded
          </div>
          <div style={{ fontSize: 12 }}>
            The assistant generated a dashboard payload that couldn't be rendered
            ({msg || 'unknown error'}). This usually means a required field is
            missing. The rest of the message is still shown below.
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function ForgeUIFenceInner({ payload, dataBlocks = [], messageId = '', context = null }) {
  const scoped = React.useMemo(
    () => scopeForgeDashboardPayload(payload, dataBlocks, messageId),
    [payload, dataBlocks, messageId]
  );
  const ui = scoped.scopedPayload;
  const dataStore = React.useMemo(() => applyForgeDataBlocks(scoped.scopedDataBlocks), [scoped.scopedDataBlocks]);
  const forgePayload = React.useMemo(() => ({
    title: ui.title,
    subtitle: ui.subtitle,
    dataSources: buildForgeDataSources(dataStore),
    blocks: ui.blocks,
  }), [ui, dataStore]);
  const dashboardKey = scoped.dashboardKey;
  const rootRef = React.useRef(null);
  const [exportError, setExportError] = React.useState(null);

  React.useEffect(() => {
    if (!isStreamDebugEnabled()) return;
    try {
      console.log('[forge-presentation]', {
        ts: new Date().toISOString(),
        messageId: String(messageId || '').trim(),
        dashboardKey,
        title: ui?.title || '',
        blockCount: Array.isArray(ui?.blocks) ? ui.blocks.length : 0,
        dataSources: Object.values(dataStore || {}).map((entry) => ({
          id: entry?.id,
          format: entry?.format,
          mode: entry?.mode,
          rowCount: Array.isArray(entry?.rows) ? entry.rows.length : -1,
          sample: Array.isArray(entry?.rows) ? entry.rows.slice(0, 2) : entry?.rows,
        })),
        blocks: (Array.isArray(ui?.blocks) ? ui.blocks : []).map((block) => {
          const ref = String(block?.dataSourceRef || block?.dataSource || '').trim();
          const ds = ref ? dataStore?.[ref] : null;
          return {
            id: block?.id,
            kind: block?.kind,
            title: block?.title,
            dataSourceRef: ref,
            chartType: block?.chartType || block?.chart?.type || '',
            series: block?.series || block?.chart?.series || null,
            dateField: block?.dateField || block?.timeColumn || block?.chart?.xAxis?.dataKey || '',
            rowCount: Array.isArray(ds?.rows) ? ds.rows.length : -1,
            sample: Array.isArray(ds?.rows) ? ds.rows.slice(0, 2) : null,
          };
        }),
      });
    } catch (_) {}
  }, [dashboardKey, dataStore, messageId, ui]);

  // Conversational result widgets have no legacy dashboard HTML export.
  const hasExportableBlocks = ui.blocks.some((block) => !['dashboard.reportRuntime', 'dashboard.guidedResult'].includes(String(block?.kind || '').trim()));

  const handleDownload = React.useCallback(() => {
    setExportError(null);
    try {
      const normalizedPayload = normalizeDashboardPayload(forgePayload);
      const containerRoot = {
        kind: 'dashboard',
        id: `forge-ui-${Date.now()}`,
        title: ui.title || 'Dashboard',
        subtitle: ui.subtitle || '',
        containers: (normalizedPayload.blocks || []).map((b, idx) => ({
          ...b,
          id: b?.id || `block-${idx + 1}`,
        })),
      };
      const exportContext = buildForgeExportContext(normalizedPayload, dataStore, dashboardKey);
      const chartSvgs = rootRef.current ? captureDashboardChartSvgs(rootRef.current) : {};
      const { html } = buildStandaloneDashboardDocument({
        container: containerRoot,
        context: exportContext,
        rootElement: rootRef.current,
        chartSvgs,
        title: ui.title || 'Dashboard',
        subtitle: ui.subtitle || '',
      });
      downloadDashboardHtml({ html, filename: sanitizeDownloadFilename(ui.title) });
    } catch (e) {
      // eslint-disable-next-line no-console
      console.warn('dashboard export failed', e);
      setExportError(e?.message || 'Export failed — see console');
    }
  }, [forgePayload, dataStore, ui.title, ui.subtitle]);

  return (
    <div
      ref={rootRef}
      className="app-rich-dashboard"
      style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      {ui.title || ui.subtitle || hasExportableBlocks ? <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 auto', minWidth: 0 }}>
          {ui.title ? <div className="app-rich-chart-title">{ui.title}</div> : null}
          {ui.subtitle ? <div style={{ fontSize: 12, color: 'var(--dark-gray3)' }}>{ui.subtitle}</div> : null}
        </div>
        {hasExportableBlocks ? (
          <Tooltip content="Download as standalone HTML (styling preserved)" placement="bottom-end">
            <Button
              icon={<UnifiedIcon name="download"/>}
              small
              minimal
              onClick={handleDownload}
              aria-label="Download dashboard as HTML"
            >
              Download
            </Button>
          </Tooltip>
        ) : null}
      </div> : null}
      {exportError ? (
        <div style={{ fontSize: 12, color: "var(--agently-theme-status-danger-foreground, #a82a2a)" }}>
          {exportError}
        </div>
      ) : null}
      {ui.blocks.map((block, index) => {
        const kind = String(block?.kind || '').trim();
        if (kind.startsWith('dashboard.')) {
          try {
            const normalizedPayload = normalizeDashboardPayload(forgePayload);
            const normalizedBlock = normalizedPayload.blocks[index] || block;
            const renderedBlock = (
              <DashboardBlock
                key={String(block?.id || `${block?.kind || 'dashboard'}-${index}`)}
                container={normalizedBlock}
                context={buildForgeDashboardContext(normalizedPayload, dataStore, normalizedBlock, dashboardKey)}
                isActive={true}
                onAction={context ? async (action) => {
                  const {submitMessage} = await import('../../services/chatService.js');
                  return submitMessage({context, message:action.prompt});
                } : undefined}
              />
            );
            return kind === 'dashboard.guidedResult' ? <ForgeThemeBoundary key={String(block?.id || `guided-result-${index}`)} presentation="document" windowKey={`inline-guided-result-${messageId}-${index}`}>{renderedBlock}</ForgeThemeBoundary> : renderedBlock;
          } catch (e) {
            // eslint-disable-next-line no-console
            console.warn('dashboard block render prep failed', kind, e);
            return (
              <div key={String(block?.id || index)} style={{ color: "var(--agently-theme-status-warning-foreground, #8a5d00)", fontSize: 12 }}>
                Skipped block “{kind}”: {e?.message || 'render error'}
              </div>
            );
          }
        }
        if (kind === 'planner.table') {
          return <PlannerTableBlock key={String(block?.id || index)} ui={ui} block={block} dataStore={dataStore} />;
        }
        return (
          <div key={String(block?.id || index)} style={{ color: 'var(--dark-gray3)', fontSize: 13 }}>
            Unsupported forge-ui block kind: {kind}
          </div>
        );
      })}
    </div>
  );
}

function ForgeUIFence({ payload, dataBlocks = [], messageId = '', context = null }) {
  return (
    <ForgeRenderErrorBoundary>
      <ForgeUIFenceInner payload={payload} dataBlocks={dataBlocks} messageId={messageId} context={context} />
    </ForgeRenderErrorBoundary>
  );
}

export function inlineReportRuntimeKey(assembly = {}) {
  return `report-runtime-${assembly?.scope || 'message'}-${assembly?.id || 'inlineReport'}-${assembly?.resetVersion || 0}`;
}

function inlineReportScopeValues(reportSpec = {}) {
  return Object.fromEntries((Array.isArray(reportSpec?.scope?.params) ? reportSpec.scope.params : [])
    .map((entry) => [String(entry?.id || '').trim(), entry?.value])
    .filter(([id, value]) => id && value !== undefined));
}

export function buildInlineReportEventDetail({ assembly = {}, compiled = {}, conversationId = '', messageId = '', extra = {} } = {}) {
  const scope = String(assembly?.scope || 'message').trim() || 'message';
  const reportId = String(assembly?.id || 'inlineReport').trim() || 'inlineReport';
  const title = String(compiled?.reportDocument?.title || assembly?.source?.title || 'Inline report').trim() || 'Inline report';
  const normalizedConversationId = String(conversationId || '').trim();
  const normalizedMessageId = String(messageId || '').trim();
  return {
    sourceKind: 'inline',
    reportId,
    reportName: title,
    reportInstanceKey: [normalizedConversationId, normalizedMessageId, scope, reportId].filter(Boolean).join(':'),
    requestId: reportId,
    revision: Number(assembly?.sequence || 0),
    scope: {
      id: scope,
      values: inlineReportScopeValues(compiled?.reportSpec),
    },
    ...extra,
  };
}

export function resolveInlineReportExportTargetURL(result = {}, artifact = {}) {
  return String(
    result?.targetUrl
    || result?.artifactUrl
    || artifact?.sourceURL
    || artifact?.artifactRef
    || ''
  ).trim();
}

const INLINE_EXPORT_TERMINAL_STATES = new Set(['succeeded', 'failed', 'cancelled', 'canceled']);

function withReportExportConversation(args = {}, conversationId = '') {
  const normalizedConversationId = String(conversationId || '').trim();
  return normalizedConversationId ? { ...args, conversationId: normalizedConversationId } : args;
}

export async function waitForInlineReportExport(initialJob = {}, {
  getStatus = getReportExportStatus,
  delay = (milliseconds) => new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds)),
  intervalMs = 750,
  maxAttempts = 40,
  conversationId = '',
} = {}) {
  let job = initialJob && typeof initialJob === 'object' && !Array.isArray(initialJob) ? initialJob : {};
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const status = String(job?.status || '').trim().toLowerCase();
    if ((status === 'succeeded' && String(job?.artifactId || '').trim()) || INLINE_EXPORT_TERMINAL_STATES.has(status)) {
      return job;
    }
    const jobId = String(job?.jobId || '').trim();
    if (!jobId || typeof getStatus !== 'function') return job;
    if (attempt > 0 || intervalMs > 0) await delay(intervalMs);
    job = await getStatus(withReportExportConversation({ jobId }, conversationId));
  }
  const status = String(job?.status || '').trim().toLowerCase();
  if (!INLINE_EXPORT_TERMINAL_STATES.has(status)) {
    throw new Error(`PDF export is still ${status || 'pending'} (job ${String(job?.jobId || '').trim()}). No artifact is available yet.`);
  }
  return job;
}

export function createInlineReportArtifactDownload(artifact = {}, {
  filename = 'inline-report.pdf',
  urlRef = typeof URL === 'undefined' ? null : URL,
} = {}) {
  const bytes = artifact?.bytes instanceof Uint8Array ? artifact.bytes : null;
  if (!bytes?.length || typeof urlRef?.createObjectURL !== 'function') {
    throw new Error('Inline PDF artifact did not contain downloadable data.');
  }
  const isPDF = bytes.length >= 5
    && bytes[0] === 0x25
    && bytes[1] === 0x50
    && bytes[2] === 0x44
    && bytes[3] === 0x46
    && bytes[4] === 0x2d;
  if (!isPDF) {
    throw new Error('Inline PDF artifact is invalid and cannot be opened.');
  }
  const safeName = String(filename || 'inline-report.pdf')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim() || 'inline-report.pdf';
  const pdfName = safeName.toLowerCase().endsWith('.pdf') ? safeName : `${safeName}.pdf`;
  const url = urlRef.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  return {
    url,
    filename: pdfName,
    revoke: () => urlRef.revokeObjectURL(url),
  };
}

function ForgeReportFenceInner({ assembly, diagnostics = [], conversationId = '', messageId = '', context = null, onLifecycle, onRetry, onReturn }) {

  const [lifecycleState, setLifecycleState] = React.useState({ action: '', message: '', error: '' });
  const [artifactDownload, setArtifactDownload] = React.useState(null);
  React.useEffect(() => () => artifactDownload?.revoke?.(), [artifactDownload]);
  // Parent history refreshes may recreate the same assembly. Reset review state
  // only when the report content or its authored revision actually changes.
  const compilationKey = JSON.stringify({id:assembly?.id,scope:assembly?.scope,sequence:assembly?.sequence,
    grammar:assembly?.grammar,source:assembly?.source,dataSources:assembly?.dataSources});
  const compiledSource = React.useMemo(() => {
    const materializedDataSources = Object.fromEntries(Object.entries(assembly?.dataSources || {}).map(([id, source]) => {
      const materialized = materializeForgeData(source);
      return [id, { ...source, id, rows: materialized.rows }];
    }));
    return compileInlineReport({
      reportId: `${assembly?.scope || 'message'}:${assembly?.id || 'inlineReport'}`,
      grammar: assembly?.grammar || 'dashboard-v1',
      source: assembly?.source || {},
      dataSources: materializedDataSources,
    });
  }, [compilationKey]);
	const [materialization, setMaterialization] = React.useState({
		compiled: compiledSource,
		loading: Array.isArray(compiledSource?.workspaceDatasetRequests) && compiledSource.workspaceDatasetRequests.length > 0,
		error: '',
	});
	React.useEffect(() => {
		let active = true;
		const requests = Array.isArray(compiledSource?.workspaceDatasetRequests)
			? compiledSource.workspaceDatasetRequests
			: [];
		if (requests.length === 0) {
			setMaterialization({ compiled: compiledSource, loading: false, error: '' });
			return () => { active = false; };
		}
		setMaterialization({ compiled: compiledSource, loading: true, error: '' });
		materializeInlineReport(compiledSource, {
			fetchDataset: ({ dataSourceRef, request }) => fetchDatasource(dataSourceRef, request),
		}).then((compiled) => {
			if (active) setMaterialization({ compiled, loading: false, error: '' });
		}).catch((error) => {
			if (active) setMaterialization({ compiled: compiledSource, loading: false, error });
		});
		return () => { active = false; };
	}, [compiledSource]);
	const [filterValues, setFilterValues] = React.useState({});
  React.useEffect(() => setFilterValues({}), [assembly?.scope, assembly?.id]);
  React.useEffect(() => setArtifactDownload(null), [filterValues]);
  const reviewSource = materialization.compiled || compiledSource;
  const [reviewState, setReviewState] = React.useState(null);
  const reviewSelections = reviewState?.source === reviewSource ? reviewState.selections : {};
  React.useEffect(() => setArtifactDownload(null), [reviewState]);
  const compiled = React.useMemo(() => applyInlineReportFilterValues(
    applyInlineReportTableSelections(reviewSource, reviewSelections), filterValues,
  ), [reviewSource, reviewState, filterValues]);
  const sectionKey = JSON.stringify([messageId, assembly?.scope || 'message', assembly?.id,
    assembly?.sequence || 0, assembly?.resetVersion || 0]);
  let sectionStorage = null;
  try { sectionStorage = typeof window !== 'undefined' ? window.sessionStorage : null; } catch (_) {}
  const [sectionSelection, setSectionSelection] = React.useState(null);
  const sectionOwner = JSON.stringify([conversationId, sectionKey]);
  const rememberedSection = sectionSelection?.owner === sectionOwner ? sectionSelection.id
    : readReportSection(sectionStorage, conversationId, sectionKey);
  const selectedSectionId = compiled.reportFill?.blocks?.some(block => block.kind === 'sectionBlock' && block.id === rememberedSection)
    ? rememberedSection : '';
  const runtimeHandlers = {
    onTableReviewChange: ({blockId, selection}) => setReviewState(current => ({source:reviewSource,
      selections:{...(current?.source === reviewSource ? current.selections : {}),[blockId]:selection},
    })),
    toggleScopeParamOption: (param, value) => setFilterValues((current) => {
      const previous = Object.prototype.hasOwnProperty.call(current, param.id)
        ? current[param.id] : param.value;
      const next = param.multiple
        ? (Array.isArray(previous) && previous.includes(value)
          ? previous.filter((entry) => entry !== value) : [...(Array.isArray(previous) ? previous : []), value])
        : (previous === value ? null : value);
      return { ...current, [param.id]: next };
    }),
    setScopeParamDate: (param, edge, value) => setFilterValues((current) => ({
      ...current, [param.id]: { ...(current[param.id] || param.value || {}), [edge]: value },
    })),
    clearScopeParams: (params) => setFilterValues((current) => ({
      ...current, ...Object.fromEntries(params.map((param) => [param.id, null])),
    })),
  };
  const reportDiagnostics = diagnostics.filter((entry) => String(entry?.reportId || '') === String(assembly?.id || ''));
  const emittedContextRevisionRef = React.useRef('');
  React.useEffect(() => {
    const normalizedConversationId = String(conversationId || '').trim();
    const revision = Number(assembly?.sequence || 0);
    const acceptedStatus = !['orphaned', 'incomplete'].includes(String(assembly?.status || '').trim().toLowerCase());
    const eventKey = `${normalizedConversationId}:${assembly?.scope || 'message'}:${assembly?.id || 'inlineReport'}:${revision}`;
    if (assembly?.authoritative !== true || !normalizedConversationId || !acceptedStatus || reportDiagnostics.length > 0 || revision <= 0 || emittedContextRevisionRef.current === eventKey) return;
    emittedContextRevisionRef.current = eventKey;
    emitReportUIEvent({
      kind: 'report.context_updated',
      context,
      conversationId: normalizedConversationId,
      detail: buildInlineReportEventDetail({ assembly, compiled: compiledSource, conversationId: normalizedConversationId, messageId }),
    }).catch(() => {
      emittedContextRevisionRef.current = '';
    });
  }, [assembly, compiledSource, conversationId, messageId, reportDiagnostics.length, context]);
  const lifecycleReady = assembly?.authoritative === true
    && assembly?.status === 'committed'
    && reportDiagnostics.length === 0
		&& !materialization.loading
		&& !materialization.error;
  React.useEffect(() => {onLifecycle?.(materialization.loading ? 'opening' : lifecycleReady ? 'ready' : 'failed');}, [materialization.loading, lifecycleReady, onLifecycle]);
  const exportRequest = React.useMemo(() => buildDraftReportExportRequest({
    reportDocument: compiled?.reportDocument,
    reportSpec: compiled?.reportSpec,
    reportFill: compiled?.reportFill,
    reportPrint: compiled?.reportPrint,
    format: 'pdf',
    metadata: { source: 'inline', scope: assembly?.scope || 'message', reportId: assembly?.id || '' },
  }), [assembly?.id, assembly?.scope, compiled?.reportDocument, compiled?.reportFill, compiled?.reportPrint, compiled?.reportSpec]);
  const exportReady = lifecycleReady && !!exportRequest;
  const reportID = `${assembly?.scope || 'message'}_${assembly?.id || 'inlineReport'}`
    .replace(/[^A-Za-z0-9._-]+/g, '_');
  const handleExport = async () => {
    if (!exportReady || lifecycleState.action) return;
    setArtifactDownload(null);
    setLifecycleState({ action: 'export', message: '', error: '' });
    try {
      const exportId = globalThis.crypto?.randomUUID?.() || `${reportID}-${Date.now()}`;
      const eventDetail = buildInlineReportEventDetail({
        assembly,
        compiled,
        conversationId,
        messageId,
        extra: { exportId, format: 'pdf' },
      });
      await emitReportUIEvent({
        context,
        kind: 'report.export_start',
        conversationId,
        detail: eventDetail,
      });
      const submitted = await submitReportExportRequest({ request: exportRequest, source: 'inline', conversationId });
      const result = await waitForInlineReportExport(submitted, { conversationId });
      const status = String(result?.status || '').trim().toLowerCase();
      const artifactId = String(result?.artifactId || '').trim();
      if (status !== 'succeeded' || !artifactId) {
        throw new Error(String(result?.error || '').trim() || 'Inline PDF export did not produce an artifact.');
      }
      const artifact = await getReportExportArtifact(withReportExportConversation({ artifactId }, conversationId));
      const download = createInlineReportArtifactDownload(artifact, {
        filename: `${compiled.reportDocument?.title || assembly?.source?.title || 'inline-report'}.pdf`,
      });
      setArtifactDownload(download);
      await emitReportUIEvent({
        context,
        kind: 'report.export_complete',
        conversationId,
        detail: {
          ...eventDetail,
          jobId: String(result?.jobId || '').trim(),
          artifactId,
          targetUrl: resolveInlineReportExportTargetURL(result, artifact),
          status: 'succeeded',
        },
      });
      setLifecycleState({
        action: '',
        message: '',
        error: '',
      });
    } catch (error) {
      setLifecycleState({ action: '', message: '', error: error?.message || 'Report export failed.' });
    }
  };

  const documentPresentation = compiled.reportDocument?.viewer?.appearance === 'document';
  const ExportButton = documentPresentation ? ForgeButton : Button;
  const reportActions = lifecycleReady ? (
          <div className={documentPresentation ? "forge-report-document-actions" : "app-rich-inline-report__actions"}>
            {artifactDownload?.url ? (
              <a
                className={documentPresentation ? "forge-button forge-report-document-download" : "app-rich-inline-report__export-button app-rich-inline-report__download-link"}
                data-forge-variant={documentPresentation ? "ghost" : undefined}
                data-forge-type={documentPresentation ? "label" : undefined}
                href={artifactDownload.url}
                download={artifactDownload.filename}
                title={`Download ${artifactDownload.filename}`}
              >
                {!documentPresentation && <span className="bp6-icon bp6-icon-cloud-download" aria-hidden="true"/>}
                Download PDF
              </a>
            ) : (
              <ExportButton
                className={documentPresentation ? undefined : "app-rich-inline-report__export-button"}
                variant={documentPresentation ? "ghost" : undefined}
                intent="success"
                icon={documentPresentation ? undefined : "download"}
                loading={lifecycleState.action === 'export'}
                disabled={!exportReady || !!lifecycleState.action}
                title={!exportReady ? 'Resolve the report validation issues before exporting.' : 'Export this report as PDF.'}
                onClick={handleExport}
              >
                <span>Export PDF</span>
              </ExportButton>
            )}
            {!exportReady ? (
              <span role="alert" data-forge-type={documentPresentation ? "metadata" : undefined} data-forge-status="danger" className="forge-report-document-notice" style={documentPresentation ? undefined : { color: "var(--agently-theme-status-danger-foreground, #b42318)", fontSize: 12 }}>Resolve the report validation issues before exporting.</span>
            ) : null}
            {lifecycleState.message ? <span data-forge-type={documentPresentation ? "metadata" : undefined} data-forge-status="success" className="forge-report-document-notice" style={documentPresentation ? undefined : { color: "var(--app-text-secondary, #32704f)", fontSize: 12 }}>{lifecycleState.message}</span> : null}
            {lifecycleState.error ? <span role="alert" data-forge-type={documentPresentation ? "metadata" : undefined} data-forge-status="danger" className="forge-report-document-notice" style={documentPresentation ? undefined : { color: "var(--agently-theme-status-danger-foreground, #b42318)", fontSize: 12 }}>{lifecycleState.error}</span> : null}
          </div>
        ) : null;

  if (onLifecycle && materialization.error) return <WorkspaceOutputState error={materialization.error} onRetry={onRetry} onReturn={onReturn}/>;
  return (
      <section
        className={`app-rich-inline-report${documentPresentation ? " forge-container" : ""}`}
        data-forge-appearance={documentPresentation ? "document" : undefined}
        data-forge-report-id={assembly?.id || ''}
        data-forge-report-status={assembly?.status || ''}
        style={documentPresentation ? undefined : { display: 'flex', flexDirection: 'column', gap: 12 }}
      >
        {!documentPresentation && (compiled.reportDocument?.title || assembly?.source?.title) ? (
          <h3 className="app-rich-inline-report__title" style={{ margin: 0 }}>{compiled.reportDocument?.title || assembly?.source?.title}</h3>
        ) : null}
        {reportDiagnostics.length > 0 ? (
          <div data-forge-type={documentPresentation ? 'metadata' : undefined} data-forge-status='warning' className='forge-report-document-notice' style={documentPresentation ? undefined : { display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', border: "1px solid var(--app-border, #d8e1ee)", borderRadius: 10, background: "var(--app-surface, #f7faff)", fontSize: 12, color: "var(--app-text-secondary, #48607a)" }}>
            <strong>Report assembled with diagnostics</strong>
            {reportDiagnostics.slice(0, 3).map((entry, index) => (
              <span key={`${entry.code || 'diagnostic'}-${index}`}>{entry.message || entry.code}</span>
            ))}
          </div>
        ) : null}
				{materialization.loading ? (
					<div role="status" data-forge-type={documentPresentation ? 'metadata' : undefined} className='forge-report-document-notice' style={documentPresentation ? undefined : { display: 'flex', alignItems: 'center', gap: 8, color: "var(--app-text-secondary, #48607a)", fontSize: 12 }}>
						<Spinner size={14} /> Loading live report data…
					</div>
				) : null}
				{materialization.error ? <div role="alert" data-forge-type={documentPresentation ? "metadata" : undefined} data-forge-status="danger" className="forge-report-document-notice" style={documentPresentation ? undefined : { color: "var(--agently-theme-status-danger-foreground, #b42318)", fontSize: 12 }}>{materialization.error?.message || String(materialization.error)}</div> : null}
        {!documentPresentation ? reportActions : null}
        <ReportRuntime
          key={`${inlineReportRuntimeKey(assembly)}:${sectionOwner}`}
          selectedSectionId={selectedSectionId}
          onSectionChange={id => {
            setSectionSelection({owner: sectionOwner, id});
            rememberReportSection(sectionStorage, conversationId, sectionKey, id);
          }}
          reportActions={documentPresentation ? reportActions : null}
          runtimeHandlers={runtimeHandlers}
          reportDocument={compiled.reportDocument}
          reportSpec={compiled.reportSpec}
          reportFill={compiled.reportFill}
          title={compiled.reportDocument?.title || assembly?.source?.title || ''}
          subtitle={compiled.reportDocument?.subtitle || assembly?.source?.subtitle || ''}
          presentationMode="report"
          showContextSummary={true}
        />
      </section>
  );
}

export function HostedInlineReport(props) {
  return (
    <ForgeRenderErrorBoundary onError={()=>props.onLifecycle?.('failed')} fallback={props.onLifecycle ? <WorkspaceOutputState error={{code:'render'}} onRetry={props.onRetry} onReturn={props.onReturn}/> : undefined}>
      {props.assembly?.source?.viewer?.appearance === 'document' ? <ForgeThemeBoundary presentation="document" windowKey={`inline-report-${props.assembly?.scope || 'message'}-${props.assembly?.id || 'report'}`}><ForgeReportFenceInner {...props}/></ForgeThemeBoundary> : <ForgeReportFenceInner {...props}/>}
    </ForgeRenderErrorBoundary>
  );
}

function ForgeReportFence(props) {
  const view = React.useContext(ConversationViewContext);
  const entry = props.assembly?.authoritative && inlineReportWorkspaceDescriptor(props);
  if (view?.reportsInWorkspace && view?.presentation === 'document' && typeof view.onOpenWorkspace === 'function' && entry
    && !(props.diagnostics || []).some(item => item.reportId === props.assembly.id)) return null;
  return <HostedInlineReport {...props}/>;
}

function ForgeReportAssemblyDiagnostic({ assembly, diagnostics = [] }) {
  const reportDiagnostics = diagnostics.filter((entry) => String(entry?.reportId || '') === String(assembly?.id || ''));
  return (
    <section
      className="app-rich-inline-report-diagnostic"
      data-forge-report-id={assembly?.id || ''}
      data-forge-report-status={assembly?.status || 'incomplete'}
      style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '10px 12px', border: "1px solid var(--app-border, #e4b8a9)", borderRadius: 10, background: "var(--app-surface, #fff8f5)", color: "var(--agently-theme-status-danger-foreground, #7d3927)", fontSize: 12 }}
    >
      <strong>{assembly?.status === 'orphaned' ? 'Report data was not attached' : `Report ${assembly?.status || 'incomplete'}`}</strong>
      {reportDiagnostics.slice(0, 3).map((entry, index) => (
        <span key={`${entry.code || 'diagnostic'}-${index}`}>{entry.message || entry.code}</span>
      ))}
    </section>
  );
}

function escapeHTMLAttr(value = '') {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function generatedFileKey(files = []) {
  if (!Array.isArray(files) || !files.length) return '';
  return files
    .map((file) => {
      const id = String(file?.id || '').trim();
      const filename = String(file?.filename || '').trim().toLowerCase();
      const status = String(file?.status || '').trim().toLowerCase();
      return `${id}|${filename}|${status}`;
    })
    .filter(Boolean)
    .join(',');
}

function normalizeSandboxFilename(url = '') {
  let raw = String(url || '').trim();
  if (!raw || !/^sandbox:\//i.test(raw)) return '';
  raw = raw.replace(/^sandbox:\/*/i, '');
  const parts = raw.split('/');
  const last = parts.length ? parts[parts.length - 1] : '';
  if (!last) return '';
  try {
    return decodeURIComponent(last).trim();
  } catch (_) {
    return last.trim();
  }
}

function resolveMarkdownHref(url = '', generatedFiles = []) {
  const href = String(url || '').trim();
  if (!href || !/^sandbox:\//i.test(href)) return href;
  const filename = normalizeSandboxFilename(href);
  if (!filename) return href;
  const want = filename.toLowerCase();
  const files = Array.isArray(generatedFiles) ? generatedFiles : [];
  const match = files.find((file) => {
    const id = String(file?.id || '').trim();
    const name = String(file?.filename || '').trim().toLowerCase();
    return !!id && name === want;
  });
  if (!match?.id) return href;
  return `/v1/api/generated-files/${encodeURIComponent(String(match.id).trim())}/download`;
}

function rewriteSandboxMarkdownLinks(text = '', generatedFiles = []) {
  const withGeneratedFiles = String(text || '').replace(/\[([^\]]+)\]\((sandbox:[^)]+)\)/gi, (match, label, url) => {
    const href = resolveMarkdownHref(url, generatedFiles);
    return `[${label}](${href})`;
  });
  return withGeneratedFiles.replace(
    /\[([^\]]+)\]\(scratchpad:\/\/artifact\/([a-z0-9_-]+)\)/gi,
    (match, label, artifactId) => `[${label}](/__report_artifact__/${encodeURIComponent(artifactId)})`
  );
}

function rewriteSandboxHrefInHTML(html = '', generatedFiles = []) {
  return String(html || '').replace(/href=(["'])(sandbox:[^"']+)\1/gi, (match, quote, url) => {
    const href = resolveMarkdownHref(url, generatedFiles);
    return `href=${quote}${escapeHTMLAttr(href)}${quote}`;
  });
}

function hideInteractivePlaceholderForRenderedReport(text = '', hasRenderedReport = false) {
  if (!hasRenderedReport) return String(text || '');
  // This is a whole-line transport fallback. Keep ordinary prose intact when
  // it merely mentions the same words as part of a sentence.
  return String(text || '').replace(/(^|\n)[ \t]*\[Interactive content\][ \t]*(?=\n|$)/g, '$1');
}

export function resolveScratchpadArtifactId(href = '') {
  const match = String(href || '').trim().match(/^\/__report_artifact__\/([a-z0-9_-]+)$/i);
  if (!match?.[1]) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch (_) {
    return match[1].trim();
  }
}

export async function handleScratchpadArtifactLinkClick(event, conversationId = '') {
  const anchor = event?.target?.closest?.('a');
  const artifactId = resolveScratchpadArtifactId(anchor?.getAttribute?.('href'));
  if (!artifactId) return;
  event.preventDefault();
  const priorText = anchor.textContent;
  anchor.setAttribute('aria-busy', 'true');
  anchor.textContent = 'Downloading…';
  try {
    const artifact = await getReportExportArtifact(withReportExportConversation({ artifactId }, conversationId));
    const download = createInlineReportArtifactDownload(artifact, {
      filename: artifact?.filename || `report-${artifactId}.pdf`,
    });
    const trigger = document.createElement('a');
    trigger.href = download.url;
    trigger.download = download.filename;
    document.body.appendChild(trigger);
    trigger.click();
    document.body.removeChild(trigger);
    download.revoke();
  } catch (error) {
    anchor.title = error?.message || 'Report download failed.';
    anchor.textContent = 'Download failed';
    return;
  } finally {
    anchor.removeAttribute('aria-busy');
  }
  anchor.textContent = priorText;
}

function normalizeBrokenMarkdownLayout(text = '') {
  let value = String(text || '');
  if (!value) return '';

  // Some streamed/finalized responses collapse a markdown heading and the
  // following pipe-table onto one line, e.g.:
  // - "### Daily Trend | Date | ..."
  // - "### Recommendation2| Publisher | ..."
  // - "**Raw Evidence**| entity | ..."
  // Split that back into a block line plus the table block.
  value = value.replace(/^((?:#{1,6}\s+.+?|\*\*[^*\n]+\*\*|__[^_\n]+__))(?:\s*)(\|.+)$/gm, '$1\n\n$2');

  // Some responses also collapse a heading and the first bullet onto one line,
  // e.g.:
  // - "## Highlights- Item"
  // - "**Evidence context**- **Metric window:** ..."
  // Preserve the block line and start the list below.
  value = value.replace(/^((?:#{1,6}\s+[^\n]+?|\*\*[^*\n]+\*\*|__[^_\n]+__))(?:\s*)([-*]\s+)/gm, '$1\n\n$2');

  // Normalize compact chart fences like ```json{ to a standard fenced block.
  value = value.replace(/```json\s*\{/g, '```json\n{');

  return value;
}

function useMeasuredContainer() {
  const ref = React.useRef(null);
  const [size, setSize] = React.useState({ width: 0, height: 0 });

  React.useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const update = () => {
      const nextWidth = Number(node.clientWidth || 0);
      const nextHeight = Number(node.clientHeight || 0);
      setSize((prev) => (
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight }
      ));
    };
    update();
    const observer = new ResizeObserver(() => update());
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return [ref, size];
}

function MinimalText({ text = '', generatedFiles = [], conversationId = '' }) {
  const cleaned = rewriteSandboxMarkdownLinks(
    normalizeBrokenMarkdownLayout(String(text || '').replace(/^\s*<!--\s*CHART_SPEC:v1\s*-->\s*$/gim, '').trim()),
    generatedFiles
  );
  const html = rewriteSandboxHrefInHTML(renderMarkdownBlock(cleaned), generatedFiles);
  return <div className="app-rich-prose" onClick={(event) => handleScratchpadArtifactLinkClick(event, conversationId)} dangerouslySetInnerHTML={{ __html: html }} />;
}

function ChartSpecPanel({ spec = {} }) {
  const sharedDesignSystem=usesSharedDesignSystem(useWorkspaceStyle()?.state);
  const [mode, setMode] = React.useState('chart');
  const [canvasRef, canvasSize] = useMeasuredContainer();
  const [chartReady, setChartReady] = React.useState(false);
  const n = React.useMemo(() => normalizeChartSpec(spec), [spec]);
  const { rows, series } = React.useMemo(() => buildChartSeries(n), [n]);
  const { type, xKey, title } = n;
  const palette = !sharedDesignSystem || Array.isArray(spec.options?.palette) ? n.palette : n.palette.map((color,index)=>`var(--forge-chart-series-${index%6+1}, ${color})`);
  const headers = React.useMemo(() => {
    const keys = new Set();
    (n.data || []).forEach((r) => Object.keys(r || {}).forEach((k) => keys.add(k)));
    return Array.from(keys);
  }, [n.data]);

  React.useEffect(() => {
    if (mode !== 'chart' || canvasSize.width <= 0 || canvasSize.height <= 0) {
      setChartReady(false);
      return undefined;
    }
    const raf = window.requestAnimationFrame(() => setChartReady(true));
    return () => window.cancelAnimationFrame(raf);
  }, [mode, canvasSize.width, canvasSize.height]);

  const axisTick = sharedDesignSystem ? {fill:'var(--forge-chart-text-muted, var(--app-text-muted))',fontSize:'var(--forge-type-small-size, 12px)'} : undefined;
  const tooltip = sharedDesignSystem ? <RcTooltip contentStyle={{background:'var(--forge-chart-surface, var(--app-surface))',color:'var(--forge-chart-text, var(--app-text))',border:'1px solid var(--forge-chart-border, var(--app-border))',borderRadius:'var(--forge-radius-surface, 12px)'}} itemStyle={{color:'var(--forge-chart-text, var(--app-text))'}} labelStyle={{color:'var(--forge-chart-text, var(--app-text))'}}/> : <RcTooltip/>;
  const chartCommon = (
    <>
      <CartesianGrid strokeDasharray="3 3" stroke={sharedDesignSystem?"var(--forge-chart-grid, var(--app-border))":undefined}/>
      <XAxis dataKey={xKey} tick={axisTick}/>
      <YAxis tick={axisTick}/>
      {tooltip}
      <RcLegend />
    </>
  );

  const renderChart = () => {
    if (!rows.length || !series.length) return <div style={sharedDesignSystem?{ fontSize: 'var(--forge-type-small-size, 12px)', color: 'var(--forge-chart-text-muted, var(--app-text-muted))' }:{fontSize:12,color:'var(--dark-gray3)'}}>No chart data</div>;
    if (type === 'area') return <AreaChart data={rows}>{chartCommon}{series.map((s, i) => <Area key={s} type="monotone" dataKey={s} stroke={palette[i % palette.length]} fill={palette[i % palette.length]} fillOpacity={0.2} />)}</AreaChart>;
    if (type === 'bar' || type === 'stacked_bar') {
      const stacked = type === 'stacked_bar';
      return <BarChart data={rows}>{chartCommon}{series.map((s, i) => <Bar key={s} dataKey={s} fill={palette[i % palette.length]} stackId={stacked ? 'a' : undefined} />)}</BarChart>;
    }
    if (type === 'scatter') return <ScatterChart><CartesianGrid strokeDasharray="3 3" stroke={sharedDesignSystem?"var(--forge-chart-grid, var(--app-border))":undefined}/><XAxis dataKey={xKey} tick={axisTick}/><YAxis dataKey={series[0]} tick={axisTick}/>{tooltip}<RcLegend/><Scatter name={series[0]} data={rows} fill={palette[0]} /></ScatterChart>;
    if (type === 'pie' || type === 'donut') {
      const donut = type === 'donut';
      return (
        <PieChart>
          {tooltip}
          <RcLegend />
          <Pie
            data={n.data || []}
            dataKey={series[0] || 'value'}
            nameKey={n.seriesKey || xKey}
            outerRadius={110}
            innerRadius={donut ? 58 : 0}
            label
          >
            {(n.data || []).map((_, i) => <Cell key={`cell-${i}`} fill={palette[i % palette.length]} />)}
          </Pie>
        </PieChart>
      );
    }
    return <LineChart data={rows}>{chartCommon}{series.map((s, i) => <Line key={s} type="monotone" dataKey={s} stroke={palette[i % palette.length]} dot={false} />)}</LineChart>;
  };

  return (
    <div className="app-rich-chart">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div className="app-rich-chart-title">{title || 'Chart'}</div>
        <div style={{ display: 'flex', gap: 6 }}>
          <Button small minimal={mode !== 'chart'} intent={mode === 'chart' ? 'primary' : 'none'} onClick={() => setMode('chart')}>Chart</Button>
          <Button small minimal={mode !== 'table'} intent={mode === 'table' ? 'primary' : 'none'} onClick={() => setMode('table')}>Table</Button>
        </div>
      </div>
      {mode === 'chart' ? (
        <div className="app-rich-chart-canvas" ref={canvasRef}>
          {chartReady && canvasSize.width > 0 && canvasSize.height > 0 ? (
            <ResponsiveContainer width="100%" height="100%">{renderChart()}</ResponsiveContainer>
          ) : null}
        </div>
      ) : (
        <FencedPipeTable
          headers={headers}
          rows={(n.data || []).map((r) => headers.map((h) => String(r?.[h] ?? '')))}
          aligns={headers.map(() => 'left')}
        />
      )}
    </div>
  );
}

// ── Pipe table rendering (Blueprint Table) ──

const useClientLayoutEffect = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;

function FencedPipeTable({ headers = [], rows = [], aligns = [], generatedFiles = [] }) {
  const pageSize = 40;
  const tableRootRef = React.useRef(null);
  const [visible, setVisible] = React.useState(() => new Set(headers.map((_, i) => i)));
  const [page, setPage] = React.useState(0);
  const [showCols, setShowCols] = React.useState(false);
  const [expand, setExpand] = React.useState(null);
  const [truncateAt, setTruncateAt] = React.useState(100);
  const [widthByCol, setWidthByCol] = React.useState({});
  const [availableWidth, setAvailableWidth] = React.useState(0);

  useClientLayoutEffect(() => {
    const element = tableRootRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const updateWidth = (width = element.getBoundingClientRect().width) => {
      const next = Math.max(0, Math.floor(width || 0));
      setAvailableWidth((previous) => (previous === next ? previous : next));
    };
    updateWidth();
    const observer = new ResizeObserver((entries) => {
      updateWidth(entries[0]?.contentRect?.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const total = Array.isArray(rows) ? rows.length : 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const start = safePage * pageSize;
  const end = Math.min(total, start + pageSize);
  const pageRows = React.useMemo(() => rows.slice(start, end), [rows, start, end]);

  const visIdx = headers.map((_, i) => i).filter(i => visible.has(i));
  const toggleColumn = (i) => setVisible(prev => { const n = new Set(prev); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const allMaxLens = headers.map((h, i) => {
    let m = String(h || '').length;
    for (const r of rows) { const c = String((r || [])[i] ?? '').length; if (c > m) m = c; }
    return clamp(m, 4, 48);
  });
  const baseWidthPx = Math.max(availableWidth - 2, visIdx.length * 120);
  const totalLens = visIdx.reduce((acc, i) => acc + allMaxLens[i], 0) || visIdx.length;
  const computedColWidths = visIdx.map(i => Math.max(80, Math.round((allMaxLens[i] / totalLens) * baseWidthPx)));
  const colWidths = visIdx.map((i, j) => {
    const persisted = Number(widthByCol[i]);
    if (Number.isFinite(persisted) && persisted > 40) return persisted;
    return computedColWidths[j];
  });

  const downloadCSV = () => {
    try {
      const esc = (v = '') => { const s = String(v ?? ''); if (/[,"\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"'; return s; };
      const lines = [visIdx.map(i => esc(headers[i])).join(',')];
      for (const r of rows) lines.push(visIdx.map(i => esc((r || [])[i] ?? '')).join(','));
      const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `table-${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (_) {}
  };

  const columns = visIdx.map((ci) => {
    const align = aligns[ci] || 'left';
    const cellRenderer = (rowIndex) => {
      const raw = pageRows[rowIndex]?.[ci] ?? '';
      const text = String(raw);
      const isLong = text.length > truncateAt;
      const display = isLong ? (text.slice(0, truncateAt) + '…') : text;
      const html = rewriteSandboxHrefInHTML(
        renderMarkdownCellHTML(rewriteSandboxMarkdownLinks(display, generatedFiles)),
        generatedFiles
      );
      const fullHtml = rewriteSandboxHrefInHTML(
        renderMarkdownCellHTML(rewriteSandboxMarkdownLinks(text, generatedFiles)),
        generatedFiles
      );
      const cellContent = <span dangerouslySetInnerHTML={{ __html: html }} />;
      const tooltipContent = text ? <div style={{ maxWidth: 640, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }} dangerouslySetInnerHTML={{ __html: fullHtml }} /> : null;
      return (
        <BpCell
          style={{ textAlign: align, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: isLong ? 'pointer' : 'default' }}
          onClick={() => { if (isLong) setExpand({ title: headers[ci], content: text }); }}
        >
          {tooltipContent ? <Tooltip content={tooltipContent} hoverOpenDelay={250} placement="auto">{cellContent}</Tooltip> : cellContent}
        </BpCell>
      );
    };
    const columnHeaderCellRenderer = () => <BpColumnHeaderCell name={headers[ci]} />;
    return <BpColumn key={`col-${ci}`} cellRenderer={cellRenderer} columnHeaderCellRenderer={columnHeaderCellRenderer} />;
  });

  return (
    <div className="app-transcript-table" ref={tableRootRef}>
      <div className="app-transcript-table-toolbar">
        <div className="app-transcript-table-actions">
          <ForgeButton variant="ghost" size="compact" hideLabel
            icon="lucide:sliders-horizontal"
            onClick={() => setShowCols(true)}
            title="Columns & display"
            aria-label="Columns and display"
          />
          <Typography typeRole="metadata" className="app-transcript-table-count" role="status">
            {total === 0 ? '0 rows' : `${start + 1}–${end} of ${total}`}
          </Typography>
          {total > pageSize && (
            <div className="app-transcript-table-pagination">
              <ForgeButton variant="ghost" size="compact" hideLabel icon="lucide:chevrons-left" aria-label="First page" onClick={() => setPage(0)} disabled={safePage === 0} />
              <ForgeButton variant="ghost" size="compact" hideLabel icon="lucide:chevron-left" aria-label="Previous page" onClick={() => setPage(p => Math.max(0, p - 1))} disabled={safePage === 0} />
              <Typography typeRole="metadata">Page {safePage + 1} of {pageCount}</Typography>
              <ForgeButton variant="ghost" size="compact" hideLabel icon="lucide:chevron-right" aria-label="Next page" onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))} disabled={safePage >= pageCount - 1} />
              <ForgeButton variant="ghost" size="compact" hideLabel icon="lucide:chevrons-right" aria-label="Last page" onClick={() => setPage(pageCount - 1)} disabled={safePage >= pageCount - 1} />
            </div>
          )}
        </div>
        <ForgeButton
          variant="ghost" size="compact" hideLabel
          icon="lucide:download"
          onClick={downloadCSV}
          title="Download CSV"
          aria-label="Download CSV"
        />
      </div>
      <div className="app-transcript-table-frame forge-dashboard-table-wrap forge-virtual-table-frame">
        <BpTable
          className="app-rich-bp-table"
          numRows={pageRows.length}
          columnWidths={colWidths}
          onColumnWidthChanged={(idx, next) => {
            if (typeof idx === 'number' && typeof next === 'number') {
              if (idx > 2000 && next < 200) { const t = idx; idx = next; next = t; }
              const col = visIdx[idx];
              if (col !== undefined && Number.isFinite(next) && next > 40) setWidthByCol((prev) => ({ ...prev, [col]: next }));
            }
          }}
          enableGhostCells={false}
          enableRowHeader={false}
          defaultRowHeight={42}
          minColumnWidth={72}
          maxColumnWidth={720}
        >
          {columns}
        </BpTable>
      </div>

      <Dialog isOpen={showCols} onClose={() => setShowCols(false)} title="Visible Columns">
        <div style={{ padding: 12, display: 'flex', gap: 10, flexDirection: 'column' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ fontSize: 12 }}>Truncate at</label>
            <input type="number" className="bp5-input bp5-small" min={20} max={1000} value={truncateAt}
              onChange={e => setTruncateAt(Math.max(20, Math.min(1000, Number(e.target.value) || 120)))} style={{ width: 90 }} />
            <span style={{ fontSize: 12, color: "var(--app-text-secondary, #6b7280)" }}>(characters)</span>
          </div>
          {headers.map((h, i) => (
            <label key={`opt-${i}`} className="bp5-control bp5-checkbox">
              <input type="checkbox" checked={visible.has(i)} onChange={() => toggleColumn(i)} />
              <span className="bp5-control-indicator" />
              {h}
            </label>
          ))}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <Button small intent="primary" onClick={() => setShowCols(false)}>Close</Button>
          </div>
        </div>
      </Dialog>

      <Dialog isOpen={!!expand} onClose={() => setExpand(null)} title={expand?.title || 'Content'} style={{ width: '70vw', minWidth: 480 }}>
        <div
          style={{ padding: 12, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
          dangerouslySetInnerHTML={{
            __html: rewriteSandboxHrefInHTML(
              renderMarkdownCellHTML(rewriteSandboxMarkdownLinks(expand ? expand.content : '', generatedFiles)),
              generatedFiles
            )
          }}
        />
      </Dialog>
    </div>
  );
}

function renderPipeTable(body = '', generatedFiles = []) {
  const fence = describeFence('markdown', body);
  const { headers, rows, aligns } = fence.table || { headers: [], rows: [], aligns: [] };
  return <FencedPipeTable headers={headers} rows={rows} aligns={aligns} generatedFiles={generatedFiles} />;
}

export function normalizeLegacyForgeFenceBlocks(content = '') {
  const source = String(content || '').replace(/\r\n/g, '\n');
  const pattern = /(^|\n)(forge-(?:data|ui|report))\s*\n```json\s*\n?([\s\S]*?)\n```(?=\n|$)/gi;
  let normalized = source.replace(pattern, (_, prefix, marker, body) => {
    const normalizedBody = String(body || '').replace(/\n+$/, '');
    return `${prefix}\`\`\`${String(marker || '').toLowerCase()}\n${normalizedBody}\n\`\`\``;
  });

  // Older runs persisted the transport marker and JSON body without
  // markdown fences. Normalize that form before describeContent() sees it;
  // otherwise the full report payload leaks into the transcript and large
  // reports can block the browser while React lays out the JSON text.
  const legacy = /(^|\n)(forge-(?:data|ui|report))\s*\n(?=\{)/gi;
  let match;
  while ((match = legacy.exec(normalized))) {
    const bodyStart = legacy.lastIndex;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let bodyEnd = -1;
    for (let index = bodyStart; index < normalized.length; index += 1) {
      const ch = normalized[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) { bodyEnd = index + 1; break; }
      }
    }
    if (bodyEnd < 0) break;
    const body = normalized.slice(bodyStart, bodyEnd).trim();
    try {
      JSON.parse(body);
      const replacement = `${match[1] || ''}\`\`\`${String(match[2] || '').toLowerCase()}\n${body}\n\`\`\``;
      normalized = `${normalized.slice(0, match.index)}${replacement}${normalized.slice(bodyEnd)}`;
      legacy.lastIndex = match.index + replacement.length;
    } catch (_) {
      legacy.lastIndex = bodyEnd;
    }
  }
  return normalized;
}

export function normalizeLegacyForgeDescriptors(descriptors = []) {
  const parts = Array.isArray(descriptors) ? descriptors : [];
  const normalized = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    const next = parts[index + 1];
    if (
      part?.kind === 'text'
      && next?.kind === 'fence'
      && String(next?.fence?.lang || '').trim().toLowerCase() === 'json'
    ) {
      const trimmed = String(part.value || '').trim().toLowerCase();
      if (trimmed === FORGE_DATA_FENCE || trimmed === FORGE_UI_FENCE || trimmed === FORGE_REPORT_FENCE) {
        normalized.push({
          kind: 'fence',
          fence: describeFence(trimmed, String(next?.fence?.body || ''))
        });
        index += 1;
        continue;
      }
    }
    normalized.push(part);
  }
  return normalized;
}

function stripLeadingTemplateDescriptor(content = '') {
  const source = String(content || '');
  const trimmed = source.trimStart();
  if (!trimmed.startsWith('{')) return source;

  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === '{') depth += 1;
    if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }
  if (end < 0) return source;

  try {
    const descriptor = JSON.parse(trimmed.slice(0, end));
    if (
      !String(descriptor?.name || '').trim()
      || String(descriptor?.format || '').trim().toLowerCase() !== 'forge_report_data'
      || !String(descriptor?.instructions || '').trim()
    ) {
      return source;
    }
    return trimmed.slice(end).trimStart();
  } catch (_) {
    return source;
  }
}

// ── Main component ──

function NativeRichContent({ content = '', renderedContent = null, generatedFiles = [], messageId = '', conversationId = '', context = null }) {
  const view = React.useContext(ConversationViewContext);
  const entityAliasVersion = React.useSyncExternalStore(subscribeFeedEntityAliases, getFeedEntityAliasVersion, getFeedEntityAliasVersion);
  const textNorm = React.useMemo(() => normalizeBrokenMarkdownLayout(
    normalizeLegacyForgeFenceBlocks(stripLeadingTemplateDescriptor(rewriteFeedEntityAliases(
      Array.isArray(renderedContent?.parts) && renderedContent.parts.length > 0
        ? renderedContent.parts.map((part) => part?.source ?? part?.text ?? '').join('')
        : String(content || ''),
      conversationId,
    )))
  ), [content, renderedContent, conversationId, entityAliasVersion]);
  const descriptors = React.useMemo(
    () => normalizeLegacyForgeDescriptors(describeContent(textNorm)),
    [textNorm]
  );
  const trailingForgeFence = React.useMemo(
    () => detectStreamingForgeFenceText(textNorm),
    [textNorm]
  );
  const forgeDataBlocks = React.useMemo(() => {
    const blocks = [];
    for (const part of descriptors) {
      if (part?.kind !== 'fence' || !isForgeDataFence(part.fence)) continue;
      try {
        const block = validateForgeDataBlock(parseForgeFenceBody(part.fence.body));
        if (Number(block.version || 1) !== 2) blocks.push(block);
      } catch (_) {}
    }
    return blocks;
  }, [descriptors]);
  const progressiveReports = React.useMemo(() => {
    const events = [];
    descriptors.forEach((part, index) => {
      if (part?.kind !== 'fence') return;
      try {
        const payload = parseForgeFenceBody(part.fence.body);
        if (isForgeReportFence(part.fence)) events.push({ kind: 'report', index, payload });
        if (isForgeDataFence(part.fence) && Number(payload?.version) === 2) events.push({ kind: 'data', index, payload });
      } catch (_) {}
    });
    const canonicalReports = Array.isArray(renderedContent?.reports) ? renderedContent.reports : [];
    if (canonicalReports.length > 0) {
      const lastIndexByKey = new Map();
      events.forEach((event) => {
        const payload = event?.payload || {};
        const id = String(event.kind === 'data' ? payload.reportRef : payload.id || '').trim();
        const scope = String(payload.scope || 'message').trim() || 'message';
        if (id) lastIndexByKey.set(`${scope}:${id}`, event.index);
      });
      return {
        assemblies: canonicalReports.map((assembly) => ({
          ...normalizeCanonicalReportAssembly(assembly),
          lastIndex: lastIndexByKey.get(`${assembly?.scope || 'message'}:${assembly?.id || ''}`) ?? -1,
        })),
        diagnostics: Array.isArray(renderedContent?.diagnostics) ? renderedContent.diagnostics : [],
      };
    }
    const fallback = assembleForgeReportEvents(events);
    return {
      ...fallback,
      assemblies: fallback.assemblies.map((assembly) => ({ ...assembly, authoritative: false })),
    };
  }, [descriptors, renderedContent]);
  const progressiveReportByIndex = React.useMemo(() => new Map(
    progressiveReports.assemblies.map((assembly) => [assembly.lastIndex, assembly])
  ), [progressiveReports]);
  const progressCounts = React.useMemo(() => {
    const assembly = progressiveReports.assemblies[progressiveReports.assemblies.length - 1];
    return {
      dataSourceCount: Object.keys(assembly?.dataSources || {}).length,
      blockCount: Array.isArray(assembly?.source?.blocks) ? assembly.source.blocks.length : 0,
    };
  }, [progressiveReports.assemblies]);
  const reportIsBuilding = trailingForgeFence || progressiveReports.assemblies.some(
    (assembly) => String(assembly?.status || '').trim().toLowerCase() === 'rendering'
  );
  const hasRenderableCanonicalReport = Array.isArray(renderedContent?.reports)
    && progressiveReports.assemblies.some((assembly) => (
      assembly?.status === 'rendering'
      || (assembly?.status !== 'orphaned'
        && Array.isArray(assembly?.source?.blocks)
        && assembly.source.blocks.length > 0)
    ));
  const reportsInWorkspace = view?.reportsInWorkspace && view?.presentation === 'document'
    && typeof view.onOpenWorkspace === 'function' && progressiveReports.assemblies.length > 0
    && progressiveReports.assemblies.every(assembly => assembly.authoritative
      && inlineReportWorkspaceDescriptor({assembly,conversationId,messageId})
      && !progressiveReports.diagnostics.some(item => item.reportId === assembly.id));

  if (!descriptors.length) return null;

  const out = [];
  let pendingIndicatorRendered = false;
  const renderPendingIndicator = () => {
    if (!reportIsBuilding || pendingIndicatorRendered || reportsInWorkspace) return;
    pendingIndicatorRendered = true;
    out.push(<ForgeFenceLoading key="forge-report-progress" {...progressCounts} />);
  };
  const renderedReportKeys = new Set();
  let idx = 0;
  for (let descriptorIndex = 0; descriptorIndex < descriptors.length; descriptorIndex += 1) {
    const part = descriptors[descriptorIndex];
    if (part.kind === 'text') {
      const chunk = normalizeBrokenMarkdownLayout(hideInteractivePlaceholderForRenderedReport(
        String(part.value || ''), hasRenderableCanonicalReport,
      ));
      // Skip chunks that have no visible content once markdown formatting markers
      // are removed. These appear between forge-data / forge-ui fences (e.g. `> `
      // fragments from token boundaries, or whitespace-only chunks) and were
      // rendering as empty <p> blocks and empty <blockquote> left-borders that
      // created a large visual gap with blue vertical bars above the dashboard.
      const visible = chunk ? chunk.replace(/[\s>*#\-]+/g, '') : '';
      if (visible.length > 0) {
        const streamingForgeFence = detectStreamingForgeFenceText(chunk);
        if (!streamingForgeFence) {
          out.push(<MinimalText key={`seg-${idx++}`} text={chunk} generatedFiles={generatedFiles} conversationId={conversationId} />);
        }
      }
      continue;
    }
    if (part.kind === 'table') {
      out.push(<div key={`table-${idx++}`} style={{ overflowX: 'auto', margin: '6px 0' }}>{renderPipeTable(part.raw, generatedFiles)}</div>);
      continue;
    }

    const fence = part.fence;
    const body = fence.body;
    const assemblyAtIndex = progressiveReportByIndex.get(descriptorIndex);
    const assemblyPending = String(assemblyAtIndex?.status || '').trim().toLowerCase() === 'rendering';
    const trailingPendingFence = !!trailingForgeFence && descriptorIndex === descriptors.length - 1;
    if ((assemblyPending || trailingPendingFence) && (
      isForgeReportFence(fence) || isForgeDataFence(fence) || isForgeUIFence(fence)
    )) {
      // Pending is an ordered presentation segment. Render it where the
      // incomplete report fence occurs so preceding prose remains visible.
      renderPendingIndicator();
    }
    if (isForgeDataFence(fence)) {
      const assembly = progressiveReportByIndex.get(descriptorIndex);
      if (assembly?.status === 'orphaned' || (assembly?.status === 'incomplete' && !assembly?.source?.blocks?.length)) {
        renderedReportKeys.add(`${assembly.scope}:${assembly.id}`);
        out.push(<ForgeReportAssemblyDiagnostic key={`forge-report-diagnostic-${assembly.scope}-${assembly.id}`} assembly={assembly} diagnostics={progressiveReports.diagnostics} />);
      }
      continue;
    }
    if (isForgeReportFence(fence)) {
      const assembly = progressiveReportByIndex.get(descriptorIndex);
      if (assembly) {
        renderedReportKeys.add(`${assembly.scope}:${assembly.id}`);
        if (assembly?.status === 'orphaned' || (assembly?.status === 'incomplete' && !assembly?.source?.blocks?.length)) {
          out.push(<ForgeReportAssemblyDiagnostic key={`forge-report-diagnostic-${assembly.scope}-${assembly.id}`} assembly={assembly} diagnostics={progressiveReports.diagnostics} />);
        } else {
          out.push(<ForgeReportFence context={context} key={`forge-report-${assembly.scope}-${assembly.id}`} assembly={assembly} diagnostics={progressiveReports.diagnostics} conversationId={conversationId} messageId={messageId} />);
        }
      }
      continue;
    }
    if (isForgeUIFence(fence)) {
      try {
        const payload = parseForgeFenceBody(body);
        out.push(<ForgeUIFence key={`forge-ui-${idx++}`} payload={payload} dataBlocks={forgeDataBlocks} messageId={messageId} context={context} />);
      } catch (_) {
        if (!trailingForgeFence) {
          out.push(
            <div key={`forge-ui-error-${idx++}`} style={{ color: "var(--agently-theme-status-danger-foreground, #c23030)", fontSize: 13 }}>
              Invalid forge-ui block
            </div>
          );
        }
      }
      continue;
    }
    switch (fence.renderer) {
      case 'chart':
        out.push(<ChartSpecPanel key={`chart-${idx++}`} spec={fence.chartSpec} />);
        break;
      case 'pipeTable':
        out.push(<div key={`table-${idx++}`} style={{ overflowX: 'auto', margin: '6px 0' }}>{renderPipeTable(body, generatedFiles)}</div>);
        break;
      case 'mermaid':
        out.push(
          <div key={`mermaid-${idx++}`} className="app-rich-mermaid">
            <Mermaid code={body} />
          </div>
        );
        break;
      case 'markdown': {
        const html = rewriteSandboxHrefInHTML(
          renderMarkdownBlock(rewriteSandboxMarkdownLinks(body, generatedFiles)),
          generatedFiles
        );
        out.push(<div key={`md-${idx++}`} className="app-rich-markdown" onClick={(event) => handleScratchpadArtifactLinkClick(event, conversationId)} dangerouslySetInnerHTML={{ __html: html }} />);
        break;
      }
      default:
        out.push(
          <div key={`code-${idx++}`} style={{ borderRadius: 8, overflow: 'hidden', margin: '6px 0' }}>
            <CodeBlock value={body} language={fence.lang} height={'auto'} />
          </div>
        );
        break;
    }
  }

  // Canonical rendering snapshots can report a pending assembly before its
  // first fence is available locally. Keep the indicator without replacing
  // any text descriptors already rendered above.
  renderPendingIndicator();

  progressiveReports.assemblies.forEach((assembly) => {
    const key = `${assembly?.scope || 'message'}:${assembly?.id || ''}`;
    if (renderedReportKeys.has(key)) return;
    renderedReportKeys.add(key);
    if (assembly?.status === 'rendering' && !assembly?.source?.blocks?.length) return;
    if (assembly?.status === 'orphaned' || (assembly?.status === 'incomplete' && !assembly?.source?.blocks?.length)) {
      out.push(<ForgeReportAssemblyDiagnostic key={`forge-report-diagnostic-${key}`} assembly={assembly} diagnostics={progressiveReports.diagnostics} />);
    } else {
      out.push(<ForgeReportFence context={context} key={`forge-report-${key}`} assembly={assembly} diagnostics={progressiveReports.diagnostics} conversationId={conversationId} messageId={messageId} />);
    }
  });

  return out.length ? <div className="app-rich-content">{out}</div> : null;
}

/** Passive foreign text never mounts native datasource/report/file handlers. */
function RichContent(props) {
  if (props.allowHostEffects === false || props.connectionProfile === 'standard') {
    return <div className="app-rich-content app-rich-content-passive" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{String(props.content || '')}</div>;
  }
  return <NativeRichContent {...props} />;
}

export default React.memo(RichContent, (a, b) => (
  a.context === b.context
  && a.allowHostEffects === b.allowHostEffects
  && a.connectionProfile === b.connectionProfile
  && (a.content || '') === (b.content || '')
  && a.renderedContent === b.renderedContent
  && String(a.messageId || '') === String(b.messageId || '')
  && String(a.conversationId || '') === String(b.conversationId || '')
  && generatedFileKey(a.generatedFiles) === generatedFileKey(b.generatedFiles)
));

// Re-export parseFences from SDK for consumers that import from this module.
export { parseFences, describeContent } from 'agently-core-ui-sdk';
