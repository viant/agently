// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {WorkflowPresentationContext} from './workflowPresentation';
import {AcceptedOutput, Review} from './Review';
import {flow, documentText} from './api';
import {downloadSlides} from './presentation';

vi.mock('./api', () => ({flow: vi.fn(), documentText: vi.fn(), errorText: (e) => e.message}));
vi.mock('./presentation', () => ({downloadSlides: vi.fn(), parseSlides: JSON.parse}));

const rule = {
  port: 'briefing',
  renderer: 'slides',
  actions: [{outcome: 'approve', label: 'Release report'}],
  export: {format: 'pptx', state: 'done', label: 'Download briefing'},
};
const ref = {port: 'briefing', target: 'sample', revision: 'r1', fingerprint: 'original'};
const run = {id: 'run', status: 'completed', businessState: 'done', references: [ref]};
const approval = {id: 'task', runId: run.id, status: 'completed', outcome: 'approve', references: [ref]};
const preview = {title: 'Results', slides: [{title: 'First', points: ['One', 'Two']}]};
const download = () => screen.queryByRole('button', {name: 'Download briefing'});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  undefined,
  {...approval, status: 'active'},
  {...approval, outcome: 'reject'},
  {...approval, runId: 'other'},
  {...approval, reviewIncomplete: true},
  {...approval, references: [{...ref, revision: 'r2'}]},
])('keeps export unavailable without an approval for this exact document', (decision) => {
  render(<AcceptedOutput rule={rule} run={run} decision={decision} />);
  expect(download()).toBeNull();
  expect(documentText).not.toHaveBeenCalled();
});

it('rechecks the approved reference without reading the document a second time', async () => {
  flow
    .mockResolvedValueOnce({...approval, references: [{...ref, fingerprint: 'changed'}]})
    .mockResolvedValueOnce(approval);
  render(<AcceptedOutput rule={rule} run={run} decision={approval} preview={preview} />);
  fireEvent.click(download());
  await screen.findByRole('alert');
  expect(downloadSlides).not.toHaveBeenCalled();
  fireEvent.click(download());
  await waitFor(() => expect(downloadSlides).toHaveBeenCalledWith(preview));
  expect(flow).toHaveBeenCalledWith('get_assignment', {id: approval.id});
  expect(documentText).not.toHaveBeenCalled();
});

it.each([
  {id: 'different'},
  {runId: 'another-run'},
  {status: 'cancelled'},
  {outcome: 'reject'},
  {reviewIncomplete: true},
  {references: [{...ref, target: 'another-document'}]},
  {references: [{...ref, revision: 'different'}]},
])('refuses export when the assignment readback differs (%o)', async (change) => {
  flow.mockResolvedValueOnce({...approval, ...change});
  render(<AcceptedOutput rule={rule} run={run} decision={approval} preview={preview} />);
  fireEvent.click(download());
  await screen.findByRole('alert');
  expect(downloadSlides).not.toHaveBeenCalled();
});

it('uses the configured document renderer and only server-offered outcomes', async () => {
  flow.mockResolvedValueOnce({...approval, status: 'active', outcomes: ['reject']});
  documentText.mockResolvedValueOnce('Read this carefully.');
  const policy = {
    reviews: new Map([
      [
        ref.port,
        {
          port: ref.port,
          renderer: 'text',
          actions: [
            {outcome: 'reject', label: 'Send back'},
            {outcome: 'approve', label: 'Approve now'},
          ],
        },
      ],
    ]),
  };
  render(
    <WorkflowPresentationContext.Provider value={policy}>
      <Review taskID={approval.id} />
    </WorkflowPresentationContext.Provider>
  );
  await screen.findByText('Read this carefully.');
  expect(screen.queryByRole('button', {name: 'Send back'})).not.toBeNull();
  expect(screen.queryByRole('button', {name: 'Approve now'})).toBeNull();
  expect(download()).toBeNull();
});

it.each([
  {renderer: 'missing'},
  {renderer: 'text', export: {format: 'pptx', state: 'done'}},
  {renderer: 'slides', export: {format: 'missing', state: 'done'}},
])('refuses unknown and incompatible capabilities', async (spec) => {
  flow.mockResolvedValueOnce({...approval, status: 'active', outcomes: ['approve']});
  const policy = {reviews: new Map([[ref.port, {...rule, ...spec}]])};
  render(
    <WorkflowPresentationContext.Provider value={policy}>
      <Review taskID={approval.id} />
    </WorkflowPresentationContext.Provider>
  );
  await screen.findByRole('alert');
  expect(documentText).not.toHaveBeenCalled();
  expect(screen.queryByRole('button')).toBeNull();
});
