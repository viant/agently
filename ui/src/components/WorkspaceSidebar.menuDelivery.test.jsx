// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {useState} from 'react';
import {Classes} from '@blueprintjs/core';
import {saveBrowserWorkspaceVisibility,workspaceVisibilityScope,workspaceApplicationKey,visibilityKey} from '../services/personalWorkspace';
import {workspaceStyleAccountKey} from '../services/workspaceStyles';
import {sdkBaseURL} from '../endpoint';

const openWindow = vi.fn();
const getAuthMeSilently = vi.fn();
const sidebarRender = vi.fn();
const appearance = {themeId: 'baseline'};
const preferencesRequest = vi.hoisted(() => vi.fn());

vi.mock('../services/agentlyClient', () => ({ getAuthMeSilently }));
vi.mock('./WorkspaceStyleProvider.jsx', () => ({useWorkspaceStyle: () => ({state: appearance})}));
vi.mock('../services/httpClient', async () => {
 const original=await vi.importActual('../services/httpClient');
 return {...original,request:(path,options)=>path==='/v1/api/me/preferences'?preferencesRequest(path,options):original.request(path,options)};
});
vi.mock('./menuBarHelpers', () => ({ openWindow }));
vi.mock('./Sidebar', () => ({ default: props => {sidebarRender(props); return <div data-testid="conversation-sidebar" hidden={props.hidden}/>;} }));
// Use real shared primitives without loading unrelated report renderers.
vi.mock('forge/components', async () => {
  const {default: Typography, typographyProps} = await import('forge/components/Typography.jsx');
  const {default: Icon} = await import('forge/components/Icon.jsx');
  const {default: Button} = await import('forge/components/Button.jsx');
  return {Typography, typographyProps, Icon, Button};
});
vi.mock('forge/core', async () => {
  const {signal} = await import('@preact/signals-react');
  return {activeWindows: signal([]), selectedWindowId: signal(null), selectedTabId: signal(null),
    getFormSignal: vi.fn(() => signal({})), getWindowContext: vi.fn()};
});

let WorkspaceSidebar;
let windowSignals;

beforeAll(async () => {
  ({ default: WorkspaceSidebar } = await import('./WorkspaceSidebar.jsx'));
  windowSignals = await import('forge/core');
});

afterAll(() => {
  cleanup?.();
  window.close();
});

beforeEach(() => {
  appearance.themeId = 'baseline';
  delete appearance.componentSystem;
  delete appearance.mode;
  cleanup?.();
  window.localStorage.clear();
  openWindow.mockReset();
  sidebarRender.mockReset();
  windowSignals.activeWindows.value = [];
  windowSignals.selectedWindowId.value = null;
  windowSignals.selectedTabId.value = null;
  windowSignals.getFormSignal.mockReset().mockReturnValue({value: {}});
  windowSignals.getWindowContext.mockReset();
  getAuthMeSilently.mockReset().mockResolvedValue({ subject: 'menu-test-user' });
  preferencesRequest.mockReset().mockResolvedValue({workspace:{}});
  vi.stubGlobal('fetch', vi.fn());
});

it.each(['brand-one','brand-two'].flatMap(theme=>['light','dark'].flatMap(mode=>['first-editor','second-editor'].map(subject=>[theme,mode,subject]))))('keeps the same authorized navigation for %s in %s as %s',async(theme,mode,subject)=>{
  Object.assign(appearance,{themeId:theme,componentSystem:'shared',mode});
  getAuthMeSilently.mockResolvedValue({subject});
  preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true}});
  const payload=layoutPayload({applications:[{id:'records-app',title:'Records workspace',icon:'application',menus:[{id:'records',title:'Records',children:[{id:'list',title:'Record list',action:{type:'window',windowKey:'recordList'}}]}]}]});
  payload.layout.left.navigation.presentation='sections';
  fetch.mockResolvedValue(response(payload));
  const onSectionChange=vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  const trigger=await screen.findByRole('button',{name:'Records',exact:true});
  expect(trigger.closest('.app-secondary-rail-items')).not.toBeNull();
  expect(document.querySelector('.app-section-rail-footer button[aria-label^="Switch to "]')).toBeNull();
  expect(screen.queryByRole('button',{name:'My workspace',exact:true})).toBeNull();
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem',{name:'Record list',exact:true}));
  expect(onSectionChange).toHaveBeenCalledWith('workspaces',JSON.stringify(['records-app','records','list']));
});

it('keeps DS2 categories and additional application menus without a workspace switcher or personal entry', async () => {
  appearance.themeId = 'design-system-2';
  preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true}});
  const payload = layoutPayload({applications: [
    {id: 'first', title: 'First workspace', icon: 'application', menus: [{id: 'records', title: 'Records', children: [{id: 'list', title: 'Record list', action: {type: 'window', windowKey: 'recordList'}}]}]},
    {id: 'second', title: 'Second workspace', icon: 'chart', menus: [{id: 'history', title: 'Report history', action: {type: 'window', windowKey: 'reportHistory'}}]},
  ]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const manage = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onManageWorkspace={manage}/>);
  const category = await screen.findByRole('button', {name: 'Records'});
  expect(category.closest('.app-secondary-rail-items')).not.toBeNull();
  expect(screen.queryByRole('button', {name: 'First workspace', exact: true})).toBeNull();
  expect(screen.queryByRole('button', {name: 'My workspace', exact: true})).toBeNull();
  expect(screen.queryByRole('menu', {name: 'Applications'})).toBeNull();
  expect([...document.querySelectorAll('.app-section-rail-footer button')].map(button => button.getAttribute('aria-label')))
    .toEqual(['Manage Workspace', 'Reload navigation']);
  fireEvent.click(screen.getByRole('button', {name: 'Manage Workspace'}));
  expect(manage).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', {name: 'Second workspace'}));
  expect(screen.getByRole('button', {name: 'Records'})).not.toBeNull();
  expect([...document.querySelectorAll('.app-section-navigation svg')].every(icon => icon.classList.contains('lucide'))).toBe(true);
  expect((await screen.findByRole('menuitem', {name: 'Report history'})).querySelector('svg')).toBeNull();
});

it.each([['one', 'light', false], ['two', 'dark', true]])('combines workspace controls and published destinations in one rail for %s in %s', async (themeId, mode, drawerMode) => {
  Object.assign(appearance, {themeId, mode, componentSystem: 'shared'});
  const payload = layoutPayload({applications: [{id: 'library', title: 'Library', menus: [
    {id: 'list', title: 'Records', action: {type: 'window', windowKey: 'list'}},
  ]}], topbarActions: [
    {id: 'missing', title: 'Missing tool'},
    {id: 'locked', title: 'Locked tool', disabled: true, action: {type: 'window', windowKey: 'locked'}},
    {id: 'external', title: 'External help', action: {type: 'url', url: 'https://example.com/help'}},
  ]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn(), onDismiss = vi.fn();
  render(<WorkspaceSidebar section="workspaces" drawerMode={drawerMode} onDismiss={onDismiss} onSectionChange={onSectionChange}/>);
  const rail = await screen.findByRole('navigation', {name: 'App sections'});
  for (const name of ['Workspaces', 'Chat', 'External help', 'Overview', 'Records', 'Reload navigation']) {
    expect(rail.contains(screen.getByRole('button', {name})), name).toBe(true);
  }
  expect(rail.parentElement.querySelector('.app-section-menu')).toBeNull();
  expect(screen.queryByRole('button', {name: 'Missing tool'})).toBeNull();
  expect(screen.queryByRole('button', {name: 'Manage Workspace'})).toBeNull();
  expect(screen.getByRole('button', {name: 'Locked tool'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: 'Records'}));
  expect(onSectionChange).toHaveBeenCalledWith('workspaces', '["library","list"]');
  if (drawerMode) {
    fireEvent.keyDown(screen.getByRole('button', {name: 'Close navigation'}), {key: 'Escape'});
    expect(onDismiss).toHaveBeenCalledOnce();
  }
});

it('shows rail hints on hover and keyboard focus without activating a destination', async () => {
  Object.assign(appearance, {componentSystem: 'shared'});
  const payload = layoutPayload({applications: menuApplications});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const change = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={change}/>);
  const chat = await screen.findByRole('button', {name: 'Chat'});
  fireEvent.mouseEnter(chat);
  expect((await screen.findByRole('tooltip')).textContent).toBe('Chat');
  fireEvent.mouseLeave(chat);
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  const reload = screen.getByRole('button', {name: 'Reload navigation'});
  act(() => reload.focus());
  expect((await screen.findByRole('tooltip')).textContent).toBe('Reload navigation');
  expect(document.activeElement).toBe(reload);
  act(() => reload.blur());
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  expect(change).not.toHaveBeenCalled();
});

it('owns the built-in Scheduled Tasks icon while preserving other workspace icons', async () => {
  Object.assign(appearance, {themeId: 'brand-one', componentSystem: 'shared', mode: 'dark'});
  const schedule = {type: 'window', resourceUri: 'window://system/schedule'};
  const payload = layoutPayload({
    applications: menuApplications,
    topbarActions: [
      {id: 'schedule', title: 'Scheduled Tasks', action: schedule},
      {id: 'clock-override', title: 'Schedule With Clock Override', icon: 'lucide:clock-3', action: schedule},
      {id: 'custom-schedule', title: 'Custom Schedule', icon: 'lucide:flag', action: schedule},
      {id: 'other-action', title: 'Other Action', action: {type: 'window', windowKey: 'otherWindow'}},
    ],
  });
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces"/>);

  const scheduledTasks = await screen.findByRole('button', {name: 'Scheduled Tasks', exact: true});
  expect(scheduledTasks.querySelector('svg.lucide-rotate-cw-fading-clock')).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Schedule With Clock Override'}).querySelector('svg.lucide-clock-3')).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Custom Schedule'}).querySelector('svg.lucide-flag')).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Other Action'}).querySelector('svg.lucide-clock-3')).toBeTruthy();
});

it.each(['agently.personal-workspace','second'])('keeps the primary DS2 categories after restoring the previous %s collection', async activeApp => {
  appearance.themeId = 'design-system-2';
  preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true,presentation:'tiles'}});
  const payload=layoutPayload({applications:[
    {id:'first',title:'First workspace',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]},
    {id:'second',title:'Second workspace',menus:[{id:'reports',title:'Original report',action:{type:'report',resourceUri:'report://example/summary'}}]},
  ]});
  payload.layout.left.navigation.presentation='sections';
  window.localStorage.setItem('agently.layoutPreferences.v1:'+JSON.stringify([payload.workspaceId,'menu-test-user',payload.layout.id]),JSON.stringify({activeApp}));
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces"/>);
  expect(await screen.findByRole('button',{name:'Records',exact:true})).toBeTruthy();
  expect(screen.getByRole('button',{name:'Second workspace',exact:true})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'First workspace',exact:true})).toBeNull();
  expect(screen.queryByRole('button',{name:'My workspace',exact:true})).toBeNull();
  expect(screen.queryByRole('button',{name:'Open My workspace tiles',exact:true})).toBeNull();
});

it('shows even a single destination in the additional application hover menu on the DS2 rail', async () => {
  appearance.themeId = 'design-system-2';
  const payload = layoutPayload({applications: [
    {id:'primary',title:'Primary workspace',menus:[]},
    {id:'analysis',title:'Analysis workspace',providerIdentity:'analysis-owner',menus:[
      {id:'summary',title:'Original summary',action:{type:'report',resourceUri:'report://analysis/summary',parameters:{Period:'month'}}},
    ]},
  ]});
  const original = JSON.stringify(payload);
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  const entry = await screen.findByRole('button',{name:'Analysis workspace',exact:true});
  expect(entry.closest('.app-secondary-rail-items')).not.toBeNull();
  expect(screen.queryByRole('menu',{name:'Applications'})).toBeNull();
  fireEvent.mouseEnter(entry);
  fireEvent.mouseEnter(entry.parentElement);
  const option = await screen.findByRole('menuitem',{name:'Original summary',exact:true});
  expect(onSectionChange).not.toHaveBeenCalled();
  fireEvent.click(option);
  expect(onSectionChange).toHaveBeenCalledWith('workspaces','["analysis","summary"]');
  expect(payload.layout.applications[1].menus[0].action).toEqual(JSON.parse(original).layout.applications[1].menus[0].action);
});

it('uses the existing flyout for additional application menus and retains disabled destinations', async () => {
  appearance.themeId = 'design-system-2';
  const payload = layoutPayload({applications: [
    {id:'primary',title:'Primary workspace',menus:[]},
    {id:'review',title:'Review workspace',menus:[
      {id:'locked',title:'Unavailable record',disabled:true,action:{type:'window',windowKey:'locked'}},
      {id:'records',title:'Available records',action:{type:'window',resourceUri:'window://review/records',providerIdentity:'review-owner'}},
    ]},
  ]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Review workspace',exact:true}));
  const locked = await screen.findByRole('menuitem',{name:'Unavailable record',exact:true});
  expect(locked.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(locked);
  expect(onSectionChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('menuitem',{name:'Available records',exact:true}));
  expect(onSectionChange).toHaveBeenCalledWith('workspaces','["review","records"]');
});

it('renders multiple metadata-owned application entries and every option in a larger native menu', async () => {
  appearance.themeId = 'design-system-2';
  const options=Array.from({length:24},(_,index)=>({id:`option-${index}`,title:`Collection option ${index+1}`,action:{type:'window',windowKey:`collectionWindow${index}`}}));
  const payload=layoutPayload({applications:[
    {id:'primary',title:'Primary collection',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]},
    {id:'analysis',title:'Analysis collection',icon:'lucide:chart-no-axes-combined',menus:options},
    {id:'research',title:'Research collection',icon:'lucide:flask-conical',menus:[{id:'research',title:'Research records',action:{type:'window',windowKey:'research'}}]},
    {id:'future',title:'Future collection',icon:'not-installed',menus:[{id:'future',title:'Future records',action:{type:'window',windowKey:'future'}}]},
  ]});
  payload.layout.left.navigation.presentation='sections';
  const original=JSON.stringify(payload.layout.applications);
  fetch.mockResolvedValue(response(payload));
  const change=vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={change}/>);
  const analysis=await screen.findByRole('button',{name:'Analysis collection',exact:true});
  expect(analysis.querySelector('svg.lucide-chart-no-axes-combined')).not.toBeNull();
  expect(screen.getByRole('button',{name:'Research collection',exact:true}).querySelector('svg.lucide-flask-conical')).not.toBeNull();
  expect(screen.getByRole('button',{name:'Future collection',exact:true}).querySelector('svg.lucide-layout-grid')).not.toBeNull();
  fireEvent.mouseEnter(analysis);
  fireEvent.mouseEnter(analysis.parentElement);
  const menu=await screen.findByRole('menu',{name:'Analysis collection',exact:true});
  expect([...menu.querySelectorAll('[role="menuitem"]')].map(option=>option.textContent)).toEqual(options.map(option=>option.title));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('menuitem',{name:'Collection option 24',exact:true}));
  expect(change).toHaveBeenCalledWith('workspaces','["analysis","option-23"]');
  expect(JSON.stringify(payload.layout.applications)).toBe(original);
});

