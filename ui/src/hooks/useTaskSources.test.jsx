// @vitest-environment jsdom
import React from 'react';
import {act, cleanup, renderHook, waitFor} from '@testing-library/react';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {useTaskSources} from './useTaskSources.js';
import {createTaskSource, requestMCP} from '../services/mcpTasks.js';

afterEach(cleanup);

function provider(id) {
  const resourceUri = `ui://${id}/ticket`;
  const request = vi.fn(async (_, method, params) => {
    if (method === 'resources/read') return {contents: [{
      uri: resourceUri, mimeType: 'application/json', text: JSON.stringify({
        version: 1, renderer: 'ticket', label: id, itemsField: 'tickets', titleField: 'summary',
      }),
    }]};
    if (params.name === 'total') return {structuredContent: {count: 2}};
    if (params.name === 'list') {
      const after = params.arguments.cursor;
      return {structuredContent: {tickets: [{id: after ? '2' : '1', summary: id}], nextCursor: after ? '' : 'opaque+/='}};
    }
    return {structuredContent: {id}};
  });
  return {id, label: id, resourceUri, request, countTool: 'total', listTool: 'list',
    viewTools: ['resolve'], views: {ticket: () => <div>{id}</div>}};
}

describe('MCP task sources', () => {
  it('loads counts alone in the background and keeps duplicate row IDs and opaque cursors provider-local', async () => {
    const configs = [provider('first'), provider('second')];
    const {result, rerender} = renderHook(open => useTaskSources(configs, true, 15000, open, 'a'), {initialProps: false});
    await waitFor(() => expect(result.current.groups.map(group => group.count)).toEqual([2, 2]));
    expect(configs[0].request.mock.calls.map(call => call[2].name)).toEqual(['total']);
    rerender(true);
    await waitFor(() => expect(result.current.groups.map(group => group.items[0]?.id)).toEqual(['1', '1']));
    act(() => result.current.groups[0].next());
    await waitFor(() => expect(result.current.groups[0].items[0]?.id).toBe('2'));
    expect(configs[0].request.mock.calls.at(-1)[2].arguments.cursor).toBe('opaque+/=');
    expect(result.current.groups[1].items[0].id).toBe('1');
    act(() => result.current.groups[0].previous());
    await waitFor(() => expect(result.current.groups[0].items[0]?.id).toBe('1'));
    const second = result.current.groups[1];
    act(() => second.choose(second.items[0]));
    await expect(result.current.selected.callTool('resolve', {})).resolves.toEqual({id: 'second'});
    await expect(result.current.selected.callTool('delete', {})).rejects.toThrow('unavailable');
    act(() => result.current.complete());
    expect(result.current.selected).toBeNull();
  });

  it('isolates failed resources and clears selection and pending reads when the session changes', async () => {
    const configs = [provider('ok'), provider('bad')];
    configs[1].request.mockImplementation(async (_, method) => method === 'resources/read'
      ? {contents: [{uri: configs[1].resourceUri, mimeType: 'text/html', text: '<script/>'}]} : {structuredContent: {count: 1}});
    const {result, rerender} = renderHook(enabled => useTaskSources(configs, enabled, 15000, true, 'a'), {initialProps: true});
    await waitFor(() => expect(result.current.groups[1].error).toBe(true));
    const first = result.current.groups[0];
    act(() => first.choose(first.items[0]));
    expect(result.current.selected.item.id).toBe('1');
    const signal = configs[0].request.mock.calls.at(-1)[3];
    act(() => window.dispatchEvent(new Event('agently:session-reset')));
    expect(signal.aborted).toBe(true);
    expect(result.current.selected).toBeNull();
    rerender(false);
    expect(result.current.groups).toEqual([]);
  });

  it('rejects an unknown renderer before listing or invoking actions', async () => {
    const config = provider('unknown');
    config.views = {};
    await expect(createTaskSource(config, config.request).list('')).rejects.toThrow('Unsupported');
    expect(config.request).toHaveBeenCalledTimes(1);
    await expect(requestMCP('https://external.invalid/mcp', 'tools/call', {})).rejects.toThrow('local');
  });
});

it('stops a removed task provider, clears the selection and ignores late data', async () => {
  const configured = provider('tasks');
  const {result, rerender} = renderHook(sources => useTaskSources(sources, true, 15000, true, 'a'), {initialProps: [configured]});
  await waitFor(() => expect(result.current.groups[0].items).toHaveLength(1));
  const group = result.current.groups[0];
  act(() => group.choose(group.items[0]));
  const signal = configured.request.mock.calls.at(-1)[3];
  rerender([]);
  expect(signal.aborted).toBe(true);
  expect(result.current.groups).toHaveLength(0);
  expect(result.current.selected).toBeNull();
  rerender([configured]);
  await waitFor(() => expect(result.current.groups[0].items).toHaveLength(1));
  expect(result.current.selected).toBeNull();
});
