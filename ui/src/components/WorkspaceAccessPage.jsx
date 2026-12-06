import React from 'react';
import {Spinner} from '@blueprintjs/core';
import {Button, Icon, Typography} from 'forge/components';
import logo from '../viant-logo.svg';
import './workspaceAccessPage.css';

export default function WorkspaceAccessPage({title, description, note, error, busy, actionLabel, onAction}) {
  return <main className="app-workspace-access">
    <header className="app-workspace-access__brand">
      <img src={logo} alt="Viant" />
    </header>
    <div className="app-workspace-access__stage">
      <section className="app-workspace-access__content" aria-labelledby="workspace-access-title">
        {busy || error ? <div className="app-workspace-access__icon" aria-hidden="true">
          {busy ? <Spinner size={22} /> : <Icon name="lucide:shield-alert" />}
        </div> : null}
        <Typography as="h1" typeRole="display" id="workspace-access-title">{title}</Typography>
        <Typography as="p" typeRole="body" className="app-workspace-access__description">{description}</Typography>
        {actionLabel ? <Button type="button" variant="primary" className="app-workspace-access__action" onClick={onAction}>
          {actionLabel}<Icon name="lucide:arrow-right" />
        </Button> : null}
        {note ? <Typography as="p" typeRole="small" className="app-workspace-access__note" role={busy ? 'status' : undefined}>{note}</Typography> : null}
        {error ? <Typography as="p" typeRole="small" className="app-workspace-access__detail" role="alert">{error}</Typography> : null}
      </section>
    </div>
  </main>;
}