it('removes revoked direct applications from the DS2 rail on the native layout refresh', async () => {
  appearance.themeId = 'design-system-2';
  const initial = layoutPayload({applications:[
    {id:'primary',title:'Primary workspace',menus:[]},
    {id:'optional',title:'Optional workspace',menus:[{id:'records',title:'Optional records',action:{type:'window',windowKey:'optionalRecords'}}]},
  ]});
  initial.layout.left.navigation.presentation = 'sections';
  initial.layoutRevision = 'before-revocation';
  const next = structuredClone(initial);
  next.layout.applications.pop();
  next.layoutRevision = 'after-revocation';
  fetch.mockResolvedValueOnce(response(initial)).mockResolvedValue(response(next));
  render(<WorkspaceSidebar section="workspaces"/>);
  await screen.findByRole('button',{name:'Optional workspace',exact:true});
  await act(async()=>window.dispatchEvent(new Event('focus')));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Optional workspace',exact:true})).toBeNull());
  expect(screen.getByRole('button',{name:'Overview',exact:true})).not.toBeNull();
  expect(screen.queryByRole('button',{name:'Primary workspace',exact:true})).toBeNull();
});

it.each(['baseline','legacy'])('keeps additional applications in the native %s application tabs', async themeId => {
  appearance.themeId = themeId;
  const payload = layoutPayload({applications:[
    {id:'primary',title:'Primary workspace',menus:[]},
    {id:'optional',title:'Optional workspace',menus:[{id:'records',title:'Optional records',action:{type:'window',windowKey:'optionalRecords'}}]},
  ]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces"/>);
  expect(await screen.findByRole('tab',{name:'Optional workspace',exact:true})).not.toBeNull();
  expect(screen.queryByRole('button',{name:'Optional workspace',exact:true})).toBeNull();
});

it('keeps Manage Workspace available when DS2 applications are unavailable', async () => {
  appearance.themeId = 'design-system-2';
  const payload=layoutPayload({applications: []});
  payload.layout.left.navigation.presentation='sections';
  fetch.mockResolvedValue(response(payload));
  const manage=vi.fn();
  render(<WorkspaceSidebar section="workspaces" onManageWorkspace={manage}/>);
  await waitFor(() => expect(document.querySelector('.app-section-rail-footer')).not.toBeNull());
  const button=screen.getByRole('button', {name:'Manage Workspace'});
  expect(button.closest('.app-section-rail-footer')).not.toBeNull();
  fireEvent.click(button);
  expect(manage).toHaveBeenCalledOnce();
});

it.each(['chat','workspaces'])('retains the compact DS2 %s drawer dismissal and return focus', async section => {
  appearance.themeId = 'design-system-2';
  const payload = layoutPayload({applications: []});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const opener = document.createElement('button');
  opener.textContent = 'Open navigation';
  document.body.appendChild(opener);
  opener.focus();
  const onDismiss = vi.fn();
  const returnFocusRef = {current: opener};
  const props = {section, drawerMode:true, onDismiss, returnFocusRef};
  const mounted = render(<WorkspaceSidebar {...props} drawerHidden/>);
  await waitFor(() => expect(document.querySelector('.app-layout-sidebar.is-sections')).not.toBeNull());
  expect(document.querySelector('.app-layout-sidebar').hidden).toBe(true);
  expect(screen.queryByRole('dialog', {name:'Navigation'})).toBeNull();
  mounted.rerender(<WorkspaceSidebar {...props} drawerHidden={false}/>);
  expect(screen.getByRole('dialog', {name:'Navigation'})).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByRole('button', {name:section === 'chat' ? 'Chat' : 'Workspaces', exact:true}));
  fireEvent.keyDown(document.activeElement, {key:'Escape'});
  expect(onDismiss).toHaveBeenCalledOnce();
  mounted.rerender(<WorkspaceSidebar {...props} drawerHidden/>);
  expect(screen.queryByRole('dialog', {name:'Navigation'})).toBeNull();
  expect(document.querySelector('.app-layout-sidebar').hidden).toBe(true);
  expect(document.activeElement).toBe(opener);
  opener.remove();
});


it.each(['brand-one', 'brand-two'].flatMap(theme => ['light', 'dark'].flatMap(mode =>
  ['Records', 'Review workspace'].map(title => [theme, mode, title]))))(
  'dismisses workspace flyouts when the phone drawer closes: %s / %s / %s', async (theme, mode, title) => {
    Object.assign(appearance, {themeId: theme, componentSystem: 'shared', mode});
    const payload = layoutPayload({applications: [
      {id: 'records-app', title: 'Records workspace', menus: [{id: 'records', title: 'Records', children: [
        {id: 'list', title: 'Record list', action: {type: 'window', windowKey: 'recordList'}},
      ]}]},
      {id: 'review-app', title: 'Review workspace', menus: [
        {id: 'history', title: 'Review history', action: {type: 'window', windowKey: 'reviewHistory'}},
      ]},
    ]});
    payload.layout.left.navigation.presentation = 'sections';
    fetch.mockResolvedValue(response(payload));
    const opener = document.createElement('button');
    opener.textContent = 'Open navigation';
    document.body.appendChild(opener);
    opener.focus();
    const onDismiss = vi.fn();
    const props = {section: 'workspaces', drawerMode: true, returnFocusRef: {current: opener}, onDismiss};
    const mounted = render(<WorkspaceSidebar {...props}/>);
    const trigger = await screen.findByRole('button', {name: title, exact: true});
    fireEvent.mouseEnter(trigger);
    expect(await screen.findByRole('menu', {name: title, exact: true})).not.toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Close navigation', exact: true}));
    expect(onDismiss).toHaveBeenCalledOnce();
    mounted.rerender(<WorkspaceSidebar {...props} drawerHidden/>);
    await waitFor(() => expect(screen.queryByRole('menu', {name: title, exact: true})).toBeNull());
    expect(document.activeElement).toBe(opener);
    mounted.rerender(<WorkspaceSidebar {...props}/>);
    expect((await screen.findByRole('button', {name: title, exact: true})).getAttribute('aria-expanded')).toBe('false');
    opener.remove();
  }
);

function contextApplicationPayload() {
  const payload=layoutPayload({applications:[
    {id:'records-app',title:'Records workspace',scope:{keys:['entityId']},menus:[
      {id:'reports',title:'Reports',children:[{id:'summary',title:'Record summary',action:{type:'window',windowKey:'recordSummary',parameterBindings:{Entity:{from:'entityId',optional:true}}}}]},
    ]},
    {id:'review-app',title:'Review workspace',icon:'chart',providerIdentity:'review-provider',scope:{keys:['entityId','entityName']},menus:[
      {id:'entities',title:'Entity',scopeLabelKey:'entityName',action:{type:'window',resourceUri:'window://review/entities',providerIdentity:'review-provider',parameters:{Chooser:true},parameterBindings:{Entity:{from:'entityId',optional:true}}}},
    ]},
  ]});
  payload.layout.left.navigation.presentation='sections';
  return payload;
}

it('opens another application context selector from its DS2 menu while retaining collection and native scope ownership', async () => {
  appearance.themeId='design-system-2';
  const {applicationScope}=await import('../services/applicationScope');
  applicationScope.clear();
  const payload=contextApplicationPayload();
  fetch.mockResolvedValue(response(payload));
  openWindow.mockImplementation((key,title,refs,options)=>{
    const entry={windowId:`opened-${key}`,windowKey:key,parameters:options.parameters};
    windowSignals.activeWindows.value=[...windowSignals.activeWindows.value,entry];
    return entry;
  });
  windowSignals.activeWindows.value=[{windowId:'foreign-context',parameters:{entityId:999}}];
  windowSignals.selectedWindowId.value='foreign-context';
  function RoutedSidebar() {
    const [destination,setDestination]=useState('');
    return <WorkspaceSidebar section="workspaces" destination={destination} onSectionChange={(_,next='')=>setDestination(next)}/>;
  }
  render(<RoutedSidebar/>);
  const link=await screen.findByRole('button',{name:'Review workspace',exact:true});
  const primaryGroup=screen.getByRole('button',{name:'Reports',exact:true});
  expect(primaryGroup.compareDocumentPosition(link)&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(link);
  fireEvent.click(await screen.findByRole('menuitem',{name:'Entity',exact:true}));
  await waitFor(()=>expect(openWindow).toHaveBeenCalledWith('window://review/entities','Entity',[],expect.objectContaining({parameters:{Chooser:true},providerIdentity:'review-provider',region:'app.section'})));
  expect(screen.getByRole('button',{name:'Reports',exact:true})).toBeTruthy();
  expect(screen.getByRole('button',{name:'Review workspace',exact:true}).getAttribute('aria-current')).toBe('true');
  expect(screen.getByLabelText('Records workspace navigation')).toBeTruthy();
  await act(async()=>applicationScope.set({identity:{windowId:'opened-window://review/entities'}},{entityId:12,entityName:'Example entity'}));
  expect(applicationScope.inputs(payload.layout.applications[1]).entityId).toBe(12);
  expect(applicationScope.inputs(payload.layout.applications[0]).entityId).toBeUndefined();
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>String(url).includes('applicationId=review-app'))).toBe(true));
  fireEvent.click(screen.getByRole('button',{name:'Reports',exact:true}));
  fireEvent.click(await screen.findByRole('menuitem',{name:'Record summary',exact:true}));
  await waitFor(()=>expect(openWindow).toHaveBeenLastCalledWith('recordSummary','Record summary',[],expect.objectContaining({parameters:{}})));
  expect(screen.getByRole('button',{name:'Review workspace',exact:true}).getAttribute('aria-current')).toBeNull();
  applicationScope.clear();
});

it.each(['application','selector'])('retains the native disabled state of the %s in a DS2 context shortcut',async owner=>{
  appearance.themeId='design-system-2';
  const payload=contextApplicationPayload();
  if(owner==='application')payload.layout.applications[1].disabled=true;
  else payload.layout.applications[1].menus[0].disabled=true;
  fetch.mockResolvedValue(response(payload));
  const change=vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={change}/>);
  const link=await screen.findByRole('button',{name:'Review workspace',exact:true});
  expect(link.disabled).toBe(owner==='application');
  fireEvent.click(link);
  if(owner==='selector') {
    const option=await screen.findByRole('menuitem',{name:'Entity',exact:true});
    expect(option.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(option);
  }
  expect(change).not.toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();
});

it('honors hidden context menus instead of exposing a second path through a DS2 application shortcut',async()=>{
  appearance.themeId='design-system-2';
  const payload=contextApplicationPayload();
  preferencesRequest.mockResolvedValueOnce({workspace:{hiddenMenus:[JSON.stringify(['review-provider','review-app','entities'])]}});
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces"/>);
  await screen.findByRole('button',{name:'Reports',exact:true});
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Review workspace',exact:true})).toBeNull());
  expect(screen.queryByRole('button',{name:'Records workspace',exact:true})).toBeNull();
  expect(screen.queryByRole('menu',{name:'Applications',exact:true})).toBeNull();
});

it('uses workspace theme defaults for rail and flyout names and restores original names in other profiles', async () => {
  appearance.themeId = 'design-system-2';
  const payload = layoutPayload({applications: [{id:'example',providerIdentity:'example-provider',title:'Example',menus:[
    {id:'group',title:'Original group',children:[{id:'records',title:'Record list',action:{type:'window',windowKey:'recordList'}}]},
    {id:'people',title:'Original people',action:{type:'window',windowKey:'peopleList'}},
  ]}]});
  payload.layout.left.navigation.presentation = 'sections';
  payload.layout.left.navigation.labelsByTheme = {'design-system-2':{
    '["example-provider","example","group"]':'Records',
    '["example-provider","example","people"]':'People',
  }};
  fetch.mockResolvedValue(response(payload));
  const onSectionChange=vi.fn();
  const mounted=render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Records',exact:true}));
  const recordsMenu = await screen.findByRole('menu', {name: 'Records', exact: true});
  expect(recordsMenu.closest('.forge-navigation-flyout-body').querySelector('.forge-navigation-flyout-heading')).toBeNull();
  fireEvent.click(await screen.findByRole('menuitem',{name:'Record list',exact:true}));
  expect(onSectionChange).toHaveBeenCalledWith('workspaces','["example","group","records"]');
  expect(screen.getByRole('button',{name:'People',exact:true})).not.toBeNull();
  appearance.themeId='baseline';
  mounted.rerender(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  expect(screen.getByRole('button',{name:'Original group',exact:true})).not.toBeNull();
  expect(screen.getByRole('button',{name:'Original people',exact:true})).not.toBeNull();
  expect(screen.queryByRole('button',{name:'People',exact:true})).toBeNull();
});

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({'Content-Type': 'application/json'}),
    json: async () => payload,
  };
}

