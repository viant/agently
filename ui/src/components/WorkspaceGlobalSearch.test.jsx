// @vitest-environment jsdom
import React from 'react';
import {signal} from '@preact/signals-react';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {activeWindows, selectedTabId, selectedWindowId} from 'forge/core';
import WorkspaceGlobalSearch from './WorkspaceGlobalSearch.jsx';

const fixture = vi.hoisted(() => ({context: null, metadata: null}));
vi.mock('forge/components', async importOriginal => {
  const actual = await importOriginal();
  return {...actual, WindowContent: ({renderLayout}) => renderLayout(fixture)};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  activeWindows.value = [];
  selectedTabId.value = null;
  selectedWindowId.value = null;
});

it('keeps an authored result unavailable until its native control allows selection', async () => {
  vi.stubGlobal('ResizeObserver', class {observe() {} disconnect() {}});
  const openRecord = vi.fn(() => {selectedWindowId.value = 'record-detail';});
  const onNavigate = vi.fn();
  const windowForm = signal({
    searchAllowed: true, searchQuery: 'Field', searchCategory: 'all', searchStatus: 'ready',
    canOpen: false,
    searchGroups: {records: {visible: true, rows: [{id: 1, name: 'Field notes'}]}},
  });
  fixture.context = {signals: {windowForm, message: signal([])}, lookupHandler: () => openRecord};
  fixture.metadata = {view: {content: {containers: [
    {items: [
      {id: 'searchQuery', type: 'text'},
      {id: 'searchCategory', type: 'select', options: [{value: 'all', label: 'All'}, {value: 'records', label: 'Records'}]},
      {id: 'searchSubmit', type: 'button'},
    ]},
    {id: 'recordsResults', repeat: {iterator: {name: 'record'}, item: {
      id: 'record-${record.id}', type: 'button', scope: 'noop',
      readOnlyWhen: {source: 'windowform', field: 'canOpen', equals: false},
      on: [{event: 'onClick', handler: 'openRecord'}],
    }}},
  ]}}};
  render(<WorkspaceGlobalSearch mount={document.body} onNavigate={onNavigate}
    entry={{title: 'Search', action: {resourceUri: 'window://sample/search'}}}/>);
  fireEvent.focus(screen.getByRole('searchbox', {name: 'Global Search'}));

  const result = await screen.findByRole('button', {name: /Field notes/});
  expect(result.disabled).toBe(true);
  fireEvent.click(result);
  expect(openRecord).not.toHaveBeenCalled();

  await act(async () => {windowForm.value = {...windowForm.value, canOpen: true};});
  expect(result.disabled).toBe(false);
  await act(async () => {fireEvent.click(result);});
  expect(openRecord).toHaveBeenCalledOnce();
  expect(onNavigate).toHaveBeenCalledWith('record-detail');
});
