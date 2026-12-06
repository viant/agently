import React from 'react';
import {Button, Dialog} from 'forge/components';
import './requestLifecycle.css';

export function reviewDecisionError(error) {
  return Number(error?.status) === 403
    ? 'You no longer have access to decide this request. Check your permissions.'
    : 'The decision couldn’t be confirmed. Your edits are kept. Check its status before retrying.';
}

export function ReviewAction({appearance: _appearance, intent, minimal, small, icon, children, ...props}) {
  const variant = intent === 'primary' ? 'primary' : intent === 'danger' ? 'danger' : minimal ? 'ghost' : 'secondary';
  return <Button variant={variant} size={small ? 'compact' : 'default'} icon={icon} {...props}>{children}</Button>;
}

export default function RequestReviewDialog({appearance, busy = false, title, children, className, style, ...props}) {
  const dialogClassName = ['app-request-review-dialog', className].filter(Boolean).join(' ');
  return (
    <Dialog {...props} className={dialogClassName} style={appearance === 'document' ? undefined : style} busy={busy} title={title}>
      {children}
    </Dialog>
  );
}
