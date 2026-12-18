import {MemoryRouter} from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { windowMetadataEndpoint } from 'forge/components/windowMetadataEndpoint.js';
const {renderedHeaderButtons}=vi.hoisted(()=>({renderedHeaderButtons:[]}));

const activeWindows = {
  value: [],
  peek() {
    return this.value;
  }
};

const selectedTabId = { value: null };
const selectedWindowId = { value: null };
const addWindow = vi.fn();
const removeWindow = vi.fn((windowId) => {
  activeWindows.value = activeWindows.value.filter((entry) => entry.windowId !== windowId);
});
const getWindowContext = vi.fn();

vi.mock('forge/core', () => ({
  activeWindows,
  addWindow,
  removeWindow,
  getWindowContext,
  selectedTabId,
  selectedWindowId
}));

vi.mock('@blueprintjs/core', () => ({
  Button: (props) => {renderedHeaderButtons.push(props);return null;},
  Dialog: () => null,
  Drawer: () => null,
  Spinner: () => null,
  Switch: () => null,
  Tooltip: ({ children }) => children,
  Popover: ({ renderTarget, content, isOpen }) => <>
    {renderTarget({className:'', onClick:() => {}})}
    {isOpen ? content : null}
  </>
}));

vi.mock('forge/widgets/SchemaBasedForm.jsx', () => ({
  default: () => null
}));

vi.mock('../services/agentlyClient', () => ({
  client: {
    getAuthMe: vi.fn().mockResolvedValue(null),
    getAuthProviders: vi.fn().mockResolvedValue([]),
    localLogin: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined)
  }
}));

vi.mock('../viant-logo.png', () => ({
  default: 'logo.png'
}));

// Load the renderer before timed assertions; a cold module graph is setup.
const {resolveLayoutWindowOptions} = await import('./WorkspaceSidebar.jsx');
const {openWindow} = await import('./menuBarHelpers.js');

