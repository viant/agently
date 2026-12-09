import { request as requestMock } from './httpClient';
vi.mock('./httpClient', () => ({ request: vi.fn().mockResolvedValue([]) }));
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activeWindows, getFormSignal, Context as ForgeContext } from 'forge/core';
import { getScopedConversationSelection, getScopedWorkspaceSelection, getScopedWorkspaceWindowsState, MAIN_CHAT_WINDOW_ID, requestNewConversationInMainWindow } from './conversationWindow';

const {
  setPendingElicitationMock,
  removePendingElicitationMock,
  replacePendingElicitationsForConversationMock,
} = vi.hoisted(() => ({
  setPendingElicitationMock: vi.fn(),
  removePendingElicitationMock: vi.fn(),
  replacePendingElicitationsForConversationMock: vi.fn(),
}));

vi.mock('./elicitationBus', () => ({
  setPendingElicitation: setPendingElicitationMock,
  removePendingElicitation: removePendingElicitationMock,
  replacePendingElicitationsForConversation: replacePendingElicitationsForConversationMock,
}));

import { bindConversationWindowEvents, bootstrapConversationSelection, cacheSettledConversationBootstrapSnapshot, clearPendingConversationBootstrap, connectStream, createNewConversation, dsTick, enqueueConversationSwitch, ensureContextResources, ensureConversation, fetchConversation, fetchTranscript, filterCanonicalConversationForLiveOwnedTurns, getSettledConversationBootstrapSnapshot, handleStreamEvent, hasPendingConversationBootstrap, hydrateMeta, hydrateConversationComposerSelection, recordConversationComposerSelection, refreshGoalFeed, resetConversationSessionRuntime, refreshAfterElicitationResolution, syncConversationComposerSelection, hydrateConversationFromBootstrapSnapshot, installChatStoreMirror, isConversationLiveish, latestAssistantRowForTurn, mapTranscriptToRows, markPendingConversationBootstrap, normalizeMetaResponse, publishActiveConversation, queueTranscriptRefresh, renderMergedRowsForContext, resolveLastTranscriptCursor, resolvePollingConversationSelection, resolveStarterTaskCategories, resolveStarterTasks, resolveStreamEventConversationID, shouldProcessStreamEvent, shouldUseLiveStream, startPolling, stopPolling, switchConversation, syncMessagesSnapshot, unbindConversationWindowEvents } from './chatRuntime';
import { client, refreshWorkspaceMetadata } from './agentlyClient';
import { getWorkspaceMetadataSnapshot, publishWorkspaceMetadataSnapshot } from './workspaceMetadata';
import { getAgUiHostActivities, replaceAgUiHostActivities } from './aguiHostActivities';
import { applyFeedEvent, clearFeedState, getFeedData, getActiveFeeds } from './toolFeedBus';

vi.mock('./agentlyClient', () => ({
  refreshWorkspaceMetadata: vi.fn(),
  getReportRestoreScope: vi.fn().mockReturnValue('test-session'),
  client: {
    getWorkspaceMetadata: vi.fn(),
    createConversation: vi.fn(),
    getConversation: vi.fn(),
    getTranscript: vi.fn(),
    getFeedData: vi.fn().mockResolvedValue(null),
    listGeneratedFiles: vi.fn().mockResolvedValue([]),
    listPendingElicitations: vi.fn().mockResolvedValue([])
  }
}));

describe('namespace starting task presentation', () => {
  const alpha = 'startertask://alpha/default#review';
  const beta = 'startertask://beta/default#review';
  const legacy = {agentInfos:[{id:'example',starterTasks:[{id:'legacy',title:'Legacy',prompt:'Fallback prompt'}]}],defaults:{agent:'example'}};

  it('clears published and personal task metadata at the authenticated session reset', () => {
    publishWorkspaceMetadataSnapshot({
      namespaceStarterTasks: {tasks:[{id:alpha,title:'Alpha',prompt:'Published'}]},
      starterTaskPreferences: {own:[{id:'own',title:'Own',prompt:'Personal'}]},
    });
    resetConversationSessionRuntime();
    expect(getWorkspaceMetadataSnapshot()).toBeNull();
  });

  it('honors the namespace override, preserves personal prompts, and never renders a revoked ID from preferences', () => {
    const preferences = {hidden:[alpha],order:['personal#own',beta,alpha],own:[{id:'own',title:'Own',prompt:'Personal prompt'}]};
    const metadata = normalizeMetaResponse({...legacy,starterTaskPreferences:preferences,namespaceStarterTasks:{tasks:[
      {id:alpha,title:'Alpha',prompt:'Alpha prompt'},
      {id:beta,title:'Beta',prompt:'Beta prompt'},
    ]}});
    expect(metadata.starterTasks.map(task=>task.id)).toEqual(['personal#own',beta]);
    const withdrawn = normalizeMetaResponse({...legacy,starterTaskPreferences:preferences,namespaceStarterTasks:{tasks:[]}});
    expect(withdrawn.starterTasks.map(task=>task.id)).toEqual(['personal#own']);
    expect(withdrawn.starterTaskPresentationReady).toBe(true);
    const fallback = normalizeMetaResponse({...legacy,starterTaskPreferences:preferences});
    expect(fallback.starterTasks.map(task=>task.id)).toEqual(['personal#own','legacy']);
  });
});

function createStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(String(key));
    }
  };
}

describe('publishActiveConversation', () => {
  it('does not overwrite route or sidebar selection with stale async conversation completion', () => {
    const replaceState = vi.fn();
    const dispatchEvent = vi.fn();
    global.window = {
      location: { pathname: '/conversation/conv-route', port: '5176', hostname: '127.0.0.1' },
      history: { state: null, replaceState },
      localStorage: createStorage(),
      sessionStorage: createStorage(),
      dispatchEvent
    };
    global.CustomEvent = class CustomEvent extends Event {
      constructor(type, init = {}) {
        super(type);
        this.detail = init.detail;
      }
    };

    publishActiveConversation('conv-stale', { identity: { windowId: 'chat/new' } });

    expect(replaceState).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem('agently.selectedConversationId:chat/new')).toBeNull();
    expect(window.location.pathname).toBe('/conversation/conv-route');
  });

  it('does not rewrite the URL even when the calling context still has the published id in its form', () => {
    // Reproduces the conversation-switching bug: user is on conv-route after
    // clicking it in the sidebar; an in-flight load for conv-active (the
    // conversation they just left) finishes and publishActiveConversation is
    // called with conv-active because that context's form still reads
    // conv-active. The URL must not snap back to conv-active — the user is on
    // conv-route now.
    const replaceState = vi.fn((state, _title, url) => {
      window.location.pathname = String(url || '');
    });
    const dispatchEvent = vi.fn();
    global.window = {
      location: { pathname: '/conversation/conv-route', port: '5176', hostname: '127.0.0.1' },
      history: { state: null, replaceState },
      localStorage: createStorage(),
      sessionStorage: createStorage(),
      dispatchEvent
    };
    global.CustomEvent = class CustomEvent extends Event {
      constructor(type, init = {}) {
        super(type);
        this.detail = init.detail;
      }
    };

    const staleContext = {
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return { handlers: { dataSource: { peekFormData: () => ({ id: 'conv-active' }) } } };
        }
        return null;
      }
    };

    publishActiveConversation('conv-active', staleContext);

    expect(replaceState).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe('/conversation/conv-route');
  });

  it('publishes workspace chat without navigating away from the application',()=>{
    const replaceState=vi.fn();
    global.window={location:{pathname:'/',search:'?section=workspaces',hostname:'127.0.0.1'},history:{state:{agentlyShell:{section:'workspaces'}},replaceState},localStorage:createStorage(),sessionStorage:createStorage(),dispatchEvent:vi.fn()};
    publishActiveConversation('workspace-conversation',{identity:{windowId:'chat/new'}});
    expect(replaceState).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?section=workspaces');
    expect(getScopedConversationSelection('chat/new')).toBe('workspace-conversation');
  });

  it('seeds the URL on bootstrap when no conversation is in the path yet', () => {
    // The legitimate case the previous guard tried to handle: there is no
    // route id yet (deep link to /, or just after a fresh new conversation),
    // and a context publishes the id it just bootstrapped onto. We should
    // promote that id into the URL so refreshes keep the user on the same
    // conversation.
    const replaceState = vi.fn((state, _title, url) => {
      window.location.pathname = String(url || '');
    });
    global.window = {
      location: { pathname: '/', port: '5176', hostname: '127.0.0.1' },
      history: { state: null, replaceState },
      localStorage: createStorage(),
      sessionStorage: createStorage(),
      dispatchEvent: () => {}
    };
    global.CustomEvent = class CustomEvent extends Event {
      constructor(type, init = {}) {
        super(type);
        this.detail = init.detail;
      }
    };

    publishActiveConversation('conv-bootstrap', { identity: { windowId: 'chat/new' } });

    expect(replaceState).toHaveBeenCalled();
    expect(window.location.pathname).toBe('/conversation/conv-bootstrap');
  });

  it('keeps an explicit new-conversation route empty when the previous conversation completes late', () => {
    const originalWindow = global.window;
    const replaceState = vi.fn((state, _title, url) => {
      window.location.pathname = String(url || '');
    });
    const dispatchEvent = vi.fn();
    global.window = {
      location: { pathname: '/', port: '5176', hostname: '127.0.0.1' },
      history: { state: null, replaceState },
      localStorage: createStorage(),
      sessionStorage: createStorage(),
      dispatchEvent
    };
    const context = {
      identity: { windowId: 'chat/new' },
      resources: { chat: { explicitNewConversationRequested: true } }
    };

    try {
      publishActiveConversation('conv-previous', context);

      expect(replaceState).not.toHaveBeenCalled();
      expect(dispatchEvent).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/');
    } finally {
      global.window = originalWindow;
    }
  });
});
describe('syncMessagesSnapshot pending elicitation overlay sync', () => {
  it('reconciles pending elicitations returned by transcript/poll for the active conversation', () => {
    setPendingElicitationMock.mockReset();
    removePendingElicitationMock.mockReset();
    replacePendingElicitationsForConversationMock.mockReset();
    const context = {
      resources: { chat: {} },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
              },
            },
          };
        }
        return null;
      },
    };

    const pendingElicitations = [{
      conversationId: 'conv-1',
      elicitationId: 'elic-1',
      content: 'Review the selected site recommendation changes before patching.',
      elicitation: {
        callbackURL: '/v1/api/conversations/conv-1/elicitation/elic-1',
        message: 'Review the selected site recommendation changes before patching.',
        requestedSchema: { type: 'object', properties: { rows: { type: 'array' } } },
      },
    }];

    syncMessagesSnapshot(context, [], 'poll', pendingElicitations);

    expect(replacePendingElicitationsForConversationMock).toHaveBeenCalledWith('conv-1', pendingElicitations);
    expect(setPendingElicitationMock).not.toHaveBeenCalled();
    expect(removePendingElicitationMock).not.toHaveBeenCalled();
  });
});

describe('hydrateMeta', () => {
  it('lets the meta datasource own metadata loading without forcing a second bootstrap fetch', async () => {
    const fetchCollection = vi.fn();
    const metaDS = {
      peekFormData: () => ({ agentOptions: [], modelOptions: [] }),
      fetchCollection,
    };
    const context = {
      Context(name) {
        if (name === 'meta') {
          return {
            handlers: { dataSource: metaDS },
            signals: {
              control: { value: { loading: false } },
              input: { value: { fetch: false } },
            },
          };
        }
        return null;
      },
    };

    await hydrateMeta(context);

    expect(fetchCollection).not.toHaveBeenCalled();
    expect(client.getWorkspaceMetadata).not.toHaveBeenCalled();
  });
});

describe('normalizeMetaResponse', () => {
  it('uses backend capabilities to decide auto-select options', () => {
    const got = normalizeMetaResponse({
      defaults: { agent: 'coder', model: 'openai_gpt-5.2', autoSelectTools: true },
      capabilities: {
        agentAutoSelection: true,
        modelAutoSelection: false,
        compactConversation: true,
        pruneConversation: true
      },
      agentInfos: [{
        id: 'coder',
        name: 'Coder',
        starterTaskCategories: [{ id: 'understand', title: 'Understand', icon: 'tree-structure' }],
        starterTasks: [{ id: 'analyze', categoryId: 'understand', title: 'Analyze', prompt: 'Analyze this repo.' }]
      }],
      modelInfos: [
        { id: 'openai_gpt-5.2', name: 'GPT-5.2' },
        { id: 'openai_o3', name: 'o3 (OpenAI)' }
      ]
    });

    expect(got.defaults.autoSelectTools).toBe(true);
    expect(got.capabilities.agentAutoSelection).toBe(true);
    expect(got.capabilities.modelAutoSelection).toBe(false);
    expect(got.agentOptions[0]).toMatchObject({ value: 'auto', label: 'Auto-select agent' });
    expect(got.agentOptions[1]).toMatchObject({ value: 'coder', label: 'Coder' });
    expect(got.modelOptions[0]).toMatchObject({ value: 'openai_gpt-5.2', label: 'GPT-5.2' });
    expect(got.modelOptions[1]).toMatchObject({ value: 'openai_o3', label: 'o3 (OpenAI)' });
    expect(got.modelOptions.some((entry) => entry?.value === 'auto')).toBe(false);
    expect(got.agentInfos[0].starterTasks[0]).toMatchObject({ id: 'analyze', title: 'Analyze' });
    expect(got.starterTasks[0]).toMatchObject({ id: 'analyze', categoryId: 'understand' });
    expect(got.starterTaskCategories[0]).toMatchObject({ id: 'understand', title: 'Understand', icon: 'tree-structure' });
  });
});

describe('resolveStarterTasks', () => {
  it('preserves workspace-authored outcome text', () => {
    expect(resolveStarterTasks({selectedAgent:'example',agentInfos:[{id:'example',starterTasks:[{id:'a',title:'Example',prompt:'Review',resultLabel:'Inline overview'}]}]})[0].resultLabel).toBe('Inline overview');
  });
  it('preserves an explicit task agent rather than the publishing agent', () => {
    const tasks = resolveStarterTasks({ selectedAgent: 'chatter', agentInfos: [
      { id: 'chatter', name: 'Chatter', starterTasks: [{ id: 'csv', title: 'Analyze CSV', prompt: 'Analyze attached CSV.', resultLabel: 'Inline overview', agentId: 'coder' }] }
    ] });
    expect(tasks[0].agentId).toBe('coder');
  });

  it('merges starter tasks across all agents for auto-select', () => {
    const got = resolveStarterTasks({
      selectedAgent: 'auto',
      agentInfos: [
        { id: 'coder', name: 'Coder', starterTasks: [{ id: 'analyze', title: 'Analyze', prompt: 'Analyze repo.' }] },
        { id: 'chatter', name: 'Chatter', starterTasks: [{ id: 'summarize', title: 'Summarize', prompt: 'Summarize this.' }] }
      ]
    });

    expect(got).toHaveLength(2);
    expect(got[0]).toMatchObject({ id: 'analyze', agentId: 'coder', agentName: 'Coder' });
    expect(got[1]).toMatchObject({ id: 'summarize', agentId: 'chatter', agentName: 'Chatter' });
  });
});

describe('resolveStarterTaskCategories', () => {
  it('preserves workspace order and scopes categories to the selected agent', () => {
    const got = resolveStarterTaskCategories({
      selectedAgent: 'example',
      agentInfos: [
        { id: 'other', starterTaskCategories: [{ id: 'build', title: 'Build' }] },
        { id: 'example', starterTaskCategories: [
          { id: 'plan', title: 'Plan', icon: 'route' },
          { id: 'measure', title: 'Measure', icon: 'chart-line' }
        ] }
      ]
    });

    expect(got.map((entry) => entry.id)).toEqual(['plan', 'measure']);
    expect(got[0]).toMatchObject({ agentId: 'example', icon: 'route' });
  });
});