it('collapses nested menu groups independently and preserves leaf actions', async () => {
  fetch.mockResolvedValue(response(layoutPayload({applications: [{id: 'dsp', title: 'DSP', menus: [
    {id: 'management', title: 'Management', children: [
      {id: 'accounts', title: 'Accounts', children: [
        {id: 'records', title: 'Records', action: {type: 'window', windowKey: 'recordList'}},
      ]},
    ]},
  ]}]})));
  render(<WorkspaceSidebar />);
  const parent = await screen.findByRole('button', {name: 'Management'});
  const nested = screen.getByRole('button', {name: 'Accounts'});
  expect(parent.getAttribute('aria-expanded')).toBe('true');
  fireEvent.click(nested);
  expect(screen.queryByRole('button', {name: 'Records'})).toBeNull();
  fireEvent.click(parent);
  expect(parent.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('button', {name: 'Accounts'})).toBeNull();
  fireEvent.click(parent);
  expect(screen.getByRole('button', {name: 'Accounts'}).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button', {name: 'Accounts'}));
  fireEvent.click(screen.getByRole('button', {name: 'Records'}));
  expect(openWindow).toHaveBeenCalledWith('recordList', 'Records', [], expect.any(Object));
});

it.each(['split', 'sections'])('shows directional scroll controls when %s application tabs overflow', async presentation => {
  const payload = layoutPayload({applications: [
    {id: 'dsp', title: 'DSP', menus: []}, {id: 'studio', title: 'Studio', menus: []},
  ]});
  payload.layout.left.navigation = {presentation};
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces" />);
  const tabs = await screen.findByRole('tablist', {name: 'Applications'});
  const scrollBy = vi.fn();
  Object.defineProperties(tabs, {clientWidth: {value: 200}, scrollWidth: {value: 400}, scrollLeft: {value: 0, writable: true}, scrollBy: {value: scrollBy}});
  fireEvent.scroll(tabs);
  expect(screen.getByRole('button', {name: 'Scroll applications left'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', {name: 'Scroll applications right'}));
  expect(scrollBy).toHaveBeenCalledWith({left: 150, behavior: 'smooth'});
  tabs.scrollLeft = 200;
  fireEvent.scroll(tabs);
  expect(screen.getByRole('button', {name: 'Scroll applications right'}).disabled).toBe(true);
  expect(screen.getByRole('button', {name: 'Scroll applications left'}).disabled).toBe(false);
});

function layoutPayload({ applications, topbarActions = [], layoutId = 'test-layout' }) {
  return {
    workspaceId: 'menu-test-workspace',
    layout: {
      id: layoutId,
      left: {
        width: { default: 320, min: 240, max: 500 },
        split: { initial: 0.5, minSectionHeight: 160 },
        navigation: { enabled: true },
        history: { enabled: true },
      },
      topbar: { actions: topbarActions },
      applications,
    },
  };
}

it.each(['brand-one','brand-two','baseline'].flatMap(theme=>['light','dark'].map(mode=>[theme,mode])))('groups admitted entries without changing their routes in %s %s',async(theme,mode)=>{
 Object.assign(appearance,{themeId:theme,mode,...(theme==='baseline'?{}:{componentSystem:'shared'})});
 const apps=[
  {id:'library',providerIdentity:'publisher-a',title:'Original library',menus:[{id:'records',title:'Records',children:[{id:'list',title:'Original list',action:{type:'window',windowKey:'recordList',parameters:{original:true}}}]}]},
  {id:'reports',providerIdentity:'publisher-b',title:'Original reports',menus:[{id:'overview',title:'Overview',action:{type:'report',resourceUri:'report://example/overview'}}]},
 ];
 const payload=layoutPayload({applications:apps});
 payload.layout.left.navigation={enabled:true,presentation:'sections',groups:[
  {id:'review',title:'Review',icon:'lucide:chart-no-axes-column',items:[
   {providerIdentity:'publisher-b',applicationId:'reports',menuPath:['overview']},
   {providerIdentity:'publisher-a',applicationId:'library',menuPath:['records','list'],title:'All records'},
  ]},
  {id:'denied',title:'Unavailable area',items:[{providerIdentity:'publisher-a',applicationId:'library',menuPath:['not-admitted']}]},
 ]};
 fetch.mockResolvedValue(response(payload));
 const onSectionChange=vi.fn();
 const {rerender}=render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
 fireEvent.click(await screen.findByRole('button',{name:'Review',exact:true}));
 expect(screen.queryByRole('button',{name:'Unavailable area',exact:true})).toBeNull();
 expect(screen.getAllByRole('menuitem').map(item=>item.textContent)).toEqual(['Overview','All records']);
 fireEvent.click(screen.getByRole('menuitem',{name:'All records',exact:true}));
 expect(onSectionChange).toHaveBeenLastCalledWith('workspaces',JSON.stringify(['library','records','list']));
 expect(apps[0].menus[0].children[0].action.parameters).toEqual({original:true});
 rerender(<WorkspaceSidebar section="workspaces" destination={JSON.stringify(['library','records','list'])} onSectionChange={onSectionChange}/>);
 await waitFor(()=>expect(screen.getByRole('button',{name:'Review',exact:true}).getAttribute('aria-current')).toBe('true'));
 // A newly admitted application needs no entry in the configured groups.
 const next=structuredClone(payload);
 next.layout.applications.push({id:'new-app',title:'New application',menus:[{id:'home',title:'New destination',action:{type:'window',windowKey:'newHome'}}]});
 fetch.mockResolvedValue(response(next));
 fireEvent.click(screen.getByRole('button',{name:'Reload navigation',exact:true}));
 expect(await screen.findByRole('button',{name:'New application',exact:true})).toBeTruthy();
});

it.each([['brand-one','light',false],['brand-two','dark',true]])(
 'refreshes inherited destinations on a catalog change in %s %s, drawer %s',async(theme,mode,drawerMode)=>{
  Object.assign(appearance,{themeId:theme,componentSystem:'shared',mode});
  const leaf=(id,title)=>({id,title,action:{type:'window',windowKey:id}});
  const snapshot=(revision,children)=>{
   const payload=layoutPayload({applications:[{id:'library',title:'Library',providerIdentity:'catalog',
    menus:[{id:'records',title:'Records',children}]}]});
   payload.layoutRevision='unchanged-host';
   payload.catalogRevisions={catalog:revision};
   payload.layout.left.navigation={enabled:true,presentation:'sections',groups:[
    {id:'review',title:'Review',items:[{applicationId:'library',providerIdentity:'catalog',menuPath:['records','*']}]},
   ]};
   return response(payload);
  };
  fetch.mockResolvedValueOnce(snapshot('one',[leaf('original','Original')]));
  const onSectionChange=vi.fn();
  render(<WorkspaceSidebar section="workspaces" drawerMode={drawerMode} onSectionChange={onSectionChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Review',exact:true}));
  expect(await screen.findByRole('menuitem',{name:'Original',exact:true})).toBeTruthy();
  const calls=fetch.mock.calls.length;
  fetch.mockResolvedValue(snapshot('two',[leaf('added','New record'),leaf('original','Renamed')]));
  await act(async()=>window.dispatchEvent(new Event('focus')));
  await waitFor(()=>expect(screen.getAllByRole('menuitem').map(el=>el.textContent)).toEqual(['New record','Renamed']));
  expect(fetch.mock.calls.length).toBe(calls+1);
  fireEvent.click(screen.getByRole('menuitem',{name:'New record',exact:true}));
  expect(onSectionChange).toHaveBeenLastCalledWith('workspaces',JSON.stringify(['library','records','added']));
  fetch.mockResolvedValue(snapshot('three',[]));
  await act(async()=>window.dispatchEvent(new Event('focus')));
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Review',exact:true})).toBeNull());
 });

it('hides a configured tile when its last admitted option is withdrawn',async()=>{
 Object.assign(appearance,{themeId:'brand-one',componentSystem:'shared',mode:'dark'});
 const payload=layoutPayload({applications:[{id:'library',title:'Library',menus:[{id:'list',title:'List',action:{type:'window',windowKey:'recordList'}}]}]});
 payload.layout.left.navigation={enabled:true,presentation:'sections',groups:[{id:'review',title:'Review',items:[{applicationId:'library',menuPath:['list']}]}]};
 fetch.mockResolvedValue(response(payload));
 render(<WorkspaceSidebar section="workspaces"/>);
 expect(await screen.findByRole('button',{name:'Review',exact:true})).toBeTruthy();
 fetch.mockResolvedValue(response({...payload,layout:{...payload.layout,applications:[]}}));
 fireEvent.click(screen.getByRole('button',{name:'Reload navigation',exact:true}));
 await waitFor(()=>expect(screen.queryByRole('button',{name:'Review',exact:true})).toBeNull());
 expect(screen.getByRole('button',{name:'Overview',exact:true})).toBeTruthy();
});

const menuApplications = [
  {
    id: 'advertising', title: 'Advertising', icon: 'briefcase',
    menus: [
      { id: 'records', title: 'Records', icon: 'people', action: { type: 'window', windowKey: 'recordList', parameters: { source: 'workspace-menu' } } },
      { id: 'projects', title: 'Projects', icon: 'chart', action: { type: 'window', windowKey: 'projectList', parameters: { status: 'active' }, refreshDataSources: ['projects'] } },
    ],
  },
];

describe('WorkspaceSidebar menu delivery from the workspace layout', () => {
  it('binds typed report inputs from the selected window and reacts to changes without mutating the catalog', async () => {
    const {signal} = await import('@preact/signals-react');
    const form = signal({RecordId: 83611});
    const action = {type: 'window', resourceUri: 'window://ar/report', parameters: {ViewId: 1294}, parameterBindings: {
      RecordIds: {from: ['RecordId', 'recordId'], array: true},
      ProjectId: {from: 'ProjectId', optional: true},
    }};
    const original = JSON.stringify(action);
    windowSignals.activeWindows.value = [{windowId: 'record', parameters: {RecordId: 1}}];
    windowSignals.selectedWindowId.value = 'record';
    windowSignals.getFormSignal.mockImplementation(id => id === 'record:windowForm' ? form : {value: {}});
    fetch.mockResolvedValue(response(layoutPayload({applications: [{id: 'ar', title: 'Reports', menus: [{id: 'overview', title: 'Overview', action}]}]})));
    render(<WorkspaceSidebar conversationId="conversation" />);
    const report = await screen.findByRole('button', {name: 'Overview'});
    fireEvent.click(report);
    expect(openWindow).toHaveBeenLastCalledWith('window://ar/report', 'Overview', [], expect.objectContaining({parameters: {ViewId: 1294, RecordIds: [83611]}}));
    act(() => { form.value = {RecordId: 0}; });
    fireEvent.click(report);
    expect(openWindow).toHaveBeenLastCalledWith('window://ar/report', 'Overview', [], expect.objectContaining({parameters: {ViewId: 1294, RecordIds: [0]}}));
    act(() => { windowSignals.selectedWindowId.value = 'chat'; });
    await waitFor(() => expect(report.disabled).toBe(true));
    openWindow.mockClear();
    fireEvent.click(report);
    expect(openWindow).not.toHaveBeenCalled();
    expect(JSON.stringify(action)).toBe(original);
  });

  it('reads local window form inputs without resolving an undeclared placeholder datasource', async () => {
    windowSignals.activeWindows.value=[{windowId:'local',parameters:{RecordId:7}}];
    windowSignals.selectedWindowId.value='local';
    const resolveDatasource=vi.fn(()=>{throw new Error('DataSource not found: EMPTY');});
    windowSignals.getFormSignal.mockImplementation(id => id === 'local:windowForm' ? {value:{Status:'active'}} : {value:{}});
    fetch.mockResolvedValue(response(layoutPayload({applications:[{id:'reports',title:'Reports',menus:[{id:'open',title:'Open',
      action:{type:'window',windowKey:'report',parameterBindings:{Status:{from:'Status'},RecordId:{from:'RecordId'}}}}]}]})));
    render(<WorkspaceSidebar />);
    fireEvent.click(await screen.findByRole('button',{name:'Open'}));
    expect(resolveDatasource).not.toHaveBeenCalled();
    expect(openWindow).toHaveBeenCalledWith('report','Open',[],expect.objectContaining({parameters:{Status:'active',RecordId:7}}));
  });

  it('renders Records and Projects from layout.applications and preserves their window actions', async () => {
    const topbarActions = [{ id: 'help', title: 'Help' }];
    fetch.mockResolvedValueOnce(response(layoutPayload({ applications: menuApplications, topbarActions })));
    const onTopbarActionsChange = vi.fn();
    const onOpenWorkspace = vi.fn();
    const onNavigate = vi.fn();

    render(<WorkspaceSidebar conversationId="conv-42" onTopbarActionsChange={onTopbarActionsChange} onOpenWorkspace={onOpenWorkspace} onNavigate={onNavigate} />);

    const records = await screen.findByRole('button', { name: 'Records' });
    const projects = screen.getByRole('button', { name: 'Projects' });
    expect(records.querySelector('.app-layout-menu-icon')?.classList.contains('lucide-users')).toBe(true);
    expect(projects.querySelector('.app-layout-menu-icon')?.classList.contains('lucide-chart-no-axes-combined')).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toMatch(/\/workspace\/layout$/);
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'include', headers: { Accept: 'application/json' } });
    expect(onTopbarActionsChange).toHaveBeenCalledWith(topbarActions);

    fireEvent.click(records);
    expect(openWindow).toHaveBeenLastCalledWith('recordList', 'Records', [], {
      parameters: { source: 'workspace-menu' }, conversationId: 'conv-42', parentKey: 'chat/new', presentation: 'hosted', region: 'chat.top',
    });
    fireEvent.click(projects);
    expect(openWindow).toHaveBeenLastCalledWith('projectList', 'Projects', ['projects'], {
      parameters: { status: 'active' }, conversationId: 'conv-42', parentKey: 'chat/new', presentation: 'hosted', region: 'chat.top',
    });
    expect(onOpenWorkspace).toHaveBeenCalledTimes(2);
    expect(onNavigate).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).not.toMatch(/menu/i);
  });

  it('clears previously loaded menus and topbar actions after reload returns 403', async () => {
    fetch.mockResolvedValueOnce(response(layoutPayload({ applications: menuApplications, topbarActions: [{ id: 'old' }] })))
      .mockResolvedValueOnce(response({}, 403));
    const onTopbarActionsChange = vi.fn();
    render(<WorkspaceSidebar onTopbarActionsChange={onTopbarActionsChange} />);
    await screen.findByRole('button', { name: 'Projects' });

    fireEvent.click(screen.getByRole('button', { name: 'Reload navigation' }));

    await screen.findByRole('alert');
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Records' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull();
    expect(screen.queryByText(/recordList|projectList|fallback/i)).toBeNull();
    expect(onTopbarActionsChange).toHaveBeenLastCalledWith([]);
  });

  it('removes old menu items when a successful reload contains an empty applications array', async () => {
    fetch.mockResolvedValueOnce(response(layoutPayload({ applications: menuApplications })))
      .mockResolvedValueOnce(response(layoutPayload({ applications: [], layoutId: 'empty-menu' })));
    render(<WorkspaceSidebar />);
    await screen.findByRole('button', { name: 'Projects' });

    fireEvent.click(screen.getByRole('button', { name: 'Reload navigation' }));

    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Records' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull();
  });

  it.each(['light', 'dark'])('uses shared loading UI and retries a temporary startup failure in %s', async mode => {
    Object.assign(appearance, {themeId: 'example-brand', componentSystem: 'shared', mode});
    const payload = layoutPayload({applications: menuApplications});
    payload.layout.left.navigation.presentation = 'sections';
    fetch.mockResolvedValueOnce(response({}, 503)).mockResolvedValue(response(payload));
    render(<WorkspaceSidebar section="workspaces" />);

    expect(screen.getByRole('status').textContent).toBe('Loading navigation…');
    expect(screen.queryByRole('button', {name: 'Reload navigation'})).toBeNull();
    expect(screen.queryByRole('button', {name: 'Manage Workspace'})).toBeNull();
    await screen.findByRole('button', {name: 'Projects'});
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('Loading navigation…')).toBeNull();
  });

  it('initializes section routing and saved sidebar width when the connection recovers', async () => {
    Object.assign(appearance, {themeId: 'example-brand', componentSystem: 'shared'});
    const payload = layoutPayload({applications: menuApplications});
    payload.layout.left.navigation.presentation = 'sections';
    window.localStorage.setItem('agently.layoutPreferences.v1:' + JSON.stringify([payload.workspaceId, 'menu-test-user', payload.layout.id]),
      JSON.stringify({width: 375}));
    fetch.mockResolvedValue(response({}, 503));
    const onWidth = vi.fn();
    const onPresentation = vi.fn();
    window.addEventListener('agently:layout-width', onWidth);
    try {
      render(<WorkspaceSidebar section="workspaces" destination='["advertising","projects"]' onSectionPresentationChange={onPresentation} />);
      expect((await screen.findByRole('alert', {}, {timeout: 3000})).textContent).toContain('Unable to load workspace navigation.');
      expect(screen.getByRole('button', {name: 'Retry'}).dataset.forgeVariant).toBe('secondary');
      expect(onPresentation).toHaveBeenLastCalledWith(null);

      fetch.mockResolvedValue(response(payload));
      await act(async () => window.dispatchEvent(new Event('online')));
      await screen.findByRole('button', {name: 'Projects'});
      expect(onPresentation).toHaveBeenLastCalledWith(true);
      expect(onWidth).toHaveBeenCalledWith(expect.objectContaining({detail: expect.objectContaining({width: 375})}));
      expect(openWindow).toHaveBeenCalledWith('projectList', 'Projects', ['projects'], expect.objectContaining({region: 'app.section'}));
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      window.removeEventListener('agently:layout-width', onWidth);
    }
  });

  it('keeps the verified menu in place if a manual refresh fails temporarily', async () => {
    const payload = layoutPayload({applications: menuApplications});
    fetch.mockResolvedValueOnce(response(payload)).mockResolvedValue(response({}, 503));
    render(<WorkspaceSidebar />);
    const project = await screen.findByRole('button', {name: 'Projects'});
    fireEvent.click(screen.getByRole('button', {name: 'Reload navigation'}));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4), {timeout: 3000});
    expect(screen.getByRole('button', {name: 'Projects'})).toBe(project);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('continues to render ordinary legacy applications and their menus', async () => {
    fetch.mockResolvedValueOnce(response(layoutPayload({ applications: [
      { id: 'legacy', title: 'Legacy tools', menus: [{ id: 'legacy-window', title: 'Legacy report', icon: 'document', action: { type: 'window', windowKey: 'legacyReport', parameters: { legacy: true } } }] },
    ] })));
    render(<WorkspaceSidebar />);

    const legacyMenu = await screen.findByRole('button', { name: 'Legacy report' });
    expect(legacyMenu.querySelector('.app-layout-menu-icon')).toBeTruthy();
    fireEvent.click(legacyMenu);
    expect(openWindow).toHaveBeenCalledWith('legacyReport', 'Legacy report', [], {
      parameters: { legacy: true }, conversationId: undefined, parentKey: 'chat/new', presentation: 'hosted', region: 'chat.top',
    });
  });
});

it('defers discovery until session confirmation and clears menus when the session ends', async () => {
  fetch.mockResolvedValue(response(layoutPayload({ applications: menuApplications })));
  const topbar = vi.fn();
  const mounted = render(<WorkspaceSidebar discoveryReady={false} onTopbarActionsChange={topbar} />);
  expect(fetch).not.toHaveBeenCalled();
  mounted.rerender(<WorkspaceSidebar discoveryReady={true} onTopbarActionsChange={topbar} />);
  await screen.findByRole('button', { name: 'Records' });
  expect(fetch).toHaveBeenCalledTimes(1);
  mounted.rerender(<WorkspaceSidebar discoveryReady={false} onTopbarActionsChange={topbar} />);
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Records' })).toBeNull());
  expect(topbar).toHaveBeenLastCalledWith([]);
});

it.each(['light','dark'])('keeps a nested workspace menu open during pointer transit in %s', async mode => {
  Object.assign(appearance,{themeId:'sample', componentSystem:'shared', mode});
  const payload=layoutPayload({applications:[{id:'library',title:'Library',providerIdentity:'catalog',
    menus:[{id:'tools',title:'Tools',children:[
      {id:'links',title:'Connections',action:{type:'window',windowKey:'links'}},
      {id:'locked',title:'Restricted',disabled:true,action:{type:'window',windowKey:'locked'}},
    ]}]}]});
  payload.layout.left.navigation={enabled:true,presentation:'sections',groups:[
    {id:'more',title:'More',items:[{applicationId:'library',providerIdentity:'catalog',menuPath:['*']}]},
  ]};
  fetch.mockResolvedValue(response(payload));
  const onSectionChange=vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  fireEvent.click(await screen.findByRole('button',{name:'More',exact:true}));
  const tools=await screen.findByRole('menuitem',{name:'Tools',exact:true});
  fireEvent.mouseEnter(tools);
  const link=await screen.findByRole('menuitem',{name:'Connections'});
  const submenu=tools.closest('.'+Classes.POPOVER_TARGET);
  expect(submenu.classList.contains(Classes.POPOVER_OPEN)).toBe(true);
  expect(screen.getByRole('menuitem',{name:'Restricted'}).getAttribute('aria-disabled')).toBe('true');
  vi.useFakeTimers();
  try {
    fireEvent.mouseLeave(submenu,{relatedTarget:document.body});
    await act(()=>vi.advanceTimersByTimeAsync(90));
    expect(submenu.classList.contains(Classes.POPOVER_OPEN)).toBe(true);
    fireEvent.mouseEnter(link);
    await act(()=>vi.advanceTimersByTimeAsync(350));
    expect(link.isConnected).toBe(true);
    expect(onSectionChange).not.toHaveBeenCalled();
    fireEvent.click(link);
    expect(onSectionChange).toHaveBeenCalledTimes(1);
    expect(onSectionChange).toHaveBeenCalledWith('workspaces','["library","tools","links"]');
  } finally {
    vi.useRealTimers();
  }
});

it('opens management URL menus in an isolated browser tab', async () => {
  fetch.mockResolvedValue(response(layoutPayload({applications:[{id:'management', title:'Management', menus:[{id:'models',title:'Models', action:{type:'url',url:'https://studio.example/?section=models'}}]}]})));
  const open = vi.spyOn(window, 'open').mockImplementation(() => null);
  render(<WorkspaceSidebar />);
  fireEvent.click(await screen.findByRole('button',{name:'Models'}));
  expect(open).toHaveBeenCalledWith('https://studio.example/?section=models','_blank','noopener,noreferrer');
  expect(openWindow).not.toHaveBeenCalled();
  open.mockRestore();
});

it('opens canonical remote window resources through the existing window host', async () => {
  fetch.mockResolvedValue(response(layoutPayload({applications:[{id:'studio', title:'Studio', menus:[{id:'models',title:'Models', action:{type:'window',resourceUri:'window://studio/Models',providerIdentity:'studio',parameters:{section:'active'}}}]}]})));
  render(<WorkspaceSidebar discoveryReady />);
  fireEvent.click(await screen.findByRole('button',{name:'Models'}));
  expect(openWindow).toHaveBeenCalledWith('window://studio/Models','Models',[],expect.objectContaining({parameters:{section:'active'},providerIdentity:'studio',resourceRef:{uri:'window://studio/Models'}}));
});

it('keeps unrelated window navigation enabled while an earlier open is pending', async () => {
  fetch.mockResolvedValue(response(layoutPayload({applications:[{id:'studio',title:'Studio',menus:[
    {id:'slow',title:'Slow window',action:{type:'window',resourceUri:'window://studio/slow',providerIdentity:'studio'}},
    {id:'connectors',title:'Connectors',action:{type:'window',resourceUri:'window://studio/connectors',providerIdentity:'studio'}},
  ]}]})));
  openWindow.mockImplementationOnce(()=>new Promise(()=>{}));
  render(<WorkspaceSidebar discoveryReady />);
  const slow=await screen.findByRole('button',{name:'Slow window'});
  const connectors=screen.getByRole('button',{name:'Connectors'});
  fireEvent.click(slow);
  expect(connectors.disabled).toBe(false);
  fireEvent.click(connectors);
  expect(openWindow).toHaveBeenCalledTimes(2);
  expect(openWindow.mock.calls[1][0]).toBe('window://studio/connectors');
});

it('opens a published search window from the workspace section rail', async () => {
  const uri = 'window://example/search';
  const payload = layoutPayload({
    applications: [],
    topbarActions: [{
      id: 'search', title: 'Search workspace', icon: 'lucide:search',
      action: {type: 'window', resourceUri: uri},
    }],
  });
  payload.layout.left.navigation = {presentation: 'sections'};
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId: 'published-search', windowKey: uri});
  const onSectionWindow = vi.fn();
  function Shell() {
    const [section, setSection] = useState('workspaces');
    return <WorkspaceSidebar section={section} conversationId="existing-chat"
      onSectionChange={setSection} onSectionWindow={onSectionWindow}/>;
  }
  render(<Shell/>);
  const entry = await screen.findByRole('button', {name: 'Search workspace'});
  expect(openWindow).not.toHaveBeenCalled();
  fireEvent.click(entry);
  await waitFor(() => expect(onSectionWindow).toHaveBeenCalledWith(
    expect.objectContaining({windowKey: uri}), 'Search workspace', 'action:search', '', ''));
  expect(openWindow).toHaveBeenCalledTimes(1);
  expect(openWindow).toHaveBeenCalledWith(uri, 'Search workspace', [],
    expect.objectContaining({region: 'app.section', parentKey: null}));
  expect(entry.getAttribute('aria-current')).toBe('page');
});

