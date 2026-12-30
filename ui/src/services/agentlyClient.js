/**
 * Singleton AgentlyClient instance for the v1 UI.
 *
 * Base URL is derived from the single source of truth in endpoint.js,
 * which reads DATA_URL from .env (injected by Vite at build time).
 * All services and components should import `client` from this module
 * instead of using raw fetch / httpClient.
 */
import { AgentlyClient } from 'agently-core-ui-sdk';
import { sdkBaseURL } from '../endpoint';
import { APIRequestError, showToast, redirectToLogin } from './httpClient';
import { workspaceStyleAccountKey } from './workspaceStyles';

let authRecoveryInFlight = null;
let oauthConfigInFlight = null;
let authMeInFlight = null;
let authMeCacheReady = false;
let authMeRecoveryPending = false;
let authMeCacheValue = null;
let unauthorizedLatched = false;
let protocolSessionOwner = '';
const workspaceMetadataInFlight = new Map();
const workspaceMetadataCache = new Map();
let workspaceMetadataGeneration = 0;
const AUTH_REQUEST_TIMEOUT_MS = 4500;

function workspaceMetadataCacheKey(targetContext = null) {
  const platform = String(targetContext?.platform || '').trim();
  const formFactor = String(targetContext?.formFactor || '').trim();
  const surface = String(targetContext?.surface || '').trim();
  const capabilities = Array.isArray(targetContext?.capabilities)
    ? targetContext.capabilities.map((entry) => String(entry || '').trim()).filter(Boolean).sort()
    : [];
  return JSON.stringify({ platform, formFactor, surface, capabilities });
}

function dispatchAuthRecovered(accountKey = '') {
  unauthorizedLatched = false;
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('agently:authorized', {detail: {accountKey}}));
  } catch (_) {}
}

function requireLoginOnce() {
  if (unauthorizedLatched) return;
  unauthorizedLatched = true;
  redirectToLogin();
}

function clearAuthMeCache() {
  workspaceMetadataGeneration++;
  workspaceMetadataCache.clear();
  workspaceMetadataInFlight.clear();
  authMeInFlight = null;
  authMeCacheReady = false;
  authMeRecoveryPending = false;
  authMeCacheValue = null;
}

// Opaque account/cache generation for rejecting stale report restoration reads.
export function getReportRestoreScope() {
  return `${workspaceMetadataGeneration}:${protocolSessionOwner}`;
}

// Server-verified auth owner is stable across UI bridge reconnects/reloads.
// It partitions immutable browser window models only; every open still makes
// the host admission GET and binds the new UI instance.
export function getAuthenticatedWindowCacheScope() {
  const principal = authMeCacheValue?.subject || authMeCacheValue?.email || authMeCacheValue?.username || '';
  return authMeCacheReady && principal ? protocolSessionOwner : '';
}

function resetProtocolSession(owner = '', accountKey = '') {
  client.resetAgUiInteractions?.();
  protocolSessionOwner = owner;
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('agently:session-reset', {detail: {accountKey}}));
  }
}

