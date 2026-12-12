import {findViewSignal} from 'forge/core';
// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {invokeRegisteredControlAction} from 'forge/core/ui/controlActions.js';
vi.mock('../services/agentlyClient', async () => {
  const {AgentlyClient} = await import('agently-core-ui-sdk');
  return {client: new AgentlyClient({baseURL:'http://owned/v1', useCookies:true, retries:0, fetchImpl:(url,init)=>globalThis.fetch(url,init)})};
});


vi.mock('forge/components', async () => {const Filters=(await import('forge/components/dashboard/ReportFilterBar.jsx')).default;return {ReportFilterBar:props=><Filters {...props} placement="top"/>,ReportResourceRuntime:(await import('forge/components/dashboard/ReportResourceRuntime.jsx')).default,SoftSkeleton:(await import('forge/components/SoftSkeleton.jsx')).default,SoftBlock:(await import('forge/components/SoftSkeleton.jsx')).SoftBlock};});
vi.mock('forge/components/dashboard/ReportRuntime.jsx', () => ({default: ({reportSpec,sectionNavigation,onSectionChange}) => <>
  <output>{reportSpec.title}</output>
  {sectionNavigation?.map(section=><button key={section.id} onClick={()=>onSectionChange(section.id)}>{section.label}</button>)}
</>}));
vi.mock('forge/core', async (importOriginal) => ({...(await importOriginal()),useSetting: () => ({services: hostServices}),
  waitForUIBridgeReady:async()=>true,
  getActiveUIBridgeTransportContext:()=>({clientId:'owned-client',sessionId:'negotiated-session'}),
  publishUIBridgeSnapshotNow:async()=>true,
}));
let hostServices;
import {getReport, runReport} from '../services/reportStoreService';
import {submitReportExportResource, getReportExportStatus, getReportExportArtifact} from '../services/reportExportService';
import ReportWindow from './ReportWindow.jsx';
afterEach(() => {cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks();});

