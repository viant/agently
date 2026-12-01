// @vitest-environment jsdom
import React, {useEffect, useState} from 'react';
import {render, fireEvent, screen, cleanup} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
const theme = vi.hoisted(() => ({id: 'baseline'}));
vi.mock('./WorkspaceStyleProvider', () => ({useWorkspaceStyle: () => ({state: {themeId: theme.id, componentSystem:theme.componentSystem,mode:theme.mode}})}));
vi.mock('forge/components',async()=>({Button:(await import('forge/components/Button.jsx')).default, DropdownMenu:(await import('forge/components/DropdownMenu.jsx')).default}));
import WorkspaceChatDock from './WorkspaceChatDock.jsx';
afterEach(() => {cleanup(); theme.id = 'baseline';delete theme.componentSystem;delete theme.mode;});
it('retains one conversation and draft across opening, closing, and leaving a workspace',()=>{
  let mounts=0;
  function Conversation(){const [value,setValue]=useState('');useEffect(()=>{mounts++;},[]);return <input aria-label="Message" value={value} onChange={event=>setValue(event.target.value)}/>;}
  const renderDock=active=><><div>Open report</div><WorkspaceChatDock active={active}><Conversation/></WorkspaceChatDock></>;
  const view=render(renderDock(false));
  fireEvent.change(screen.getByLabelText('Message'),{target:{value:'Keep this draft'}});
  view.rerender(renderDock(true));
  expect(screen.getByRole('button',{name:'Chat'}).getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(screen.getByRole('button',{name:'Chat'}));
  expect(screen.getByRole('region',{name:'Workspace chat'}).contains(screen.getByLabelText('Message'))).toBe(true);
  expect(screen.getByLabelText('Message').value).toBe('Keep this draft');
  expect(screen.getByText('Open report')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Split view'}));
  expect(screen.getByRole('region',{name:'Workspace chat'}).className).toContain('is-split');
  expect(screen.getByLabelText('Message').value).toBe('Keep this draft');
  fireEvent.click(screen.getByRole('button',{name:'Overlay'}));
  expect(screen.getByRole('region',{name:'Workspace chat'}).className).toContain('is-overlay');
  fireEvent.click(screen.getByRole('button',{name:'Hide chat'}));
  view.rerender(renderDock(false));
  expect(screen.getByLabelText('Message').value).toBe('Keep this draft');
  expect(mounts).toBe(1);
});

it('initializes the existing chat when opened from a direct workspace route',()=>{
 const onOpen=vi.fn();render(<WorkspaceChatDock active onOpen={onOpen}><span>Conversation</span></WorkspaceChatDock>);
 expect(onOpen).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Chat'}));expect(onOpen).toHaveBeenCalledOnce();
});

it('opens split chat directly from the closed launcher', () => {
  const onOpen = vi.fn();
  render(<WorkspaceChatDock active onOpen={onOpen}><textarea aria-label="Message"/></WorkspaceChatDock>);
  fireEvent.click(screen.getByRole('button', {name:'Open chat in split view'}));
  expect(onOpen).toHaveBeenCalledOnce();
  const chat = screen.getByRole('region', {name:'Workspace chat'});
  expect(chat.classList.contains('is-split')).toBe(true);
  fireEvent.click(screen.getByRole('button', {name:'Overlay'}));
  expect(chat.classList.contains('is-overlay')).toBe(true);
  expect(chat.classList.contains('is-split')).toBe(false);
});

it.each(['design-system-2','brand-one','brand-two'].flatMap(id=>['light','dark'].map(mode=>[id,mode])))('keeps the shared split/overlay controls and draft in %s %s', (id,mode) => {
  Object.assign(theme,{id,mode,componentSystem:'shared'});
  let mounts = 0;
  function Conversation() {
    useEffect(() => {mounts++;}, []);
    return <textarea aria-label="Message" defaultValue="Keep my draft"/>;
  }
  const view = render(<WorkspaceChatDock active><Conversation/></WorkspaceChatDock>);
  expect(screen.getByRole('button', {name: 'Overlay Chat'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name: 'Split Chat'}));
  const message = screen.getByLabelText('Message');
  const dock = screen.getByRole('region', {name: 'Workspace chat'});
  expect(dock.dataset.chatSide).toBe('left');
  fireEvent.click(screen.getByRole('button', {name: 'Chat options'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Split on left'}));
  expect(dock.dataset.chatSide).toBe('left');
  fireEvent.click(screen.getByRole('button', {name: 'Chat options'}));
  expect(screen.getByRole('menuitem', {name: 'Split on left'}).getAttribute('aria-current')).toBe('true');
  fireEvent.click(screen.getByRole('menuitem', {name: 'Split on right'}));
  expect(dock.dataset.chatSide).toBe('right');
  fireEvent.click(screen.getByRole('button', {name: 'Chat options'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Overlay'}));
  const moveHeader = screen.getByRole('group', {name: /Move chat/});
  fireEvent.keyDown(moveHeader, {key: 'ArrowLeft'});
  expect(dock.style.transform).toContain('-16px');
  fireEvent.click(screen.getByRole('button', {name: 'Chat options'}));
  fireEvent.click(screen.getByRole('menuitem', {name: 'Reset position'}));
  expect(dock.style.transform).not.toContain('-16px');
  fireEvent.keyDown(moveHeader, {key: 'ArrowUp'});
  fireEvent.keyDown(moveHeader, {key: 'Home'});
  expect(dock.style.transform).not.toContain('-16px');
  expect(screen.getByLabelText('Message')).toBe(message);
  expect(message.value).toBe('Keep my draft');
  theme.id = 'baseline';delete theme.componentSystem;delete theme.mode;
  view.rerender(<WorkspaceChatDock active><Conversation/></WorkspaceChatDock>);
  expect(screen.queryByRole('button', {name: 'Chat options'})).toBeNull();
  expect(dock.dataset.chatSide).toBeUndefined();
  expect(screen.getByLabelText('Message')).toBe(message);
  expect(mounts).toBe(1);
});