describe('MenuBar window reuse', () => {
  beforeEach(() => {
    activeWindows.value = [];
    selectedTabId.value = null;
    selectedWindowId.value = null;
    addWindow.mockReset();
    removeWindow.mockClear();
    getWindowContext.mockReset();
  });

  it('preserves discovered navigation ownership and selectors through the metadata request', async () => {
    const action = {resourceUri: 'window://reports/builder', providerIdentity: 'report-owner'};
    const resourceRef = Object.freeze({uri: action.resourceUri, revision: '5'});
    const options = {...resolveLayoutWindowOptions(action, 'conversation-1'), resourceRef};
    addWindow.mockImplementation((_title, parentKey, windowKey, _data, _tab, parameters, windowOptions) => {
      const entry = {...windowOptions, parentKey, windowKey, parameters};
      activeWindows.value = [...activeWindows.value, entry];
      return entry;
    });
    openWindow(action.resourceUri, 'Reports', [], options);
    const entry = activeWindows.value[0];
    expect(entry.providerIdentity).toBe(action.providerIdentity);
    expect(entry.resourceRef).toEqual(resourceRef);
    expect(entry.resourceRef).not.toBe(resourceRef);
    const request = new URL(windowMetadataEndpoint('/window', entry.windowKey, entry), 'https://fixture.example');
    expect(request.searchParams.get('providerIdentity')).toBe(action.providerIdentity);
    expect(JSON.parse(request.searchParams.get('resourceRef'))).toEqual(resourceRef);
    expect(resourceRef).toEqual({uri: action.resourceUri, revision: '5'});
  });

  it('keeps owners and resource selectors distinct while retaining legacy reuse', async () => {
    const { openWindow } = await import('./menuBarHelpers.js');
    addWindow.mockImplementation((_title, parentKey, windowKey, _data, _tab, parameters, options) => {
      const entry = {...options, parentKey, windowKey, parameters};
      activeWindows.value = [...activeWindows.value, entry];
      return entry;
    });
    const uri = 'window://reports/builder';
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-a'});
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-b'});
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-a'});
    expect(addWindow).toHaveBeenCalledTimes(2);
    expect(selectedWindowId.value).toBe(activeWindows.value[0].windowId);
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-a', resourceRef: {uri, revision: '5'}});
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-a', resourceRef: {revision: '5', uri}});
    openWindow(uri, 'Reports', [], {providerIdentity: 'owner-a', resourceRef: {uri, revision: '6'}});
    expect(addWindow).toHaveBeenCalledTimes(4);
    openWindow(uri, 'Reports');
    openWindow(uri, 'Reports');
    expect(addWindow).toHaveBeenCalledTimes(5);
    const legacy = activeWindows.value[4];
    expect(legacy.providerIdentity).toBeUndefined();
    expect(legacy.resourceRef).toBeUndefined();
    expect(new URL(windowMetadataEndpoint('/window', uri, legacy), 'https://fixture.example').search).toBe('');
  });

  it('refreshes the existing runs data source when reopening the top-level runs tab', async () => {
    const fetchCollection = vi.fn();
    activeWindows.value = [{ windowId: 'runs-window', windowKey: 'schedule/history' }];
    getWindowContext.mockReturnValue({
      Context(dataSourceRef) {
        expect(dataSourceRef).toBe('runs');
        return {
          handlers: {
            dataSource: {
              fetchCollection
            }
          }
        };
      }
    });

    const { openWindow } = await import('./menuBarHelpers.js');
    openWindow('schedule/history', 'Runs', ['runs']);

    expect(selectedTabId.value).toBe('runs-window');
    expect(selectedWindowId.value).toBe('runs-window');
    expect(fetchCollection).toHaveBeenCalledTimes(1);
    expect(addWindow).not.toHaveBeenCalled();
  }, 10000);

  it('replaces tabbed main-pane windows when requested and keeps floating windows', async () => {
    activeWindows.value = [
      { windowId: 'chat/new', windowKey: 'chat/new', inTab: true },
      { windowId: 'schedule', windowKey: 'schedule', inTab: true },
      { windowId: 'floating-tool', windowKey: 'tool', inTab: false }
    ];
    addWindow.mockImplementation(() => {
      const win = { windowId: 'schedule/history', windowKey: 'schedule/history', inTab: true };
      activeWindows.value = [...activeWindows.value, win];
      return win;
    });

    const { openWindow } = await import('./menuBarHelpers.js');
    openWindow('schedule/history', 'Runs', ['runs'], { replaceTabbedWindows: true });

    expect(activeWindows.value).toEqual([
      { windowId: 'floating-tool', windowKey: 'tool', inTab: false },
      { windowId: 'schedule/history', windowKey: 'schedule/history', inTab: true }
    ]);
    expect(selectedTabId.value).toBe('schedule/history');
    expect(selectedWindowId.value).toBe('schedule/history');
    expect(addWindow).toHaveBeenCalledTimes(1);
  });

  it('removes the chat subtree before opening a top-level replacement window', async () => {
    activeWindows.value = [
      { windowId: 'chat/new', windowKey: 'chat/new', inTab: true },
      { windowId: 'order_1', windowKey: 'order', inTab: true, parentKey: 'chat/new', presentation: 'hosted', region: 'chat.top' },
      { windowId: 'schedule', windowKey: 'schedule', inTab: true, parentKey: 'chat/new', presentation: 'hosted', region: 'chat.bottom' }
    ];
    addWindow.mockImplementation(() => {
      const win = { windowId: 'schedule/history', windowKey: 'schedule/history', inTab: true };
      activeWindows.value = [...activeWindows.value, win];
      return win;
    });

    const { openWindow } = await import('./menuBarHelpers.js');
    openWindow('schedule/history', 'Runs', ['runs'], { replaceTabbedWindows: true, replaceMainChatTree: true });

    expect(activeWindows.value).toEqual([
      { windowId: 'schedule/history', windowKey: 'schedule/history', inTab: true }
    ]);
    expect(selectedTabId.value).toBe('schedule/history');
    expect(selectedWindowId.value).toBe('schedule/history');
  });

  it('keeps the conversation workspace tree when opening a standalone window normally', async () => {
    activeWindows.value = [
      { windowId: 'chat/new', windowKey: 'chat/new', inTab: true },
      { windowId: 'order_1', windowKey: 'order', inTab: true, parentKey: 'chat/new', presentation: 'hosted', region: 'chat.top' }
    ];
    addWindow.mockImplementation(() => {
      const win = { windowId: 'schedule', windowKey: 'schedule', inTab: true };
      activeWindows.value = [...activeWindows.value, win];
      return win;
    });

    const { openWindow } = await import('./menuBarHelpers.js');
    openWindow('schedule', 'Automation', ['schedules']);

    expect(activeWindows.value.map((entry) => entry.windowId)).toEqual(['chat/new', 'order_1', 'schedule']);
    expect(selectedTabId.value).toBe('schedule');
    expect(selectedWindowId.value).toBe('schedule');
  });

  it('opens a distinct instance for different action parameters or conversation scope', async () => {
    activeWindows.value = [{ windowId: 'record-1', windowKey: 'record', parameters: { id: 1 }, conversationId: 'conv-a' }];
    addWindow.mockImplementation((_title, parentKey, windowKey, _data, _tab, parameters, options) => {
      const win = { windowId: options.windowId, windowKey, parentKey, parameters, conversationId: options.conversationId };
      activeWindows.value = [...activeWindows.value, win];
      return win;
    });
    const { openWindow } = await import('./menuBarHelpers.js');
    openWindow('record', 'Record', [], { conversationId: 'conv-a', parameters: { id: 2 } });
    expect(addWindow).toHaveBeenCalledTimes(1);
    expect(activeWindows.value).toHaveLength(2);
    expect(activeWindows.value[1].parameters).toEqual({ id: 2 });
    openWindow('record', 'Record', [], { conversationId: 'conv-b', parameters: { id: 2 } });
    expect(addWindow).toHaveBeenCalledTimes(2);
    openWindow('record', 'Record', [], { conversationId: 'conv-a', parameters: { id: 2 } });
    expect(addWindow).toHaveBeenCalledTimes(2);
    expect(selectedTabId.value).toBe(activeWindows.value[1].windowId);
  });
});

