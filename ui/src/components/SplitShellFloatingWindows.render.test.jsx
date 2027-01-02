// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
vi.mock('forge/components',async()=>({WindowManager:(await import('forge/components/WindowManager.jsx')).default}));
import {SettingProvider,activeWindows,addWindow,removeWindow} from 'forge/core';
import {useWindowHandlers} from 'forge/hooks/window.js';
import {registerContainerRenderer} from 'forge/runtime/containerRendererRegistry.js';
import SplitShellFloatingWindows from './SplitShellFloatingWindows.jsx';

let root,node;const contexts=new Map();
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
registerContainerRenderer('test.split-float',({context})=>{contexts.set(context.identity.windowId,context);return <button onClick={()=>context.handlers.window.commit({payload:context.signals.collection.peek()[0],context})}>Select original record</button>});
registerContainerRenderer('test.split-dialog',({context})=>{contexts.set(context.identity.windowId,context);return <button onClick={()=>context.handlers.dialog.commit({payload:context.signals.collection.peek()[0],context})}>Select dialog record</button>});
const flush=()=>act(async()=>{for(let i=0;i<35;i++)await Promise.resolve()});
afterEach(async()=>{if(root)await act(async()=>root.unmount());node?.remove();root=null;for(const entry of activeWindows.peek())removeWindow(entry.windowId);contexts.clear();vi.unstubAllGlobals()});
async function mount(){node=document.createElement('div');document.body.appendChild(node);root=createRoot(node);await act(async()=>root.render(<SettingProvider endpoints={{appAPI:{baseURL:'/v1/api'}}} connectorConfig={{window:{service:{uri:'/window',endpoint:'appAPI'}}}}><div data-chat-pane>Existing chat</div><SplitShellFloatingWindows/></SettingProvider>));await flush()}

const jsonResponse = data => new Response(JSON.stringify({data}), {headers:{'Content-Type':'application/json'}});
const rowsSource = uri => ({service:{uri,endpoint:'appAPI'},selectors:{data:'data'}});

it('renders ordinary openWindow modal children beside split chat without duplicate tabs or standalone scopes',async()=>{
 addWindow('Chat',null,'chat',null,true);
 addWindow('Standalone',null,'standalone',null,false,{}, {windowScopeId:'other-scope',inlineMetadata:{view:{content:{id:'other',text:'Standalone content'}},dataSource:{}}});
 const metadataRequests=[];
 const rowRequests=[];
 vi.stubGlobal('fetch',vi.fn(async url=>{
   const request = new URL(String(url),'http://fixture');
   if (request.pathname === '/v1/api/fixture/ordinary-rows') {
     rowRequests.push(request.pathname);
     return jsonResponse([{id:42}]);
   }
   metadataRequests.push(String(url));
   expect(request.pathname).toBe('/v1/api/window/ordinary');
   return jsonResponse({
     windowKey:'ordinary',
     view:{content:{id:'ordinary',kind:'test.split-float',dataSourceRef:'rows'}},
     dataSource:{rows:rowsSource('/fixture/ordinary-rows')},
   });
 }));
 await mount();const handlers=useWindowHandlers('chat');let selected;
 await act(async()=>{selected=handlers.openWindow({execution:{args:['ordinary','Ordinary','',false,{awaitResult:true,modal:true}]},context:{}})});await flush();
 expect(node.querySelector('[data-chat-pane]')?.textContent).toBe('Existing chat');
 expect(node.querySelectorAll('.floating-window')).toHaveLength(1);expect(metadataRequests).toHaveLength(1);
 expect(node.textContent).not.toContain('Standalone content');expect(node.querySelectorAll('.bp4-tab')).toHaveLength(0);
 await vi.waitFor(()=>expect(Array.from(contexts.values(),context=>context.signals.collection.peek()[0])).toEqual([{id:42}]));
 expect(rowRequests).toEqual(['/v1/api/fixture/ordinary-rows']);
 const button=Array.from(node.querySelectorAll('button')).find(button=>button.textContent==='Select original record');expect(button).toBeTruthy();await act(async()=>button.click());await flush();expect(await selected).toEqual({id:42});await flush();expect(node.querySelector('.floating-window')).toBeNull();
});

it('mounts the intact canonical picker Dialog and returns its selection through the same window lifecycle',async()=>{
 addWindow('Chat',null,'chat',null,true);
 const metadataRequests=[];
 const rowRequests=[];
 vi.stubGlobal('fetch',vi.fn(async url=>{
   const request = new URL(String(url),'http://fixture');
   if (request.pathname === '/v1/api/fixture/picker-rows') {
     rowRequests.push(request.pathname);
     return jsonResponse([{id:84}]);
   }
   metadataRequests.push(String(url));
   expect(request.searchParams.get('providerIdentity')).toBe('owning');
   expect(JSON.parse(request.searchParams.get('resourceRef')).uri).toBe('window://external/picker');
   return jsonResponse({
     windowKey:'picker',
     view:{content:{id:'host'}},
     dataSource:{rows:rowsSource('/fixture/picker-rows')},
     dialogs:[{id:'originalDialog',title:'Original picker',dataSourceRef:'rows',content:{id:'dialog',kind:'test.split-dialog',dataSourceRef:'rows'}}],
   });
 }));
 await mount();const handlers=useWindowHandlers('chat');let selected;
 await act(async()=>{selected=handlers.openWindow({execution:{args:['window://external/picker','','',false,{awaitResult:true,modal:true,resourceRef:{uri:'window://external/picker'},providerIdentity:'owning',pickerDialogId:'originalDialog'}]},context:{}})});await flush();
 await vi.waitFor(()=>expect(Array.from(contexts.values(),context=>context.signals.collection.peek()[0])).toEqual([{id:84}]));
 expect(metadataRequests).toHaveLength(1);
 expect(rowRequests).toContain('/v1/api/fixture/picker-rows');
 expect(document.body.textContent).toContain('Original picker');const button=Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Select dialog record');expect(button).toBeTruthy();await act(async()=>button.click());await flush();expect(await selected).toEqual({id:84});await flush();expect(node.querySelector('.floating-window')).toBeNull();
});

 it('leaves application roots and nested floating children exclusively with their section host', async()=>{
 addWindow('Application',null,'application-root',null,true,{}, {region:'app.section'});
 addWindow('Child','application-root','application-child',null,false,{}, {inlineMetadata:{view:{content:{id:'child',text:'Section child'}},dataSource:{}}});
 addWindow('Grandchild','application-child','application-grandchild',null,false,{}, {inlineMetadata:{view:{content:{id:'grandchild',text:'Section grandchild'}},dataSource:{}}});
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
 await mount();
 expect(node.querySelectorAll('.floating-window')).toHaveLength(0);
 expect(fetch).not.toHaveBeenCalled();
 await act(async()=>{activeWindows.value=activeWindows.peek().map(entry=>({...entry,inTab:false}));});await flush();
 expect(node.querySelectorAll('.floating-window')).toHaveLength(0);
 expect(fetch).not.toHaveBeenCalled();
 });
