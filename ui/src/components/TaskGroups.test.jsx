// @vitest-environment jsdom
import React, {useState} from 'react';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {TaskDialog, TaskGroups} from './TaskGroups.jsx';
import {useTaskSources} from '../hooks/useTaskSources.js';

afterEach(cleanup);

it('opens the installed view, sends its decision and refreshes the source', async () => {
  let count = 1;
  const request = vi.fn(async (_, method, params) => {
    if (method === 'resources/read') return {contents: [{
      uri: 'ui://tickets', mimeType: 'application/json',
      text: JSON.stringify({version: 1, renderer: 'ticket', label: 'Tickets', itemsField: 'rows', titleField: 'name'}),
    }]};
    if (params.name === 'resolve') count = 0;
    return {structuredContent: {count, rows: [{id: '42', name: 'Check invoice'}]}};
  });
  function Ticket({taskID, callTool, onDecision}) {
    return <button onClick={async () => onDecision(await callTool('resolve', {taskID}))}>Resolve ticket</button>;
  }
  const providers = [{id: 'tickets', label: 'Tickets', request, resourceUri: 'ui://tickets',
    countTool: 'count', listTool: 'list', viewTools: ['resolve'], views: {ticket: Ticket}}];
  function Inbox() {
    const [open, setOpen] = useState(true);
    const tasks = useTaskSources(providers, true, 15000, open, 'workspace');
    return <>
      <button onClick={() => setOpen(true)}>Pending {tasks.groups[0].count}</button>
      {open && <TaskGroups groups={tasks.groups} onChoose={() => setOpen(false)}/>}
      <TaskDialog tasks={tasks}/>
    </>;
  }
  render(<Inbox/>);
  fireEvent.click(await screen.findByText('Check invoice'));
  fireEvent.click(await screen.findByText('Resolve ticket'));
  fireEvent.click(await screen.findByText('Pending 0'));
  expect(await screen.findByText('No pending tasks')).toBeTruthy();
  expect(request).toHaveBeenCalledWith(undefined, 'tools/call', {name: 'resolve', arguments: {taskID: '42'}}, undefined);
});
