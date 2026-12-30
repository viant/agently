// The local workflow is registered in the existing MCP manager. Its tools
// travel through the authenticated SDK, without mounting a public MCP server.
import {Review} from '../components/personal/Review';
import {flow} from '../components/personal/api';

export default [
  {
    id: 'workspace-assignments',
    label: 'My Tasks',
    requiresWindow: 'window://workspace/featurePlan',
    countTool: 'count_assignments',
    listTool: 'list_assignments',
    presentation: {
      version: 1,
      renderer: 'assignment',
      label: 'My Tasks',
      itemsField: 'tasks',
      titleField: 'step',
      subtitleField: 'openedAt',
    },
    viewTools: [],
    views: {assignment: Review},
    async request(_endpoint, method, params, signal) {
      signal?.throwIfAborted();
      if (method !== 'tools/call') throw new Error('Unsupported workspace operation.');
      const structuredContent = await flow(params.name, params.arguments);
      signal?.throwIfAborted();
      return {structuredContent};
    },
  },
];
