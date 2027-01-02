// @vitest-environment jsdom
import React, {useRef, useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {useSignals} from '@preact/signals-react/runtime';
import {activeWindows, removeWindow, SettingProvider} from 'forge/core';
import {restoreWindowsFromSnapshot} from 'forge/core/store/signals.js';
import {useShellNavigation} from '../hooks/useShellNavigation.js';
import AppSectionContent from './AppSectionContent.jsx';
import WorkspaceSidebar from './WorkspaceSidebar.jsx';

vi.mock('../services/agentlyClient', () => ({getAuthMeSilently: async () => ({subject:'example-reader'})}));
vi.mock('./Sidebar', () => ({default: () => null}));
vi.mock('./InlineReportWorkspace.jsx', () => ({default: () => null}));
vi.mock('./ToolFeedDetail.jsx', () => ({default: () => null}));
vi.mock('./mcpApps/AppRenderer.jsx', () => ({default: () => null}));
vi.mock('./ConversationAuditDestination.jsx', () => ({default: () => null, isConversationAuditWindow: () => false}));
vi.mock('forge/components', async () => ({
  WindowContent:(await import('forge/components/WindowContent.jsx')).default,
  WindowManager:(await import('forge/components/WindowManager.jsx')).default,
  Typography:(await import('forge/components/Typography.jsx')).default,
  typographyProps:(await import('forge/components/Typography.jsx')).typographyProps,
  Icon:(await import('forge/components/Icon.jsx')).default,
  SelectControl:(await import('forge/components/SelectControl.jsx')).default,
  Button:(await import('forge/components/Button.jsx')).default,
  EmptyState:(await import('forge/components/EmptyState.jsx')).default,
}));

const destination = JSON.stringify(['example','directory']);
const address = id => JSON.stringify(['items','name','EntityId',id]);
const listKey = 'window://example/directory';
const detailKey = 'window://example/detail';
const listMetadata = {
  namespace:'Directory',
  dataSource:{items:{autoFetch:true,service:{uri:'/items',endpoint:'appAPI'},selectors:{data:'rows'}}},
  view:{content:{id:'root',containers:[{id:'items',dataSourceRef:'items',fetchData:true,table:{columns:[{
    id:'name',type:'link',name:'Entry',link:{kind:'window',windowKey:detailKey,identityParameters:['EntityId'],
      parameters:{EntityId:{source:'row',selector:'id',wrap:'array'}}},
  }]}}]}},
};
const detailMetadata = {namespace:'Detail',view:{content:{id:'detail',items:[
  {id:'draft',type:'text',label:'Detail data',scope:'windowForm',dataField:'draft'},
]}}};

function SectionShell({waitForStartup}) {
  useSignals();
  const [route, setRoute] = useState(waitForStartup ? {section:'chat',destination:''} : {section:'workspaces',destination});
  const [windowId, setWindowId] = useState(null);
  const closedSectionWindowRef = useRef(null);
  const navigation = useShellNavigation({...route,enabled:true,onRestore:setRoute,waitForStartup});
  const entry = activeWindows.value.find(window => window.windowId === windowId);
  return <>
    <WorkspaceSidebar section={route.section} destination={route.destination}
      onSectionChange={navigation.selectSection} closedSectionWindowRef={closedSectionWindowRef}
      onSectionWindow={window => {
        if (window) closedSectionWindowRef.current = null;
        setWindowId(window?.windowId);
      }}/>
    <AppSectionContent window={entry} navigation={entry ? navigation : null} onCloseWindow={id => {
      if (id === windowId) closedSectionWindowRef.current = id;
      return removeWindow(id);
    }}/>
  </>;
}

function mountSection(detail, waitForStartup) {
  const params = new URLSearchParams({section:'workspaces',destination});
  if (detail) params.set('detail',detail);
  window.history.replaceState(null,'','/?'+params);
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  vi.stubGlobal('matchMedia',() => ({matches:false,addEventListener(){},removeEventListener(){}}));
  const json = data => new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
  vi.stubGlobal('fetch',vi.fn(async url => {
    const path = decodeURIComponent(new URL(String(url),'http://localhost').pathname);
    if (path.endsWith('/workspace/layout')) return json({workspaceId:'example',layout:{
      left:{navigation:{presentation:'sections'},history:{enabled:false}},
      applications:[{id:'example',title:'Example',menus:[{id:'directory',title:'Directory',
        action:{type:'window',resourceUri:listKey}}]}],
    }});
    if (path.endsWith('/items')) return json({rows:[{id:51,name:'First entry'},{id:52,name:'Second entry'}]});
    if (path.includes('/forge/window/') && path.endsWith('/directory')) return json({data:listMetadata});
    if (path.includes('/forge/window/') && path.endsWith('/detail')) return json({data:detailMetadata});
    throw new Error(`Unexpected request ${path}`);
  }));
  render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}}
    connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}}>
    <SectionShell waitForStartup={waitForStartup}/>
  </SettingProvider>);
}

