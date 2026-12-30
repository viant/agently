import React, {useEffect, useId, useRef, useState} from 'react';
import {Button, Icon, SelectControl, Typography} from 'forge/components';
import {FormGroup, InputGroup, TextArea, FileInput} from '@blueprintjs/core';
import {registerContainerRenderer} from 'forge/core';
import {requestNewConversationInMainWindow} from '../../services/conversationWindow';
import {resource, flow, documentText, errorText} from './api';
import {WorkflowPresentationContext} from './workflowPresentation';
import {AcceptedOutput, Review} from './Review';
import './workspace.css';

const WorkflowDiagram = React.lazy(() => import('./WorkflowDiagram'));
const labels = {playbook: 'Agent', workflow: 'workflow', skill: 'skill'};
const stateName = (r, policy) =>
  policy.states.get(r.businessState)?.label || r.businessState?.replaceAll('_', ' ') || r.status;
const typeName = (uri) =>
  uri?.startsWith('workflow://users/')
    ? 'Personal workflow'
    : (uri?.split('/').pop() || 'Workflow').replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());
const Err = ({text}) => (text ? <div role="alert">{text}</div> : null);
const Muted = ({children}) => (
  <Typography as="div" typeRole="small" className="pw-muted">
    {children}
  </Typography>
);
const action = (text, fn, primary = false) => (
  <Button variant={primary ? 'primary' : 'secondary'} onClick={fn}>
    {text}
  </Button>
);

function Pages({stack, go, next}) {
  if (!next && !stack.length) return null;
  return (
    <div className="pw-actions">
      <Button disabled={!stack.length} variant="secondary" onClick={() => go(stack.slice(0, -1))}>
        Previous
      </Button>
      <Button disabled={!next} variant="secondary" onClick={() => go([...stack, next])}>
        Next
      </Button>
    </div>
  );
}