describe('MenuBar auth startup selection', () => {
  it('prefers oauth when oauth provider is present', async () => {
    const { resolveStartupAuthAction } = await import('./menuBarHelpers.js');
    const action = resolveStartupAuthAction([
      { type: 'local', defaultUsername: 'devuser' },
      { type: 'bff', name: 'oauth' }
    ]);
    expect(action).toEqual({ type: 'oauth' });
  });

  it('falls back to local only when oauth is absent', async () => {
    const { resolveStartupAuthAction } = await import('./menuBarHelpers.js');
    const action = resolveStartupAuthAction([
      { type: 'local', defaultUsername: 'devuser' }
    ]);
    expect(action).toEqual({ type: 'local', username: 'devuser' });
  });

  it('does not auto-trigger oauth login from MenuBar bootstrapping', async () => {
    const { client } = await import('../services/agentlyClient');
    client.getAuthMe.mockResolvedValueOnce(null);
    client.getAuthProviders.mockResolvedValueOnce([{ type: 'bff', name: 'oauth' }]);

    const mod = await import('./menuBarHelpers.js');
    expect(mod.resolveStartupAuthAction([{ type: 'bff', name: 'oauth' }])).toEqual({ type: 'oauth' });
    // The component bootstrap should not call local login when oauth is present.
    expect(client.localLogin).not.toHaveBeenCalled();
  });
});

describe('MenuBar branding', () => {
  it('keeps the Viant logo only for the explicit builtin viant icon', async () => {
    const { resolveBrandLogoSrc } = await import('./menuBarHelpers.js');
    expect(resolveBrandLogoSrc('builtin:viant')).toBe('logo.png');
    expect(resolveBrandLogoSrc('')).toBe('logo.png');
    expect(resolveBrandLogoSrc('builtin:example')).toBe('');
  });

  it('derives a monogram for workspaces without an image-backed icon ref', async () => {
    const { resolveBrandMonogram } = await import('./menuBarHelpers.js');
    expect(resolveBrandMonogram('Example')).toBe('E');
    expect(resolveBrandMonogram('Acme Workspace')).toBe('AW');
    expect(resolveBrandMonogram('')).toBe('A');
  });
});

