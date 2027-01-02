import { beforeEach, describe, expect, it, vi } from 'vitest';

const presetSession = vi.hoisted(() => ({configure: vi.fn(), clear: vi.fn()}));
const logoutRequest = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock('forge/utils/datePresetSession', () => ({
  createDatePresetSession: () => presetSession,
}));

vi.mock('agently-core-ui-sdk', () => ({
  AgentlyClient: class AgentlyClient {
    constructor(options = {}) {
      this.options = options;
    }

    getWorkspaceMetadata() {
      if (!globalThis.__workspaceMetadataResolvers) {
        return Promise.resolve({ appName: 'Agently' });
      }
      globalThis.__workspaceMetadataCalls = Number(globalThis.__workspaceMetadataCalls || 0) + 1;
      return new Promise((resolve) => {
        globalThis.__workspaceMetadataResolvers.push(resolve);
      });
    }

    getOAuthConfig() {
      return Promise.resolve({});
    }

    logout() { return logoutRequest(); }

    loginWithRedirect() {}

    loginWithPopup() {
      return Promise.resolve(false);
    }
  }
}));

vi.mock('./httpClient', async importOriginal => ({
  ...await importOriginal(),
  showToast: vi.fn(),
  redirectToLogin: vi.fn()
}));

describe('recoverSessionSilently', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('recovers an existing cookie-backed session and dispatches authorized', async () => {
    const listeners = [];
    globalThis.window = {
      dispatchEvent: (event) => listeners.push(event?.type || ''),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    globalThis.CustomEvent = globalThis.window.CustomEvent;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200
    });

    const { recoverSessionSilently } = await import('./agentlyClient.js');
    const ok = await recoverSessionSilently();

    expect(ok).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(listeners).toContain('agently:authorized');
  });

  it('uses a single in-flight recovery probe for concurrent callers', async () => {
    globalThis.window = {
      dispatchEvent: vi.fn(),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    globalThis.CustomEvent = globalThis.window.CustomEvent;
    let resolveFetch;
    globalThis.fetch = vi.fn().mockImplementation(() => new Promise((resolve) => {
      resolveFetch = resolve;
    }));

    const { recoverSessionSilently } = await import('./agentlyClient.js');
    const first = recoverSessionSilently();
    const second = recoverSessionSilently();
    resolveFetch({ status: 200 });

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('returns false after retrying when auth probe stays unauthorized', async () => {
    globalThis.window = {
      dispatchEvent: vi.fn(),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      },
      setTimeout: globalThis.setTimeout.bind(globalThis)
    };
    globalThis.CustomEvent = globalThis.window.CustomEvent;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 401
    });

    const { recoverSessionSilently } = await import('./agentlyClient.js');
    const ok = await recoverSessionSilently();

    expect(ok).toBe(false);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('getAuthMeSilently', () => {
  it('resets protocol state when the same subject receives a changed server session binding', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ status: 200, json: async () => ({ provider: 'session', subject: 'same-user', sessionBinding: 'binding-A' }) })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ provider: 'session', subject: 'same-user', sessionBinding: 'binding-B' }) });
    const { getAuthMeSilently, getReportRestoreScope } = await import('./agentlyClient.js');
    const { workspaceStyleAccountKey } = await import('./workspaceStyles.js');
    const { sdkBaseURL } = await import('../endpoint');
    await getAuthMeSilently();
    const original = getReportRestoreScope();
    const principal = await getAuthMeSilently({refresh: true});
    const events = window.dispatchEvent.mock.calls.map(([event]) => event);
    expect(events.map(event => event.type)).toEqual(['agently:session-reset', 'agently:authorized']);
    const accountKey = workspaceStyleAccountKey(principal, sdkBaseURL);
    expect(events.map(event => event.detail)).toEqual([{accountKey}, {accountKey}]);
    expect(getReportRestoreScope()).not.toBe(original);
  });

  it('does not publish an old in-flight identity after cache recovery supersedes it', async () => {
    vi.resetModules();
    const events = [];
    globalThis.window = { dispatchEvent: event => events.push(event.type) };
    globalThis.CustomEvent = class extends Event {};
    let releaseOld;
    globalThis.fetch = vi.fn()
      .mockReturnValueOnce(new Promise(resolve => { releaseOld = resolve; }))
      .mockResolvedValueOnce({ status: 200 })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ subject: 'current-user', sessionBinding: 'current-binding' }) });
    const { getAuthMeSilently, recoverSessionSilently } = await import('./agentlyClient.js');
    const old = getAuthMeSilently();
    await recoverSessionSilently();
    expect(await getAuthMeSilently()).toMatchObject({ subject: 'current-user' });
    releaseOld({ status: 200, json: async () => ({ subject: 'old-user', sessionBinding: 'old-binding' }) });
    expect(await old).toBeNull();
    expect(await getAuthMeSilently()).toMatchObject({ subject: 'current-user' });
    expect(events.filter(type => type === 'agently:session-reset')).toHaveLength(0);
  });

  it('does not clear the current identity when an old response body fails late', async () => {
    vi.resetModules();
    globalThis.window = { dispatchEvent: vi.fn() };
    globalThis.CustomEvent = class extends Event {};
    let rejectOldBody;
    const oldBody = vi.fn(() => new Promise((_resolve, reject) => { rejectOldBody = reject; }));
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({ status: 200, json: oldBody })
      .mockResolvedValueOnce({ status: 200 })
      .mockResolvedValueOnce({ status: 200, json: async () => ({ subject: 'current-user', sessionBinding: 'current-binding' }) });
    const { getAuthMeSilently, recoverSessionSilently } = await import('./agentlyClient.js');
    const old = getAuthMeSilently();
    await vi.waitFor(() => expect(oldBody).toHaveBeenCalledOnce());
    await recoverSessionSilently();
    await getAuthMeSilently();
    rejectOldBody(new Error('old response body closed'));
    expect(await old).toBeNull();
    expect(await getAuthMeSilently()).toMatchObject({ subject: 'current-user' });
  });

  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    globalThis.window = {
      dispatchEvent: vi.fn(),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    globalThis.CustomEvent = globalThis.window.CustomEvent;
  });

  it('starts without an identity when a workspace has no auth extension', async () => {
    const { getAuthMeSilently, getAuthenticatedWindowCacheScope } = await import('./agentlyClient.js');
    globalThis.fetch = vi.fn().mockResolvedValue({status: 404});
    const reads = await Promise.all([getAuthMeSilently(), getAuthMeSilently()]);
    expect(reads).toEqual([null, null]);
    expect(await getAuthMeSilently()).toBeNull();
    expect(getAuthenticatedWindowCacheScope()).toBe('');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(window.dispatchEvent).not.toHaveBeenCalled();
  });

  it('does not turn a missing route during session refresh into an anonymous session', async () => {
    const { getAuthMeSilently, getAuthenticatedWindowCacheScope } = await import('./agentlyClient.js');
    const principal = {subject: 'verified'};
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({status: 200, json: async () => principal})
      .mockResolvedValueOnce({status: 404});
    await getAuthMeSilently();
    const owner = getAuthenticatedWindowCacheScope();
    expect(owner).not.toBe('');
    await expect(getAuthMeSilently({refresh: true})).rejects.toMatchObject({status: 404});
    expect(await getAuthMeSilently()).toEqual(principal);
    expect(getAuthenticatedWindowCacheScope()).toBe(owner);
  });

  it('propagates a failed auth service on startup', async () => {
    const { getAuthMeSilently } = await import('./agentlyClient.js');
    globalThis.fetch = vi.fn().mockResolvedValue({status: 503});
    await expect(getAuthMeSilently()).rejects.toMatchObject({status: 503, transient: true});
  });

  it('reuses a single in-flight auth/me probe for concurrent callers', async () => {
    let resolveFetch;
    globalThis.fetch = vi.fn().mockImplementation(() => new Promise((resolve) => {
      resolveFetch = resolve;
    }));

    const { getAuthMeSilently } = await import('./agentlyClient.js');
    const first = getAuthMeSilently();
    const second = getAuthMeSilently();
    resolveFetch({
      status: 200,
      json: async () => ({ username: 'awitas' }),
    });

    expect(await first).toEqual({ username: 'awitas' });
    expect(await second).toEqual({ username: 'awitas' });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('returns cached auth/me data after the first successful probe', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      json: async () => ({ username: 'awitas' }),
    });

    const { getAuthMeSilently } = await import('./agentlyClient.js');
    expect(await getAuthMeSilently()).toEqual({ username: 'awitas' });
    expect(await getAuthMeSilently()).toEqual({ username: 'awitas' });
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it.each([true, false])('propagates a failed identity body and preserves the cache (warm=%s)', async warm => {
    const verified = {subject: 'first', sessionBinding: 'original'};
    const error = new SyntaxError('Incomplete identity response');
    globalThis.fetch = vi.fn();
    const { getAuthMeSilently } = await import('./agentlyClient.js');
    if (warm) {
      fetch.mockResolvedValueOnce({status: 200, json: async () => verified});
      await getAuthMeSilently();
    }
    fetch.mockResolvedValueOnce({status: 200, json: async () => { throw error; }});
    const first = getAuthMeSilently({refresh: true});
    const concurrent = getAuthMeSilently();
    await expect(first).rejects.toBe(error);
    await expect(concurrent).rejects.toBe(error);
    const next = {subject: 'first', sessionBinding: 'next'};
    fetch.mockResolvedValueOnce({status: 200, json: async () => next});
    expect(await getAuthMeSilently()).toEqual(warm ? verified : next);
    if (warm) expect(await getAuthMeSilently({refresh: true})).toEqual(next);
    expect(fetch).toHaveBeenCalledTimes(warm ? 3 : 2);
  });

  it('retains verified identity and the HTTP status when a refreshed probe is rate limited', async () => {
    const {getAuthMeSilently} = await import('./agentlyClient.js');
    const principal = {subject: 'first'};
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({status: 200, json: async () => principal})
      .mockResolvedValueOnce({status: 429});
    await getAuthMeSilently();
    await expect(getAuthMeSilently({refresh: true})).rejects.toMatchObject({
      name: 'APIRequestError', status: 429, transient: true,
    });
    expect(await getAuthMeSilently()).toEqual(principal);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps a protected endpoint login requirement latched after a cold probe recovers', async () => {
    const { client, getAuthMeSilently } = await import('./agentlyClient.js');
    client.options.onUnauthorized();
    globalThis.window.dispatchEvent.mockClear();
    globalThis.fetch = vi.fn()
      .mockRejectedValueOnce(new Error('Connection interrupted'))
      .mockResolvedValueOnce({status: 200, json: async () => ({subject: 'cookie-backed-user'})});
    await expect(getAuthMeSilently()).rejects.toThrow('Connection interrupted');
    await getAuthMeSilently();
    expect(globalThis.window.dispatchEvent.mock.calls.map(([event]) => event.type)).not.toContain('agently:authorized');
  });

  it('keeps the verified cache owner stable across reloads and separates another principal', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({status:200,json:async()=>({provider:'session',subject:'alice',sessionBinding:'binding-A'})});
    const first = await import('./agentlyClient.js');
    expect(first.getAuthenticatedWindowCacheScope()).toBe('');
    await first.getAuthMeSilently();
    const alice=first.getAuthenticatedWindowCacheScope();
    expect(alice).toContain('alice');
    vi.resetModules();
    const reloaded=await import('./agentlyClient.js');
    await reloaded.getAuthMeSilently();
    expect(reloaded.getAuthenticatedWindowCacheScope()).toBe(alice);
    vi.resetModules();
    globalThis.fetch = vi.fn().mockResolvedValue({status:200,json:async()=>({provider:'session',subject:'bob',sessionBinding:'binding-B'})});
    const other=await import('./agentlyClient.js');
    await other.getAuthMeSilently();
    expect(other.getAuthenticatedWindowCacheScope()).not.toBe(alice);
  });

  it('configures presets after identity verification and clears them on rotation and logout', async () => {
    const identity = (subject, sessionBinding) => ({
      status: 200,
      json: async () => ({provider: 'session', subject, sessionBinding}),
    });
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(identity('reader', 'first-binding'))
      .mockResolvedValueOnce(identity('other-reader', 'next-binding'));
    presetSession.configure.mockClear();
    presetSession.clear.mockClear();
    const first = {read: vi.fn(), write: vi.fn()};
    const second = {read: vi.fn(), write: vi.fn()};
    presetSession.configure.mockReturnValueOnce(first).mockReturnValueOnce(second);
    const api = await import('./agentlyClient.js');
    expect(api.datePresetSession).toBeUndefined();
    expect(presetSession.configure).not.toHaveBeenCalled();
    await api.getAuthMeSilently();
    expect(api.datePresetSession).toBe(first);
    expect(presetSession.configure).toHaveBeenLastCalledWith(
      'first-binding', JSON.stringify(['/v1', 'session', 'reader']),
    );
    expect(presetSession.clear).not.toHaveBeenCalled();
    await api.getAuthMeSilently({refresh: true});
    expect(api.datePresetSession).toBe(second);
    expect(presetSession.clear).toHaveBeenCalledOnce();
    expect(presetSession.configure).toHaveBeenLastCalledWith(
      'next-binding', JSON.stringify(['/v1', 'session', 'other-reader']),
    );
    expect(presetSession.clear.mock.invocationCallOrder[0]).toBeLessThan(
      presetSession.configure.mock.invocationCallOrder[1],
    );
    await api.client.logout();
    expect(presetSession.clear).toHaveBeenCalledTimes(2);
    expect(api.datePresetSession).toBeUndefined();
  });

  it.each([
    {status: 404},
    {status: 200, json: async () => ({provider: 'session', subject: 'reader'})},
    {status: 200, json: async () => ({provider: 'session', sessionBinding: 'unscoped-binding'})},
    {status: 200, json: async () => ({provider: 'jwt', subject: 'reader', sessionBinding: 'jwt-binding'})},
  ])('leaves presets disabled without a verified account and session binding', async response => {
    globalThis.fetch = vi.fn().mockResolvedValue(response);
    presetSession.configure.mockClear();
    const api = await import('./agentlyClient.js');
    await api.getAuthMeSilently();
    expect(presetSession.configure).not.toHaveBeenCalled();
    expect(api.datePresetSession).toBeUndefined();
  });

  it('keeps presets disabled for identity reads racing with server logout', async () => {
    const identity = {
      status: 200,
      json: async () => ({provider: 'session', subject: 'reader', sessionBinding: 'browser-binding'}),
    };
    let resolveIdentity;
    let resolveLogout;
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce(identity)
      .mockImplementationOnce(() => new Promise(resolve => { resolveIdentity = resolve; }))
      .mockResolvedValueOnce({status: 401});
    logoutRequest.mockImplementationOnce(() => new Promise(resolve => { resolveLogout = resolve; }));
    const api = await import('./agentlyClient.js');
    await api.getAuthMeSilently();
    presetSession.configure.mockClear();
    const pendingIdentity = api.getAuthMeSilently({refresh: true});
    const pendingLogout = api.client.logout();
    expect(api.datePresetSession).toBeUndefined();
    expect(await api.getAuthMeSilently()).toBeNull();
    expect(await api.recoverSessionSilently()).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);

    resolveIdentity(identity);
    expect(await pendingIdentity).toBeNull();
    resolveLogout();
    await pendingLogout;
    expect(await api.getAuthMeSilently()).toBeNull();
    expect(presetSession.configure).not.toHaveBeenCalled();
    expect(api.datePresetSession).toBeUndefined();
  });
});