function StatusList({tasks = false, active = false, onOpen, names = {}}) {
  const policy = React.useContext(WorkflowPresentationContext);
  const [status, setStatus] = useState(tasks ? 'active' : active ? 'waiting' : '');
  const [stack, go] = useState([]);
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [refresh, update] = useState(0);
  useEffect(() => {
    let live = true;
    setPage(null);
    setError('');
    flow(tasks ? 'list_assignments' : 'list_runs', {status, cursor: stack.at(-1) || '', pageSize: 8})
      .then((r) => {
        if (live) setPage(r);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [status, stack, tasks, refresh]);
  const options = tasks
    ? {active: 'Pending', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired'}
    : {
        '': 'All runs',
        running: 'Running',
        waiting: 'Waiting',
        completed: 'Completed',
        cancelled: 'Cancelled',
        failed: 'Failed',
      };
  const rows = tasks ? page?.tasks : page?.runs;
  return (
    <section className="pw-stack">
      <div className="pw-row">
        <Typography as="h3" typeRole="section">
          {tasks ? 'Review queue' : active ? 'Waiting workflows' : 'Run history'}
        </Typography>
        <div className="pw-actions">
          {!active && (
            <SelectControl
              aria-label={tasks ? 'Task status' : 'Run status'}
              value={status}
              onChange={(e) => {
                go([]);
                setStatus(e.target.value);
              }}
            >
              {Object.entries(options).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </SelectControl>
          )}
          <Button variant="secondary" icon="lucide:refresh-cw" onClick={() => update((i) => i + 1)}>
            Refresh
          </Button>
        </div>
      </div>
      <Err text={error} />
      {!page && !error && <div role="status">Loading…</div>}
      {page && !rows?.length && (
        <Muted>No {tasks ? options[status].toLowerCase() + ' tasks' : 'matching runs'}.</Muted>
      )}
      {rows?.length > 0 && (
        <div className="pw-list">
          {rows.map((r) => (
            <div key={r.id} className="pw-row">
              <div>
                <Typography typeRole="label">{tasks ? r.step : names[r.uri] || typeName(r.uri)}</Typography>
                <Muted>
                  {tasks ? options[r.status] : stateName(r, policy)} ·{' '}
                  {(r.openedAt || r.createdAt)?.slice(0, 19)} UTC
                </Muted>
              </div>
              {action(
                tasks && status === 'active' ? 'Review' : 'Open',
                () => onOpen(r.id, names[r.uri]),
                tasks && status === 'active'
              )}
            </div>
          ))}
        </div>
      )}
      <Pages stack={stack} go={go} next={page?.nextCursor} />
    </section>
  );
}

function Run({id, initialDecision, title}) {
  const policy = React.useContext(WorkflowPresentationContext);
  const [decision, record] = useState(initialDecision);
  const [run, setRun] = useState();
  const [task, setTask] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [refresh, update] = useState(0);
  useEffect(() => {
    let live = true,
      timer,
      attempt = 0;
    setError('');
    setTask('');
    setRun(null);
    setResult('');
    async function tick() {
      try {
        const r = await flow('get_run', {id});
        if (!live) return;
        setRun(r);
        const state = policy.states.get(r.businessState);
        if (r.status === 'completed') {
          if (state?.result && r.references?.some((ref) => ref.port === state.result)) {
            const text = await documentText(r, state.result);
            if (live) setResult(text);
          }
          return;
        }
        if (r.status === 'failed' || r.status === 'cancelled') return;
        if (state?.review) {
          let cursor = '';
          do {
            const batch = await flow('list_assignments', {status: 'active', pageSize: 50, cursor});
            if (!live) return;
            const found = batch.tasks?.find(
              (t) => t.runId === id && (!r.currentVisit?.visitId || r.currentVisit.visitId === t.visitId)
            );
            if (found) {
              setTask(found.id);
              return;
            }
            cursor = batch.nextCursor;
          } while (cursor);
        }
        if (++attempt < 60) timer = setTimeout(tick, Math.min(5000, attempt * 1100));
        else setError('The run is still in progress. Refresh for its latest state.');
      } catch (e) {
        if (live) setError(errorText(e));
      }
    }
    tick();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, refresh, policy]);
  const reload = () => update((i) => i + 1);
  return (
    <section className="pw-stack">
      <div className="pw-row">
        <div>
          <Typography typeRole="section" as="h3">
            {run ? title || typeName(run.uri) : 'Opening workflow…'}
          </Typography>
          <div role="status">{run && stateName(run, policy)}</div>
        </div>
        {action('Refresh', reload)}
      </div>
      <Err text={error} />
      {run?.status === 'failed' && (
        <Err text="The workflow failed. Check the agent conversation for details." />
      )}
      {task && (
        <Review
          key={task}
          taskID={task}
          onDecision={(_, value) => {
            record(value);
            reload();
          }}
        />
      )}
      {run && (
        <AcceptedOutput
          key={run.id}
          run={run}
          decision={decision}
          rule={
            decision
              ? policy.reviews.get(decision.references?.[0]?.port)
              : policy.exportsByState.get(run.businessState)
          }
        />
      )}
      {result && <div className="pw-document">{result}</div>}
    </section>
  );
}

function RunForm({item, onStarted}) {
  const uid = useId();
  const [inputs, setInputs] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [filename, setFilename] = useState('');
  const sequence = useRef(0);
  const submission = useRef(null);
  const [keys, setKeys] = useState(null);
  useEffect(() => {
    let live = true;
    resource({action: 'get', uri: item.uri})
      .then(({definition, source}) => {
        const required = [
          ...new Set(Object.values(definition.steps).flatMap((s) => Object.values(s.inputs || {}))),
        ];
        if (!live) return;
        const template = source?.uri && item.templates?.find((row) => row.properties?.uri === source.uri);
        const defaults = item.inputs || template?.properties?.inputs || {};
        const supplied = Object.fromEntries(
          required.filter((k) => Object.hasOwn(defaults, k)).map((k) => [k, defaults[k]])
        );
        setInputs(supplied);
        setKeys(required.filter((k) => !Object.hasOwn(supplied, k)));
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
      sequence.current++;
    };
  }, [item]);
  const set = (key, v) => {
    submission.current = null;
    setInputs((r) => ({...r, [key]: v}));
  };
  async function upload(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const ticket = ++sequence.current;
    setReading(true);
    setError('');
    setFilename('');
    set('document', '');
    try {
      if (!/\.(txt|md)$/i.test(file.name) || file.size > 64000)
        throw new Error('Choose a UTF-8 .txt or .md file under 64 KB.');
      const text = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
      if (text.includes(String.fromCharCode(0)) || !text.trim())
        throw new Error('Choose a nonempty text document.');
      if (ticket === sequence.current) {
        set('document', text);
        setFilename(file.name);
      }
    } catch (e) {
      if (ticket === sequence.current) setError(errorText(e));
    } finally {
      if (ticket === sequence.current) setReading(false);
    }
  }
  async function start() {
    if (busy || reading || !keys) return;
    if (keys.some((k) => !String(Object.hasOwn(inputs, k) ? inputs[k] : '').trim()))
      return setError('Complete all the fields before starting.');
    setBusy(true);
    setError('');
    submission.current ??= crypto.randomUUID();
    try {
      const result = await flow('start', {uri: item.uri, key: submission.current, inputs});
      if (!result.id) throw new Error('No run ID was returned. Check run history.');
      onStarted(result.id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <section className="pw-stack">
      <Typography as="h3" typeRole="heading">
        {item.title}
      </Typography>
      {item.steps && (
        <div className="pw-steps">
          {item.steps.map((name, i) => (
            <span key={i}>
              {i + 1} · {name}
            </span>
          ))}
        </div>
      )}
      {keys?.includes('document') && (
        <Muted>
          Use a UTF-8 .txt or .md file up to 64 KB, or paste the text below. The configured models will
          receive the text.
        </Muted>
      )}
      {keys?.map((k) => (
        <FormGroup
          key={k}
          label={
            {document: 'Source document', brief: 'Audience and presentation goals', idea: 'Feature idea'}[
              k
            ] || k
          }
          labelFor={uid + '-' + k}
        >
          {k === 'document' && (
            <FileInput
              text={filename || 'Choose a text or Markdown file'}
              inputProps={{
                accept: '.txt,.md,text/plain,text/markdown',
                'aria-label': 'Upload source document',
              }}
              fill
              disabled={busy}
              onInputChange={upload}
            />
          )}
          <TextArea
            fill
            id={uid + '-' + k}
            value={Object.hasOwn(inputs, k) ? inputs[k] : ''}
            disabled={busy || reading}
            rows={k === 'document' ? 7 : 3}
            maxLength={64000}
            placeholder={
              k === 'document'
                ? 'Or paste your source text here'
                : k === 'brief'
                ? 'Who is this for? What should they learn?'
                : ''
            }
            onChange={(e) => set(k, e.target.value)}
          />
        </FormGroup>
      ))}
      <Err text={error} />
      <div className="pw-actions">
        <Button variant="primary" disabled={!keys || busy || reading} onClick={start}>
          {keys?.includes('document') ? 'Draft outline' : 'Start workflow'}
        </Button>
      </div>
    </section>
  );
}

function editModel(kind, definition) {
  if (kind === 'workflow') return {value: JSON.stringify(definition, null, 2), apply: (s) => JSON.parse(s)};
  if (kind === 'skill') {
    const raw = definition.document;
    if (!raw) return null;
    const binary = definition.schemaVersion !== 1;
    const value = binary
      ? new TextDecoder('utf-8', {fatal: true}).decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)))
      : raw;
    return {
      value,
      apply: (s) => ({
        ...definition,
        document: binary
          ? btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCharCode(b)).join(''))
          : s,
      }),
    };
  }
  const profile = definition.profile || definition;
  const index = profile.messages?.findIndex((m) => m.role === 'system') ?? -1;
  return {
    value: index < 0 ? profile.instructions || '' : profile.messages[index].text,
    apply: (s) => {
      const changed =
        index < 0
          ? {...profile, instructions: s}
          : {...profile, messages: profile.messages.map((m, i) => (i === index ? {...m, text: s} : m))};
      return definition.profile ? {...definition, profile: changed} : changed;
    },
  };
}

function Editor({kind, item, done}) {
  const uid = useId();
  const [title, setTitle] = useState(item?.title || '');
  const [source, setSource] = useState();
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef();
  useEffect(() => {
    let live = true;
    if (item)
      resource({action: 'get', uri: item.uri})
        .then((data) => {
          const edit = editModel(kind, data.definition);
          if (!edit) throw new Error('Open this skill in chat to customize its source.');
          if (live) {
            setSource({...data, edit});
            setText(edit.value);
          }
        })
        .catch((e) => {
          if (live) setError(errorText(e));
        });
    return () => {
      live = false;
    };
  }, [item, kind]);
  async function save() {
    if (!text.trim() || !title.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const key = (request.current ??= crypto.randomUUID());
      const definition = source
        ? source.edit.apply(text)
        : kind === 'playbook'
        ? {
            schemaVersion: 1,
            profile: {
              id: 'agent-' + key,
              name: title,
              instructions: text,
              execution: {disableDelegation: true, disableTools: true, disablePlanner: true},
            },
          }
        : {
            schemaVersion: 1,
            document:
              '---' +
              '\n' +
              'name: skill-' +
              key +
              '\n' +
              'description: ' +
              JSON.stringify(title) +
              '\n' +
              '---' +
              '\n' +
              text,
          };
      const args = source
        ? {action: 'update', uri: item.uri, expectedRevision: source.resource.draftRevision}
        : {action: 'create', kind};
      await resource({...args, definition, title: title.trim(), idempotencyKey: key});
      done();
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Check the JSON syntax and try again.' : errorText(e));
      setBusy(false);
    }
  }
  return (
    <section className="pw-stack">
      <FormGroup label="Name" labelFor={uid + '-name'}>
        <InputGroup
          id={uid + '-name'}
          value={title}
          disabled={busy}
          onChange={(e) => {
            request.current = null;
            setTitle(e.target.value);
          }}
        />
      </FormGroup>
      {kind === 'workflow' ? (
        source && (
          <React.Suspense fallback={<div role="status">Opening diagram…</div>}>
            <WorkflowDiagram
              text={text}
              busy={busy}
              onChange={(value) => {
                request.current = null;
                setText(value);
              }}
            />
          </React.Suspense>
        )
      ) : (
        <FormGroup
          label={kind === 'skill' && source ? 'Skill document' : 'Instructions'}
          labelFor={uid + '-instructions'}
        >
          <TextArea
            id={uid + '-instructions'}
            fill
            rows={7}
            disabled={busy || (!!item && !source)}
            value={text}
            onChange={(e) => {
              request.current = null;
              setText(e.target.value);
            }}
          />
        </FormGroup>
      )}
      <Err text={error} />
      <div className="pw-actions">
        <Button disabled={!text.trim() || !title.trim() || busy} variant="primary" onClick={save}>
          Save {labels[kind]}
        </Button>
      </div>
    </section>
  );
}

function Library({container, open}) {
  const kind = container.id;
  const [page, setPage] = useState();
  const [stack, go] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempts = useRef(new Map());
  useEffect(() => {
    let live = true;
    setPage(null);
    setError('');
    resource({action: 'list', kind, cursor: stack.at(-1) || ''})
      .then((results) => {
        if (live) setPage(results);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [kind, stack]);
  const names = Object.fromEntries([
    ...(container.items?.map((item) => [item.properties?.uri, item.label]) || []),
    ...(page?.items || []).map((item) => [item.uri, item.title]),
  ]);
  async function copy(item) {
    if (busy) return;
    setBusy(true);
    setError('');
    if (!attempts.current.has(item.uri)) attempts.current.set(item.uri, crypto.randomUUID());
    try {
      const result = await resource({
        action: 'copy',
        uri: item.uri,
        title: item.title + ' copy',
        idempotencyKey: attempts.current.get(item.uri),
      });
      open({edit: {uri: result.resource.uri, title: item.title + ' copy'}});
    } catch (e) {
      setBusy(false);
      setError(errorText(e));
    }
  }
  function row(item, builtin) {
    const title = item.title || item.name;
    return (
      <div key={item.uri} className="pw-row">
        <div className="pw-name">
          <span className="pw-icon">
            <Icon name={'lucide:' + {playbook: 'bot', workflow: 'network', skill: 'sparkles'}[kind]} />
          </span>
          <div>
            <Typography as="h3" typeRole="section">
              {title}
            </Typography>
            <Muted>
              {item.actor ? 'Runs with ' + item.actor + ' · ' : ''}
              {item.description || 'Personal ' + labels[kind]}
            </Muted>
            {item.steps && (
              <div className="pw-steps">
                {item.steps.map((s, i) => (
                  <span key={i}>{s}</span>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="pw-actions">
          {!builtin && action('Edit', () => open({edit: item}))}
          {builtin && kind !== 'skill' && (
            <Button variant="secondary" disabled={busy} onClick={() => copy(item)}>
              Customize
            </Button>
          )}
          {kind === 'workflow' &&
            action('Run', () => open({start: {...item, templates: container.items}}), true)}
        </div>
      </div>
    );
  }
  return (
    <>
      <div className="pw-row">
        <Typography as="h3" typeRole="section">
          Personal
        </Typography>
        <div className="pw-actions">
          {action('Refresh', () => go([]))}
          {kind !== 'workflow' && action('New ' + labels[kind], () => open({edit: null}), true)}
          {action(
            'Create in chat',
            () => requestNewConversationInMainWindow({resetStarter: true}),
            kind === 'workflow'
          )}
        </div>
      </div>
      <Err text={error} />
      {page && !page.items?.length ? (
        <Muted>
          {kind === 'workflow'
            ? 'Describe a workflow in chat or customize a built-in workflow below.'
            : 'Your saved items will appear here.'}
        </Muted>
      ) : null}
      {page?.items?.length > 0 && <div className="pw-list">{page.items.map((item) => row(item, false))}</div>}
      <Pages stack={stack} go={go} next={page?.nextCursor} />
      <Typography as="h3" typeRole="section">
        Built in
      </Typography>
      <div className="pw-list">
        {container.items?.map((item) => row({title: item.label, ...item.properties}, true))}
      </div>
      {kind === 'playbook' && <StatusList active onOpen={(id) => open({run: id})} />}
      {kind === 'workflow' && <StatusList names={names} onOpen={(id, title) => open({run: id, title})} />}
    </>
  );
}

export function PersonalWorkspace({container, isActive = true}) {
  const [screen, open] = useState({});
  const [epoch, reload] = useState(0);
  useEffect(() => {
    function reset() {
      open({});
      reload((i) => i + 1);
    }
    window.addEventListener('agently:session-reset', reset);
    window.addEventListener('agently:logout', reset);
    return () => {
      window.removeEventListener('agently:session-reset', reset);
      window.removeEventListener('agently:logout', reset);
    };
  }, []);
  if (!isActive) return null;
  const back = () => open({});
  const run = (id, decision) => open({run: id, decision, title: screen.start?.title});
  return (
    <div className="pw-surface" key={epoch} data-view={container.id}>
      <div
        className={
          'pw-content pw-stack' + (container.id === 'workflow' && screen.edit ? ' pw-edit-workflow' : '')
        }
      >
        <div className="pw-row">
          <div>
            <Typography as="h2" typeRole="heading">
              {container.title}
            </Typography>
            <Muted>{container.subtitle}</Muted>
          </div>
          {Object.keys(screen).length > 0 && action('Back to ' + container.title, back)}
        </div>
        {screen.run ? (
          <Run key={screen.run} id={screen.run} initialDecision={screen.decision} title={screen.title} />
        ) : screen.task ? (
          <Review taskID={screen.task} onDecision={run} onContinue={run} />
        ) : screen.start ? (
          <RunForm item={screen.start} onStarted={run} />
        ) : 'edit' in screen ? (
          <Editor kind={container.id} item={screen.edit} done={back} />
        ) : container.id === 'tasks' ? (
          <StatusList tasks onOpen={(id) => open({task: id})} />
        ) : (
          <Library container={container} open={open} />
        )}
      </div>
    </div>
  );
}

registerContainerRenderer('personal-workspace', PersonalWorkspace, {nativeBoundaries: true});