describe('handleStreamEvent', () => {
  it('does not reactivate an unknown feed when the cached transcript is restored', () => {
    clearFeedState();
    const previousWindow = global.window;
    global.window = { ...previousWindow, location: { ...previousWindow?.location, pathname: '/conversation/conv-unknown' } };
    const form = { id: 'conv-unknown' };
    const context = { resources: {}, identity: { windowId: 'unknown-feed-test' }, Context(name) {
      if (name === 'conversations') return { handlers: { dataSource: { peekFormData: () => form, setFormData: ({ values }) => Object.assign(form, values) } } };
      if (name === 'messages') return { handlers: { dataSource: { setCollection: vi.fn(), setError: vi.fn() } } };
      return null;
    } };
    const chatState = ensureContextResources(context);
    try {
      handleStreamEvent(chatState, context, form.id, { type: 'tool_feed_active', conversationId: form.id, feedId: 'retained', feedData: { rows: [1] } });
      handleStreamEvent(chatState, context, form.id, { type: 'tool_feed_unknown', conversationId: form.id, feedId: 'retained' });
      syncMessagesSnapshot(context, [], 'test');
      expect(chatState.lastTranscriptFeedsByConversation[form.id][0]).toMatchObject({ active: null, activationKnown: false });
      expect(getActiveFeeds().find(feed => feed.conversationId === form.id && feed.feedId.endsWith('::retained'))).toMatchObject({ active: null, activationKnown: false });
      expect(getFeedData('retained', form.id).data.rows).toEqual([1]);
    } finally { clearFeedState(); global.window = previousWindow; }
  });
  it('removes only the resolved elicitation from the overlay bus', () => {
    removePendingElicitationMock.mockReset();
    const chatState = ensureContextResources({ resources: {} });
    const context = {
      resources: { chat: chatState },
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'root-conv' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'root-conv', {
      type: 'elicitation_resolved',
      conversationId: 'root-conv',
      elicitationId: 'elic-a3',
      status: 'accepted',
    });

    expect(removePendingElicitationMock).toHaveBeenCalledWith({
      conversationId: 'root-conv',
      elicitationId: 'elic-a3',
    }, { allConversationsForElicitation: true });
  });


  it('keeps transcript feed cache aligned with live feed active/inactive events', () => {
    const chatState = ensureContextResources({ resources: {} });
    chatState.lastTranscriptFeedsByConversation = {
      'conv-1': [
        { feedId: 'plan', title: 'Plan', itemCount: 1, data: { output: { rows: [{ step: 'old' }] } } }
      ]
    };
    const context = {
      resources: { chat: chatState },
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'tool_feed_active',
      conversationId: 'conv-1',
      feedId: 'changes',
      feedTitle: 'Changes',
      feedItemCount: 2,
      feedData: { output: { changes: [{ path: 'a.go' }, { path: 'b.go' }] } }
    });

    expect(chatState.lastTranscriptFeedsByConversation['conv-1']).toEqual([
      { feedId: 'plan', title: 'Plan', itemCount: 1, data: { output: { rows: [{ step: 'old' }] } } },
      { feedId: 'changes', title: 'Changes', developerOnly: false, itemCount: 2, data: { output: { changes: [{ path: 'a.go' }, { path: 'b.go' }] } } }
    ]);

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'tool_feed_inactive',
      conversationId: 'conv-1',
      feedId: 'plan'
    });

    expect(chatState.lastTranscriptFeedsByConversation['conv-1']).toEqual([
      { feedId: 'changes', title: 'Changes', developerOnly: false, itemCount: 2, data: { output: { changes: [{ path: 'a.go' }, { path: 'b.go' }] } } }
    ]);
  });


  it('does not force transcript refresh on terminal SSE when the same turn was already prefetched terminal state', async () => {
    vi.useFakeTimers();
    const chatState = ensureContextResources({ resources: {} });
    chatState.prefetchedTerminalConversationID = 'conv-1';
    chatState.prefetchedTerminalTurnID = 'turn-1';
    const context = {
      resources: { chat: chatState },
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', running: true }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      handleStreamEvent(chatState, context, 'conv-1', {
        type: 'turn_completed',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        status: 'completed',
        content: 'done'
      });
      expect(chatState.refreshTimer).toBeFalsy();
      expect(chatState.prefetchedTerminalConversationID).toBe('');
      expect(chatState.prefetchedTerminalTurnID).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not force transcript refresh on terminal SSE while terminal hydration is already in progress for the conversation', async () => {
    vi.useFakeTimers();
    const chatState = ensureContextResources({ resources: {} });
    chatState.pendingTerminalHydrationConversationID = 'conv-1';
    const context = {
      resources: { chat: chatState },
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', running: true }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      handleStreamEvent(chatState, context, 'conv-1', {
        type: 'turn_completed',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        status: 'completed',
        content: 'done'
      });
      expect(chatState.refreshTimer).toBeFalsy();
    } finally {
      vi.useRealTimers();
    }
  });




  it('updates conversation form live state from stream lifecycle events', async () => {
    const store = await import('./chatStore.js');
    store.__resetAll();
    const originalWindow = globalThis.window;
    globalThis.window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      location: { pathname: '/conversation/conv-1' }
    };
    const conversationState = { values: { id: 'conv-1', running: false, stage: '', status: '' } };
    const context = {
      resources: { chat: ensureContextResources({ resources: {} }) },
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] })
              }
            }
          };
        }
        return null;
      }
    };

    try {
      handleStreamEvent(context.resources.chat, context, 'conv-1', {
        type: 'model_started',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        assistantMessageId: 'msg-1',
        status: 'thinking',
        model: { provider: 'openai', model: 'gpt-5.4' }
      });
      expect(conversationState.values).toMatchObject({
        running: true,
        stage: 'thinking',
        status: 'thinking'
      });

      handleStreamEvent(context.resources.chat, context, 'conv-1', {
        type: 'tool_call_started',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        assistantMessageId: 'msg-1',
        toolCallId: 'call-1',
        toolMessageId: 'tool-msg-1',
        toolName: 'orchestration/updatePlan',
        status: 'running'
      });
      expect(conversationState.values).toMatchObject({
        running: true,
        stage: 'executing',
        status: 'running'
      });

      handleStreamEvent(context.resources.chat, context, 'conv-1', {
        type: 'linked_conversation_attached',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        assistantMessageId: 'msg-1',
        toolCallId: 'call-1',
        linkedConversationId: 'child-conv-1'
      });
      expect(conversationState.values).toMatchObject({
        running: true,
        stage: 'executing',
        status: 'running'
      });

      handleStreamEvent(context.resources.chat, context, 'conv-1', {
        type: 'elicitation_requested',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        assistantMessageId: 'msg-1',
        elicitationId: 'elic-1',
        status: 'pending',
        content: 'Need input',
        elicitationData: { requestedSchema: { type: 'object' }, deadline: '2026-10-06T18:00:00Z' }
      });
      expect(conversationState.values).toMatchObject({
        running: true,
        stage: 'eliciting',
        status: 'pending'
      });
      expect(setPendingElicitationMock).toHaveBeenLastCalledWith(expect.objectContaining({deadline: '2026-10-06T18:00:00Z'}));

      handleStreamEvent(context.resources.chat, context, 'conv-1', {
        type: 'turn_completed',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        status: 'succeeded'
      });
      expect(conversationState.values).toMatchObject({
        running: false,
        stage: 'done',
        status: 'succeeded'
      });
    } finally {
      globalThis.window = originalWindow;
    }
  });

  it('requires conversation ids on stream events instead of deriving them from the subscription', () => {
    expect(resolveStreamEventConversationID({ type: 'text_delta' }, 'conv-1')).toBe('');
    expect(shouldProcessStreamEvent({
      payload: { type: 'text_delta' },
      subscribedConversationID: 'conv-1',
      visibleConversationID: 'conv-1'
    })).toBe(false);
  });

  it('ignores events for conversations outside the active subscriber window', () => {
    expect(shouldProcessStreamEvent({
      payload: { type: 'text_delta', conversationId: 'conv-2' },
      subscribedConversationID: 'conv-1',
      visibleConversationID: 'conv-1'
    })).toBe(false);
  });

  it('ignores old-stream events while switching to another conversation', () => {
    expect(shouldProcessStreamEvent({
      payload: { type: 'text_delta', conversationId: 'conv-old' },
      subscribedConversationID: 'conv-old',
      visibleConversationID: 'conv-old',
      switchingConversationID: 'conv-new'
    })).toBe(false);
    expect(shouldProcessStreamEvent({
      payload: { type: 'text_delta', conversationId: 'conv-new' },
      subscribedConversationID: 'conv-new',
      visibleConversationID: 'conv-old',
      switchingConversationID: 'conv-new'
    })).toBe(true);
  });

  it('ignores summary-mode execution events so maintenance work does not reanimate the live card', () => {
    const chatState = {
      liveRows: [],
      lastHasRunning: false,
      activeConversationID: 'conv-1',
      runningTurnId: 'turn-1',
      activeStreamTurnId: 'turn-1'
    };
    const context = {
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'model_started',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      assistantMessageId: 'summary-msg-1',
      status: 'thinking',
      mode: 'summary'
    });

    expect(chatState.liveRows).toEqual([]);
  });

  it('ignores intake-phase streaming content while still allowing non-streaming lifecycle events elsewhere', () => {
    const chatState = {
      liveRows: [],
      lastHasRunning: false,
      activeConversationID: 'conv-1',
      runningTurnId: 'turn-1',
      activeStreamTurnId: 'turn-1'
    };
    const context = {
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'narration',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      assistantMessageId: 'intake-msg-1',
      content: 'Classifying request…',
      status: 'thinking',
      phase: 'intake'
    });

    expect(chatState.liveRows).toEqual([]);
  });

  it('does not reference a raw MessageEvent when given a parsed SSE payload', () => {
    const chatState = { liveRows: [], lastHasRunning: false };
    expect(() => handleStreamEvent(chatState, {}, 'conv-1', {
      type: 'unknown_event',
      conversationId: 'conv-1',
      content: 'hello'
    })).not.toThrow();
  });



  it('ignores late execution events after the turn is already terminal', () => {
    const setCollection = vi.fn();
    const setFormData = vi.fn();
    const chatState = {
      liveRows: [{
        id: 'assistant:turn-1:live',
        role: 'assistant',
        turnId: 'turn-1',
        status: 'completed',
        turnStatus: 'completed',
        content: 'Final answer',
        executionGroups: [{
          assistantMessageId: 'msg-1',
          status: 'completed',
          modelSteps: [{ modelCallId: 'msg-1', status: 'completed' }],
          toolSteps: [],
          toolCallsPlanned: []
        }],
        createdAt: '2026-03-31T10:00:00Z'
      }],
      lastHasRunning: false,
      terminalTurns: { 'turn-1': '2026-03-31T10:00:10Z' }
    };
    const context = {
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection,
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'model_started',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      assistantMessageId: 'msg-1',
      status: 'streaming',
      model: { provider: 'openai', model: 'gpt-5.2' }
    });

    expect(chatState.liveRows[0].status).toBe('completed');
    expect(chatState.liveRows[0].turnStatus).toBe('completed');
    expect(chatState.lastHasRunning).toBe(false);
    expect(setCollection).not.toHaveBeenCalled();
    expect(setFormData).not.toHaveBeenCalled();
  });

  it('publishes sidebar activity for hidden conversation terminal events', () => {
    const chatState = { liveRows: [], lastHasRunning: false };
    const received = [];
    const eventTarget = new EventTarget();
    const mockWindow = {
      addEventListener: eventTarget.addEventListener.bind(eventTarget),
      removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
      dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    const originalWindow = globalThis.window;
    const originalCustomEvent = globalThis.CustomEvent;
    globalThis.window = mockWindow;
    globalThis.CustomEvent = mockWindow.CustomEvent;
    const handler = (event) => received.push(event?.detail || {});
    mockWindow.addEventListener('agently:conversation-activity', handler);
    try {
      const context = {
        identity: { windowId: 'linked-child' },
        Context(name) {
          if (name === 'conversations') {
            return {
              handlers: {
                dataSource: {
                  peekFormData: () => ({ id: 'child-conv' }),
                  setFormData: vi.fn()
                }
              }
            };
          }
          if (name === 'messages') {
            return {
              handlers: {
                dataSource: {
                  setCollection: vi.fn(),
                  setError: vi.fn()
                }
              }
            };
          }
          return null;
        }
      };

      handleStreamEvent(chatState, context, 'child-conv', {
        type: 'turn_completed',
        conversationId: 'parent-conv',
        turnId: 'turn-1',
        status: 'succeeded'
      });
    } finally {
      mockWindow.removeEventListener('agently:conversation-activity', handler);
      globalThis.window = originalWindow;
      globalThis.CustomEvent = originalCustomEvent;
    }

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      id: 'parent-conv',
      type: 'turn_completed',
      turnId: 'turn-1',
      status: 'succeeded'
    });
  });

  it('publishes conversation meta updates from SSE control path', () => {
    const chatState = { liveRows: [], lastHasRunning: false, streamTracker: { applyEvent: vi.fn() } };
    const received = [];
    const eventTarget = new EventTarget();
    const mockWindow = {
      addEventListener: eventTarget.addEventListener.bind(eventTarget),
      removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
      dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    const originalWindow = globalThis.window;
    const originalCustomEvent = globalThis.CustomEvent;
    globalThis.window = mockWindow;
    globalThis.CustomEvent = mockWindow.CustomEvent;
    const handler = (event) => received.push(event?.detail || {});
    mockWindow.addEventListener('agently:conversation-meta-updated', handler);
    try {
      const context = {
        identity: { windowId: 'chat/main' },
        Context() { return null; }
      };
      handleStreamEvent(chatState, context, 'conv-1', {
        type: 'conversation_meta_updated',
        conversationId: 'conv-1',
        patch: { title: 'Project 4821 Underpacing', summary: 'underpacing' }
      });
    } finally {
      mockWindow.removeEventListener('agently:conversation-meta-updated', handler);
      globalThis.window = originalWindow;
      globalThis.CustomEvent = originalCustomEvent;
    }

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      id: 'conv-1',
      patch: { title: 'Project 4821 Underpacing', summary: 'underpacing' }
    });
  });

  it('publishes normalized conversation meta updates from terminal SSE events', () => {
    const chatState = { liveRows: [], lastHasRunning: true, streamTracker: { applyEvent: vi.fn(), reset: vi.fn() } };
    const received = [];
    const eventTarget = new EventTarget();
    const mockWindow = {
      addEventListener: eventTarget.addEventListener.bind(eventTarget),
      removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
      dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
      CustomEvent: class extends Event {
        constructor(name, init = {}) {
          super(name);
          this.detail = init.detail;
        }
      }
    };
    const originalWindow = globalThis.window;
    const originalCustomEvent = globalThis.CustomEvent;
    globalThis.window = mockWindow;
    globalThis.CustomEvent = mockWindow.CustomEvent;
    const handler = (event) => received.push(event?.detail || {});
    mockWindow.addEventListener('agently:conversation-meta-updated', handler);
    try {
      const conversationState = { values: { id: 'conv-1', running: true, stage: 'executing', status: 'running' } };
      const setFormData = vi.fn((next) => {
        conversationState.values = next.values;
      });
      const context = {
        identity: { windowId: 'chat/main' },
        Context(name) {
          if (name === 'conversations') {
            return {
              handlers: {
                dataSource: {
                  peekFormData: () => conversationState.values,
                  setFormData
                }
              }
            };
          }
          if (name === 'messages') {
            return {
              handlers: {
                dataSource: {
                  setCollection: vi.fn(),
                  setError: vi.fn()
                }
              }
            };
          }
          return null;
        }
      };

      handleStreamEvent(chatState, context, 'conv-1', {
        type: 'turn_completed',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        status: 'succeeded'
      });
    } finally {
      mockWindow.removeEventListener('agently:conversation-meta-updated', handler);
      globalThis.window = originalWindow;
      globalThis.CustomEvent = originalCustomEvent;
    }

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual({
      id: 'conv-1',
      patch: {
        running: false,
        stage: 'done',
        status: 'succeeded'
      }
    });
  });












  it('stores deterministic terminal turn markers from the terminal payload', () => {
    const originalWindow = globalThis.window;
    globalThis.window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      location: { pathname: '/conversation/conv-1' }
    };
    const chatState = {
      liveRows: [],
      lastHasRunning: true,
      activeConversationID: 'conv-1',
      activeStreamTurnId: 'turn-1',
      runningTurnId: 'turn-1'
    };
    const context = {
      identity: { windowId: 'chat/main' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      client.getTranscript.mockClear();
      handleStreamEvent(chatState, context, 'conv-1', {
        type: 'turn_completed',
        conversationId: 'conv-1',
        turnId: 'turn-1',
        status: 'succeeded',
        createdAt: '2026-03-16T10:00:10Z'
      });

      expect(chatState.terminalTurns).toMatchObject({
        'turn-1': '2026-03-16T10:00:10Z'
      });
    } finally {
      globalThis.window = originalWindow;
    }
  });



  it('ignores late post-terminal execution events for the completed turn id', () => {
    const chatState = {
      terminalTurns: {},
      liveRows: [],
      transcriptRows: [],
      streamTracker: { canonicalState: { activeTurnId: null }, applyEvent: vi.fn() },
      runningTurnId: 'turn-1',
      activeStreamTurnId: 'turn-1',
      lastHasRunning: true,
    };
    const setCollection = vi.fn();
    const setFormData = vi.fn();
    const context = {
      resources: { chat: chatState },
      Context(name) {
        if (name === 'messages') {
          return { handlers: { dataSource: { setCollection, peekFormData: () => ({}) } } };
        }
        if (name === 'conversations') {
          return { handlers: { dataSource: { peekFormData: () => ({ id: 'conv-1', running: true }), setFormData } } };
        }
        if (name === 'meta') {
          return { handlers: { dataSource: { peekFormData: () => ({}) } } };
        }
        return null;
      }
    };

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'turn_completed',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      status: 'succeeded',
      createdAt: '2026-03-16T10:00:10Z'
    });

    expect(chatState.terminalTurns).toMatchObject({
      'turn-1': '2026-03-16T10:00:10Z'
    });

    handleStreamEvent(chatState, context, 'conv-1', {
      type: 'model_started',
      conversationId: 'conv-1',
      turnId: 'turn-1',
      assistantMessageId: 'assistant-late',
      status: 'running',
      model: { provider: 'openai', model: 'gpt-5.4' }
    });

    expect(chatState.streamTracker.applyEvent).not.toHaveBeenCalled();
  });
});