describe('getAuthProvidersSilently', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    globalThis.window = {
      dispatchEvent: vi.fn(),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    globalThis.CustomEvent = globalThis.window.CustomEvent;
  });

  it('unwraps auth providers from either envelope or flat-array responses', async () => {
    globalThis.fetch = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ providers: [{ type: 'bff', name: 'oauth' }] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ([{ type: 'local', name: 'local' }]),
      });

    const { getAuthProvidersSilently } = await import('./agentlyClient.js');

    expect(await getAuthProvidersSilently()).toEqual([{ type: 'bff', name: 'oauth' }]);
    expect(await getAuthProvidersSilently()).toEqual([{ type: 'local', name: 'local' }]);
  });

  it('returns an empty provider list when the probe fails', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('timeout'));

    const { getAuthProvidersSilently } = await import('./agentlyClient.js');

    expect(await getAuthProvidersSilently()).toEqual([]);
  });
});

describe('client error toasts', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('uses API error body text when available', async () => {
    const { client } = await import('./agentlyClient.js');
    const { showToast } = await import('./httpClient');

    client.options.onError({
      status: 429,
      body: JSON.stringify({ error: "You can't run this schedule more than once per minute. Please wait before using Run Now again." })
    });

    expect(showToast).toHaveBeenCalledWith(
      "You can't run this schedule more than once per minute. Please wait before using Run Now again.",
      { intent: 'warning' }
    );
  });

  it('latches concurrent unauthorized failures without recovery polling or error toasts', async () => {
    globalThis.fetch = vi.fn();
    const { client } = await import('./agentlyClient.js');
    const { redirectToLogin, showToast } = await import('./httpClient');

    client.options.onUnauthorized();
    client.options.onUnauthorized();
    client.options.onError({ status: 401 });

    expect(redirectToLogin).toHaveBeenCalledTimes(1);
    expect(showToast).not.toHaveBeenCalled();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('beginLogin', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
  });

  it('uses same-tab redirect by default when popup login is not enabled', async () => {
    globalThis.window = {};

    const { beginLogin, client } = await import('./agentlyClient.js');
    client.getOAuthConfig = vi.fn().mockResolvedValue({});
    client.loginWithRedirect = vi.fn();
    client.loginWithPopup = vi.fn().mockResolvedValue(false);

    const ok = await beginLogin();

    expect(ok).toBe(true);
    expect(client.getOAuthConfig).toHaveBeenCalledTimes(1);
    expect(client.loginWithRedirect).toHaveBeenCalledTimes(1);
    expect(client.loginWithPopup).not.toHaveBeenCalled();
  });

  it('uses same-tab redirect when popup login is explicitly disabled', async () => {
    globalThis.window = {};

    const { beginLogin, client } = await import('./agentlyClient.js');
    client.getOAuthConfig = vi.fn().mockResolvedValue({ usePopupLogin: false });
    client.loginWithRedirect = vi.fn();
    client.loginWithPopup = vi.fn().mockResolvedValue(true);

    const ok = await beginLogin();

    expect(ok).toBe(true);
    expect(client.loginWithRedirect).toHaveBeenCalledTimes(1);
    expect(client.loginWithPopup).not.toHaveBeenCalled();
  });

  it('uses popup login only when workspace oauth config explicitly enables it', async () => {
    globalThis.window = {};

    const { beginLogin, client } = await import('./agentlyClient.js');
    client.getOAuthConfig = vi.fn().mockResolvedValue({ usePopupLogin: true });
    client.loginWithRedirect = vi.fn();
    client.loginWithPopup = vi.fn().mockResolvedValue(true);

    const ok = await beginLogin();

    expect(ok).toBe(true);
    expect(client.loginWithPopup).toHaveBeenCalledTimes(1);
    expect(client.loginWithRedirect).not.toHaveBeenCalled();
  });
});

describe('getWorkspaceMetadata cache', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.restoreAllMocks();
    globalThis.window = {};
    globalThis.__workspaceMetadataCalls = 0;
    globalThis.__workspaceMetadataResolvers = [];
  });

  it('reuses a single in-flight workspace metadata request for concurrent callers', async () => {
    const { client } = await import('./agentlyClient.js');

    const first = client.getWorkspaceMetadata();
    const second = client.getWorkspaceMetadata();
    const [resolveMetadata] = globalThis.__workspaceMetadataResolvers;
    resolveMetadata({ appName: 'Agently' });

    expect(await first).toEqual({ appName: 'Agently' });
    expect(await second).toEqual({ appName: 'Agently' });
    expect(globalThis.__workspaceMetadataCalls).toBe(1);
  });
});
