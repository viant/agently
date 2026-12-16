import React from 'react';
import {Card, Checkbox} from '@blueprintjs/core';
import {Typography} from 'forge/components';
import {resolveDashboardTableColumnValue} from 'forge/components/dashboard/dashboardTableValue.js';
import {formatDashboardTableCellText} from 'forge/components/dashboard/dashboardVisualUtils.jsx';

export const approvalSummaryRowLimit = 3;

function readField(row, column) {
  const value = resolveDashboardTableColumnValue(row, column);
  if (value == null || value === '') return null;
  return formatDashboardTableCellText(value, row, column);
}

// Use the review schema's labels and order so the same summary works for
// different approval workflows without assigning business-specific fields.
export default function ApprovalChangeSummaries({title, columns, rows, selectionField, disabled, onToggleRow}) {
  const [subject, ...details] = columns;
  return <section className="app-approval-change-summaries" aria-label={title}>
    <Typography as="h3" typeRole="section">{title}</Typography>
    <ul role="list">
      {rows.map((row, index) => {
        const heading = subject && readField(row, subject);
        return <li key={index}>
          <Card elevation={0} className="app-approval-change">
            <Checkbox
              checked={Boolean(row?.[selectionField])}
              disabled={disabled}
              onChange={() => onToggleRow(index)}
              labelElement={<Typography typeRole="label">{heading || subject?.label || `Change ${index + 1}`}</Typography>}
            />
            {details.length > 0 && <dl>
              {details.map((column, position) => (
                <div key={column.key} className={position < 2 ? 'app-approval-change-value' : 'app-approval-change-detail'}>
                  <Typography as="dt" typeRole="metadata">{column.label}</Typography>
                  <Typography as="dd" typeRole={position < 2 ? 'label' : 'body'}>
                    {readField(row, column) ?? '—'}
                  </Typography>
                </div>
              ))}
            </dl>}
          </Card>
        </li>;
      })}
    </ul>
  </section>;
}