describe('dsTick', () => {
  it('refreshes accepted elicitation past stale stream ownership and keeps recovery until completion', async () => {
    const store = await import('./chatStore.js');
    installChatStoreMirror(store);
    const id = 'conv-resume-elicitation';
    store.onSSE(id, {type: 'turn_started', conversationId: id, turnId: 'turn-resume'});
    store.onSSE(id, {type: 'elicitation_requested', conversationId: id, turnId: 'turn-resume', elicitationId: 'ask-resume', status: 'pending'});
    const form = {values: {id}};
    const context = {resources: {chat: {liveOwnedConversationID: id, liveOwnedTurnIds: ['turn-resume'], runningTurnId: 'turn-resume', activeStreamTurnId: 'turn-resume', lastHasRunning: true}},
      Context(name) {return name === 'conversations' ? {handlers: {dataSource: {peekFormData: () => form.values, setFormData: ({values}) => {form.values = values;}}}} : null;}};
    client.getTranscript.mockReset();
    client.listPendingElicitations.mockResolvedValue([]);
    client.getTranscript.mockResolvedValueOnce({conversation: {conversationId: id, turns: [{turnId: 'turn-resume', status: 'running', elicitation: {elicitationId: 'ask-resume', status: 'accepted'}}]}});
    await refreshAfterElicitationResolution(context, {conversationID: id, elicitationID: 'ask-resume', turnID: 'turn-resume', action: 'submit'});
    expect(client.getTranscript).toHaveBeenCalledTimes(1);
    expect(removePendingElicitationMock).toHaveBeenCalledWith({elicitationId: 'ask-resume'}, {allConversationsForElicitation: true});
    expect(store.getState(id).turns[0].elicitation.status).toBe('accepted');
    expect(context.resources.chat.elicitationRecoveryConversationID).toBe(id);
    client.getTranscript.mockResolvedValueOnce({conversation: {conversationId: id, turns: [{turnId: 'turn-resume', status: 'completed', elicitation: {elicitationId: 'ask-resume', status: 'accepted'}}]}});
    await dsTick(context, {conversationID: id});
    expect(client.getTranscript).toHaveBeenCalledTimes(2);
    expect(context.resources.chat.elicitationRecoveryConversationID).toBe('');
    expect(context.resources.chat.lastHasRunning).toBe(false);
    expect(store.getState(id).turns[0].lifecycle).toBe('completed');
    stopPolling(context);
    store.reset(id);
  });

  it('recovers the app-wide null-context overlay through only its matching polling owner', async () => {
    const contextFor = (id, windowId) => ({identity: {windowId}, resources: {chat: {lastHasRunning: true, runningTurnId: 'turn-overlay', stream: {close: vi.fn()}}}, Context(name) {
      return name === 'conversations' ? {handlers: {dataSource: {peekFormData: () => ({id}), setFormData: vi.fn()}}} : null;
    }});
    const matching = contextFor('conv-overlay-null', 'chat/overlay-owner');
    const other = contextFor('conv-other-window', 'chat/other-owner');
    startPolling(matching);
    startPolling(other);
    client.getTranscript.mockReset();
    client.getTranscript.mockResolvedValue({conversation: {conversationId: 'conv-overlay-null', turns: [{turnId: 'turn-overlay', status: 'running', elicitation: {elicitationId: 'ask-overlay', status: 'accepted'}}]}});
    client.listPendingElicitations.mockResolvedValue([]);
    try {
      await refreshAfterElicitationResolution(null, {conversationID: 'conv-overlay-null', elicitationID: 'ask-overlay', turnID: 'turn-overlay', action: 'submit'});
      expect(matching.resources.chat.elicitationRecoveryConversationID).toBe('conv-overlay-null');
      expect(matching.resources.chat.elicitationRecoveryID).toBe('ask-overlay');
      expect(other.resources.chat.elicitationRecoveryConversationID).toBeUndefined();
      expect(client.getTranscript).toHaveBeenCalledWith(expect.objectContaining({conversationId: 'conv-overlay-null'}), undefined);
      const calls = client.getTranscript.mock.calls.length;
      await refreshAfterElicitationResolution(null, {conversationID: 'conv-not-mounted', elicitationID: 'unknown'});
      expect(client.getTranscript).toHaveBeenCalledTimes(calls);
    } finally {
      stopPolling(matching);
      stopPolling(other);
      (await import('./chatStore.js')).reset('conv-overlay-null');
    }
  });

  it('restores a past conversation workspace from the route while the main chat form is empty', async () => {
    const previousWindow = global.window;
    global.window = {
      location: { pathname: '/conversation/conv-route-restore' },
      sessionStorage: createStorage(),
      dispatchEvent: vi.fn(),
    };
    client.getTranscript.mockReset();
    client.getTranscript.mockResolvedValueOnce({ conversation: {
      conversationId: 'conv-route-restore',
      turns: [{
        turnId: 'turn-open', status: 'succeeded', execution: { pages: [{ toolSteps: [{
          toolName: 'ui/window/get', status: 'completed', responsePayload: { window: {
            windowId: 'recordList__conv-route-restore', windowKey: 'recordList',
            conversationId: 'conv-route-restore', parentKey: MAIN_CHAT_WINDOW_ID,
            presentation: 'hosted', region: 'chat.top',
            workspaceObject: { version: 1, objectId: 'workspace:recordList__conv-route-restore',
              origin: { turnId: 'turn-open' }, lifecycle: { state: 'ready' } },
          } },
        }] }] },
      }],
    } });
    const context = {
      identity: { windowId: MAIN_CHAT_WINDOW_ID }, resources: { chat: {} },
      Context(name) {
        if (name === 'conversations') return { handlers: { dataSource: {
          peekFormData: () => ({ id: '' }), setFormData: vi.fn(),
        } } };
        return null;
      },
    };
    try {
      await dsTick(context, { conversationID: 'conv-route-restore', allowLiveHydration: true });
      expect(getScopedWorkspaceWindowsState('conv-route-restore')).toEqual([
        expect.objectContaining({ windowId: 'recordList__conv-route-restore',
          workspaceObject: expect.objectContaining({ lifecycle: expect.objectContaining({ state: 'ready' }) }) }),
      ]);
    } finally {
      global.window = previousWindow;
    }
  });

  it('does not fetch transcript for the active live-owned conversation', async () => {
    client.getTranscript.mockReset();
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: 'conv-1',
          liveOwnedTurnIds: ['turn-1'],
          runningTurnId: 'turn-1',
          activeStreamTurnId: 'turn-1',
          lastHasRunning: true,
          transcriptRows: [{ id: 'user:turn-1', role: 'user', turnId: 'turn-1', content: 'hi' }],
          liveRows: [{ id: 'assistant:turn-1:live', role: 'assistant', turnId: 'turn-1' }],
          lastQueuedTurns: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    const result = await dsTick(context, { conversationID: 'conv-1' });

    expect(client.getTranscript).not.toHaveBeenCalled();
    expect(result?.deferredToLiveStream).toBe(true);
    expect(result?.conversationID).toBe('conv-1');
  });

  it('does not fetch transcript during live bootstrap before the first turn id arrives', async () => {
    client.getTranscript.mockReset();
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: 'conv-1',
          liveOwnedTurnIds: [],
          runningTurnId: '',
          activeStreamTurnId: '',
          activeStreamPrompt: 'recommend frequency cap for ctv',
          lastHasRunning: false,
          transcriptRows: [],
          liveRows: [],
          lastQueuedTurns: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', running: false }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    const result = await dsTick(context, { conversationID: 'conv-1' });

    expect(client.getTranscript).not.toHaveBeenCalled();
    expect(result?.deferredToLiveStream).toBe(true);
    expect(result?.conversationID).toBe('conv-1');
  });


  it('promotes a transcript-discovered running conversation onto live stream transport', async () => {
    client.getTranscript.mockReset();
    client.listGeneratedFiles.mockReset();
    client.listGeneratedFiles.mockResolvedValue([]);
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-live-promote',
        turns: [
          {
            turnId: 'turn-live-promote',
            status: 'running',
            user: { messageId: 'user-1', content: 'hi' }
          }
        ]
      },
      feeds: []
    });
    const close = vi.fn();
    client.streamEvents = vi.fn(() => ({ close }));
    const context = {
      resources: {
        chat: {
          transcriptRows: [],
          liveRows: [],
          renderRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeStreamTurnId: '',
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-live-promote', running: false }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({})
              }
            }
          };
        }
        return null;
      }
    };

    await dsTick(context, { conversationID: 'conv-live-promote' });

    expect(client.streamEvents).toHaveBeenCalledWith('conv-live-promote', expect.any(Object));
  });
});