it.each(['light', 'dark'])('places one admitted workspace utility in the header and keeps its existing section route in %s', async mode => {
  Object.assign(appearance, {themeId: 'one', componentSystem: 'shared', mode});
  const uri = 'window://example/visited';
  const payload = layoutPayload({applications: [], topbarActions: [
    {id:'search', title:'Search workspace', action:{type:'window', resourceUri:'window://example/search'}},
    {id:'visited', title:'Viewed records', icon:'lucide:history', action:{type:'window', resourceUri:uri}},
    {id:'schedule', title:'Schedule', action:{type:'window', windowKey:'schedule'}},
  ]});
  payload.layout.left.navigation = {presentation:'sections'};
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId:'published-visited', windowKey:uri});
  const onSectionWindow = vi.fn();
  function Shell() {
    const [header, setHeader] = useState(null);
    const [section, setSection] = useState('workspaces');
    return <>
      <header ref={setHeader}/>
      <WorkspaceSidebar section={section} headerActionId="search" headerUtilityActionId="visited"
        headerUtilityMount={section === 'workspaces' ? header : null}
        onSectionChange={setSection} onSectionWindow={onSectionWindow}/>
    </>;
  }
  render(<Shell/>);
  const button = await screen.findByRole('button', {name:'Viewed records'});
  expect(button.closest('header')).toBeTruthy();
  expect(screen.getByRole('button', {name:'Schedule'}).closest('nav')).toBeTruthy();
  expect(screen.queryByRole('button', {name:'Search workspace'})).toBeNull();
  expect(openWindow).not.toHaveBeenCalled();
  fireEvent.click(button);
  await waitFor(() => expect(onSectionWindow).toHaveBeenCalledWith(
    expect.objectContaining({windowKey:uri}), 'Viewed records', 'action:visited', '', ''));
  expect(openWindow).toHaveBeenCalledOnce();
  expect(openWindow).toHaveBeenCalledWith(uri, 'Viewed records', [], expect.objectContaining({region:'app.section'}));
  expect(screen.getByRole('button', {name:'Viewed records'}).getAttribute('aria-current')).toBe('page');
});

