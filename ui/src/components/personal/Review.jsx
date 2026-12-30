import React, {useEffect, useState} from 'react';
import {Button, Typography} from 'forge/components';
import {reviewDecisionError} from '../RequestReviewDialog';
import {flow, documentText, errorText} from './api';
import {parseSlides, downloadSlides} from './presentation';
import './workspace.css';

export function Slides({deck}) {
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
              <Typography typeRole="label">0{j + 1}</Typography>
              {point}
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// The completed assignment is the decision record. A business-state label
// alone is never evidence of acceptance for an editable workflow.
export function AcceptedDeck({run, decision, preview}) {
  const [deck, setDeck] = useState(preview);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const accepted = run.status === 'completed' && run.businessState === 'deck_accepted';
  const pinned = decision?.references?.find((ref) => ref.port === 'slides');
  const verified =
    accepted &&
    decision?.outcome === 'approve' &&
    decision.runId === run.id &&
    pinned &&
    !decision.reviewIncomplete &&
    run.references?.some(
      (ref) =>
        ref.port === 'slides' &&
        ref.target === pinned.target &&
        ref.fingerprint === pinned.fingerprint &&
        ref.revision === pinned.revision
    );
  useEffect(() => {
    let live = true;
    if (verified && !preview)
      documentText(decision, 'slides')
        .then(parseSlides)
        .then((result) => {
          if (live) setDeck(result);
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [decision, verified, preview]);
  if (!accepted) return null;
  if (!verified)
    return (
      <div role="status">
        Open the completed slide approval in My Tasks to download the reviewed presentation.
      </div>
    );
  async function download() {
    setBusy(true);
    setError('');
    try {
      const updated = await flow('get_assignment', {id: decision.id});
      if (
        updated.status !== 'completed' ||
        updated.outcome !== 'approve' ||
        updated.reviewIncomplete ||
        !updated.references?.some(
          (r) =>
            r.port === 'slides' &&
            r.target === pinned.target &&
            r.revision === pinned.revision &&
            r.fingerprint === pinned.fingerprint
        )
      ) {
        throw new Error('The accepted presentation is unavailable.');
      }
      await downloadSlides(deck);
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
          Presentation accepted
        </Typography>
        <Button variant="primary" icon="lucide:download" disabled={!deck || busy} onClick={download}>
          Download PowerPoint
        </Button>
      </div>
      {error && <div role="alert">{error}</div>}
      {deck && <Slides deck={deck} />}
    </section>
  );
}

export function Review({taskID, onDecision, onContinue}) {
  const [review, setReview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    setReview(null);
    setError('');
    async function read() {
      const task = await flow('get_assignment', {id: taskID});
      const ref = task.references?.[0];
      if (task.reviewIncomplete || task.references?.length !== 1)
        throw new Error('The complete review material is unavailable.');
      const text = await documentText(task, ref.port);
      let deck, invalid;
      if (ref.port === 'slides') {
        try {
          deck = parseSlides(text);
        } catch (e) {
          invalid = e.message;
        }
      }
      const run =
        task.status === 'completed' && task.outcome === 'approve' && ref.port === 'slides'
          ? await flow('get_run', {id: task.runId})
          : null;
      if (live) setReview({task, text, deck, invalid, port: ref.port, run});
    }
    read().catch((e) => {
      if (live) setError(errorText(e));
    });
    return () => {
      live = false;
    };
  }, [taskID]);
  if (!review || review.task.id !== taskID)
    return <div role={error ? 'alert' : 'status'}>{error || 'Opening review…'}</div>;
  const {task, text, deck, invalid, port, run} = review;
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
  const approve =
    port === 'slides'
      ? 'Accept slides'
      : port === 'outline'
      ? 'Approve outline'
      : 'Approve and send to Coder';
  return (
    <section className="pw-stack pw-review">
      <Typography typeRole="section" as="h3">
        {task.step}
      </Typography>
      {run?.businessState === 'deck_accepted' ? (
        <AcceptedDeck run={run} preview={deck} decision={task} />
      ) : deck ? (
        <Slides deck={deck} />
      ) : (
        <div className="pw-document">{text}</div>
      )}
      {(invalid || error) && <div role="alert">{invalid || error}</div>}
      {task.status === 'active' ? (
        <div className="pw-actions">
          {['reject', 'request_changes', 'approve']
            .filter((key) => task.outcomes.includes(key))
            .map((key) => (
              <Button
                key={key}
                disabled={busy || (!!invalid && key === 'approve')}
                variant={key === 'approve' ? 'primary' : 'secondary'}
                onClick={() => decide(key)}
              >
                {key === 'approve' ? approve : key === 'reject' ? 'Reject' : 'Request changes'}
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
