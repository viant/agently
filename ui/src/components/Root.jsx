import {ForgeThemeBoundary} from 'forge/components';
import {SampleDashboard} from 'forge/patterns';
import {usesSharedDesignSystem} from 'forge/utils/componentSystem';
import {resolveWorkspaceWindowTitle} from '../services/workspaceWindowTitle.js';
import SplitShellFloatingWindows from './SplitShellFloatingWindows.jsx';
import { useWorkspaceAdapters, setWorkspaceLifecycle } from '../services/useWorkspaceAdapters.js';
import { getWorkspaceHistory, reopenWorkspaceObject } from '../services/conversationWindow.js';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSignals } from '@preact/signals-react/runtime';
import { Button } from '@blueprintjs/core';
import { useSetting, activeWindows, addWindow, findCollectionSignal, findFormSignal, findMetadataSignal, findMetricsSignal, findViewSignal, getActiveUIBridgeTransportContext, removeWindow, selectedTabId, selectedWindowId, waitForUIBridgeReady } from 'forge/core';
import { WindowManager, WindowContent, Typography } from 'forge/components';
import ReportWindow, {isReportWindow} from './ReportWindow.jsx';
import ConversationAuditWindow, {isConversationAuditWindow} from './ConversationAuditDestination.jsx';
import { DetailContext } from '../context/DetailContext';
import { ConversationViewContext } from '../context/ConversationViewContext';
import DetailPanel, {ExecutionDetailsDialog} from './DetailPanel';
import DetailPopoutWindow from './DetailPopoutWindow';
import CodeDiffDialog from './CodeDiffDialog';
import ConfirmDialog from './ConfirmDialog';
import FileViewDialog from './FileViewDialog';
import GoalDraftDialog from './GoalDraftDialog';
import MenuBar from './MenuBar';
import {ShellIconButton} from './ShellHeader.jsx';
import { openWindow, refreshWindowDataSources } from './menuBarHelpers';
import {createDiagnosticPublishedWindowOpener,registerReadyDiagnosticPublishedWindowOpener} from '../services/perfDiagnostics';
import {confirmClosePublishedManagementWindow,clearPublishedManagementWindowDirty} from '../services/publishedManagementHostWindow';
import ToolFeedWorkspace from './ToolFeedWorkspace';
import ToolFeedDetached from './ToolFeedDetached';
import UsageBar from './UsageBar';
import TurnProgressStatus from './TurnProgressStatus';
import ConversationWorkspaceSurface from './ConversationWorkspaceSurface';
import AppSectionContent from './AppSectionContent.jsx';
import WorkspaceGlobalSearch from './WorkspaceGlobalSearch.jsx';
import WorkspaceChatDock from './WorkspaceChatDock.jsx';
import {trackWorkspaceQueryFocus} from '../services/workspaceQueryContext.js';
import {belongsToAppSection} from './sectionWindowTree.js';
import StatusBar from './StatusBar';
import WorkspaceSidebar from './WorkspaceSidebar';
import {openWorkspaceSettingsWindow} from '../services/workspaceSettingsWindow';
import {workspaceSettingsHref} from '../services/uiSettingsNavigation';
import WorkspaceSettingsDestination,{isWorkspaceSettingsWindow} from './WorkspaceSettingsDestination';
import ScheduleConversationHistory from './ScheduleConversationHistory';
import ElicitationOverlay from './ElicitationOverlay';
import {emptyPresentation,layoutPresentation, WorkflowPresentationContext} from './personal/workflowPresentation';
import { useApprovalQueue } from '../hooks/useApprovalQueue';
import { useAgUiBackendSelection } from '../hooks/useAgUiBackendSelection';
import AgUiRemoteConversation from './AgUiRemoteConversation';
import {trackConversationRestoration} from '../services/conversationRestoration';
import { CHAT_WINDOW_KEY, MAIN_CHAT_WINDOW_ID, ensureMainChatWindow, dismissWorkspaceWindowForConversation, ensureWorkspaceWindowForConversation, getScopedActiveSurface, hasScopedActiveSurfaceSelection, getScopedConversationSelection, getScopedWorkspacePresentationMode, getScopedWorkspaceSelection, getScopedWorkspaceWindowsState, getSelectedWindow, hasScopedWorkspaceState, isLinkedChildWindow, openConversationInMainWindow, reopenWorkspaceForConversation, requestNewConversationInMainWindow, resolveConversationSelection, resolveWorkspaceWindowForConversation, resolveWorkspaceWindowsForConversation, restoreWorkspaceNavigationTrailEntry, returnToParentConversation, setScopedActiveSurface, setScopedWorkspacePresentationMode, setScopedWorkspaceSelection, setScopedWorkspaceState } from '../services/conversationWindow';
import { AGENTLY_UI_BUILD } from '../buildInfo';
import { conversationIDFromPath, publishActiveConversation } from '../services/chatRuntime';
import { beginLogin, getAuthMeSilently, getAuthProvidersSilently } from '../services/agentlyClient';
import { onGoalDraftOpen } from '../services/goalDraftBus';
import { useDeveloperMode } from '../services/uiPreferences';
import { useChatProjection, useChatIsRunning } from '../services/chatStore.js';
import { resolveWorkspaceAttachmentOwnerIndex, projectedWorkspaceEntries } from '../services/workspaceAttachment.js';
import { currentPendingMCPAuth, resumePendingMCPAuth } from '../services/mcpAuth';
import {useShellNavigation} from '../hooks/useShellNavigation';
import {useConversationHeading} from '../hooks/useConversationHeading';
import {useWorkspaceStyle} from './WorkspaceStyleProvider.jsx';
import WorkspaceAccessPage from './WorkspaceAccessPage.jsx';

const SIDEBAR_DEFAULT_WIDTH = 320;
const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 520;
const COMPACT_SHELL_BREAKPOINT = 820;
const WORKSPACE_HEIGHT_KEY = 'agently.workspaceHeight';
const WORKSPACE_DEFAULT_HEIGHT = 620;
const WORKSPACE_MIN_HEIGHT = 240;
const WORKSPACE_MAX_HEIGHT = 960;
const TERMINAL_TURN_ACTIVITY_TYPES = new Set(['turn_completed', 'turn_failed', 'turn_canceled']);
const CONVERSATION_RESTORE_ACTIVITY_TYPES = new Set(['turn_started', 'turn_queued', 'turn_submitted']);

export function scheduleMissingWorkspaceRestore(conversationId, restore = reopenWorkspaceForConversation) {
  let cancelled = false;
  const restoreIfNeeded = () => {
    // A scheduled restore must not overtake a later chat or route selection.
    if (cancelled || conversationIDFromPath(window.location.pathname) !== conversationId) return;
    if (getScopedActiveSurface(conversationId) !== 'workspace') return;
    if (!hasScopedWorkspaceState(conversationId)) return;
    restore(conversationId);
  };
  const timer = window.setTimeout(restoreIfNeeded, 250);
  const interval = window.setInterval(restoreIfNeeded, 1500);
  return () => {
    cancelled = true;
    window.clearTimeout(timer);
    window.clearInterval(interval);
  };
}

export function resolveConversationWorkspaceAttachmentWindows(history = [], restored = [], live = []) {
  const byWindowId = new Map();
  for (const entries of [history, restored, live]) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const windowId = String(entry?.windowId || '').trim();
      if (windowId) byWindowId.set(windowId, entry);
    }
  }
  return [...byWindowId.values()];
}

export function shouldRestoreConversationForActivity({
  eventConversationId = '',
  activeConversationId = '',
  activeSurface = 'conversation',
  workspaceFull = false,
  eventType = '',
} = {}) {
  const eventID = String(eventConversationId || '').trim();
  const activeID = String(activeConversationId || '').trim();
  // Ordinary conversation activity preserves the user's current surface.
  // Only an explicit history request should return to the transcript.
  return !!eventID && eventID === activeID && eventType === 'conversation_requested';
}

export function shouldScrollConversationAfterTurn({
  eventConversationId = '',
  activeConversationId = '',
  activeSurface = 'conversation',
  eventType = '',
} = {}) {
  const eventID = String(eventConversationId || '').trim();
  const activeID = String(activeConversationId || '').trim();
  return activeSurface === 'conversation'
    && !!eventID
    && eventID === activeID
    && TERMINAL_TURN_ACTIVITY_TYPES.has(String(eventType || '').trim().toLowerCase());
}

export function scrollConversationFeedToEnd(root = null) {
  const stage = root?.querySelector?.('[data-testid="chat-feed-stage"]') || null;
  if (!stage || stage.dataset?.following === 'false') return false;
  if (typeof stage.scrollTo === 'function') {
    stage.scrollTo({ top: Number(stage.scrollHeight || 0), behavior: 'smooth' });
    return true;
  }
  const lastResponse = stage.lastElementChild?.lastElementChild || stage.lastElementChild;
  if (typeof lastResponse?.scrollIntoView !== 'function') return false;
  lastResponse.scrollIntoView({ block: 'end', inline: 'nearest', behavior: 'smooth' });
  return true;
}