it.each([
  {themeId: 'one', mode: 'light', drawerMode: false},
  {themeId: 'two', mode: 'dark', drawerMode: true},
])('reselects an active window header action without changing other actions in $mode', async ({themeId, mode, drawerMode}) => {
  Object.assign(appearance, {themeId, componentSystem: 'shared', mode});
  const recentUri = 'window://example/visited';
  const scheduleUri = 'window://example/schedule';
  const reportUri = 'report://example/summary';
  const docsUrl = 'https://example.invalid/help';
  const payload = layoutPayload({applications: [], topbarActions: [
    {id: 'visited', title: 'Viewed records', action: {type: 'window', resourceUri: recentUri}},
    {id: 'schedule', title: 'Schedule', action: {type: 'window', resourceUri: scheduleUri}},
    {id: 'hidden', title: 'Unavailable records', disabled: true, action: {type: 'window', windowKey: 'hidden'}},
    {id: 'summary', title: 'Summary report', action: {type: 'report', resourceUri: reportUri}},
    {id: 'docs', title: 'Documentation', action: {type: 'url', url: docsUrl}},
  ]});
  payload.layout.left.navigation = {presentation: 'sections'};
  fetch.mockResolvedValue(response(payload));
  const visited = {windowId: 'visited-root', windowKey: recentUri};
  openWindow.mockImplementation(windowKey => {
    const entry = windowKey === recentUri ? visited : {windowId: windowKey, windowKey};
    windowSignals.selectedWindowId.value = entry.windowId;
    return entry;
  });
  const onSectionWindow = vi.fn();
  function Shell() {
    const [header, setHeader] = useState(null);
    const [section, setSection] = useState('workspaces');
    return <>
      <header ref={setHeader}/>
      <WorkspaceSidebar section={section} headerUtilityActionId="visited" headerUtilityMount={header}
        drawerMode={drawerMode} onSectionChange={setSection} onSectionWindow={onSectionWindow}/>
    </>;
  }
  render(<Shell/>);
  const recent = await screen.findByRole('button', {name: 'Viewed records', exact: true});
  fireEvent.click(recent);
  await waitFor(() => expect(onSectionWindow).toHaveBeenLastCalledWith(visited, 'Viewed records', 'action:visited', '', ''));
  expect(openWindow).toHaveBeenCalledOnce();
  const reads = fetch.mock.calls.length;

  act(() => {
    windowSignals.activeWindows.value = [visited, {windowId: 'detail-child', parentKey: visited.windowId}];
    windowSignals.selectedWindowId.value = 'detail-child';
  });
  const denied = screen.getByRole('button', {name: 'Unavailable records'});
  expect(denied.disabled).toBe(true);
  fireEvent.click(denied);
  const external = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    fireEvent.click(screen.getByRole('button', {name: 'Documentation'}));
    expect(external).toHaveBeenCalledWith(docsUrl, '_blank', 'noopener,noreferrer');
  } finally {
    external.mockRestore();
  }
  expect(openWindow).toHaveBeenCalledOnce();
  expect(windowSignals.selectedWindowId.peek()).toBe('detail-child');

  fireEvent.click(screen.getByRole('button', {name: 'Viewed records', exact: true}));
  await waitFor(() => expect(openWindow).toHaveBeenCalledTimes(2));
  expect(openWindow).toHaveBeenLastCalledWith(recentUri, 'Viewed records', [], expect.objectContaining({region: 'app.section', parentKey: null}));
  expect(windowSignals.selectedWindowId.peek()).toBe(visited.windowId);
  expect(fetch.mock.calls).toHaveLength(reads);

  fireEvent.click(screen.getByRole('button', {name: 'Schedule'}));
  await waitFor(() => expect(openWindow).toHaveBeenCalledTimes(3));
  expect(openWindow.mock.lastCall[0]).toBe(scheduleUri);
  const report = screen.getByRole('button', {name: 'Summary report'});
  fireEvent.click(report);
  await waitFor(() => expect(openWindow).toHaveBeenCalledTimes(4));
  expect(openWindow.mock.lastCall[0]).toBe(reportUri);
  fireEvent.click(report);
  expect(openWindow).toHaveBeenCalledTimes(4);
});

it('refreshes the configured datasource once when reselecting the current header window', async () => {
  const entries = [
    {id: 'records', title: 'Viewed records', action: {type: 'window', windowKey: 'records', refreshDataSources: ['records_page']}},
    {id: 'restricted', title: 'Restricted records', disabled: true,
      action: {type: 'window', windowKey: 'restricted', refreshDataSources: ['restricted_page']}},
  ];
  const payload = layoutPayload({applications: [], topbarActions: entries});
  payload.layout.left.navigation = {presentation: 'sections'};
  fetch.mockResolvedValue(response(payload));
  const root = {windowId: 'records-root', windowKey: 'records', presentation: 'hosted', region: 'app.section'};
  const child = {windowId: 'records-child', parentKey: root.windowId};
  windowSignals.activeWindows.value = [root, child];
  const refresh = vi.fn();
  const context = vi.fn(() => ({handlers: {dataSource: {fetchCollection: refresh}}}));
  windowSignals.getWindowContext.mockReturnValue({Context: context});
  const {openWindow: openExistingWindow} = await vi.importActual('./menuBarHelpers.js');
  openWindow.mockImplementation(openExistingWindow);

  const header = document.createElement('header');
  const onSectionChange = vi.fn();
  render(<WorkspaceSidebar section="action:records" headerUtilityActionId="records"
    headerUtilityMount={header} onSectionChange={onSectionChange}/>);
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(context.mock.calls).toEqual([['records_page']]);
  expect(windowSignals.getWindowContext.mock.calls).toEqual([[root.windowId]]);
  refresh.mockClear();
  context.mockClear();
  windowSignals.getWindowContext.mockClear();
  act(() => {
    windowSignals.selectedWindowId.value = child.windowId;
    windowSignals.selectedTabId.value = child.windowId;
  });

  const disabled = screen.getByRole('button', {name: 'Restricted records'});
  expect(disabled.disabled).toBe(true);
  fireEvent.click(disabled);
  expect(onSectionChange).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  expect(context).not.toHaveBeenCalled();

  fireEvent.click(header.querySelector('button[aria-label="Viewed records"]'));
  await waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  expect(context.mock.calls).toEqual([['records_page']]);
  expect(windowSignals.getWindowContext.mock.calls).toEqual([[root.windowId]]);
  expect(windowSignals.selectedWindowId.peek()).toBe(root.windowId);
  expect(windowSignals.selectedTabId.peek()).toBe(root.windowId);
  expect(windowSignals.activeWindows.peek()).toHaveLength(2);
});

describe('published header placements', () => {
  const leaf = (id, title, key = id) => ({id, title, action: {type: 'window', resourceUri: 'window://example/' + key}});
  const schedule = leaf('schedule', 'Local schedule');
  function snapshot(revision, tools, providerIdentity = 'catalog') {
    const applicationId = 'library';
    const menus = [leaf('browse', 'Browse records')];
    if (tools) menus.push({id: 'tools', title: 'Tools', children: tools});
    const payload = layoutPayload({
      applications: [{id: applicationId, title: 'Library', providerIdentity, menus}],
      topbarActions: [schedule],
    });
    payload.layoutRevision = 'stable-shell';
    payload.catalogRevisions = {catalog: revision};
    const source = {applicationId, providerIdentity: 'catalog'};
    payload.layout.topbar.items = [{...source, menuPath: ['tools', '*']}];
    payload.layout.left.navigation = {presentation: 'sections', groups: [
      {id: 'more', title: 'More', items: [{...source, menuPath: ['*']}]},
    ]};
    return response(payload);
  }

  it.each([['brand-one', 'light', false], ['brand-two', 'dark', true]])(
    'updates the header without duplicating its entries in More in %s %s, drawer %s', async (themeId, mode, drawerMode) => {
      Object.assign(appearance, {themeId, componentSystem: 'shared', mode});
      const search = leaf('search', 'Find records');
      const visited = leaf('history', 'Previous records');
      const replacement = leaf('history', 'Recently viewed', 'updated');
      fetch.mockResolvedValue(snapshot('first', [search, visited]));
      const topbar = vi.fn();
      const onSectionWindow = vi.fn();
      function Shell() {
        const [header, setHeader] = useState(null);
        const [section, setSection] = useState('workspaces');
        return <>
          <header ref={setHeader}/>
          <WorkspaceSidebar section={section} onSectionChange={setSection} onSectionWindow={onSectionWindow}
            drawerMode={drawerMode} headerActionId="search" headerUtilityActionId="history"
            headerUtilityMount={header} onTopbarActionsChange={topbar}/>
        </>;
      }
      render(<Shell/>);
      const initial = await screen.findByRole('button', {name: visited.title});
      expect(initial.closest('header')).toBeTruthy();
      expect(topbar).toHaveBeenLastCalledWith([expect.objectContaining(search), expect.objectContaining(visited), schedule]);
      expect(screen.queryByRole('button', {name: search.title})).toBeNull();
      const more = screen.getByRole('button', {name: 'More', exact: true});
      fireEvent.click(more);
      expect(screen.getAllByRole('menuitem').map(item => item.textContent)).toEqual(['Browse records']);
      fireEvent.click(more);

      const requests = fetch.mock.calls.length;
      fetch.mockResolvedValue(snapshot('second', [replacement]));
      await act(async () => window.dispatchEvent(new Event('focus')));
      const updated = await screen.findByRole('button', {name: replacement.title});
      expect(topbar).toHaveBeenLastCalledWith([expect.objectContaining(replacement), schedule]);
      expect(screen.queryByRole('button', {name: visited.title})).toBeNull();
      expect(fetch.mock.calls.length).toBe(requests + 1);
      expect(openWindow).not.toHaveBeenCalled();
      openWindow.mockReturnValue({windowId: 'active-history', windowKey: replacement.action.resourceUri});
      fireEvent.click(updated);
      await waitFor(() => expect(openWindow).toHaveBeenCalledWith(replacement.action.resourceUri, replacement.title, [],
        expect.objectContaining({region: 'app.section'})));

      fetch.mockResolvedValue(snapshot('revoked', []));
      await act(async () => window.dispatchEvent(new Event('focus')));
      await waitFor(() => expect(topbar).toHaveBeenLastCalledWith([schedule]));
      expect(screen.queryByRole('button', {name: replacement.title})).toBeNull();
      expect(screen.getByRole('button', {name: schedule.title})).toBeTruthy();
      expect(onSectionWindow).toHaveBeenLastCalledWith(null, '', 'action:history', '', expect.stringMatching(/unavailable/i));
      expect(openWindow).toHaveBeenCalledOnce();
    });

  it.each([['missing parent', 'catalog', undefined], ['different provider', 'other', [leaf('history', 'Previous records')]]])(
    'omits a delegated utility for a %s', async (_, provider, children) => {
      fetch.mockResolvedValue(snapshot('one', children, provider));
      const topbar = vi.fn();
      const header = document.createElement('header');
      render(<WorkspaceSidebar section="workspaces" headerUtilityMount={header} headerUtilityActionId="history"
        onTopbarActionsChange={topbar}/>);
      await screen.findByRole('button', {name: schedule.title});
      expect(topbar).toHaveBeenLastCalledWith([schedule]);
      expect(header.childElementCount).toBe(0);
      expect(openWindow).not.toHaveBeenCalled();
    });
});

it('never adds a missing workspace utility or enables it without its required context', async () => {
  const payload = layoutPayload({applications: [], topbarActions: [
    {id:'visits', title:'Scoped records', action:{type:'window', resourceUri:'window://example/visits',
      parameterBindings:{account:{from:['account']}}}},
  ]});
  payload.layout.left.navigation = {presentation:'sections'};
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn();
  const header = document.createElement('header');
  const props = {section:'workspaces', headerUtilityMount:header, onSectionChange};
  const view = render(<WorkspaceSidebar {...props} headerUtilityActionId="missing"/>);
  await screen.findByRole('button', {name:'Scoped records'});
  expect(header.childElementCount).toBe(0);
  view.rerender(<WorkspaceSidebar {...props} headerUtilityActionId="visits"/>);
  const utility = header.querySelector('button');
  expect(utility.disabled).toBe(true);
  fireEvent.click(utility);
  expect(onSectionChange).not.toHaveBeenCalled();
  expect(openWindow).not.toHaveBeenCalled();
});

it('keeps conversation history mounted while sections replace its visible menu', async () => {
  const payload = layoutPayload({applications: [{id: 'business', title: 'Business', menus: [
    {id: 'accounts', title: 'Accounts', action: {type: 'window', windowKey: 'accounts', parameters: {scope: 'allowed'}}},
  ]}], topbarActions: [{id: 'schedule', title: 'Scheduled tasks', icon: 'lucide:clock-3', action: {type: 'window', windowKey: 'schedule', refreshDataSources: ['schedules']}}]});
  payload.layout.left.navigation = {presentation: 'sections'};
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId: 'section-window'});
  const onSectionWindow = vi.fn();
  const onOpenWorkspace = vi.fn();
  function Shell() {
    const [route, setRoute] = useState({section: 'chat', destination: ''});
    return <WorkspaceSidebar {...route} conversationId="chat-a" onSectionWindow={onSectionWindow} onOpenWorkspace={onOpenWorkspace}
      onSectionChange={(section, destination = '') => setRoute({section, destination})}/>;
  }
  render(<Shell/>);
  const rail = await screen.findByRole('navigation', {name: 'App sections'});
  expect(rail.querySelector('[aria-current="page"]').getAttribute('aria-label')).toBe('Chat');
  const history = screen.getByTestId('conversation-sidebar');
  expect(history.hidden).toBe(false);
  fireEvent.click(screen.getByRole('button', {name: 'Workspaces', exact: true}));
  fireEvent.click(await screen.findByRole('button', {name: 'Accounts'}));
  expect(history.isConnected).toBe(true);
  expect(history.hidden).toBe(true);
  expect(history.closest('[hidden]')).not.toBeNull();
  expect(openWindow).toHaveBeenLastCalledWith('accounts', 'Accounts', [], expect.objectContaining({conversationId: undefined, parentKey: null, region: 'app.section', parameters: {scope: 'allowed'}}));
  expect(onOpenWorkspace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Scheduled tasks'}));
  expect(openWindow).toHaveBeenLastCalledWith('schedule', 'Scheduled tasks', ['schedules'], expect.objectContaining({conversationId: undefined, parentKey: null, region: 'app.section'}));
  expect(onSectionWindow).toHaveBeenLastCalledWith({windowId: 'section-window'}, 'Scheduled tasks', 'action:schedule', '', '');
});

