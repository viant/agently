// @vitest-environment jsdom
// Independently authored, generic transport fixtures. No captured permissions,
// customer records or live resource pins are used in this local regression.
import React, {StrictMode, useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {signal} from '@preact/signals-react';
import {activeWindows, addWindow, registerContainerRenderer, selectedTabId, selectedWindowId} from 'forge/core';
import WindowContent from 'forge/window';
import {SettingProvider} from 'forge/settings';
import {createApplicationScope} from 'forge/utils/applicationScope';

const {services, runtime} = vi.hoisted(() => ({services: {reportStore: {getReport: vi.fn()}}, runtime: vi.fn()}));
vi.mock('forge/core', async original => {
  const core = await original();
  return {...core, useSetting: () => ({...core.useSetting(), services}), getActiveUIBridgeTransportContext: () => null};
});
// Real native WindowManager, ReportWindow and filter controls; execution and
// export wire behavior is exercised by ReportWindow.wire.test.jsx unchanged.
vi.mock('forge/components', async original => {
  const native = await original();
  return {...native, ReportResourceRuntime: props => {
    runtime(props);
    const [value, setValue] = useState('');
    return <><h2>{props.container.parameters.reportTitle}</h2>{props.filters}
      <input aria-label="Retained report draft" value={value} onChange={event => setValue(event.target.value)}/></>;
  }};
});
import {EmbeddedReport} from './EmbeddedReport.jsx';
import 'forge/packs/blueprint';

const container = {id: 'report', scope: 'windowForm', dataField: 'launch'};
const launch = (name, parameters = {EntityId: [7]}) => ({windowKey: `report://example/${name}`, windowTitle: name,
  providerIdentity: 'example-producer', parameters});
const report = uri => ({title: uri.split('/').at(-1), resource: {uri, providerIdentity: 'example-producer', kind: 'published',
  contentFingerprint: 'synthetic-fixture', authorityBinding: 'test-only'}, resourceDefinition: {}});
function setup(selection) {
  const parent = addWindow('Report chooser', null, 'window://example/reports', null, true, {}, {region: 'app.section'});
  const form = signal({launch: selection});
  return {parent, form, context: {identity: {windowId: parent.windowId}, signals: {windowForm: form}}};
}
afterEach(() => {cleanup(); activeWindows.value = []; selectedTabId.value = null; selectedWindowId.value = null;
  services.applicationScope?.clear(); delete services.applicationScope; vi.clearAllMocks();});

it('creates one native owned report instance, preserves the parent and uses the original launch inputs', async () => {
  services.reportStore.getReport.mockImplementation(async ({resource}) => report(resource.uri));
  const selected = launch('Overview', {EntityId: [7], executeOnOpen: true, Choice: {opaque: 'original'}});
  const {parent, context} = setup(selected);
  services.applicationScope = createApplicationScope({windows: () => activeWindows.peek(), closeWindow: () => {}});
  const app = {id: 'example', providerIdentity: 'example-producer', scope: {keys: ['entityId']}};
  services.applicationScope.configure('test-user', [app]);
  services.applicationScope.register(parent, app, {});
  services.applicationScope.set(context, {entityId: 7});
  const view = render(<EmbeddedReport container={container} context={context}/>);
  await screen.findByRole('heading', {name: 'Overview'});
  const child = activeWindows.peek().find(entry => entry.windowScopeId);
  expect(child.windowId).not.toBe(parent.windowId);
  expect(child.parentKey).toBe(parent.windowId);
  expect(child.parameters).toEqual(selected.parameters);
  expect(services.reportStore.getReport).toHaveBeenCalledWith({resource: {uri: selected.windowKey}, sourceProvider: selected.providerIdentity,
    windowInstance: {windowId: child.windowId, conversationId: undefined}});
  expect(services.applicationScope.get({identity: {windowId: child.windowId}})).toEqual({entityId: 7});
  expect(selectedTabId.peek()).toBe(parent.windowId);
  expect(activeWindows.peek()).toHaveLength(2);
  expect(view.container.querySelector('[role=tablist]')).toBeNull();
  const panel = view.container.querySelector('[role=tabpanel]');
  expect(panel.getAttribute('aria-label')).toBe('Overview');
  expect(panel.hasAttribute('aria-labelledby')).toBe(false);
});

it('retains draft controls when hidden or recolored, then cleans up only its old scope on selection change', async () => {
  services.reportStore.getReport.mockImplementation(async ({resource}) => report(resource.uri));
  const {parent, context, form} = setup(launch('Overview'));
  const view = render(<div style={{'--forge-text': '#123456'}}><EmbeddedReport container={container} context={context}/></div>);
  await screen.findByRole('heading', {name: 'Overview'});
  const oldId = activeWindows.peek().find(entry => entry.windowScopeId).windowId;
  fireEvent.change(screen.getByLabelText('Retained report draft'), {target: {value: 'unapplied draft'}});
  view.rerender(<div style={{'--forge-text': '#eedddd', '--forge-primary': '#785634'}}><EmbeddedReport container={container} context={context} isActive={false}/></div>);
  await screen.findByRole('heading', {name: 'Overview', hidden: true});
  const current = screen.getByLabelText('Retained report draft');
  fireEvent.change(current, {target: {value: 'kept while hidden'}});
  view.rerender(<div style={{'--forge-text': '#123456', '--forge-primary': '#345678'}}><EmbeddedReport container={container} context={context}/></div>);
  expect(screen.getByLabelText('Retained report draft')).toBe(current);
  expect(current.value).toBe('kept while hidden');
  const unrelated = addWindow('Other section', null, 'unrelated', null, true);
  await act(async () => {form.value = {launch: launch('Details')};});
  await screen.findByRole('heading', {name: 'Details'});
  expect(activeWindows.peek().some(entry => entry.windowId === oldId)).toBe(false);
  expect(activeWindows.peek().filter(entry => entry.windowScopeId)).toHaveLength(1);
  expect(activeWindows.peek().some(entry => entry.windowId === parent.windowId)).toBe(true);
  view.unmount();
  expect(activeWindows.peek().map(entry => entry.windowId)).toEqual([parent.windowId, unrelated.windowId]);
  expect(selectedTabId.peek()).toBe(unrelated.windowId);
});

it('ignores late old admission, clears when the advertiser clears the launch, and survives StrictMode ownership replay', async () => {
  let finish;
  services.reportStore.getReport.mockImplementation(({resource}) => resource.uri.endsWith('/Slow')
    ? new Promise(resolve => {finish = resolve;}) : Promise.resolve(report(resource.uri)));
  const {context, form, parent} = setup(launch('Slow'));
  const view = render(<StrictMode><EmbeddedReport container={container} context={context}/></StrictMode>);
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  await act(async () => {form.value = {launch: launch('Fast')};});
  await screen.findByRole('heading', {name: 'Fast'});
  await act(async () => finish(report('report://example/Slow')));
  expect(screen.queryByRole('heading', {name: 'Slow'})).toBeNull();
  expect(activeWindows.peek().filter(entry => entry.windowScopeId)).toHaveLength(1);
  await act(async () => {form.value = {};});
  expect(view.container.querySelector('.app-embedded-report')).toBeNull();
  expect(activeWindows.peek().map(entry => entry.windowId)).toEqual([parent.windowId]);
});

it('reopens the changed native revision in its own selected panel without changing the outer page, including after unrelated navigation', async () => {
  services.reportStore.getReport.mockRejectedValueOnce(Object.assign(Error('revision changed'), {status: 409}))
    .mockImplementation(async ({resource}) => ({...report(resource.uri), title: 'Recovered overview'}));
  const {context, parent} = setup(launch('Overview'));
  const view = render(<EmbeddedReport container={container} context={context}/>);
  await screen.findByRole('button', {name: 'Reopen report'});
  const first = activeWindows.peek().find(entry => entry.windowScopeId);
  fireEvent.click(screen.getByRole('button', {name: 'Reopen report'}));
  await screen.findByRole('heading', {name: 'Recovered overview'});
  const recovered = activeWindows.peek().find(entry => entry.windowScopeId && entry.windowId !== first.windowId);
  expect(recovered.windowScopeId).toBe(first.windowScopeId);
  expect(selectedTabId.peek()).toBe(parent.windowId);
  expect(selectedWindowId.peek()).toBe(parent.windowId);
  let unrelated;
  await act(async () => {unrelated=addWindow('Other page',null,'other-page',null,true);});
  view.rerender(<EmbeddedReport container={container} context={context} isActive={false}/>);
  expect(selectedTabId.peek()).toBe(unrelated.windowId);
  await act(async () => {selectedTabId.value=parent.windowId;selectedWindowId.value=parent.windowId;});
  view.rerender(<EmbeddedReport container={container} context={context}/>);
  expect(screen.getByRole('heading', {name:'Recovered overview'})).toBeTruthy();
  expect(screen.queryByRole('button', {name:'Reopen report'})).toBeNull();
  expect(view.container.querySelector('[role=tablist]')).toBeNull();
  view.unmount();
  expect(activeWindows.peek().some(entry => entry.windowScopeId)).toBe(false);
});

registerContainerRenderer('fixture.report-chooser', ({context}) => <>
  <button onClick={() => {
    context.resources.selected = launch('Overview', {EntityId: [17], executeOnOpen: true});
    context.handlers.applicationScope.set(context, {entityId: 17});
  }}>Select entity</button>
  <button onClick={() => {
    if (context.resources.selected) {
      context.signals.windowForm.value = {...context.signals.windowForm.peek(), launch: context.resources.selected};
    }
  }}>View summary</button>
</>);

it('opens a report after the host rebinds the chooser to a selected entity', async () => {
  services.reportStore.getReport.mockImplementation(async ({resource}) => report(resource.uri));
  const {parent} = setup(null);
  const scope = createApplicationScope({windows: () => activeWindows.peek(), closeWindow: () => {}});
  services.applicationScope = scope;
  const app = {id: 'example', scope: {keys: ['entityId']}};
  scope.configure('fixture', [app]);
  scope.register(parent, app, {});
  const metadata = {
    windowKey: 'reports',
    dataSource: {choices: {id: 'choices', autoFetch: false}},
    view: {content: {id: 'page', dataSourceRef: 'choices', containers: [
      {id: 'choose', kind: 'fixture.report-chooser'}, {...container, kind: 'host.report'},
    ]}},
  };
  const show = entry => <SettingProvider connectorConfig={{window: {service: {uri: '/window'}}}} services={services}>
    <WindowContent window={entry} selectedMetadata={metadata}/>
  </SettingProvider>;
  const view = render(show(parent));
  fireEvent.click(await screen.findByRole('button', {name: 'Select entity'}));
  expect(scope.inputs(app).entityId).toBe(17);
  view.rerender(show({...parent, parameters: {EntityId: [17]}}));
  fireEvent.click(await screen.findByRole('button', {name: 'View summary'}));
  await screen.findByRole('heading', {name: 'Overview'});
  const opened = activeWindows.peek().filter(entry => entry.parentKey === parent.windowId);
  expect(opened).toHaveLength(1);
  expect(opened[0].parameters).toMatchObject({EntityId: [17], executeOnOpen: true});
  expect(services.reportStore.getReport).toHaveBeenCalledTimes(1);
});
