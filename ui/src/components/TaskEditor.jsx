import React, {useId, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Dialog, PortalProvider} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';
import {Container} from 'forge/components';
import {FullScreenPattern} from 'forge/patterns';
import TableToolbar from 'forge/components/table/basic/Toolbar.jsx';
import {useToolbarControlEvents} from 'forge/hooks';
import {registerContainerRenderer} from 'forge/core';
import {invokeRegisteredControlAction} from 'forge/core/ui/controlActions.js';
import {getWorkspaceMetadataSnapshot, subscribeWorkspaceMetadata, resolveWorkspaceBranding} from '../services/workspaceMetadata';
import {resolveBrandLogoSrc} from './menuBarHelpers';

const fieldsIn = container => [...(container.items || []), ...(container.containers || []).flatMap(fieldsIn)];
const presentContainer = (container, errors) => ({
  ...container,
  items: (container.items || []).map(item => ({...item,
    helperText: item.helperText ?? item.properties?.helperText,
    validationError: errors[item.id],
  })),
  containers: (container.containers || []).map(child => presentContainer(child, errors)),
});

// Agently's built-in task composition. Native controls and the original toolbar
// retain their bindings, validation evaluator, readonly state and save lifecycle.
export function TaskEditor({container, context, isActive = true}) {
  useSignals();
  const workspace = useSyncExternalStore(subscribeWorkspaceMetadata, getWorkspaceMetadataSnapshot, getWorkspaceMetadataSnapshot);
  const branding = resolveWorkspaceBranding(workspace);
  const logo = resolveBrandLogoSrc(branding.appIconRef);
  const open = isActive && context.signals.windowForm.value?.automationView === 'editor';
  const items = container.toolbar?.items || [];
  const events = useToolbarControlEvents(context, items);
  const form = context.signals.form.value || {};
  const errors = form.validationErrors || {};
  const title = form.id ? 'Edit Task' : 'New Task';
  const titleId = useId();
  const formRef = useRef(null), patternRef = useRef(null), previousErrors = useRef(0);
  const [portalContainer, setPortalContainer] = useState(null);
  const errorCount = Object.keys(errors).length;
  useLayoutEffect(() => {
    if (open && errorCount > previousErrors.current) {
      const first = formRef.current?.querySelector('[aria-invalid="true"]:not(:disabled)');
      const section = first?.closest('[data-fullscreen-section]');
      if (section) patternRef.current?.focusSection(section.dataset.fullscreenSection, first);
    }
    previousErrors.current = open ? errorCount : 0;
  }, [open, errorCount]);
  const busy = context.signals.control.value?.loading === true;
  const sections = (container.containers || []).map(section => ({
    id: section.id,
    title: section.title,
    errorCount: fieldsIn(section).filter(item => errors[item.id]).length,
    content: <Container container={presentContainer(section, errors)} context={context} isActive={isActive} sizingMode="content"/>,
  }));
  const close = event => events.back?.events?.onClick?.(event);
  const submit = event => {
    event.preventDefault();
    if (!busy && !events.save?.stateEvents?.onReadonly?.()) return events.save?.events?.onClick?.(event);
  };
  return <Dialog isOpen={open} className="forge-fullscreen-dialog agently-task-dialog" aria-labelledby={titleId}
    onClose={busy ? undefined : close} canEscapeKeyClose={!busy} canOutsideClickClose={false}
    transitionDuration={0} shouldReturnFocusOnClose={false}
    onClosed={() => invokeRegisteredControlAction({...context.identity, controlId: 'addNew'}, 'focus')}>
    <PortalProvider portalContainer={portalContainer || undefined}>
      <FullScreenPattern as="form" rootRef={formRef} ref={patternRef} title={title} titleId={titleId}
        aria-label={title} closeLabel={`Close ${title.toLowerCase()}`}
        brand={logo ? <img src={logo} alt={`${branding.appName} logo`}/> : null}
        sections={sections} onClose={close} onSubmit={submit} closeDisabled={busy}
        footer={<TableToolbar context={context} toolbarItems={items} className="agently-task-actions"/>}/>
      <div ref={setPortalContainer} data-fullscreen-portals/>
    </PortalProvider>
  </Dialog>;
}

registerContainerRenderer('task-editor', TaskEditor);