describe('createNewConversation', () => {
  it('prefers persisted auto agent for a fresh draft conversation', async () => {
    const conversationState = { values: { id: 'old', agent: 'chatter', model: 'openai_gpt-5.4' } };
    const metaState = { values: { agent: 'chatter', defaults: { agent: 'chatter', model: 'openai_gpt-5.4', embedder: 'openai_text' } } };
    const context = {
      resources: {
        chat: {
          activeConversationID: 'conv-old',
          lastConversationID: 'conv-old'
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => metaState.values,
                setFormData: ({ values }) => { metaState.values = values; }
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    globalThis.localStorage = {
      getItem: (key) => (key === 'agently.selectedAgent' ? 'auto' : ''),
      setItem: vi.fn()
    };
    await createNewConversation(context);

    expect(conversationState.values.agent).toBe('auto');
    expect(metaState.values.agent).toBe('auto');
    expect(context.resources.chat.activeConversationID).toBe('');
    expect(context.resources.chat.lastConversationID).toBe('');
    expect(context.resources.chat.explicitNewConversationRequested).toBe(true);
  });

  it('clears persisted composer drafts for current and pending conversations on explicit new conversation', async () => {
    const store = {
      'forge.composerDrafts.v1': JSON.stringify({
        'conv-old': 'stale draft',
        '__pending__': 'starter prompt',
        'conv-keep': 'keep me'
      })
    };
    const sessionStorage = {
      getItem: (key) => store[key] || null,
      setItem: (key, value) => { store[key] = String(value); }
    };
    const originalWindow = global.window;
    global.window = { sessionStorage };
    markPendingConversationBootstrap('conv-old');

    const conversationState = { values: { id: 'conv-old', agent: 'example', queuedTurns: [] } };
    const metaState = { values: { agent: 'example', defaults: { agent: 'example' } } };
    const context = {
      resources: {},
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => metaState.values,
                setFormData: ({ values }) => { metaState.values = values; }
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      await createNewConversation(context);
      const parsed = JSON.parse(store['forge.composerDrafts.v1']);
      expect(parsed['conv-old']).toBeUndefined();
      expect(parsed['__pending__']).toBeUndefined();
      expect(parsed['conv-keep']).toBe('keep me');
      expect(hasPendingConversationBootstrap('conv-old')).toBe(false);
    } finally {
      clearPendingConversationBootstrap('conv-old');
      global.window = originalWindow;
    }
  });
});

describe('isConversationLiveish', () => {
  it('lets the latest terminal turn override stale conversation-level running state', () => {
    expect(isConversationLiveish({
      status: 'running',
      turns: [
        { turnId: 'old', status: 'failed', createdAt: '2026-09-12T10:00:00Z' },
        { turnId: 'resumed', status: 'completed', createdAt: '2026-09-12T10:05:00Z' },
      ],
    })).toBe(false);
  });

  it('treats a latest running turn as live even when conversation metadata is stale', () => {
    expect(isConversationLiveish({
      status: 'succeeded',
      turns: [
        { turnId: 'old', status: 'completed', createdAt: '2026-09-12T10:00:00Z' },
        { turnId: 'active', status: 'running', createdAt: '2026-09-12T10:05:00Z' },
      ],
    })).toBe(true);
  });
});

describe('switchConversation', () => {
  beforeEach(() => {
    client.getConversation.mockReset();
    client.getTranscript.mockReset();
    client.listGeneratedFiles.mockReset();
    client.listGeneratedFiles.mockResolvedValue([]);
    clearFeedState();
  });

  it('rejects a settled bootstrap snapshot stored under another conversation id', () => {
    cacheSettledConversationBootstrapSnapshot('conv-target', {
      conversation: { id: 'conv-other', status: 'succeeded' },
      turns: [{ turnId: 'turn-other', status: 'completed' }],
      pendingElicitations: [],
      generatedFiles: []
    });

    expect(getSettledConversationBootstrapSnapshot('conv-target')).toBeNull();
  });

  it('rejects and evicts non-terminal turns from the settled bootstrap cache', () => {
    cacheSettledConversationBootstrapSnapshot('conv-running', {
      conversation: { id: 'conv-running', status: 'canceled' },
      turns: [{ turnId: 'turn-running', status: 'running' }],
      pendingElicitations: [],
      generatedFiles: []
    });
    expect(getSettledConversationBootstrapSnapshot('conv-running')).toBeNull();

    const completedTurn = { turnId: 'turn-completed', status: 'completed' };
    cacheSettledConversationBootstrapSnapshot('conv-mutated', {
      conversation: { id: 'conv-mutated', status: 'succeeded' },
      turns: [completedTurn],
      pendingElicitations: [],
      generatedFiles: []
    });
    expect(getSettledConversationBootstrapSnapshot('conv-mutated')).not.toBeNull();
    completedTurn.status = 'thinking';
    expect(getSettledConversationBootstrapSnapshot('conv-mutated')).toBeNull();
  });

  it('clears the previous transcript before the target conversation request settles', async () => {
    const messageState = { collection: [{ id: 'old-msg', role: 'assistant', content: 'stale report' }] };
    const conversationState = { values: { id: 'conv-old', queuedTurns: [] } };
    let resolveConversation;
    const pendingConversation = new Promise((resolve) => {
      resolveConversation = resolve;
    });
    const context = {
      resources: {
        chat: {
          lastSinceCursor: 'old-msg',
          lastConversationID: 'conv-old',
          transcriptRows: [{ id: 'old-msg', role: 'assistant', content: 'stale report' }],
          renderRows: [],
          liveRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeConversationID: 'conv-old',
        }
      },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    };

    client.getConversation.mockReturnValueOnce(pendingConversation);

    const switching = switchConversation(context, 'conv-target');
    await Promise.resolve();

    expect(messageState.collection).toEqual([]);
    expect(context.resources.chat.switchingConversationID).toBe('conv-target');

    resolveConversation(null);
    await switching;
  });

  it('releases the switching latch when conversation lookup fails', async () => {
    const conversationState = { values: { id: 'conv-old', queuedTurns: [] } };
    const context = {
      resources: { chat: { activeConversationID: 'conv-old' } },
      Context(name) {
        if (name === 'messages') {
          return { handlers: { dataSource: { setCollection: vi.fn(), setError: vi.fn() } } };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    };
    client.getConversation.mockRejectedValueOnce(new Error('temporary conversation lookup failure'));

    await expect(enqueueConversationSwitch(context, 'conv-target')).rejects.toThrow('temporary conversation lookup failure');

    expect(context.resources.chat.switchingConversationID).toBe('');
    expect(context.resources.chat.switchQueue).toBeNull();
    expect(context.resources.chat.switchQueueTarget).toBe('');
  });

  it('starts the latest conversation switch without waiting for the previous request', async () => {
    const pending = new Map();
    const messageState = { collection: [] };
    const conversationState = { values: { id: 'conv-old', queuedTurns: [] } };
    const context = {
      resources: { chat: {} },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    };
    client.getConversation.mockImplementation((conversationID) => new Promise((resolve) => {
      pending.set(conversationID, resolve);
    }));

    const first = enqueueConversationSwitch(context, 'conv-first');
    const latest = enqueueConversationSwitch(context, 'conv-latest');
    await Promise.resolve();

    expect(client.getConversation).toHaveBeenCalledWith('conv-first', {includeTranscript: false});
    expect(client.getConversation).toHaveBeenCalledWith('conv-latest', {includeTranscript: false});
    expect(context.resources.chat.requestedConversationID).toBe('conv-latest');

    pending.get('conv-first')?.(null);
    pending.get('conv-latest')?.(null);
    await Promise.all([first, latest]);
    expect(context.resources.chat.requestedConversationID).toBe('');
  });

  it('resets stale transcript cursor when bootstrap already set the target conversation id', async () => {
    const messageState = { collection: [{ id: 'old-msg', role: 'assistant', content: 'stale' }] };
    const conversationState = { values: { id: 'conv-target', queuedTurns: [] } };
    const context = {
      resources: {
        chat: {
          lastSinceCursor: 'msg-from-other-conversation',
          lastConversationID: 'conv-old',
          transcriptRows: [{ id: 'old-user', role: 'user', turnId: 'turn-old', content: 'old' }],
          renderRows: [],
          liveRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeConversationID: 'conv-old',
        }
      },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    client.getConversation.mockResolvedValueOnce({ id: 'conv-target', title: 'target', status: 'succeeded' });
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-target',
        turns: [
          {
            turnId: 'turn-target',
            status: 'completed',
            user: { messageId: 'user-target', content: 'new conversation content' }
          }
        ]
      },
      feeds: []
    });
    client.streamEvents = vi.fn(() => ({ close: vi.fn() }));
    client.listGeneratedFiles.mockResolvedValueOnce([]);

    await switchConversation(context, 'conv-target');

    expect(client.getTranscript).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-target',
        since: undefined,
        includeFeeds: false
      }),
      undefined
    );
    expect(context.resources.chat.lastConversationID).toBe('conv-target');
    expect(context.resources.chat.lastSinceCursor).toBe('user-target');
    expect(messageState.collection).toEqual(expect.any(Array));
  });

  it('uses SSE only when joining a live conversation started by another client', async () => {
    const messageState = { collection: [] };
    const conversationState = { values: { id: 'conv-live-target', queuedTurns: [] } };
    const context = {
      resources: {
        chat: {
          lastSinceCursor: '',
          lastConversationID: 'conv-live-target',
          transcriptRows: [],
          renderRows: [],
          liveRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeConversationID: 'conv-live-target',
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    client.getConversation.mockResolvedValueOnce({ id: 'conv-live-target', title: 'live', status: 'running' });
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-live-target',
        turns: []
      },
      feeds: []
    });
    client.streamEvents = vi.fn(() => ({ close: vi.fn() }));
    client.listGeneratedFiles.mockResolvedValueOnce([]);

    await switchConversation(context, 'conv-live-target');

    expect(client.streamEvents).toHaveBeenCalledWith('conv-live-target', expect.any(Object));
    expect(client.getTranscript).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 'conv-live-target',
        includeModelCalls: true,
        includeToolCalls: true,
        includeModelPayloads: false,
        includeToolPayloads: false,
      }),
      undefined,
    );
    expect(messageState.collection).toEqual(expect.any(Array));
  });

  it('does not connect stream for a visible conversation that is already completed', async () => {
    const messageState = { collection: [] };
    const conversationState = { values: { id: 'conv-idle-target', queuedTurns: [] } };
    const context = {
      resources: {
        chat: {
          lastSinceCursor: '',
          lastConversationID: 'conv-idle-target',
          transcriptRows: [],
          renderRows: [],
          liveRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeConversationID: 'conv-idle-target',
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    client.getConversation.mockResolvedValueOnce({ id: 'conv-idle-target', title: 'idle', status: '' });
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-idle-target',
        turns: []
      },
      feeds: []
    });
    client.streamEvents = vi.fn(() => ({ close: vi.fn() }));
    client.listGeneratedFiles.mockResolvedValueOnce([]);

    await switchConversation(context, 'conv-idle-target');

    expect(client.streamEvents).not.toHaveBeenCalled();
  });

  it('uses live stream for the current conversation only when live state is present', () => {
    const completedContext = {
      resources: {
        chat: {
          activeConversationID: 'conv-done',
          liveOwnedConversationID: '',
          runningTurnId: '',
          activeStreamTurnId: '',
          liveOwnedTurnIds: [],
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-done', running: false, status: 'succeeded' })
              }
            }
          };
        }
        return null;
      }
    };

    const runningContext = {
      resources: {
        chat: {
          activeConversationID: 'conv-live',
          liveOwnedConversationID: '',
          runningTurnId: 'turn-live',
          activeStreamTurnId: '',
          liveOwnedTurnIds: [],
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-live', running: true, status: 'running' })
              }
            }
          };
        }
        return null;
      }
    };

    expect(shouldUseLiveStream(completedContext, 'conv-done')).toBe(false);
    expect(shouldUseLiveStream(runningContext, 'conv-live')).toBe(true);
  });

  it('clears feeds for the previously active conversation even when the form id is blank', async () => {
    applyFeedEvent({
      type: 'tool_feed_active',
      feedId: 'plan',
      conversationId: 'conv-old',
      feedTitle: 'Plan',
      feedItemCount: 1,
      feedData: { output: { rows: [{ id: 1 }] } },
    });
    applyFeedEvent({
      type: 'tool_feed_active',
      feedId: 'changes',
      conversationId: 'conv-keep',
      feedTitle: 'Changes',
      feedItemCount: 1,
      feedData: { output: { changes: [{ path: 'keep.go' }] } },
    });

    const messageState = { collection: [] };
    const conversationState = { values: { id: '', queuedTurns: [] } };
    const context = {
      resources: {
        chat: {
          lastSinceCursor: '',
          lastConversationID: 'conv-old',
          transcriptRows: [],
          renderRows: [],
          liveRows: [],
          lastQueuedTurns: [],
          lastHasRunning: false,
          runningTurnId: '',
          activeConversationID: 'conv-old',
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    client.createConversation.mockResolvedValueOnce({ id: 'conv-new', title: 'New chat' });

    await createNewConversation(context);

    expect(getFeedData('plan', 'conv-old')).toBeNull();
    expect(getFeedData('changes', 'conv-keep')?.data?.output?.changes).toEqual([{ path: 'keep.go' }]);
  });

  it('skips redundant settled self-switch for the already active hydrated conversation', async () => {
    client.getConversation.mockClear();
    client.getTranscript.mockClear();
    const setFormData = vi.fn();
    const context = {
      resources: {
        chat: {
          transcriptRows: [{ id: 'row-1', role: 'user', turnId: 'turn-1', content: 'show order 2656980' }],
          lastHasRunning: false,
          lastConversationID: 'conv-1',
          switchingConversationID: '',
        }
      },
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', status: 'succeeded', running: false, title: 'Show ad order 2656980' }),
                setFormData
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    await switchConversation(context, 'conv-1');

    expect(client.getConversation).not.toHaveBeenCalled();
    expect(client.getTranscript).not.toHaveBeenCalled();
    expect(setFormData).not.toHaveBeenCalled();
  });

  it('hydrates from settled bootstrap cache on conversation switch without refetching conversation or transcript', async () => {
    client.getConversation.mockClear();
    client.getTranscript.mockClear();
    const setFormData = vi.fn();
    const context = {
      resources: {
        chat: {
          transcriptRows: [],
          renderRows: [],
          liveRows: [],
          generatedFiles: [],
          lastHasRunning: false,
          lastConversationID: '',
          switchingConversationID: '',
        }
      },
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', status: 'succeeded', running: false, title: 'Show ad order 2656980' }),
                setFormData
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    cacheSettledConversationBootstrapSnapshot('conv-1', {
      conversation: { id: 'conv-1', title: 'Show ad order 2656980', status: 'succeeded' },
      turns: [
        {
          turnId: 'turn-1',
          status: 'completed',
          user: { messageId: 'user-1', content: 'show order 2656980' },
          assistant: { final: { messageId: 'assistant-1', content: 'done' } },
          messages: [{ messageId: 'assistant-1', role: 'assistant', content: 'done', status: 'completed' }]
        }
      ],
      pendingElicitations: [],
      generatedFiles: []
    });

    const previousGetGoal=client.getGoal;
    let releaseGoal;
    client.getGoal=vi.fn(()=>new Promise(resolve=>{releaseGoal=resolve;}));
    let completed=false;
    const switching=switchConversation(context,'conv-1').then(()=>{completed=true;});
    try {
      await Promise.resolve();await Promise.resolve();
      expect(client.getGoal).toHaveBeenCalled();
      expect(completed).toBe(true);
      expect(client.getConversation).not.toHaveBeenCalled();
      expect(client.getTranscript).not.toHaveBeenCalled();
      expect(setFormData).toHaveBeenCalled();
    } finally {
      releaseGoal?.(null);await switching;client.getGoal=previousGetGoal;
    }
  });
});

describe('bindConversationWindowEvents', () => {
  it('rereads a mounted chat and reattaches its observer once its reset session is authorized', async () => {
    const originalWindow = globalThis.window;
    const stubWindow = new EventTarget();
    stubWindow.location = { pathname: '/conversation/settled-chat' };
    globalThis.window = stubWindow;
    const form = { id: 'settled-chat', status: 'succeeded' };
    const context = {
      identity: { windowId: 'chat/session-recovery' },
      resources: { chat: { lastSinceCursor: 'prior-session-message' } },
      Context: name => name === 'conversations'
        ? { handlers: { dataSource: { peekFormData: () => form } } }
        : null,
    };
    const oldStream = { close: vi.fn() };
    client.observesNativeWork = vi.fn(() => true);
    client.streamEvents = vi.fn().mockReturnValueOnce(oldStream).mockImplementation(() => ({ close: vi.fn() }));
    client.getTranscript.mockReset().mockResolvedValue({ conversation: { conversationId: 'settled-chat', turns: [] } });
    const authorize = () => stubWindow.dispatchEvent(new Event('agently:authorized'));

    try {
      bindConversationWindowEvents(context);
      startPolling(context);
      authorize();
      expect(client.streamEvents).toHaveBeenCalledTimes(1);
      resetConversationSessionRuntime();
      expect(oldStream.close).toHaveBeenCalledOnce();
      expect(client.streamEvents).toHaveBeenCalledTimes(1);
      expect(client.getTranscript).not.toHaveBeenCalled();

      authorize();
      expect(client.streamEvents).toHaveBeenCalledTimes(2);
      expect(client.streamEvents).toHaveBeenLastCalledWith('settled-chat', expect.any(Object));
      expect(context.resources.chat.lastSinceCursor).toBe('');
      authorize();
      expect(client.streamEvents).toHaveBeenCalledTimes(2);
      expect(client.getTranscript).toHaveBeenCalledTimes(1);
      expect(client.getTranscript).toHaveBeenCalledWith(expect.objectContaining({
        conversationId: 'settled-chat',
        includeFeeds: false,
        since: undefined,
      }), undefined);
      await new Promise(resolve => setTimeout(resolve, 0));
    } finally {
      unbindConversationWindowEvents(context);
      stopPolling(context);
      delete client.observesNativeWork;
      delete client.streamEvents;
      client.getTranscript.mockReset();
      globalThis.window = originalWindow;
    }
  });

  it('does not reset the active conversation when a created-conversation notification is emitted', async () => {
    const originalWindow = globalThis.window;
    const stubWindow = new EventTarget();
    stubWindow.location = { pathname: '/conversation/conv-1' };
    globalThis.window = stubWindow;
    const setFormData = vi.fn();
    const setCollection = vi.fn();
    const setError = vi.fn();
    const convForm = { id: 'conv-1', title: 'Existing conversation' };
    const context = {
      identity: { windowId: 'chat/new' },
      resources: { chat: {} },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => convForm,
                setFormData
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection,
                setError
              }
            }
          };
        }
        return null;
      }
    };

    try {
      bindConversationWindowEvents(context);
      globalThis.window.dispatchEvent(new CustomEvent('agently:conversation-new', {
        detail: { id: 'conv-created' }
      }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(setFormData).not.toHaveBeenCalled();
      expect(setCollection).not.toHaveBeenCalled();
      expect(setError).not.toHaveBeenCalled();
    } finally {
      unbindConversationWindowEvents(context);
      globalThis.window = originalWindow;
    }
  });

  it('skips redundant self-switch bootstrap for a freshly created conversation awaiting its first submit', async () => {
    const originalWindow = globalThis.window;
    const stubWindow = new EventTarget();
    stubWindow.location = { pathname: '/conversation/conv-1' };
    globalThis.window = stubWindow;
    client.getConversation.mockClear();
    const convForm = { id: 'conv-1' };
    const context = {
      identity: { windowId: 'chat/new' },
      resources: {
        chat: {
          pendingInitialSubmitConversationID: 'conv-1'
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => convForm,
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      bindConversationWindowEvents(context);
      globalThis.window.dispatchEvent(new CustomEvent('agently:conversation-select', {
        detail: { id: 'conv-1', windowId: 'chat/new' }
      }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(client.getConversation).not.toHaveBeenCalled();
    } finally {
      unbindConversationWindowEvents(context);
      globalThis.window = originalWindow;
    }
  });
});

describe('bootstrapConversationSelection', () => {
  it.each(['blank', 'route', 'scoped', 'explicit', 'unbound', 'retired'])('uses %s selection authority over inherited datasource state', (selection) => {
    const previousWindow = global.window;
    const previousWindows = activeWindows.peek();
    const owner = {windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 8,
      parameters: selection === 'unbound' ? {} : {conversations: {form: {id: ''}}, messages: {input: {parameters: {convID: ''}}}}};
    activeWindows.value = [owner];
    global.window = {location: {pathname: '/'}, localStorage: createStorage(), sessionStorage: createStorage()};
    if (selection === 'route') window.location.pathname = '/conversation/route-conversation';
    if (selection === 'scoped') window.sessionStorage.setItem(`agently.selectedConversationId:${MAIN_CHAT_WINDOW_ID}`, 'scoped-conversation');
    const state = {values: {id: 'old-conversation', title: 'Previous title', agent: 'chosen-agent', model: 'chosen-model'}};
    const context = ForgeContext(MAIN_CHAT_WINDOW_ID, {dataSource: {}, view: {}}, '', {windowState: owner});
    if (selection === 'explicit') owner.parameters.conversations.form.id = 'explicit-conversation';
    if (selection === 'retired') activeWindows.value = [{...owner, conversationInstanceVersion: 9}];
    Object.assign(state.values, {running: true, status: 'succeeded', stage: 'done'});
    context.Context = name => name === 'conversations' ? {handlers: {dataSource: {
      peekFormData: () => state.values,
      setFormData: ({values}) => { state.values = values; },
    }}} : null;
    try {
      bootstrapConversationSelection(context);
      const id = {blank: '', route: 'route-conversation', scoped: 'scoped-conversation', explicit: 'explicit-conversation', unbound: 'old-conversation', retired: 'old-conversation'}[selection];
      expect(state.values).toMatchObject({id, agent: 'chosen-agent', model: 'chosen-model'});
      if (selection === 'blank') expect(state.values).toMatchObject({title: 'New conversation', running: false, status: '', stage: ''});
    } finally {
      global.window = previousWindow;
      activeWindows.value = previousWindows;
    }
  });
  it('hydrates a child chat window from window parameters when no scoped selection exists', () => {
    const conversationState = { values: {} };
    activeWindows.value = [{
      windowId: 'child-window',
      windowKey: 'chat/new',
      parameters: {
        conversations: {
          form: {
            id: 'conv-from-run'
          }
        },
        messages: {
          input: {
            parameters: {
              convID: 'conv-from-run'
            }
          }
        }
      }
    }];
    global.window = {
      location: { pathname: '/' },
      localStorage: createStorage()
    };

    bootstrapConversationSelection({
      identity: { windowId: 'child-window' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    });

    expect(conversationState.values.id).toBe('conv-from-run');
  });

  it('prefers the route conversation for the main chat window over stale window parameters', () => {
    const conversationState = { values: {} };
    activeWindows.value = [{
      windowId: 'chat/new',
      windowKey: 'chat/new',
      parameters: {
        conversations: {
          form: {
            id: 'conv-stale-window'
          }
        },
        messages: {
          input: {
            parameters: {
              convID: 'conv-stale-window'
            }
          }
        }
      }
    }];
    global.window = {
      location: { pathname: '/conversation/conv-from-route' },
      localStorage: createStorage(),
      sessionStorage: createStorage()
    };
    global.window.sessionStorage.setItem('agently.selectedConversationId', 'conv-stale-storage');

    bootstrapConversationSelection({
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    });

    expect(conversationState.values.id).toBe('conv-from-route');
  });

  it('falls back to the route conversation when startup has not yet resolved the main chat window id', () => {
    const conversationState = { values: {} };
    activeWindows.value = [];
    global.window = {
      location: { pathname: '/conversation/conv-from-route' },
      localStorage: createStorage(),
      sessionStorage: createStorage()
    };

    bootstrapConversationSelection({
      identity: { windowId: 'pending-main-window' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        return null;
      }
    });

    expect(conversationState.values.id).toBe('conv-from-route');
  });
});

describe('fetchConversation', () => {
  it('does not restore workspace windows from conversation metadata before transcript hydration', async () => {
    const originalWindow = global.window;
    activeWindows.value = [];
    global.window = {
      sessionStorage: createStorage(),
      localStorage: createStorage(),
      location: { pathname: '/conversation/conv-meta' }
    };
    client.getConversation.mockResolvedValueOnce({
      id: 'conv-meta',
      metadata: {
        workspaceState: {
          selectedWindowId: 'order_2609393__conv-meta',
          windows: [{
            windowId: 'order_2609393__conv-meta',
            windowKey: 'order',
            windowTitle: 'Order Summary',
            presentation: 'hosted',
            region: 'chat.top',
            parentKey: 'chat/new',
            inTab: true,
            parameters: { AdOrderId: [2609393] }
          }]
        }
      }
    });

    try {
      const got = await fetchConversation('conv-meta');

      expect(got?.id).toBe('conv-meta');
      expect(global.window.sessionStorage.getItem('agently.workspaceState:conv-meta')).toBeNull();
      expect(activeWindows.value).toEqual([]);
    } finally {
      global.window = originalWindow;
    }
  });
});


describe('getCurrentConversationID fallback behavior', () => {
  it('uses activeConversationID from chat state when the conversation form id is still blank', async () => {
    client.getTranscript.mockReset();
    const context = {
      resources: {
        chat: {
          activeConversationID: 'conv-1',
          liveOwnedConversationID: 'conv-1',
          liveOwnedTurnIds: [],
          activeStreamPrompt: 'recommend frequency cap for ctv',
          runningTurnId: '',
          activeStreamTurnId: '',
          lastHasRunning: false,
          transcriptRows: [],
          liveRows: [],
          lastQueuedTurns: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: '', running: false }),
                setFormData: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    const result = await dsTick(context);

    expect(client.getTranscript).not.toHaveBeenCalled();
    expect(result?.deferredToLiveStream).toBe(true);
    expect(result?.conversationID).toBe('conv-1');
  });
});

describe('startPolling', () => {
  it('treats the main-window route as authoritative over stale stored selection', () => {
    const sessionStorage = createStorage();
    sessionStorage.setItem('agently.selectedConversationId', 'conv-stored');
    global.window = {
      ...(global.window || {}),
      location: { pathname: '/conversation/conv-route' },
      sessionStorage,
    };

    expect(resolvePollingConversationSelection(MAIN_CHAT_WINDOW_ID)).toBe('conv-route');
  });

  it('never fetches an empty conversation transcript on the new-conversation route', async () => {
    vi.useFakeTimers();
    const context = {
      identity: { windowId: 'chat/new' },
      resources: { chat: {} },
      Context(name) {
        if (name !== 'conversations') return null;
        return {
          handlers: {
            dataSource: {
              peekFormData: () => ({ id: '' }),
              setFormData: vi.fn(),
            },
          },
        };
      },
    };

    try {
      client.getTranscript.mockClear();
      const tick = await dsTick(context);
      expect(tick).toMatchObject({ conversationID: '', skippedEmptyConversation: true });
      startPolling(context);
      await vi.advanceTimersByTimeAsync(12000);
      expect(client.getTranscript).not.toHaveBeenCalled();
    } finally {
      stopPolling(context);
      vi.useRealTimers();
    }
  });

  it('replaces a stale poll owner when the same chat window remounts', () => {
    vi.useFakeTimers();
    const makeContext = () => ({
      identity: { windowId: 'chat/new' },
      resources: { chat: {} },
      Context: () => null,
    });
    const first = makeContext();
    const second = makeContext();

    try {
      startPolling(first);
      expect(first.resources.chat.timer).toBeTruthy();
      startPolling(second);
      expect(first.resources.chat.timer).toBeNull();
      expect(second.resources.chat.timer).toBeTruthy();
    } finally {
      stopPolling(first);
      stopPolling(second);
      vi.useRealTimers();
    }
  });

  it('reattaches SSE after an active conversation remount without fetching transcript', async () => {
    vi.useFakeTimers();
    const replacementStream = { close: vi.fn() };
    client.streamEvents = vi.fn(() => replacementStream);
    client.getTranscript.mockClear();
    const sessionStorage = createStorage();
    sessionStorage.setItem('agently.selectedConversationId:chat/new', 'conv-remount');
    global.window = {
      ...(global.window || {}),
      location: { pathname: '/conversation/conv-remount' },
      sessionStorage,
    };
    const context = {
      identity: { windowId: 'chat/new' },
      resources: {
        chat: {
          stream: null,
          activeConversationID: 'conv-remount',
          liveOwnedConversationID: 'conv-remount',
          liveOwnedTurnIds: ['turn-1'],
          runningTurnId: 'turn-1',
          activeStreamTurnId: 'turn-1',
          lastHasRunning: true,
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-remount', running: true }),
                setFormData: vi.fn(),
              }
            }
          };
        }
        return null;
      }
    };

    try {
      startPolling(context);
      expect(client.streamEvents).toHaveBeenCalledWith('conv-remount', expect.any(Object));
      expect(client.getTranscript).not.toHaveBeenCalled();
    } finally {
      stopPolling(context);
      vi.useRealTimers();
    }
  });

  it('reattaches a pending submission before native turn identity exists', () => {
    vi.useFakeTimers();
    const stream = { close: vi.fn() };
    client.streamEvents = vi.fn(() => stream);
    const getActiveTurn = vi.fn(() => ({ lifecycle: 'pending', turnId: '' }));
    installChatStoreMirror({ getActiveTurn, getActiveTurnId: () => '', getProjection: () => [] });
    const context = {
      identity: { windowId: 'chat/pending-remount' },
      resources: { chat: {} },
      Context: name => name === 'conversations' ? { handlers: { dataSource: {
        peekFormData: () => ({ id: 'conv-pending-remount', running: false }),
      } } } : null,
    };
    try {
      startPolling(context);
      expect(client.streamEvents).toHaveBeenCalledWith('conv-pending-remount', expect.any(Object));
      expect(context.resources.chat.stream).toBe(stream);
    } finally {
      stopPolling(context);
      installChatStoreMirror(null);
      vi.useRealTimers();
    }
  });

  it('accepts synchronous cached snapshots during subscription registration', () => {
    const onTranscript = vi.fn();
    installChatStoreMirror({ onTranscript, getProjection: () => [], getActiveTurnId: () => '' });
    const canonical = { conversationId: 'conv-cached-subscribe', turns: [] };
    const stream = { close: vi.fn() };
    client.streamEvents = vi.fn((_id, handlers) => {
      handlers.onSnapshot({ conversation: canonical });
      return stream;
    });
    const context = {
      identity: { windowId: 'chat/cached-subscribe' },
      resources: { chat: {} },
      Context: name => name === 'conversations' ? { handlers: { dataSource: {
        peekFormData: () => ({ id: canonical.conversationId }),
      } } } : null,
    };
    try {
      connectStream(context, canonical.conversationId);
      expect(onTranscript).toHaveBeenCalledWith(canonical.conversationId, canonical);
      expect(context.resources.chat.stream).toBe(stream);
    } finally {
      stopPolling(context);
      installChatStoreMirror(null);
    }
  });

  it('keeps visible idle conversations observed for work started by another client', () => {
    vi.useFakeTimers();
    client.observesNativeWork = vi.fn(() => true);
    client.streamEvents = vi.fn(() => ({ close: vi.fn() }));
    const context = {
      identity: { windowId: 'chat/background' },
      resources: { chat: { lastHasRunning: false } },
      Context: name => name === 'conversations' ? { handlers: { dataSource: {
        peekFormData: () => ({ id: 'conv-background', running: false, status: 'succeeded' }),
      } } } : null,
    };
    try {
      expect(shouldUseLiveStream(context, 'conv-background')).toBe(true);
      expect(shouldUseLiveStream(context, 'another-conversation')).toBe(false);
      startPolling(context);
      expect(client.streamEvents).toHaveBeenCalledWith('conv-background', expect.any(Object));
      expect(context.resources.chat.lastHasRunning).toBe(false);
    } finally {
      stopPolling(context);
      delete client.observesNativeWork;
      vi.useRealTimers();
    }
  });

  it('marks AG-UI interrupts as waiting and loads server-owned elicitation dialogs', async () => {
    const form = { id: 'conv-interrupt', running: true, stage: 'executing' };
    const setFormData = vi.fn(({ values }) => Object.assign(form, values));
    let handlers;
    client.streamEvents = vi.fn((_id, value) => { handlers = value; return { close: vi.fn() }; });
    const context = {
      identity: { windowId: 'chat/interrupt' },
      resources: { chat: { activeStreamTurnId: 'native-turn' } },
      Context: name => name === 'conversations' ? { handlers: { dataSource: {
        peekFormData: () => form, setFormData,
      } } } : null,
    };
    try {
      connectStream(context, form.id);
      handlers.onOutcome({ phase: 'interrupt', logicalTurnId: 'native-turn', interrupts: [{ id: 'approval', reason: 'approval' }] });
      expect(form).toMatchObject({ running: true, stage: 'eliciting', status: 'pending' });
      expect(context.resources.chat.activeStreamTurnId).toBe('native-turn');
      const pending = [{ elicitationId: 'connect-jira', elicitation: { mode: 'mcp_oauth', url: '/v1/api/auth/mcp/jira/initiate' } }];
      client.listPendingElicitations.mockResolvedValue(pending);
      handlers.onOutcome({ phase: 'interrupt', logicalTurnId: 'native-turn', interrupts: [{ id: 'connect-jira', reason: 'elicitation' }] });
      await vi.waitFor(() => expect(replacePendingElicitationsForConversationMock).toHaveBeenCalledWith(form.id, pending));
      stopPolling(context);
      setFormData.mockClear();
      handlers.onOutcome({ phase: 'interrupt', logicalTurnId: 'native-turn', interrupts: [] });
      expect(setFormData).not.toHaveBeenCalled();
    } finally {
      stopPolling(context);
    }
  });

  it('does not poll finished conversations once transcript is already loaded', async () => {
    vi.useFakeTimers();
    const sessionStorage = createStorage();
    sessionStorage.setItem('agently.selectedConversationId:chat/new', 'conv-1');
    global.window = {
      ...(global.window || {}),
      location: { pathname: '/conversation/conv-1' },
      sessionStorage,
    };
    const context = {
      resources: {
        chat: {
          transcriptRows: [{ id: 'm1', role: 'assistant', turnId: 'turn-1', content: 'done' }],
          liveRows: [],
          renderRows: [],
          lastHasRunning: false,
          activeStreamTurnId: '',
          runningTurnId: '',
          lastStreamEventAt: 0,
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1', queuedTurns: [] }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ defaults: {}, agentInfos: [] })
              }
            }
          };
        }
        return null;
      }
    };

    client.getTranscript.mockClear();
    startPolling(context);
    await vi.advanceTimersByTimeAsync(4500);
    expect(client.getTranscript).not.toHaveBeenCalled();
    stopPolling(context);
    vi.useRealTimers();
  });

  it('does not poll while terminal hydration is still in progress for the active conversation', async () => {
    vi.useFakeTimers();
    const sessionStorage = createStorage();
    sessionStorage.setItem('agently.selectedConversationId:chat/new', 'conv-1');
    global.window = {
      ...(global.window || {}),
      location: { pathname: '/conversation/conv-1' },
      sessionStorage,
    };
    const context = {
      resources: {
        chat: {
          transcriptRows: [],
          lastHasRunning: false,
          pendingTerminalHydrationConversationID: 'conv-1'
        }
      },
      identity: { windowId: 'chat/new' },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-1' }),
                setFormData: vi.fn()
              }
            }
          };
        }
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: vi.fn(),
                setError: vi.fn()
              }
            }
          };
        }
        return null;
      }
    };

    try {
      client.getTranscript.mockClear();
      startPolling(context);
      await vi.advanceTimersByTimeAsync(4500);
      expect(client.getTranscript).not.toHaveBeenCalled();
    } finally {
      stopPolling(context);
      vi.useRealTimers();
    }
  });
});