function clampSidebarWidth(value, min = SIDEBAR_MIN_WIDTH, max = SIDEBAR_MAX_WIDTH) {
  const next = Number(value || 0);
  if (!Number.isFinite(next)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.min(max, Math.max(min, Math.round(next)));
}

export function isCompactShellViewport(width, sections = false) {
  const next = Number(width || 0);
  return Number.isFinite(next) && next > 0 && next <= (sections ? 760 : COMPACT_SHELL_BREAKPOINT);
}

export function shouldForceWorkspaceFull({
  isCompactShell = false,
  showWorkspacePane = false,
} = {}) {
  return isCompactShell === true && showWorkspacePane === true;
}

export function resolveEffectiveWorkspaceCollapsed({
  isCompactShell = false,
  isWorkspaceCollapsed = false,
} = {}) {
  return isCompactShell ? false : isWorkspaceCollapsed === true;
}

export function shouldCaptureDesktopSidebarPreference({
  wasCompactShell = false,
  isCompactShell = false,
} = {}) {
  return wasCompactShell === false && isCompactShell === true;
}

export function shouldRestoreDesktopSidebarPreference({
  wasCompactShell = false,
  isCompactShell = false,
} = {}) {
  return wasCompactShell === true && isCompactShell === false;
}

function clampWorkspaceHeight(value) {
  const next = Number(value || 0);
  if (!Number.isFinite(next)) return WORKSPACE_DEFAULT_HEIGHT;
  return Math.min(WORKSPACE_MAX_HEIGHT, Math.max(WORKSPACE_MIN_HEIGHT, Math.round(next)));
}

function workspaceHeightStorageKey(conversationId = '') {
  const id = String(conversationId || '').trim();
  return id ? `${WORKSPACE_HEIGHT_KEY}:${id}` : WORKSPACE_HEIGHT_KEY;
}

function hasStoredWorkspaceHeight(conversationId = '') {
  if (typeof window === 'undefined') return false;
  try {
    const raw = String(window.sessionStorage?.getItem(workspaceHeightStorageKey(conversationId)) || '').trim();
    return raw !== '';
  } catch (_) {
    return false;
  }
}

function resolveActivatedWorkspaceHeight() {
  if (typeof document === 'undefined') return WORKSPACE_DEFAULT_HEIGHT;
  const shellHeight = Number(
    document.querySelector('.app-chat-content-column')?.clientHeight
    || document.querySelector('.app-window-split-stack')?.clientHeight
    || document.documentElement?.clientHeight
    || 0
  );
  if (!(shellHeight > 0)) return WORKSPACE_DEFAULT_HEIGHT;
  return clampWorkspaceHeight(Math.round(shellHeight * (2 / 3)));
}

export function resolveInitialAuthState(providers, me, probeError = null) {
  if (probeError) {
    const status = Number(probeError.status || 0);
    return status === 401 || status === 403 ? 'required' : 'ready';
  }
  const normalized = Array.isArray(providers) ? providers : [];
  const hasLocalProvider = normalized.some((entry) => {
    const type = String(entry?.type || '').trim().toLowerCase();
    return type === 'local';
  });
  const hasOAuthProvider = normalized.some((entry) => {
    const type = String(entry?.type || '').trim().toLowerCase();
    return type === 'bff' || type === 'oidc' || type === 'jwt';
  });
  const hasLocalOnlyProvider = normalized.length > 0 && normalized.every((entry) => {
    const type = String(entry?.type || '').trim().toLowerCase();
    return type === 'local';
  });
  const hasAnyProvider = normalized.length > 0;
  if (me) return 'ready';
  if (hasLocalProvider) return 'ready';
  if (hasLocalOnlyProvider) return 'ready';
  // Auth is enabled (providers configured) but user is not authenticated.
  if (hasOAuthProvider) return 'required';
  // For local-only auth: if providers are listed but /me returned null,
  // the session is gone (server restart) — show sign-in prompt.
  if (hasAnyProvider && !me) return 'required';
  return 'ready';
}

export function resolveOAuthProviderLabel(providers) {
  const normalized = Array.isArray(providers) ? providers : [];
  const match = normalized.find((entry) => {
    const type = String(entry?.type || '').trim().toLowerCase();
    return type === 'bff' || type === 'oidc' || type === 'jwt';
  });
  if (!match) return '';
  // Prefer explicit label; fall back to name; skip generic values.
  const label = String(match?.label || match?.name || '').trim();
  const lower = label.toLowerCase();
  if (!label || lower === 'oauth' || lower === 'oauth2' || lower === 'jwt') {
    return '';
  }
  return label;
}

export function resolveSelectedMainWindow(windows = [], selectedTabWindowId = '', selectedFocusedWindowId = '', fallbackWindow = null) {
  const list = Array.isArray(windows) ? windows : [];
  const primaryId = String(selectedTabWindowId || selectedFocusedWindowId || '').trim();
  if (primaryId) {
    const matched = list.find((entry) => String(entry?.windowId || '').trim() === primaryId);
    if (matched?.region === 'app.section') return list.find(entry => entry.windowId === MAIN_CHAT_WINDOW_ID) || null;
    if (matched) return matched;
  }
  if (fallbackWindow?.region === 'app.section') return list.find(entry => entry.windowId === MAIN_CHAT_WINDOW_ID) || null;
  return fallbackWindow || null;
}

export function shouldShowChatChrome(windowEntry = null) {
  return String(windowEntry?.windowKey || '').trim() === CHAT_WINDOW_KEY;
}

export function resolveChatChromeWindow({
  shouldRenderSplitShell = false,
  hostedBottomWindow = null,
  selectedWindow = null,
} = {}) {
  return shouldRenderSplitShell ? (hostedBottomWindow || null) : (selectedWindow || null);
}

export function shouldShowChatChromeForLayout({
  chatChromeWindow = null,
  effectiveWorkspaceFull = false,
} = {}) {
  return shouldShowChatChrome(chatChromeWindow) && effectiveWorkspaceFull !== true;
}

export function resolveWorkspaceVisibilitySelection({
  nextVisible = true,
  activeWorkspaceWindowId = '',
  mainChatWindowId = '',
} = {}) {
  if (nextVisible !== false) {
    return '';
  }
  if (!String(activeWorkspaceWindowId || '').trim()) {
    return '';
  }
  return String(mainChatWindowId || MAIN_CHAT_WINDOW_ID).trim() || MAIN_CHAT_WINDOW_ID;
}

export function shouldReturnSelectionToMainChat({
  showWorkspaceWindow = true,
  activeWorkspaceWindowId = '',
  selectedWindowId = '',
} = {}) {
  if (showWorkspaceWindow !== false) {
    return false;
  }
  const activeId = String(activeWorkspaceWindowId || '').trim();
  const selectedId = String(selectedWindowId || '').trim();
  return !!activeId && activeId === selectedId;
}

export function shouldReturnCollapsedWorkspaceSelectionToMainChat({
  effectiveWorkspaceCollapsed = false,
  activeWorkspaceWindowId = '',
  selectedWindowId = '',
} = {}) {
  if (effectiveWorkspaceCollapsed !== true) {
    return false;
  }
  const activeId = String(activeWorkspaceWindowId || '').trim();
  const selectedId = String(selectedWindowId || '').trim();
  return !!activeId && activeId === selectedId;
}

export function resolveActiveConversationId({
  chatChromeWindowId = '',
  mainConversationId = '',
  scopedConversationId = '',
} = {}) {
  return String(scopedConversationId || mainConversationId || '').trim();
}

export function shouldPersistWorkspaceHeight({
  activeWorkspaceWindowId = '',
  hasStoredHeight = false,
} = {}) {
  return String(activeWorkspaceWindowId || '').trim() !== '' || hasStoredHeight === true;
}

const isExplicitWorkspaceNavigation = entry => entry?.workspaceObject?.placement?.preferred === 'workspace'
  && ['ui/view/open', 'ui/view:open'].includes((entry.workspaceObject.lastActivatedBy || entry.workspaceObject.origin)?.toolName);

export function shouldPromoteFreshWorkspaceSurface({
  activeSurface = 'conversation',
  developerMode = false,
  mainConversationId = '',
  activeWorkspaceWindow = null,
  selectedWindowId = '',
  conversationRows = [],
  turnRunning = false,
} = {}) {
  // The navigation command selects the shell while protected content loads.
  const originTurnId = activeWorkspaceWindow?.workspaceObject?.lastActivatedBy?.turnId || activeWorkspaceWindow?.workspaceObject?.origin?.turnId;
  const confirmationCommitted = conversationRows.some((row) => row.turnId === originTurnId && (
    (row.kind === 'assistant' && !!String(row.content || '').trim() && !['running', 'streaming', 'pending'].includes(row.status))
    || (row.kind === 'iteration' && row.lifecycle === 'completed' && row.rounds?.some((round) => round.finalResponse && !!String(round.content || '').trim()))
  ));
  const navigationReady = isExplicitWorkspaceNavigation(activeWorkspaceWindow)
    ? activeWorkspaceWindow.workspaceObject.lifecycle?.state === 'ready'
    : !turnRunning && confirmationCommitted;
  return navigationReady && activeSurface !== 'workspace'
    && !!mainConversationId
    && activeWorkspaceWindow?.conversationId === mainConversationId
    && activeWorkspaceWindow?.hostOpenState === 'fresh'
    && ['opening', 'ready'].includes(activeWorkspaceWindow?.workspaceObject?.lifecycle?.state)
    && !!originTurnId
    && activeWorkspaceWindow?.windowId === selectedWindowId;

}

export function resolveAcknowledgedWorkspaceWindow({candidate, windows = [], conversationId, previousWindowId, rows = []}) {
  const canActivate = (entry) => !entry?.workspaceObject || entry?.hostOpenState !== 'fresh'
    || shouldPromoteFreshWorkspaceSurface({activeSurface: 'conversation', mainConversationId: conversationId,
      activeWorkspaceWindow: entry, selectedWindowId: entry?.windowId, conversationRows: rows});
  if (!candidate || canActivate(candidate)) return candidate;
  // Pending renderers remain mounted in the hidden host; keep the acknowledged
  // object visible until its successor has both readiness and confirmation.
  return windows.find((entry) => entry.windowId === previousWindowId && canActivate(entry))
    || windows.filter(canActivate).at(-1) || candidate;
}

export function isHostedWorkspaceChildOfMainChat(windowEntry = null) {
  return String(windowEntry?.presentation || '').trim().toLowerCase() === 'hosted'
    && String(windowEntry?.region || '').trim().toLowerCase() === 'chat.top'
    && String(windowEntry?.parentKey || '').trim() === MAIN_CHAT_WINDOW_ID
    && windowEntry?.inTab !== false;
}

export function isConversationHostedWorkspaceChild(windowEntry = null, conversationId = '') {
  return isHostedWorkspaceChildOfMainChat(windowEntry)
    && windowBelongsToConversation(windowEntry, conversationId);
}

export function isConversationOwnedWorkspaceWindow(windowEntry = null, conversationId = '') {
  return isWorkspaceRegionWindow(windowEntry)
    && windowBelongsToConversation(windowEntry, conversationId);
}

function isWorkspaceRegionWindow(windowEntry = null) {
  return String(windowEntry?.presentation || '').trim().toLowerCase() === 'hosted'
    && String(windowEntry?.region || '').trim().toLowerCase() === 'chat.top';
}

function isChatBottomRegionWindow(windowEntry = null) {
  return String(windowEntry?.presentation || '').trim().toLowerCase() === 'hosted'
    && String(windowEntry?.region || '').trim().toLowerCase() === 'chat.bottom';
}

function windowBelongsToConversation(windowEntry = null, conversationId = '') {
  const targetId = String(conversationId || '').trim();
  if (!targetId || !windowEntry) return false;
  return String(windowEntry?.conversationId || '').trim() === targetId;
}

export function resolveShellWorkspaceWindows(windows = [], conversationId = '') {
  return windows.filter((entry) => isHostedWorkspaceChildOfMainChat(entry)
    && (String(conversationId || '').trim()
      ? windowBelongsToConversation(entry, conversationId)
      : !String(entry?.conversationId || '').trim()));
}

export function resolveHostedBottomWindow(selectedWindow = null, mainChatWindow = null, windows = [], conversationId = '') {
  if (selectedWindow && isLinkedChildWindow(selectedWindow)) {
    return selectedWindow;
  }
  if (selectedWindow && isChatBottomRegionWindow(selectedWindow) && windowBelongsToConversation(selectedWindow, conversationId)) {
    return selectedWindow;
  }
  const list = Array.isArray(windows) ? windows : [];
  const liveMatch = list.find((entry) => isChatBottomRegionWindow(entry) && windowBelongsToConversation(entry, conversationId));
  if (liveMatch) {
    return liveMatch;
  }
  return mainChatWindow || null;
}

export function resolveMainWindowCloseConversationId(mainWindowConversationId = '') {
  return String(mainWindowConversationId || '').trim();
}

function attachResolvedMetrics(windowEntry = null) {
  return windowEntry;
}

function resolvePathValue(holder, selector = '') {
  const path = String(selector || '').trim();
  if (!path) return holder;
  return path.split('.').reduce((acc, part) => {
    if (acc == null || typeof acc !== 'object') return undefined;
    return acc[part];
  }, holder);
}

function resolveMetadataBoundWindowTitle(windowEntry = null) {
  const windowId = String(windowEntry?.windowId || '').trim();
  if (!windowId) return '';
  try {
    const metadata = findMetadataSignal(windowId)?.value || null;
    const binding = metadata?.window?.titleBinding || metadata?.view?.titleBinding;
    if (!binding) return '';
    const dataSourceRef = String(binding?.dataSourceRef || binding?.ref || '').trim();
    const selector = String(binding?.selector || binding?.field || '').trim();
    const source = String(binding?.source || 'metrics').trim().toLowerCase();
    if (!dataSourceRef) return '';
    const dataSourceId = `${windowId}DS${dataSourceRef}`;
    let data = null;
    switch (source) {
      case 'collection':
      case 'data': {
        const collection = findCollectionSignal(dataSourceId)?.value;
        data = Array.isArray(collection) ? (collection[0] || null) : collection;
        break;
      }
      case 'metrics':
      default:
        data = findMetricsSignal(dataSourceId)?.value || null;
        if ((data == null || (typeof data === 'object' && Object.keys(data).length === 0))) {
          const collection = findCollectionSignal(dataSourceId)?.value;
          data = Array.isArray(collection) ? (collection[0] || null) : collection;
        }
        break;
    }
    // Honor the same native title template as WindowContent so the shell and
    // workspace tab agree, including a presentation's constant page title.
    const template = String(binding?.template || '').trim();
    if (template) {
      const title = template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, token) => {
        const value = resolvePathValue(data || {}, String(token || '').trim());
        return value == null ? '' : String(value);
      }).replace(/\s{2,}/g, ' ').trim();
      if (title) return title;
    }
    const resolved = resolvePathValue(data, selector);
    if (resolved != null && String(resolved).trim() !== '') {
      return String(resolved).trim();
    }
    if (typeof document !== 'undefined') {
      const domSelector = String(binding?.domSelector || binding?.selectorCss || '').trim();
      const controlId = String(binding?.controlId || binding?.domControlId || '').trim();
      if (domSelector || controlId) {
        try {
          const base = document.querySelector(`[data-workspace-window-id="${windowId}"]`);
          const node = domSelector
            ? base?.querySelector?.(domSelector)
            : base?.querySelector?.(`[data-forge-control-id="${controlId}"]`);
          const text = String(node?.textContent || '').trim();
          if (text) return text;
        } catch (_) {}
      }
    }
    return '';
  } catch (_) {
    return '';
  }
}

