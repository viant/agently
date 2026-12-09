import React, {useEffect, useId, useState} from 'react';
import {useSignals} from '@preact/signals-react/runtime';
import {WindowManager} from 'forge/components';
import {activeWindows, addWindow, removeWindow, selectedTabId, selectedWindowId, registerContainerRenderer, useSetting} from 'forge/core';
import {resolveStateAdapter} from 'forge/runtime/binding';
import WorkspaceWindowContent from './WorkspaceWindowContent.jsx';
import {reopenReportWindow} from '../services/reportWindowRecovery.js';
import {createStandaloneScopeId, scopeWindows, disposeStandaloneScope, closeStandaloneBranch} from './mcpApps/standaloneWindowScope.js';
import './EmbeddedReport.css';

const store = {activeWindows, addWindow, removeWindow, selectedTabId, selectedWindowId};
const currentFocus = () => ({selectedTabId: selectedTabId.peek(), selectedWindowId: selectedWindowId.peek()});
function restoreFocus(focus) {
  for (const [name, id] of Object.entries(focus)) {
    if (activeWindows.peek().some(window => window.windowId === id)) store[name].value = id;
  }
}

// A host composition of the native window lifecycle, not another report loader.
// The producer supplies the original launch descriptor through a native binding;
// ReportWindow retains resource admission, filters, execution, recovery and export.
export function EmbeddedReport({container, context, isActive = true}) {
  useSignals();
  const {services = {}} = useSetting();
  const selection = resolveStateAdapter(container.scope || 'windowForm')?.(context, container)?.get();
  const selectionKey = JSON.stringify(selection || null);
  const parentId = context?.identity?.windowId || context?.windowState?.windowId;
  const instanceId = useId();
  const [mountedScope, setMountedScope] = useState(null);

  useEffect(() => {
    if (!selection?.windowKey) {setMountedScope(null); return;}
    const scopeId = createStandaloneScopeId(`embedded-report:${instanceId}`);
    const focus = currentFocus();
    const entry = addWindow(selection.windowTitle || selection.windowKey, parentId,
      selection.windowKey, null, true, structuredClone(selection.parameters || {}), {
        windowScopeId: scopeId,
        resourceRef: selection.resourceRef,
        providerIdentity: selection.providerIdentity,
        linkedRevision: selection.linkedRevision,
        conversationId: selection.conversationId,
      });
    const unbind = services.applicationScope?.bindWindow?.(entry.windowId, parentId);
    // The embedded viewer is not a new top-level destination.
    restoreFocus(focus);
    setMountedScope({scopeId, selectionKey, selectedId: entry.windowId});
    return () => {
      const owned = new Set(scopeWindows(activeWindows.peek(), scopeId).map(window => window.windowId));
      const restore = Object.fromEntries(Object.entries(focus).filter(([name]) => owned.has(store[name].peek())));
      disposeStandaloneScope(store, scopeId, restore);
      unbind?.();
    };
  }, [instanceId, parentId, selectionKey, services.applicationScope]);

  const scopeId = mountedScope?.selectionKey === selectionKey ? mountedScope.scopeId : null;
  const select = selectedId => setMountedScope(previous => previous?.scopeId === scopeId ? {...previous, selectedId} : previous);
  const reopen = entry => {
    const focus = currentFocus();
    const next = reopenReportWindow(entry);
    select(next.windowId);
    restoreFocus(focus);
    return next;
  };
  if (!scopeId) return null;
  return <section className="app-embedded-report" aria-label={selection.windowTitle || container.title || 'Report'}
    hidden={!isActive} aria-hidden={!isActive} inert={!isActive ? '' : undefined}>
    <WindowManager includeHosted windowFilter={entry => entry.windowScopeId === scopeId}
      onCloseWindow={id => closeStandaloneBranch(store, scopeId, id)}
      workspaceRuntime={{tabVisibility: 'never', selectedId: mountedScope.selectedId, onSelect: select}}
      renderWindowContent={({window, isInTab}) => <WorkspaceWindowContent window={window} isInTab={isInTab} onReopen={reopen}/>}/>
  </section>;
}

registerContainerRenderer('host.report', EmbeddedReport);
