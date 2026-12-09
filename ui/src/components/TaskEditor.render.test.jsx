// @vitest-environment jsdom
// Synthetic task and native context only; no scheduler API or account fixtures.
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {fireEvent} from '@testing-library/react';
import {signal} from '@preact/signals-react';
import {parse} from 'yaml';
import toolbarSource from '../../../metadata/window/schedule/toolbar/setup.yaml?raw';
import formSource from '../../../metadata/window/schedule/form.yaml?raw';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import {ForgeThemeProvider, ForgeThemeBoundary} from 'forge/components';
import {registerPack} from 'forge/packs/blueprint';
import {TaskEditor} from './TaskEditor.jsx';
import {scheduleService} from '../services/scheduleService';
import {client} from '../services/agentlyClient';
import {registerControlActions} from 'forge/core/ui/controlActions.js';
import {publishWorkspaceMetadataSnapshot} from '../services/workspaceMetadata';
let root, host, context, save, back, releaseOpener;
registerPack();
const metadata = {id:'example-task', toolbar:{items:[
  {id:'back',label:'Cancel',variant:'ghost',align:'right',on:[{event:'onClick',handler:'existing.cancel',state:{automationView:'list'}}]},
  {id:'save',label:'Save Task',variant:'primary',align:'right',disabledWhen:{source:'control',field:'loading',equals:true},on:[{event:'onReadonly',handler:'existing.pristine'},{event:'onClick',handler:'existing.save'}]},
]}, containers:[
  {id:'general',title:'Details',layout:{columns:1},items:[{id:'name',type:'text',label:'Example Name',properties:{helperText:'Existing declared helper.'}}]},
  {id:'schedule',title:'Schedule',layout:{columns:1},items:[{id:'time',type:'text',label:'Example Time'}]},
  {id:'execution',title:'Execution',layout:{columns:1},items:[{id:'prompt',type:'textarea',label:'Example Instructions'}]},
]};
beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = () => ({matches:false}); Element.prototype.scrollTo = vi.fn();
  host=document.createElement('div');document.body.append(host);root=createRoot(host);
  save=vi.fn(({context:owner})=>{owner.signals.form.value={...owner.signals.form.value,validationErrors:{name:'Existing owner error.'}};return false;});back=vi.fn();
  const form=signal({name:'Retained task draft'});
  context={identity:{windowId:'task-editor-native',dataSourceRef:'tasks'},metadata:{dataSource:{tasks:{}}},
    signals:{form,control:signal({}),message:signal([]),windowForm:signal({automationView:'editor'}),formStatus:signal({dirty:false}),selection:signal({}),collection:signal([]),input:signal({})},
    handlers:{dataSource:{getFormData:()=>form.value,peekFormData:()=>form.peek(),
      setFormField:({item,value})=>{form.value={...form.peek(),[item.dataField||item.id]:value};},
      setEditedFormData:({values})=>{form.value=values;},
    }},
  };
  releaseOpener=registerControlActions({...context.identity,controlId:'addNew'},()=>({visible:true,disabled:false,readOnly:false,actions:{focus:()=>true}}));
  context.Context=()=>context;
  context.lookupHandler=id=>({'existing.save':save,'existing.cancel':back,'existing.pristine':()=>!context.signals.formStatus.value.dirty}[id]);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();releaseOpener();publishWorkspaceMetadataSnapshot(null);vi.restoreAllMocks();});
const render=async(value=metadata)=>act(async()=>root.render(<ForgeThemeProvider themeId="example-copper" componentSystem="shared" mode="dark"><ForgeThemeBoundary windowKey="example-task"><TaskEditor container={value} context={context}/></ForgeThemeBoundary></ForgeThemeProvider>));
const button=name=>[...document.querySelectorAll('button')].find(node=>node.textContent===name||node.getAttribute('aria-label')===name);

