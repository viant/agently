// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {SettingProvider, activeWindows, selectedTabId, selectedWindowId, addWindow, removeWindow} from 'forge/core';
import {getWindowContext} from 'forge/core/context/registry.js';
import {resolveTableLink} from 'forge/utils/tableLink.js';
import {useShellNavigation} from '../hooks/useShellNavigation.js';

const {getAuthMeSilently}=vi.hoisted(()=>({getAuthMeSilently:vi.fn()}));
vi.mock('../services/agentlyClient',()=>({getAuthMeSilently}));
vi.mock('./Sidebar',()=>({default:()=>null}));
vi.mock('./InlineReportWorkspace.jsx',()=>({default:()=>null}));
vi.mock('./ToolFeedDetail.jsx',()=>({default:()=>null}));
vi.mock('./mcpApps/AppRenderer.jsx',()=>({default:()=>null}));
vi.mock('./ConversationAuditDestination.jsx',()=>({default:()=>null,isConversationAuditWindow:()=>false}));
vi.mock('forge/components',async()=>({
  WindowContent:(await import('forge/components/WindowContent.jsx')).default,
  WindowManager:(await import('forge/components/WindowManager.jsx')).default,
  Typography:(await import('forge/components/Typography.jsx')).default,
  typographyProps:(await import('forge/components/Typography.jsx')).typographyProps,
  Icon:(await import('forge/components/Icon.jsx')).default,
  SelectControl:(await import('forge/components/SelectControl.jsx')).default,
  Button:(await import('forge/components/Button.jsx')).default,
}));
import WorkspaceSidebar from './WorkspaceSidebar.jsx';
import ConversationWorkspaceSurface from './ConversationWorkspaceSurface.jsx';
import AppSectionContent from './AppSectionContent.jsx';
import {applicationScope} from '../services/applicationScope.js';

function Workspace({sidebarVersion=0,sections=false}){
  const [entry,setEntry]=React.useState(null);
  const [route,setRoute]=React.useState({section:sections?'workspaces':'chat',destination:''});
  const [sectionVisible,setSectionVisible]=React.useState(false);
  return <>
    <WorkspaceSidebar key={sidebarVersion} section={route.section} destination={route.destination}
      onSectionChange={(section,destination)=>setRoute({section,destination})}
      onSectionWindow={setEntry} onSectionPresentationChange={setSectionVisible}
      onOpenWorkspace={()=>setEntry(activeWindows.peek().find(window=>window.windowId===selectedWindowId.peek()))}/>
    {sections?<button onClick={()=>setRoute({section:'workspaces',destination:'["missing"]'})}>Navigate unavailable destination</button>:null}
    {entry ? sections ? sectionVisible ? <AppSectionContent window={entry}/> : null
      : <ConversationWorkspaceSurface activeSurface="workspace" workspaceWindow={entry} workspaceWindows={[entry]} chatWindow={null}/> : null}
  </>;
}

const listRoute = JSON.stringify(['example','directory']);
const recordLink = {
  kind:'window', windowKey:'detail', identityParameters:['EntityId'],
  parameters:{EntityId:{source:'row', selector:'id', wrap:'array'}},
  windowTitleSource:'value',
};
const detailQuery = id => JSON.stringify(['items','name','EntityId',id]);
// Synthetic result view: both the ID and name open a fresh instance.
const resultLink = {
  kind:'window',windowKey:'result',newInstance:true,identityParameters:['EntityId'],
  windowTitleSource:'row',windowTitleTemplate:'{{name}}',
  parameters:{EntityId:{source:'row',selector:'id'},sourceKind:'preset',sourceId:'summary',mode:'result',executeOnOpen:true},
};
function Directory({entry, destination}) {
  const navigation = useShellNavigation({enabled:true, section:'workspaces', destination, onRestore:()=>{}});
  const [header,setHeader] = React.useState(null);
  return <>
    <header ref={setHeader}/>
    <AppSectionContent noHeaderTabs window={entry} navigation={navigation} headerMount={header}/>
  </>;
}

async function mountDirectory({detail, link=recordLink, denied=false, denyRows=false, denyChild=false, dynamic=false, pendingList, pendingChild, multipleSources=false,
  destination=listRoute, listKey='window://example/list', containerId='items', rows=[{id:51,name:'First'},{id:52,name:'Second'}], href, idLink, idColumn,
  relationship}={}) {
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  const query = new URLSearchParams({section:'workspaces', destination, retain:'yes'});
  if (detail) query.set('detail',detail);
  window.history.replaceState(null,'',href ?? '/?'+query);
  const reads=[];
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const column = {id:'name',type:'link',name:'Item',link};
  const detailFields = [{id:'detailName',type:'text',label:'Detail data',scope:'windowForm',dataField:'value'}];
  const detailContent = relationship ? {
    id:'detail',kind:'details.page',containers:[
      {id:'breadcrumbs',role:'details-breadcrumbs',dataSourceRef:'relationship',fetchData:false,containers:[
        {id:'relatedCrumb',role:relationship.unrendered ? 'details-breadcrumb-label' : 'details-breadcrumb-parent',
          title:'Related',dataSourceRef:'relationship',fetchData:false,
          visibleWhen:{source:'metrics',field:'relatedId',gt:0,
            ...(relationship.missingConditionSource && {dataSourceRef:'unavailable'})},
          ...(relationship.hidden && {hiddenWhen:{source:'metrics',field:'relatedId',gt:0}}),
          ...(relationship.gated && {hiddenWhen:{source:'windowForm',field:'EnableRelationship',notEquals:true}}),
          items:[{id:'relatedLink',type:'link',scope:'metrics',dataField:'relatedName',link:{
            kind:'window',windowKey:'related',windowTitle:'Related entry',identityParameters:['RelatedId'],
            ...(relationship.revision && {revision:relationship.revision}),
            parameters:{RelatedId:{source:'metrics',selector:'relatedId',wrap:'array'}},
          }}]},
        {id:'currentCrumb',role:'details-breadcrumb-current',
          items:[{id:'currentLabel',type:'label',value:'Current entry'}]},
      ]},
      ...(relationship.gated ? [] : [{id:'relationshipSource',dataSourceRef:'relationship',fetchData:true}]),
      {id:'detailFields',items:detailFields},
    ],
  } : {id:'detail',items:detailFields};
  const listRead = vi.fn(()=>denyRows ? new Response('Forbidden',{status:403}) : new Response(JSON.stringify({rows}),
    {headers:{'Content-Type':'application/json'}}));
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const path = decodeURIComponent(new URL(String(url),'http://localhost').pathname);
    if (path.endsWith('/items')) {
      const result = listRead();
      if (pendingList) await pendingList;
      return result;
    }
    if (relationship && path.endsWith('/relationship')) {
      reads.push('relationship');
      if (relationship.pending) await relationship.pending;
      return new Response(JSON.stringify({metrics:{relatedId:relationship.id, relatedName:'Related entry'}}),
        {headers:{'Content-Type':'application/json'}});
    }
    if (!path.includes('/forge/window/')) throw Error('Unexpected service request');
    if (relationship && path.endsWith('/related')) {
      reads.push('related');
      const data = {namespace:'Related',view:{content:{id:'related',
        items:[{id:'relatedName',type:'text',label:'Related data',scope:'windowForm',dataField:'value'}]}}};
      return new Response(JSON.stringify({data}),{headers:{'Content-Type':'application/json'}});
    }
    const isList=path.endsWith('/'+listKey.split('/').at(-1));
    reads.push(isList?'list':'detail');
    if (!isList && pendingChild) await pendingChild;
    if (isList ? denied : denyChild) return new Response('Forbidden',{status:403});
    const data=isList?{
      namespace:'Directory',
      dataSource:{
        ...(multipleSources && {draft:{autoFetch:false,service:{uri:'/draft',endpoint:'appAPI'}}}),
        items:{autoFetch:true,service:{uri:'/items',endpoint:'appAPI'},selectors:{data:'rows'}},
      },
      view:{content:{id:'root',containers:[
        {id:'search',items:[{id:'term',label:'Search directory',type:'text',scope:'windowForm',dataField:'term'}]},
        {id:containerId,...(dynamic ? {dataSourceRefs:{all:'items'},dataSourceRefSelector:'viewMode'} : {dataSourceRef:'items'}),
          fetchData:true,table:{columns:idLink ? [column,{id:'id',name:'ID',type:'link',link:idLink,...idColumn}] : [column]}},
      ]}},
    }:{namespace:'Detail',...(relationship && {dataSource:{relationship:{autoFetch:!relationship.gated,
      service:{uri:'/relationship',endpoint:'appAPI'},selectors:{metrics:'metrics'}}}}),
      view:{content:detailContent}};
    return new Response(JSON.stringify({data}),{headers:{'Content-Type':'application/json'}});
  }));
  const entry=addWindow('Directory',null,listKey,null,true,dynamic?{viewMode:'all'}:{},{region:'app.section'});
  const app=render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}}
    connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}}>
    <Directory entry={entry} destination={destination}/>
  </SettingProvider>);
  await waitFor(()=>expect(reads).toContain('list'));
  if (denyRows) await waitFor(()=>expect(getWindowContext(entry.windowId)?.Context('items').signals.control.peek().error).toBeTruthy());
  else if (pendingList) await waitFor(()=>expect(listRead).toHaveBeenCalledTimes(1));
  else if (!denied) await screen.findByText(rows[0].name);
  const open=async (id, overrides)=>act(async()=>{
    const context=getWindowContext(entry.windowId);
    const target=resolveTableLink({column,row:{id},value:'Private label',context});
    if (overrides) Object.assign(target.parameters,overrides);
    context.handlers.window.openTarget({context,target});
  });
  return {entry,open,reads,app,listRead};
}