const entryFor = key => activeWindows.peek().find(window => window.windowKey === key);
const transportReady = () => window.dispatchEvent(new CustomEvent('forge:retry-window-metadata',{
  detail:{reason:'transport-ready'},
}));

afterEach(() => {
  cleanup();
  for (const window of [...activeWindows.peek()]) removeWindow(window.windowId);
  vi.unstubAllGlobals();
});

it('restores an addressed record after a startup snapshot keeps the list selected', async () => {
  let finish;
  mountSection(address(52), () => new Promise(resolve => { finish = resolve; }));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  expect(entryFor(listKey)).toBeUndefined();
  const list = {windowId:'restored-list',windowKey:listKey,region:'app.section'};
  expect(entryFor(detailKey)).toBeUndefined();
  const href = window.location.href;
  await act(async () => restoreWindowsFromSnapshot({windows:[list], selected:{tabId:list.windowId,windowId:list.windowId}}));
  await act(async () => finish(true));
  await screen.findByLabelText('Detail data');
  const opened = entryFor(detailKey);
  expect(opened.parameters).toEqual({EntityId:[52]});
  const parent = activeWindows.peek().find(entry => entry.windowId === opened.parentKey);
  expect(parent.windowKey).toBe(listKey);
  expect(parent.hostOpenState).not.toBe('historical_replay');
  expect(window.location.href).toBe(href);
});

it('keeps an explicitly closed destination closed when the transport becomes ready', async () => {
  mountSection();
  await screen.findByRole('button',{name:'First entry'});
  const original = entryFor(listKey);
  fireEvent.click(screen.getByTitle('Close Directory'));
  await waitFor(() => expect(entryFor(listKey)).toBeUndefined());
  await act(async () => transportReady());
  expect(entryFor(listKey)).toBeUndefined();

  fireEvent.click(screen.getByRole('button',{name:'Directory'}));
  await screen.findByRole('button',{name:'First entry'});
  expect(entryFor(listKey).windowId).not.toBe(original.windowId);
});

it.each([false,true])('restores the selected record when transport replaces the section root (copied address: %s)', async copied => {
  mountSection(copied ? address(52) : undefined);
  if (!copied) fireEvent.click(await screen.findByRole('button',{name:'Second entry'}));
  await screen.findByLabelText('Detail data');
  const original = entryFor(listKey);
  const originalDetail = entryFor(detailKey);
  const href = window.location.href;
  const historyEntry = window.history.state.agentlyShell;
  expect(new URL(href).searchParams.get('detail')).toBe(address(52));
  expect(originalDetail.parameters).toMatchObject({EntityId:[52]});

  await act(async () => restoreWindowsFromSnapshot({windows:[]}));
  await act(async () => transportReady());
  await screen.findByLabelText('Detail data');
  const replacement = entryFor(listKey);
  const replacementDetail = entryFor(detailKey);
  expect(replacement.windowId).not.toBe(original.windowId);
  expect(replacementDetail).toMatchObject({parentKey:replacement.windowId,parameters:{EntityId:[52]}});
  expect(window.location.href).toBe(href);
  expect(window.history.state.agentlyShell).toEqual(historyEntry);
});