it('keeps the native pristine/busy guard and forwards the unchanged save context and field errors',async()=>{
  context.signals.form.value = {...context.signals.form.value, id:'synthetic-task'};
  await render();
  expect(button('Save Task').disabled).toBe(true);
  await act(async()=>{context.signals.formStatus.value={dirty:true};});await render();
  expect(button('Save Task').disabled).toBe(false);
  await act(async()=>button('Save Task').click());
  expect(save).toHaveBeenCalledTimes(1);expect(save.mock.calls[0][0].context).toBe(context);
  expect(document.querySelector('[role="alert"]').textContent).toBe('Existing owner error.');
  expect(document.querySelector('[aria-current="location"]').getAttribute('data-invalid')).toBe('true');
  expect(context.signals.form.value.name).toBe('Retained task draft');
  await act(async()=>{context.signals.control.value={loading:true};});await render();
  expect(button('Save Task').disabled).toBe(true);expect(button('Close edit task').disabled).toBe(true);
});

it('uses the existing cancel event/state and exposes all three sections with the original declared helper',async()=>{
  await render();
  expect(document.querySelectorAll('[data-fullscreen-section]')).toHaveLength(3);
  expect(document.body.textContent).toContain('Existing declared helper.');
  await act(async()=>button('Close new task').click());
  expect(back).toHaveBeenCalledTimes(1);expect(context.signals.windowForm.value.automationView).toBe('list');
  expect(context.signals.form.value.name).toBe('Retained task draft');
});

it('uses the existing workspace branding store for the header logo',async()=>{
  publishWorkspaceMetadataSnapshot({appName:'Example',appIconRef:'/example-logo.svg'});
  await render();
  expect(document.querySelector('.forge-fullscreen-brand-slot img').getAttribute('src')).toBe('/example-logo.svg');
  await act(async()=>publishWorkspaceMetadataSnapshot({appName:'Example',appIconRef:'/alternate-logo.svg'}));
  expect(document.querySelector('.forge-fullscreen-brand-slot img').getAttribute('src')).toBe('/alternate-logo.svg');
});


it('uses the single schedule timezone for both native date windows without duplicate timezone pickers', async()=>{
  const startAt = '2027-01-14T15:30:00.000Z';
  const endAt = '2027-01-16T17:45:00.000Z';
  context.signals.form.value = {name:'Retained task draft', timezone:'UTC', startAt, endAt};
  const lookup = context.lookupHandler;
  context.lookupHandler = name => ({
    'schedule.dateWindowProperties':scheduleService.dateWindowProperties,
    'schedule.timezoneProperties':scheduleService.timezoneProperties,
    'schedule.syncScheduleFields':scheduleService.syncScheduleFields,
    'dataSource.setFormField':context.handlers.dataSource.setFormField,
  }[name] || lookup(name));
  const dateMetadata = {...metadata, containers:metadata.containers.map(section => section.id !== 'schedule' ? section : {...section, items:[
    {id:'timezone',type:'select',label:'Timezone',properties:{filterable:true},on:[
      {event:'onProperties',handler:'schedule.timezoneProperties'},
      {event:'onChange',handler:'schedule.syncScheduleFields'},
    ]},
    ...[['startAt','Start date'],['endAt','End date']].map(([id,label])=>({
      id,type:'datetime',label,properties:{showTimezoneSelect:false,dateFnsFormat:'MM/dd/yyyy HH:mm'},
      on:[{event:'onProperties',handler:'schedule.dateWindowProperties'}],
    })),
  ]})};
  await render(dateMetadata);
  const input=label=>document.querySelector(`input[aria-label="${label}"]`);
  expect(document.querySelector('.bp6-date-input-timezone-select')).toBeNull();
  expect(input('Start date').value).toBe('01/14/2027 15:30');
  expect(input('End date').value).toBe('01/16/2027 17:45');
  await act(async()=>button('Timezone').click());
  const search=document.querySelector('input[role="searchbox"]');
  expect(search).toBeTruthy();
  expect(document.querySelector('.forge-fullscreen-dialog').contains(search)).toBe(true);
  expect(search.closest('.forge-dropdown-menu.forge-searchable-dropdown')).toBeTruthy();
  expect(search.closest('.bp6-input-group').querySelector('svg.lucide-search')).toBeTruthy();
  await act(async()=>search.focus());
  expect(document.activeElement).toBe(search);
  await act(async()=>fireEvent.change(search,{target:{value:'Los Angeles'}}));
  const option=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent==='America/Los Angeles');
  expect(option).toBeTruthy();
  await act(async()=>option.querySelector('a').click());
  expect(context.signals.form.value.timezone).toBe('America/Los_Angeles');
  expect(button('Timezone').textContent).toBe('America/Los Angeles');
  await act(async()=>button('Timezone').click());
  expect(document.querySelector('input[role="searchbox"]').value).toBe('');
  expect(input('Start date').value).toBe('01/14/2027 07:30');
  expect(input('End date').value).toBe('01/16/2027 09:45');
  expect(context.signals.form.value.startAt).toBe(startAt);
  expect(context.signals.form.value.endAt).toBe(endAt);
  expect(save).not.toHaveBeenCalled();
});


