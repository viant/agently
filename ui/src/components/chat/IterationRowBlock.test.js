import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('forge/components', async importOriginal => ({
  ...await importOriginal(),
  AvatarIcon: ({ name = '' }) => React.createElement('span', { 'data-avatar-icon': name }),
}));

import IterationRowBlock from './IterationRowBlock.jsx';
import { ConversationViewContext } from '../../context/ConversationViewContext';


const h = React.createElement;

function renderRow(iterationRow, developerMode = true) {
  return renderToStaticMarkup(h(
    ConversationViewContext.Provider,
    { value: { developerMode, showIntakeDetails: true, toolFeedDock: 'inline' } },
    h(IterationRowBlock, { iterationRow })
  ));
}

function makeRow(partial = {}) {
  return {
    kind: 'iteration',
    renderKey: 'rk_iter_1',
    turnId: 'tn_1',
    lifecycle: 'running',
    rounds: [],
    elicitation: null,
    linkedConversations: [],
    header: { label: 'Starting turn…', tone: 'running', count: 0 },
    isStreaming: true,
    createdAt: '2025-01-01T00:00:00Z',
    ...partial,
  };
}

describe('IterationRowBlock', () => {
  it('renders nothing for a non-iteration row', () => {
    const html = renderRow(null);
    expect(html).toBe('');
  });

  it('renders the header label from row.header — no (0) for lifecycle-only', () => {
    const html = renderRow(makeRow({
      header: { label: 'Starting turn…', tone: 'running', count: 0 },
    }));
    expect(html).toContain('Execution details');
    expect(html).not.toContain('(0)');
  });

  it('applies tone class from header.tone', () => {
    const html = renderRow(makeRow({
      header: { label: 'Completed', tone: 'success', count: 0 },
      lifecycle: 'completed',
    }));
    expect(html).toContain('tone-success');
    expect(html).toContain('Execution details');
  });

  it('does not render lifecycle entries inline inside the card body', () => {
    const row = makeRow({
      header: { label: 'Starting turn…', tone: 'running', count: 0 },
      rounds: [{
        renderKey: 'rk_round_1',
        iteration: 0,
        phase: 'main',
        modelSteps: [],
        toolCalls: [],
        lifecycleEntries: [{
          renderKey: 'rk_le_1',
          kind: 'turn_started',
          createdAt: '2025-01-01T00:00:00Z',
        }],
        hasContent: false,
        finalResponse: false,
      }],
    });
    const html = renderRow(row);
    expect(html).not.toContain('Turn started');
    expect(html).toContain('Execution details');
  });

  it('renders model steps and tool calls inside a round', () => {
    const row = makeRow({
      header: { label: 'Execution details (1)', tone: 'running', count: 1 },
      rounds: [{
        renderKey: 'rk_r1',
        iteration: 0,
        phase: 'main',
        modelSteps: [{
          renderKey: 'rk_ms1',
          provider: 'openai',
          model: 'gpt-5',
          status: 'started',
        }],
        toolCalls: [{
          renderKey: 'rk_tc1',
          toolName: 'search',
          status: 'completed',
        }],
        lifecycleEntries: [],
        hasContent: true,
        finalResponse: false,
      }],
    });
    const html = renderRow(row);
    expect(html).toContain('openai/gpt-5');
    expect(html).toContain('search');
    expect(html).toContain('Execution details');
    expect(html).toContain('Details');
  });

  it('renders intake rounds through the legacy execution-details structure', () => {
    const row = makeRow({
      rounds: [{
        renderKey: 'rk_r1',
        iteration: 0,
        phase: 'intake',
        narration: 'Checking intake.',
        modelSteps: [{
          renderKey: 'rk_ms1',
          provider: 'openai',
          model: 'gpt-5-mini',
          status: 'completed',
        }],
        toolCalls: [],
        lifecycleEntries: [],
        hasContent: false,
        finalResponse: false,
      }],
    });
    const html = renderRow(row);
    expect(html).toContain('Intake classified');
    expect(html).toContain('Execution details');
  });

  it('renders the assistant bubble path from narration/final content', () => {
    const row = makeRow({
      rounds: [{
        renderKey: 'rk_r1',
        iteration: 0,
        phase: 'main',
        narration: 'Calling updatePlan.',
        modelSteps: [],
        toolCalls: [],
        lifecycleEntries: [],
        hasContent: false,
        finalResponse: false,
      }],
    });
    const html = renderRow(row);
    expect(html).toContain('Calling updatePlan.');
    expect(html).toContain('app-bubble');
  });
});

 describe('normal conversation mode', () => {
  const rounds = [{renderKey:'normal-round',pageId:'normal-round',phase:'main',status:'completed',content:'Final response text',finalResponse:true,modelSteps:[{renderKey:'model-normal',provider:'private-provider',model:'private-model',status:'completed'}],toolCalls:[{renderKey:'tool-normal',toolName:'ui/view/open',status:'completed'}]}];
  it('hides execution details and intermediate text during an active turn', () => {
    const html = renderRow(makeRow({rounds}), false);
    expect(html).not.toContain('app-iteration-card');
    expect(html).not.toContain('private-provider');
    expect(html).not.toContain('chat-message-iteration:narration-row');
  });
  it('retains the final response without execution details after completion', () => {
    const html = renderRow(makeRow({lifecycle:'completed',isStreaming:false,rounds}), false);
    expect(html).toContain('chat-message-iteration:narration-row');
    expect(html).not.toContain('app-iteration-card');
    expect(html).not.toContain('ui/view/open');
  });
 });
