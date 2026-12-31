import { describe, it, expect, vi } from 'vitest';
import { resolveLayoutURL, openLayoutURL, resolveLayoutLabels, workspaceMenuKey, layoutNavigationGroups, layoutNavigationPlacements, layoutWindowDestinations } from './layoutNavigation';
import {visibleWorkspaceApplications, visibleWorkspaceMenus, workspaceApplicationKey} from '../services/personalWorkspace';

describe('workspace header references', () => {
 const providerIdentity = 'publisher';
 const ref = {providerIdentity,applicationId:'catalog',menuPath:['tools','*']};
 const local = {id:'host',title:'Local',action:{type:'window',windowKey:'system'}};
 const first = {id:'lookup',title:'Find',icon:'search',action:{type:'window',resourceUri:'window://example/lookup',providerIdentity}};
 const other = {id:'other',title:'Browse',action:{type:'window',resourceUri:'window://example/browse'}};
 const layout={topbar:{items:[ref],actions:[local]},left:{navigation:{groups:[{id:'more',items:[{...ref,menuPath:['*']}]}]}}};
 const app={id:'catalog',providerIdentity,menus:[{id:'tools',children:[first]},other]};
 it('keeps producer action identity, removes duplicate catch-all placement and tracks new releases',()=>{
   const render=applications=>layoutNavigationPlacements(layout,applications);
   const {actions,groups}=render([app]);
   expect(actions.map(item=>item.id)).toEqual(['lookup','host']);
   expect(actions[0].action).toBe(first.action);
   expect(actions[0].title).toBe('Find');
   expect(groups[0].entries.map(item=>item.menu.id)).toEqual(['other']);
   const updated={...app,menus:[{id:'tools',children:[{...first,title:'Lookup'},other,{...first,id:'host'}]}]};
   expect(render([updated]).actions.map(item=>item.title)).toEqual(['Lookup','Browse','Local']);
   expect(render([]).actions).toEqual([local]);
   expect(render([{...app,providerIdentity:'unrelated'}]).actions).toEqual([local]);
   expect(render([{...app,menus:[other]}]).actions).toEqual([local]);
 });
 it('preserves disabled ancestors, existing actions, and header-only layouts',()=>{
   const disabled={...app,menus:[{...app.menus[0],disabled:true}]};
   const result=layoutNavigationPlacements({topbar:layout.topbar},[disabled]);
   expect(result.actions[0].disabled).toBe(true);
   expect(result.groups).toBeNull();
   expect(layoutNavigationPlacements({topbar:{actions:[local]}},[app]).actions).toEqual([local]);
 });
});