describe('createNewConversation', () => {
  it.each([false, true])('resolves New Chat defaults while namespace task refresh is enabled=%s', async (refresh) => {
    const messageState = { collection: [{ id: 'old-msg', role: 'assistant', content: 'existing' }] };
    const conversationState = { values: { id: 'conv-old', agent: 'example', queuedTurns: [] } };
    const metaState = {
      values: {
        capabilities: {namespaceStarterTasks: refresh},
        agent: 'example',
        defaults: { agent: 'example' },
        agentInfos: [
          { id: 'example', name: 'Example', starterTasks: [{ id: 'analyze', title: 'Analyze project performance', prompt: 'Analyze project 12345 performance.' }] },
        ]
      }
    };

    const context = {
      identity: {windowId: "starter-refresh-test"},
      resources: {},
      Context(name) {
        if (name === 'messages') {
          return {
            handlers: {
              dataSource: {
                setCollection: (rows) => { messageState.collection = rows; },
                setError: vi.fn()
              }
            }
          };
        }
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => conversationState.values,
                setFormData: ({ values }) => { conversationState.values = values; }
              }
            }
          };
        }
        if (name === 'meta') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => metaState.values,
                setFormData: ({ values }) => { metaState.values = values; }
              }
            }
          };
        }
        return null;
      }
    };

    let finishRefresh;
    if (refresh) refreshWorkspaceMetadata.mockReturnValueOnce(new Promise(resolve => { finishRefresh = resolve; }));
    await createNewConversation(context);

    expect(conversationState.values.id).toBe('');
    expect(messageState.collection).toHaveLength(0);
    if (refresh) {
      expect(metaState.values.starterTasks).toEqual([]);
      expect(metaState.values.starterTaskPresentationReady).toBe(true);
      finishRefresh({namespaceStarterTasks:{tasks:[{id:'published',title:'Published task',prompt:'Use the workflow'}]}});
      await vi.waitFor(() => expect(getWorkspaceMetadataSnapshot().starterTasks.map(task => task.id)).toEqual(['published']));
      return;
    }
    expect(metaState.values.starterTasks).toHaveLength(1);
    expect(metaState.values.starterTasks[0]).toMatchObject({
      title: 'Analyze project performance',
    });
  });

  it('ignores a persisted agent from another workspace so current workspace starter tasks still appear', async () => {
    const originalWindow = global.window;
    const originalLocalStorage = global.localStorage;
    const storage = {
      getItem: (key) => (key === 'agently.selectedAgent' ? 'chatter' : ''),
      setItem: vi.fn(),
      removeItem: vi.fn()
    };
    global.window = {
      localStorage: storage
    };
    global.localStorage = storage;

    try {
      const messageState = { collection: [{ id: 'old-msg', role: 'assistant', content: 'existing' }] };
      const conversationState = { values: { id: 'conv-old', agent: '', queuedTurns: [] } };
      const metaState = {
        values: {
          agent: 'example',
          defaults: { agent: 'example' },
          agentInfos: [
            { id: 'example', name: 'Example', starterTasks: [{ id: 'analyze', title: 'Analyze project performance', prompt: 'Analyze project 12345 performance.' }] },
          ]
        }
      };

      const context = {
        resources: {},
        Context(name) {
          if (name === 'messages') {
            return {
              handlers: {
                dataSource: {
                  setCollection: (rows) => { messageState.collection = rows; },
                  setError: vi.fn()
                }
              }
            };
          }
          if (name === 'conversations') {
            return {
              handlers: {
                dataSource: {
                  peekFormData: () => conversationState.values,
                  setFormData: ({ values }) => { conversationState.values = values; }
                }
              }
            };
          }
          if (name === 'meta') {
            return {
              handlers: {
                dataSource: {
                  peekFormData: () => metaState.values,
                  setFormData: ({ values }) => { metaState.values = values; }
                }
              }
            };
          }
          return null;
        }
      };

      await createNewConversation(context);

      expect(conversationState.values.agent).toBe('example');
      expect(messageState.collection).toHaveLength(0);
      expect(metaState.values.starterTasks?.[0]).toMatchObject({
        title: 'Analyze project performance'
      });
    } finally {
      global.window = originalWindow;
      global.localStorage = originalLocalStorage;
    }
  });
});


