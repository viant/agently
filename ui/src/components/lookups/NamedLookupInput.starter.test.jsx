// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, it, vi} from 'vitest';
import Composer from 'forge/components/chat/Composer.jsx';
import NamedLookupInput from './NamedLookupInput.jsx';
import {flattenStored, missingStarterLookup} from './tokens.js';

const bridge = vi.hoisted(() => ({
  clientId: 'example-client', sessionId: 'example-session', sessionHeader: 'Mcp-Session-Id', url: '/v1/ui/rpc',
}));
vi.mock('forge/core', async importOriginal => ({
  ...await importOriginal(),
  getActiveUIBridgeTransportContext: () => bridge,
  waitForUIBridgeReady: async () => true,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => {vi.unstubAllGlobals(); sessionStorage.clear();});

const prompt = 'Using the catalog, review the items available for /record and help me choose one.';
const starter = {id: 'startertask://measurement/default#choose', fingerprint: 'a'.repeat(64), prompt};
const picker = 'window://measurement/record-picker';
const entry = {
  name: 'record', title: 'Record', required: true, windowId: picker,
  pickerResource: {uri: picker}, providerIdentity: 'studio',
  pickerRoot: {version: '1', contentFingerprint: 'b'.repeat(64)},
  token: {store: '${id}', display: '${name}', modelForm: '${name} (record ID ${id})', queryInput: 'Name'},
};

const pressEnter = node => act(async () => node.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true})));

it('blocks a scoped starter until picker selection, then sends the selected name and ID', async () => {
  let complete;
  let select;
  const fetch = vi.fn(() => new Promise(resolve => {complete = resolve;}));
  vi.stubGlobal('fetch', fetch);
  const openWindow = vi.fn(() => new Promise(resolve => {select = resolve;}));
  const submit = vi.fn();
  const context = {metadata: {resource: {uri: 'window://system/chat/new', providerIdentity: 'local'}}, handlers: {window: {openWindow}}};
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const input = () => host.querySelector('[data-testid="chat-composer-input"]');
  const send = () => host.querySelector('[data-testid="chat-composer-send"]');
  try {
    await act(async () => root.render(<Composer appearance="document" draftValue={prompt} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{context, starterLookup: starter}}/>));
    const query = new URL(fetch.mock.calls[0][0], 'http://test').searchParams;
    expect(query.get('owner')).toBe('window://system/chat/new');
    expect(query.get('starterTaskId')).toBe(starter.id);
    expect(query.get('starterTaskFingerprint')).toBe(starter.fingerprint);
    expect(send().disabled).toBe(true);
    await pressEnter(input());
    expect(submit).not.toHaveBeenCalled();

    await act(async () => complete(Response.json({entries: [], starterEntries: [entry]})));
    const chip = host.querySelector('button[data-testid="named-lookup-chip-record"]');
    expect(chip?.textContent).toBe('Record');
    expect(chip.getAttribute('data-forge-variant')).toBe('ghost');
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
    expect(chip.tabIndex).toBe(0);
    expect(send().disabled).toBe(true);
    await pressEnter(chip);
    expect(host.querySelector('input[data-testid="named-lookup-inline-editor-record"]')).toBeNull();
    await pressEnter(input());
    expect(send().disabled).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledTimes(1);
    expect(openWindow.mock.calls[0][0].execution.args[4]).toMatchObject({providerIdentity: 'studio', resourceRef: {uri: picker}, pickerRoot: entry.pickerRoot});
    await act(async () => select({selected: {id: 42, name: 'Synthetic Record'}}));
    expect(host.querySelector('[data-token]')?.textContent).toBe('Synthetic Record');
    expect(send().disabled).toBe(false);
    await pressEnter(input());
    expect(submit).toHaveBeenCalledTimes(1);
    const {content, lookupSelections} = submit.mock.calls[0][0];
    expect(lookupSelections).toEqual([{token: '@{record:42 "Synthetic Record"}', pickerRoot: entry.pickerRoot}]);
    expect(missingStarterLookup(content + ' @{record:999 "Made Up"}', prompt, [entry], lookupSelections)).toBe('Record');
    expect(missingStarterLookup(content, prompt, [{...entry, pickerRoot: {...entry.pickerRoot, version: '2'}}], lookupSelections)).toBe('Record');
    expect(missingStarterLookup(content, prompt, [{...entry, pickerRoot: {...entry.pickerRoot, contentFingerprint: 'c'.repeat(64)}}], lookupSelections)).toBe('Record');
    expect(flattenStored(content, [entry])).toBe(
      'Using the catalog, review the items available for Synthetic Record (record ID 42) and help me choose one.',
    );
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('keeps a typed or restored token unverified until the canonical picker returns a selection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({entries: [], starterEntries: [entry]})));
  const submit = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const forged = prompt.replace('/record', '@{record:999 "Made Up"}');
  try {
    await act(async () => root.render(<Composer appearance="document" draftValue={forged} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{starterLookup: starter}}/>));
    const chip = host.querySelector('button[data-testid="named-lookup-chip-record"]');
    expect(chip.textContent).toBe('Record');
    expect(host.querySelector('[data-testid="chat-composer-send"]').disabled).toBe(true);
    await pressEnter(host.querySelector('[data-testid="chat-composer-input"]'));
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('fails closed for a scoped starter when the registry is stale or unsupported', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', {status: 403})));
  const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const submit = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Composer appearance="document" draftValue={prompt} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{starterLookup: starter}}/>));
    expect(host.querySelector('[role="status"]').textContent).toContain('lookups are unavailable');
    await pressEnter(host.querySelector('[data-testid="chat-composer-input"]'));
    expect(submit).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    consoleWarn.mockRestore();
    host.remove();
  }
});