describe('MenuBar approval pagination', () => {
  it('paginates approval items with stable ranges', async () => {
    const { paginateApprovalItems } = await import('./menuBarHelpers.js');
    const items = Array.from({ length: 18 }, (_, index) => ({ id: `approval-${index + 1}` }));

    const first = paginateApprovalItems(items, 0, 8);
    expect(first.items).toHaveLength(8);
    expect(first.start).toBe(0);
    expect(first.end).toBe(8);
    expect(first.total).toBe(18);
    expect(first.hasPrevious).toBe(false);
    expect(first.hasNext).toBe(true);

    const middle = paginateApprovalItems(items, 1, 8);
    expect(middle.items).toHaveLength(8);
    expect(middle.start).toBe(8);
    expect(middle.end).toBe(16);
    expect(middle.hasPrevious).toBe(true);
    expect(middle.hasNext).toBe(true);

    const last = paginateApprovalItems(items, 2, 8);
    expect(last.items).toHaveLength(2);
    expect(last.start).toBe(16);
    expect(last.end).toBe(18);
    expect(last.hasPrevious).toBe(true);
    expect(last.hasNext).toBe(false);
  });

  it('clamps out-of-range pages back to the last page', async () => {
    const { paginateApprovalItems } = await import('./menuBarHelpers.js');
    const items = Array.from({ length: 3 }, (_, index) => ({ id: `approval-${index + 1}` }));

    const page = paginateApprovalItems(items, 99, 2);
    expect(page.page).toBe(1);
    expect(page.start).toBe(2);
    expect(page.end).toBe(3);
    expect(page.items).toHaveLength(1);
  });
});

describe('MenuBar queue approval dialog', () => {
  it('normalizes queue approvals into renderable review schema seeded from queued arguments', async () => {
    const { normalizeQueueApprovalDialog } = await import('./menuBarHelpers.js');
    const item = {
      toolName: 'example/RecommendationPatch',
      arguments: {
        Recommendation: { id: 7288305001 },
        intent: 'target_add_sites',
        rows: [
          { publisher_id: 157, site_id: 3927679773, recommendation: 'ADD', selected: true },
          { publisher_id: 157, site_id: 3932225519, recommendation: 'ADD', selected: true }
        ]
      },
      metadata: {
        approval: { toolName: 'example/RecommendationPatch', title: 'Recommendation review' },
        review: {
          requestedSchema: {
            type: 'object',
            properties: {
              intent: { type: 'string', readOnly: true },
              rows: {
                type: 'array',
                title: 'Selected recommendations',
                'x-ui-widget': 'planner.table',
                items: {
                  type: 'object',
                  properties: {
                    publisher_id: { type: 'integer' },
                    site_id: { type: 'integer' },
                    recommendation: { type: 'string' },
                    selected: { type: 'boolean', default: true }
                  }
                }
              }
            },
            required: ['rows']
          }
        }
      }
    };

    const dialog = normalizeQueueApprovalDialog(item);
    expect(dialog.approval.toolName).toBe('example/RecommendationPatch');
    expect(dialog.argumentsPayload.intent).toBe('target_add_sites');
    expect(dialog.preparedSchema.properties.intent.default).toBe('target_add_sites');
    expect(dialog.preparedSchema.properties.rows.default).toEqual(item.arguments.rows);
    expect(dialog.plannerMeta?.defaultRows).toEqual(item.arguments.rows);
    expect(dialog.preparedSchema.properties.rows['x-ui-widget']).toBe('planner.table');
  });

  it('parses stringified queue metadata and arguments', async () => {
    const { normalizeQueueApprovalDialog } = await import('./menuBarHelpers.js');
    const metadata = {
      approval: { toolName: 'example/RecommendationPatch', title: 'Recommendation review' },
      review: {
        requestedSchema: {
          type: 'object',
          properties: {
            intent: { type: 'string', readOnly: true },
            rows: {
              type: 'array',
              title: 'Selected recommendations',
              xUiWidget: 'planner.table',
              items: {
                type: 'object',
                properties: {
                  site_id: { type: 'integer' },
                  selected: { type: 'boolean', default: true }
                }
              }
            }
          }
        }
      }
    };
    const argumentsPayload = {
      intent: 'target_add_sites',
      rows: [
        { site_id: 101, selected: true },
        { site_id: 202, selected: true }
      ]
    };
    const dialog = normalizeQueueApprovalDialog({
      metadata: JSON.stringify(metadata),
      arguments: JSON.stringify(argumentsPayload),
    });
    expect(dialog.argumentsPayload).toEqual(argumentsPayload);
    expect(dialog.preparedSchema.properties.rows.default).toEqual(argumentsPayload.rows);
    expect(dialog.plannerMeta?.defaultRows).toEqual(argumentsPayload.rows);
    expect(dialog.plannerMeta?.field).toBe('rows');
  });

  it('applies selector-based review seeds for nested recommendation fields', async () => {
    const { extractSchemaDefaultValues, normalizeQueueApprovalDialog } = await import('./menuBarHelpers.js');
    const item = {
      arguments: {
        Recommendation: {
          change_summary: 'Update the selected record with ten list items.',
          change_reason: 'Review the proposed list update before saving.',
          metadata: {
            current_expression: 'location:["US"] AND record.type:["app"]',
            proposed_expression: 'location:["US"] AND record.type:["app"] AND record.lists:["115989"]',
            item_list_id: 115989,
            generated_itemlist_name: 'example-list-42',
          },
        },
      },
      metadata: {
        review: {
          requestedSchema: {
            type: 'object',
            properties: {
              change_summary: { type: 'string', readOnly: true },
              current_expression: { type: 'string', readOnly: true },
              proposed_expression: { type: 'string', readOnly: true },
              change_reason: { type: 'string', readOnly: true },
              item_list_id: { type: 'integer', readOnly: true },
              generated_itemlist_name: { type: 'string', readOnly: true },
            },
          },
          seeds: [
            { schemaPath: 'properties.change_summary.default', selector: 'Recommendation.change_summary' },
            { schemaPath: 'properties.current_expression.default', selector: 'Recommendation.metadata.current_expression' },
            { schemaPath: 'properties.proposed_expression.default', selector: 'Recommendation.metadata.proposed_expression' },
            { schemaPath: 'properties.change_reason.default', selector: 'Recommendation.change_reason' },
            { schemaPath: 'properties.item_list_id.default', selector: 'Recommendation.metadata.item_list_id' },
            { schemaPath: 'properties.generated_itemlist_name.default', selector: 'Recommendation.metadata.generated_itemlist_name' },
          ],
        },
      },
    };

    const dialog = normalizeQueueApprovalDialog(item);
    expect(dialog.preparedSchema.properties.change_summary.default).toBe(item.arguments.Recommendation.change_summary);
    expect(dialog.preparedSchema.properties.current_expression.default).toBe(item.arguments.Recommendation.metadata.current_expression);
    expect(dialog.preparedSchema.properties.proposed_expression.default).toBe(item.arguments.Recommendation.metadata.proposed_expression);
    expect(dialog.preparedSchema.properties.change_reason.default).toBe(item.arguments.Recommendation.change_reason);
    expect(dialog.preparedSchema.properties.item_list_id.default).toBe(item.arguments.Recommendation.metadata.item_list_id);
    expect(dialog.preparedSchema.properties.generated_itemlist_name.default).toBe(item.arguments.Recommendation.metadata.generated_itemlist_name);
    expect(extractSchemaDefaultValues(dialog.preparedSchema)).toEqual({
      change_summary: item.arguments.Recommendation.change_summary,
      current_expression: item.arguments.Recommendation.metadata.current_expression,
      proposed_expression: item.arguments.Recommendation.metadata.proposed_expression,
      change_reason: item.arguments.Recommendation.change_reason,
      item_list_id: item.arguments.Recommendation.metadata.item_list_id,
      generated_itemlist_name: item.arguments.Recommendation.metadata.generated_itemlist_name,
    });
  });
});