describe('workspace-owned navigation groups', () => {
 const first={id:'library',providerIdentity:'publisher-a',title:'Library',scope:{keys:['recordId']},menus:[{id:'records',title:'Records',children:[{id:'list',title:'Original list',action:{type:'window',resourceUri:'window://example/list',parameterBindings:{RecordId:{from:'recordId',optional:true}}}}]}]};
 const second={id:'reports',providerIdentity:'publisher-b',title:'Reports',menus:[{id:'overview',title:'Overview',action:{type:'report',resourceUri:'report://example/overview'}}]};
 const reference=(app,menuPath,title)=>({providerIdentity:app.providerIdentity,applicationId:app.id,menuPath,...(title?{title}:{})});
 const source={left:{navigation:{groups:[
  {id:'review',title:'Review',items:[reference(second,['overview']),reference(first,['records','list'],'All records')]},
  {id:'unavailable',title:'Unavailable',items:[reference(first,['not-admitted'])]},
 ]}},applications:[first,second]};

 it('keeps explicit order, original owners, action identity, scope and route paths',()=>{
  const original=JSON.stringify(source),routes=layoutWindowDestinations(source);
  const [group]=layoutNavigationGroups(source,source.applications);
  expect(group.entries.map(entry=>entry.application.id)).toEqual(['reports','library']);
  expect(group.entries[1].parentPath).toEqual(['records']);
  expect(group.entries[1].menu.action).toBe(first.menus[0].children[0].action);
  expect(group.entries[1].application.scope).toBe(first.scope);
  expect(group.entries[1].title).toBe('All records');
  expect(layoutWindowDestinations(source)).toEqual(routes);
  expect(JSON.stringify(source)).toBe(original);
 });
 it('uses only the visible admitted tree, omits empty groups and keeps surviving order',()=>{
  const prefs={hiddenMenus:[workspaceMenuKey(second,['overview'])]};
  const visible=visibleWorkspaceApplications(source,prefs).map(app=>({...app,menus:visibleWorkspaceMenus(app,prefs)}));
  const groups=layoutNavigationGroups(source,visible,prefs);
  expect(groups.map(group=>group.id)).toEqual(['review']);
  expect(groups[0].entries.map(entry=>entry.application.id)).toEqual(['library']);
  expect(layoutNavigationGroups(source,[])).toEqual([]);
  const hidden={hiddenApplications:[workspaceApplicationKey(first),workspaceApplicationKey(second)]};
  expect(layoutNavigationGroups(source,visibleWorkspaceApplications(source,hidden),hidden)).toEqual([]);
 });
 it('requires the exact provider and complete original menu path',()=>{
  const layout={left:{navigation:{groups:[{id:'review',title:'Review',items:[
   {...reference(first,['records','list']),providerIdentity:'another-publisher'},
   reference(first,['list']),reference(first,['records','not-admitted']),reference(first,['records','list']),
  ]}]}},applications:source.applications};
  expect(layoutNavigationGroups(layout,layout.applications)[0].entries).toHaveLength(1);
  expect(layoutNavigationGroups(layout,layout.applications)[0].entries[0].menu).toBe(first.menus[0].children[0]);
 });
 it('keeps native disabled state and lets a personal label override only the display alias',()=>{
  const app={...first,disabled:true};
  const key=workspaceMenuKey(app,['records','list']);
  const prefs={menuLabels:{[key]:'My records'}};
  const entries=layoutNavigationGroups(source,[app,second],prefs)[0].entries;
  expect(entries[1].application.disabled).toBe(true);
  expect(entries[1].title).toBe('My records');
  expect(entries[0].application.disabled).toBeUndefined();
  expect(entries[1].menu.title).toBe('Original list');
 });
 it('keeps the old presentation when the optional configuration is omitted',()=>{
  expect(layoutNavigationGroups({applications:source.applications},source.applications)).toBeNull();
  expect(layoutNavigationGroups({left:{navigation:{groups:[]}}},source.applications)).toBeNull();
 });

 it('expands current visible children, preserving explicit placement and provider identity',()=>{
  const app=structuredClone(first);
  const report={id:'summary',title:'Summary',action:{type:'report',resourceUri:'report://example/summary'}};
  const archive={id:'archive',title:'Archived',disabled:true,action:{type:'window',windowKey:'archive'}};
  app.menus[0].children.push(report,archive);
  app.menus.push({id:'new',title:'New area',children:[{id:'nested',title:'Nested',action:{type:'window',windowKey:'nested'}}]});
  const other={...app,providerIdentity:'publisher-b'};
  const layout={left:{navigation:{groups:[
   {id:'other',title:'Other',items:[reference(app,['*'])]},
   {id:'library',title:'Library',items:[reference(app,['records','*']),reference(app,['records','*'])]},
   {id:'review',title:'Review',items:[reference(app,['records','list'],'Pinned list')]},
  ]}}};
  const before=JSON.stringify(app);
  const preferences={menuLabels:{[workspaceMenuKey(app,['records','summary'])]:'My summary'}};
  const groups=layoutNavigationGroups(layout,[other,app],preferences);
  expect(groups.map(g=>g.entries.map(e=>e.title))).toEqual([['New area'],['My summary','Archived'],['Pinned list']]);
  expect(groups[0].entries[0].menu).toBe(app.menus[1]);
  const [summary,disabled]=groups[1].entries;
  expect(summary.application).toBe(app);
  expect(summary.menu.action).toBe(report.action);
  expect(summary.parentPath).toEqual(['records']);
  expect(disabled.menu.disabled).toBe(true);
  expect(JSON.stringify(app)).toBe(before);
  expect(layoutNavigationGroups(layout,[other])).toEqual([]);
  const hidden={hiddenMenus:[workspaceMenuKey(app,['records','summary']),workspaceMenuKey(app,['new'])]};
  const visible={...app,menus:visibleWorkspaceMenus(app,hidden)};
  expect(layoutNavigationGroups(layout,[visible],hidden).map(g=>g.entries.map(e=>e.title))).toEqual([['Archived'],['Pinned list']]);
 });

 it('inherits a disabled ancestor and omits empty and missing paths',()=>{
  const app=structuredClone(first);
  app.menus[0].disabled=true;
  const layout={left:{navigation:{groups:[{id:'list',items:[
   reference(app,['unknown','*']),reference(app,['records','list','*']),reference(app,['records','*'])
  ]}]}}};
  const [entry]=layoutNavigationGroups(layout,[app])[0].entries;
  expect(entry.menu.disabled).toBe(true);
  expect(entry.menu.action).toBe(app.menus[0].children[0].action);
  expect(app.menus[0].children[0].disabled).toBeUndefined();
  expect(layoutNavigationGroups(layout,[])).toEqual([]);
 });
});

