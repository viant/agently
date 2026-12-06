// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import CodeDiffDialog from './CodeDiffDialog.jsx';
import {openCodeDiffDialog, closeCodeDiffDialog} from '../utils/dialogBus.js';
import { describe, expect, it } from 'vitest';

import {
  hasPreviousDiffVersion,
  normalizeCodeDiffMode,
  resolveCodeDiffContent,
  resolveCodeDiffTabs,
} from './CodeDiffDialog.jsx';

describe('CodeDiffDialog helpers', () => {
  it('exposes current, prev, and diff tabs when a previous version exists', () => {
    expect(resolveCodeDiffTabs({
      hasPrev: true,
      prevUri: '/repo/file.go',
      current: 'current body',
      prev: 'previous body',
      diff: '--- before\n+++ after',
    })).toEqual(['current', 'prev', 'diff']);
  });

  it('hides the prev tab when there is no previous version', () => {
    expect(resolveCodeDiffTabs({
      hasPrev: false,
      current: 'current body',
      diff: '--- before\n+++ after',
    })).toEqual(['current', 'diff']);
  });

  it('normalizes prev mode back to current when no previous version exists', () => {
    const state = {
      hasPrev: false,
      current: 'current body',
      prev: '',
    };
    expect(hasPreviousDiffVersion(state)).toBe(false);
    expect(normalizeCodeDiffMode('prev', state)).toBe('current');
  });

  it('returns the correct content for each selected tab', () => {
    const state = {
      hasPrev: true,
      prevUri: '/repo/file.go',
      current: 'current body',
      prev: 'previous body',
      diff: '--- before\n+++ after',
    };
    expect(resolveCodeDiffContent(state, 'current')).toBe('current body');
    expect(resolveCodeDiffContent(state, 'prev')).toBe('previous body');
    expect(resolveCodeDiffContent(state, 'diff')).toBe('--- before\n+++ after');
  });
});

// A previous-only request has always retained current content when no prior body exists.
it('retains current content when the requested previous view is unavailable', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try {
    await act(async () => {openCodeDiffDialog({current:'Current file remains available',currentUri:'/sample/file.txt',hasPrev:false,modes:['prev']});root.render(React.createElement(CodeDiffDialog));});
    expect(document.querySelector('[role="dialog"]').textContent).toContain('Current file remains available');
    expect(document.querySelector('[role="tab"]')).toBeNull();
    expect(document.querySelector('[aria-label="Copy file location"]')).not.toBeNull();
  } finally {await act(async()=>{closeCodeDiffDialog();root.unmount();});host.remove();}
});
