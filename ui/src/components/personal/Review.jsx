import React, {useEffect, useState} from 'react';
import {Button, Typography} from 'forge/components';
import {reviewDecisionError} from '../RequestReviewDialog';
import {flow, documentText, errorText} from './api';
import {parseSlides, downloadSlides} from './presentation';
import {WorkflowPresentationContext} from './workflowPresentation';
import './workspace.css';

function Slides({value: deck}) {
  return (
    <div className="pw-slides">
      {deck.slides.map((slide, i) => (
        <section key={i} aria-label={'Slide ' + (i + 1)} className="pw-slide">
          <div className="pw-row">
            <Typography typeRole="label">{deck.title}</Typography>
            <Typography typeRole="metadata">
              {i + 1} / {deck.slides.length}
            </Typography>
          </div>
          <Typography as="h3" typeRole="heading">
            {slide.title}
          </Typography>
          {slide.points.map((point, j) => (
            <div key={j} className="pw-point">
              <Typography typeRole="label">{String(j + 1).padStart(2, '0')}</Typography>
              {point}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

function TextDocument({value}) {
  return <div className="pw-document">{value}</div>;
}

// Keep executable capabilities local. Metadata may only select a compatible
// renderer and exporter. An unavailable selection never falls back to approval.
const renderers = new Map([
  ['text', {View: TextDocument, parse: (text) => text, exporters: new Map()}],
  ['slides', {View: Slides, parse: parseSlides, exporters: new Map([['pptx', downloadSlides]])}],
]);

function matchReference(record, ref) {
  return (
    !record?.reviewIncomplete &&
    !!ref?.target &&
    !!ref.revision &&
    !!ref.fingerprint &&
    record?.references?.some(
      (r) =>
        r.port === ref.port &&
        r.target === ref.target &&
        r.revision === ref.revision &&
        r.fingerprint === ref.fingerprint
    )
  );
}

export function AcceptedOutput({run, decision, preview, rule}) {
  const [loaded, setLoaded] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const renderer = renderers.get(rule?.renderer);
  const output = rule?.export;
  const download = renderer?.exporters.get(output?.format);
  const pinned = decision?.references?.[0];
  const complete = output && run.status === 'completed' && run.businessState === output.state;
  const verified =
    complete &&
    download &&
    decision?.status === 'completed' &&
    !!decision.id &&
    decision.outcome === 'approve' &&
    decision.runId === run.id &&
    decision.references?.length === 1 &&
    pinned?.port === rule.port &&
    !decision.reviewIncomplete &&
    matchReference(run, pinned);
  const value = preview ?? (loaded?.ref === pinned ? loaded?.value : null);
  useEffect(() => {
    let live = true;
    if (verified && preview == null)
      documentText(decision, rule.port)
        .then(renderer.parse)
        .then((result) => {
          if (live) setLoaded({ref: pinned, value: result});
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [verified, decision, preview, renderer, pinned, rule?.port]);
  if (!complete) return null;
  if (!download) return <div role="alert">The selected export format is unavailable.</div>;
  if (!verified)
    return (
      <div role="status">Open the completed approval in My Tasks to download the reviewed document.</div>
    );
  async function save() {
    setBusy(true);
    setError('');
    try {
      const updated = await flow('get_assignment', {id: decision.id});
      if (
        updated.id !== decision.id ||
        updated.runId !== run.id ||
        updated.status !== 'completed' ||
        updated.outcome !== 'approve' ||
        updated.references?.length !== 1 ||
        !matchReference(updated, pinned)
      )
        throw new Error('The accepted document is unavailable.');
      await download(value);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="pw-stack">
      <div className="pw-row">
        <Typography as="h3" typeRole="section">
          {output.title || 'Document accepted'}
        </Typography>
        <Button variant="primary" icon="lucide:download" disabled={!value || busy} onClick={save}>
          {output.label || 'Download'}
        </Button>
      </div>
      {error && <div role="alert">{error}</div>}
      {value && <renderer.View value={value} />}
    </section>
  );
}

export function Review({taskID, onDecision, onContinue}) {
  const policy = React.useContext(WorkflowPresentationContext);
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setReview(null);
    setError('');
    setBusy(false);
    async function read() {
      const task = await flow('get_assignment', {id: taskID});
      if (task.id !== taskID || !task.runId || task.reviewIncomplete || task.references?.length !== 1)
        throw new Error('The complete review material is unavailable.');
      const ref = task.references[0];
      const rule = policy.reviews.get(ref.port);
      if (!rule) throw new Error('This workspace has no review configured for the document.');
      const renderer = renderers.get(rule.renderer);
      if (task.status === 'active' && !rule.actions.some((action) => task.outcomes?.includes(action.outcome)))
        throw new Error('No configured action is available for this review.');
      if (!renderer || (rule.export && !renderer.exporters.has(rule.export.format)))
        throw new Error('The selected review or export format is unavailable.');
      const text = await documentText(task, rule.port);
      let value, invalid;
      try {
        value = renderer.parse(text);
      } catch (e) {
        invalid = errorText(e);
      }
      const run =
        task.status === 'completed' && task.outcome === 'approve' && rule.export && !invalid
          ? await flow('get_run', {id: task.runId})
          : null;
      if (live) setReview({task, text, value, invalid, rule, renderer, run, policy});
    }
    read().catch((e) => {
      if (live) setError(errorText(e));
    });
    return () => {
      live = false;
    };
  }, [taskID, policy]);
  if (review?.task.id !== taskID || review?.policy !== policy)
    return <div role={error ? 'alert' : 'status'}>{error || 'Opening review…'}</div>;
  const {task, text, value, invalid, rule, renderer, run} = review;
  async function decide(outcome) {
    if (busy || !task.outcomes?.includes(outcome)) return;
    setBusy(true);
    setError('');
    try {
      const receipt = await flow('respond', {
        taskId: task.id,
        reviewHash: task.reviewHash,
        expectedStepVersion: task.stepVersion,
        key: task.id + '-' + outcome,
        outcome,
      });
      if (
        receipt.taskId !== task.id ||
        receipt.runId !== task.runId ||
        receipt.outcome !== outcome ||
        receipt.reviewedVersion !== task.stepVersion
      )
        throw new Error('Decision could not be confirmed.');
      onDecision?.(task.runId, {...task, outcome, status: 'completed'});
    } catch (e) {
      setError(reviewDecisionError(e));
      setBusy(false);
    }
  }
  return (
    <section className="pw-stack pw-review">
      <Typography typeRole="section" as="h3">
        {task.step}
      </Typography>
      {invalid ? (
        <TextDocument value={text} />
      ) : run && run.businessState === rule.export.state ? (
        <AcceptedOutput run={run} decision={task} preview={value} rule={rule} />
      ) : (
        <renderer.View value={value} />
      )}
      {(invalid || error) && <div role="alert">{invalid || error}</div>}
      {task.status === 'active' ? (
        <div className="pw-actions">
          {rule.actions
            .filter(({outcome}) => task.outcomes?.includes(outcome))
            .map(({outcome, label}) => (
              <Button
                key={outcome}
                disabled={busy || (!!invalid && outcome === 'approve')}
                variant={outcome === 'approve' ? 'primary' : 'secondary'}
                onClick={() => decide(outcome)}
              >
                {label}
              </Button>
            ))}
        </div>
      ) : (
        <div className="pw-row">
          <Typography typeRole="label">{task.outcome?.replaceAll('_', ' ') || task.status}</Typography>
          {onContinue && (
            <Button variant="secondary" onClick={() => onContinue(task.runId)}>
              Open run
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