it('keeps helper text and owner validation connected when fields are arranged in native nested groups',async()=>{
  const nested = {...metadata,containers:metadata.containers.map(section=>section.id !== 'general' ? section : {
    ...section,items:[],containers:[{id:'identity-group',layout:{kind:'grid',columns:2,labels:{mode:'none'},collapseAt:'phone'},items:section.items}],
  })};
  context.signals.formStatus.value={dirty:true};
  await render(nested);
  expect(document.body.textContent).toContain('Existing declared helper.');
  await act(async()=>button('Save Task').click());
  expect(document.querySelector('[role="alert"]').textContent).toBe('Existing owner error.');
  expect(document.querySelector('[aria-current="location"]').getAttribute('data-invalid')).toBe('true');
  expect(document.activeElement.getAttribute('aria-label')).toBe('Example Name');
  expect(context.signals.form.value.name).toBe('Retained task draft');
  expect(save).toHaveBeenCalledTimes(1);
});


it('filters native Agent options without editing the committed reference until an option is selected',async()=>{
  context.signals.form.value={name:'Retained task draft',agentRef:'agent-original'};
  const collection=signal([]),control=signal({loading:false,loaded:false}),input=signal({parameters:{},fetch:false});
  const fetchCollection=vi.fn(()=>{
    collection.value=scheduleService.onFetchAgentsLov({context:{handlers:{dataSource:{peekFilter:()=>({})}}},collection:[
      {id:'agent-original',name:'Example Analyst'},
      {id:'agent-writer',name:'Example Writer'},
    ]});
    control.value={loading:false,loaded:true};
  });
  const optionsContext={signals:{collection,control,input},handlers:{dataSource:{fetchCollection}}};
  context.Context=ref=>ref==='agentsLov'?optionsContext:context;
  const lookup=context.lookupHandler;
  context.lookupHandler=id=>({'schedule.syncScheduleFields':scheduleService.syncScheduleFields,'dataSource.setFormField':context.handlers.dataSource.setFormField}[id]||lookup(id));
  const native={...metadata,containers:metadata.containers.map(section=>section.id!=='general'?section:{...section,items:[
    {id:'agentRef',label:'Agent',type:'select',optionsDataSourceRef:'agentsLov',optionsFetchMode:'onFocus',optionValueField:'id',optionLabelField:'name',
      properties:{filterable:true,fill:true,alignText:'left',placeholder:'Search and select an agent',inputProps:{'aria-label':'Search agents',placeholder:'Search agents...',autoFocus:true}},
      on:[{event:'onChange',handler:'schedule.syncScheduleFields'}]},
  ]})};
  await render(native);
  expect(fetchCollection).not.toHaveBeenCalled();
  expect(button('Agent').textContent).toBe('agent-original');
  await act(async()=>{button('Agent').focus();button('Agent').click();});
  expect(fetchCollection).toHaveBeenCalledTimes(1);
  const search=document.querySelector('input[aria-label="Search agents"]');
  expect(document.querySelector('.forge-fullscreen-dialog').contains(search)).toBe(true);
  expect(document.activeElement).toBe(search);
  await act(async()=>fireEvent.change(search,{target:{value:'Writer'}}));
  const options=[...document.querySelectorAll('[role="option"]')];
  expect(options.map(node=>node.textContent)).toEqual(['Example Writer']);
  expect(context.signals.form.value.agentRef).toBe('agent-original');
  await act(async()=>options[0].querySelector('a').click());
  expect(context.signals.form.value.agentRef).toBe('agent-writer');
  expect(button('Agent').textContent).toBe('Example Writer');
  expect(context.signals.form.value.name).toBe('Retained task draft');
  expect(save).not.toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
});


