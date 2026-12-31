// @vitest-environment jsdom
import React from 'react';
import {MemoryRouter, useLocation} from 'react-router-dom';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import MenuBar from './MenuBar.jsx';
import * as auth from '../services/agentlyClient';
import {listConnectors} from '../services/connectors';

vi.mock('../services/connectors', () => ({listConnectors: vi.fn(async () => []), finishConnectorReturn: vi.fn(async () => null)}));
vi.mock('./ComposerDefaultsSettings', () => ({default: () => null}));

function Location() {
  const location = useLocation();
  return <output>{location.pathname}{location.search}{location.hash}</output>;
}
const path = '/workspace?tab=connectors#current';
beforeEach(() => {
  window.history.replaceState(null, '', path);
  vi.spyOn(auth, 'getAuthMeSilently').mockResolvedValue({subject: 'reviewer', displayName: 'Example Reviewer'});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});

it.each([false, true])('opens settings over the workspace without navigating or losing focus, compact=%s', async compact => {
  const profile = document.createElement('div');
  document.body.append(profile);
  try {
    render(<MemoryRouter initialEntries={[path]}>
      <MenuBar sectionNavigation profileMount={profile} compactNavigation={compact}/>
      <Location/><input aria-label="Draft" defaultValue="Unsent"/>
    </MemoryRouter>);
    const account = await screen.findByRole('button', {name: 'Account: Example Reviewer'});
    fireEvent.click(account);
    expect(screen.getByRole('menuitem', {name: 'Logout'})).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', {name: 'UI Settings'}));
    const dialog = await screen.findByRole('dialog', {name: 'UI Settings'});
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByRole('tab', {name: 'Preferences'}).getAttribute('aria-selected')).toBe('true');
    expect(within(dialog).getByRole('link', {name: 'Manage Workspace'}).getAttribute('href')).toBe('/ui/workspace?returnTo=' + encodeURIComponent(path));
    expect(listConnectors).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('tab', {name: 'Connectors'}));
    await waitFor(() => expect(listConnectors).toHaveBeenCalledOnce());
    expect(window.location.search).toBe('?tab=connectors');
    fireEvent.click(within(dialog).getByRole('tab', {name: 'Preferences'}));
    expect(window.location.search).toBe('?tab=connectors');
    fireEvent.keyDown(dialog, {key: 'Escape', keyCode: 27});
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('output').textContent).toBe(path);
    expect(screen.getByLabelText('Draft').value).toBe('Unsent');
    await waitFor(() => expect(document.activeElement === account).toBe(true));
  } finally {
    profile.remove();
  }
});

it('retains the standalone settings route for the legacy header', async () => {
  render(<MemoryRouter initialEntries={[path]}><MenuBar/><Location/></MemoryRouter>);
  fireEvent.click(screen.getByTestId('user-menu-btn'));
  fireEvent.click(screen.getByRole('menuitem', {name: 'UI Settings'}));
  expect(document.querySelector('output').textContent).toBe('/ui/settings?returnTo=' + encodeURIComponent(path));
  expect(screen.queryByRole('dialog')).toBeNull();
});