const nestedDetail = id => JSON.stringify([JSON.parse(detailQuery(52)),['relatedCrumb','relatedLink','RelatedId',id]]);

it('restores native metric breadcrumb visits with Back, Forward and a copied URL', async()=>{
  const relationship = {id:73};
  const original = await mountDirectory({relationship});
  fireEvent.click(screen.getByRole('button',{name:'Second'}));
  await screen.findByLabelText('Detail data');
  const directURL = window.location.href;
  const directId = selectedWindowId.peek();
  expect(new URL(directURL).searchParams.get('detail')).toBe(detailQuery(52));
  fireEvent.click(await screen.findByText('Related entry'));
  await screen.findByLabelText('Related data');
  const nestedURL = window.location.href;
  const nestedId = selectedWindowId.peek();
  expect(new URL(nestedURL).searchParams.get('detail')).toBe(nestedDetail(73));
  expect(activeWindows.peek().find(tab=>tab.windowId === nestedId))
    .toMatchObject({parentKey:directId,parameters:{RelatedId:[73]}});
  act(()=>window.history.back());
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(directId));
  expect(window.location.href).toBe(directURL);
  act(()=>window.history.forward());
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(nestedId));
  expect(window.location.href).toBe(nestedURL);
  expect(original.reads).toEqual(['list','detail','relationship','related']);

  original.app.unmount();
  for (const tab of [...activeWindows.peek()]) removeWindow(tab.windowId);
  let finishRead;
  const pending = new Promise(resolve=>{finishRead = resolve;});
  const copied = await mountDirectory({relationship:{...relationship,pending},href:nestedURL});
  await waitFor(()=>expect(copied.reads).toEqual(['list','detail','relationship']));
  expect(screen.queryByLabelText('Related data')).toBeNull();
  await act(async()=>finishRead());
  await screen.findByLabelText('Related data');
  expect(copied.reads).toEqual(['list','detail','relationship','related']);
  expect(window.location.href).toBe(nestedURL);
  expect(window.history.state.agentlyShell.index).toBe(0);
});

it.each([
  {id:74}, {id:73,hidden:true}, {id:73,unrendered:true},
  {id:73,missingConditionSource:true}, {id:73,revision:'7'},
])('keeps an unavailable metric breadcrumb from opening on reload %#', async relationship=>{
  const {entry, reads} = await mountDirectory({relationship,detail:nestedDetail(73)});
  await screen.findByLabelText('Detail data');
  const parent = activeWindows.peek().find(tab=>tab.parentKey === entry.windowId);
  await waitFor(()=>expect(getWindowContext(parent.windowId)?.Context('relationship').signals.control.peek().loaded).toBe(true));
  expect(reads).toEqual(['list','detail','relationship']);
  expect(activeWindows.peek().some(tab=>tab.parentKey === parent.windowId)).toBe(false);
  expect(window.history.state.agentlyShell.index).toBe(0);
  expect(new URL(window.location.href).searchParams.get('detail')).toBe(nestedDetail(73));
});

it('lets a user leave a copied breadcrumb whose source is gated by visibility', async()=>{
  const {entry, reads} = await mountDirectory({relationship:{id:73,gated:true},detail:nestedDetail(73)});
  await screen.findByLabelText('Detail data');
  expect(reads).toEqual(['list','detail']);
  expect(new URL(window.location.href).searchParams.get('detail')).toBe(nestedDetail(73));
  act(()=>{
    selectedTabId.value = entry.windowId;
    selectedWindowId.value = entry.windowId;
  });
  await waitFor(()=>expect(new URL(window.location.href).searchParams.has('detail')).toBe(false));
});

it('leaves the selected list in place when a superseded breadcrumb read completes', async()=>{
  let finishRead;
  const pending = new Promise(resolve=>{finishRead = resolve;});
  const {entry, reads} = await mountDirectory({relationship:{id:73,pending},detail:nestedDetail(73)});
  await waitFor(()=>expect(reads).toEqual(['list','detail','relationship']));
  act(()=>{
    selectedTabId.value = entry.windowId;
    selectedWindowId.value = entry.windowId;
  });
  await waitFor(()=>expect(new URL(window.location.href).searchParams.has('detail')).toBe(false));
  await act(async()=>finishRead());
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(reads).toEqual(['list','detail','relationship']);
});

