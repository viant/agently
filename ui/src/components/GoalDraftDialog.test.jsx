import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('@blueprintjs/core', async (importOriginal) => ({
  ...await importOriginal(),
  Dialog: ({ isOpen, children, title }) => isOpen
    ? React.createElement('div', { 'data-testid': 'bp-dialog' }, title, children)
    : null,
}));

vi.mock('../services/agentlyClient', () => ({
  client: {
    createGoal: vi.fn(),
    updateGoal: vi.fn(),
  },
}));

vi.mock('../services/chatRuntime', () => ({
  refreshGoalFeed: vi.fn(),
}));

vi.mock('../services/httpClient', () => ({
  showToast: vi.fn(),
}));

import GoalDraftDialog from './GoalDraftDialog.jsx';

describe('GoalDraftDialog', () => {
  it('renders the shared controls for drafting an autonomous goal', () => {
    const html = renderToStaticMarkup(
      <GoalDraftDialog isOpen conversationId="conv-1" onClose={() => {}} />
    );
    expect(html).toContain('Create an autonomous goal');
    expect(html).toContain('Goal draft');
    expect(html).toContain('Outcome');
    expect(html).toContain('Template');
    expect(html).toContain('forge-dropdown-trigger');
    expect(html).toContain('Outcome-first autonomous goal');
    expect(html).toContain('/goal &lt;desired end state&gt; verified by &lt;specific evidence&gt;');
  });
});