describe('workspace-owned theme navigation labels', () => {
 const first = {id:'example',providerIdentity:'first',title:'Example',menus:[{id:'group',title:'Original group',children:[{id:'records',title:'Original records',action:{type:'window',windowKey:'recordList'}}]}]};
 const second = {...first,providerIdentity:'second'};
 const groupKey = workspaceMenuKey(first,['group']);
 const recordKey = workspaceMenuKey(first,['group','records']);
 const layout = {left:{navigation:{labelsByTheme:{'design-system-2':{[groupKey]:'Records',[recordKey]:'All records'}}}},applications:[first,second]};

 it('applies exact theme, provider and full menu-path identities without changing source or actions', () => {
  const original=JSON.stringify(layout);
  const projected=resolveLayoutLabels(layout,'design-system-2');
  expect(projected.applications[0].menus[0].title).toBe('Records');
  expect(projected.applications[0].menus[0].children[0].title).toBe('All records');
  expect(projected.applications[0].menus[0].children[0].action).toBe(first.menus[0].children[0].action);
  expect(projected.applications[1]).toBe(second);
  expect(JSON.stringify(layout)).toBe(original);
 });
 it.each(['baseline','legacy','',undefined])('retains the original layout for %s', theme => {
  expect(resolveLayoutLabels(layout,theme)).toBe(layout);
 });
 it('retains explicit personal names and falls back to theme defaults after reset', () => {
  const preferences={menuLabels:{[groupKey]:'My records'}};
  expect(resolveLayoutLabels(layout,'design-system-2',preferences).applications[0].menus[0].title).toBe('My records');
  expect(resolveLayoutLabels(layout,'baseline',preferences).applications[0].menus[0].title).toBe('My records');
  expect(resolveLayoutLabels(layout,'design-system-2',{}).applications[0].menus[0].title).toBe('Records');
 });
});

describe('layout URL actions', () => {
 it.each(['https://studio.example/?section=models','http://localhost:8080/','http://127.0.0.1:8080/','http://[::1]:8080/'])('opens %s safely', (url) => {
  const open = vi.fn(); vi.stubGlobal('window', {open});
  expect(openLayoutURL({type:'url',url})).toBe(true);
  expect(open).toHaveBeenCalledWith(new URL(url).href,'_blank','noopener,noreferrer');
  vi.unstubAllGlobals();
 });
 it.each(['javascript:alert(1)','data:text/html,hello','http://studio.example/','https://user:pass@studio.example/','//studio.example/',' https://studio.example/','https://studio.example\\@evil.example/'])('rejects %s', (url) => {
  expect(resolveLayoutURL({type:'url',url})).toBe('');
 });
});