it('disables the live picker while submitting and ignores a selection from before the pause', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({entries: [], starterEntries: [entry]})));
  let latePicker;
  const openWindow = vi.fn()
    .mockResolvedValueOnce({selected: {id: 42, name: 'Initial Record'}})
    .mockImplementationOnce(() => new Promise(resolve => {latePicker = resolve;}));
  let rejectSubmission;
  const submit = vi.fn(() => new Promise((_, reject) => {rejectSubmission = reject;}));
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const chip = () => host.querySelector('button[data-testid="named-lookup-chip-record"]');
  const input = () => host.querySelector('[data-testid="chat-composer-input"]');
  try {
    await act(async () => root.render(<Composer appearance="document" draftValue={prompt} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{context: {handlers: {window: {openWindow}}}, starterLookup: starter}}/>));
    await act(async () => chip().click());
    expect(chip().textContent).toBe('Initial Record');
    await act(async () => chip().click());
    expect(openWindow).toHaveBeenCalledTimes(2);
    await pressEnter(input());
    expect(submit.mock.calls[0][0].content).toContain('Initial Record');
    expect(chip().disabled).toBe(true);
    await act(async () => chip().click());
    await pressEnter(chip());
    expect(openWindow).toHaveBeenCalledTimes(2);
    await act(async () => rejectSubmission(new Error('Queue rejected')));
    expect(chip().disabled).toBe(false);
    await act(async () => latePicker({selected: {id: 99, name: 'Later Record'}}));
    expect(chip().textContent).toBe('Initial Record');
    expect(host.querySelector('[data-testid="chat-composer-send"]').disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('searches multiple starter selections through each declared source and rejects a changed binding', async () => {
  const makeEntry = (name, title) => ({
    ...entry, name, title, dataSource: name, dataSourceResource: {uri: `datasource://measurement/${name}`},
  });
  const entries = [makeEntry('record', 'Record'), makeEntry('group', 'Group')];
  const localPrompt = 'Compare /record with /group.';
  const localStarter = {...starter, prompt: localPrompt};
  const fetch = vi.fn(async (path, options) => {
    if (path.includes('/lookups/registry')) return Response.json({entries: [], starterEntries: entries});
    const {inputs, reference, providerIdentity} = JSON.parse(options.body);
    expect(providerIdentity).toBe('studio');
    const name = reference.uri.split('/').at(-1);
    expect(path).toContain(`/${name}/fetch`);
    const row = {record: {id: 42, name: 'Example record'}, group: {id: 77, name: 'Example group'}}[name];
    return Response.json({rows: String(row.id).includes(inputs.Name) || row.name.toLowerCase().includes(inputs.Name.toLowerCase()) ? [row] : []});
  });
  vi.stubGlobal('fetch', fetch);
  const submit = vi.fn();
  const openWindow = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const context = {handlers: {window: {openWindow}}};
    await act(async () => root.render(<Composer appearance="document" draftValue={localPrompt} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{context, starterLookup: localStarter, debounceMs: 0}}/>));
    const send = host.querySelector('[data-testid="chat-composer-send"]');
    expect(send.disabled).toBe(true);
    for (const [label, search, selected] of [['Record', '42', 'Example record'], ['Group', 'example', 'Example group']]) {
      const trigger = host.querySelector(`button[aria-label="${label}"]`);
      expect(trigger).toBeTruthy();
      await act(async () => trigger.click());
      const field = document.querySelector(`[aria-label="Search ${label} by name or ID"]`);
      expect(field).toBeTruthy();
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, search);
        field.dispatchEvent(new Event('input', {bubbles: true}));
      });
      await act(async () => {await new Promise(resolve => setTimeout(resolve, 40));});
      expect(fetch.mock.calls.some(([path, options]) => path.includes('/fetch') && JSON.parse(options.body).inputs.Name === search)).toBe(true);
      const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes(selected));
      expect(option).toBeTruthy();
      await act(async () => option.querySelector('a').click());
      expect(host.querySelector(`button[aria-label="${label}, ${selected}"]`)).toBeTruthy();
      expect(send.disabled).toBe(label === 'Record');
    }
    await pressEnter(host.querySelector('[data-testid="chat-composer-input"]'));
    expect(openWindow).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
    const {content, lookupSelections} = submit.mock.calls[0][0];
    expect(missingStarterLookup(content, localPrompt, entries, lookupSelections)).toBe('');
    expect(missingStarterLookup(content, localPrompt, [{...entries[0], dataSourceResource: {uri: 'datasource://measurement/new'}}, entries[1]], lookupSelections)).toBe('Record');
    expect(lookupSelections[0]).toMatchObject({token: '@{record:42 "Example record"}',
      pickerRoot: entry.pickerRoot, lookupSource: {reference: entries[0].dataSourceResource, providerIdentity: 'studio'}});
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it.each([false, true])('uses only the admitted published window search (changed root: %s)', async stale => {
  const scopedEntry = {...entry, inputs: [{from: ':query', to: 'records:query', name: 'Name'}]};
  const fetch = vi.fn(async (path, options) => {
    if (path.includes('/lookups/registry')) return Response.json({entries: [], starterEntries: [scopedEntry]});
    const url = new URL(path, window.location.href);
    if (options.method === 'GET') {
      expect(decodeURIComponent(url.pathname.split('/').at(-1))).toBe(picker);
      expect(url.searchParams.get('clientId')).toBe(bridge.clientId);
      expect(url.searchParams.get('providerIdentity')).toBe('studio');
      expect(options.headers['Mcp-Session-Id']).toBe(bridge.sessionId);
      const hash = stale ? 'c'.repeat(64) : entry.pickerRoot.contentFingerprint;
      return Response.json({data: {
        view: {content: {id: 'picker'}},
        dataSource: {records: {service: {endpoint: 'agentlyAPI', uri: '/v1/api/datasources/records/fetch?cohort=1'}}},
      }}, {headers: {'X-Artifact-Hash': hash, 'X-Artifact-Version': '1', ETag: `"${hash}.cohort-v3"`}});
    }
    const metadataRequest = fetch.mock.calls.find(([url]) => url.includes('/agently/forge/window/'))?.[0];
    expect(url.searchParams.get('windowId')).toBe(new URL(metadataRequest, window.location.href).searchParams.get('windowId'));
    expect(url.searchParams.get('cohort')).toBe('1');
    expect(url.pathname).toBe('/v1/api/datasources/records/fetch');
    expect(options.headers['Mcp-Session-Id']).toBe(bridge.sessionId);
    const {inputs, reference} = JSON.parse(options.body);
    expect(reference).toBeUndefined();
    return Response.json({rows: inputs.Name === '42' ? [{id: 42, name: 'Example record'}] : []});
  });
  vi.stubGlobal('fetch', fetch);
  const submit = vi.fn();
  const openWindow = vi.fn();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const context = {handlers: {window: {openWindow}}};
    await act(async () => root.render(<Composer appearance="document" draftValue={prompt} onSubmit={submit}
      inputComponent={NamedLookupInput} inputProps={{context, starterLookup: starter, debounceMs: 0}}/>));
    await act(async () => host.querySelector('button[aria-label="Record"]').click());
    const field = document.querySelector('[aria-label="Search Record by name or ID"]');
    expect(field).toBeTruthy();
    if (stale) {
      expect(document.body.textContent).toContain('Could not load options.');
      expect(fetch.mock.calls.some(([path]) => path.includes('/fetch'))).toBe(false);
      expect(host.querySelector('[data-testid="chat-composer-send"]').disabled).toBe(true);
      return;
    }
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '42');
      field.dispatchEvent(new Event('input', {bubbles: true}));
    });
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 40));});
    const option = [...document.querySelectorAll('[role="option"]')].find(node => node.textContent.includes('Example record'));
    expect(option).toBeTruthy();
    await act(async () => option.querySelector('a').click());
    await pressEnter(host.querySelector('[data-testid="chat-composer-input"]'));
    expect(submit).toHaveBeenCalledOnce();
    const {content, lookupSelections} = submit.mock.calls[0][0];
    expect(missingStarterLookup(content, prompt, [scopedEntry], lookupSelections)).toBe('');
    expect(missingStarterLookup(content, prompt, [scopedEntry], [{...lookupSelections[0], lookupSource: null}])).toBe('Record');
    expect(missingStarterLookup(content, prompt, [{...scopedEntry, inputs: [{...scopedEntry.inputs[0], to: 'other:query'}]}], lookupSelections)).toBe('Record');
  } finally {
    expect(openWindow).not.toHaveBeenCalled();
    await act(async () => root.unmount());
    host.remove();
  }
});
