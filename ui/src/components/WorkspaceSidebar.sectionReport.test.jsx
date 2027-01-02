// @vitest-environment jsdom
import React, {useState} from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
const {openWindow, services} = vi.hoisted(() => ({openWindow: vi.fn(), services: {reportStore: {getReport: vi.fn()}}}));
vi.mock('./menuBarHelpers', () => ({openWindow}));
vi.mock('../services/agentlyClient', () => ({getAuthMeSilently: vi.fn(async () => ({subject: 'example-reader'}))}));
vi.mock('./Sidebar', () => ({default: () => <p>Conversation history</p>}));
vi.mock('forge/core', async () => {
  const {signal} = await import('@preact/signals-react');
  const views=new Map();
  const getViewSignal=id=>{if(!views.has(id))views.set(id,signal({}));return views.get(id);};
  return {getActiveUIBridgeTransportContext: () => null, getViewSignal,findViewSignal:id=>views.get(id),activeWindows: signal([]), selectedWindowId: signal(null), selectedTabId: signal(null), getFormSignal: () => signal({}), useSetting: () => ({services})};
});
vi.mock('forge/components', async () => {
  const {default: Typography, typographyProps} = await import('forge/components/Typography.jsx');
  const {default: Icon} = await import('forge/components/Icon.jsx');
  const {default: Button} = await import('forge/components/Button.jsx');
  const {default: EmptyState} = await import('forge/components/EmptyState.jsx');
  const {default: SoftSkeleton, SoftBlock} = await import('forge/components/SoftSkeleton.jsx');
  const {default: ReportFilterBar} = await import('forge/components/dashboard/ReportFilterBar.jsx');
  const {activeWindows} = await import('forge/core');
  return {Typography, typographyProps, Icon, Button, EmptyState, SoftSkeleton, SoftBlock, ReportFilterBar,
    WindowManager: ({windowFilter, renderWindowContent}) => <>{activeWindows.value.filter(windowFilter).map(entry => <React.Fragment key={entry.windowId}>{renderWindowContent({window: entry, defaultContent: <div>Window: {entry.windowTitle}</div>})}</React.Fragment>)}</>,
    WindowContent: ({window: entry}) => <div>Window: {entry.windowTitle}</div>,
    ReportResourceRuntime: ({filters}) => <article aria-label="Example report output">{filters}<p>Rendered report</p><button>Export PDF</button></article>};
});
import WorkspaceSidebar from './WorkspaceSidebar.jsx';
import AppSectionContent from './AppSectionContent.jsx';
import {activeWindows} from 'forge/core';
afterEach(() => {cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); activeWindows.value = [];});

it('opens a menu report in the visible Workspaces pane while retaining its section and chat lane', async () => {
  const action = {type: 'report', resourceUri: 'report://example/overview', parameters: {from: '2026-01-01', to: '2026-01-02'}};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({workspaceId: 'example', layout: {
    left: {navigation: {presentation: 'sections'}, history: {enabled: false}},
    applications: [{id: 'examples', title: 'Examples', menus: [{id: 'overview', title: 'Example report', action}]}]}}), {headers:{'Content-Type':'application/json'}})));
  openWindow.mockImplementation((windowKey, windowTitle, _refresh, options) => {
    const entry = {windowId: 'example-report-window', windowKey, windowTitle, ...options};
    activeWindows.value = [entry]; return entry;
  });
  services.reportStore.getReport.mockResolvedValue({resource: {uri: action.resourceUri, providerIdentity: 'example-publisher', kind: 'published', contentFingerprint: 'closed-example'},
    resourceDefinition: {builderDefinition: {reportBuilder: {predicates: [{id: 'dates', label: 'Date range', kind: 'dateRange', startParamPath: 'from', endParamPath: 'to'}]}}}});
  const onOpenWorkspace = vi.fn();
  function Shell() {
    const [section, setSection] = useState('workspaces'), [destination, setDestination] = useState(''), [entry, setEntry] = useState(null);
    return <div data-primary-section={section}>
      <WorkspaceSidebar section={section} destination={destination} onSectionChange={(next, target = '') => {setSection(next); setDestination(target);}}
        onSectionWindow={setEntry} onOpenWorkspace={onOpenWorkspace}/>
      <main><AppSectionContent window={entry} title="Workspaces"/>
        <div data-testid="retained-chat-lane" style={{display: section === 'chat' ? 'flex' : 'none'}}>Retained conversation</div>
      </main></div>;
  }
  const {container} = render(<Shell/>);
  expect(screen.getByText('Choose a destination from the menu.')).not.toBeNull();
  fireEvent.click(await screen.findByRole('button', {name: 'Example report'}));
  const output = await screen.findByRole('article', {name: 'Example report output'});
  expect(screen.getByRole('button', {name: 'Export PDF'})).not.toBeNull();
  expect(container.firstElementChild.dataset.primarySection).toBe('workspaces');
  expect(screen.getByRole('button', {name: 'Example report'}).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByText('Choose a destination from the menu.')).toBeNull();
  expect(output.closest('.app-section-page')).not.toBeNull();
  expect(output.closest('[data-testid="retained-chat-lane"]')).toBeNull();
  for (let node = output; node; node = node.parentElement) {
    expect(node.hidden).toBe(false); expect(node.getAttribute('aria-hidden')).not.toBe('true'); expect(node.style.display).not.toBe('none');
  }
  expect(openWindow).toHaveBeenCalledWith(action.resourceUri, 'Example report', [], expect.objectContaining({region: 'app.section', parentKey: null, conversationId: undefined, parameters: action.parameters}));
  expect(onOpenWorkspace).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'Filters'}));
  expect((await screen.findByLabelText('Date range from')).value).toBe('2026-01-01');
  expect(screen.getByRole('button', {name: 'Apply'})).not.toBeNull();
  expect(services.reportStore.getReport).toHaveBeenCalledWith({resource: {uri: action.resourceUri}, windowInstance: {windowId: "example-report-window", conversationId: undefined}});
});