it('focuses the native Agent selector when its owner returns a validation error',async()=>{
  context.signals.formStatus.value={dirty:true};
  save.mockImplementation(({context:owner})=>{
    owner.signals.form.value={...owner.signals.form.value,validationErrors:{agentRef:'Agent is required'}};
    return false;
  });
  const native={...metadata,containers:metadata.containers.map(section=>section.id!=='general'?section:{...section,items:[
    {id:'agentRef',type:'select',label:'Agent',properties:{required:true,filterable:true},options:[]},
  ]})};
  await render(native);
  await act(async()=>button('Save Task').click());
  expect(button('Agent').getAttribute('aria-invalid')).toBe('true');
  expect(button('Agent').getAttribute('aria-required')).toBe('true');
  expect(document.activeElement).toBe(button('Agent'));
  expect(document.querySelector('[role="alert"]').textContent).toBe('Agent is required');
  expect(context.signals.form.value.name).toBe('Retained task draft');
  expect(save).toHaveBeenCalledTimes(1);
});


it('retains native day-chip selection and the producer-generated summary', async()=>{
  context.signals.form.value={...context.signals.form.value,scheduleEditorKind:'calendar',calendarPattern:'once',calendarTime:'09:00 AM',timezone:'UTC',weekdays:['mon']};
  const lookup=context.lookupHandler;
  context.lookupHandler=id=>({'schedule.syncScheduleFields':scheduleService.syncScheduleFields,'dataSource.setFormField':context.handlers.dataSource.setFormField}[id]||lookup(id));
  const native={...metadata,containers:metadata.containers.map(section=>section.id!=='schedule'?section:{...section,items:[
    {id:'weekdays',type:'filterChips',label:'On Days',options:[{value:'mon',label:'Mo'},{value:'tue',label:'Tu'}],on:[{event:'onChange',handler:'schedule.syncScheduleFields'}]},
  ],containers:[{id:'preview',className:'forge-container-subtle',card:{elevation:0},layout:{kind:'vbox',columns:1},items:[
    {id:'scheduleSummary',type:'label',label:'Summary',hideLabel:true},
  ]}]})};
  await render(native);
  expect(document.querySelectorAll('.forge-container-subtle')).toHaveLength(1);
  expect(button('Mo').getAttribute('aria-pressed')).toBe('true');
  expect(button('Tu').getAttribute('aria-pressed')).toBe('false');
  await act(async()=>button('Tu').click());
  expect(context.signals.form.value.weekdays).toEqual(['mon','tue']);
  expect(button('Tu').getAttribute('aria-pressed')).toBe('true');
  expect(context.signals.form.value.scheduleSummary).toContain('Mon');
  expect(context.signals.form.value.scheduleSummary).toContain('Tue');
  expect(document.querySelector('[data-forge-part="container-card"]').textContent).toContain(context.signals.form.value.scheduleSummary);
  await act(async()=>button('Mo').click());
  expect(context.signals.form.value.weekdays).toEqual(['tue']);
  expect(button('Mo').getAttribute('aria-pressed')).toBe('false');
  expect(context.signals.form.value.scheduleSummary).toContain('Tue');
  expect(context.signals.form.value.scheduleSummary).not.toContain('Mon');
  expect(context.signals.form.value.name).toBe('Retained task draft');
  expect(save).not.toHaveBeenCalled();
});