it('opens the overview separately and requests only the current evidence page', async () => {
  const pin={providerIdentity:'native-producer',uri:'report://example/sections',kind:'stamped',revision:2,contentFingerprint:'exact',authorityBinding:'owned',validUntil:'2030-01-01T00:00:00Z'};
  const blocks=[
    {id:'tabs',kind:'tabGroupBlock',sectionIds:['overview','evidence'],defaultSectionId:'overview',includeUnlistedSections:false},
    {id:'overview',kind:'sectionBlock',title:'Overview',blockIds:['total']},
    {id:'total',kind:'kpiBlock',datasetRef:'summary'},
    {id:'evidence',kind:'sectionBlock',title:'Evidence',blockIds:['details']},
    {id:'details',kind:'tableBlock',datasetRef:'primary'},
  ];
  const definition={reportDocument:{blocks},builderDefinition:{dataSourceRef:'rows',reportBuilder:{predicates:[],dataSources:[{id:'summary',dataSourceRef:'rows'}]}},
    dataSources:{rows:{paging:{enabled:true,mode:'offset',size:25}}}};
  const sections=[{id:'overview',label:'Overview'},{id:'evidence',label:'Evidence'}];
  const runs=[];
  vi.stubGlobal('fetch',async(url,init)=>{
    const request=new URL(url);
    if(request.searchParams.get('applyPermission')==='true'){
      return new Response(JSON.stringify({data:{bound:true}}),{headers:{'content-type':'application/json'}});
    }
    const args=JSON.parse(init.body);
    const getting=url.includes('get_report');
    if(!getting) runs.push(args);
    const payload=getting ? {resource:pin,resourceDefinition:definition}
      : {resource:pin,sections,reportSpec:{title:args.sectionId==='evidence'?'Paged evidence':'Summary totals',blocks},reportFill:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<ReportWindow window={{windowKey:pin.uri,resourceRef:{uri:pin.uri},parameters:{executeOnOpen:true}}}/>);
  await screen.findByText('Summary totals',{selector:'output'});
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({sectionId:'overview',fillOnly:true,datasetPageOffsets:{primary:0},resolvedResource:pin});
  fireEvent.click(screen.getByRole('button',{name:'Evidence'}));
  await screen.findByText('Paged evidence',{selector:'output'});
  expect(runs).toHaveLength(2);
  expect(runs[1]).toMatchObject({sectionId:'evidence',fillOnly:true,datasetPageOffsets:{primary:0},resolvedResource:pin});
});

it('submits declared predicate IDs and date aliases rather than destination path suffixes', async () => {
  const pin = {providerIdentity:'example',uri:'report://example/summary',kind:'working',contentFingerprint:'exact',authorityBinding:'owner',validUntil:'2030-01-01T00:00:00Z'};
  const calls=[];
  vi.stubGlobal('fetch',async(url,init)=>{
    const args=JSON.parse(init.body); calls.push(args);
    const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{builderDefinition:{reportBuilder:{predicates:[
      {id:'tags',label:'Tags',multiple:true,paramPath:'filters.tagCodes'},
      {id:'range',label:'Period',kind:'dateRange',startParamPath:'filters.startDate',endParamPath:'filters.endDate',prefill:{start:'begin',end:'finish'}},
    ]}}}}:{resource:pin,reportSpec:{title:'Filtered summary'},reportFill:{},reportPrint:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<ReportWindow window={{windowKey:pin.uri,resourceRef:{uri:pin.uri}}}/>);
  fireEvent.change(await screen.findByLabelText('Tags'),{target:{value:'alpha, beta'}});
  fireEvent.change(screen.getByLabelText('Period from'),{target:{value:'2026-01-01'}});
  fireEvent.change(screen.getByLabelText('Period to'),{target:{value:'2026-01-02'}});
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'Filtered summary'});
  expect(calls[1].parameters).toEqual({tags:['alpha','beta'],begin:'2026-01-01',finish:'2026-01-02'});
});

it('binds the exact report and exports its applied scope through the native workbook control', async () => {
  const pin = {providerIdentity:'native-producer', uri:'report://example/overview', kind:'working', contentFingerprint:'exact', authorityBinding:'owned', validUntil:'2030-01-01T00:00:00Z'};
  const definition={builderDefinition:{reportBuilder:{predicates:[{id:'Search',label:'Search',kind:'text'}]}}};
  const calls=[], bindings=[];
  vi.stubGlobal('fetch', async (url, init) => {
    const request=new URL(url);
    if(request.searchParams.get('applyPermission')==='true'){
      bindings.push({request,init});
      return new Response(JSON.stringify({data:{bound:true}}),{headers:{'content-type':'application/json'}});
    }
    calls.push({url, init, args:JSON.parse(init.body)});
    const payload = url.includes('get_report') ? {resource:pin,title:'Overview',resourceDefinition:definition}
      : url.includes('run_report') ? {resource:pin,reportSpec:{title:'Server overview'},reportFill:{},reportPrint:{}}
      : url.includes('submit_export') ? {jobId:'export-1'}
      : url.includes('get_export_status') ? {status:'succeeded',artifactId:'artifact-1'}
      : {artifactId:'artifact-1',jobId:'export-1',artifactRef:pin.uri,format:'xlsx',data:'YWJj'};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices = {reportStore:{getReport,runReport}, reportExport:{submitResource:submitReportExportResource,getStatus:getReportExportStatus,getArtifact:getReportExportArtifact}};
  const createURL=vi.fn(()=> 'blob:report');
  URL.createObjectURL=createURL; URL.revokeObjectURL=vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(()=>{});
  const entry={windowId:'report-context',windowKey:pin.uri,resourceRef:{uri:pin.uri},conversationId:'example-conversation',parameters:{RecordIds:[42],Search:'initial'}};
  const view=render(<ReportWindow window={entry}/>);
  fireEvent.click(await screen.findByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'Server overview'});
  view.rerender(<ReportWindow window={{...entry,parameters:{RecordIds:[0],Search:''}}}/>);
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'Server overview'});
  fireEvent.change(screen.getByLabelText('Search'),{target:{value:'unapplied'}});
  fireEvent.click(screen.getByRole('button',{name:'Report actions'}));
  fireEvent.mouseOver(screen.getByText('Export',{exact:true}));
  await screen.findByLabelText('Export XLSX');
  let exportAction;
  await act(async()=>{exportAction=await invokeRegisteredControlAction({windowId:entry.windowId,controlId:'report-output:xlsx'},'click');});
  expect(createURL).toHaveBeenCalledOnce();
  expect(exportAction).toEqual({ok:true,controlId:'report-output:xlsx',dataSourceRef:null,action:'click',status:'succeeded',
    receipt:{status:'succeeded',format:'xlsx',jobId:'export-1',artifactId:'artifact-1'}});
  expect(calls.map(call=>call.url)).toEqual(['get_report','run_report','run_report','submit_export','get_export_status','get_artifact'].map(name=>`http://owned/v1/tools/reporting%3A${name}/execute`));
  const selected={resource:{uri:pin.uri,revision:'working'},resolvedResource:pin,parameters:{RecordIds:[0],Search:''}};
  expect(calls[0].args).toEqual({resource:{uri:pin.uri}});
  expect(bindings).toHaveLength(1);
  expect(bindings[0].request.pathname).toBe(`/v1/api/agently/forge/window/${encodeURIComponent(pin.uri)}`);
  expect(Object.fromEntries(bindings[0].request.searchParams)).toMatchObject({windowId:entry.windowId,conversationId:entry.conversationId,clientId:'owned-client',resolvedResource:JSON.stringify(pin)});
  expect(new Headers(bindings[0].init.headers).get('mcp-session-id')).toBe('negotiated-session');
  expect(bindings[0].init.credentials).toBe('include');
  expect(calls[2].args).toEqual({...selected,fillOnly:true});
  expect(findViewSignal('report-context').peek().report).toMatchObject({title:'Server overview',status:'ready',
    parameters:{RecordIds:[0],Search:''},draftParameters:{RecordIds:[0],Search:'unapplied'}});
  expect(calls[3].args).toEqual({...selected,format:'xlsx'});
  expect(calls.every(call=>call.init.credentials==='include')).toBe(true);
  expect(view.container.querySelector('iframe')).toBeNull();
});