describe('MenuBar MCP UI approval routing', () => {
  it('matches pending approvals by exact queue row id', async () => {
    const { findApprovalItemById } = await import('./menuBarHelpers.js');
    const items = [
      { id: 'approval-1', toolName: 'system/os:getEnv' },
      { id: 'approval-2', toolName: 'system/os:getEnv' },
    ];
    expect(findApprovalItemById(items, 'approval-2')).toEqual(items[1]);
    expect(findApprovalItemById(items, ' approval-2 ')).toEqual(items[1]);
    expect(findApprovalItemById(items, 'approval-x')).toBe(null);
  });

  it('captures and restores a focusable return target exactly', async () => {
    const { captureReturnFocusTarget, restoreReturnFocusTarget } = await import('./menuBarHelpers.js');
    const focus = vi.fn();
    const target = { focus };
    expect(captureReturnFocusTarget({ activeElement: target })).toBe(target);
    expect(restoreReturnFocusTarget(target)).toBe(true);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('ignores non-focusable active elements when capturing return focus', async () => {
    const { captureReturnFocusTarget, restoreReturnFocusTarget } = await import('./menuBarHelpers.js');
    expect(captureReturnFocusTarget({ activeElement: {} })).toBe(null);
    expect(restoreReturnFocusTarget(null)).toBe(false);
  });

  it('preserves an existing widget return-focus target instead of overwriting it with a later host-side control', async () => {
    const { resolveReturnFocusTarget } = await import('./menuBarHelpers.js');
    const iframeTarget = { focus: vi.fn() };
    const hostButton = { focus: vi.fn() };
    expect(resolveReturnFocusTarget(iframeTarget, { activeElement: hostButton })).toBe(iframeTarget);
    expect(resolveReturnFocusTarget(null, { activeElement: hostButton })).toBe(hostButton);
  });

  it('restores focus only on the approval-dialog open->close transition with a captured target', async () => {
    const { nextApprovalDialogFocusReturn } = await import('./menuBarHelpers.js');
    const target = { focus: vi.fn() };

    // closed -> closed: nothing to restore, was-open flag stays false.
    expect(nextApprovalDialogFocusReturn({ wasOpen: false, isOpen: false, target }))
      .toEqual({ wasOpen: false, restoreTarget: null });

    // closed -> open: mark dialog as having been open; no restore yet.
    const opening = nextApprovalDialogFocusReturn({ wasOpen: false, isOpen: true, target });
    expect(opening).toEqual({ wasOpen: true, restoreTarget: null });

    // open -> open: still open, no restore.
    expect(nextApprovalDialogFocusReturn({ wasOpen: true, isOpen: true, target }))
      .toEqual({ wasOpen: true, restoreTarget: null });

    // open -> close: emit the captured restore target exactly once.
    expect(nextApprovalDialogFocusReturn({ wasOpen: true, isOpen: false, target }))
      .toEqual({ wasOpen: false, restoreTarget: target });

    // open -> close without a captured target: do not invent one.
    expect(nextApprovalDialogFocusReturn({ wasOpen: true, isOpen: false, target: null }))
      .toEqual({ wasOpen: false, restoreTarget: null });
  });
});

describe('MenuBar component boundary', () => {
  it('exports only the refreshable component and renders after helper extraction', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const component = await import('./MenuBar.jsx');
    expect(Object.keys(component)).toEqual(['default']);
    expect(() => renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(component.default, {})))).not.toThrow();
  });

  it('keeps header utilities in Chat and out of the Workspaces search header', async () => {
    const React = await import('react');
    const {renderToStaticMarkup} = await import('react-dom/server');
    const {default: MenuBar} = await import('./MenuBar.jsx');
    const render = workspaceSearchHeader => renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(MenuBar, {
        sectionNavigation: true, compactNavigation: true, workspaceSearchHeader, onToggleSidebar: () => {},
      })),
    );

    const chat = render(false);
    expect(chat).toContain('data-testid="approval-bell"');
    expect(chat).toContain('data-testid="sidebar-toggle"');
    expect(chat).toContain('aria-label="Navigation history"');

    const workspaces = render(true);
    expect(workspaces).toContain('app-shell-viewer-header');
    expect(workspaces).not.toContain('data-testid="approval-bell"');
    expect(workspaces).not.toContain('data-testid="sidebar-toggle"');
    expect(workspaces).not.toContain('aria-label="Navigation history"');
  });

  it('renders the document chat header while its native theme context initializes', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: MenuBar } = await import('./MenuBar.jsx');
    const html = renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(MenuBar, {
      sectionNavigation: true,
      heading: 'Report conversation',
      chatHeaderRef: () => {},
    })));
    expect(html).toContain('Report conversation');
  });
});

it('renders authored Lucide header actions through the shared icon renderer',async()=>{
  const React=await import('react');const {renderToStaticMarkup}=await import('react-dom/server');
  const {default:MenuBar}=await import('./MenuBar.jsx');renderedHeaderButtons.length=0;
  renderToStaticMarkup(React.createElement(MemoryRouter,null,React.createElement(MenuBar,{topbarActions:[{id:'history',title:'History',icon:'lucide:clock-3'},{id:'legacy',title:'Legacy time',icon:'time'}]})));
  expect(renderedHeaderButtons.find(button=>button['aria-label']==='History').icon.props.name).toBe('lucide:clock-3');
  expect(renderedHeaderButtons.find(button=>button['aria-label']==='Legacy time').icon.props.name).toBe('time');
});