describe('shouldUseLiveStream', () => {
  beforeEach(() => {
    client.getTranscript.mockReset();
    installChatStoreMirror(null);
  });

  it('uses stream only for conversations owned by the current live session', () => {
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: 'conv-live',
          liveOwnedTurnIds: ['turn-1']
        }
      }
    };

    expect(shouldUseLiveStream(context, 'conv-live')).toBe(true);
    expect(shouldUseLiveStream(context, 'conv-transcript')).toBe(false);
  });

  it('does not use stream for the visible conversation before any live signal exists', () => {
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-visible', running: false })
              }
            }
          };
        }
        return null;
      }
    };

    expect(shouldUseLiveStream(context, 'conv-visible')).toBe(false);
    expect(shouldUseLiveStream(context, 'conv-other')).toBe(false);
  });

  it('uses stream for the visible conversation when stage says it is still live', () => {
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: '',
          liveOwnedTurnIds: []
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-visible', running: false, stage: 'executing', status: 'running' })
              }
            }
          };
        }
        return null;
      }
    };

    expect(shouldUseLiveStream(context, 'conv-visible')).toBe(true);
  });

  it('uses stream for the visible conversation once submit has already claimed live ownership', () => {
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: 'conv-visible',
          liveOwnedTurnIds: [],
          runningTurnId: '',
          activeStreamTurnId: ''
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-visible', running: false, stage: 'idle', status: 'idle' })
              }
            }
          };
        }
        return null;
      }
    };

    expect(shouldUseLiveStream(context, 'conv-visible')).toBe(true);
  });

  it('does not use stream for a selected finished conversation', () => {
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: '',
          liveOwnedTurnIds: [],
          runningTurnId: '',
          activeStreamTurnId: ''
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-finished', running: false })
              }
            }
          };
        }
        return null;
      }
    };

    expect(shouldUseLiveStream(context, 'conv-finished')).toBe(false);
  });

  it('allows forced transcript refresh scheduling even while live owns the turn', () => {
    const originalWindow = global.window;
    global.window = {
      setTimeout,
      clearTimeout,
      localStorage: createStorage(),
      location: { pathname: '/conversation/conv-live' }
    };
    const context = {
      resources: {
        chat: {
          liveOwnedConversationID: 'conv-live',
          liveOwnedTurnIds: ['turn-1'],
          runningTurnId: 'turn-1',
          activeStreamTurnId: 'turn-1',
          lastHasRunning: true
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return {
            handlers: {
              dataSource: {
                peekFormData: () => ({ id: 'conv-live', running: true })
              }
            }
          };
        }
        return null;
      }
    };

    try {
      const deferred = queueTranscriptRefresh(context, { delay: 1000 });
      expect(deferred).toBeNull();

      const forced = queueTranscriptRefresh(context, { delay: 1000, force: true });
      expect(forced).not.toBeNull();
      clearTimeout(forced);
    } finally {
      global.window = originalWindow;
    }
  });

  it('does not fetch transcript while the latest turn is live-owned', async () => {
    const onTranscript = vi.fn();
    installChatStoreMirror({ onTranscript });
    const originalWindow = global.window;
    global.window = {
      __agentlyActiveChatState: {
        liveOwnedConversationID: 'conv-live',
        liveOwnedTurnIds: ['turn-1'],
        runningTurnId: 'turn-1',
        activeStreamTurnId: '',
        lastHasRunning: true,
      }
    };
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-live',
        turns: [{ turnId: 'turn-1', status: 'running' }],
        feeds: [{ feedId: 'plan', title: 'Plan', itemCount: 2, data: { note: 'transcript' } }],
      }
    });

    try {
      const turns = await fetchTranscript('conv-live');
      expect(turns).toEqual([]);
      expect(client.getTranscript).not.toHaveBeenCalled();
      expect(onTranscript).not.toHaveBeenCalled();
      expect(global.window.__agentlyActiveChatState.lastTranscriptFeedsByConversation).toBeUndefined();
    } finally {
      installChatStoreMirror(null);
      global.window = originalWindow;
    }
  });

  it('does not reset or replace local user state during pending conversation bootstrap', async () => {
    const onTranscript = vi.fn();
    const reset = vi.fn();
    installChatStoreMirror({ onTranscript, reset });
    const originalWindow = global.window;
    global.window = { __agentlyActiveChatState: null };
    markPendingConversationBootstrap('conv-bootstrap');
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-bootstrap',
        turns: [],
      }
    });

    try {
      await fetchTranscript('conv-bootstrap');
      expect(reset).not.toHaveBeenCalled();
      expect(onTranscript).not.toHaveBeenCalled();
    } finally {
      clearPendingConversationBootstrap('conv-bootstrap');
      installChatStoreMirror(null);
      global.window = originalWindow;
    }
  });

  it('does not fetch a terminal transcript while pre-fetch state is still SSE-owned', async () => {
    const onTranscript = vi.fn();
    const reset = vi.fn();
    installChatStoreMirror({ onTranscript, reset });
    const originalWindow = global.window;
    global.window = {
      __agentlyActiveChatState: {
        liveOwnedConversationID: 'conv-live',
        liveOwnedTurnIds: ['turn-1'],
        runningTurnId: 'turn-1',
        activeStreamTurnId: '',
        lastHasRunning: true,
      }
    };
    try {
      const turns = await fetchTranscript('conv-live');
      expect(turns).toEqual([]);
      expect(client.getTranscript).not.toHaveBeenCalled();
      expect(reset).not.toHaveBeenCalled();
      expect(onTranscript).not.toHaveBeenCalled();
    } finally {
      installChatStoreMirror(null);
      global.window = originalWindow;
    }
  });

  it('preserves MCP UI row renderKey across a reconnect-style transcript refresh while live-owned', async () => {
    // Defends iframe-mounted reconnect stability: when SSE owns the
    // conversation and a transcript refresh races in reporting the turn as
    // completed, the mcpui row's renderKey must survive so the mounted
    // <AppFrame> iframe element is not unmounted/remounted by React. The
    // renderKey is the only identity React uses for the MCPUIBubble key — a
    // change destroys the iframe DOM node along with its host bridge binding
    // (windowId + bound source window).
    const chatStore = await import('./chatStore.js');
    chatStore.__resetAll();
    installChatStoreMirror(chatStore);
    const originalWindow = global.window;

    const CONV = 'conv-mcpui';
    const TURN = 'turn-mcpui';
    const TOOL = 'tool-mcpui';
    const URI = 'ui://verifier.wk_0000000000000001/widget/show_widget';

    // Seed the chatStore with an SSE-derived tool call that carries a UI
    // resource URI, which is what mounts an MCP UI bubble on the chat surface.
    chatStore.onSSE(CONV, {
      type: 'turn_started',
      conversationId: CONV,
      turnId: TURN,
      createdAt: '2026-05-27T10:00:00Z',
    });
    chatStore.onSSE(CONV, {
      type: 'tool_call_completed',
      conversationId: CONV,
      turnId: TURN,
      toolCallId: TOOL,
      toolName: 'mcp-ui-verifier:show_widget',
      pageId: 'page-1',
      status: 'completed',
      responsePayload: { _meta: { ui: { resourceUri: URI } } },
      startedAt: '2026-05-27T10:00:01Z',
      completedAt: '2026-05-27T10:00:02Z',
    });

    const rowsBefore = chatStore.getProjection(CONV);
    const mcpuiBefore = rowsBefore.find((row) => row.kind === 'mcpui');
    expect(mcpuiBefore, 'mcpui row should be projected after SSE tool_call_completed').toBeTruthy();
    expect(mcpuiBefore.uri).toBe(URI);
    const renderKeyBefore = mcpuiBefore.renderKey;

    // A reconnect attempt while SSE still owns the turn must not issue a
    // transcript request at all; preserving the existing renderKey follows
    // from keeping the canonical live store untouched.
    global.window = {
      __agentlyActiveChatState: {
        liveOwnedConversationID: CONV,
        liveOwnedTurnIds: [TURN],
        runningTurnId: TURN,
        activeStreamTurnId: '',
        lastHasRunning: true,
      }
    };
    try {
      await fetchTranscript(CONV);
      expect(client.getTranscript).not.toHaveBeenCalled();

      const rowsAfter = chatStore.getProjection(CONV);
      const mcpuiAfter = rowsAfter.find((row) => row.kind === 'mcpui');
      expect(mcpuiAfter, 'mcpui row should still be projected after transcript refresh').toBeTruthy();
      expect(mcpuiAfter.uri).toBe(URI);
      expect(mcpuiAfter.renderKey).toBe(renderKeyBefore);
    } finally {
      installChatStoreMirror(null);
      chatStore.__resetAll();
      global.window = originalWindow;
    }
  });

  it('refines terminal canonical state without destructive reset', async () => {
    // Reset is safe (and useful) when there is no live-owned turn: the
    // not-yet-rebuilt state has no entities whose renderKey identity is at
    // risk, and reset prevents stale local entities from outliving canonical
    // truth.
    const onTranscript = vi.fn();
    const reset = vi.fn();
    installChatStoreMirror({ onTranscript, reset });
    const originalWindow = global.window;
    global.window = {
      __agentlyActiveChatState: {
        liveOwnedConversationID: '',
        liveOwnedTurnIds: [],
        runningTurnId: '',
        activeStreamTurnId: '',
        lastHasRunning: false,
      }
    };
    client.getTranscript.mockReset();
    client.getTranscript.mockResolvedValueOnce({
      conversation: {
        conversationId: 'conv-idle',
        turns: [{ turnId: 'turn-1', status: 'completed' }],
      }
    });

    try {
      await fetchTranscript('conv-idle');
      expect(reset).not.toHaveBeenCalled();
      expect(onTranscript).toHaveBeenCalledTimes(1);
    } finally {
      installChatStoreMirror(null);
      global.window = originalWindow;
    }
  });
});

describe('iframe-mounted SSE reconnect stability', () => {
  // Negative-path test from the MCP UI Verification Plan:
  // "browser reconnect / SSE reconnect while iframe is mounted does not
  // corrupt active-turn state". Closes the explicit blocker called out in
  // mcp-ui.md ("browser reconnect / SSE reconnect while an iframe is mounted
  // is still listed as a verification item but is not yet explicitly proven
  // in the evidence trail").
  //
  // Invariants under reconnect, asserted by exact identity (no heuristics):
  //   chatState.liveOwnedConversationID === CONV
  //   chatState.liveOwnedTurnIds includes TURN
  //   chatState.runningTurnId === TURN
  //   chatState.lastHasRunning === true
  //   chatStore mcpui row.renderKey unchanged
  //   chatStore mcpui row.uri unchanged
  //   derived AppRenderer windowId === `mcpui-preview:${uri}` unchanged
  //   prior stream subscription closed exactly once
  //   client.streamEvents invoked again for the same conversationId
  it('preserves active-turn state and iframe identity across an onError-triggered SSE reconnect while an mcpui row is mounted', async () => {
    const chatStore = await import('./chatStore.js');
    chatStore.__resetAll();
    installChatStoreMirror(chatStore);
    const originalWindow = global.window;
    vi.useFakeTimers();

    const CONV = 'conv-reconnect-mcpui';
    const TURN = 'turn-reconnect-mcpui';
    const TOOL = 'tool-reconnect-mcpui';
    const URI = 'ui://verifier.wk_0000000000000002/widget/show_widget';
    const EXPECTED_WINDOW_ID = `mcpui-preview:${URI}`;

    // Seed chatStore with an SSE-owned mcpui row, which is what mounts an
    // MCP UI iframe bubble in ChatFeedFromChatStore.jsx.
    chatStore.onSSE(CONV, {
      type: 'turn_started',
      conversationId: CONV,
      turnId: TURN,
      createdAt: '2026-05-27T11:00:00Z',
    });
    chatStore.onSSE(CONV, {
      type: 'tool_call_completed',
      conversationId: CONV,
      turnId: TURN,
      toolCallId: TOOL,
      toolName: 'mcp-ui-verifier:show_widget',
      pageId: 'page-r1',
      status: 'completed',
      responsePayload: { _meta: { ui: { resourceUri: URI } } },
      startedAt: '2026-05-27T11:00:01Z',
      completedAt: '2026-05-27T11:00:02Z',
    });
    const rowsBefore = chatStore.getProjection(CONV);
    const mcpuiBefore = rowsBefore.find((row) => row.kind === 'mcpui');
    expect(mcpuiBefore, 'mcpui row must be projected before reconnect').toBeTruthy();
    expect(mcpuiBefore.uri).toBe(URI);
    const renderKeyBefore = mcpuiBefore.renderKey;

    // Live-owned context with the active turn. shouldUseLiveStream must
    // return true for the reconnect path to re-open the subscription.
    const conversationsForm = { id: CONV, running: true };
    const context = {
      resources: {
        chat: {
          activeConversationID: CONV,
          liveOwnedConversationID: CONV,
          liveOwnedTurnIds: [TURN],
          runningTurnId: TURN,
          activeStreamTurnId: TURN,
          lastHasRunning: true,
        }
      },
      Context(name) {
        if (name === 'conversations') {
          return { handlers: { dataSource: { peekFormData: () => conversationsForm } } };
        }
        return null;
      }
    };
    global.window = {
      setTimeout,
      clearTimeout,
      localStorage: createStorage(),
      location: { pathname: `/conversation/${CONV}` },
      __agentlyActiveChatState: context.resources.chat,
    };

    const closeSpy = vi.fn();
    let capturedOnError = null;
    client.getTranscript.mockClear();
    client.streamEvents = vi.fn((_id, handlers) => {
      capturedOnError = handlers?.onError || null;
      return { close: closeSpy };
    });

    try {
      // Initial subscribe (proxy for "iframe is mounted on a live stream").
      connectStream(context, CONV);
      expect(client.streamEvents).toHaveBeenCalledTimes(1);
      expect(client.streamEvents).toHaveBeenLastCalledWith(CONV, expect.any(Object));
      expect(typeof capturedOnError).toBe('function');

      // Trigger SSE error → scheduleStreamReconnect with the 1s timer.
      capturedOnError('network blip');
      expect(context.resources.chat.pendingStreamReconnect).not.toBeNull();
      // Advance just past the scheduled reconnect delay.
      vi.advanceTimersByTime(1001);

      // Reconnect happened: prior subscription closed, new one opened.
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(client.streamEvents).toHaveBeenCalledTimes(2);
      expect(client.streamEvents).toHaveBeenLastCalledWith(CONV, expect.any(Object));
      expect(client.getTranscript).not.toHaveBeenCalled();

      // Active-turn state is NOT corrupted across reconnect.
      expect(context.resources.chat.liveOwnedConversationID).toBe(CONV);
      expect(context.resources.chat.liveOwnedTurnIds).toEqual([TURN]);
      expect(context.resources.chat.runningTurnId).toBe(TURN);
      expect(context.resources.chat.lastHasRunning).toBe(true);
      expect(context.resources.chat.activeConversationID).toBe(CONV);

      // Iframe identity is NOT corrupted across reconnect: same renderKey,
      // same uri, same derived AppRenderer windowId. React therefore keeps
      // the mounted <AppFrame> DOM node, and the host bridge binding
      // (windowId + bound source window) is preserved.
      const rowsAfter = chatStore.getProjection(CONV);
      const mcpuiAfter = rowsAfter.find((row) => row.kind === 'mcpui');
      expect(mcpuiAfter, 'mcpui row must still be projected after reconnect').toBeTruthy();
      expect(mcpuiAfter.uri).toBe(URI);
      expect(mcpuiAfter.renderKey).toBe(renderKeyBefore);
      expect(`mcpui-preview:${mcpuiAfter.uri}`).toBe(EXPECTED_WINDOW_ID);
    } finally {
      vi.useRealTimers();
      installChatStoreMirror(null);
      chatStore.__resetAll();
      global.window = originalWindow;
    }
  });
});

it('ignores a history read that resolves after its session has been reset', async () => {
  const onTranscript = vi.fn();
  let deliver;
  const pending = new Promise(resolve => { deliver = resolve; });
  client.getTranscript.mockReturnValueOnce(pending);
  installChatStoreMirror({ onTranscript });
  try {
    const reading = fetchTranscript('previous-session-chat', '', { allowLiveHydration: true });
    resetConversationSessionRuntime();
    deliver({ conversation: {
      conversationId: 'previous-session-chat',
      turns: [{ turnId: 'saved-turn', status: 'completed' }],
    } });
    await expect(reading).resolves.toEqual([]);
    expect(onTranscript).not.toHaveBeenCalled();
  } finally {
    installChatStoreMirror(null);
  }
});

