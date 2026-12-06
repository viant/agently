import React from 'react';
import {Classes, Tooltip, Tabs, Tab, TabsExpander} from '@blueprintjs/core';
import {Dialog, Button, Typography, SoftSkeleton} from 'forge/components';
import {closeCodeDiffDialog, useCodeDiffDialogState} from '../utils/dialogBus';
import './dialogInteriors.css';

export function hasPreviousDiffVersion(state = {}) {
  return !!(state?.hasPrev && (state?.prevUri || (state?.prev && String(state.prev).length > 0)));
}

export function resolveCodeDiffContent(state = {}, mode = 'current') {
  if (mode === 'diff') return state?.diff || '';
  if (mode === 'prev') return state?.prev || '';
  return state?.current || '';
}

export function normalizeCodeDiffMode(mode = 'current', state = {}) {
  const tabs = resolveCodeDiffTabs(state);
  return tabs.includes(mode) ? mode : (tabs[0] || 'current');
}

export function resolveCodeDiffTabs(state = {}) {
  const requested = Array.isArray(state?.modes) && state.modes.length
    ? state.modes.map((mode) => String(mode || '').trim().toLowerCase())
    : ['current', 'prev', 'diff'];
  return [...new Set(requested)].filter((mode) => (
    ['current', 'diff'].includes(mode) || (mode === 'prev' && hasPreviousDiffVersion(state))
  ));
}

function DiffView({text = ''}) {
  return <Typography as="pre" typeRole="code" className="app-document-code app-document-diff">
    {String(text || '').split(/\r?\n/).map((line,index) => <span key={index}
      className={line.startsWith('+') ? 'is-added' : line.startsWith('-') ? 'is-removed' : line.startsWith('@@') ? 'is-context' : undefined}>{line || ' '}</span>)}
  </Typography>;
}

export default function CodeDiffDialog() {
  const [mode,setMode] = React.useState('current');
  const state = useCodeDiffDialogState();
  const tabsId = React.useId();
  React.useEffect(() => {
    if (state.open) setMode(normalizeCodeDiffMode(state.defaultMode || 'current',state));
  },[state.open,state.defaultMode]);
  const resolvedMode = normalizeCodeDiffMode(mode,state);
  React.useEffect(() => {if (resolvedMode !== mode) setMode(resolvedMode);},[mode,resolvedMode]);
  const labels = {current:'Current',prev:'Previous',diff:'Changes'};
  const tabs = resolveCodeDiffTabs(state);
  const reading = tab => (
    <div className="app-document-reading" tabIndex={0}>
      {state.loading ? <div className="app-document-loading" role="status"><Typography typeRole="metadata">Loading code…</Typography><SoftSkeleton lines={6} height={14}/></div>
        : tab === 'diff' ? <DiffView text={resolveCodeDiffContent(state,tab)}/>
        : <Typography as="pre" typeRole="code" className="app-document-code">{String(resolveCodeDiffContent(state,tab) || '')}</Typography>}
    </div>
  );
  const locationActions = state.currentUri ? <div className="app-document-location-actions">
          <Typography typeRole="metadata" className="app-document-location" title={state.currentUri}>{state.currentUri}</Typography>
          <Tooltip content="Copy file location" position="bottom"><Button variant="ghost" size="compact" icon="lucide:copy" hideLabel aria-label="Copy file location"
            onClick={() => {try {navigator.clipboard?.writeText?.(String(state.currentUri || ''));} catch (_) {}}}/></Tooltip>
        </div> : null;
  return <Dialog isOpen={state.open} onClose={closeCodeDiffDialog} title={state.title} className="app-code-comparison-dialog">
    <div className={`${Classes.DIALOG_BODY} app-document-dialog-body`}>
      {tabs.length ? <Tabs id={tabsId} selectedTabId={resolvedMode} onChange={setMode} animate={false} renderActiveTabPanelOnly
        className="forge-form-panel-tabs forge-form-panel-tabs--contained app-code-comparison-tabs">
        {tabs.map(tab => <Tab key={tab} id={tab} title={labels[tab]} panelClassName="app-document-content"
          panel={reading(tab)}/>)}
        {state.currentUri ? <TabsExpander/> : null}
        {locationActions}
      </Tabs> : <>{locationActions ? <div className="app-document-toolbar">{locationActions}</div> : null}<div className="app-document-content">{reading(resolvedMode)}</div></>}
    </div>
    <div className={Classes.DIALOG_FOOTER}><div className={Classes.DIALOG_FOOTER_ACTIONS}><Button variant="ghost" onClick={closeCodeDiffDialog}>Close</Button></div></div>
  </Dialog>;
}
