import {getActiveUIBridgeTransportContext} from 'forge/core';

export function appendTargetContext(params, targetContext = {}) {
  const platform = String(targetContext.platform || '').trim();
  const formFactor = String(targetContext.formFactor || '').trim();
  const surface = String(targetContext.surface || '').trim();
  const capabilities = Array.isArray(targetContext.capabilities)
    ? targetContext.capabilities.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  if (platform) params.set('platform', platform);
  if (formFactor) params.set('formFactor', formFactor);
  if (surface) params.set('surface', surface);
  capabilities.forEach((capability) => params.append('capabilities', capability));
}

export async function fetchSelectedWindow(windowKey, parameters, targetContext = {}, routing = {}) {
  const requestParams = new URLSearchParams();
  appendTargetContext(requestParams, targetContext);
  // Catalog routing hints only; never carry another window's authority.
  if (routing.namespace) requestParams.set('namespace', routing.namespace);
  if (routing.providerIdentity) requestParams.set('providerIdentity', routing.providerIdentity);
  if (routing.resourceRef) requestParams.set('resourceRef', JSON.stringify(routing.resourceRef));
  if (routing.resolvedResource) requestParams.set('resolvedResource', JSON.stringify(routing.resolvedResource));
  if (routing.clientId) requestParams.set('clientId', routing.clientId);
  if (routing.windowId) requestParams.set('windowId', routing.windowId);
  // Admission uses the client selection parameters before returning the window.
  requestParams.set('applyPermission', 'true');
  requestParams.set('windowParams', JSON.stringify(parameters));
  const requestURL = `/v1/api/agently/forge/window/${encodeURIComponent(windowKey)}?${requestParams}`;
  const headers = {Accept: 'application/json'};
  const transport = routing.windowId ? getActiveUIBridgeTransportContext() : null;
  if (transport?.sessionId) headers[transport.sessionHeader] = transport.sessionId;
  const response = await fetch(requestURL, {
    method: 'GET',
    credentials: 'include',
    headers,
    signal: routing.signal,
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(message || `window fetch failed (${response.status})`);
  }
  return {payload: await response.json(), headers: response.headers};
}
