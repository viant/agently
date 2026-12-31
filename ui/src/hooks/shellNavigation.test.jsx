// @vitest-environment jsdom
import React from 'react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {activeWindows, getControlSignal, getMetadataSignal, removeWindow, selectedTabId, selectedWindowId, setWindowContext} from 'forge/core';
import {useSectionRecord} from './useSectionRecord.js';
import {useShellNavigation} from './useShellNavigation.js';
import {useConversationHeading} from './useConversationHeading.js';

const {getConversation} = vi.hoisted(() => ({getConversation: vi.fn()}));
vi.mock('../services/agentlyClient', () => ({client: {getConversation}}));

beforeEach(() => {window.history.replaceState(null, '', '/?retain=value'); window.localStorage.clear(); getConversation.mockReset();});
afterEach(cleanup);

it.each(['reader', 'manager'])('copies and reopens the visible %s table when both tables target the same record', role => {
  const root = {windowId:'directory', windowKey:'window://example/directory'};
  const child = {parentKey:root.windowId, windowId:'item', windowKey:'window://example/item',
    identityParameters:['EntityId'], parameters:{EntityId:[52]}};
  const link = {kind:'window', windowKey:child.windowKey, identityParameters:child.identityParameters,
    parameters:{EntityId:{source:'row', selector:'id', wrap:'array'}}};
  const containers = ['reader', 'manager'].map(id => ({
    visibleWhen:{source:'authorization', field:'principal.roles', contains:id},
    containers:[{id, dataSourceRef:'items', table:{columns:[{id:'name', link}]}}],
  }));
  const metadata = {dataSource:{items:{}}, view:{content:{containers}}};
  const destination = '["example","directory"]';
  const detail = () => new URLSearchParams(window.location.search).get('detail');
  const authorize = (...roles) => setWindowContext(root.windowId, {metadata, authorization:{principal:{roles}}});
  const mount = () => renderHook(() => {
    const navigation = useShellNavigation({enabled:true, section:'workspaces', destination});
    useSectionRecord(root, navigation);
  });
  try {
    window.history.replaceState(null, '', '/?'+new URLSearchParams({section:'workspaces', destination}));
    activeWindows.value = [root, child];
    selectedTabId.value = root.windowId;
    getMetadataSignal(root.windowId).value = metadata;
    getControlSignal(root.windowId+'DSitems').value = {loaded:true};
    authorize(role);
    const first = mount();
    selectedTabId.value = child.windowId;
    first.rerender();
    const address = JSON.stringify([role,'name','EntityId',52]);
    expect(detail()).toBe(address);
    first.unmount();
    selectedWindowId.value = selectedTabId.value = root.windowId;
    const reload = mount();
    expect(selectedWindowId.peek()).toBe(child.windowId);
    // A visible second table must retain its admitted address even if both are now visible.
    authorize('reader', 'manager');
    reload.rerender();
    expect(detail()).toBe(address);
    expect(window.history.state.agentlyShell.index).toBe(0);
    reload.unmount();
    selectedWindowId.value = selectedTabId.value = root.windowId;
    authorize(role === 'reader' ? 'manager' : 'reader');
    const denied = mount();
    expect(selectedWindowId.peek()).toBe(root.windowId);
    denied.unmount();
  } finally {
    removeWindow(child.windowId);
    removeWindow(root.windowId);
  }
});

it.each([
  {section:'workspaces', detail:'["items","name","EntityId",52]'},
  {section:'workspaces', destination:'["other"]', detail:'x'.repeat(513)},
])('does not carry an unbound record into a new destination on selection or reload %#', async query => {
  const destination = '["example","directory"]';
  window.history.replaceState(null, '', '/?'+new URLSearchParams({...query, retain:'yes'}));
  const mount = () => renderHook(() => {
    const [route, setRoute] = React.useState({section:'workspaces'});
    return useShellNavigation({...route, enabled:true, onRestore:setRoute});
  });
  const {result, unmount} = mount();
  expect(result.current.hasRecord).toBe(false);
  act(() => result.current.selectSection('workspaces', destination));
  const selected = () => {
    const params = new URL(window.location.href).searchParams;
    expect(params.get('destination')).toBe(destination);
    expect(params.has('detail')).toBe(false);
    expect(params.get('retain')).toBe('yes');
    expect(result.current.hasRecord).toBe(false);
  };
  selected();
  act(() => result.current.back());
  await waitFor(() => expect(result.current.canGoForward).toBe(true));
  act(() => result.current.forward());
  await waitFor(selected);
  unmount();
  const reloaded = mount();
  expect(reloaded.result.current.visit?.destination).toBe(destination);
  expect(reloaded.result.current.hasRecord).toBe(false);
});