it.each([
  ['compact drawer', {drawerMode: true, drawerHidden: true}, {drawerMode: true}],
  ['desktop sidebar', {collapsed: true}, {}],
])('updates retained conversation history when the %s is hidden or shown', async (_surface, hiddenProps, visibleProps) => {
  const payload = layoutPayload({applications: []});
  payload.layout.left.navigation = {presentation: 'sections'};
  fetch.mockResolvedValue(response(payload));
  const mounted = render(<WorkspaceSidebar {...hiddenProps}/>);
  const history = await screen.findByTestId('conversation-sidebar');
  expect(history.hidden).toBe(true);
  mounted.rerender(<WorkspaceSidebar {...visibleProps}/>);
  expect(history.hidden).toBe(false);
  mounted.rerender(<WorkspaceSidebar {...hiddenProps}/>);
  expect(history.hidden).toBe(true);
  expect(history.isConnected).toBe(true);
});

it('restores only current catalog destinations and selects the owning application', async () => {
  const payload = layoutPayload({applications: [
    {id:'first',title:'First',menus:[{id:'same',title:'First records',action:{type:'window',windowKey:'firstRecords'}}]},
    {id:'second',title:'Second',menus:[{id:'group',title:'Browse',children:[{id:'same',title:'Second records',action:{type:'window',windowKey:'secondRecords'}}]}]},
  ]});
  payload.layout.left.navigation = {presentation:'sections'};
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId:'restored'});
  const onSectionWindow=vi.fn();
  const destination=JSON.stringify(['second','group','same']);
  const mounted=render(<WorkspaceSidebar section="workspaces" destination={destination} onSectionWindow={onSectionWindow}/>);
  const selected=await screen.findByRole('button',{name:'Second records'});
  expect(selected.getAttribute('aria-current')).toBe('page');
  expect(selected.getAttribute('data-forge-type')).toBe('body');
  expect(openWindow).toHaveBeenLastCalledWith('secondRecords','Second records',[],expect.objectContaining({region:'app.section',conversationId:undefined}));
  expect(onSectionWindow).toHaveBeenLastCalledWith({windowId:'restored'},'Second records','workspaces',destination,'');
  mounted.rerender(<WorkspaceSidebar section="workspaces" destination='["missing","arbitrary-window"]' onSectionWindow={onSectionWindow}/>);
  await waitFor(()=>expect(onSectionWindow).toHaveBeenLastCalledWith(null,'','workspaces','["missing","arbitrary-window"]',expect.stringContaining('unavailable')));
  expect(openWindow).toHaveBeenCalledTimes(1);
});

it('does not reopen disabled destinations or routes without required context', async () => {
  const payload=layoutPayload({applications:[{id:'example',menus:[
    {id:'denied',disabled:true,action:{type:'window',windowKey:'denied'}},
    {id:'scoped',title:'Scoped',action:{type:'window',windowKey:'scoped',parameterBindings:{account:{from:['account']}}}},
  ]}]});
  payload.layout.left.navigation={presentation:'sections'};
  fetch.mockResolvedValue(response(payload));
  const onSectionWindow=vi.fn();
  const mounted=render(<WorkspaceSidebar section="workspaces" destination='["example","denied"]' onSectionWindow={onSectionWindow}/>);
  await waitFor(()=>expect(onSectionWindow).toHaveBeenLastCalledWith(null,'','workspaces','["example","denied"]',expect.stringContaining('unavailable')));
  mounted.rerender(<WorkspaceSidebar section="workspaces" destination='["example","scoped"]' onSectionWindow={onSectionWindow}/>);
  await waitFor(()=>expect(onSectionWindow).toHaveBeenLastCalledWith(null,'Scoped','workspaces','["example","scoped"]',expect.stringContaining('required context')));
  expect(openWindow).not.toHaveBeenCalled();
});

it('restores an existing action section from current metadata without a rail click', async () => {
  const payload=layoutPayload({topbarActions:[{id:'schedule',title:'Scheduled tasks',action:{type:'window',windowKey:'schedule',refreshDataSources:['schedules']}}]});
  payload.layout.left.navigation={presentation:'sections'};
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId:'schedule-window'});
  render(<WorkspaceSidebar section="action:schedule"/>);
  await waitFor(()=>expect(openWindow).toHaveBeenCalledWith('schedule','Scheduled tasks',['schedules'],expect.objectContaining({region:'app.section'})));
});

it('honors disabled history and reveals section menus from the collapsed rail', async () => {
  const payload = layoutPayload({applications: [{id: 'example', title: 'Example', menus: []}]});
  payload.layout.left.navigation = {presentation: 'sections'};
  payload.layout.left.history = {enabled: false};
  fetch.mockResolvedValue(response(payload));
  const expand = vi.fn();
  const select = vi.fn();
  render(<WorkspaceSidebar collapsed onExpand={expand} onSectionChange={select}/>);
  const workspaces = await screen.findByRole('button', {name: 'Workspaces', exact: true});
  expect(screen.queryByTestId('conversation-sidebar')).toBeNull();
  expect(sidebarRender).not.toHaveBeenCalled();
  fireEvent.click(workspaces);
  expect(expand).toHaveBeenCalledOnce();
  expect(select).toHaveBeenLastCalledWith('workspaces');
});

it('reselects the current destination after a linked child was opened', async () => {
  const destination=JSON.stringify(['example','records']);
  const payload=layoutPayload({applications:[{id:'example',title:'Example',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]}]});
  payload.layout.left.navigation.presentation='sections';
  fetch.mockResolvedValue(response(payload));
  openWindow.mockReturnValue({windowId:'root'});
  render(<WorkspaceSidebar section="workspaces" destination={destination}/>);
  await waitFor(()=>expect(openWindow).toHaveBeenCalledTimes(1));
  const before=fetch.mock.calls.length;
  fireEvent.click(screen.getByRole('button',{name:'Records',exact:true}));
  await waitFor(()=>expect(openWindow).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls.length).toBe(before);
  expect(openWindow).toHaveBeenLastCalledWith('records','Records',[],expect.objectContaining({region:'app.section',parentKey:null}));
});

it('switches application menus exclusively and opens the selected report', async () => {
  const payload = layoutPayload({applications:[
    {id:'records',title:'Records',menus:[{id:'list',title:'Record list',action:{type:'window',windowKey:'records'}}]},
    {id:'analytics',title:'Analytics',menus:[{id:'summary',title:'Summary report',action:{type:'report',resourceUri:'report://example/summary',providerIdentity:'example'}}]},
  ]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  await screen.findByRole('button', {name:'Record list'});
  fireEvent.click(screen.getByRole('tab', {name:'Analytics'}));
  expect(screen.queryByRole('button', {name:'Record list'})).toBeNull();
  expect(screen.getByRole('tab', {name:'Analytics'}).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('button', {name:'Summary report'}));
  expect(onSectionChange).toHaveBeenCalledWith('workspaces', JSON.stringify(['analytics','summary']));
  fireEvent.keyDown(screen.getByRole('tab', {name:'Analytics'}), {key:'ArrowLeft'});
  expect(screen.getByRole('button', {name:'Record list'})).toBeTruthy();
  expect(screen.queryByRole('button', {name:'Summary report'})).toBeNull();
});

it('makes an empty application menu explicit and allows reloading it', async () => {
  const payload = layoutPayload({applications:[{id:'example',title:'Example',menus:[]}]});
  payload.layout.left.navigation.presentation = 'sections';
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar section="workspaces"/>);
  expect(await screen.findByText(/No navigation is available for Example/)).not.toBeNull();
  const calls = fetch.mock.calls.length;
  fireEvent.click(screen.getByRole('button', {name:'Reload menu'}));
  await waitFor(() => expect(fetch.mock.calls.length).toBeGreaterThan(calls));
});

it('uses application scope for later menu opens and labels instead of another focused window', async () => {
  const {applicationScope} = await import('../services/applicationScope');
  applicationScope.clear();
  const payload = layoutPayload({applications:[
    {id:'analytics',providerIdentity:'producer',title:'Analytics',scope:{keys:['entityId','entityName']},menus:[
      {id:'select',title:'Entity',scopeLabelKey:'entityName',action:{type:'window',windowKey:'selector'}},
      {id:'summary',title:'Summary',action:{type:'window',windowKey:'summary',parameterBindings:{Entity:{from:'entityId'}}}},
    ]},
    {id:'operations',title:'Operations',menus:[]},
  ]});
  fetch.mockResolvedValue(response(payload));
  openWindow.mockImplementation((key,title,refs,options)=>{
    const entry={windowId:`opened-${key}`,windowKey:key,parameters:options.parameters};
    windowSignals.activeWindows.value=[...windowSignals.activeWindows.value,entry];return entry;
  });
  render(<WorkspaceSidebar/>);
  await screen.findByRole('button',{name:'Entity'});
  expect(screen.getByRole('button',{name:'Summary'}).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Entity'}));
  await act(async()=>applicationScope.set({identity:{windowId:'opened-selector'}},{entityId:12,entityName:'Selected entity'}));
  expect(screen.getByRole('button',{name:'Entity: Selected entity'})).toBeTruthy();
  await act(async()=>{
    windowSignals.activeWindows.value=[...windowSignals.activeWindows.value,{windowId:'other-app',parameters:{entityId:99}}];
    windowSignals.selectedWindowId.value='other-app';
  });
  fireEvent.click(screen.getByRole('button',{name:'Summary'}));
  expect(openWindow).toHaveBeenLastCalledWith('summary','Summary',[],expect.objectContaining({parameters:{Entity:12}}));
  applicationScope.clear();
});

it('refreshes published menus on focus without reopening the current window or switching apps', async () => {
  const apps = [
    {id:'first',title:'First',menus:[]},
    {id:'second',title:'Second',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]},
  ];
  const initial = layoutPayload({applications:apps});
  initial.layoutRevision = 'one';
  initial.layout.left.navigation.presentation = 'sections';
  initial.layout.left.width.preferenceScope = 'global';
  const next = structuredClone(initial);
  next.layoutRevision = 'two';
  next.layout.applications[1].menus.push({id:'new',title:'New report',action:{type:'report',resourceUri:'report://example/new'}});
  fetch.mockResolvedValueOnce(response(initial)).mockResolvedValue(response(next));
  openWindow.mockReturnValue({windowId:'retained'});
  render(<WorkspaceSidebar section="workspaces" destination='["second","records"]'/>);
  await screen.findByRole('button',{name:'Records',exact:true});
  expect(openWindow).toHaveBeenCalledTimes(1);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await screen.findByRole('button',{name:'New report',exact:true});
  expect(screen.getByRole('tab',{name:'Second',exact:true}).getAttribute('aria-selected')).toBe('true');
  expect(openWindow).toHaveBeenCalledTimes(1);
  const authCalls = getAuthMeSilently.mock.calls.length;
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(getAuthMeSilently).toHaveBeenCalledTimes(authCalls + 1);
  expect(openWindow).toHaveBeenCalledTimes(1);
});

it('removes revoked applications on refresh without breaking conversation history', async () => {
  const initial = layoutPayload({applications:[{id:'restricted',title:'Restricted',menus:[{id:'records',title:'Restricted records',action:{type:'window',windowKey:'records'}}]}]});
  initial.layoutRevision='one';
  const next=layoutPayload({applications:[]});
  next.layoutRevision='two';
  fetch.mockResolvedValueOnce(response(initial)).mockResolvedValue(response(next));
  render(<WorkspaceSidebar/>);
  await screen.findByRole('button',{name:'Restricted records'});
  const history=screen.getByTestId('conversation-sidebar');
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Restricted records'})).toBeNull());
  expect(history.isConnected).toBe(true);
  expect(screen.queryByText(/cohort denied/i)).toBeNull();
});

it('refreshes on a bounded timer, skips hidden pages, and never overlaps requests', async () => {
  let tick;
  const interval=vi.spyOn(window,'setInterval').mockImplementation(callback=>{tick=callback;return 98765;});
  const clear=vi.spyOn(window,'clearInterval');
  const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(false);
  let finish;
  const payload=layoutPayload({applications:[{id:'app',title:'App',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]}]});
  payload.layoutRevision='one';
  fetch.mockResolvedValueOnce(response(payload)).mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  const mounted=render(<WorkspaceSidebar/>);
  try {
    await screen.findByRole('button',{name:'Records'});
    expect(interval).toHaveBeenCalledWith(expect.any(Function),15000);
    hidden.mockReturnValue(true);
    await act(async()=>{tick();});
    expect(fetch).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(false);
    await act(async()=>{tick();tick();window.dispatchEvent(new Event('focus'));});
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(async()=>{finish(response(payload));});
    mounted.unmount();
    expect(clear).toHaveBeenCalledWith(98765);
    window.dispatchEvent(new Event('focus'));
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally {
    mounted.unmount(); interval.mockRestore(); clear.mockRestore(); hidden.mockRestore();
  }
});


it.each([401,403])('clears previously admitted navigation after background HTTP %s',async status=>{
  const payload=layoutPayload({applications:[{id:'example',title:'Example',menus:[{id:'records',title:'Records',action:{type:'window',windowKey:'records'}}]}]});
  payload.layoutRevision='one';
  fetch.mockResolvedValueOnce(response(payload)).mockResolvedValue(response({},status));
  const topbar=vi.fn();
  render(<WorkspaceSidebar onTopbarActionsChange={topbar}/>);
  await screen.findByRole('button',{name:'Records',exact:true});
  await act(async()=>window.dispatchEvent(new Event('focus')));
  expect(screen.queryByRole('button',{name:'Records',exact:true})).toBeNull();
  expect(topbar).toHaveBeenLastCalledWith([]);
});

it.each([200, 403])('keeps the chat sidebar mounted while same-account renewal is checked, then applies HTTP %s', async status => {
  const payload = layoutPayload({applications: []});
  payload.layout.left.navigation.presentation = 'sections';
  const accountKey = workspaceStyleAccountKey({subject: 'menu-test-user'}, sdkBaseURL);
  let finishRenewal;
  fetch.mockResolvedValueOnce(response(payload));
  render(<WorkspaceSidebar />);
  const sidebar = await screen.findByTestId('conversation-sidebar');
  fetch.mockImplementationOnce(() => new Promise(resolve => {finishRenewal = resolve;}));
  await act(async () => {
    window.dispatchEvent(new CustomEvent('agently:session-reset', {detail: {accountKey}}));
    window.dispatchEvent(new CustomEvent('agently:authorized', {detail: {accountKey}}));
  });
  expect(screen.getByTestId('conversation-sidebar')).toBe(sidebar);
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async () => finishRenewal(response(status === 200 ? payload : {}, status)));
  expect(screen.queryByTestId('conversation-sidebar')).toBe(status === 200 ? sidebar : null);
});

