import React from 'react';
import {Classes} from '@blueprintjs/core';
import {Button, Dialog, Typography} from 'forge/components';
import { closeConfirmDialog, updateConfirmDialog, useConfirmDialogState } from '../utils/dialogBus';

export default function ConfirmDialog() {
  const state = useConfirmDialogState();

  const handleClose = () => {
    if (state.loading) return;
    closeConfirmDialog();
  };

  const handleConfirm = async () => {
    if (state.loading) return;
    updateConfirmDialog({ loading: true });
    try {
      await state.onConfirm?.();
      closeConfirmDialog();
    } catch (_) {
      updateConfirmDialog({ loading: false });
    }
  };

  return (
    <Dialog
      isOpen={state.open}
      onClose={handleClose}
      title={state.title}
      busy={state.loading}
    >
      <div className={Classes.DIALOG_BODY}>
        <Typography as="p" typeRole="body">{state.message}</Typography>
      </div>
      <div className={Classes.DIALOG_FOOTER}>
        <div className={Classes.DIALOG_FOOTER_ACTIONS}>
          <Button variant="ghost" onClick={handleClose} disabled={state.loading}>
            {state.cancelText}
          </Button>
          <Button variant={state.intent === 'danger' ? 'danger' : 'primary'} onClick={handleConfirm} loading={state.loading} disabled={state.loading}>
            {state.loading ? (state.loadingText || state.confirmText) : state.confirmText}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
