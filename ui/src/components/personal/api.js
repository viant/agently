import {client} from '../../services/agentlyClient';

export async function execute(name, args) {
  const text = await client.executeTool(name, args);
  const data = typeof text === 'string' ? JSON.parse(text) : text;
  if (!data || data.isError) throw new Error('The workspace operation failed.');
  return data.structuredContent ?? data;
}

export const resource = (args) => execute('my_workspace:resource', args);
export const flow = (operation, args) => execute('workflow:workflow_' + operation, args);
export const errorText = (e) =>
  e?.status === 403
    ? 'You no longer have access to this item.'
    : e?.status === 401
    ? 'Sign in to continue.'
    : e?.status === 409
    ? 'This item changed. Refresh before retrying.'
    : e?.status
    ? 'Workspace request failed (' + e.status + '). Refresh to check the saved state.'
    : e?.message || 'The workspace is unavailable.';

export async function documentText(record, port) {
  const ref = record.references?.find((r) => r.port === port);
  if (record.reviewIncomplete || !ref?.target) throw new Error('Review material is unavailable.');
  const message = await execute('message:show', {messageId: ref.target});
  if (typeof message.content !== 'string' || !message.content.trim())
    throw new Error('The document is empty.');
  return message.content;
}
