import React, {useId, useLayoutEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Dialog, PortalProvider} from '@blueprintjs/core';
import {useSignals} from '@preact/signals-react/runtime';
import {Container} from 'forge/components';
import {FullScreenPattern} from 'forge/patterns';
import TableToolbar from 'forge/components/table/basic/Toolbar.jsx';
import {useToolbarControlEvents} from 'forge/hooks';
import {registerContainerRenderer} from 'forge/core';
import {invokeRegisteredControlAction, isLiveControlVisible} from 'forge/core/ui/controlActions.js';
import {getWorkspaceMetadataSnapshot, subscribeWorkspaceMetadata, resolveWorkspaceBranding} from '../services/workspaceMetadata';
import {resolveBrandLogoSrc} from './menuBarHelpers';

const saveSelector = '.agently-task-actions button.agently-task-save';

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
  const formRef = useRef(null), patternRef = useRef(null);
  const previousFocus = useRef({errorCount: 0, saveAttempts: 0});
  const [portalContainer, setPortalContainer] = useState(null);
  const [saveAttempts, setSaveAttempts] = useState(0);
  const errorCount = Object.keys(errors).length;
  useLayoutEffect(() => {
    const previous = previousFocus.current;
    if (open && errorCount && (errorCount > previous.errorCount || saveAttempts !== previous.saveAttempts)) {
      const invalid = formRef.current?.querySelectorAll('[aria-invalid="true"]:not(:disabled):not([readonly])') || [];
      const first = Array.from(invalid).find(field =>
        field.getAttribute('aria-describedby')?.split(/\s+/).some(id =>
          field.ownerDocument.getElementById(id)?.dataset.forgePart === 'validation-message'));
      const section = first?.closest('[data-fullscreen-section]');
      if (section) patternRef.current?.focusSection(section.dataset.fullscreenSection, first);
    }
    previousFocus.current = {errorCount: open ? errorCount : 0, saveAttempts};
  }, [open, errorCount, saveAttempts]);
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
    // Keep native form submission on the same visible, enabled toolbar action.
    const button = formRef.current?.querySelector(saveSelector);
    if (!busy && isLiveControlVisible(button)) button.click();
  };
  const handleSaveClick = event => {
    const button = event.target.closest?.(saveSelector);
    if (button && !button.disabled) setSaveAttempts(attempts => attempts + 1);
  };
  return <Dialog isOpen={open} className="forge-fullscreen-dialog agently-task-dialog" aria-labelledby={titleId}
    onClose={busy ? undefined : close} canEscapeKeyClose={!busy} canOutsideClickClose={false}
    transitionDuration={0} shouldReturnFocusOnClose={false}
    onClosed={() => invokeRegisteredControlAction({...context.identity, controlId: 'addNew'}, 'focus')}>
    <PortalProvider portalContainer={portalContainer || undefined}>
      <FullScreenPattern as="form" rootRef={formRef} ref={patternRef} title={title} titleId={titleId}
        aria-label={title} closeLabel={`Close ${title.toLowerCase()}`}
        brand={logo ? <img src={logo} alt={`${branding.appName} logo`}/> : null}
        sections={sections} onClose={close} onSubmit={submit} onClickCapture={handleSaveClick} noValidate closeDisabled={busy}
        footer={<TableToolbar context={context} toolbarItems={items} className="agently-task-actions"/>}/>
      <div ref={setPortalContainer} data-fullscreen-portals/>
    </PortalProvider>
  </Dialog>;
}

registerContainerRenderer('task-editor', TaskEditor);
