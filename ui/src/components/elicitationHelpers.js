import {
  buildApprovalEditorState as sdkBuildApprovalEditorState,
  normalizeApprovalMeta as sdkNormalizeApprovalMeta,
  serializeApprovalEditedFields as sdkSerializeApprovalEditedFields
} from 'agently-core-ui-sdk';
import {
  translateSchema,
  extractLookupBindings,
  registerLookupDataSourceServices,
} from './lookups/forgeBridge';

export function prepareRequestedSchema(requestedSchema = null) {
  try {
    if (!requestedSchema || typeof requestedSchema !== 'object') return requestedSchema;
    const clone = JSON.parse(JSON.stringify(requestedSchema));
    const props = (clone.properties = clone.properties || {});
    Object.keys(props).forEach((key) => {
      if (String(key || '').startsWith('_')) {
        delete props[key];
      }
    });
    if (Array.isArray(clone.required)) {
      clone.required = clone.required.filter((key) => !String(key || '').startsWith('_'));
    }
    Object.keys(props).forEach((key) => {
      const p = props[key];
      if (!p || typeof p !== 'object') return;
      const t = (p.type || '').toLowerCase();
      if (t === 'array') {
        if (p.default === undefined) p.default = [];
        if (p.default && !Array.isArray(p.default)) p.default = [];
      } else if (t === 'object') {
        if (p.default === undefined) p.default = {};
      }
    });
    return clone;
  } catch (_) {
    return requestedSchema;
  }
}

export function seedRequestedSchemaDefaults(requestedSchema = null, values = null) {
  try {
    if (!requestedSchema || typeof requestedSchema !== 'object') return requestedSchema;
    const clone = JSON.parse(JSON.stringify(requestedSchema));
    const props = clone.properties && typeof clone.properties === 'object' ? clone.properties : {};
    const seededValues = values && typeof values === 'object' ? values : {};
    Object.keys(seededValues).forEach((key) => {
      if (!props[key] || typeof props[key] !== 'object') return;
      props[key].default = JSON.parse(JSON.stringify(seededValues[key]));
    });
    return clone;
  } catch (_) {
    return requestedSchema;
  }
}

export function prepareRenderableRequestedSchema(requestedSchema = null, values = null) {
  const seeded = seedRequestedSchemaDefaults(requestedSchema, values);
  const base = prepareRequestedSchema(seeded);
  const translated = translateSchema(base);
  const bindings = extractLookupBindings(translated);
  if (bindings.length > 0) {
    registerLookupDataSourceServices(bindings);
  }
  return translated;
}