it('collects published predicate inputs before manual execution and sends typed current values through the shared runtime', async () => {
  const pin = {providerIdentity:'native-producer',uri:'report://ar/example',kind:'working',contentFingerprint:'exact',authorityBinding:'owned',validUntil:'2030-01-01T00:00:00Z'};
  const predicates = [
    {id:'recordId',kind:'number',label:'Record',paramPath:'filters.recordId',required:true},
    {id:'suiteId',kind:'number',label:'Subscription suite',paramPath:'filters.suiteId',required:true},
    {id:'projectIds',kind:'multiSelect',label:'Projects',multiple:true,paramPath:'filters.projectIds'},
    {id:'dateRange',kind:'dateRange',label:'Date Range',prefill:{start:'from',end:'to'},startParamPath:'filters.from',endParamPath:'filters.to'},
  ];
  const calls=[];
  vi.stubGlobal('fetch',async(url,init)=>{
    calls.push({url,args:JSON.parse(init.body)});
    const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{builderDefinition:{reportBuilder:{predicates}}}}
      :{resource:pin,reportSpec:{title:'Selected scope'},reportFill:{},reportPrint:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<ReportWindow window={{windowKey:pin.uri,resourceRef:{uri:pin.uri},parameters:{}}}/>);
  await screen.findByLabelText('Record');
  expect(calls).toHaveLength(1);
  fireEvent.change(screen.getByLabelText('Projects'),{target:{value:'31,'}});
  expect(screen.getByLabelText('Projects').value).toBe('31,');
  for(const [label,value] of [['Record','42'],['Subscription suite','7'],['Projects','31, 32'],['Date Range from','2026-01-02'],['Date Range to','2026-01-03']]) {
    fireEvent.change(screen.getByLabelText(label),{target:{value}});
  }
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'Selected scope'});
  expect(calls[1].args).toEqual({resource:{uri:pin.uri,revision:'working'},resolvedResource:pin,parameters:{recordId:42,suiteId:7,projectIds:[31,32],from:'2026-01-02',to:'2026-01-03'},fillOnly:true});
  fireEvent.change(screen.getByLabelText('Record'),{target:{value:'0'}});
  fireEvent.change(screen.getByLabelText('Projects'),{target:{value:''}});
  fireEvent.change(screen.getByLabelText('Date Range from'),{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'Selected scope'});
  expect(calls[2].args.parameters).toEqual({recordId:0,suiteId:7,projectIds:[],from:'',to:'2026-01-03'});
});