it('recovers the current unscoped section destination after a transport snapshot replaces its window', async () => {
  const action = {type: 'window', resourceUri: 'window://example/records', parameters: {mode: 'summary'}};
  const route = JSON.stringify(['examples', 'records']);
  const snapshotEntry = {windowId: 'restored-peer', windowKey: 'window://example/peer', region: 'app.section'};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({workspaceId: 'example', layout: {
    left: {navigation: {presentation: 'sections'}, history: {enabled: false}},
    applications: [{id: 'examples', title: 'Examples', menus: [{id: 'records', title: 'Example records', action}]}],
  }}), {headers: {'Content-Type': 'application/json'}})));
  openWindow.mockImplementation((windowKey, windowTitle, _refresh, options) => {
    const entry = {windowId: `records-${openWindow.mock.calls.length}`, windowKey, windowTitle, ...options};
    activeWindows.value = [...activeWindows.peek(), entry];
    return entry;
  });
  const onSectionWindow = vi.fn();
  function Shell() {
    const [section, setSection] = useState('workspaces');
    const [destination, setDestination] = useState('');
    return <WorkspaceSidebar section={section} destination={destination} onSectionWindow={onSectionWindow}
      onSectionChange={(next, target = '') => {setSection(next); setDestination(target);}}/>;
  }
  const transportReady = () => window.dispatchEvent(new CustomEvent('forge:retry-window-metadata', {
    detail: {reason: 'transport-ready'},
  }));

  render(<Shell/>);
  fireEvent.click(await screen.findByRole('button', {name: 'Example records'}));
  await waitFor(() => expect(openWindow).toHaveBeenCalledTimes(1));
  const [original] = activeWindows.peek();
  expect(onSectionWindow).toHaveBeenLastCalledWith(original, 'Example records', 'workspaces', route, '');

  await act(async () => {
    await Promise.resolve();
    activeWindows.value = [snapshotEntry];
    transportReady();
  });
  await waitFor(() => expect(openWindow).toHaveBeenCalledTimes(2));
  expect(openWindow).toHaveBeenLastCalledWith(action.resourceUri, 'Example records', [], expect.objectContaining({
    region: 'app.section', parentKey: null, parameters: action.parameters,
  }));
  const [peer, recovered] = activeWindows.peek();
  expect(peer).toBe(snapshotEntry);
  expect(recovered.windowId).not.toBe(original.windowId);
  expect(onSectionWindow).toHaveBeenLastCalledWith(recovered, 'Example records', 'workspaces', route, '');

  await act(async () => transportReady());
  expect(openWindow).toHaveBeenCalledTimes(2);
  expect(activeWindows.peek()).toEqual([snapshotEntry, recovered]);

  await act(async () => {
    activeWindows.value = activeWindows.peek().filter(entry => entry.windowId !== recovered.windowId);
    window.dispatchEvent(new CustomEvent('forge:retry-window-metadata'));
  });
  expect(openWindow).toHaveBeenCalledTimes(2);
  expect(activeWindows.peek()).toEqual([snapshotEntry]);
});