function humanizeFieldLabel(key = '') {
  const text = String(key || '').trim();
  if (!text) return '';
  return text
    .replace(/[_\-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (c) => c.toUpperCase());
}

function readUIVariant(field = {}, keys = []) {
  if (!field || typeof field !== 'object') return undefined;
  for (const key of keys) {
    if (field[key] !== undefined) return field[key];
  }
  return undefined;
}

export function extractPlannerElicitationMeta(requestedSchema = null) {
  if (!requestedSchema || typeof requestedSchema !== 'object') return null;
  const properties = requestedSchema.properties || {};
  const rowsField = properties.rows;
  if (!rowsField || typeof rowsField !== 'object') return null;
  const widget = String(readUIVariant(rowsField, ['x-ui-widget', 'xUiWidget', 'x_ui_widget', 'widget']) || '').trim().toLowerCase();
  if (!['planner.table', 'planner-table', 'planner'].includes(widget)) {
    return null;
  }
  const items = rowsField.items && typeof rowsField.items === 'object' ? rowsField.items : null;
  const itemProps = items?.properties && typeof items.properties === 'object' ? items.properties : {};
  const selectionField = String(readUIVariant(rowsField, ['x-ui-selection-field', 'xUiSelectionField', 'x_ui_selection_field', 'selectionField']) || (itemProps.selected ? 'selected' : 'selected')).trim() || 'selected';
  const rawExplicitColumns = readUIVariant(rowsField, ['x-ui-columns', 'xUiColumns', 'x_ui_columns']);
  const explicitColumns = Array.isArray(rawExplicitColumns) ? rawExplicitColumns : [];
  const columns = explicitColumns.length > 0
    ? explicitColumns
        .map((entry) => {
          if (!entry || typeof entry !== 'object') return null;
          const key = String(entry.key || '').trim();
          if (!key || key === selectionField) return null;
          return {
            key,
            label: String(entry.label || key).trim() || humanizeFieldLabel(key),
            ...(typeof entry.flex === 'boolean' ? {flex:entry.flex} : {}),
            ...Object.fromEntries(['width','minWidth'].filter(name=>Number.isFinite(entry[name]) && entry[name]>=48).map(name=>[name,entry[name]])),
          };
        })
        .filter(Boolean)
    : Object.keys(itemProps)
        .filter((key) => key !== selectionField && !String(key || '').startsWith('_'))
        .map((key) => ({
          key,
          label: String(itemProps[key]?.title || '').trim() || humanizeFieldLabel(key),
        }));
  return {
    field: 'rows',
    title: String(rowsField.title || rowsField.label || 'Rows').trim() || 'Rows',
    selectionField,
    columns,
    defaultRows: Array.isArray(rowsField.default)
      ? JSON.parse(JSON.stringify(rowsField.default))
      : [],
  };
}

function readSchemaConst(properties = {}, key = '') {
  const field = properties?.[key];
  if (!field || typeof field !== 'object') return '';
  if (typeof field.const === 'string') return field.const.trim();
  if (typeof field.default === 'string') return field.default.trim();
  if (Array.isArray(field.enum) && typeof field.enum[0] === 'string') return field.enum[0].trim();
  return '';
}

export function normalizeToolApprovalMeta(raw = null) {
  return sdkNormalizeApprovalMeta(raw);
}

export function extractToolApprovalMeta(requestedSchema = null) {
  if (!requestedSchema || typeof requestedSchema !== 'object') return null;
  const properties = requestedSchema.properties || {};
  const richMeta = normalizeToolApprovalMeta(readSchemaConst(properties, '_approvalMeta'));
  if (richMeta) return richMeta;
  if (readSchemaConst(properties, '_type') !== 'tool_approval') return null;
  return {
    type: 'tool_approval',
    title: readSchemaConst(properties, '_title') || 'Approval Required',
    toolName: readSchemaConst(properties, '_toolName'),
    acceptLabel: readSchemaConst(properties, '_acceptLabel') || 'Allow',
    rejectLabel: readSchemaConst(properties, '_rejectLabel') || 'Decline',
    cancelLabel: readSchemaConst(properties, '_cancelLabel') || 'Cancel'
  };
}

export function resolveElicitationSubmitAction(requestedSchema = null) {
  const meta = extractToolApprovalMeta(requestedSchema);
  return meta?.type === 'tool_approval' ? 'accept' : 'submit';
}

export function resolveElicitationTarget(source = {}, fallbackConversationId = '') {
  const direct = source?.elicitation && typeof source.elicitation === 'object'
    ? { ...source.elicitation, ...source }
    : source;
  const callbackURL = String(direct?.callbackURL || direct?.callbackUrl || '').trim();
  const match = callbackURL.match(/\/v1\/(?:api\/)?(?:conversations\/([^/]+)\/elicitation\/([^/?#]+)|elicitations\/([^/]+)\/([^/?#]+)\/resolve)/i);
  const callbackConversationId = match ? String(match[1] || match[3] || '').trim() : '';
  const callbackElicitationId = match ? String(match[2] || match[4] || '').trim() : '';
  const directConversationId = String(direct?.conversationId || direct?.ConversationId || '').trim();
  const directElicitationId = String(direct?.elicitationId || direct?.ElicitationId || '').trim();
  return {
    conversationId: callbackConversationId || directConversationId || String(fallbackConversationId || '').trim(),
    elicitationId: callbackElicitationId || directElicitationId,
    callbackURL,
  };
}

export function buildApprovalEditorState(meta = null) {
  return sdkBuildApprovalEditorState(meta);
}

export function serializeApprovalEditedFields(meta = null, state = {}) {
  return sdkSerializeApprovalEditedFields(meta, state);
}

export function elicitationDataBindingKey(elicitationId = '') {
  return `window.state.answers.elic_${String(elicitationId || 'local').trim() || 'local'}`;
}

export function collectElicitationFormValues({ dataBindingKey = '', formWrapperId = '', schema = null, trackedValues = {} } = {}) {
  try {
    const path = String(dataBindingKey || '').split('.');
    let obj = window;
    for (const seg of path.slice(1)) {
      obj = obj?.[seg];
    }
    if (obj && typeof obj === 'object') {
      const values = obj?.values || obj?.data || obj;
      if (Object.keys(values).length > 0) return values;
    }
  } catch (_) {}

  if (trackedValues && typeof trackedValues === 'object' && Object.keys(trackedValues).length > 0) {
    return trackedValues;
  }

  try {
    const root = typeof document !== 'undefined' ? document.getElementById(formWrapperId) : null;
    if (!root) return {};
    const out = {};
    const fields = root.querySelectorAll('input, select, textarea');
    fields.forEach((el) => {
      const name = el.name || el.getAttribute('data-field') || el.id || '';
      if (!name) return;
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (type === 'checkbox') out[name] = !!el.checked;
      else out[name] = el.value;
    });
    if (schema?.properties) {
      for (const key of Object.keys(schema.properties)) {
        if (out[key] !== undefined) continue;
        const sel = [`[name="${key}"]`, `[id="${key}"]`, `[data-field="${key}"]`].join(',');
        const el = root.querySelector(sel);
        if (el) out[key] = el.value;
      }
    }
    return out;
  } catch (_) {
    return {};
  }
}

export function triggerElicitationFormSubmit(formWrapperId = '') {
  try {
    const root = typeof document !== 'undefined' ? document.getElementById(formWrapperId) : null;
    if (!root) return false;
    const btn = root.querySelector('button[type="submit"], input[type="submit"]');
    if (btn) {
      btn.click();
      return true;
    }
    const form = root.querySelector('form');
    if (form) {
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
        return true;
      }
      if (typeof form.submit === 'function') {
        form.submit();
        return true;
      }
    }
  } catch (_) {}
  return false;
}

export function isOrdinaryQuestion(item) {
  const mode = String(item?.mode || '').trim().toLowerCase();
  const schema = item?.requestedSchema;
  return (!mode || mode === 'form') && !item?.url
    && Object.keys(schema?.properties || {}).some(key => !key.startsWith('_'))
    && !extractToolApprovalMeta(schema) && !extractPlannerElicitationMeta(schema);
}

export function isPendingOrdinaryQuestion(item) {
  const status = String(item?.status || '').trim().toLowerCase();
  return (!status || ['pending', 'open', 'waiting_for_user', 'running'].includes(status)) && isOrdinaryQuestion(item);
}

export function isInlineQuestion(item, conversationId) {
  return !!conversationId && item?.conversationId === conversationId && isPendingOrdinaryQuestion(item);
}
