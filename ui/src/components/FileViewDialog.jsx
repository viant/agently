import React from 'react';
import {Classes, Tooltip} from '@blueprintjs/core';
import {Dialog, Button, Typography, SoftSkeleton} from 'forge/components';
import {closeFileViewDialog, useFileViewDialogState} from '../utils/dialogBus';
import './dialogInteriors.css';

export default function FileViewDialog() {
  const state = useFileViewDialogState();
  return (
    <Dialog isOpen={state.open} onClose={closeFileViewDialog} title={state.title} className="app-file-view-dialog">
      <div className={`${Classes.DIALOG_BODY} app-document-dialog-body`}>
        {state.uri ? <div className="app-document-toolbar">
          <Typography typeRole="metadata" className="app-document-location" title={state.uri}>{state.uri}</Typography>
          <Tooltip content="Copy file location" position="bottom">
            <Button variant="ghost" size="compact" icon="lucide:copy" hideLabel aria-label="Copy file location"
              onClick={() => {try {navigator.clipboard?.writeText?.(String(state.uri || ''));} catch (_) {}}}/>
          </Tooltip>
        </div> : null}
        <div className="app-document-content">
          {state.loading ? <div className="app-document-loading" role="status"><Typography typeRole="metadata">Loading file…</Typography><SoftSkeleton lines={6} height={14}/></div>
            : <Typography as="pre" typeRole="code" className="app-document-code">{String(state.content || '')}</Typography>}
        </div>
      </div>
      <div className={Classes.DIALOG_FOOTER}><div className={Classes.DIALOG_FOOTER_ACTIONS}>
        <Button variant="ghost" onClick={closeFileViewDialog}>Close</Button>
      </div></div>
    </Dialog>
  );
}