it.each([undefined,detailQuery(52)])('isolates a malformed sibling when indexing a list and restoring a valid link %#', async detail=>{
  const {entry,reads,listRead}=await mountDirectory({detail,idLink:{...recordLink,windowKey:'../detail'}});
  if (!detail) {
    expect(selectedWindowId.peek()).toBe(entry.windowId);
    expect(reads).toEqual(['list']);
    fireEvent.click(screen.getByText('Second'));
  }
  await screen.findByLabelText('Detail data');
  expect(new URL(window.location.href).searchParams.get('detail')).toBe(detailQuery(52));
  expect(reads).toEqual(['list','detail']);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it.each([
  {on:[{event:'onVisible',handler:'dataSource.isSelected'}]},
  {type:'editableText',cellProperties:{disabled:true,commitOnBlur:true}},
])('does not restore a link hidden or disabled by its native cell %#',async idColumn=>{
  const {entry,reads}=await mountDirectory({detail:JSON.stringify(['items','id','EntityId',52]),idLink:recordLink,idColumn});
  expect(reads).toEqual(['list']);
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(screen.getByRole('button',{name:'Second'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:'52'})).toBeNull();
});

it('restores the clicked archived Order from its URL alone and returns to the list on Back', async()=>{
  // Mirror the published row link. Only the admitted list supplies the target window.
  const roster={
    destination:JSON.stringify(['dspui','administration','archivedOrders']),
    listKey:'window://dspui/archivedOrders', containerId:'orderArchiveRoster', multipleSources:true,
    rows:[{id:1481836,name:'Other order'},{id:1481837,name:'Archived order'}],
    link:{kind:'window',windowKey:'order',identityParameters:['AdOrderId'],
      parameters:{AdOrderId:{source:'row',selector:'id',wrap:'array'}},windowTitle:'Order',windowTitleSource:'value'},
  };
  const clicked=roster.rows[1];
  const original=await mountDirectory(roster);
  const listURL=window.location.href;
  fireEvent.click(screen.getByRole('button',{name:clicked.name}));
  await screen.findByLabelText('Detail data');
  const selected=()=>activeWindows.peek().find(entry=>entry.windowId===selectedWindowId.peek());
  const order={windowKey:'window://dspui/order',parameters:{AdOrderId:[clicked.id]}};
  expect(selected()).toMatchObject({...order,parentKey:original.entry.windowId});
  const href=window.location.href;
  const address=new URL(href).searchParams;
  expect(address.get('destination')).toBe(roster.destination);
  expect(JSON.parse(address.get('detail'))).toEqual([roster.containerId,'name','AdOrderId',clicked.id]);
  expect(original.reads).toEqual(['list','detail']);
  expect(original.listRead).toHaveBeenCalledTimes(1);

  // A fresh mount keeps the URL but no previous window, form or history state.
  original.app.unmount();
  for (const entry of [...activeWindows.peek()]) removeWindow(entry.windowId);
  window.localStorage.clear();
  window.sessionStorage.clear();
  const reloaded=await mountDirectory({...roster,href,rows:[...roster.rows].reverse()});
  await screen.findByLabelText('Detail data');
  expect(selected()).toMatchObject({...order,parentKey:reloaded.entry.windowId});
  expect(window.history.state.agentlyShell.index).toBe(0);
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(reloaded.entry.windowId));
  expect(window.location.href).toBe(listURL);
  expect(screen.getByRole('button',{name:clicked.name})).toBeTruthy();
  expect(reloaded.reads).toEqual(['list','detail']);
  expect(reloaded.listRead).toHaveBeenCalledTimes(1);
});

it('restores a fresh scalar result from its address using only the current list constants',async()=>{
  const original=await mountDirectory({link:resultLink,idLink:resultLink});
  const listURL=window.location.href;
  const selected=()=>activeWindows.peek().find(w=>w.windowId===selectedWindowId.peek());
  const params={...resultLink.parameters,EntityId:52};
  fireEvent.click(screen.getByRole('button',{name:'Second'}));
  await screen.findByLabelText('Detail data');
  expect(selected()).toMatchObject({parentKey:original.entry.windowId,windowKey:'window://example/result',parameters:params});
  const href=window.location.href;
  const url=new URL(href);
  expect(url.searchParams.get('detail')).toBe(detailQuery(52));
  url.searchParams.delete('detail');
  expect(url.href).toBe(listURL);
  expect(original.reads).toEqual(['list','detail']);
  original.app.unmount();
  for(const child of [...activeWindows.peek()])removeWindow(child.windowId);
  window.localStorage.clear();
  window.sessionStorage.clear();
  const updated={...resultLink,parameters:{...resultLink.parameters,sourceId:'current'}};
  const cold=await mountDirectory({link:updated,idLink:updated,href});
  await screen.findByLabelText('Detail data');
  expect(selected()).toMatchObject({parentKey:cold.entry.windowId,windowKey:'window://example/result',
    parameters:{...params,sourceId:'current'}});
  expect(window.history.state.agentlyShell.index).toBe(0);
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(cold.entry.windowId));
  expect(window.location.href).toBe(listURL);
  expect(cold.reads).toEqual(['list','detail']);
  expect(cold.listRead).toHaveBeenCalledTimes(1);
});

