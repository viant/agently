import React from 'react';
import StandaloneForgeWindowSurface from './StandaloneForgeWindowSurface.jsx';
import { useSetting } from 'forge/core';
import {fetchSelectedWindow} from '../../services/windowDelivery.js';
import { installForgeGuestBridge } from '../../services/mcpApps/forgeGuestBridge.js';
import MCPUIVerifierRouteDebug from './MCPUIVerifierRouteDebug.jsx';
import { MCPUI_VERIFIER_ROUTE_WINDOW_KEY } from '../../services/mcpApps/mcpuiVerifierRouteDiagnostics.js';

export function parseJSONParam(raw = '') {
  const text = String(raw || '').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch (_) {
    return {};
  }
}

export function buildWindowPayload(windowKey, payload, parameters) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const normalizedWindowKey = String(windowKey || '').trim();
  const normalizedWindowId = `mcpui:${normalizedWindowKey}`;
  return {
    ...data,
    // A completed selected OPEN supplies one complete definition. Keep its definition
    // and original parameters together; dynamic frames need no second GET.
    ...(data?.view ? {
      inlineMetadata: JSON.parse(JSON.stringify(data)),
      openedWindowParameters: JSON.parse(JSON.stringify(parameters && typeof parameters === 'object' ? parameters : {})),
    } : {}),
    windowId: normalizedWindowId,
    windowKey: normalizedWindowKey,
    // Forge report/export flows derive draft artifact identity from container
    // ids. Hosted MCPUI windows historically only carried windowId/windowKey,
    // which left reportBuilder draft export inactive even when runtime rows
    // were visible. Mirror the hosted window identity onto Forge's conventional
    // id/stateKey fields so draft export can build a stable artifactRef.
    id: String(data?.id || normalizedWindowKey || normalizedWindowId).trim() || normalizedWindowId,
    stateKey: String(data?.stateKey || data?.id || normalizedWindowKey || normalizedWindowId).trim() || normalizedWindowId,
    // Resource provenance is routing metadata, not a display title.
    windowTitle: [data?.title, data?.viewMetadata?.title, data?.window?.title]
      .find(value => typeof value === 'string' && value.trim())?.trim() || 'Workspace',
    presentation: String(data?.presentation || 'hosted').trim() || 'hosted',
    region: String(data?.region || 'mcpui.bubble').trim() || 'mcpui.bubble',
    parameters: parameters && typeof parameters === 'object' ? parameters : {},
    isInTab: true,
  };
}

export {appendTargetContext} from '../../services/windowDelivery.js';

export async function loadSelectedWindow(windowKey, parameters, targetContext = {}, routing = {}) {
  const {payload} = await fetchSelectedWindow(windowKey, parameters, targetContext, routing);
  return buildWindowPayload(windowKey, payload, parameters);
}

export default function MCPUIForgeWindowPage() {
  const params = React.useMemo(() => new URLSearchParams(window.location.search), []);
  const windowKey = String(params.get('windowKey') || '').trim();
  const windowParams = React.useMemo(() => parseJSONParam(params.get('windowParams')), [params]);
  const { targetContext = {} } = useSetting();
  const targetKey = React.useMemo(() => JSON.stringify({
    platform: String(targetContext.platform || '').trim(),
    formFactor: String(targetContext.formFactor || '').trim(),
    surface: String(targetContext.surface || '').trim(),
    capabilities: Array.isArray(targetContext.capabilities)
      ? targetContext.capabilities.map((item) => String(item || '').trim()).filter(Boolean).sort()
      : [],
  }), [targetContext]);
  const [state, setState] = React.useState({
    loading: true,
    error: '',
    window: null,
  });

  React.useEffect(() => installForgeGuestBridge(window), []);

  React.useEffect(() => {
    let active = true;
    if (!windowKey) {
      setState({ loading: false, error: 'windowKey is required', window: null });
      return () => {};
    }
    loadSelectedWindow(windowKey, windowParams, targetContext)
      .then((openedWindow) => {
        if (!active) return;
        setState({
          loading: false,
          error: '',
          window: openedWindow,
          targetKey,
        });
      })
      .catch((err) => {
        if (!active) return;
        setState({
          loading: false,
          error: err?.message || 'Failed to load workspace window',
          window: null,
          targetKey,
        });
      });
    return () => {
      active = false;
    };
  }, [windowKey, windowParams, targetContext, targetKey]);

  if (state.loading || !state.error && state.targetKey !== targetKey) {
    return <div style={{ padding: 20, color: "var(--app-text-secondary, #475467)", fontFamily: 'var(--app-font-family, ui-sans-serif, system-ui, sans-serif)' }}>Loading workspace window...</div>;
  }
  if (state.error) {
    return <div style={{ padding: 20, color: "var(--agently-theme-status-danger-foreground, #b42318)", fontFamily: 'var(--app-font-family, ui-sans-serif, system-ui, sans-serif)' }}>{state.error}</div>;
  }
  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: "var(--app-surface, #f8fafc)" }}>
      {windowKey === MCPUI_VERIFIER_ROUTE_WINDOW_KEY ? <MCPUIVerifierRouteDebug /> : null}
      <StandaloneForgeWindowSurface selectedWindow={state.window} loadWindow={loadSelectedWindow} targetContext={targetContext} />
    </div>
  );
}