describe('SSE subscription fencing', () => {
  it('closes old account subscriptions and rejects their already queued events', () => {
    const originalWindow = global.window;
    const subscriptions = [];
    client.streamEvents = vi.fn((_id, handlers) => {
      const subscription = { handlers, close: vi.fn() };
      subscriptions.push(subscription);
      return subscription;
    });
    global.window = { setTimeout, clearTimeout, localStorage: createStorage(), location: { pathname: '/conversation/account-switch' } };
    const context = {
      resources: { chat: { lastHasRunning: false } },
      Context(name) {
        if (name === 'conversations') return { handlers: { dataSource: { peekFormData: () => ({ id: 'account-switch', running: true }), setFormData: vi.fn() } } };
        if (name === 'messages') return { handlers: { dataSource: { setCollection: vi.fn(), setError: vi.fn() } } };
        return null;
      }
    };
    try {
      connectStream(context, 'account-switch');
      resetConversationSessionRuntime();
      expect(subscriptions[0].close).toHaveBeenCalledOnce();
      expect(context.resources.chat.stream).toBeNull();
      subscriptions[0].handlers.onEvent({ type: 'reasoning_delta', conversationId: 'account-switch', turnId: 'old-account' });
      expect(context.resources.chat.lastHasRunning).toBe(false);
      connectStream(context, 'account-switch');
      subscriptions[0].handlers.onEvent({ type: 'reasoning_delta', conversationId: 'account-switch', turnId: 'old-account' });
      expect(context.resources.chat.lastHasRunning).toBe(false);
      subscriptions[1].handlers.onEvent({ type: 'reasoning_delta', conversationId: 'account-switch', turnId: 'current-account' });
      expect(context.resources.chat.lastHasRunning).toBe(true);
    } finally {
      resetConversationSessionRuntime();
      global.window = originalWindow;
    }
  });

  it('ignores events queued by a replaced subscription', () => {
    const originalWindow = global.window;
    const subscriptions = [];
    client.streamEvents = vi.fn((_id, handlers) => {
      const subscription = { handlers, close: vi.fn() };
      subscriptions.push(subscription);
      return subscription;
    });
    global.window = {
      setTimeout,
      clearTimeout,
      localStorage: createStorage(),
      location: { pathname: '/conversation/conv-fenced' }
    };
    const conversationState = { id: 'conv-fenced', running: true };
    const context = {
      resources: { chat: { lastHasRunning: false } },
      Context(name) {
        if (name === 'conversations') {
          return { handlers: { dataSource: { peekFormData: () => conversationState, setFormData: vi.fn() } } };
        }
        if (name === 'messages') {
          return { handlers: { dataSource: { setCollection: vi.fn(), setError: vi.fn() } } };
        }
        return null;
      }
    };

    try {
      connectStream(context, 'conv-fenced');
      connectStream(context, 'conv-fenced');
      expect(subscriptions).toHaveLength(2);
      expect(subscriptions[0].close).toHaveBeenCalledTimes(1);

      subscriptions[0].handlers.onEvent({
        type: 'reasoning_delta',
        conversationId: 'conv-fenced',
        turnId: 'turn-1'
      });
      expect(context.resources.chat.lastHasRunning).toBe(false);

      subscriptions[1].handlers.onEvent({
        type: 'reasoning_delta',
        conversationId: 'conv-fenced',
        turnId: 'turn-1'
      });
      expect(context.resources.chat.lastHasRunning).toBe(true);
    } finally {
      global.window = originalWindow;
    }
  });

  it('enforces one subscription owner across separate chat contexts', () => {
    const originalWindow = global.window;
    const subscriptions = [];
    client.streamEvents = vi.fn((_id, handlers) => {
      const subscription = { handlers, close: vi.fn() };
      subscriptions.push(subscription);
      return subscription;
    });
    global.window = {
      setTimeout,
      clearTimeout,
      localStorage: createStorage(),
      location: { pathname: '/conversation/conv-global-fence' }
    };
    const makeContext = () => ({
      resources: { chat: { lastHasRunning: false } },
      Context(name) {
        if (name === 'conversations') {
          return { handlers: { dataSource: { peekFormData: () => ({ id: 'conv-global-fence', running: true }), setFormData: vi.fn() } } };
        }
        if (name === 'messages') {
          return { handlers: { dataSource: { setCollection: vi.fn(), setError: vi.fn() } } };
        }
        return null;
      }
    });
    const firstContext = makeContext();
    const secondContext = makeContext();

    try {
      connectStream(firstContext, 'conv-global-fence');
      connectStream(secondContext, 'conv-global-fence');
      expect(subscriptions).toHaveLength(2);
      expect(subscriptions[0].close).toHaveBeenCalledTimes(1);

      subscriptions[0].handlers.onEvent({
        type: 'reasoning_delta',
        conversationId: 'conv-global-fence',
        turnId: 'turn-1'
      });
      expect(firstContext.resources.chat.lastHasRunning).toBe(false);
      expect(secondContext.resources.chat.lastHasRunning).toBe(false);

      subscriptions[1].handlers.onEvent({
        type: 'reasoning_delta',
        conversationId: 'conv-global-fence',
        turnId: 'turn-1'
      });
      expect(secondContext.resources.chat.lastHasRunning).toBe(true);
    } finally {
      global.window = originalWindow;
    }
  });
});

describe('resolveLastTranscriptCursor', () => {
  it('skips synthetic linked conversation rows', () => {
    const turns = [
      {
        id: 'turn-1',
        message: [
          { id: 'm1', role: 'assistant' },
          { id: 'linked:child-1', role: 'tool', linkedConversationId: 'child-1' }
        ]
      }
    ];

    expect(resolveLastTranscriptCursor(turns)).toBe('m1');
  });
});

describe('conversation composer selection hydration',()=>{
  function selectionContext(form={id:'selection-fixture',agent:'tool_fixture',model:'selected_model'}){
    const conversation={values:form,peekFormData(){return this.values;},setFormData({values}){this.values=values;}};
    const meta={values:normalizeMetaResponse({agents:['simple','tool_fixture','mcp_app_fixture'],models:['default_model','selected_model'],defaults:{agent:'simple',model:'default_model'}}),peekFormData(){return this.values;},setFormData({values}){this.values=values;}};
    const context={identity:{windowId:MAIN_CHAT_WINDOW_ID},Context:name=>name==='conversations'?{handlers:{dataSource:conversation}}:name==='meta'?{handlers:{dataSource:meta}}:name==='messages'?{handlers:{dataSource:{setCollection:vi.fn(),setError:vi.fn()}}}:null};
    return {context,conversation,meta};
  }
  it('mirrors authoritative agent/model into composer metadata without replacing them with catalog defaults',()=>{
    const {context,meta}=selectionContext();
    syncConversationComposerSelection(context,meta.values);
    expect(meta.values.agent).toBe('tool_fixture');expect(meta.values.model).toBe('selected_model');
  });
  it('hydrates canonical conversation agent/model into the composer after reload',()=>{
    const {context,conversation,meta}=selectionContext({id:'canonical-selection',agent:'simple',model:'default_model'});
    hydrateConversationFromBootstrapSnapshot(context,{conversation:{id:'canonical-selection',agentId:'tool_fixture',defaultModel:'selected_model'},turns:[]});
    expect(conversation.values.agent).toBe('tool_fixture');expect(meta.values.agent).toBe('tool_fixture');expect(meta.values.model).toBe('selected_model');
  });
  it('restores the owned selection during pending-first-submit route remount',()=>{
    const first=selectionContext({id:'composer-route-remount',agent:'mcp_app_fixture',model:'selected_model'});
    syncConversationComposerSelection(first.context);
    const remount=selectionContext({agent:'simple',model:'default_model'});
    global.window={location:{pathname:'/conversation/composer-route-remount'},localStorage:createStorage()};
    bootstrapConversationSelection(remount.context);
    expect(remount.conversation.values.agent).toBe('mcp_app_fixture');expect(remount.meta.values.agent).toBe('mcp_app_fixture');expect(remount.meta.values.model).toBe('selected_model');
  });
});

describe('AG-UI canonical Queue feed binding',()=>{
  it('uses committed canonical queue projection instead of a stale legacy snapshot cache',()=>{
    const queued=[{id:'turn-queue-exact',conversationId:'queue-binding',status:'queued',queueSeq:'9007199254740993',preview:'Queued prompt',content:'Queued prompt'}];
    const context={resources:{chat:{lastQueuedTurns:[{id:'stale-legacy'}]}},Context:name=>name==='conversations'?{handlers:{dataSource:{peekFormData:()=>({id:'queue-binding'})}}}:name==='messages'?{handlers:{dataSource:{setCollection:vi.fn()}}}:null};
    client.observesNativeWork=vi.fn(()=>true);
    installChatStoreMirror({getProjection:()=>[],getQueuedTurns:()=>queued});
    try{renderMergedRowsForContext(context);expect(ensureContextResources(context).lastQueuedTurns).toEqual(queued);}
    finally{delete client.observesNativeWork;installChatStoreMirror(null);}
  });
});

describe('native local Goal feed hydration',()=>{
  it('retains raw goal datasource shape across repeated refreshes and a null-data spec response',async()=>{
    client.getGoal=vi.fn().mockResolvedValue({id:'goal-fixture',status:'paused',objective:'Synthetic goal'});
    client.getFeedData.mockResolvedValue({feedId:'goal',data:null,dataSources:{goalState:{source:'goal'}},ui:{title:'Goal',renderMode:'forge'}});
    try{
      await refreshGoalFeed('goal-local-hydration');await Promise.resolve();
      await refreshGoalFeed('goal-local-hydration');await Promise.resolve();
      const value=getFeedData('goal','goal-local-hydration');
      expect(value.data).toEqual({goal:{id:'goal-fixture',status:'paused',objective:'Synthetic goal'}});
      expect(value.ui.renderMode).toBe('forge');
    }finally{delete client.getGoal;client.getFeedData.mockResolvedValue(null);}
  });
});

describe('metadata-before-route composer remount',()=>{
  it('does not let fresh datasource defaults overwrite the owned selection before bootstrap',()=>{
    const id='selection-before-bootstrap';
    const metadata=normalizeMetaResponse({agents:['simple','presentation_fixture'],models:['default','chosen'],defaults:{agent:'simple',model:'default'}});
    const contextFor=(values)=>{const conv={values,peekFormData(){return this.values},setFormData({values}){this.values=values}};const meta={values:metadata,peekFormData(){return this.values},setFormData({values}){this.values=values}};return {conv,meta,context:{Context:name=>name==='conversations'?{handlers:{dataSource:conv}}:name==='meta'?{handlers:{dataSource:meta}}:null}};};
    const original=contextFor({id,agent:'presentation_fixture',model:'chosen'});syncConversationComposerSelection(original.context);
    const remount=contextFor({id,agent:'simple',model:'default'});syncConversationComposerSelection(remount.context,metadata);
    expect(remount.conv.values.agent).toBe('presentation_fixture');expect(remount.meta.values.agent).toBe('presentation_fixture');expect(remount.meta.values.model).toBe('chosen');
  });
});

describe('native AG-UI conversation header selection',()=>{
  it('hydrates persisted agent/model on cold reload without requiring a legacy chat transport',async()=>{
    const conv={values:{id:'header-selection-cold',agent:'simple',model:'default'},peekFormData(){return this.values},setFormData({values}){this.values=values}};
    const meta={values:normalizeMetaResponse({agents:['simple','presentation_fixture'],models:['default','chosen'],defaults:{agent:'simple',model:'default'}}),peekFormData(){return this.values},setFormData({values}){this.values=values}};
    const context={Context:name=>name==='conversations'?{handlers:{dataSource:conv}}:name==='meta'?{handlers:{dataSource:meta}}:null};
    client.getConversation.mockResolvedValue({id:'header-selection-cold',agentId:'presentation_fixture',defaultModel:'chosen'});
    await hydrateConversationComposerSelection(context,'header-selection-cold');
    expect(conv.values.agent).toBe('presentation_fixture');expect(meta.values.agent).toBe('presentation_fixture');expect(meta.values.model).toBe('chosen');
  });
});

