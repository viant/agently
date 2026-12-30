// A task resource is presentation data. Only the installed provider module
// chooses the endpoint, read operations and capabilities available to a view.
const protocolVersion = '2026-07-28';

export async function requestMCP(endpoint, method, params, signal) {
  const url = new URL(endpoint, window.location.origin);
  if (url.origin !== window.location.origin) throw new Error('Expected a local MCP endpoint.');
  const id = crypto.randomUUID();
  const response = await fetch(url, {
    method: 'POST', credentials: 'same-origin', redirect: 'error',
    signal: AbortSignal.any([AbortSignal.timeout(30000), ...(signal ? [signal] : [])]),
    headers: {
      Accept: 'application/json', 'Content-Type': 'application/json',
      'MCP-Protocol-Version': protocolVersion, 'Mcp-Method': method,
      'Mcp-Name': params.name || params.uri,
    },
    body: JSON.stringify({jsonrpc: '2.0', id, method, params: {...params, _meta: {
      'io.modelcontextprotocol/protocolVersion': protocolVersion,
      'io.modelcontextprotocol/clientCapabilities': {},
    }}}),
  });
  if (!response.ok) throw Object.assign(new Error('Task request failed.'), {status: response.status});
  const message = await response.json();
  if (message.id !== id || message.jsonrpc !== '2.0') throw new Error('Invalid MCP response.');
  if (message.error) throw Object.assign(new Error(message.error.message), {code: message.error.code});
  return message.result;
}

export function createTaskSource(config, request = requestMCP) {
  const {id, endpoint, resourceUri, countTool, listTool, viewTools, views} = config;
  async function tool(name, args, signal) {
    const result = await request(endpoint, 'tools/call', {name, arguments: args}, signal);
    if (result?.isError || !result?.structuredContent) {
      throw new Error(result?.content?.[0]?.text || 'Invalid task response.');
    }
    return result.structuredContent;
  }
  async function callTool(name, args) {
    if (!viewTools.includes(name)) throw new Error('Tool unavailable in this view.');
    return tool(name, args);
  }
  let presentation = config.presentation;
  async function readView(signal) {
    const result = await request(endpoint, 'resources/read', {uri: resourceUri}, signal);
    const content = result?.contents?.find(entry => entry.uri === resourceUri && entry.mimeType === 'application/json');
    const view = JSON.parse(content?.text || 'null');
    if (view?.version !== 1 || !Object.hasOwn(views, view.renderer) ||
        ![view.label, view.itemsField, view.titleField].every(value => typeof value === 'string' && value.trim())) {
      throw new Error('Unsupported task view.');
    }
    return view;
  }
  return {
    id, label: config.label,
    async count(signal) {
      const {count} = await tool(countTool, {}, signal);
      if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid task count.');
      return count;
    },
    async list(cursor, signal) {
      presentation ??= await readView(signal);
      const {label, renderer, itemsField, titleField, subtitleField} = presentation;
      const result = await tool(listTool, {pageSize: 8, cursor}, signal);
      const rows = result[itemsField];
      if (!Array.isArray(rows) || (result.nextCursor != null && typeof result.nextCursor !== 'string')) {
        throw new Error('Invalid task page.');
      }
      const items = rows.map(row => {
        if (typeof row?.id !== 'string' || !row.id) throw new Error('Invalid task ID.');
        return {id: row.id, title: String(row[titleField] || row.id), subtitle: String(row[subtitleField] || '')};
      });
      return {label, items, nextCursor: result.nextCursor, View: views[renderer], callTool};
    },
  };
}
