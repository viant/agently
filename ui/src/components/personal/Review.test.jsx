// @vitest-environment jsdom
import React from 'react';
import {afterEach, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {AcceptedDeck} from './Review';
import {flow, documentText} from './api';
import {downloadSlides} from './presentation';

vi.mock('./api', () => ({flow: vi.fn(), documentText: vi.fn(), errorText: e => e.message}));
vi.mock('./presentation', () => ({downloadSlides: vi.fn(), parseSlides: JSON.parse}));

const ref = {port: 'slides', target: 'sample', revision: 'r1', fingerprint: 'original'};
const run = {id: 'run', status: 'completed', businessState: 'deck_accepted', references: [ref]};
const approval = {id: 'task', runId: run.id, status: 'completed', outcome: 'approve', references: [ref]};
const preview = {title: 'Results', slides: [{title: 'First', points: ['One', 'Two']}]};
const download = () => screen.queryByRole('button', {name: 'Download PowerPoint'});
afterEach(() => {cleanup(); vi.clearAllMocks();});

it.each([undefined, {...approval, outcome: 'reject'}, {...approval, runId: 'other'},
  {...approval, reviewIncomplete: true}, {...approval, references: [{...ref, revision: 'r2'}]}])(
  'keeps export unavailable without an approval for this exact document', decision => {
    render(<AcceptedDeck run={run} decision={decision}/>);
    expect(download()).toBeNull();
    expect(documentText).not.toHaveBeenCalled();
  });

it('rechecks the approved reference without reading the document a second time', async () => {
  flow.mockResolvedValueOnce({...approval, references: [{...ref, fingerprint: 'changed'}]})
    .mockResolvedValueOnce(approval);
  render(<AcceptedDeck run={run} decision={approval} preview={preview}/>);
  fireEvent.click(download());
  await screen.findByRole('alert');
  expect(downloadSlides).not.toHaveBeenCalled();
  fireEvent.click(download());
  await waitFor(() => expect(downloadSlides).toHaveBeenCalledWith(preview));
  expect(flow).toHaveBeenCalledWith('get_assignment', {id: approval.id});
  expect(documentText).not.toHaveBeenCalled();
});
