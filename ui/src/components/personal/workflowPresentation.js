import {createContext} from 'react';

// Compile layout metadata once per admitted layout revision, outside the
// queue poll and run loops. Executable capabilities stay with the host.
const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const list = (value) => (Array.isArray(value) ? value : []);

export function workflowPresentation(spec, actions = []) {
  const states = new Map();
  const reviews = new Map();
  const exportsByState = new Map();
  const shortcuts = new Set(list(spec?.bell?.shortcuts).filter((name) => typeof name === 'string'));
  const bell =
    spec?.bell?.enabled === true
      ? {
          provider: text(spec.bell.provider),
          label: text(spec.bell.label),
          title: text(spec.bell.title),
          icon: text(spec.bell.icon),
          // Shortcuts reference already-admitted actions. Never turn an arbitrary
          // URI, endpoint, or tool name in presentation metadata into a capability.
          windows: actions.filter(
            (entry) => shortcuts.has(entry.id) && entry.action?.type === 'window' && !entry.disabled
          ),
        }
      : null;
  for (const [key, value] of Object.entries(spec?.states || {})) {
    if (value && typeof value === 'object') {
      states.set(key, {label: text(value.label), review: value.review === true, result: text(value.result)});
    }
  }
  for (const [port, specRule] of Object.entries(spec?.reviews || {})) {
    if (!specRule || typeof specRule !== 'object') continue;
    const actions = list(specRule.actions).map((item) => ({
      label: text(item?.label),
      outcome: text(item?.outcome),
    }));
    if (
      !text(specRule.renderer) ||
      !actions.length ||
      actions.some((item) => !item.outcome || !item.label) ||
      new Set(actions.map((item) => item.outcome)).size !== actions.length
    )
      continue;
    const rule = {port, renderer: specRule.renderer, actions};
    const output = specRule.export;
    if (output != null) {
      if (!text(output.state) || !text(output.format) || !text(output.label)) continue;
      rule.export = {
        state: output.state,
        format: output.format,
        label: output.label,
        title: text(output.title),
      };
      exportsByState.set(output.state, rule);
    }
    reviews.set(port, rule);
  }
  return {states, reviews, exportsByState, bell};
}

export const emptyPresentation = workflowPresentation();
export const WorkflowPresentationContext = createContext(emptyPresentation);

// A workspace may declare its single shared presentation on an application
// or on a topbar entry (e.g. a workspace with externally supplied menus).
export function layoutPresentation(applications, actions = []) {
  let spec;
  for (const owner of [...(applications || []), ...actions]) {
    if (owner.disabled || owner.readOnly || !owner.parameters?.workflowUI) continue;
    if (spec) return emptyPresentation;
    spec = owner.parameters.workflowUI;
  }
  return spec ? workflowPresentation(spec, actions) : emptyPresentation;
}

export function selectTaskProviders(installed, actions, presentation) {
  return installed.flatMap((provider) => {
    if (provider.activation === 'workspace') {
      const bell = presentation?.bell;
      if (!bell || bell.provider !== provider.id) return [];
      if (!bell.label || !provider.presentation) return [provider];
      return [{...provider, label: bell.label, presentation: {...provider.presentation, label: bell.label}}];
    }
    // Preserve installed providers, including those with window triggers.
    if (
      provider.requiresWindow &&
      !actions?.some((entry) => entry.action?.resourceUri === provider.requiresWindow && !entry.disabled)
    )
      return [];
    return [provider];
  });
}