it('keeps legacy path ownership and only intercepts while the section shell is enabled', () => {
  const restore = vi.fn();
  const {rerender, unmount} = renderHook(enabled => useShellNavigation({enabled, section: 'chat', conversationId: '', onRestore: restore}), {initialProps: false});
  const path = () => new CustomEvent('agently:conversation-path', {cancelable: true, detail: {pathname: '/conversation/example', conversationId: 'example'}});
  expect(window.dispatchEvent(path())).toBe(true);
  rerender(true);
  expect(window.dispatchEvent(path())).toBe(false);
  expect(window.location.pathname).toBe('/conversation/example');
  expect(window.location.search).toBe('?retain=value');
  expect(restore).toHaveBeenLastCalledWith(expect.objectContaining({section: 'chat', conversationId: 'example', selectionInProgress: true}));
  unmount();
  expect(window.dispatchEvent(path())).toBe(true);
});

it('restores section and conversation visits with native Back/Forward without adding a visit during restoration', async () => {
  const restored = vi.fn();
  const {result} = renderHook(() => {
    const [route, setRoute] = React.useState({section: 'chat', conversationId: ''});
    return useShellNavigation({...route, enabled: true, onRestore: entry => {
      setRoute(entry); restored(entry);
      if (!entry.selectionInProgress) window.dispatchEvent(new CustomEvent('agently:conversation-path', {cancelable: true, detail: {pathname: window.location.pathname, conversationId: entry.conversationId}}));
    }});
  });
  act(() => result.current.selectSection('workspaces'));
  expect(window.location.search).toContain('section=workspaces');
  const workspaces = window.history.state.agentlyShell;
  act(() => window.dispatchEvent(new CustomEvent('agently:conversation-path', {cancelable: true, detail: {pathname: '/conversation/second', conversationId: 'second'}})));
  expect(result.current.canGoBack).toBe(true);
  expect(result.current.canGoForward).toBe(false);
  act(() => result.current.back());
  await waitFor(() => expect(window.history.state.agentlyShell).toEqual(workspaces));
  expect(restored).toHaveBeenLastCalledWith(workspaces);
  expect(result.current.canGoForward).toBe(true);
  act(() => result.current.forward());
  await waitFor(() => expect(window.location.pathname).toBe('/conversation/second'));
  expect(window.history.state.agentlyShell.index).toBe(2);
  act(() => result.current.back());
  await waitFor(() => expect(result.current.canGoForward).toBe(true));
  act(() => result.current.selectSection('action:schedule'));
  expect(result.current.canGoForward).toBe(false);
  expect(window.history.state.agentlyShell.index).toBe(2);
});

it('loads only the conversation heading and ignores late or stale responses and another conversation’s updates', async () => {
  let resolveA, resolveB;
  getConversation.mockImplementation(id => new Promise(resolve => {if (id === 'a') resolveA = resolve; else resolveB = resolve;}));
  const {result, rerender} = renderHook(id => useConversationHeading(id), {initialProps: 'a'});
  expect(getConversation).toHaveBeenCalledWith('a', {includeTranscript: false});
  rerender('b');
  act(() => window.dispatchEvent(new CustomEvent('agently:conversation-meta-updated', {detail: {id: 'b', patch: {title: 'Updated B'}}})));
  await act(async () => {resolveA({id: 'a', title: 'Old A'}); resolveB({id: 'b', title: 'Old B'});});
  expect(result.current).toBe('Updated B');
  act(() => window.dispatchEvent(new CustomEvent('agently:conversation-title-seed', {detail: {id: 'a', title: 'Another A'}})));
  expect(result.current).toBe('Updated B');
  rerender('');
  expect(result.current).toBe('New Chat');
});

it('keeps a readable title when heading lookup fails', async () => {
  getConversation.mockRejectedValue(new Error('offline'));
  const {result} = renderHook(() => useConversationHeading('unavailable'));
  await act(async () => {});
  expect(result.current).toBe('Conversation');
});

it('restores catalog destination IDs from links and keeps each visit distinct', async () => {
  const first = JSON.stringify(['business', 'browse', 'accounts']);
  const second = JSON.stringify(['business', 'browse', 'projects']);
  window.history.replaceState(null, '', `/?retain=value&section=workspaces&destination=${encodeURIComponent(first)}`);
  const restore = vi.fn();
  const {result, unmount} = renderHook(() => useShellNavigation({enabled: true, section: 'workspaces', conversationId: 'chat-a', onRestore: restore}));
  expect(restore).toHaveBeenLastCalledWith(expect.objectContaining({section: 'workspaces', destination: first}));
  act(() => result.current.selectSection('workspaces', second));
  expect(new URL(window.location.href).searchParams.get('destination')).toBe(second);
  expect(window.location.search).toContain('retain=value');
  act(() => result.current.back());
  await waitFor(() => expect(new URL(window.location.href).searchParams.get('destination')).toBe(first));
  expect(restore).toHaveBeenLastCalledWith(expect.objectContaining({destination: first}));
  act(() => result.current.forward());
  await waitFor(() => expect(new URL(window.location.href).searchParams.get('destination')).toBe(second));
  act(() => result.current.selectSection('chat', second));
  expect(new URL(window.location.href).searchParams.has('destination')).toBe(false);
  expect(restore).toHaveBeenLastCalledWith(expect.objectContaining({destination: ''}));
  unmount();
});
