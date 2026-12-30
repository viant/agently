import React, {useMemo, useState} from 'react';
import {WorkflowBuilder} from 'fluxor-ui';
import 'fluxor-ui/styles.css';
import {Button, Typography} from 'forge/components';
import {TextArea} from '@blueprintjs/core';

export default function WorkflowDiagram({text, onChange, busy}) {
  const [source, setSource] = useState(false);
  const doc = useMemo(() => {
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  }, [text]);
  return (
    <section aria-label="Edit workflow" className="pw-stack">
      <div className="pw-row">
        <Typography typeRole="section" as="h3">
          Workflow steps
        </Typography>
        <Button variant="secondary" disabled={busy} onClick={() => setSource(!source)}>
          {source ? 'Show diagram' : 'Edit JSON'}
        </Button>
      </div>
      <Typography as="p" typeRole="small">
        Choose a step to edit its inputs, agent or transitions. Local workflows support text and document
        outputs, owner reviews, and terminal steps.
      </Typography>
      {source ? (
        <TextArea
          fill
          rows={20}
          aria-label="Workflow definition"
          value={text}
          disabled={busy}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : doc?.steps && doc.tasks ? (
        <WorkflowBuilder
          definition={doc}
          readOnly={busy}
          onChange={(next) => onChange(JSON.stringify(next, null, 2))}
        />
      ) : (
        <div role="alert">Check the definition in Edit JSON before opening the diagram.</div>
      )}
    </section>
  );
}