it('opens a new scalar result on a repeated click or Forward, without rereading the parent',async()=>{
  const {entry,reads,listRead}=await mountDirectory({link:resultLink,idLink:resultLink});
  const children=()=>activeWindows.peek().filter(w=>w.parentKey===entry.windowId);
  const back=async()=>{
    fireEvent.click(screen.getByRole('button',{name:'Go back'}));
    await waitFor(()=>expect(selectedWindowId.peek()).toBe(entry.windowId));
  };
  fireEvent.click(screen.getByRole('button',{name:'52'}));
  await screen.findByLabelText('Detail data');
  const first=selectedWindowId.peek();
  await back();
  fireEvent.click(screen.getByRole('button',{name:'Second'}));
  await waitFor(()=>expect(reads).toEqual(['list','detail','detail']));
  const second=selectedWindowId.peek();
  expect(second).not.toBe(first);
  await back();
  fireEvent.click(screen.getByRole('button',{name:'Go forward'}));
  await waitFor(()=>expect(reads).toEqual(['list','detail','detail','detail']));
  expect([first,second]).not.toContain(selectedWindowId.peek());
  expect(children().map(w=>w.parameters.EntityId)).toEqual([52,52,52]);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it('keeps an admitted scalar result address when the same link is on two columns',async()=>{
  const address=JSON.stringify(['items','id','EntityId',52]);
  const {reads}=await mountDirectory({link:resultLink,idLink:resultLink,detail:address});
  await screen.findByLabelText('Detail data');
  expect(new URL(window.location.href).searchParams.get('detail')).toBe(address);
  expect(window.history.state.agentlyShell.index).toBe(0);
  expect(reads).toEqual(['list','detail']);
});

it('does not restore a scalar result against a different workspace destination',async()=>{
  const address=new URLSearchParams({section:'workspaces',destination:listRoute,detail:detailQuery(52)});
  const {entry,reads}=await mountDirectory({
    link:resultLink,destination:JSON.stringify(['example','other']),href:'/?'+address,
  });
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(reads).toEqual(['list']);
});

it.each([{sourceId:'other'}, {executeOnOpen:false}, {extra:'undeclared'}, {EntityId:[52]}])(
  'does not record a child with changed scalar result inputs %#',async override=>{
    const {open,reads}=await mountDirectory({link:resultLink});
    await open(52,override);
    await screen.findByLabelText('Detail data');
    expect(new URL(window.location.href).searchParams.has('detail')).toBe(false);
    expect(reads).toEqual(['list','detail']);
  });

it.each([
  {denyRows:true},
  {denied:true},
  {link:{...resultLink,disabled:true}},
  {link:{...resultLink,parameters:{...resultLink.parameters,mode:{source:'row',selector:'mode'}}}},
  {link:{...resultLink,parameters:{...resultLink.parameters,mode:{source:'windowForm',selector:'mode'}}}},
  {link:{...resultLink,parameters:{...resultLink.parameters,mode:['other']}}},
  {detail:'["items","name","EntityId",52,{"sourceId":"other"}]'},
  {detail:'["items","name","EntityId","52"]'},
  {detail:'["items","name","EntityId",9007199254740992]'},
])('rejects denied or nonliteral scalar result links %#',async input=>{
  const {entry,reads}=await mountDirectory({link:resultLink,detail:detailQuery(52),...input});
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(reads).toEqual(['list']);
});

it('does not replay an obsolete record after Back overtakes a pending list',async()=>{
  const gate=Promise.withResolvers();
  const {entry,reads,listRead}=await mountDirectory({detail:detailQuery(52),pendingList:gate.promise});
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(new URL(window.location.href).searchParams.has('detail')).toBe(false));
  await act(async()=>gate.resolve());
  await screen.findByText('First');
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(reads).toEqual(['list']);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it('returns from the first record to the same list on the first Back',async()=>{
  const {entry,reads,listRead}=await mountDirectory();
  fireEvent.click(screen.getByText('Second'));
  await screen.findByLabelText('Detail data');
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(entry.windowId));
  expect(new URL(window.location.href).searchParams.has('detail')).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Go forward'}));
  await waitFor(()=>expect(new URL(window.location.href).searchParams.get('detail')).toBe(detailQuery(52)));
  expect(reads).toEqual(['list','detail']);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it('keeps the list selected if stale child metadata arrives after Back',async()=>{
  const gate=Promise.withResolvers();
  const {entry,reads,listRead}=await mountDirectory({pendingChild:gate.promise});
  const search=screen.getByLabelText('Search directory');
  fireEvent.change(search,{target:{value:'local filter'}});
  fireEvent.click(screen.getByText('Second'));
  await waitFor(()=>expect(reads).toEqual(['list','detail']));
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  try {
    await waitFor(()=>expect(selectedWindowId.peek()).toBe(entry.windowId));
  } finally {
    await act(async()=>gate.resolve());
  }
  await waitFor(()=>expect(getWindowContext(activeWindows.peek().find(w=>w.parentKey===entry.windowId).windowId)).toBeTruthy());
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(new URL(window.location.href).searchParams.has('detail')).toBe(false);
  expect(screen.getByLabelText('Search directory')).toBe(search);
  expect(search.value).toBe('local filter');
  expect(listRead).toHaveBeenCalledTimes(1);
  expect(reads).toEqual(['list','detail']);
});

it('does not record links that lack an identity declaration',async()=>{
  const {identityParameters,...link}=recordLink;
  const {reads}=await mountDirectory({link});
  fireEvent.click(screen.getByText('First'));
  await screen.findByLabelText('Detail data');
  expect(reads).toEqual(['list','detail']);
  expect(new URL(window.location.href).searchParams.has('detail')).toBe(false);
});

it('records declared row identities and retains the parent form through Back and Forward', async()=>{
  const {entry,open,reads,listRead}=await mountDirectory();
  const field=screen.getByLabelText('Search directory');
  fireEvent.change(field,{target:{value:'private search'}});
  fireEvent.click(screen.getByText('First'));
  await screen.findByLabelText('Detail data');
  const firstWindow=selectedWindowId.peek();
  const address=()=>new URL(window.location.href).searchParams;
  expect(address().get('detail')).toBe(detailQuery(51));
  expect(address().get('retain')).toBe('yes');
  expect(window.location.href).not.toMatch(/private|window%3A/i);
  await open(52);
  await waitFor(()=>expect(address().get('detail')).toBe(detailQuery(52)));
  const secondWindow=selectedWindowId.peek();
  expect(secondWindow).not.toBe(firstWindow);
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(firstWindow));
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(entry.windowId));
  expect(address().has('detail')).toBe(false);
  expect(screen.getByLabelText('Search directory')).toBe(field);
  expect(field.value).toBe('private search');
  fireEvent.click(screen.getByRole('button',{name:'Go forward'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(firstWindow));
  expect(reads).toEqual(['list','detail','detail']);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it('uses the admitted table as caller when a list has multiple sources',async()=>{
  // A multi-source list has no implicit root datasource. Replay must use the
  // same active table context as a row click, without requesting the draft.
  const warning=vi.spyOn(console,'warn');
  const {reads,listRead}=await mountDirectory({detail:detailQuery(52),multipleSources:true});
  await screen.findByLabelText('Detail data');
  expect(activeWindows.peek().find(w=>w.windowId===selectedWindowId.peek()).parameters).toEqual({EntityId:[52]});
  expect(reads).toEqual(['list','detail']);
  expect(listRead).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls.some(([url])=>String(url).includes('/draft'))).toBe(false);
  expect(warning).not.toHaveBeenCalledWith('[openWindow] resolveParameters error',expect.anything());
});

it('looks up an off-page record only through the current dynamic list and target provider',async()=>{
  const {reads,listRead}=await mountDirectory({detail:detailQuery(807),dynamic:true});
  await screen.findByLabelText('Detail data');
  expect(activeWindows.peek().find(w=>w.windowId===selectedWindowId.peek()).parameters).toEqual({EntityId:[807]});
  expect(reads).toEqual(['list','detail']);
  expect(listRead).toHaveBeenCalledTimes(1);
});

it.each([recordLink,resultLink])('preserves a destination denial without exposing or retrying detail data %#',async link=>{
  const {reads}=await mountDirectory({detail:detailQuery(807),link,denyChild:true});
  await waitFor(()=>expect(reads).toEqual(['list','detail']));
  expect(screen.queryByLabelText('Detail data')).toBeNull();
  expect(getWindowContext(selectedWindowId.peek())).toBeFalsy();
});

it('restores a record from an admitted list link on a cold workspace visit',async()=>{
  const {entry,reads}=await mountDirectory({detail:detailQuery(52)});
  await screen.findByLabelText('Detail data');
  expect(activeWindows.peek().find(w=>w.windowId===selectedWindowId.peek())).toMatchObject({
    windowKey:'window://example/detail',parentKey:entry.windowId,parameters:{EntityId:[52]},
  });
  expect(reads).toEqual(['list','detail']);
  expect(window.history.state.agentlyShell.index).toBe(0);
  fireEvent.click(screen.getByRole('button',{name:'Go back'}));
  await waitFor(()=>expect(selectedWindowId.peek()).toBe(entry.windowId));
  expect(new URL(window.location.href).searchParams.has('detail')).toBe(false);
});

it.each([
  {detail:detailQuery(52),denied:true},
  {detail:detailQuery(52),denyRows:true},
  {detail:detailQuery(52),link:{...recordLink,identityParameters:[]}},
  {detail:detailQuery(52),link:{...recordLink,windowKey:'../detail'}},
  {detail:detailQuery(52),link:{...recordLink,modal:true}},
  {detail:detailQuery(52),link:{...recordLink,parameters:{...recordLink.parameters,extra:{source:'row',selector:'name'}}}},
  {detail:detailQuery(52),link:{...recordLink,disabledWhen:{source:'row',field:'disabled'}}},
  {detail:detailQuery(0)},
  {detail:'["items","name","OtherId",52]'},
  {detail:'["items","name","EntityId",52,"window://other/edit"]'},
  {detail:'broken'},
])('ignores unsupported, stale or denied record links %#',async input=>{
  const {entry,reads}=await mountDirectory(input);
  expect(reads).toEqual(['list']);
  expect(selectedWindowId.peek()).toBe(entry.windowId);
  expect(activeWindows.peek()).toHaveLength(1);
});
afterEach(()=>{
  cleanup();
  window.localStorage.clear();
  for(const window of [...activeWindows.peek()])removeWindow(window.windowId);
  applicationScope.clear();vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it.each(['admitted','disabled','wrong provider','stale link','denied read'])('restores Help and the admitted global search record: %s', async scenario=>{
  const help = JSON.stringify(['example','help']);
  const uri = 'window://example/list';
  const app = {id:'example', providerIdentity:'source', title:'Library', menus:[
    {id:'help', title:'Help', action:{type:'window',resourceUri:'window://example/help'}},
    {id:'directory', title:'Directory', disabled:scenario==='disabled', action:{type:'window',resourceUri:uri}},
  ]};
  window.history.replaceState(null,'','/?'+new URLSearchParams({section:'workspaces',destination:help,retain:'yes'}));
  getAuthMeSilently.mockResolvedValue({subject:'reader'});
  vi.stubGlobal('ResizeObserver',class {observe(){} unobserve(){} disconnect(){}});
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const reads = [];
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const path=decodeURIComponent(new URL(String(url),'http://localhost').pathname);
    if (path.endsWith('/workspace/layout')) return Response.json({workspaceId:'records',layout:{
      left:{navigation:{presentation:'sections'}},applications:[app],
    }});
    if (path.endsWith('/items')) return scenario==='denied read'
      ? Response.json({error:'Read denied'},{status:403})
      : Response.json({rows:[{id:7,name:'Field notes'}]});
    if (!path.includes('/forge/window/')) throw new Error('Unexpected service request');
    const key=path.split('/').at(-1);
    reads.push(key);
    return Response.json({data:key==='list'?{
      namespace:'Directory',
      dataSource:{items:{autoFetch:true,service:{uri:'/items',endpoint:'appAPI'},selectors:{data:'rows'}}},
      view:{content:{id:'root',containers:[{id:'items',dataSourceRef:'items',fetchData:true,
        table:{columns:[{id:'name',type:'link',name:'Item',link:scenario==='stale link'?undefined:recordLink}]}}]}},
    }:{namespace:key,view:{content:{id:key,items:[{id:'value',type:'text',label:key+' content',scope:'windowForm',dataField:'value'}]}}}});
  }));
  function Shell(){
    const [route, setRoute] = React.useState({section:'workspaces',destination:help});
    const [view,setView] = React.useState(null);
    const navigation = useShellNavigation({...route, enabled:true, onRestore:setRoute});
    const entry = view?.destination===route.destination && view?.section===route.section ? view.entry : null;
    return <>
      <WorkspaceSidebar section={route.section} destination={route.destination} onSectionChange={navigation.selectSection}
        onSectionWindow={(entry,_title,section,destination)=>setView({entry,section,destination})} renderHeaderSearch={onRecord=>
          <button onClick={()=>onRecord(uri,scenario==='wrong provider'?'other':'source',listRoute,detailQuery(7))}>Search result</button>}/>
      {entry && <AppSectionContent window={entry} navigation={navigation}/>}
    </>;
  }
  render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}} connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}}>
    <Shell/>
  </SettingProvider>);
  await screen.findByLabelText('help content');
  const active = name => screen.getByRole('button',{name,exact:true}).getAttribute('aria-current');
  expect(active('Help')).toBe('page');
  fireEvent.click(screen.getByRole('button',{name:'Search result'}));
  const params=()=>new URL(window.location.href).searchParams;
  if(scenario==='disabled'||scenario==='wrong provider'){
    expect(params().get('destination')).toBe(help);
    expect(reads).toEqual(['help']);
    return;
  }
  if(scenario==='stale link'||scenario==='denied read'){
    await waitFor(()=>expect(reads).toContain('list'));
    expect(reads).not.toContain('detail');
    return;
  }
  await screen.findByLabelText('detail content');
  expect(active('Help')).toBeNull();
  expect(active('Directory')).toBe('page');
  expect(params().get('destination')).toBe(listRoute);
  expect(params().get('detail')).toBe(detailQuery(7));
  expect(params().get('retain')).toBe('yes');
  expect(reads.filter(key=>key==='detail')).toHaveLength(1);
  expect(activeWindows.peek().find(entry=>entry.windowId===selectedWindowId.peek())?.parameters).toEqual({EntityId:[7]});
  act(()=>window.history.back());
  await waitFor(()=>expect(params().get('destination')).toBe(help));
  expect(params().has('detail')).toBe(false);
  await screen.findByLabelText('help content');
  expect(active('Help')).toBe('page');
  expect(active('Directory')).toBeNull();
  act(()=>window.history.forward());
  await screen.findByLabelText('detail content');
  expect(active('Directory')).toBe('page');
  expect(params().get('detail')).toBe(detailQuery(7));
  expect(window.history.state.agentlyShell.index).toBe(1);
  expect(activeWindows.peek().filter(entry=>entry.windowKey==='window://example/detail')).toHaveLength(1);
});