it.each(['agently:session-reset','agently:logout'])('discards retained identity and late reads on %s',async event=>{
  const initial=layoutPayload({applications:[{id:'restricted',title:'Restricted',menus:[{id:'records',title:'Restricted records',action:{type:'window',windowKey:'records'}}]}]});
  initial.layoutRevision='first-owner';
  let finishPrevious;
  fetch.mockResolvedValue(response({},503)).mockResolvedValueOnce(response(initial)).mockImplementationOnce(()=>new Promise(resolve=>{finishPrevious=resolve;}));
  const topbar=vi.fn();
  render(<WorkspaceSidebar onTopbarActionsChange={topbar}/>);
  await screen.findByRole('button',{name:'Restricted records',exact:true});
  await act(async()=>window.dispatchEvent(new Event('focus')));
  expect(fetch).toHaveBeenCalledTimes(2);
  await act(async()=>window.dispatchEvent(new Event(event)));
  expect(screen.queryByRole('button',{name:'Restricted records',exact:true})).toBeNull();
  expect(topbar).toHaveBeenLastCalledWith([]);
  getAuthMeSilently.mockResolvedValue({subject:'another-example-user'});
  await act(async()=>finishPrevious(response(initial)));
  expect(screen.queryByRole('button',{name:'Restricted records',exact:true})).toBeNull();
  fetch.mockResolvedValue(response({},503));
  await act(async()=>window.dispatchEvent(new Event('agently:authorized')));
  await screen.findByRole('alert', {}, {timeout: 3000});
  expect(screen.queryByRole('button',{name:'Restricted records',exact:true})).toBeNull();
  await act(async()=>window.dispatchEvent(new Event('focus')));
  expect(screen.queryByRole('button',{name:'Restricted records',exact:true})).toBeNull();
  const next=layoutPayload({applications:[{id:'public',title:'Public',menus:[{id:'summary',title:'Public summary',action:{type:'window',windowKey:'summary'}}]}]});
  next.layoutRevision='next-owner';
  fetch.mockResolvedValue(response(next));
  await act(async()=>window.dispatchEvent(new Event('focus')));
  expect(screen.getByRole('button',{name:'Public summary',exact:true})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'Restricted records',exact:true})).toBeNull();
});

it.each(['split', 'sections'])('renders portable group and leaf drawings while preserving %s navigation actions', async presentation => {
  // Independently authored shapes exercise filled outlines and stroke geometry.
  const groupIcon = {viewBox: [0, 0, 20, 20], paths: ['M2 3L17 3L9 18Z'], fill: 'currentColor', stroke: 'none'};
  const leafIcon = {viewBox: [0, 0, 24, 24], rects: [{x: 3, y: 4, width: 17, height: 15, rx: 2}]};
  const payload = layoutPayload({applications: [{id: 'tools', title: 'Tools', menus: [{id: 'group', title: 'Shapes', iconSvg: groupIcon, children: [
    {id: 'leaf', title: 'Inspect shape', iconSvg: leafIcon, action: {type: 'window', windowKey: 'shapeInspector', parameters: {shape: 7}}},
  ]}]}]});
  payload.layout.left.navigation.presentation = presentation;
  fetch.mockResolvedValue(response(payload));
  const onSectionChange = vi.fn();
  render(<WorkspaceSidebar section="workspaces" onSectionChange={onSectionChange}/>);
  const group = await screen.findByRole('button', {name: 'Shapes'});
  expect(group.querySelector('svg[viewBox="0 0 20 20"]')?.getAttribute('fill')).toBe('currentColor');
  expect(group.querySelector('svg[viewBox="0 0 20 20"]')?.getAttribute('stroke')).toBe('none');
  const leaf = screen.getByRole('button', {name: 'Inspect shape'});
  expect(leaf.querySelector('svg[viewBox="0 0 24 24"] rect')?.getAttribute('width')).toBe('17');
  fireEvent.click(group);
  expect(screen.queryByRole('button', {name: 'Inspect shape'})).toBeNull();
  fireEvent.click(group);
  fireEvent.click(screen.getByRole('button', {name: 'Inspect shape'}));
  if (presentation === 'sections') expect(onSectionChange).toHaveBeenCalledWith('workspaces', JSON.stringify(['tools', 'group', 'leaf']));
  else expect(openWindow).toHaveBeenCalledWith('shapeInspector', 'Inspect shape', [], expect.objectContaining({parameters: {shape: 7}}));
});

it('refreshes query navigation with only the selected application context, preserving false and zero', async () => {
  const {applicationScope} = await import('../services/applicationScope');
  applicationScope.clear();
  const apps = [
    {id:'selected',providerIdentity:'source-one',title:'Selected app',scope:{keys:['entityId','enabled','labels']},menus:[{id:'choose',title:'Choose context',action:{type:'window',windowKey:'selector'}}]},
    {id:'peer',providerIdentity:'source-two',title:'Peer app',scope:{keys:['entityId','privateValue']},menus:[]},
  ];
  const payload=layoutPayload({applications:apps});payload.layoutRevision='same-source-revision';
  fetch.mockImplementation(async url=>{
    const selected=new URL(url,window.location.origin).searchParams;
    if(!selected.has('parameters'))return response(payload);
    const next=structuredClone(payload);const context=JSON.parse(selected.get('parameters'));
    if(Object.hasOwn(context,'entityId'))next.layout.applications[0].menus.push({id:'scoped',title:`Rows for ${context.entityId}`,action:{type:'window',windowKey:'rows'}});
    return response(next);
  });
  openWindow.mockImplementation(()=>{const entry={windowId:'selector-root',parameters:{}};windowSignals.activeWindows.value=[entry];return entry;});
  render(<WorkspaceSidebar/>);fireEvent.click(await screen.findByRole('button',{name:'Choose context'}));
  const initialCalls=fetch.mock.calls.length;
  await act(async()=>{
    const peer={windowId:'peer-root',parameters:{}};windowSignals.activeWindows.value=[...windowSignals.activeWindows.value,peer];
    applicationScope.register(peer,apps[1],{});applicationScope.set({identity:{windowId:peer.windowId}},{entityId:99,privateValue:'peer-only'});
    windowSignals.selectedWindowId.value=peer.windowId;windowSignals.getFormSignal.mockReturnValue({value:{entityId:88,focusedOnly:'omit'}});
  });
  expect(fetch).toHaveBeenCalledTimes(initialCalls);
  await act(async()=>applicationScope.set({identity:{windowId:'selector-root'}},{entityId:0,enabled:false,labels:['A']}));
  await screen.findByRole('button',{name:'Rows for 0'});
  const query=new URL(fetch.mock.calls.at(-1)[0],window.location.origin).searchParams;
  expect(query.get('applicationId')).toBe('selected');expect(query.get('providerIdentity')).toBe('source-one');
  expect(JSON.parse(query.get('parameters'))).toEqual({entityId:0,enabled:false,labels:['A']});
  expect(screen.getByRole('tab',{name:'Selected app'}).getAttribute('aria-selected')).toBe('true');
  expect(applicationScope.inputs(apps[0])).toEqual({entityId:0,enabled:false,labels:['A']});
  applicationScope.clear();
});

it('supersedes pending context pulls and ignores late responses without losing selected application scope',async()=>{
  const {applicationScope}=await import('../services/applicationScope');applicationScope.clear();
  const app={id:'query',providerIdentity:'owner',title:'Query app',scope:{keys:['entityId']},menus:[{id:'choose',title:'Choose context',action:{type:'window',windowKey:'selector'}}]};
  const initial=layoutPayload({applications:[app]});initial.layoutRevision='constant';
  const pending=new Map();
  fetch.mockImplementation(url=>{
    const query=new URL(url,window.location.origin).searchParams;
    if(!query.has('parameters'))return Promise.resolve(response(initial));
    const context=JSON.parse(query.get('parameters'));
    return new Promise(resolve=>pending.set(context.entityId,resolve));
  });
  openWindow.mockImplementation(()=>{const entry={windowId:'query-selector',parameters:{}};windowSignals.activeWindows.value=[entry];return entry;});
  render(<WorkspaceSidebar/>);fireEvent.click(await screen.findByRole('button',{name:'Choose context'}));
  await act(async()=>applicationScope.set({identity:{windowId:'query-selector'}},{entityId:1}));await waitFor(()=>expect(pending.has(1)).toBe(true));
  await act(async()=>applicationScope.set({identity:{windowId:'query-selector'}},{entityId:2}));await waitFor(()=>expect(pending.has(2)).toBe(true));
  const result=id=>{const payload=structuredClone(initial);payload.layout.applications[0].menus.push({id:'rows',title:`Rows ${id}`,action:{type:'window',windowKey:'rows'}});return response(payload);};
  await act(async()=>pending.get(2)(result(2)));await screen.findByRole('button',{name:'Rows 2'});
  await act(async()=>pending.get(1)(result(1)));expect(screen.queryByRole('button',{name:'Rows 1'})).toBeNull();
  expect(screen.getByText('Query app',{exact:true})).toBeTruthy();expect(applicationScope.inputs(app)).toEqual({entityId:2});
  applicationScope.clear();
});

it.each([false, true])('clears selected context before a renewed session read and ignores the old response (same account: %s)',async sameAccount=>{
  const {applicationScope}=await import('../services/applicationScope');applicationScope.clear();
  const app={id:'scoped',providerIdentity:'owner',title:'Scoped app',scope:{keys:['entityId']},menus:[{id:'choose',title:'Choose context',action:{type:'window',windowKey:'selector'}}]};
  const initial=layoutPayload({applications:[app]});let finishOld;
  fetch.mockImplementation(url=>new URL(url,window.location.origin).searchParams.has('parameters')?new Promise(resolve=>finishOld=resolve):Promise.resolve(response(initial)));
  openWindow.mockImplementation(()=>{const entry={windowId:'actor-selector',parameters:{}};windowSignals.activeWindows.value=[entry];return entry;});
  render(<WorkspaceSidebar/>);fireEvent.click(await screen.findByRole('button',{name:'Choose context'}));
  await act(async()=>applicationScope.set({identity:{windowId:'actor-selector'}},{entityId:7}));await waitFor(()=>expect(finishOld).toBeTypeOf('function'));
  const principal = {subject: sameAccount ? 'menu-test-user' : 'new-actor'};
  const detail = {accountKey: workspaceStyleAccountKey(principal, sdkBaseURL)};
  getAuthMeSilently.mockResolvedValue(principal);
  await act(async()=>window.dispatchEvent(new CustomEvent('agently:session-reset', {detail})));
  await act(async()=>window.dispatchEvent(new CustomEvent('agently:authorized', {detail})));await screen.findByRole('button',{name:'Choose context'});
  expect(()=>applicationScope.set({identity:{windowId:'actor-selector'}},{entityId:8})).toThrow('Application scope is unavailable');
  const last=new URL(fetch.mock.calls.at(-1)[0],window.location.origin);expect(last.searchParams.has('parameters')).toBe(false);expect(applicationScope.inputs(app)).toEqual({});
  const stale=structuredClone(initial);stale.layout.applications[0].menus.push({id:'stale',title:'Previous actor rows',action:{type:'window',windowKey:'stale'}});
  await act(async()=>finishOld(response(stale)));expect(screen.queryByRole('button',{name:'Previous actor rows'})).toBeNull();applicationScope.clear();
});

it('forces a style refresh only for the explicit reload that requested it', async () => {
  const {getWorkspaceStyleManager} = await import('../services/workspaceStyles');
  const loadStyles = vi.spyOn(getWorkspaceStyleManager(), 'loadApplicationStyles').mockResolvedValue();
  try {
    const payload = {...layoutPayload({applications: menuApplications}), uiStyleSource: 'managed'};
    fetch.mockResolvedValue(response(payload));
    render(<WorkspaceSidebar/>);
    await screen.findByRole('button', {name: 'Records', exact: true});
    fireEvent.click(screen.getByRole('button', {name: 'Reload navigation'}));
    await waitFor(() => expect(loadStyles.mock.calls.at(-1)[1].force).toBe(true));
    await act(async () => {
      window.dispatchEvent(new Event('agently:session-reset'));
      window.dispatchEvent(new Event('agently:authorized'));
    });
    await screen.findByRole('button', {name: 'Records', exact: true});
    expect(loadStyles.mock.calls.map(([, options]) => options.force)).toEqual([false, true, false]);
  } finally {
    loadStyles.mockRestore();
  }
});

it('requires fresh identity for a standalone reset and holds navigation after logout', async () => {
  const payload = layoutPayload({applications: menuApplications});
  fetch.mockResolvedValue(response(payload));
  render(<WorkspaceSidebar/>);
  await screen.findByRole('button', {name: 'Records', exact: true});
  fetch.mockClear();
  await act(async () => window.dispatchEvent(new Event('agently:session-reset')));
  expect(fetch).not.toHaveBeenCalled();
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(getAuthMeSilently).toHaveBeenLastCalledWith({refresh: true});
  await screen.findByRole('button', {name: 'Records', exact: true});
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/v1/workspace/layout']);
  fetch.mockClear();
  await act(async () => window.dispatchEvent(new Event('agently:logout')));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(fetch).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', {name: 'Records', exact: true})).toBeNull();
});

