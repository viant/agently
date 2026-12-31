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

it('does not invent an empty history when no search has run', async () => {
  vi.stubGlobal('ResizeObserver', class {observe() {} disconnect() {}});
  const windowForm = signal({searchAllowed: true, searchQuery: '', searchCategory: 'all', searchStatus: 'idle'});
  fixture.context = {signals: {windowForm, message: signal([])}, lookupHandler: () => vi.fn()};
  fixture.metadata = {view: {content: {containers: [{items: [
    {id: 'searchQuery', type: 'text'},
    {id: 'searchCategory', type: 'select', options: [{value: 'all', label: 'All'}]},
    {id: 'searchSubmit', type: 'button'},
  ]}]}}};
  render(<WorkspaceGlobalSearch mount={document.body}
    entry={{title:'Search',action:{resourceUri:'window://sample/search',providerIdentity:'source'}}}/>);
  fireEvent.focus(screen.getByRole('searchbox', {name:'Global Search'}));
  expect(screen.queryByText('No recent items.')).toBeNull();
  await act(async () => { windowForm.value = {...windowForm.value, searchFeedback: 'Enter a search term.'}; });
  expect(await screen.findByText('Enter a search term.')).toBeTruthy();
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

it.each(['admitted', 'stale', 'wrong id', 'foreign'])('routes a declared search result via its live control: %s', async scenario => {
  vi.stubGlobal('ResizeObserver', class {observe() {} disconnect() {}});
  const groups = {records: {visible: true, rows: [{id: 7, name: 'Field notes'}]}};
  const windowForm = signal({searchAllowed:true, searchQuery:'Field', searchCategory:'all', searchStatus:'ready', searchGroups:groups});
  const uri = 'window://sample/list';
  const route = {destination:'["sample","records"]', detail:['items','name','Id',scenario === 'wrong id' ? 8 : 7]};
  const activate = vi.fn(({event}) => {
    if (scenario === 'stale') windowForm.value = {...windowForm.value, searchGroups:{}};
    return event?.detail === 'record' && route;
  });
  fixture.context = {signals:{windowForm, message:signal([])}, lookupHandler:()=>activate};
  fixture.metadata = {
    window:{navigation:{records:{title:'Records',resourceUri:scenario === 'foreign' ? 'window://foreign/list' : uri}}},
    view:{content:{containers:[
      {items:[{id:'searchQuery',type:'text'},{id:'searchCategory',type:'select',options:[{value:'records',label:'Records'}]},{id:'searchSubmit',type:'button'}]},
      {id:'recordsResults',repeat:{iterator:{name:'row'},item:{id:'open-${row.id}',type:'button',on:[{event:'onClick',handler:'openRecord'}]}}},
    ]}},
  };
  const onRecord = vi.fn(()=>true), onNavigate = vi.fn();
  render(<WorkspaceGlobalSearch mount={document.body} onRecord={onRecord} onNavigate={onNavigate}
    entry={{title:'Search',action:{resourceUri:'window://sample/search',providerIdentity:'source'}}}/>);
  const input = screen.getByRole('searchbox', {name:'Global Search'});
  fireEvent.focus(input);
  const result = await screen.findByRole('button', {name:/Field notes/});
  await act(async () => { fireEvent.click(result); });
  expect(activate).toHaveBeenCalledTimes(scenario === 'foreign' ? 0 : 1);
  expect(onNavigate).not.toHaveBeenCalled();
  if (scenario === 'admitted') {
    expect(onRecord).toHaveBeenCalledWith(uri, 'source', route.destination, JSON.stringify(route.detail));
    expect(input.getAttribute('aria-expanded')).toBe('false');
  } else {
    expect(onRecord).not.toHaveBeenCalled();
  }
});

it('uses the authored category change to narrow results and expand the selected group', async () => {
  vi.stubGlobal('ResizeObserver', class {observe() {} disconnect() {}});
  const projects = [{id: 1, name: 'Field notes'}, {id: 2, name: 'Field journal'}];
  const documents = [{id: 3, name: 'Field guide'}];
  const allGroups = {
    projects: {visible: true, rows: projects.slice(0, 1), more: true},
    documents: {visible: true, rows: documents},
  };
  const windowForm = signal({
    searchAllowed: true, searchQuery: 'Field', searchCategory: 'all', searchStatus: 'ready',
    searchGroups: allGroups,
  });
  const setCategory = vi.fn(({value}) => {
    windowForm.value = {...windowForm.value, searchCategory: value,
      searchGroups: value === 'all' ? allGroups : {
        [value]: {visible: true, rows: value === 'projects' ? projects : documents},
      }};
  });
  fixture.context = {signals: {windowForm, message: signal([])},
    lookupHandler: name => name === 'Search.setCategory' ? setCategory : undefined};
  fixture.metadata = {view: {content: {containers: [
    {items: [
      {id: 'searchQuery', type: 'text'},
      {id: 'searchCategory', type: 'select', scope: 'windowForm', dataField: 'searchCategory',
        options: [{value: 'all', label: 'All'}, {value: 'projects', label: 'Projects'}, {value: 'documents', label: 'Documents'}],
        on: [{event: 'onChange', handler: 'Search.setCategory'}]},
      {id: 'searchSubmit', type: 'button'},
    ]},
    ...['projects', 'documents'].map(id => ({id: id + 'Results', repeat: {
      iterator: {name: 'record'}, item: {id: id + '-${record.id}', type: 'button', scope: 'noop'},
    }})),
  ]}}};
  render(<WorkspaceGlobalSearch mount={document.body} onNavigate={vi.fn()}
    entry={{title: 'Search', action: {resourceUri: 'window://sample/search'}}}/>);
  fireEvent.focus(screen.getByRole('searchbox', {name: 'Global Search'}));
  expect(await screen.findByRole('button', {name: /Field guide/})).toBeTruthy();
  expect(screen.queryByRole('button', {name: /Field journal/})).toBeNull();

  await act(async () => fireEvent.click(screen.getByRole('tab', {name: /^Projects/})));
  expect(setCategory).toHaveBeenLastCalledWith(expect.objectContaining({value: 'projects'}));
  expect(screen.getByRole('tab', {name: /^Projects/, selected: true})).toBeTruthy();
  expect(screen.getByRole('button', {name: /Field journal/})).toBeTruthy();
  expect(screen.queryByRole('button', {name: /Field guide/})).toBeNull();

  await act(async () => fireEvent.click(screen.getByRole('tab', {name: /^All/})));
  expect(screen.getByRole('button', {name: /Field guide/})).toBeTruthy();
  expect(screen.queryByRole('button', {name: /Field journal/})).toBeNull();

  await act(async () => fireEvent.click(screen.getByRole('button', {name: 'Show more Projects'})));
  expect(setCategory.mock.calls.map(([call]) => call.value)).toEqual(['projects', 'all', 'projects']);
  expect(screen.getByRole('button', {name: /Field journal/})).toBeTruthy();
  expect(screen.queryByRole('button', {name: /Field guide/})).toBeNull();
});