export function resolveHostedWorkspaceTabLabel(windowEntry = null) {
  return resolveMainWindowHeaderTitle(windowEntry);
}

export function resolveHostedWorkspaceTabs(workspaceWindows = [], activeWindowId = '') {
  const selectedId = String(activeWindowId || '').trim();
  return (Array.isArray(workspaceWindows) ? workspaceWindows : []).map((entry) => ({
    windowId: String(entry?.windowId || '').trim(),
    label: resolveHostedWorkspaceTabLabel(entry),
    isActive: String(entry?.windowId || '').trim() === selectedId,
  }));
}

export function resolveMainWindowHeaderTitle(windowEntry = null) {
  const boundTitle = resolveMetadataBoundWindowTitle(windowEntry);
  if (boundTitle) return boundTitle;
  const metadata = findMetadataSignal(String(windowEntry?.windowId || '').trim())?.value;
  return resolveWorkspaceWindowTitle(windowEntry, metadata);
}

export function shouldShowMainWindowHeader(windowEntry = null) {
  const windowKey = String(windowEntry?.windowKey || '').trim();
  if (windowKey === 'schedule' || windowKey === 'schedule/history') {
    return false;
  }
  if (isLinkedChildWindow(windowEntry)) {
    return true;
  }
  return !shouldShowChatChrome(windowEntry)
    && windowEntry?.inTab !== false
    && resolveMainWindowHeaderTitle(windowEntry) !== '';
}

export function shouldUseConversationWorkspaceFallback(selectedWindow = null) {
  if (!selectedWindow) return true;
  return shouldShowChatChrome(selectedWindow) || isChatBottomRegionWindow(selectedWindow);
}

export function resolveWindowRefreshDataSources(windowKey = '') {
  switch (String(windowKey || '').trim()) {
    case 'schedule':
      return ['schedules'];
    case 'schedule/history':
      return ['runs'];
    case 'recommendationList':
      return ['recommendation_list'];
    case 'recommendation':
    case 'recommendationReview':
      return ['recommendation'];
    default:
      return [];
  }
}

export function resolveRouteBootstrapAction(pathname = '', authState = '') {
  if (authState !== 'ready') return { type: 'none', conversationId: '' };
  const routeConversationId = conversationIDFromPath(pathname);
  if (routeConversationId) {
    return { type: 'conversation', conversationId: routeConversationId };
  }
  if (pathname === '/' || pathname === '/ui') {
    return { type: 'new', conversationId: '' };
  }
  return { type: 'none', conversationId: '' };
}

export function shouldReplayRouteConversationBootstrap({
  pathname = '',
  authState = '',
  mainConversationId = '',
  hasChatFeed = false,
  hasWorkspace = false,
  expectedConversationId = '',
} = {}) {
  if (authState !== 'ready') return false;
  const routeConversationId = String(conversationIDFromPath(pathname) || '').trim();
  if (!routeConversationId) return false;
  if (expectedConversationId && routeConversationId !== expectedConversationId) return false;
  const selectedConversationId = String(mainConversationId || '').trim();
  if (selectedConversationId && selectedConversationId !== routeConversationId) return false;
  return !hasChatFeed && !hasWorkspace;
}

export function hasRenderedChatContent(doc = null) {
  const target = doc || (typeof document !== 'undefined' ? document : null);
  const feed = target?.querySelector?.('.app-chat-feed');
  return !!feed && Number(feed.childElementCount || 0) > 0;
}

export function resolveSplitChatClassName({
  showWorkspacePane = false,
  activeSurface = 'conversation',
  composerExpanded = false,
} = {}) {
  if (!showWorkspacePane || activeSurface !== 'workspace') return 'app-window-split-chat';
  return `app-window-split-chat is-composer-only${composerExpanded ? ' is-composer-expanded' : ''}`;
}