it('opens exact personal window and report pins through existing menu dispatch', async () => {
  preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true,groups:[{id:'weekly',label:'Weekly checks',items:[
    {id:'personal-orders',kind:'window',provider:'example',uri:'window://example/orders',alias:'Pinned Orders'},
    {id:'personal-overview',kind:'report',provider:'example',uri:'report://example/overview',alias:'Pinned Overview',parameters:{period:'month'}},
  ]}]}});
  fetch.mockResolvedValue(response(layoutPayload({applications:menuApplications})));
  render(<WorkspaceSidebar conversationId="personal-conversation"/>);
  fireEvent.click(await screen.findByRole('tab',{name:'My workspace'}));
  fireEvent.click(await screen.findByRole('button',{name:'Pinned Orders'}));
  expect(openWindow).toHaveBeenLastCalledWith('window://example/orders','Pinned Orders',[],expect.objectContaining({resourceRef:{uri:'window://example/orders'},providerIdentity:'example'}));
  fireEvent.click(screen.getByRole('button',{name:'Pinned Overview'}));
  expect(openWindow).toHaveBeenLastCalledWith('report://example/overview','Pinned Overview',[],expect.objectContaining({resourceRef:{uri:'report://example/overview'},parameters:{period:'month'}}));
  expect(preferencesRequest.mock.calls.filter(([path,options])=>path==='/v1/api/me/preferences'&&options?.method==='PATCH')).toHaveLength(0);
});

it('refreshes changed personal preferences without fetching the published layout again', async () => {
 preferencesRequest.mockResolvedValueOnce({workspace:{}}).mockResolvedValueOnce({workspace:{enabled:true,groups:[{id:'weekly',label:'Weekly',items:[{id:'orders',kind:'window',provider:'example',uri:'window://example/orders',alias:'Pinned Orders'}]}]}});
 fetch.mockResolvedValue(response(layoutPayload({applications:menuApplications})));
 render(<WorkspaceSidebar/>);
 await screen.findByRole('button',{name:'Records'});
 await waitFor(()=>expect(preferencesRequest.mock.calls.some(([path])=>path==='/v1/api/me/preferences')).toBe(true));
 const before=fetch.mock.calls.length;
 await act(async()=>window.dispatchEvent(new CustomEvent('agently:workspace-preferences-changed')));
 await screen.findByRole('tab',{name:'My workspace'});
 expect(fetch.mock.calls.length).toBe(before);
});

it('hides an application only in presentation while retaining its exact open destination', async () => {
 preferencesRequest.mockResolvedValueOnce({workspace:{hiddenApplications:['["","advertising"]']}});
 const payload=layoutPayload({applications:menuApplications});payload.layout.left.navigation.presentation='sections';
 fetch.mockResolvedValue(response(payload));
 render(<WorkspaceSidebar section="workspaces" destination='["advertising","records"]'/>);
 await waitFor(()=>expect(openWindow).toHaveBeenCalledTimes(1));
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'Advertising'})).toBeNull());
 expect(openWindow).toHaveBeenCalledWith('recordList','Records',[],expect.objectContaining({parameters:{source:'workspace-menu'}}));
 expect(payload.layout.applications).toEqual(menuApplications);
});

it.each(['menu','tiles','both'])('uses the %s presentation without changing pin targets or reading the catalog again',async mode=>{
 preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true,presentation:mode,groups:[{id:'weekly',label:'Weekly',items:[{id:'orders',kind:'window',provider:'example',uri:'window://example/orders',alias:'Pinned orders',parameters:{RecordId:[7]}}]}]}});
 fetch.mockResolvedValue(response(layoutPayload({applications:menuApplications})));
 const onSectionWindow=vi.fn(),onSectionChange=vi.fn();
 render(<WorkspaceSidebar section="workspaces" onSectionWindow={onSectionWindow} onSectionChange={onSectionChange}/>);
 const personal=await screen.findByRole('tab',{name:'My workspace'});
 const reads=fetch.mock.calls.length;
 fireEvent.click(personal);
 await waitFor(()=>expect(personal.getAttribute('aria-selected')).toBe('true'));
 if(mode==='tiles')expect(screen.queryByRole('button',{name:'Pinned orders'})).toBeNull();
 else expect(screen.getByRole('button',{name:'Pinned orders'})).toBeTruthy();
 if(mode!=='menu'){
  expect(screen.getByRole('button',{name:'Open My workspace tiles'})).toBeTruthy();
  await waitFor(()=>expect(onSectionWindow.mock.calls.at(-1)?.[5]).toBeTruthy());
  const overview=onSectionWindow.mock.calls.at(-1)[5];
  const pin=overview.groups[0].children[0];
  await act(async()=>overview.onSelect(pin,['weekly']));
  expect(openWindow).toHaveBeenCalledWith('window://example/orders','Pinned orders',[],expect.objectContaining({providerIdentity:'example',parameters:{RecordId:[7]},resourceRef:{uri:'window://example/orders'}}));
 }else expect(screen.queryByRole('button',{name:'Open My workspace tiles'})).toBeNull();
 expect(fetch.mock.calls.length).toBe(reads);
});

it('changing presentation retains the open pin and does not reopen its resource',async()=>{
 const prefs={enabled:true,presentation:'both',groups:[{id:'weekly',label:'Weekly',items:[{id:'orders',kind:'window',provider:'example',uri:'window://example/orders',alias:'Pinned orders'}]}]};
 preferencesRequest.mockResolvedValueOnce({workspace:prefs}).mockResolvedValueOnce({workspace:{...prefs,presentation:'tiles'}});
 const payload=layoutPayload({applications:menuApplications});payload.layout.left.navigation.presentation='sections';fetch.mockResolvedValue(response(payload));
 openWindow.mockImplementation((key,title,refs,options)=>{const entry={windowId:'retained-personal',windowKey:key,parameters:options.parameters};windowSignals.activeWindows.value=[entry];return entry;});
 const onSectionWindow=vi.fn();
 render(<WorkspaceSidebar section="workspaces" destination='["agently.personal-workspace","weekly","orders"]' onSectionWindow={onSectionWindow}/>);
 await waitFor(()=>expect(openWindow).toHaveBeenCalledTimes(1));
 const reads=fetch.mock.calls.length;
 await act(async()=>window.dispatchEvent(new CustomEvent('agently:workspace-preferences-changed')));
 await waitFor(()=>expect(screen.queryByRole('button',{name:'Pinned orders'})).toBeNull());
 expect(openWindow).toHaveBeenCalledTimes(1);
 expect(windowSignals.activeWindows.value[0].windowId).toBe('retained-personal');
 expect(fetch.mock.calls.length).toBe(reads);
 expect(onSectionWindow.mock.calls.at(-1)?.[5]).toBeUndefined();
});

it('restores the personal application and retains it during a published layout refresh',async()=>{
 preferencesRequest.mockResolvedValueOnce({workspace:{enabled:true,presentation:'both',groups:[{id:'weekly',label:'Weekly',items:[{id:'orders',kind:'window',provider:'example',uri:'window://example/orders',alias:'Pinned orders'}]}]}});
 const payload=layoutPayload({applications:menuApplications});payload.layout.left.navigation.presentation='sections';
 fetch.mockResolvedValue(response(payload));
 window.localStorage.setItem('agently.layoutPreferences.v1:'+JSON.stringify([payload.workspaceId,'menu-test-user',payload.layout.id]),JSON.stringify({activeApp:'agently.personal-workspace'}));
 const onSectionWindow=vi.fn();
 render(<WorkspaceSidebar section="workspaces" onSectionWindow={onSectionWindow}/>);
 const tab=await screen.findByRole('tab',{name:'My workspace'});
 await waitFor(()=>expect(tab.getAttribute('aria-selected')).toBe('true'));
 await waitFor(()=>expect(onSectionWindow.mock.calls.at(-1)?.[5]).toBeTruthy());
 const before=fetch.mock.calls.length;
 await act(async()=>window.dispatchEvent(new Event('focus')));
 await waitFor(()=>expect(fetch.mock.calls.length).toBeGreaterThan(before));
 expect(screen.getByRole('tab',{name:'My workspace'}).getAttribute('aria-selected')).toBe('true');
 expect(screen.getByRole('button',{name:'Pinned orders'})).toBeTruthy();
});

it('renames and hides published navigation per user without reopening its active window',async()=>{
 preferencesRequest.mockResolvedValueOnce({workspace:{}}).mockResolvedValueOnce({workspace:{applicationLabels:{'["","advertising"]':'My advertising'},menuLabels:{'["","advertising","records"]':'My records'},hiddenMenus:['["","advertising","records"]']}});
 const payload=layoutPayload({applications:menuApplications});payload.layout.left.navigation.presentation='sections';fetch.mockResolvedValue(response(payload));
 openWindow.mockImplementation((key,title,refs,options)=>{const entry={windowId:'kept-records',windowKey:key,parameters:options.parameters};windowSignals.activeWindows.value=[entry];return entry;});
 render(<WorkspaceSidebar section="workspaces" destination='["advertising","records"]'/>);
 await waitFor(()=>expect(openWindow).toHaveBeenCalledTimes(1));
 const reads=fetch.mock.calls.length;
 await act(async()=>window.dispatchEvent(new CustomEvent('agently:workspace-preferences-changed')));
 await screen.findByRole('tab',{name:'My advertising'});
 expect(screen.queryByRole('button',{name:'My records'})).toBeNull();
 expect(openWindow).toHaveBeenCalledTimes(1);
 expect(windowSignals.activeWindows.value[0].windowId).toBe('kept-records');
 expect(fetch.mock.calls.length).toBe(reads);
 expect(payload.layout.applications).toEqual(menuApplications);
});

it('applies browser-only visibility even when server preferences fail',async()=>{
 const app={id:'example',title:'Example',menus:[]};
 const scope=workspaceVisibilityScope('menu-test-workspace',{subject:'menu-test-user'});
 saveBrowserWorkspaceVisibility(scope,{action:'set_application_visibility',applicationId:workspaceApplicationKey(app),hidden:true});
 preferencesRequest.mockRejectedValueOnce(new Error('Server preferences unavailable'));
 fetch.mockResolvedValue(response(layoutPayload({applications:[app,{id:'other',title:'Other',menus:[]}]})));
 render(<WorkspaceSidebar/>);
 await screen.findByRole('tab',{name:'Other'});
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'Example'})).toBeNull());
 const reads=preferencesRequest.mock.calls.length;
 await act(async()=>saveBrowserWorkspaceVisibility(scope,{action:'set_application_visibility',applicationId:workspaceApplicationKey(app),hidden:false}));
 await screen.findByRole('tab',{name:'Example'});
 expect(preferencesRequest.mock.calls.length).toBe(reads);
});

it.each(['remove','clear'])('restores navigation when browser visibility storage is %s',async operation=>{
 const app={id:'example',title:'Example',menus:[]};
 const scope=workspaceVisibilityScope('menu-test-workspace',{subject:'menu-test-user'});
 saveBrowserWorkspaceVisibility(scope,{action:'set_application_visibility',applicationId:workspaceApplicationKey(app),hidden:true});
 fetch.mockResolvedValue(response(layoutPayload({applications:[app,{id:'other',title:'Other',menus:[]}]})));
 render(<WorkspaceSidebar/>);
 await screen.findByRole('tab',{name:'Other'});
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'Example'})).toBeNull());
 const reads=preferencesRequest.mock.calls.length;
 await act(async()=>{if(operation==='clear')localStorage.clear();else localStorage.removeItem(visibilityKey(scope));window.dispatchEvent(new StorageEvent('storage',{key:operation==='clear'?null:visibilityKey(scope)}));});
 await screen.findByRole('tab',{name:'Example'});
 expect(preferencesRequest.mock.calls.length).toBe(reads);
});

it.each(['sections','navigation'])('keeps Manage Workspace available when all applications are hidden (%s)',async presentation=>{
 const app={id:'example',title:'Example',menus:[{id:'orders',title:'Orders',action:{type:'window',windowKey:'orders'}}]};
 const scope=workspaceVisibilityScope('menu-test-workspace',{subject:'menu-test-user'});
 saveBrowserWorkspaceVisibility(scope,{action:'set_application_visibility',applicationId:workspaceApplicationKey(app),hidden:true});
 const payload=layoutPayload({applications:[app]});
 if(presentation==='sections')payload.layout.left.navigation.presentation='sections';
 fetch.mockResolvedValue(response(payload));
 const manage=vi.fn();
 render(<WorkspaceSidebar section="workspaces" onManageWorkspace={manage}/>);
 await waitFor(()=>expect(fetch).toHaveBeenCalled());
 await act(async()=>{});
 await waitFor(()=>expect(screen.queryByRole('tab',{name:'Example'})).toBeNull());
 const button=screen.getByRole('button',{name:'Manage Workspace'});
 expect(button.disabled).toBe(false);
 fireEvent.click(button);expect(manage).toHaveBeenCalledTimes(1);
 expect(openWindow).not.toHaveBeenCalled();
});

it.each(['global','user'])('keeps collapsed groups per user with %s sidebar width', async preferenceScope => {
 const payload=layoutPayload({applications:[{id:'reports',title:'Reports',menus:[{id:'saved',title:'Saved reports',children:[
   {id:'weekly',title:'Weekly report',action:{type:'report',resourceUri:'report://example/weekly'}},
 ]}]}]});
 payload.layout.left.width={...payload.layout.left.width,preferenceScope,preferenceKey:'fixture-width'};
 fetch.mockResolvedValue(response(payload));
 const show=async subject=>{
   getAuthMeSilently.mockResolvedValue({subject});
   const view=render(<WorkspaceSidebar/>);
   return {view,toggle:await screen.findByRole('button',{name:'Saved reports'})};
 };
 let {view,toggle}=await show('alice');
 fireEvent.click(toggle);
 expect(toggle.getAttribute('aria-expanded')).toBe('false');
 view.unmount();
 ({view,toggle}=await show('bob'));
 expect(toggle.getAttribute('aria-expanded')).toBe('true');
 view.unmount();
 ({view,toggle}=await show('alice'));
 expect(toggle.getAttribute('aria-expanded')).toBe('false');
 fireEvent.click(toggle);
 expect(screen.getByRole('button',{name:'Weekly report'})).toBeTruthy();
});