it('clears an optional lookup predicate without sending an empty-set restriction', async () => {
  const pin={providerIdentity:'example',uri:'report://example/summary',kind:'published',contentFingerprint:'exact',authorityBinding:'owner'};
  const calls=[];
  vi.stubGlobal('fetch',async(url,init)=>{
    const args=JSON.parse(init.body); calls.push(args);
    const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{
      dataSources:{options:{}},metadata:{previewChoices:[{parameter:'regions',label:'Regions',dataSourceRef:'options',multiple:true}]},
      builderDefinition:{reportBuilder:{predicates:[{id:'regions',label:'Regions',multiple:true}]}}
    }}:{resource:pin,reportSpec:{title:'All regions'},reportFill:{},reportPrint:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<ReportWindow window={{windowKey:pin.uri,parameters:{regions:['west'],unrelated:[],limit:0}}}/>);
  await screen.findByRole('button',{name:'Apply filters'});
  fireEvent.click(screen.getByRole('button',{name:'Regions',exact:true}));
  fireEvent.click(await screen.findByRole('button',{name:'Clear Regions',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await screen.findByRole('heading',{name:'All regions'});
  expect(calls.at(-1).parameters).toEqual({unrelated:[],limit:0});
});

it('auto-runs once from defaults and waits for Apply before using filter edits', async () => {
  const pin={providerIdentity:'example',uri:'report://example/defaults',kind:'working',contentFingerprint:'exact',authorityBinding:'owner',validUntil:'2030-01-01T00:00:00Z'};
  const runs=[];
  vi.stubGlobal('fetch',async(url,init)=>{
    const args=JSON.parse(init.body);
    if(url.includes('run_report'))runs.push(args);
    const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{metadata:{executeOnOpen:true},builderDefinition:{reportBuilder:{predicates:[{id:'region',label:'Region',required:true,default:'west'}]}}}}:{resource:pin,reportSpec:{title:'Default summary'},reportFill:{},reportPrint:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<React.StrictMode><ReportWindow window={{windowKey:pin.uri,resourceRef:{uri:pin.uri},parameters:{}}}/></React.StrictMode>);
  await screen.findByRole('heading',{name:'Default summary'});
  expect(runs).toHaveLength(1);
  expect(runs[0].parameters).toEqual({region:'west'});
  fireEvent.change(screen.getByLabelText('Region'),{target:{value:''}});
  fireEvent.change(screen.getByLabelText('Region'),{target:{value:'east'}});
  expect(runs).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await waitFor(()=>expect(runs).toHaveLength(2));
  expect(runs[1].parameters).toEqual({region:'east'});
});

it('replaces optional scalar suite on mounted scope changes and omits a removed inherited suite on the wire',async()=>{
 const pin={providerIdentity:'native-producer',uri:'report://example/optional-scope',kind:'working',contentFingerprint:'exact',authorityBinding:'owned',validUntil:'2030-01-01T00:00:00Z'};
 const predicates=[{id:'entityId',label:'Entity',kind:'number',required:true,paramPath:'filters.entityId'},
  {id:'suiteId',label:'Suite',kind:'number',pinned:true,prefill:{path:'suiteId'},required:false,paramPath:'filters.suiteId'}];
 const calls=[];
 vi.stubGlobal('fetch',async(url,init)=>{
  if(new URL(url).searchParams.get('applyPermission')==='true')return new Response(JSON.stringify({data:{bound:true}}),{headers:{'content-type':'application/json'}});
  const args=JSON.parse(init.body);calls.push({url,args});
  const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{builderDefinition:{reportBuilder:{predicates}}}}:
   {resource:pin,reportSpec:{title:'Current optional scope'},reportFill:{},reportPrint:{}};
  return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
 });
 hostServices={reportStore:{getReport,runReport}};
 const entry={windowId:'optional-suite-context',windowKey:pin.uri,resourceRef:{uri:pin.uri},parameters:{entityId:42,suiteId:27}};
 const view=render(<ReportWindow window={entry}/>);
 const runs=()=>calls.filter(call=>call.url.includes('run_report'));
 for(const parameters of [entry.parameters,{entityId:42,suiteId:28},{entityId:43},{entityId:42}]){
  view.rerender(<ReportWindow window={{...entry,parameters}}/>);
  const button=await screen.findByRole('button',{name:'Apply filters'});
  await waitFor(()=>expect(button.disabled).toBe(false));
  const before=runs().length;
  fireEvent.click(button);
  await waitFor(()=>expect(runs()).toHaveLength(before+1));
  expect(runs().at(-1).args.parameters).toEqual(parameters);
  await screen.findByRole('heading',{name:'Current optional scope'});
 }
 expect(calls.filter(call=>call.url.includes('get_report'))).toHaveLength(1);
});

it.each([true, false])('searches a declared lookup and submits its scalar ID (required=%s)', async required => {
  const pin={providerIdentity:'example',uri:'report://example/locations',kind:'published',contentFingerprint:'exact',authorityBinding:'owner'};
  const searches=[], runs=[];
  vi.stubGlobal('fetch', async (url,init) => {
    const args=JSON.parse(init.body);
    if(url.includes('/datasources/places/fetch')){
      searches.push(args);
      const rows=args.inputs.query==='Valley'?[{id:42,name:'Valley district'}]:[];
      return new Response(JSON.stringify({rows,dataInfo:{recordCount:rows.length}}));
    }
    if(url.includes('run_report')) runs.push(args.parameters);
    const payload=url.includes('get_report')?{resource:pin,resourceDefinition:{
      dataSources:{places:{}},builderDefinition:{reportBuilder:{predicates:[{
        id:'place',label:'Place',kind:'number',required,lookup:{
          dataSource:'places',queryInput:'query',valueField:'id',display:'name',inputs:[{name:'region'}]
        }
      }]}}
    }}:{resource:pin,reportSpec:{title:'Regional activity'},reportFill:{},reportPrint:{}};
    return new Response(JSON.stringify({result:JSON.stringify(payload)}),{headers:{'content-type':'application/json'}});
  });
  hostServices={reportStore:{getReport,runReport}};
  render(<ReportWindow window={{windowKey:pin.uri,parameters:{region:3}}}/>);
  const choose=await screen.findByRole('button',{name:'Choose Place'});
  expect(screen.queryByRole('spinbutton')).toBeNull();
  expect(screen.getByRole('button',{name:'Apply filters'}).disabled).toBe(required);
  fireEvent.click(choose);
  fireEvent.change(await screen.findByRole('searchbox',{name:'Search place'}),{target:{value:'Valley'}});
  fireEvent.click(await screen.findByRole('button',{name:'Select Valley district'}));
  expect(choose.textContent).toContain('Valley district');
  expect(searches.at(-1)).toEqual({owner:{uri:pin.uri},inputs:{query:'Valley',region:3}});
  fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
  await waitFor(()=>expect(runs).toEqual([{region:3,place:42}]));
  fireEvent.click(screen.getByRole('button',{name:'Clear Place'}));
  expect(screen.getByRole('button',{name:'Apply filters'}).disabled).toBe(required);
});

it('uses the presented section for filters, choice reads and the requested report while preserving ordinary scope',async()=>{
 const pin={providerIdentity:'example',uri:'report://example/readings',kind:'published',contentFingerprint:'definition',authorityBinding:'owner'};
 const definition={
  metadata:{sectionSelection:{parameter:'sample',value:true,sectionId:'current'}},
  dataSources:{places:{}},reportDocument:{blocks:[
   {id:'tabs',kind:'tabGroupBlock',sectionIds:['current','detail'],includeUnlistedSections:false},
   {id:'current',kind:'sectionBlock',blockIds:['currentControls']},{id:'currentControls',kind:'filterBarBlock',paramIds:['place']},
   {id:'detail',kind:'sectionBlock',blockIds:['detailControls']},{id:'detailControls',kind:'filterBarBlock',paramIds:['detail']},
  ]},
  builderDefinition:{reportBuilder:{predicates:[
   {id:'place',label:'Place',kind:'number',lookup:{dataSource:'places',queryInput:'query',valueField:'id',display:'name',inputs:[{name:'sample'},{name:'region'}]}},
   {id:'detail',label:'Detail',kind:'number',required:true},
  ]}},
 };
 const reads=[],runs=[],searches=[];
 vi.stubGlobal('fetch',async(url,init)=>{
  const args=JSON.parse(init.body);
  if(url.includes('/datasources/places/fetch')){
   searches.push(args);return new Response(JSON.stringify({rows:[{id:42,name:'Valley district'}],dataInfo:{recordCount:1}}));
  }
  if(url.includes('get_report'))reads.push(args);
  if(url.includes('run_report'))runs.push(args.parameters);
  const body=url.includes('get_report')?{resource:pin,resourceDefinition:definition}:{resource:pin,reportSpec:{title:'Admitted readings'},reportFill:{},reportPrint:{}};
  return new Response(JSON.stringify({result:JSON.stringify(body)}),{headers:{'content-type':'application/json'}});
 });
 hostServices={reportStore:{getReport,runReport}};
 const entry={windowKey:pin.uri,parameters:{region:3}};
 const view=render(<ReportWindow window={entry}/>);
 expect(await screen.findByLabelText('Detail')).toBeTruthy();
 expect(screen.getByRole('button',{name:'Apply filters'}).disabled).toBe(true);
 view.rerender(<ReportWindow window={{...entry,parameters:{region:3,sample:true}}}/>);
 expect(screen.queryByLabelText('Detail')).toBeNull();
 fireEvent.click(await screen.findByRole('button',{name:'Choose Place'}));
 fireEvent.click(await screen.findByRole('button',{name:'Select Valley district'}));
 expect(searches.at(-1)).toMatchObject({owner:{uri:pin.uri},inputs:{sample:true,region:3}});
 fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
 await waitFor(()=>expect(runs).toEqual([{region:3,sample:true,place:42}]));
 view.rerender(<ReportWindow window={entry}/>);
 fireEvent.change(await screen.findByLabelText('Detail'),{target:{value:'6'}});
 fireEvent.click(screen.getByRole('button',{name:'Apply filters'}));
 await waitFor(()=>expect(runs.at(-1)).toEqual({region:3,detail:6}));
 expect(reads).toHaveLength(1);
});