export default function Root() {
  const {connectorConfig: hostConfig} = useSetting();
  useSignals();
  void selectedTabId.value;
  void selectedWindowId.value;
  void activeWindows.value;
  const [conversationSelectionEpoch, setConversationSelectionEpoch] = useState(0);
  const activatedWorkspaceIntents = useRef(new Set());
  const [selectedTool, setSelectedTool] = useState(null);
  const [isPanelOpen, setIsPanelOpen] = useState(false);
  const [detailMode, setDetailMode] = useState(() => {
    if (typeof window === 'undefined') return 'right';
    const stored = String(window.localStorage?.getItem('agently.detailMode') || '').trim();
    return stored === 'left' || stored === 'window' ? stored : 'right';
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !isCompactShellViewport(window.innerWidth);
  });
  const [layoutTopbarActions, setLayoutTopbarActions] = useState([]);
  const [workflowApplications, setWorkflowApplications] = useState();
  const [searchResultWindowId, setSearchResultWindowId] = useState(null);
  const [sectionNavigation, setSectionNavigation] = useState(null);
  const [appSection, setAppSection] = useState('chat');
  const workspaceTheme = useWorkspaceStyle()?.state;
  const [sectionDestination, setSectionDestination] = useState('');
  const [sectionView, setSectionView] = useState(null);
  const closedSectionWindowRef = useRef(null);
  const [brandMount, setBrandMount] = useState(null);
  const [profileMount, setProfileMount] = useState(null);
  const navigationTriggerRef = useRef(null);
  const [viewerHeaderMount, setViewerHeaderMount] = useState(null);
  const [chatHeaderMount, setChatHeaderMount] = useState(null);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    return SIDEBAR_DEFAULT_WIDTH;
  });
  const [sidebarPreferenceKey, setSidebarPreferenceKey] = useState('');
  const [sidebarPreferenceFormat, setSidebarPreferenceFormat] = useState('object');
  const [sidebarPreferencesReady, setSidebarPreferencesReady] = useState(false);
  const sidebarBoundsRef = useRef({ min: SIDEBAR_MIN_WIDTH, max: SIDEBAR_MAX_WIDTH });
  // Render the shell optimistically. Protected endpoints still emit the
  // authoritative unauthorized event; auth discovery must not gate chat.
  const [authState, setAuthState] = useState('ready');
  useEffect(() => authState === 'ready' ? trackWorkspaceQueryFocus() : undefined, [authState]);
  const [navigationReady, setNavigationReady] = useState(false);
  const [mcpResumePending, setMCPResumePending] = useState(() => currentPendingMCPAuth());
  const [oauthProviderLabel, setOAuthProviderLabel] = useState('');
  const developerMode = useDeveloperMode();
  const [goalDraftState, setGoalDraftState] = useState({ isOpen: false, conversationId: '', initialDraft: '' });
  const [workspacePresentationMode, setWorkspacePresentationModeState] = useState('full');
  const [workspaceComposerExpanded, setWorkspaceComposerExpanded] = useState(false);
  const [activeSurface, setActiveSurfaceState] = useState('conversation');
  const [workspaceHeight, setWorkspaceHeight] = useState(WORKSPACE_DEFAULT_HEIGHT);
  const [stableMainChatWindow, setStableMainChatWindow] = useState(null);
  const [isCompactShell, setIsCompactShell] = useState(() => {
    if (typeof window === 'undefined') return false;
    return isCompactShellViewport(window.innerWidth);
  });
  const fixedNavigation = usesSharedDesignSystem(workspaceTheme) && sectionNavigation && appSection === 'workspaces' && !isCompactShell;
  const primaryRailOnly = sectionNavigation && appSection.startsWith('action:');
  const desktopSidebarExpanded = isSidebarOpen && !primaryRailOnly;
  const resizeStateRef = useRef(null);
  const workspaceResizeStateRef = useRef(null);
  const sidebarOpenRef = useRef(isSidebarOpen);
  const desktopSidebarOpenRef = useRef(true);
  const previousCompactShellRef = useRef(isCompactShell);
  const backendSelection = useAgUiBackendSelection(authState === 'ready');
  const workflowUI = useMemo(() => authState === 'ready' && !backendSelection.isRemote
    ? layoutPresentation(workflowApplications, layoutTopbarActions) : emptyPresentation,
    [authState, backendSelection.isRemote, workflowApplications, layoutTopbarActions]);
  const approvals = useApprovalQueue(authState === 'ready', backendSelection.selectedId, layoutTopbarActions, workflowUI);
  const selectedWindow = resolveSelectedMainWindow(
    activeWindows.value,
    selectedTabId.value,
    selectedWindowId.value,
    getSelectedWindow()
  );
  useEffect(() => setSearchResultWindowId(null), [appSection, sectionDestination]);
  const currentSectionView = sectionView?.section === appSection && sectionView?.destination === sectionDestination ? sectionView : null;
  const searchActionId = hostConfig?.workspace?.headerSearchActionId;
  const searchAction = sectionNavigation && searchActionId && layoutTopbarActions.find(entry =>
    entry.id === searchActionId && entry.action?.type === 'window' && entry.action.resourceUri && !entry.disabled);
  const workspaceSearchHeader = !!searchAction && appSection === 'workspaces';
  const sectionWindow = activeWindows.value.find(entry =>
    entry.windowId === (workspaceSearchHeader && searchResultWindowId ? searchResultWindowId : currentSectionView?.windowId));
  const showAppSection = sectionNavigation && appSection !== 'chat' || !!currentSectionView?.overview;
  const workspaceOverview = sectionNavigation && appSection === 'workspaces' && !sectionDestination;
  const appSectionTitle = appSection === 'workspaces' ? (workspaceOverview ? 'Overview' : 'Workspaces')
    : layoutTopbarActions.find(entry => `action:${entry.id}` === appSection)?.title || 'Workspace';
  const selectedWindowForTitle = attachResolvedMetrics(selectedWindow);
  const mainChatWindow = useMemo(
    () => (Array.isArray(activeWindows.value)
      ? activeWindows.value.find((entry) => String(entry?.windowId || '').trim() === MAIN_CHAT_WINDOW_ID) || null
      : null),
    [activeWindows.value]
  );
  useEffect(() => {
    if (mainChatWindow?.windowId) {
      setStableMainChatWindow(mainChatWindow);
    }
  }, [mainChatWindow]);
  useEffect(() => {
    sidebarOpenRef.current = isSidebarOpen;
    if (!isCompactShell) {
      desktopSidebarOpenRef.current = isSidebarOpen;
    }
  }, [isCompactShell, isSidebarOpen]);
  const effectiveMainChatWindow = mainChatWindow || stableMainChatWindow;
  const mainConversationId = String(
    resolveConversationSelection(MAIN_CHAT_WINDOW_ID)
    || ''
  ).trim();
  const conversationHeading = useConversationHeading(mainConversationId, sectionNavigation);
  const shellNavigation = useShellNavigation({enabled: sectionNavigation, section: appSection, destination: sectionDestination, conversationId: mainConversationId,
    waitForStartup:waitForUIBridgeReady,
    onRestore: entry => {
      setAppSection(entry.section);
      setSectionDestination(entry.destination || '');
      if (entry.section === 'chat') {
        selectedWindowId.value = MAIN_CHAT_WINDOW_ID;
        selectedTabId.value = MAIN_CHAT_WINDOW_ID;
      }
      if (!entry.selectionInProgress && entry.conversationId !== mainConversationId) openConversationInMainWindow(entry.conversationId);
      if (isCompactShell) setIsSidebarOpen(false);
    }});
  const projectedConversationRows = useChatProjection(mainConversationId);
  const chatRunning = useChatIsRunning(mainConversationId);
  const hasInlineRequestProgress = sectionNavigation && projectedConversationRows.some(row => row.kind === 'iteration'
    && ['pending','running'].includes(row.lifecycle) && row.hostEffectsAllowed !== false && row.connectionProfile !== 'standard');
  const [readChatRows, setReadChatRows] = useState({conversationId: '', keys: []});
  const assistantRows = projectedConversationRows.filter((row) => row.kind === 'assistant' || row.kind === 'iteration');
  const unreadChatCount = readChatRows.conversationId === mainConversationId
    ? assistantRows.filter((row) => !readChatRows.keys.includes(row.renderKey)).length : 0;
  useEffect(() => {
    if (activeSurface === 'conversation' || readChatRows.conversationId !== mainConversationId) {
      const keys = assistantRows.map((row) => row.renderKey);
      if (readChatRows.conversationId !== mainConversationId || JSON.stringify(keys) !== JSON.stringify(readChatRows.keys)) {
        setReadChatRows({conversationId: mainConversationId, keys});
      }
    }
  }, [mainConversationId, activeSurface, projectedConversationRows, readChatRows]);

  const resolvedConversationWorkspaceWindow = useMemo(
    () => resolveWorkspaceWindowForConversation(mainConversationId),
    [mainConversationId, activeWindows.value]
  );
  const workspaceWindows = useMemo(
    () => (mainConversationId
      ? resolveWorkspaceWindowsForConversation(mainConversationId)
      : resolveShellWorkspaceWindows(activeWindows.value || [])).map((entry) => attachResolvedMetrics(entry)),
    [mainConversationId, activeWindows.value, selectedWindowId.value, selectedTabId.value]
  );
  const workspaceStatePersistenceSignature = workspaceWindows.map((entry) => {
    const windowId = String(entry?.windowId || '').trim();
    const hasInlineMetadata = entry?.inlineMetadata && typeof entry.inlineMetadata === 'object';
    const inlineNamespace = hasInlineMetadata ? String(entry.inlineMetadata.namespace || '').trim() : '';
    const windowFormState = windowId ? (findFormSignal(`${windowId}:windowForm`)?.value || {}) : {};
    const viewState = windowId ? (findViewSignal(windowId)?.value || {}) : {};
    return `${windowId}:${hasInlineMetadata ? 1 : 0}:${inlineNamespace}:${JSON.stringify(windowFormState)}:${JSON.stringify(viewState)}`;
  }).join('|');
  const linkedChildWindow = isLinkedChildWindow(selectedWindow) ? selectedWindow : null;
  const activeWindowTitle = resolveMainWindowHeaderTitle(selectedWindowForTitle);
  const useConversationWorkspaceFallback = shouldUseConversationWorkspaceFallback(selectedWindow);
  const workspaceCandidate = !linkedChildWindow
    ? (
        selectedWindow
        && (
          (selectedWindow?.inTab !== false
            && (windowBelongsToConversation(selectedWindow, mainConversationId)
              || (!mainConversationId && resolveShellWorkspaceWindows([selectedWindow]).length > 0))
            && isWorkspaceRegionWindow(selectedWindow))
          || isConversationHostedWorkspaceChild(selectedWindow, mainConversationId)
        )
          ? attachResolvedMetrics(selectedWindow)
          : (
              useConversationWorkspaceFallback && isWorkspaceRegionWindow(resolvedConversationWorkspaceWindow)
                ? attachResolvedMetrics(resolvedConversationWorkspaceWindow)
                : null
            )
      )
    : null;
  const activeWorkspaceWindow = resolveAcknowledgedWorkspaceWindow({candidate: workspaceCandidate, windows: workspaceWindows,
    conversationId: mainConversationId, previousWindowId: getScopedWorkspaceSelection(mainConversationId), rows: projectedConversationRows});
  const workspaceTabs = useMemo(
    () => resolveHostedWorkspaceTabs(workspaceWindows, activeWorkspaceWindow?.windowId),
    [workspaceWindows, activeWorkspaceWindow?.windowId]
  );
  const activeWorkspaceTitle = resolveMainWindowHeaderTitle(activeWorkspaceWindow);
  const workspaceSharePct = Number(activeWorkspaceWindow?.workspaceSharePct || 0);
  const workspaceMinHeight = Number(activeWorkspaceWindow?.workspaceMinHeight || 0);
  const hostedBottomWindow = resolveHostedBottomWindow(selectedWindow, effectiveMainChatWindow, activeWindows.value, mainConversationId);
  const selectedWindowShowsChatChrome = shouldShowChatChrome(selectedWindow);
  const shouldRenderSplitShell = !!(
    (effectiveMainChatWindow || activeWorkspaceWindow)
    && (
      showAppSection
      || !selectedWindow
      ||
      selectedWindowShowsChatChrome
      || !!activeWorkspaceWindow
      || isChatBottomRegionWindow(selectedWindow)
    )
  );
  const chatChromeWindow = resolveChatChromeWindow({
    shouldRenderSplitShell,
    hostedBottomWindow,
    selectedWindow,
  });
  const activeConversationId = resolveActiveConversationId({
    chatChromeWindowId: String(chatChromeWindow?.windowId || '').trim(),
    mainConversationId,
    scopedConversationId: getScopedConversationSelection(String(chatChromeWindow?.windowId || '').trim()),
  });
  const showWorkspacePane = !!(workspaceWindows.length > 0 && activeWorkspaceWindow);
  const hasAssistantWorkspaceLink = resolveWorkspaceAttachmentOwnerIndex(
    projectedConversationRows,
    showWorkspacePane ? activeWorkspaceWindow : null
  ) >= 0;
  const isWorkspaceFull = workspacePresentationMode === 'full';
  const forceWorkspaceFull = shouldForceWorkspaceFull({ isCompactShell, showWorkspacePane });
  const effectiveWorkspaceFull = showWorkspacePane && (isWorkspaceFull || forceWorkspaceFull);
  const showChatChrome = shouldShowChatChromeForLayout({
    chatChromeWindow,
    effectiveWorkspaceFull,
  });
  const isWorkspaceCollapsed = activeWorkspaceWindow?.workspaceCollapsed === true;
  const effectiveWorkspaceCollapsed = resolveEffectiveWorkspaceCollapsed({
    isCompactShell,
    isWorkspaceCollapsed,
  });

  const setWorkspacePresentationMode = React.useCallback((mode) => {
    const next = String(mode || '').trim().toLowerCase() === 'full' ? 'full' : 'split';
    setWorkspacePresentationModeState(next);
    if (mainConversationId) {
      setScopedWorkspacePresentationMode(mainConversationId, next);
    }
  }, [mainConversationId]);

  const setActiveSurface = React.useCallback((surface) => {
    const next = String(surface || '').trim().toLowerCase() === 'workspace' ? 'workspace' : 'conversation';
    setActiveSurfaceState(next);
    if (mainConversationId) setScopedActiveSurface(mainConversationId, next);
  }, [mainConversationId]);

  useEffect(() => {
    if (!navigationReady) return undefined;
    let current=true,dispose=()=>{};
    const onOpen=createDiagnosticPublishedWindowOpener({
      open:openWindow,conversationId:mainConversationId,parentKey:MAIN_CHAT_WINDOW_ID,
      isReady:()=>navigationReady && !!getActiveUIBridgeTransportContext(),
      activate:()=>{
        backendSelection.select('agently');
        setWorkspacePresentationMode('full');
        setActiveSurface('workspace');
      },
    });
    void registerReadyDiagnosticPublishedWindowOpener({
      waitReady:()=>waitForUIBridgeReady(0),getTransport:getActiveUIBridgeTransportContext,
      isCurrent:()=>current,onOpen,
    }).then(stop=>{if(current)dispose=stop;else stop();});
    return ()=>{current=false;dispose();};
  }, [navigationReady,backendSelection.select,mainConversationId,setWorkspacePresentationMode,setActiveSurface]);

  const openWorkspaceSurface = React.useCallback(() => {
    if (!activeWorkspaceWindow?.windowId) return;
    selectedWindowId.value = activeWorkspaceWindow.windowId;
    selectedTabId.value = activeWorkspaceWindow.windowId;
    if (!sectionNavigation) setWorkspacePresentationMode('full');
    setActiveSurface('workspace');
  }, [activeWorkspaceWindow?.windowId, setActiveSurface, setWorkspacePresentationMode, sectionNavigation]);

  const activateWorkspaceAttachment = React.useCallback((requested) => {
    const targetId = requested?.windowId || activeWorkspaceWindow?.windowId;
    if (!targetId) return;
    if (requested?.workspaceObject && !getWorkspaceHistory(mainConversationId).some((entry) => entry.windowId === targetId)) {
      setScopedWorkspaceState(mainConversationId, [...resolveWorkspaceWindowsForConversation(mainConversationId), requested]);
    }
    const restored = reopenWorkspaceObject(mainConversationId, targetId);
    if (!restored) return;
    selectedWindowId.value = restored.windowId;
    selectedTabId.value = restored.windowId;
    setWorkspacePresentationMode(sectionNavigation ? 'split' : 'full');
    setActiveSurface('workspace');
  }, [activeWorkspaceWindow?.windowId, mainConversationId, setActiveSurface, setWorkspacePresentationMode, sectionNavigation]);

  const returnToConversationSurface = React.useCallback(() => {
    const chatWindowId = String(effectiveMainChatWindow?.windowId || MAIN_CHAT_WINDOW_ID).trim() || MAIN_CHAT_WINDOW_ID;
    selectedWindowId.value = chatWindowId;
    selectedTabId.value = chatWindowId;
    setActiveSurface('conversation');
  }, [effectiveMainChatWindow?.windowId, setActiveSurface]);

  const navigateWorkspaceBreadcrumb = React.useCallback((targetIndex) => {
    const restored = restoreWorkspaceNavigationTrailEntry(mainConversationId, activeWorkspaceWindow, targetIndex);
    if (!restored) return;
    setWorkspacePresentationMode('full');
    setActiveSurface('workspace');
  }, [activeWorkspaceWindow, mainConversationId, setActiveSurface, setWorkspacePresentationMode]);

  useWorkspaceAdapters({mainConversationId, workspaceWindows, projectedRows: projectedConversationRows, documentPresentation: sectionNavigation, active: !showAppSection, setActiveSurface, setWorkspacePresentationMode});

  const setActiveWorkspaceCollapsed = (collapsed) => {
    const targetWindowId = String(activeWorkspaceWindow?.windowId || '').trim();
    if (!targetWindowId) return;
    const nextCollapsed = collapsed === true;
    activeWindows.value = (Array.isArray(activeWindows.value) ? activeWindows.value : []).map((entry) => (
      String(entry?.windowId || '').trim() === targetWindowId
        ? { ...entry, workspaceCollapsed: nextCollapsed }
        : entry
    ));
  };

  const focusWorkspaceWindow = (windowId = '') => {
    const targetId = String(windowId || '').trim();
    if (!targetId) return;
    const target = workspaceWindows.find((entry) => String(entry?.windowId || '').trim() === targetId);
    if (!target) return;
    selectedWindowId.value = target.windowId;
    selectedTabId.value = target.windowId;
    if (activeSurface !== 'workspace' && !sectionNavigation) setWorkspacePresentationMode('full');
    setActiveSurface('workspace');
    if (mainConversationId) {
      setScopedWorkspaceSelection(mainConversationId, target.windowId);
      setScopedWorkspaceState(mainConversationId, workspaceWindows);
    }
  };

  const closeActiveWorkspaceWindow = (targetWindowId, {returnToChat = false} = {}) => {
    const restoreConversationId = resolveMainWindowCloseConversationId(
      getScopedConversationSelection(MAIN_CHAT_WINDOW_ID)
    );
    const activeWindowId = String(typeof targetWindowId === 'string' ? targetWindowId : activeWorkspaceWindow?.windowId || '').trim();
    if (!activeWindowId) {
      openConversationInMainWindow(restoreConversationId);
      return;
    }
    if (workspaceWindows.find((entry) => entry.windowId === activeWindowId)?.workspaceObject?.capabilities?.close === false) return;
    if (!confirmClosePublishedManagementWindow(activeWindowId)) return;
    const currentIndex = workspaceWindows.findIndex((entry) => String(entry?.windowId || '').trim() === activeWindowId);
    const remaining = workspaceWindows.filter((entry) => String(entry?.windowId || '').trim() !== activeWindowId);
    setWorkspacePresentationModeState('split');
    setScopedWorkspacePresentationMode(restoreConversationId, 'split');

    dismissWorkspaceWindowForConversation(restoreConversationId, activeWindowId);
    removeWindow(activeWindowId);
    clearPublishedManagementWindowDirty(activeWindowId);
    if (remaining.length > 0) {
      const nextIndex = currentIndex <= 0 ? 0 : Math.min(currentIndex - 1, remaining.length - 1);
      const nextWindow = remaining[nextIndex] || remaining[0];
      setScopedWorkspaceSelection(restoreConversationId, nextWindow.windowId);
      setScopedWorkspaceState(restoreConversationId, remaining);
      if (returnToChat) {
        returnToConversationSurface();
      } else {
        selectedWindowId.value = nextWindow.windowId;
        selectedTabId.value = nextWindow.windowId;
      }
      return;
    }
    setScopedWorkspaceSelection(restoreConversationId, '');
    setScopedWorkspaceState(restoreConversationId, null);
    if (returnToChat) {
      returnToConversationSurface();
    } else {
      setActiveSurface('conversation');
      openConversationInMainWindow(restoreConversationId);
    }
  };

  const setMode = (mode) => {
    const next = mode === 'left' || mode === 'window' ? mode : 'right';
    setDetailMode(next);
    if (typeof window !== 'undefined') {
      try { window.localStorage?.setItem('agently.detailMode', next); } catch (_) {}
    }
  };

  const value = useMemo(() => ({
    showDetail: (toolCall) => {
      setSelectedTool(toolCall || null);
      setIsPanelOpen(true);
    },
    closeDetail: () => {
      setIsPanelOpen(false);
      setSelectedTool(null);
    },
    undockDetail: () => setMode('window'),
    dockDetail: () => setMode('right'),
    setDetailMode: setMode,
    detailMode
  }), [detailMode]);

  useEffect(() => {
    console.info('[agently-ui-build]', AGENTLY_UI_BUILD);
  }, []);

  useEffect(() => {
    if (authState !== 'ready') return () => {};
    let active = true;
    const ownership = trackConversationRestoration();
    (async () => {
      let restoredConversationId = '';
      const restoreConversation = (pending) => {
        if (!active || !ownership.isCurrent() || !pending?.conversationId) return;
        restoredConversationId = pending.conversationId;
        setMCPResumePending(pending);
        openConversationInMainWindow(pending.conversationId);
      };
      const pending = await resumePendingMCPAuth({ onConnected: restoreConversation });
      if (!active) return;
      if (pending?.conversationId && pending.conversationId !== restoredConversationId) {
        restoreConversation(pending);
      }
    })().catch(() => {});
    return () => { active = false; ownership.dispose(); };
  }, [authState]);

  useEffect(() => {
    if (!mcpResumePending) return () => {};
    const timer = window.setTimeout(() => setMCPResumePending(null), 15000);
    return () => window.clearTimeout(timer);
  }, [mcpResumePending]);

  useEffect(() => {
    let mounted = true;
    Promise.allSettled([getAuthProvidersSilently(), getAuthMeSilently()])
      .then(async (results) => {
        if (!mounted) return;
        const providers = results[0]?.status === 'fulfilled' ? results[0].value : [];
        const authProbeSucceeded = results[1]?.status === 'fulfilled';
        const me = authProbeSucceeded ? results[1].value : null;
        setOAuthProviderLabel(resolveOAuthProviderLabel(providers));
        // Only an explicit unauthenticated auth/me response should replace the
        // shell. Transient failures stay optimistic until a protected request
        // emits agently:unauthorized.
        const state = resolveInitialAuthState(providers, me, authProbeSucceeded ? null : (results[1]?.reason || {}));
        setAuthState(state);
        setNavigationReady(state === 'ready');
      })
      .catch((err) => {
        if (!mounted) return;
        const status = Number(err?.status || 0);
        if (status === 401 || status === 403) {
          setNavigationReady(false);
          setAuthState('required');
          return;
        }
        setAuthState('ready');
        setNavigationReady(true);
      });
    const onUnauthorized = () => {
      setNavigationReady(false);
      setAuthState('required');
    };
    const onAuthorized = () => {
      setNavigationReady(true);
      setAuthState('ready');
    };
    window.addEventListener('agently:unauthorized', onUnauthorized);
    window.addEventListener('agently:authorized', onAuthorized);
    return () => {
      mounted = false;
      window.removeEventListener('agently:unauthorized', onUnauthorized);
      window.removeEventListener('agently:authorized', onAuthorized);
    };
  }, []);

  useEffect(() => onGoalDraftOpen((detail) => {
    const conversationId = String(
      detail?.conversationId
      || getScopedConversationSelection(MAIN_CHAT_WINDOW_ID)
      || ''
    ).trim();
    const initialDraft = String(detail?.initialDraft || '').trim();
    setGoalDraftState({ isOpen: true, conversationId, initialDraft });
  }), []);

  useEffect(() => {
    if (typeof window === 'undefined' || !sidebarPreferencesReady) return;
    try {
      if (sidebarPreferenceKey && sidebarPreferenceFormat === 'number') {
        window.localStorage?.setItem(sidebarPreferenceKey, String(clampSidebarWidth(sidebarWidth, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max)));
      } else if (sidebarPreferenceKey) {
        const current = JSON.parse(window.localStorage?.getItem(sidebarPreferenceKey) || '{}');
        window.localStorage?.setItem(sidebarPreferenceKey, JSON.stringify({ ...current, width: clampSidebarWidth(sidebarWidth, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max) }));
      }
    } catch (_) {}
  }, [sidebarWidth, sidebarPreferenceKey, sidebarPreferenceFormat, sidebarPreferencesReady]);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};
    const applyLayoutWidth = (event) => {
      const width = Number(event?.detail?.width);
      const min = Number(event?.detail?.min);
      const max = Number(event?.detail?.max);
      sidebarBoundsRef.current = Number.isFinite(min) && Number.isFinite(max) && max >= min ? { min, max } : { min: SIDEBAR_MIN_WIDTH, max: SIDEBAR_MAX_WIDTH };
      if (Number.isFinite(width) && width > 0) setSidebarWidth(clampSidebarWidth(width, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max));
      setSidebarPreferenceKey(String(event?.detail?.preferenceKey || ''));
      setSidebarPreferenceFormat(event?.detail?.preferenceFormat === 'number' ? 'number' : 'object');
      setSidebarPreferencesReady(true);
    };
    window.addEventListener('agently:layout-width', applyLayoutWidth);
    return () => window.removeEventListener('agently:layout-width', applyLayoutWidth);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};
    const syncViewport = () => {
      setIsCompactShell(isCompactShellViewport(window.innerWidth, sectionNavigation));
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, [sectionNavigation]);

  useEffect(() => {
    if (isCompactShell) {
      if (shouldCaptureDesktopSidebarPreference({
        wasCompactShell: previousCompactShellRef.current,
        isCompactShell,
      })) {
        desktopSidebarOpenRef.current = sidebarOpenRef.current;
      }
      setIsSidebarOpen(false);
    } else {
      if (shouldRestoreDesktopSidebarPreference({
        wasCompactShell: previousCompactShellRef.current,
        isCompactShell,
      })) {
        setIsSidebarOpen(desktopSidebarOpenRef.current);
      }
    }
    previousCompactShellRef.current = isCompactShell;
  }, [isCompactShell]);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};

    const handlePointerMove = (event) => {
      const sidebarState = resizeStateRef.current;
      if (sidebarState) {
        const delta = Number(event.clientX || 0) - sidebarState.startX;
        setSidebarWidth(clampSidebarWidth(sidebarState.startWidth + delta, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max));
        return;
      }
      const workspaceState = workspaceResizeStateRef.current;
      if (!workspaceState) return;
      const delta = Number(event.clientY || 0) - workspaceState.startY;
      setWorkspaceHeight(clampWorkspaceHeight(workspaceState.startHeight + delta));
    };

    const stopResize = () => {
      const wasResizing = !!resizeStateRef.current || !!workspaceResizeStateRef.current;
      if (!wasResizing) return;
      resizeStateRef.current = null;
      workspaceResizeStateRef.current = null;
      try { document.body.style.cursor = ''; } catch (_) {}
      try { document.body.style.userSelect = ''; } catch (_) {}
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('pointercancel', stopResize);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
      window.removeEventListener('pointercancel', stopResize);
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const conversationId = String(mainConversationId || '').trim();
    try {
      const raw = window.sessionStorage?.getItem(workspaceHeightStorageKey(conversationId));
      setWorkspaceHeight(clampWorkspaceHeight(raw));
    } catch (_) {
      setWorkspaceHeight(WORKSPACE_DEFAULT_HEIGHT);
    }
  }, [mainConversationId]);

  useEffect(() => {
    const requiredMinHeight = Number(activeWorkspaceWindow?.workspaceMinHeight || 0);
    if (!(requiredMinHeight > 0)) return;
    setWorkspaceHeight((current) => {
      const normalizedCurrent = clampWorkspaceHeight(current);
      const normalizedRequired = clampWorkspaceHeight(requiredMinHeight);
      return normalizedCurrent >= normalizedRequired ? normalizedCurrent : normalizedRequired;
    });
  }, [activeWorkspaceWindow?.windowId, activeWorkspaceWindow?.workspaceMinHeight]);

  useEffect(() => {
    const windowId = String(activeWorkspaceWindow?.windowId || '').trim();
    if (!windowId) return;
    if (effectiveWorkspaceFull || effectiveWorkspaceCollapsed) return;
    if (hasStoredWorkspaceHeight(mainConversationId)) return;
    const activatedHeight = resolveActivatedWorkspaceHeight();
    const requiredMinHeight = Number(activeWorkspaceWindow?.workspaceMinHeight || 0);
    const desired = Math.max(
      clampWorkspaceHeight(activatedHeight),
      requiredMinHeight > 0 ? clampWorkspaceHeight(requiredMinHeight) : WORKSPACE_MIN_HEIGHT,
    );
    setWorkspaceHeight(desired);
  }, [activeWorkspaceWindow?.windowId, activeWorkspaceWindow?.workspaceMinHeight, effectiveWorkspaceCollapsed, effectiveWorkspaceFull, mainConversationId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const conversationId = String(mainConversationId || '').trim();
    const hasStoredHeight = hasStoredWorkspaceHeight(conversationId);
    if (!shouldPersistWorkspaceHeight({
      activeWorkspaceWindowId: activeWorkspaceWindow?.windowId,
      hasStoredHeight,
    })) {
      return;
    }
    try {
      window.sessionStorage?.setItem(
        workspaceHeightStorageKey(conversationId),
        String(clampWorkspaceHeight(workspaceHeight))
      );
    } catch (_) {}
  }, [activeWorkspaceWindow?.windowId, mainConversationId, workspaceHeight]);

  useEffect(() => {
    const windows = Array.isArray(activeWindows.value) ? activeWindows.value : [];
    const chatWindows = windows.filter((entry) => String(entry?.windowId || '').trim() === MAIN_CHAT_WINDOW_ID);
    if (chatWindows.length === 0 && windows.length === 0) {
      addWindow('Chat', null, CHAT_WINDOW_KEY, null, true, {}, { autoIndexTitle: true });
      return;
    }
    if (chatWindows.length > 1) {
      const keep = chatWindows[0];
      for (let index = 1; index < chatWindows.length; index++) {
        const extra = chatWindows[index];
        if (extra?.windowId) {
          removeWindow(extra.windowId);
        }
      }
      if (keep?.windowId) {
        selectedTabId.value = keep.windowId;
        selectedWindowId.value = keep.windowId;
      }
    }
  }, []);

  useEffect(() => {
    const windowId = String(selectedWindow?.windowId || '').trim();
    if (!windowId) return;
    const refreshRefs = resolveWindowRefreshDataSources(selectedWindow?.windowKey);
    if (refreshRefs.length === 0) return;
    const timer = window.setTimeout(() => {
      refreshWindowDataSources(windowId, refreshRefs);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [selectedWindow?.windowId, selectedWindow?.windowKey]);

  useEffect(() => {
    const windowId = String(activeWorkspaceWindow?.windowId || '').trim();
    if (!windowId || windowId === String(selectedWindow?.windowId || '').trim()) return;
    const refreshRefs = resolveWindowRefreshDataSources(activeWorkspaceWindow?.windowKey);
    if (refreshRefs.length === 0) return;
    const timer = window.setTimeout(() => {
      refreshWindowDataSources(windowId, refreshRefs);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [activeWorkspaceWindow?.windowId, activeWorkspaceWindow?.windowKey, selectedWindow?.windowId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const action = resolveRouteBootstrapAction(window.location.pathname, authState);
    if (action.type === 'conversation') {
      openConversationInMainWindow(action.conversationId);
      return;
    }
    if (action.type === 'new') {
      requestNewConversationInMainWindow();
    }
  }, [authState]);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};
    if (!shouldReplayRouteConversationBootstrap({
      pathname: window.location.pathname,
      authState,
      mainConversationId,
      hasChatFeed: hasRenderedChatContent(document),
      hasWorkspace: !!document.querySelector('[data-workspace-window-id]'),
    })) {
      return () => {};
    }
    const routeConversationId = conversationIDFromPath(window.location.pathname);
    if (!routeConversationId) return () => {};
    const replay = () => {
      if (!shouldReplayRouteConversationBootstrap({
        pathname: window.location.pathname,
        expectedConversationId: routeConversationId,
        authState,
        mainConversationId,
        hasChatFeed: hasRenderedChatContent(document),
        hasWorkspace: !!document.querySelector('[data-workspace-window-id]'),
      })) {
        return;
      }
      openConversationInMainWindow(routeConversationId);
    };
    const timer = window.setTimeout(replay, 250);
    const timer2 = window.setTimeout(replay, 1200);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(timer2);
    };
  }, [authState, mainConversationId]);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};
    let active = true;
    const bump = (event) => {
      queueMicrotask(() => {
        if (!active) return;
        if (event?.type === 'agently:workspace-state') {
          const routeID = conversationIDFromPath(window.location.pathname);
          if (routeID && routeID === String(event?.detail?.conversationId || '').trim()) {
            setActiveSurfaceState(getScopedActiveSurface(routeID));
            setWorkspacePresentationModeState(getScopedWorkspacePresentationMode(routeID));
          }
        }
        setConversationSelectionEpoch((value) => value + 1);
      });
    };
    window.addEventListener('agently:conversation-select', bump);
    window.addEventListener('agently:conversation-new', bump);
    window.addEventListener('agently:workspace-state', bump);
    return () => {
      active = false;
      window.removeEventListener('agently:conversation-select', bump);
      window.removeEventListener('agently:conversation-new', bump);
      window.removeEventListener('agently:workspace-state', bump);
    };
  }, []);

  useEffect(() => {
    const conversationId = String(mainConversationId || '').trim();
    if (!conversationId) return;
    if (linkedChildWindow?.windowId) return;
    if (!useConversationWorkspaceFallback) return;
    if (getScopedActiveSurface(conversationId) !== 'workspace') return;
    ensureWorkspaceWindowForConversation(conversationId);
  }, [linkedChildWindow?.windowId, mainConversationId, conversationSelectionEpoch, useConversationWorkspaceFallback]);

  useEffect(() => {
    const conversationId = String(mainConversationId || '').trim();
    if (!conversationId) return () => {};
    if (linkedChildWindow?.windowId) return () => {};
    if (!useConversationWorkspaceFallback) return () => {};
    if (getScopedActiveSurface(conversationId) !== 'workspace') return () => {};
    if (activeWorkspaceWindow?.windowId) return () => {};
    return scheduleMissingWorkspaceRestore(conversationId);
  }, [activeSurface, activeWorkspaceWindow?.windowId, linkedChildWindow?.windowId, mainConversationId, useConversationWorkspaceFallback]);

  useEffect(() => {
    const conversationId = mainConversationId;
    if (!conversationId) return;
    const ownedActiveWorkspaceWindow = isConversationOwnedWorkspaceWindow(activeWorkspaceWindow, conversationId)
      ? activeWorkspaceWindow
      : null;
    if (workspaceWindows.length > 0) {
      const scopedWindowId = ownedActiveWorkspaceWindow?.windowId || workspaceWindows[workspaceWindows.length - 1]?.windowId || '';
      if (scopedWindowId) {
        setScopedWorkspaceSelection(conversationId, scopedWindowId);
      }
      setScopedWorkspaceState(conversationId, workspaceWindows);
      return;
    }
    if (ownedActiveWorkspaceWindow?.windowId) {
      setScopedWorkspaceSelection(conversationId, ownedActiveWorkspaceWindow.windowId);
      setScopedWorkspaceState(conversationId, [ownedActiveWorkspaceWindow]);
      return;
    }
    const selectedWindowIdValue = String(selectedWindow?.windowId || '').trim();
    if (selectedWindowIdValue === MAIN_CHAT_WINDOW_ID) {
      return;
    }
  }, [activeWorkspaceWindow?.windowId, workspaceWindows, selectedWindow?.windowId, mainConversationId, workspaceStatePersistenceSignature]);

  useEffect(() => {
    if (!shouldReturnCollapsedWorkspaceSelectionToMainChat({
      effectiveWorkspaceCollapsed,
      activeWorkspaceWindowId: activeWorkspaceWindow?.windowId,
      selectedWindowId: selectedWindow?.windowId,
    })) {
      return;
    }
    const fallbackWindowId = String(effectiveMainChatWindow?.windowId || MAIN_CHAT_WINDOW_ID).trim() || MAIN_CHAT_WINDOW_ID;
    selectedWindowId.value = fallbackWindowId;
    selectedTabId.value = fallbackWindowId;
  }, [activeWorkspaceWindow?.windowId, effectiveMainChatWindow?.windowId, effectiveWorkspaceCollapsed, selectedWindow?.windowId]);

  useEffect(() => {
    const conversationId = String(mainConversationId || '').trim();
    if (!conversationId) {
      setWorkspacePresentationModeState('full');
      return;
    }
    setWorkspacePresentationModeState(getScopedWorkspacePresentationMode(conversationId));
  }, [mainConversationId]);

  useEffect(() => {
    const conversationId = String(mainConversationId || '').trim();
    setActiveSurfaceState(conversationId ? getScopedActiveSurface(conversationId) : 'conversation');
  }, [mainConversationId]);

  useEffect(() => {
    if (!shouldPromoteFreshWorkspaceSurface({
      activeSurface: 'conversation',
      developerMode,
      mainConversationId,
      activeWorkspaceWindow,
      selectedWindowId: selectedWindow?.windowId,
      conversationRows: projectedConversationRows,
      turnRunning: chatRunning,
    })) return;
    const descriptor = activeWorkspaceWindow.workspaceObject;
    const key = JSON.stringify([mainConversationId, activeWorkspaceWindow.windowId, descriptor.lastActivatedBy?.turnId || descriptor.origin?.turnId]);
    if (activatedWorkspaceIntents.current.has(key)) return;
    if (!isExplicitWorkspaceNavigation(activeWorkspaceWindow) && sectionNavigation && (window.innerWidth < 1180 || document.activeElement?.matches('textarea, [contenteditable="true"]') || (hasScopedActiveSurfaceSelection(mainConversationId) && getScopedActiveSurface(mainConversationId) === 'conversation'))) return;
    activatedWorkspaceIntents.current.add(key);
    setWorkspacePresentationMode(sectionNavigation ? 'split' : 'full');
    setActiveSurface('workspace');
  }, [sectionNavigation, activeSurface, activeWorkspaceWindow, developerMode, mainConversationId, selectedWindow?.windowId, setActiveSurface, projectedConversationRows, chatRunning]);

  useEffect(() => {
    if (typeof window === 'undefined') return () => {};
    let cancelled = false;
    const scheduleFrame = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame.bind(window)
      : (callback) => window.setTimeout(callback, 0);
    const onConversationActivity = (event) => {
      if (shouldRestoreConversationForActivity({
        eventConversationId: event?.detail?.id,
        activeConversationId: mainConversationId,
        activeSurface,
        workspaceFull: effectiveWorkspaceFull,
        eventType: event?.detail?.type,
      })) {
        setWorkspacePresentationMode('split');
        setWorkspaceComposerExpanded(false);
        returnToConversationSurface();
        return;
      }
      if (!shouldScrollConversationAfterTurn({
        eventConversationId: event?.detail?.id,
        activeConversationId: mainConversationId,
        activeSurface,
        eventType: event?.detail?.type,
      })) return;
      // Let the terminal projection render and the processing banner collapse
      // before measuring the final feed height.
      window.setTimeout(() => scheduleFrame(() => scheduleFrame(() => {
        if (cancelled || activeSurface !== 'conversation') return;
        scrollConversationFeedToEnd(document);
      })), 0);
    };
    window.addEventListener('agently:conversation-activity', onConversationActivity);
    return () => {
      cancelled = true;
      window.removeEventListener('agently:conversation-activity', onConversationActivity);
    };
  }, [activeSurface, effectiveWorkspaceFull, mainConversationId, returnToConversationSurface]);

  // A workspace may be absent while its transcript is still hydrating. The
  // surface renders chat as a fallback without overwriting the saved selection.

  useEffect(() => {
    const conversationId = String(mainConversationId || '').trim();
    if (!conversationId) return;
    if (authState !== 'ready') return;
    const timer = window.setTimeout(() => {
      try {
        publishActiveConversation(conversationId);
      } catch (_) {}
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authState, mainConversationId]);

  if (authState === 'checking') {
    return (
      <div className="app-shell" style={{ display: 'flex', minHeight: '100vh', alignItems: 'center', justifyContent: 'center', background: "var(--app-surface, #f8fafc)", color: "var(--app-text-secondary, #64748b)", fontSize: 15 }}>
        Checking authentication…
      </div>
    );
  }

  if (authState === 'required') {
    return <WorkspaceAccessPage
      title="Sign in to your workspace"
      description={oauthProviderLabel ? `Use your ${oauthProviderLabel} account to continue to your conversations and workspace.` : "Sign in to continue to your conversations and workspace."}
      note="You’ll return to your workspace after signing in."
      actionLabel="Sign in"
      onAction={beginLogin}
    />;
  }

  return (
    <DetailContext.Provider value={value}>
      <WorkflowPresentationContext.Provider value={workflowUI}>
      <ConversationViewContext.Provider value={{
        developerMode,
        presentation: sectionNavigation ? 'document' : undefined,
        reportsInWorkspace: sectionNavigation,
        inlineQuestionConversationId: sectionNavigation && !showAppSection && !backendSelection.isRemote ? mainConversationId : '',
        showIntakeDetails: false,
        toolFeedDock: showChatChrome ? 'right' : 'inline',
        workspaceWindow: showWorkspacePane ? activeWorkspaceWindow : null,
        workspaceWindows: resolveConversationWorkspaceAttachmentWindows(
          getWorkspaceHistory(mainConversationId),
          getScopedWorkspaceWindowsState(mainConversationId),
          workspaceWindows,
        ),
        workspaceVisible: developerMode
          ? (showWorkspacePane && !effectiveWorkspaceCollapsed)
          : (showWorkspacePane && activeSurface === 'workspace'),
        onOpenWorkspace: activateWorkspaceAttachment,
      }}>
        <div
          data-presentation-pending={sectionNavigation === null || undefined}
          data-agently-presentation={sectionNavigation ? 'document' : undefined}
          className={`app-shell${isCompactShell ? ' is-compact-shell' : ''}${sectionNavigation ? ' has-section-navigation' : ''}${primaryRailOnly ? ' has-primary-only-navigation' : ''}`}
          style={{
            '--app-sidebar-width': `${isCompactShell ? 0 : (desktopSidebarExpanded ? clampSidebarWidth(sidebarWidth, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max) : sectionNavigation ? 48 : 64)}px`
          }}
        >
          <MenuBar
            approvals={approvals}
            backendConnections={backendSelection.connections}
            activeBackendId={backendSelection.selectedId}
            onBackendChange={backendSelection.select}
            onNativeAction={() => backendSelection.select('agently')}
            topbarActions={sectionNavigation ? [] : layoutTopbarActions}
            brandMount={sectionNavigation ? brandMount : null}
            profileMount={sectionNavigation ? profileMount : null}
            sidebarToggleRef={navigationTriggerRef}
            sectionNavigation={sectionNavigation ?? usesSharedDesignSystem(workspaceTheme)}
            heading={showAppSection ? (sectionWindow ? resolveMainWindowHeaderTitle(sectionWindow) : appSectionTitle) : linkedChildWindow ? activeWindowTitle : conversationHeading}
            history={shellNavigation}
            viewerHeaderRef={setViewerHeaderMount}
            workspaceSearchHeader={workspaceSearchHeader}
            chatHeaderRef={setChatHeaderMount}
            viewerVisible={!showAppSection && !backendSelection.isRemote && activeSurface === 'workspace' && showWorkspacePane}
            sidebarCollapsed={!isSidebarOpen}
            compactNavigation={isCompactShell && !fixedNavigation}
            inert={!fixedNavigation && sectionNavigation && isCompactShell && isSidebarOpen}
            onToggleSidebar={fixedNavigation || (primaryRailOnly && !isCompactShell) ? undefined : () => setIsSidebarOpen((open) => !open)}
            conversationId={backendSelection.isRemote ? '' : conversationIDFromPath(typeof window !== 'undefined' ? window.location.pathname : '')}
          />

        <div className={`app-main${isCompactShell ? ' is-compact-shell' : ''}`}>
          {!fixedNavigation && isCompactShell && isSidebarOpen ? (
            <button
              type="button"
              className="app-sidebar-scrim"
              aria-label="Close conversation sidebar"
              onClick={() => setIsSidebarOpen(false)}
            />
          ) : null}
            <WorkspaceSidebar
              discoveryReady={navigationReady}
              drawerHidden={!fixedNavigation && isCompactShell && !isSidebarOpen}
              drawerMode={!fixedNavigation && isCompactShell}
              onDismiss={() => setIsSidebarOpen(false)}
              returnFocusRef={navigationTriggerRef}
              section={appSection}
              destination={sectionDestination}
              onSectionChange={(...args) => {setSearchResultWindowId(null);shellNavigation.selectSection(...args);}}
              headerActionId={searchAction?.id}
              renderHeaderSearch={workspaceSearchHeader ? onRecord =>
                <WorkspaceGlobalSearch entry={searchAction} mount={viewerHeaderMount} onNavigate={setSearchResultWindowId} onRecord={onRecord}/> : null}
              headerUtilityActionId={hostConfig?.workspace?.headerUtilityActionId}
              headerUtilityMount={workspaceSearchHeader ? viewerHeaderMount : null}
              onManageWorkspace={() => {
                if (usesSharedDesignSystem(workspaceTheme)) { window.location.href = workspaceSettingsHref(); return; }
                backendSelection.select('agently');shellNavigation.selectSection('chat');
                openWorkspaceSettingsWindow(mainConversationId);setWorkspacePresentationMode('split');setActiveSurface('workspace');
              }}
              onSectionPresentationChange={setSectionNavigation}
              closedSectionWindowRef={closedSectionWindowRef}
              onSectionWindow={(entry, title, section, destination, error, overview) => {
                if (entry) closedSectionWindowRef.current = null;
                setSectionView({windowId: entry?.windowId, title, section, destination, error, overview});
              }}
              brandRef={setBrandMount}
              profileRef={setProfileMount}
              conversationId={mainConversationId}
              onOpenWorkspace={() => {
                backendSelection.select('agently');
                setWorkspacePresentationMode('full');
                setActiveSurface('workspace');
              }}
              collapsed={primaryRailOnly || (!fixedNavigation && !isCompactShell && !isSidebarOpen)}
              onExpand={primaryRailOnly ? undefined : () => setIsSidebarOpen(true)}
              onTopbarActionsChange={setLayoutTopbarActions}
              onWorkflowApplicationsChange={setWorkflowApplications}
              onNavigate={() => {
                backendSelection.select('agently');
                if (isCompactShell) setIsSidebarOpen(false);
              }}
            />
          {!fixedNavigation && !isCompactShell && desktopSidebarExpanded ? (
            <div
              className="app-sidebar-resizer"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              onPointerDown={(event) => {
                resizeStateRef.current = {
                  startX: Number(event.clientX || 0),
                  startWidth: clampSidebarWidth(sidebarWidth, sidebarBoundsRef.current.min, sidebarBoundsRef.current.max)
                };
                try { document.body.style.cursor = 'col-resize'; } catch (_) {}
                try { document.body.style.userSelect = 'none'; } catch (_) {}
              }}
            />
          ) : null}
          <main className={`app-chat-pane${showChatChrome ? ' is-chat-main-window' : ''}`} inert={!fixedNavigation && sectionNavigation && isCompactShell && isSidebarOpen ? '' : undefined}>
            {workspaceSearchHeader && isCompactShell && <ShellIconButton ref={navigationTriggerRef} icon="lucide:menu" label="Open navigation"
              className="app-workspace-navigation-trigger" data-testid="sidebar-toggle" aria-expanded={isSidebarOpen} onClick={() => setIsSidebarOpen(true)}/>}
            {showAppSection ? <AppSectionContent noHeaderTabs={workspaceSearchHeader} headerMount={viewerHeaderMount} window={sectionWindow}
              onCloseWindow={windowId => {
                if (windowId === currentSectionView?.windowId) closedSectionWindowRef.current = windowId;
                return removeWindow(windowId);
              }}
              navigation={sectionWindow?.windowId === currentSectionView?.windowId ? shellNavigation : null}
              title={workspaceOverview ? 'Overview' : currentSectionView?.overview ? currentSectionView.overview.title || 'My workspace' : appSectionTitle} error={currentSectionView?.error} overview={currentSectionView?.overview}
              content={workspaceOverview ? <ForgeThemeBoundary presentation="document" windowKey="workspace-overview"><SampleDashboard/></ForgeThemeBoundary> : undefined}/> : null}
            {backendSelection.visited.map(connection => (
              <div key={connection.id} style={{ display: !showAppSection && backendSelection.selectedId === connection.id ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column' }}>
                <AgUiRemoteConversation connection={connection} active={backendSelection.selectedId === connection.id} />
              </div>
            ))}
            <WorkspaceChatDock active={showAppSection && !backendSelection.isRemote} onOpen={() => ensureMainChatWindow({focus:false})}>
            <div className={`app-chat-layout${showChatChrome ? ' has-tool-workspace' : ''}`} style={backendSelection.isRemote ? { display: 'none' } : undefined}>
            <div className="app-chat-content-column" style={{ flex: 1, minHeight: 0, overflow: 'visible', display: 'flex', flexDirection: 'column' }}>
              {!showAppSection && shouldShowMainWindowHeader(selectedWindow) && !activeWorkspaceWindow ? (
                <div className="app-main-window-header">
                  <button
                    type="button"
                    className="app-main-window-header-close"
                    aria-label={linkedChildWindow ? 'Close linked conversation' : `Close ${activeWindowTitle}`}
                    title={linkedChildWindow ? 'Close linked conversation' : `Close ${activeWindowTitle}`}
                    onClick={() => {
                      if (linkedChildWindow?.windowId) {
                        returnToParentConversation(linkedChildWindow, { closeCurrent: true });
                        return;
                      }
                      const restoreConversationId = resolveMainWindowCloseConversationId(
                        getScopedConversationSelection(MAIN_CHAT_WINDOW_ID)
                      );
                      if (selectedWindow?.windowId) {
                        if (!confirmClosePublishedManagementWindow(selectedWindow.windowId)) return;
                        removeWindow(selectedWindow.windowId);
                        clearPublishedManagementWindowDirty(selectedWindow.windowId);
                      }
                      openConversationInMainWindow(restoreConversationId);
                    }}
                  >
                    <span aria-hidden="true" className="app-main-window-header-close-dot" />
                  </button>
                  <div className="app-main-window-header-title">{linkedChildWindow ? 'Linked conversation' : activeWindowTitle}</div>
                </div>
              ) : null}
              {mainConversationId && (!sectionNavigation || (mcpResumePending && !projectedConversationRows.some(row=>row.kind==='iteration' && ['pending','running'].includes(row.lifecycle)))) ? <TurnProgressStatus appearance={sectionNavigation ? 'document' : undefined} conversationId={mainConversationId} developerMode={developerMode} connectionResumePending={mcpResumePending} /> : null}
              {shouldRenderSplitShell ? (
                <>
                <ConversationWorkspaceSurface
                  presentation={sectionNavigation ? 'document' : undefined}
                  headerMount={viewerHeaderMount}
                  chatHeaderMount={chatHeaderMount}
                  headerActive={!showAppSection && !backendSelection.isRemote}
                  activeSurface={showAppSection ? 'conversation' : activeSurface}
                  unreadCount={unreadChatCount}
                  chatRunning={chatRunning}
                  workspaceMode={workspacePresentationMode === 'full' ? 'focus' : 'split'}
                  onChangeWorkspaceMode={(mode) => setWorkspacePresentationMode(mode === 'focus' ? 'full' : 'split')}
                  chatWindow={hostedBottomWindow}
                  workspaceWindow={!showAppSection && showWorkspacePane ? activeWorkspaceWindow : null}
                  savedOutputs={resolveConversationWorkspaceAttachmentWindows(getWorkspaceHistory(mainConversationId), projectedWorkspaceEntries(projectedConversationRows, mainConversationId, {includeInlineReports: sectionNavigation}), workspaceWindows)}
                  conversationId={mainConversationId}
                  onOpenSavedOutput={activateWorkspaceAttachment}
                  workspaceTabs={workspaceTabs}
                  workspaceTabsVisibility={hostConfig?.workspace?.tabs || 'auto'}
                  workspaceWindows={workspaceWindows}
                  onCloseWorkspaceTab={closeActiveWorkspaceWindow}
                  onWorkspaceLifecycle={setWorkspaceLifecycle}
                  suppressConversationWorkspaceLink={hasAssistantWorkspaceLink}
                  onOpenWorkspace={openWorkspaceSurface}
                  onBackToConversation={returnToConversationSurface}
                  onNavigateWorkspaceBreadcrumb={navigateWorkspaceBreadcrumb}
                  onCloseWorkspace={closeActiveWorkspaceWindow}
                  onSelectWorkspaceTab={focusWorkspaceWindow}
                />
                <SplitShellFloatingWindows />
                </>
              ) : (
                <WindowManager
                  windowFilter={entry => !entry.windowScopeId && !belongsToAppSection(activeWindows.value, entry)}
                  isTabVisible={(windowEntry) => windowEntry?.region !== 'app.section' && String(windowEntry?.windowId || '').trim() !== MAIN_CHAT_WINDOW_ID}
                  renderWindowContent={({ window: windowEntry, defaultContent }) => (
                    isWorkspaceSettingsWindow(windowEntry) ? <WorkspaceSettingsDestination key={windowEntry.windowId}/> : String(windowEntry?.presentation || '').trim().toLowerCase() === 'conversationhistory'
                      ? <ScheduleConversationHistory window={windowEntry} />
                      : isConversationAuditWindow(windowEntry) ? <ConversationAuditWindow key={windowEntry.windowId}/>
                        : isReportWindow(windowEntry) ? <ReportWindow window={windowEntry}/> : defaultContent
                  )}
                />
              )}
            </div>
            {showChatChrome ? <ToolFeedWorkspace active={!backendSelection.isRemote} conversationId={activeConversationId} developerMode={developerMode} /> : null}
            <ToolFeedDetached active={!backendSelection.isRemote} conversationId={activeConversationId} developerMode={developerMode} />
            </div>
            </WorkspaceChatDock>
            {showChatChrome && developerMode && !backendSelection.isRemote ? <UsageBar /> : null}
          </main>
        </div>

          <StatusBar hidden={backendSelection.isRemote} requestInFeed={hasInlineRequestProgress} developerMode={developerMode} backendUnavailable={!!approvals?.backendUnavailable} approvals={approvals} />
          {backendSelection.isRemote ? <footer className="app-statusbar" role="status">
            <span>{backendSelection.connections.find(connection => connection.id === backendSelection.selectedId)?.label} · Session-only conversation</span>
          </footer> : null}
        </div>
      </ConversationViewContext.Provider>
      </WorkflowPresentationContext.Provider>

      <ExecutionDetailsDialog isOpen={isPanelOpen && detailMode !== 'window'} toolCall={selectedTool}
        appearance={sectionNavigation ? 'document' : undefined} onClose={value.closeDetail}/>

      {isPanelOpen && detailMode === 'window' ? (
        <DetailPopoutWindow title="Execution Detail" onClose={value.closeDetail}>
          <div className="app-detail-popout-shell">
            <DetailPanel
              toolCall={selectedTool}
              appearance={sectionNavigation ? 'document' : undefined}
              mode="window"
              onClose={value.closeDetail}
              onUndock={() => setMode('window')}
              onDockRight={() => setMode('right')}
              onDockLeft={() => setMode('left')}
            />
          </div>
        </DetailPopoutWindow>
      ) : null}
      <CodeDiffDialog />
      <ConfirmDialog />
      <FileViewDialog />
      <GoalDraftDialog
        isOpen={goalDraftState.isOpen}
        conversationId={goalDraftState.conversationId}
        initialDraft={goalDraftState.initialDraft}
        onClose={() => setGoalDraftState((state) => ({ ...state, isOpen: false, initialDraft: '' }))}
      />
      <ElicitationOverlay context={null} appearance={sectionNavigation ? 'document' : undefined}
        inlineConversationId={sectionNavigation && !showAppSection && !backendSelection.isRemote ? mainConversationId : ''}/>
    </DetailContext.Provider>
  );
}
