// @vitest-environment jsdom
import {act, cleanup, renderHook} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {useShellNavigation} from './useShellNavigation.js';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

it('keeps a new chat location when the initial record is still waiting for startup', async () => {
  const initial = new URLSearchParams({section: 'workspaces', destination: 'directory', detail: 'record'});
  window.history.replaceState(null, '', `/?${initial}`);
  let signalReady;
  const ready = new Promise(resolve => { signalReady = resolve; });
  const waitForStartup = vi.fn(() => ready);
  const restore = vi.fn();
  const {result} = renderHook(() => useShellNavigation({
    enabled: true,
    section: 'chat',
    conversationId: '',
    onRestore: restore,
    waitForStartup,
  }));
  expect(waitForStartup).toHaveBeenCalledWith(0);
  expect(restore).not.toHaveBeenCalled();

  act(() => {
    const next = new URL(window.location.href);
    next.searchParams.set('starter', 'next');
    window.history.pushState(window.history.state, '', next);
    window.dispatchEvent(new Event('forge:chat-location'));
  });
  expect(result.current.canGoBack).toBe(true);

  await act(async () => { signalReady(true); });
  expect(restore).not.toHaveBeenCalled();
  expect(new URLSearchParams(window.location.search).get('starter')).toBe('next');
});