async function fetchAuthEndpoint(path, readResponse) {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => {
    controller.abort(new DOMException('Authentication request timed out', 'TimeoutError'));
  }, AUTH_REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${sdkBaseURL}${path}`, {
      method: 'GET',
      credentials: 'include',
      headers: {
        Accept: 'application/json'
      },
      signal: controller.signal,
    });
    return await readResponse(response);
  } finally {
    globalThis.clearTimeout(timer);
    // Release unread bodies for status-only probes and unsuccessful responses.
    controller.abort();
  }
}

export async function getAuthProvidersSilently() {
  try {
    const payload = await fetchAuthEndpoint('/api/auth/providers', response => response.ok ? response.json() : null);
    if (Array.isArray(payload?.providers)) return payload.providers;
    if (Array.isArray(payload)) return payload;
  } catch (_) {}
  return [];
}

async function probeAuthMe() {
  return fetchAuthEndpoint('/api/auth/me', response => response.status === 200);
}

export async function getAuthMeSilently({refresh = false} = {}) {
  if (authMeCacheReady && !refresh && !authMeInFlight) {
    return authMeCacheValue;
  }
  if (authMeInFlight) {
    return authMeInFlight;
  }
  const ownerGeneration = workspaceMetadataGeneration;
  authMeInFlight = fetchAuthEndpoint('/api/auth/me', async response => {
    if (ownerGeneration !== workspaceMetadataGeneration) return null;
    const {status} = response;
    // Core omits the auth routes when the workspace has no auth extension.
    // A missing route cannot invalidate an already verified session.
    if (status === 404 && !protocolSessionOwner) return {status};
    if (status === 401 || status === 403) return {status};
    if (status !== 200) {
      throw new APIRequestError(`auth/me failed with HTTP ${status}`, {
        path: `${sdkBaseURL}/api/auth/me`, status, transient: true,
      });
    }
    return {status, principal: await response.json()};
  }).catch(cause => {
    if (ownerGeneration !== workspaceMetadataGeneration) return null;
    // Initial discovery is shared with appearance and navigation. Wake both
    // consumers when a later probe verifies the session after a failed read.
    if (!authMeCacheReady) authMeRecoveryPending = true;
    throw cause;
  }).then(result => {
    if (!result || ownerGeneration !== workspaceMetadataGeneration) return null;
    const recovered = authMeRecoveryPending;
    authMeRecoveryPending = false;
    if (result.status === 200) {
      const next = result.principal;
      // This server-issued fence changes on account/credential rotation. It
      // only invalidates cached UI state and is never sent as authorization.
      const principalId = next?.subject || next?.email || next?.username || '';
      const owner = JSON.stringify([next?.provider || '', principalId, next?.sessionBinding || '']);
      const changed = Boolean(protocolSessionOwner && protocolSessionOwner !== owner);
      if (changed) clearAuthMeCache();
      authMeCacheValue = next;
      authMeCacheReady = true;
      if (changed) {
        const accountKey = workspaceStyleAccountKey(next, sdkBaseURL);
        resetProtocolSession(owner, accountKey);
        dispatchAuthRecovered(accountKey);
      } else {
        protocolSessionOwner = owner;
        if (recovered && principalId && !unauthorizedLatched) dispatchAuthRecovered();
      }
      return next;
    }
    if (refresh && protocolSessionOwner) {
      clearAuthMeCache();
      resetProtocolSession();
      requireLoginOnce();
    }
    authMeCacheValue = null;
    authMeCacheReady = true;
    return null;
  }).finally(() => {
    if (ownerGeneration === workspaceMetadataGeneration) authMeInFlight = null;
  });
  return authMeInFlight;
}

export async function recoverSessionSilently() {
  if (authRecoveryInFlight) return authRecoveryInFlight;
  authRecoveryInFlight = (async () => {
    try {
      if (await probeAuthMe()) {
        clearAuthMeCache();
        dispatchAuthRecovered();
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (await probeAuthMe()) {
        clearAuthMeCache();
        dispatchAuthRecovered();
        return true;
      }
      return false;
    } catch (_) {
      return false;
    } finally {
      authRecoveryInFlight = null;
    }
  })();
  return authRecoveryInFlight;
}

async function getOAuthConfigCached() {
  if (oauthConfigInFlight) return oauthConfigInFlight;
  oauthConfigInFlight = client.getOAuthConfig()
    .catch(() => null)
    .finally(() => {
      oauthConfigInFlight = null;
    });
  return oauthConfigInFlight;
}

export async function beginLogin() {
  if (typeof window === 'undefined') return false;
  clearAuthMeCache();
  resetProtocolSession();
  const oauthConfig = await getOAuthConfigCached();
  if (oauthConfig?.usePopupLogin === true) {
    return client.loginWithPopup({
      onSuccess: () => dispatchAuthRecovered(),
      onPopupBlocked: () => client.loginWithRedirect()
    });
  }
  client.loginWithRedirect();
  return true;
}

function apiErrorMessage(err) {
  const body = String(err?.body || '').trim();
  if (!body) return '';
  try {
    const parsed = JSON.parse(body);
    return String(parsed?.error || parsed?.message || '').trim();
  } catch (_) {
    return body;
  }
}

export const client = new AgentlyClient({
  baseURL: sdkBaseURL,
  interactionProtocol: 'ag-ui',
  observeNativeWork: true,
  browserMCP: {
    onApprovalRequired: (server) => showToast(`Waiting for approval of the ${server} browser connection in its local application. Your message has not been sent.`, { intent: 'primary', ttlMs: 120000 }),
  },
  useCookies: true,
  retries: 2,
  retryDelayMs: 250,
  retryStatuses: [408, 425, 429, 500, 502, 503, 504],
  timeoutMs: 0, // No timeout — agent queries can take minutes (tool elicitations, long chains)
  onUnauthorized: () => {
    resetProtocolSession();
    clearAuthMeCache();
    // A protected endpoint is authoritative. Probing auth/me here can report a
    // cookie-backed session as healthy even when its token is unusable, which
    // oscillates Root between the app shell and the sign-in screen.
    requireLoginOnce();
  },
  onError: (err) => {
    const status = err?.status || 0;
    if (status === 401 || status === 403) return;
    const transient = [408, 425, 429, 500, 502, 503, 504].includes(status);
    const message = apiErrorMessage(err);
    showToast(
      message || (status > 0
        ? (transient
            ? `Temporary API failure (${status}).`
            : `Request failed (${status}).`)
        : 'Network error — check your connection.'),
      { intent: transient ? 'warning' : 'danger' }
    );
  },
});

const rawGetWorkspaceMetadata = client.getWorkspaceMetadata.bind(client);
client.getWorkspaceMetadata = async function getWorkspaceMetadataCached(targetContext) {
  const key = workspaceMetadataCacheKey(targetContext);
  if (workspaceMetadataCache.has(key)) {
    return workspaceMetadataCache.get(key);
  }
  if (workspaceMetadataInFlight.has(key)) {
    return workspaceMetadataInFlight.get(key);
  }
  const generation = workspaceMetadataGeneration;
  const request = rawGetWorkspaceMetadata(targetContext)
    .then((payload) => {
      if (generation !== workspaceMetadataGeneration) throw new Error("Workspace metadata request superseded");
      workspaceMetadataCache.set(key, payload);
      return payload;
    })
    .finally(() => {
      if (workspaceMetadataInFlight.get(key) === request) workspaceMetadataInFlight.delete(key);
    });
  workspaceMetadataInFlight.set(key, request);
  return request;
};


/** Bypass metadata memoization for appearance reloads and standalone routes. */
export async function refreshWorkspaceMetadata(targetContext) {
  const generation = workspaceMetadataGeneration;
  const payload = await rawGetWorkspaceMetadata(targetContext);
  if (generation !== workspaceMetadataGeneration) throw new Error('Workspace metadata request superseded');
  workspaceMetadataCache.set(workspaceMetadataCacheKey(targetContext), payload);
  return payload;
}

export async function fetchWorkspaceStyleAsset(href) {
  const text = await client.getWorkspaceStyleAsset(href);
  return {ok: true, status: 200, text: async () => text};
}

const rawLogout = client.logout.bind(client);
client.logout = async function logoutAndClearWorkspace() {
  resetProtocolSession();
  clearAuthMeCache();
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('agently:logout'));
  return rawLogout();
};