it('keeps explicit chooser changes when an older native header read finishes',async()=>{
  let finish;client.getConversation.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
  const conv={values:{id:'late-header-selection',agent:'simple',model:'default'},peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const meta={values:normalizeMetaResponse({agents:['simple','presentation_fixture'],models:['default','chosen'],defaults:{agent:'simple',model:'default'}}),peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const context={Context:name=>name==='conversations'?{handlers:{dataSource:conv}}:name==='meta'?{handlers:{dataSource:meta}}:null};
  const pending=hydrateConversationComposerSelection(context,'late-header-selection');
  conv.values={...conv.values,agent:'presentation_fixture',model:'chosen'};recordConversationComposerSelection(context);syncConversationComposerSelection(context);
  finish({id:'late-header-selection',agentId:'simple',defaultModel:'default'});await pending;
  expect(meta.values.agent).toBe('presentation_fixture');expect(meta.values.model).toBe('chosen');
});

it('retains an authorized header selection when catalog metadata arrives later',async()=>{
  const conv={values:{id:'header-before-catalog',agent:'simple',model:'default'},peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const meta={values:{defaults:{agent:'simple',model:'default'}},peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const context={Context:name=>name==='conversations'?{handlers:{dataSource:conv}}:name==='meta'?{handlers:{dataSource:meta}}:null};
  client.getConversation.mockResolvedValue({id:'header-before-catalog',agentId:'presentation_fixture',defaultModel:'chosen'});
  await hydrateConversationComposerSelection(context,'header-before-catalog');
  syncConversationComposerSelection(context,normalizeMetaResponse({agents:['simple','presentation_fixture'],models:['default','chosen'],defaults:{agent:'simple',model:'default'}}));
  expect(meta.values.agent).toBe('presentation_fixture');expect(meta.values.model).toBe('chosen');
});

it('hydrates owned header when a datasource refresh clears its form id but the active conversation is unchanged',async()=>{
  let finish;client.getConversation.mockImplementation(()=>new Promise(resolve=>{finish=resolve}));
  const conv={values:{id:'temporarily-cleared-id',agent:'simple'},peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const meta={values:normalizeMetaResponse({agents:['simple','presentation_fixture'],models:['default'],defaults:{agent:'simple',model:'default'}}),peekFormData(){return this.values},setFormData({values}){this.values=values}};
  const context={identity:{windowId:'header-transient-id-child'},resources:{chat:{activeConversationID:'temporarily-cleared-id'}},Context:name=>name==='conversations'?{handlers:{dataSource:conv}}:name==='meta'?{handlers:{dataSource:meta}}:null};
  const pending=hydrateConversationComposerSelection(context,'temporarily-cleared-id');conv.values={agent:'simple'};
  finish({id:'temporarily-cleared-id',agentId:'presentation_fixture',defaultModel:'default'});await pending;
  expect(conv.values.id).toBe('temporarily-cleared-id');expect(meta.values.agent).toBe('presentation_fixture');
});

it('does not apply history A after selection changes during its pending elicitation request', async () => {
  let finishElicitations;
  const pending = new Promise(resolve => { finishElicitations = resolve; });
  const values = { id: 'history-a' };
  const chat = { lastSyncReason: 'selected-history-b' };
  const messages = { setCollection: vi.fn(), setError: vi.fn() };
  const conversation = { peekFormData: () => values, setFormData: vi.fn() };
  const context = { resources: { chat }, Context(name) {
    return name === 'conversations' ? {handlers:{dataSource:conversation}}
      : name === 'messages' ? {handlers:{dataSource:messages}} : null;
  }};
  client.listPendingElicitations.mockReturnValueOnce(pending);
  const read = dsTick(context, { conversationID: 'history-a', allowLiveHydration: true,
    prefetchedTranscriptTurns: [], reason: 'history-switch' });
  await Promise.resolve();
  values.id = 'history-b';
  chat.lastSyncReason = 'selected-history-b';
  conversation.setFormData.mockClear();
  finishElicitations([]);
  await read;
  expect(chat.lastSyncReason).toBe('selected-history-b');
  expect(conversation.setFormData).not.toHaveBeenCalled();
});

it('does not replace selected history B files when history A generated-files request finishes late', async () => {
  let finishFiles;
  const pending = new Promise(resolve => { finishFiles = resolve; });
  const values = { id: 'file-history-a' };
  const chat = {};
  const context = { resources: { chat }, Context(name) {
    return name === 'conversations' ? {handlers:{dataSource:{peekFormData:()=>values,setFormData:vi.fn()}}}
      : name === 'messages' ? {handlers:{dataSource:{setCollection:vi.fn(),setError:vi.fn()}}} : null;
  }};
  requestMock.mockReturnValueOnce(pending);
  const read = dsTick(context, { conversationID: 'file-history-a', allowLiveHydration: true,
    prefetchedTranscriptTurns: [], prefetchedPendingElicitations: [], reason: 'history-switch' });
  await Promise.resolve();
  values.id = 'file-history-b';
  chat.generatedFiles = [{name:'selected-b-file'}];
  finishFiles([{name:'obsolete-a-file'}]);
  await read;
  expect(chat.generatedFiles).toEqual([{name:'selected-b-file'}]);
});

it('renders history before slow approvals and rejects the earlier A generation after A to B to A', async () => {
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const form = {id:'history-aba'};
  const chat = {conversationSelectionGeneration:1};
  const metadata = {peekFormData:()=>form,setFormData:vi.fn()};
  const context = {resources:{chat},Context(name){return name==='conversations'?{handlers:{dataSource:metadata}}:name==='messages'?{handlers:{dataSource:{setCollection:vi.fn(),setError:vi.fn()}}}:null;}};
  replacePendingElicitationsForConversationMock.mockClear();
  client.listPendingElicitations.mockReturnValueOnce(pending);
  const read = dsTick(context,{conversationID:'history-aba',allowLiveHydration:true,prefetchedTranscriptTurns:[],reason:'history-switch'});
  await Promise.resolve();
  expect(metadata.setFormData).toHaveBeenCalled();
  expect(replacePendingElicitationsForConversationMock).not.toHaveBeenCalled();
  chat.conversationSelectionGeneration = 3;
  chat.lastSyncReason = 'latest-aba-generation';
  metadata.setFormData.mockClear();
  finish([{conversationId:'history-aba',elicitationId:'obsolete-approval'}]);
  await read;
  expect(chat.lastSyncReason).toBe('latest-aba-generation');
  expect(metadata.setFormData).not.toHaveBeenCalled();
  expect(replacePendingElicitationsForConversationMock).not.toHaveBeenCalled();
});


describe('late conversation host observer', () => {
 it('attaches native host activities after a completed conversation hydrates late', async () => {
  vi.useFakeTimers();
  const originalWindow = global.window;
  global.window = { setTimeout, clearTimeout, setInterval, clearInterval, localStorage:createStorage(), sessionStorage:createStorage(), location:{pathname:'/'} };
  const form = { id:'', running:false, status:'succeeded' };
  let handlers;
  client.observesNativeWork = vi.fn(() => true);
  client.streamEvents = vi.fn((_id, value) => { handlers=value;return {close:vi.fn()}; });
  const context = {
   identity:{windowId:'chat/late-host-observer'},
   resources:{chat:{lastHasRunning:false,transcriptRows:[{id:'finished'}]}},
   Context:name => name==='conversations' ? {handlers:{dataSource:{peekFormData:()=>form}}} : null,
  };
  try {
   startPolling(context);
   expect(client.streamEvents).not.toHaveBeenCalled();
   form.id='late-completed';
   await vi.advanceTimersByTimeAsync(4000);
   expect(client.streamEvents).toHaveBeenCalledOnce();
   expect(client.streamEvents).toHaveBeenCalledWith('late-completed',expect.any(Object));
   const serverId='agui-app:late-host';
   const resourceUri='ui://late/host';
   handlers.onHostActivities([{id:'late-app',role:'activity',activityType:'mcp-apps',content:{serverId,serverHash:'hash',resourceUri,_agentlyApp:{version:'1',appInstanceId:'instance',publicServerId:serverId,serverHash:'hash',resourceUri}}}]);
   expect(getAgUiHostActivities('late-completed')).toHaveLength(1);
   expect(context.resources.chat.lastHasRunning).toBe(false);
  } finally {
   stopPolling(context);
   replaceAgUiHostActivities('late-completed',[],'agently');
   delete client.observesNativeWork;
   global.window=originalWindow;
   vi.useRealTimers();
  }
 });
});

describe('draft composer selection ownership', () => {
  const metadata = () => normalizeMetaResponse({
    agents: ['simple', 'presentation_fixture'], models: ['default', 'chosen'],
    defaults: { agent: 'simple', model: 'default' },
  });
  const draftContext = (windowId, selection = { agent: 'simple', model: 'default' }) => {
    const ds = (values) => ({ values, peekFormData() { return this.values; }, setFormData({ values }) { this.values = values; } });
    const conv = ds({ id: '', ...selection });
    const meta = ds({ ...metadata(), ...selection });
    return { conv, meta, context: { identity: { windowId }, resources: {}, Context: (name) => name === 'conversations' ? { handlers: { dataSource: conv } } : name === 'meta' ? { handlers: { dataSource: meta } } : null } };
  };
  it('retains a no-ID explicit selection across a same-window remount without changing another window', async () => {
    const original = draftContext('draft-selection-fixture', { agent: 'presentation_fixture', model: 'chosen' });
    recordConversationComposerSelection(original.context);
    syncConversationComposerSelection(original.context);
    const replacement = draftContext('draft-selection-fixture');
    syncConversationComposerSelection(replacement.context, metadata());
    expect(replacement.meta.values).toMatchObject({ agent: 'presentation_fixture', model: 'chosen' });
    expect(replacement.conv.values).toMatchObject({ id: '', agent: 'presentation_fixture', model: 'chosen' });
    const other = draftContext('other-draft-selection-fixture');
    syncConversationComposerSelection(other.context, metadata());
    expect(other.meta.values).toMatchObject({ agent: 'simple', model: 'default' });
    client.createConversation.mockReset().mockResolvedValue({ id: 'draft-selection-created' });
    ensureContextResources(replacement.context).explicitNewConversationRequested = true;
    await ensureConversation(replacement.context, { agent: replacement.meta.values.agent, model: replacement.meta.values.model, immediateSubmit: true });
    expect(client.createConversation).toHaveBeenLastCalledWith({ agentId: 'presentation_fixture' });
    expect(replacement.conv.values).toMatchObject({ id: 'draft-selection-created', agent: 'presentation_fixture', model: 'chosen' });
    publishActiveConversation('', replacement.context);
    const fresh = draftContext('draft-selection-fixture');
    syncConversationComposerSelection(fresh.context, metadata());
    expect(fresh.meta.values).toMatchObject({ agent: 'simple', model: 'default' });
  });
  it('preserves explicit auto agent and empty automatic model in the draft', () => {
    const original = draftContext('automatic-draft-fixture', { agent: 'auto', model: '' });
    recordConversationComposerSelection(original.context);
    const replacement = draftContext('automatic-draft-fixture');
    syncConversationComposerSelection(replacement.context, metadata());
    expect(replacement.meta.values).toMatchObject({ agent: 'auto', model: '' });
  });
  it('starts a new draft with the current conversation selection instead of an older draft override', async () => {
    const stale = draftContext('new-draft-reset-fixture', { agent: 'auto', model: '' });
    recordConversationComposerSelection(stale.context);
    const current = draftContext('new-draft-reset-fixture', { agent: 'presentation_fixture', model: 'chosen' });
    current.conv.values.id = 'existing-reset-fixture';
    await createNewConversation(current.context);
    const replacement = draftContext('new-draft-reset-fixture');
    syncConversationComposerSelection(replacement.context, metadata());
    expect(replacement.meta.values).toMatchObject({ agent: 'presentation_fixture', model: 'chosen' });
    expect(replacement.conv.values.id).toBe('');
  });
  it('clears draft ownership at the existing authenticated session reset boundary', async () => {
    const previousWindow = global.window;
    const listeners = new Map();
    global.window = { ...previousWindow, addEventListener: (name, callback) => listeners.set(name, callback) };
    try {
      vi.resetModules();
      const runtime = await import('./chatRuntime');
      const original = draftContext('session-reset-draft-fixture', { agent: 'presentation_fixture', model: 'chosen' });
      runtime.recordConversationComposerSelection(original.context);
      listeners.get('agently:session-reset')();
      const replacement = draftContext('session-reset-draft-fixture');
      runtime.syncConversationComposerSelection(replacement.context, metadata());
      expect(replacement.meta.values).toMatchObject({ agent: 'simple', model: 'default' });
    } finally {
      global.window = previousWindow;
    }
  });
});

describe('New Conversation window-instance ownership', () => {
  beforeEach(() => resetConversationSessionRuntime());

  function deferred() {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
  }

  function fixture(id = 'old-conversation', windowId = MAIN_CHAT_WINDOW_ID) {
    const form = { id, title: 'Old title' };
    const messages = { collection: [] };
    const context = {
      identity: { windowId },
      resources: {},
      Context(name) {
        if (name === 'conversations') return { handlers: { dataSource: {
          peekFormData: () => form,
          setFormData: ({ values }) => Object.assign(form, values),
        } } };
        if (name === 'messages') return { handlers: { dataSource: {
          setCollection: rows => { messages.collection = rows; },
          setError: vi.fn(),
        } } };
        if (name === 'meta') return { handlers: { dataSource: {
          peekFormData: () => ({ defaults: {} }),
          setFormData: vi.fn(),
        } } };
        return null;
      },
    };
    return { context, form, messages };
  }

  function browser() {
    const target = new EventTarget();
    target.location = {
      pathname: '/conversation/old-conversation', port: '8098', hostname: '127.0.0.1',
    };
    target.history = {
      state: null,
      replaceState: vi.fn((_state, _unused, path) => { target.location.pathname = path; }),
    };
    target.sessionStorage = createStorage();
    target.localStorage = createStorage();
    return target;
  }

  it('rejects a retired cached switch after reset/remount even though its Context generation is unchanged', async () => {
    const previous = global.window;
    global.window = browser();
    const goal = deferred();
    const previousGetGoal = client.getGoal;
    client.getGoal = vi.fn(() => goal.promise);
    activeWindows.value = [{
      windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 7,
      parameters: { conversations: { form: { id: 'old-conversation' } } },
    }];
    const old = fixture();
    ensureContextResources(old.context);
    cacheSettledConversationBootstrapSnapshot('old-conversation', {
      conversation: { id: 'old-conversation', status: 'succeeded' },
      turns: [], pendingElicitations: [], generatedFiles: [],
    });
    try {
      const switching = switchConversation(old.context, 'old-conversation');
      expect(client.getGoal).toHaveBeenCalledWith('old-conversation');
      const generation = old.context.resources.chat.conversationSelectionGeneration;
      requestNewConversationInMainWindow();
      const replacement = fixture('');
      ensureContextResources(replacement.context);
      expect(window.location.pathname).toBe('/');
      expect(old.context.resources.chat.conversationSelectionGeneration).toBe(generation);
      expect(activeWindows.peek().find(entry => entry.windowId === MAIN_CHAT_WINDOW_ID).conversationInstanceVersion).toBe(8);

      goal.resolve({id: 'late-goal', status: 'active', objective: 'Old conversation goal'});
      await switching;
      expect(getActiveFeeds().some(feed => feed.conversationId === 'old-conversation' && feed.feedId === 'goal')).toBe(false);
      expect(window.location.pathname).toBe('/');
      expect(replacement.form.id).toBe('');
      expect(replacement.messages.collection).toEqual([]);
      expect(activeWindows.peek().find(entry => entry.windowId === MAIN_CHAT_WINDOW_ID).parameters.conversations.form.id).toBe('');
      expect(window.sessionStorage.getItem('agently.selectedConversationId')).toBeNull();
      // Observer callbacks from the retired Context cannot publish either.
      publishActiveConversation('old-conversation', old.context);
      expect(window.location.pathname).toBe('/');
    } finally {
      if (previousGetGoal === undefined) delete client.getGoal;
      else client.getGoal = previousGetGoal;
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('does not hydrate an old transcript after a new instance takes ownership', async () => {
    const previous = global.window;
    global.window = browser();
    const transcript = deferred();
    client.getTranscript.mockReturnValueOnce(transcript.promise);
    client.listPendingElicitations.mockResolvedValueOnce([]);
    activeWindows.value = [{
      windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 11,
      parameters: { conversations: { form: { id: 'old-conversation' } } },
    }];
    const old = fixture();
    try {
      const loading = dsTick(old.context, { conversationID: 'old-conversation', allowLiveHydration: true });
      requestNewConversationInMainWindow();
      const replacement = fixture('');
      ensureContextResources(replacement.context);
      transcript.resolve([{ turnId: 'stale-turn', status: 'completed', messages: [{
        id: 'stale-message', role: 'assistant', content: 'Old report',
      }] }]);
      await loading;
      expect(old.messages.collection).toEqual([]);
      expect(replacement.messages.collection).toEqual([]);
      expect(window.location.pathname).toBe('/');
    } finally {
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('retains valid cached selection and another linked window owner', async () => {
    const previous = global.window;
    global.window = browser();
    const goal = deferred();
    const previousGetGoal = client.getGoal;
    client.getGoal = vi.fn(() => goal.promise);
    activeWindows.value = [
      { windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 2, parameters: {} },
      { windowId: 'linked-owner', windowKey: 'chat/new', conversationInstanceVersion: 4, parameters: {} },
    ];
    const linked = fixture('', 'linked-owner');
    ensureContextResources(linked.context);
    cacheSettledConversationBootstrapSnapshot('linked-conversation', {
      conversation: { id: 'linked-conversation', status: 'succeeded' },
      turns: [], pendingElicitations: [], generatedFiles: [],
    });
    try {
      const switching = switchConversation(linked.context, 'linked-conversation');
      requestNewConversationInMainWindow();
      goal.resolve(null);
      await switching;
      expect(linked.form.id).toBe('linked-conversation');
      expect(window.sessionStorage.getItem('agently.selectedConversationId:linked-owner')).toBe('linked-conversation');
      expect(window.location.pathname).toBe('/');
    } finally {
      if (previousGetGoal === undefined) delete client.getGoal;
      else client.getGoal = previousGetGoal;
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('completes cached and full main-window switches while their stamped instance stays current', async () => {
    const previous = global.window;
    const previousGetGoal = client.getGoal;
    global.window = browser();
    window.location.pathname = '/';
    client.getGoal = vi.fn().mockResolvedValue({id: 'current-goal', status: 'paused'});
    try {
      for (const cached of [true, false]) {
        const id = cached ? 'valid-cached-instance' : 'valid-full-instance';
        window.location.pathname = '/';
        activeWindows.value = [{windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 13, parameters: {}}];
        const current = fixture('');
        ensureContextResources(current.context);
        if (cached) {
          cacheSettledConversationBootstrapSnapshot(id, {conversation: {id, status: 'succeeded'}, turns: [], pendingElicitations: [], generatedFiles: []});
        } else {
          client.getConversation.mockResolvedValueOnce({id, status: 'succeeded'});
          client.getTranscript.mockResolvedValueOnce([]);
          client.listPendingElicitations.mockResolvedValueOnce([]);
        }
        await switchConversation(current.context, id);
        expect(current.form.id).toBe(id);
        expect(window.location.pathname).toBe(`/conversation/${id}`);
        expect(window.sessionStorage.getItem('agently.selectedConversationId')).toBe(id);
      }
    } finally {
      if (previousGetGoal === undefined) delete client.getGoal;
      else client.getGoal = previousGetGoal;
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('binds late-initialized real Forge Contexts to their construction-time window state', () => {
    const previous = global.window;
    global.window = browser();
    window.location.pathname = '/';
    try {
      const oldWindow = {windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 20};
      // No entry exists and resources have not yet been touched when this
      // genuine Forge Context is constructed for the old window instance.
      activeWindows.value = [];
      const old = ForgeContext(MAIN_CHAT_WINDOW_ID, {dataSource: {}, view: {}}, '', {windowState: oldWindow});
      activeWindows.value = [{...oldWindow, conversationInstanceVersion: 21}];
      publishActiveConversation('retired-before-first-call', old);
      expect(window.location.pathname).toBe('/');
      const current = ForgeContext(MAIN_CHAT_WINDOW_ID, {dataSource: {}, view: {}}, '', {windowState: activeWindows.peek()[0]});
      expect(old.resources).not.toBe(current.resources);
      publishActiveConversation('new-instance', current);
      expect(window.location.pathname).toBe('/conversation/new-instance');
    } finally {
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('does not adopt a later entry when an explicit window Context was initially unbound', () => {
    const previous = global.window;
    global.window = browser();
    window.location.pathname = '/';
    activeWindows.value = [];
    try {
      const unbound = fixture('old-unbound');
      ensureContextResources(unbound.context);
      activeWindows.value = [{windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 23}];
      publishActiveConversation('old-unbound', unbound.context);
      expect(window.location.pathname).toBe('/');
      // Identity-less non-window callers keep their legacy behavior. A
      // display fallback must not silently bind them to a window instance.
      const headless = {resources: {}};
      ensureContextResources(headless);
      activeWindows.value = [{windowId: MAIN_CHAT_WINDOW_ID, windowKey: 'chat/new', conversationInstanceVersion: 24}];
      publishActiveConversation('legacy-non-window', headless);
      expect(window.location.pathname).toBe('/conversation/legacy-non-window');
    } finally {
      activeWindows.value = [];
      global.window = previous;
    }
  });

  it('does not revive a closed linked window when its background goal read completes', async () => {
    const previous = global.window;
    const previousGetGoal = client.getGoal;
    global.window = browser();
    window.location.pathname = '/';
    const goal = deferred();
    client.getGoal = vi.fn(() => goal.promise);
    activeWindows.value = [{windowId: 'closed-linked', windowKey: 'chat/new', conversationInstanceVersion: 1}];
    const linked = fixture('', 'closed-linked');
    cacheSettledConversationBootstrapSnapshot('closed-linked-conversation', {conversation: {id: 'closed-linked-conversation', status: 'succeeded'}, turns: [], pendingElicitations: [], generatedFiles: []});
    try {
      const switching = switchConversation(linked.context, 'closed-linked-conversation');
      await switching;
      expect(window.sessionStorage.getItem('agently.selectedConversationId:closed-linked')).toBe('closed-linked-conversation');
      // Cached navigation completes before the independent goal read. Retire
      // its window/selection, then prove the late read cannot recreate them.
      activeWindows.value = [];
      window.sessionStorage.removeItem('agently.selectedConversationId:closed-linked');
      goal.resolve({id: 'closed-linked-goal', status: 'active'});
      await Promise.resolve();await Promise.resolve();await Promise.resolve();
      expect(window.sessionStorage.getItem('agently.selectedConversationId:closed-linked')).toBeNull();
      expect(getActiveFeeds().some(feed => feed.conversationId === 'closed-linked-conversation')).toBe(false);
    } finally {
      if (previousGetGoal === undefined) delete client.getGoal;
      else client.getGoal = previousGetGoal;
      activeWindows.value = [];
      global.window = previous;
    }
  });

});