it('sends an empty New Task to the existing scheduler validator and refocuses on each submit', async () => {
  const schedulerWrite = vi.spyOn(client, 'upsertSchedules').mockRejectedValue(new Error('Unexpected fixture write'));
  context.identity.dataSourceRef = 'schedules';
  context.metadata.dataSource.schedules = {};
  context.metadata.dataSource.agentsLov = {};
  context.metadata.dataSource.modelsLov = {};
  const originalLookup = context.lookupHandler;
  context.lookupHandler = name => {
    if (name.startsWith('schedule.')) return scheduleService[name.slice('schedule.'.length)];
    if (name === 'dataSource.isFormNotDirty') return () => !context.signals.formStatus.peek().dirty;
    if (name.startsWith('dataSource.')) return context.handlers.dataSource[name.slice('dataSource.'.length)];
    return originalLookup(name);
  };
  context.handlers.dataSource.setFormData = ({values}) => {
    context.signals.form.value = values;
    context.signals.formStatus.value = {dirty:false};
  };
  context.signals.form.value = {scheduleEditorKind:'calendar', calendarTime:'09:00 AM', timezone:'UTC'};
  await render({...metadata, toolbar:parse(toolbarSource), containers:parse(formSource)});

  const saveButton = button('Save Task');
  const taskForm = document.querySelector('form[aria-label="New Task"]');
  const name = taskForm.querySelector('input[aria-label="Schedule Name"]');
  expect(name).not.toBeNull();
  expect(saveButton.disabled).toBe(false);
  expect(saveButton.dataset.forgeVariant).toBe('primary');
  expect(taskForm.querySelector('button.agently-task-save')).toBe(saveButton);
  expect(taskForm.querySelector('[data-forge-part="validation-message"]')).toBeNull();

  await act(async () => saveButton.click());
  expect(context.signals.form.value.validationErrors).toMatchObject({
    name:'Schedule Name is required', agentRef:'Agent is required',
    taskPrompt:'Task Prompt or Task Prompt URI is required',
  });
  expect(taskForm.querySelector('[data-forge-part="validation-message"]').textContent).toBe('Schedule Name is required');
  expect(document.activeElement).toBe(name);
  expect(taskForm.querySelector('[aria-current="location"]').dataset.invalid).toBe('true');
  expect(saveButton.disabled).toBe(false);
  const validation = context.signals.form.value.validationErrors;

  await act(async () => {saveButton.focus(); saveButton.click();});
  expect(context.signals.form.value.validationErrors).toEqual(validation);
  expect(document.activeElement).toBe(name);

  await act(async () => {saveButton.focus(); taskForm.requestSubmit();});
  expect(document.activeElement).toBe(name);
  expect(context.signals.form.value.id).toBeUndefined();
  expect(schedulerWrite).not.toHaveBeenCalled();
});

it('applies the authored Edit Task, busy and visibility guards to native form submit', async () => {
  const toolbar = parse(toolbarSource);
  const saveItem = toolbar.items.find(item => item.id === 'save');
  saveItem.on[0].handler = 'existing.save';
  saveItem.visibleWhen = {source:'authorization',field:'principal.roles',contains:'SYNTHETIC_WRITE'};
  const rendered = {...metadata, toolbar};
  const authorization = signal({principal:{roles:[]}});
  context.signals.authorization = authorization;
  context.signals.form.value = {...context.signals.form.value, id:'synthetic-task'};
  await render(rendered);

  const form = document.querySelector('form[aria-label="Edit Task"]');
  const submit = () => act(async () => form.requestSubmit());
  expect(button('Save Task')).toBeUndefined();
  await submit();
  expect(save).not.toHaveBeenCalled();

  await act(async () => {authorization.value = {principal:{roles:['SYNTHETIC_WRITE']}};});
  expect(button('Save Task').disabled).toBe(true);
  await submit();
  expect(save).not.toHaveBeenCalled();

  await act(async () => {
    context.signals.formStatus.value = {dirty:true};
    context.signals.control.value = {loading:true};
  });
  expect(button('Save Task').disabled).toBe(true);
  await submit();
  expect(save).not.toHaveBeenCalled();

  await act(async () => {context.signals.control.value = {inactive:true};});
  expect(button('Save Task').disabled).toBe(true);
  await submit();
  expect(save).not.toHaveBeenCalled();

  await act(async () => {context.signals.control.value = {};});
  expect(button('Save Task').disabled).toBe(false);
  await submit();
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].context).toBe(context);
});