it('keeps a bound section selector and its late-opened child when its own application scope changes',async()=>{
  getAuthMeSilently.mockResolvedValue({subject:'bound-selector-actor'});
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const app={id:'example',providerIdentity:'source',title:'Example',scope:{keys:['entityId']},menus:[{
    id:'select',title:'Choose entity',action:{type:'window',resourceUri:'window://example/selector',
      parameterBindings:{EntityId:{array:true,from:['entityId'],optional:true},filterValue:{from:['filterValue'],optional:true}}},
  }]};
  const queries=[];
  let releaseFirstChoice,choiceCount=0,publicationRevision=1;
  const choiceResponse=()=>new Response(JSON.stringify({ready:true}),{headers:{'Content-Type':'application/json'}});
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const request=new URL(String(url),'http://localhost');
    if(request.pathname.endsWith('/workspace/layout')){
      queries.push(JSON.parse(request.searchParams.get('parameters')||'{}'));
      return new Response(JSON.stringify({workspaceId:'bound-selector-workspace',layoutRevision:publicationRevision,layout:{left:{navigation:{presentation:'sections'}},applications:[app]}}),{headers:{'Content-Type':'application/json'}});
    }
    if(request.pathname==='/fixture/choices'){
      choiceCount++;
      if(choiceCount===1)return new Promise(resolve=>{releaseFirstChoice=()=>resolve(choiceResponse());});
      return choiceResponse();
    }
    if(request.pathname.includes('/forge/window/')){
      const detail=decodeURIComponent(request.pathname).endsWith('/detail');
      const data=detail?{namespace:'detail',view:{content:{id:'detail-content',items:[{id:'value',type:'text',label:'Selected detail value',scope:'windowForm',dataField:'value'}]}}}:{
        namespace:'fixture',parameters:[{name:'EntityId',type:'int[]',bindTo:'EntityId'}],dataSource:{first:{autoFetch:false},second:{autoFetch:false}},actionAliases:['actions'],
        actions:{code:`(()=>{const discover=async context=>{if(!context.signals.windowForm.peek().EntityId?.[0])return;await fetch('/fixture/choices');context.handlers.window.openWindow({context,execution:{args:['window://example/detail','Selected detail']},parameters:{EntityId:[1]}});};return {initialize:({context})=>discover(context),select:async({context,value})=>{await context.handlers.applicationScope.set(context,{entityId:Number(value)});context.signals.windowForm.value={...context.signals.windowForm.peek(),EntityId:[Number(value)]};return discover(context);}};})()`},
        window:{on:[{event:'onInit',handler:'actions.initialize'}]},
        view:{content:{id:'selector-content',items:[{id:'entity',type:'select',label:'Scope entity',scope:'windowForm',dataField:'entityId',options:[{value:1,label:'First entity'}],on:[{event:'onChange',handler:'actions.select'}]},{id:'draft',type:'text',label:'Local draft',scope:'windowForm',dataField:'draft'}]}},
      };
      return new Response(JSON.stringify({data}),{headers:{'Content-Type':'application/json'}});
    }
    throw new Error(`Unexpected request ${request.pathname}`);
  }));
  render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}} connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}} services={{applicationScope}}><Workspace sections/></SettingProvider>);
  fireEvent.click(await screen.findByRole('button',{name:'Choose entity'}));
  const draft=await screen.findByLabelText('Local draft');
  fireEvent.change(draft,{target:{value:'Retain selected draft'}});
  const selectorId=selectedWindowId.peek();
  fireEvent.click(screen.getByLabelText('Scope entity'));
  fireEvent.click(await screen.findByRole('menuitem',{name:'First entity'}));
  await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:1}));
  await waitFor(()=>expect(releaseFirstChoice).toBeTypeOf('function'));
  // A duplicate scoped selector can finish its lookup before the original
  // selector. Finish every callback before checking the visible ownership tree.
  if(choiceCount>1)await screen.findByLabelText('Selected detail value');
  const currentChild=activeWindows.peek().find(window=>window.windowKey==='window://example/detail');
  const visibleOwner=currentChild?.parentKey || selectorId;
  await act(async()=>releaseFirstChoice());
  expect(activeWindows.peek().find(window=>window.windowKey==='window://example/detail')?.parentKey).toBe(visibleOwner);
  await screen.findByLabelText('Selected detail value');
  expect(screen.getByLabelText('Local draft')).toBe(draft);
  expect(draft.value).toBe('Retain selected draft');
  const child=activeWindows.peek().find(window=>window.windowKey==='window://example/detail');
  expect(child?.parentKey).toBe(selectorId);
  // Non-scope bindings still reopen even on an otherwise unchanged scoped app.
  await act(async()=>{
    selectedWindowId.value=selectorId;
    const context=getWindowContext(selectorId);
    context.signals.windowForm.value={...context.signals.windowForm.peek(),filterValue:'changed'};
  });
  publicationRevision++;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.getByLabelText('Local draft')).not.toBe(draft));
  const changedDraft=screen.getByLabelText('Local draft');
  const changedId=changedDraft.closest('[data-window-id]').getAttribute('data-window-id');
  expect(activeWindows.peek().find(window=>window.windowId===changedId)?.parameters).toEqual({EntityId:[1],filterValue:'changed'});
  // An explicit revisit still resolves the current scoped parameters.
  fireEvent.click(screen.getByRole('button',{name:'Choose entity'}));
  await waitFor(()=>expect(screen.getByLabelText('Local draft')).not.toBe(changedDraft));
  const revisitedDraft=screen.getByLabelText('Local draft');
  const revisitedId=revisitedDraft.closest('[data-window-id]').getAttribute('data-window-id');
  expect(activeWindows.peek().find(window=>window.windowId===revisitedId)?.parameters).toEqual({EntityId:[1]});
  // A changed published action must not reuse the retained selector either.
  app.menus[0].action.parameters={mode:'updated'};
  publicationRevision++;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.getByLabelText('Local draft')).not.toBe(revisitedDraft));
  const updatedId=screen.getByLabelText('Local draft').closest('[data-window-id]').getAttribute('data-window-id');
  expect(activeWindows.peek().find(window=>window.windowId===updatedId)?.parameters).toEqual({mode:'updated',EntityId:[1]});
  // A disposed section root is reopened on the next current catalog refresh.
  await act(async()=>removeWindow(updatedId));
  publicationRevision++;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.getByLabelText('Local draft').closest('[data-window-id]').getAttribute('data-window-id')).not.toBe(updatedId));
});
it.each(['provider','workspace','principal','scope declaration'])('does not retain a scoped section across a changed %s',async change=>{
  getAuthMeSilently.mockResolvedValue({subject:'first-owner'});
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const app={id:'example',providerIdentity:'first-provider',title:'Example',scope:{keys:['entityId']},menus:[{
    id:'select',title:'Choose entity',action:{type:'window',resourceUri:'window://foreign/selector',
      parameterBindings:{EntityId:{array:true,from:['entityId'],optional:true}}},
  }]};
  let workspaceId='first-workspace',layoutRevision=1;
  const queries=[];
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const request=new URL(String(url),'http://localhost');
    const json=data=>new Response(JSON.stringify(data),{headers:{'Content-Type':'application/json'}});
    if(request.pathname.endsWith('/workspace/layout')){
      queries.push(JSON.parse(request.searchParams.get('parameters')||'{}'));
      return json({workspaceId,layoutRevision,layout:{left:{navigation:{presentation:'sections'}},applications:[app]}});
    }
    if(request.pathname.includes('/forge/window/'))return json({data:{namespace:'fixture',view:{content:{id:'selector-content',items:[{id:'draft',type:'text',label:'Local draft',scope:'windowForm',dataField:'draft'}]}}}});
    throw new Error(`Unexpected request ${request.pathname}`);
  }));
  render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}} connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}} services={{applicationScope}}><Workspace sections/></SettingProvider>);
  const choose=await screen.findByRole('button',{name:'Choose entity'});
  fireEvent.click(choose);
  const firstDraft=await screen.findByLabelText('Local draft');
  const initialContext=getWindowContext(selectedWindowId.peek());
  await act(async()=>initialContext.handlers.applicationScope.set(initialContext,{entityId:1}));
  await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:1}));
  fireEvent.click(choose);
  await waitFor(()=>expect(screen.getByLabelText('Local draft')).not.toBe(firstDraft));
  const scopedDraft=screen.getByLabelText('Local draft');
  const scopedId=scopedDraft.closest('[data-window-id]').getAttribute('data-window-id');
  expect(activeWindows.peek().find(entry=>entry.windowId===scopedId)?.parameters).toEqual({EntityId:[1]});
  if(change==='provider')app.providerIdentity='next-provider';
  if(change==='workspace')workspaceId='next-workspace';
  if(change==='principal')getAuthMeSilently.mockResolvedValue({subject:'next-owner'});
  if(change==='scope declaration')app.scope={keys:['alternateId']};
  if(change!=='principal')layoutRevision++;
  fireEvent.focus(window);
  await waitFor(()=>expect(screen.getByLabelText('Local draft')).not.toBe(scopedDraft));
  const nextId=screen.getByLabelText('Local draft').closest('[data-window-id]').getAttribute('data-window-id');
  expect(activeWindows.peek().find(entry=>entry.windowId===nextId)?.parameters).toEqual({});
  const nextContext=getWindowContext(nextId);
  const key=change==='scope declaration'?'alternateId':'entityId';
  await act(async()=>expect(nextContext.handlers.applicationScope.set(nextContext,{[key]:2})).toBe(true));
});
it.each([
  'none','same actor','new actor','verified owner change','sidebar remount','pending unscoped response',
  'denied scope','denied scope 403','denied scope in sections','denied scope in sections 403',
  'denied scope in sections with identity reset','unauthorized scope 401',
  'omitted scoped application','omitted scoped application in sections',
  'omitted scoped application zero','omitted scoped application false',
  'omitted scoped application with peer','omitted scoped application in sections with peer',
  'omitted scoped application catalog removal','omitted scoped application in sections catalog removal',
  'omitted scoped application new actor','omitted scoped application in sections new actor',
])('applies scope from a menu-opened native window with %s recovery',async recovery=>{
  const sections=recovery.includes('sections');
  const omitted=recovery.startsWith('omitted scoped application');
  getAuthMeSilently.mockResolvedValue({subject:'scope-actor'});
  if(omitted)vi.spyOn(window,'setInterval').mockReturnValue(12345);
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener(){},removeEventListener(){}}));
  const app={id:'example',providerIdentity:'source',title:'Example',scope:{keys:['entityId']},menus:[{id:'select',title:'Choose entity',action:{type:'window',resourceUri:'window://example/selector'}}]};
  const peer={id:'peer',providerIdentity:'source',title:'Peer',menus:[{id:'peer-rows',title:'Peer rows',action:{type:'window',windowKey:'peer'}}]};
  const queries=[];
  let holdNextLayout=false,releaseLayout,omissionReturned=false,newActorNoApps=false;
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const request=new URL(String(url),'http://localhost');
    if(request.pathname.endsWith('/workspace/layout')){
      const parameters=JSON.parse(request.searchParams.get('parameters')||'{}');queries.push(parameters);
      if(parameters.entityId===3 || (omitted && (parameters.entityId===0 || parameters.entityId===false)) || newActorNoApps || (omissionReturned && recovery.includes('catalog removal') && !Object.hasOwn(parameters,'entityId'))){
        if(!omitted)return new Response('Projection unavailable',{status:recovery.includes('403')?403:recovery.includes('401')?401:503});
        omissionReturned=true;
        return new Response(JSON.stringify({workspaceId:'scope-workspace',layout:{...(sections?{left:{navigation:{presentation:'sections'}}}:{}),applications:recovery.includes('with peer')?[peer]:[]}}),{headers:{'Content-Type':'application/json'}});
      }
      if(parameters.entityId){expect(request.searchParams.get('applicationId')).toBe('example');expect(request.searchParams.get('providerIdentity')).toBe('source');}
      const response=new Response(JSON.stringify({workspaceId:'scope-workspace',layout:{...(sections?{left:{navigation:{presentation:'sections'}}}:{}),applications:[{...app,menus:[...app.menus,...(parameters.entityId?[{id:'rows',title:'Selected rows',action:{type:'window',windowKey:'rows'}}]:[])]},peer]}}),{headers:{'Content-Type':'application/json'}});
      if(holdNextLayout){holdNextLayout=false;return new Promise(resolve=>{releaseLayout=()=>resolve(response);});}
      return response;
    }
    if(request.pathname.includes('/forge/window/'))return new Response(JSON.stringify({data:{namespace:'fixture',dataSource:{},actionAliases:['actions'],actions:{code:'({select:({context,value})=>context.handlers.applicationScope.set(context,{entityId:value===false?false:Number(value)})})'},view:{content:{id:'selector-content',items:[{id:'entity',type:'select',label:'Scope entity',scope:'windowForm',dataField:'entityId',options:[{value:1,label:'First entity'},{value:2,label:'Second entity'},{value:3,label:'Unavailable entity'},{value:0,label:'Zero entity'},{value:false,label:'False entity'}],on:[{event:'onChange',handler:'actions.select'}]},{id:'draft',type:'text',label:'Local draft',scope:'windowForm',dataField:'draft'}]}}}}),{headers:{'Content-Type':'application/json'}});
    throw new Error(`Unexpected request ${request.pathname}`);
  }));
  const services={applicationScope};
  const tree=version=><SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}} connectorConfig={{window:{service:{uri:'agently/forge/window',endpoint:'appAPI'}}}} services={services}><Workspace sidebarVersion={version} sections={sections}/></SettingProvider>;
  const mounted=render(tree(0));
  fireEvent.click(await screen.findByRole('button',{name:'Choose entity'}));
  const apply=await screen.findByLabelText('Scope entity');
  const draft=screen.getByLabelText('Local draft');fireEvent.change(draft,{target:{value:'Retain draft'}});
  const windowId=selectedWindowId.peek();
  fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'First entity'}));
  await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:1}));
  const context=getWindowContext(windowId);
  if(omitted){
    await screen.findByRole('button',{name:'Selected rows'});
    const omittedValue=recovery.includes('zero')?0:recovery.includes('false')?false:3;
    const omittedLabel=omittedValue===0?'Zero entity':omittedValue===false?'False entity':'Unavailable entity';
    const windowsBefore=activeWindows.peek().map(entry=>entry.windowId);
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:omittedLabel}));
    await waitFor(()=>expect(screen.queryByRole('button',{name:'Selected rows'})).toBeNull());
    expect(screen.queryByRole('button',{name:'Choose entity'})).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(applicationScope.inputs(app)).toEqual({entityId:omittedValue});
    expect(context.handlers.applicationScope.get(context)).toEqual({entityId:omittedValue});
    expect(activeWindows.peek().map(entry=>entry.windowId)).toEqual(windowsBefore);
    expect(screen.getByLabelText('Local draft')).toBe(draft);expect(draft.value).toBe('Retain draft');
    if(recovery.includes('with peer'))expect(screen.getByRole('tab',{name:'Peer'})).toBeTruthy();
    if(recovery.includes('catalog removal')){
      await act(async()=>context.handlers.applicationScope.set(context,{entityId:null}));
      await waitFor(()=>expect(screen.queryByRole('tab',{name:'Example'})).toBeNull());
      expect(applicationScope.inputs(app)).toEqual({});
      expect(()=>context.handlers.applicationScope.set(context,{entityId:1})).toThrow('Application scope is unavailable');
      return;
    }
    if(recovery.includes('new actor')){
      newActorNoApps=true;getAuthMeSilently.mockResolvedValue({subject:'another-actor'});
      await act(async()=>{window.dispatchEvent(new Event('agently:session-reset'));window.dispatchEvent(new Event('agently:authorized'));});
      await waitFor(()=>expect(screen.queryByRole('tab',{name:'Example'})).toBeNull());
      expect(applicationScope.inputs(app)).toEqual({});
      expect(()=>context.handlers.applicationScope.set(context,{entityId:1})).toThrow('Application scope is unavailable');
      return;
    }
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'First entity'}));
    await screen.findByRole('button',{name:'Selected rows'});
    expect(context.handlers.applicationScope.get(context)).toEqual({entityId:1});
    expect(screen.getByLabelText('Local draft')).toBe(draft);
    expect(selectedWindowId.peek()).toBe(windowId);
    expect(screen.getAllByLabelText('Scope entity')).toHaveLength(1);
    return;
  }
  if(recovery==='unauthorized scope 401'){
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'Unavailable entity'}));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button',{name:'Selected rows'})).toBeNull();
    expect(screen.queryByRole('tab',{name:'Example'})).toBeNull();
    expect(screen.queryByRole('tab',{name:'Peer'})).toBeNull();
    return;
  }
  if(recovery.startsWith('denied scope')){
    await screen.findByRole('button',{name:'Selected rows'});
    let child;
    await act(async()=>{child=addWindow('Dependent view',windowId,'dependent',null,true,{entityId:1},{inlineMetadata:{dataSource:{},view:{content:{id:'dependent-content',items:[{id:'notice',type:'label',value:'Dependent content'}]}}}});});
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'Unavailable entity'}));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button',{name:'Selected rows'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Choose entity'})).toBeNull();
    expect(context.handlers.applicationScope.get(context)).toEqual({entityId:3});
    expect(activeWindows.peek().some(entry=>entry.windowId===child.windowId)).toBe(false);
    expect(screen.getByLabelText('Local draft')).toBe(draft);expect(draft.value).toBe('Retain draft');
    if(recovery.includes('identity reset')){
      await act(async()=>window.dispatchEvent(new Event('agently:session-reset')));
      expect(screen.queryByLabelText('Local draft')).toBeNull();
      expect(applicationScope.inputs(app)).toEqual({});
      expect(()=>context.handlers.applicationScope.set(context,{entityId:1})).toThrow('Application scope is unavailable');
      return;
    }
    fireEvent.click(screen.getByRole('tab',{name:'Peer'}));
    expect(screen.getByRole('button',{name:'Peer rows'})).toBeTruthy();
    fireEvent.click(screen.getByRole('tab',{name:'Example'}));
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'First entity'}));
    await screen.findByRole('button',{name:'Selected rows'});
    expect(screen.queryByRole('alert')).toBeNull();
    expect(context.handlers.applicationScope.get(context)).toEqual({entityId:1});
    expect(selectedWindowId.peek()).toBe(windowId);
    if(sections){
      fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'Unavailable entity'}));
      await screen.findByRole('alert');
      const count=activeWindows.peek().length;
      fireEvent.click(screen.getByRole('button',{name:'Navigate unavailable destination'}));
      expect(screen.queryByLabelText('Local draft')).toBeNull();
      expect(activeWindows.peek()).toHaveLength(count);
      return;
    }
    fireEvent.click(screen.getByRole('tab',{name:'Peer'}));
    expect(screen.getByRole('button',{name:'Peer rows'})).toBeTruthy();
    return;
  }
  if(recovery==='pending unscoped response'){
    holdNextLayout=true;
    mounted.rerender(tree(1));
    await waitFor(()=>expect(releaseLayout).toBeTypeOf('function'));
    fireEvent.click(apply);fireEvent.click(await screen.findByRole('menuitem',{name:'Second entity'}));
    expect(applicationScope.inputs(app)).toEqual({entityId:2});
    await act(async()=>releaseLayout());
    await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:2}));
    expect(selectedWindowId.peek()).toBe(windowId);
    expect(screen.getByLabelText('Local draft')).toBe(draft);expect(draft.value).toBe('Retain draft');
    expect(screen.getAllByLabelText('Scope entity')).toHaveLength(1);
    return;
  }
  if(recovery==='sidebar remount'){
    mounted.rerender(tree(1));
    await screen.findByRole('button',{name:'Choose entity'});
    await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:1}));
  }
  if(recovery==='verified owner change'){
    const reads=queries.length;
    getAuthMeSilently.mockImplementationOnce(async()=>{
      window.dispatchEvent(new Event('agently:session-reset'));
      return {subject:'another-actor'};
    });
    await act(async()=>window.dispatchEvent(new Event('agently:authorized')));
    expect(queries).toHaveLength(reads);
    expect(applicationScope.inputs(app)).toEqual({});
    expect(()=>context.handlers.applicationScope.set(context,{entityId:2})).toThrow('Application scope is unavailable');
    return;
  }
  if(recovery==='new actor'){
    getAuthMeSilently.mockResolvedValue({subject:'another-actor'});
    await act(async()=>window.dispatchEvent(new Event('agently:session-reset')));
  }
  if(['same actor','new actor'].includes(recovery)){
    await act(async()=>window.dispatchEvent(new Event('agently:authorized')));
    await screen.findByRole('button',{name:'Choose entity'});
  }
  if(recovery==='new actor'){
    expect(queries.at(-1)).toEqual({});
    expect(applicationScope.inputs(app)).toEqual({});
    expect(()=>context.handlers.applicationScope.set(context,{entityId:2})).toThrow('Application scope is unavailable');
    return;
  }
  expect(applicationScope.inputs(app)).toEqual({entityId:1});
  fireEvent.click(apply);
  fireEvent.click(await screen.findByRole('menuitem',{name:'Second entity'}));
  await screen.findByRole('button',{name:'Selected rows'});
  await waitFor(()=>expect(queries.at(-1)).toEqual({entityId:2}));
  expect(selectedWindowId.peek()).toBe(windowId);
  expect(screen.getByLabelText('Local draft')).toBe(draft);expect(draft.value).toBe('Retain draft');
  expect(screen.getAllByLabelText('Scope entity')).toHaveLength(1);
});
