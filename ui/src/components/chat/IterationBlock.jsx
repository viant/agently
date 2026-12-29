import {usesSharedDesignSystem} from 'forge/utils/componentSystem';
import {Icon as UnifiedIcon} from 'forge/components';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@blueprintjs/core';
import {Button as SharedButton, Icon as SharedIcon, typographyProps} from 'forge/components';
import RunProgressView, {RunActivity, RunNotice} from '../RunProgressView.jsx';
import {useWorkspaceStyle} from '../WorkspaceStyleProvider';
import {ReviewAction} from '../RequestReviewDialog.jsx';
import '../../styles/iteration.css';
import '../executionDetails.css';
import {
  summarizeLinkedConversationTranscript as sdkSummarizeLinkedConversationTranscript,
  shouldShowNarrationBubble as sdkShouldShowNarrationBubble,
} from 'agently-core-ui-sdk';
import { DetailContext } from '../../context/DetailContext';
import { ConversationViewContext } from '../../context/ConversationViewContext';
import { openLinkedConversationWindow } from '../../services/conversationWindow';
import {isInlineQuestion, isOrdinaryQuestion} from '../elicitationHelpers.js';
import { openElicitationDialog } from '../../services/elicitationBus';
import { client } from '../../services/agentlyClient';
import { beginBrowserMCPAuth, clearPendingMCPAuth, pendingMCPAuth } from '../../services/mcpAuth';
import { isStreamDebugEnabled } from '../../services/debugFlags';
import { displayStepIcon, displayStepTitle, executionRoleLabel, isAgentRunTool, humanizeAgentId } from '../../services/toolPresentation';
import BubbleMessage from './BubbleMessage';
import RichContent from './LazyRichContent';
import ToolFeedDetail from '../ToolFeedDetail';
import { getActiveFeeds, onFeedChange } from '../../services/toolFeedBus';

function statusLabel(value) {
  const text = String(value || '').trim();
  if (!text) return 'running';
  if (text.toLowerCase() === 'started') return 'running';
  if (text.toLowerCase() === 'cancelled') return 'canceled';
  return text.replace(/_/g, ' ');
}

function normalizeElicitationStatus(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return '';
  if (text === 'cancelled') return 'canceled';
  return text;
}

function elicitationStepTitle(step = {}) {
  const message = String(step?.message || '').trim();
  if (message) return message.slice(0, 60);
  return String(step?.toolName || 'Needs input').trim().slice(0, 60);
}

function elicitationStepLabel(status = '') {
  const normalized = normalizeElicitationStatus(status);
  if (normalized === 'accepted' || normalized === 'submitted' || normalized === 'completed' || normalized === 'succeeded') {
    return 'Input provided';
  }
  if (normalized === 'declined') return 'Input declined';
  if (normalized === 'canceled') return 'Input canceled';
  if (normalized === 'failed') return 'Input failed';
  return 'Needs input';
}

export function isActiveStatus(value) {
  const text = String(value || '').trim().toLowerCase();
  return text === ''
    || text === 'running'
    || text === 'thinking'
    || text === 'processing'
    || text === 'in_progress'
    || text === 'queued'
    || text === 'streaming'
    || text === 'tool_calls'
    || text === 'pending'
    || text === 'open';
}

function deriveToolOnlyGroupStatus(explicitStatus = '', toolSteps = []) {
  const explicit = String(explicitStatus || '').trim();
  const steps = Array.isArray(toolSteps) ? toolSteps : [];
  const statuses = steps
    .map((step) => String(step?.status || '').trim())
    .filter(Boolean);
  if (statuses.some((status) => isActiveStatus(status))) {
    return explicit || 'running';
  }
  if (statuses.some((status) => isErrorStatus(status))) {
    const canceled = statuses.find((status) => {
      const text = String(status || '').trim().toLowerCase();
      return text === 'canceled' || text === 'cancelled' || text === 'terminated';
    });
    return canceled || 'failed';
  }
  if (statuses.length > 0) {
    return 'completed';
  }
  return explicit;
}

export function statusTone(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text
    || text === 'running'
    || text === 'thinking'
    || text === 'processing'
    || text === 'in_progress'
    || text === 'streaming'
    || text === 'tool_calls'
    || text === 'pending'
    || text === 'queued'
    || text === 'open') {
    return 'running';
  }
  if (text === 'completed' || text === 'succeeded' || text === 'success' || text === 'accepted' || text === 'submitted') {
    return 'success';
  }
  if (text === 'failed' || text === 'error' || text === 'cancelled' || text === 'canceled' || text === 'terminated' || text === 'declined') {
    return 'error';
  }
  if (text === 'waiting_for_user' || text === 'blocked') {
    return 'warning';
  }
  return 'neutral';
}

function statusIcon(value) {
  switch (statusTone(value)) {
    case 'success':
      return '✔';
    case 'error':
      return '!';
    case 'warning':
      return '•';
    case 'running':
      return '◔';
    default:
      return '•';
  }
}

function stepTitle(step) {
  return displayStepTitle(step);
}

function rawToolTitle(step = {}) {
  return String(step?.toolName || step?.ToolName || 'tool');
}

export function displayItemRowTitle(step = {}) {
  const kind = String(step?.kind || '').toLowerCase();
  if (kind === 'elicitation') {
    return elicitationStepTitle(step);
  }
  if (kind === 'turn') {
    return displayStepTitle(step);
  }
  return rawToolTitle(step);
}

export function displayItemRowIcon(step = {}) {
  const kind = String(step?.kind || '').toLowerCase();
  if (kind === 'elicitation') return '⌨️';
  if (kind === 'turn') return displayStepIcon(step);
  return '🛠';
}

function linkedConversationLabel(value = '') {
  const text = String(value || '').trim();
  if (!text) return '';
  return agentLabel(humanizeAgentId(text));
}

function linkedConversationAgent(step = {}) {
  return String(
    step?.agentName
    || step?.agentId
    || step?.AgentId
    || step?.linkedConversationAgentId
    || step?.LinkedConversationAgentId
    || ''
  ).trim();
}

export function displayLinkedConversationTitle(step = {}, context = null) {
  const explicitTitle = String(step?.title || step?.Title || step?.linkedConversationTitle || step?.LinkedConversationTitle || '').trim();
  if (explicitTitle) return explicitTitle;
  const explicitAgent = linkedConversationAgent(step);
  const metaDS = context?.Context?.('meta')?.handlers?.dataSource;
  const metaForm = metaDS?.peekFormData?.() || {};
  const byKey = metaForm?.agentInfo?.[explicitAgent] || null;
  const keyedName = String(byKey?.label || byKey?.name || byKey?.title || '').trim();
  if (keyedName) return keyedName;
  if (explicitAgent) return linkedConversationLabel(explicitAgent);
  return 'Linked conversation';
}

export function displayLinkedConversationSubtitle(step = {}) {
  const response = String(step?.response || step?.Response || '').trim();
  if (response) return response;
  const explicitAgent = linkedConversationAgent(step);
  if (explicitAgent) return linkedConversationLabel(explicitAgent);
  return '';
}

export function isQueuedLinkedConversationPreview(step = {}) {
  const status = String(step?.status || step?.Status || '').trim().toLowerCase();
  const title = String(step?.title || step?.Title || step?.linkedConversationTitle || step?.LinkedConversationTitle || '').trim().toLowerCase();
  return (status === 'queued' || status === 'pending' || status === 'open')
    && (title === 'next' || title === 'queued');
}

function previewGroupContent(entry = {}) {
  return String(entry?.content || '').trim();
}

export function displayLinkedConversationIcon() {
  return '🔗';
}

function latencyLabel(step, now = Date.now(), fallbackStartedAt = 0, allowLiveClock = true) {
  const explicitMs = totalLatencyMs([step]);
  if (explicitMs >= 1000) {
    const explicit = formatDurationClock(explicitMs);
    if (explicit) return explicit;
  }
  if (!allowLiveClock) return '';
  if (!isActiveStatus(step?.status)) return '';
  const startedAt = earliestStartedAt([step]) || fallbackStartedAt;
  if (!startedAt) return '';
  return formatDurationClock(Math.max(0, now - startedAt));
}

function aggregateLatencyLabel(steps = []) {
  return formatDurationClock(totalLatencyMs(steps));
}

function totalLatencyMs(steps = []) {
  return (Array.isArray(steps) ? steps : [])
    .map((item) => {
      const explicit = Number(item?.latencyMs || item?.durationMs || 0);
      if (Number.isFinite(explicit) && explicit > 0) return explicit;
      const startedAt = parseTimestamp(item?.startedAt || item?.StartedAt);
      const completedAt = parseTimestamp(item?.completedAt || item?.CompletedAt);
      if (startedAt && completedAt && completedAt >= startedAt) {
        return completedAt - startedAt;
      }
      return 0;
    })
    .filter((value) => Number.isFinite(value) && value > 0)
    .reduce((sum, value) => sum + value, 0);
}

function parseTimestamp(raw) {
  if (!raw) return 0;
  let str = String(raw).trim();
  if (!str) return 0;
  let v = Date.parse(str);
  if (Number.isFinite(v)) return v;
  // Go time.Time may include nanoseconds (e.g. ".123456789Z") — trim to 3.
  v = Date.parse(str.replace(/(\.\d{3})\d+/, '$1'));
  if (Number.isFinite(v)) return v;
  return 0;
}

function earliestStartedAt(steps = []) {
  let earliest = 0;
  for (const item of Array.isArray(steps) ? steps : []) {
    const value = parseTimestamp(item?.startedAt || item?.StartedAt || item?.createdAt || item?.CreatedAt);
    if (!value) continue;
    if (earliest === 0 || value < earliest) {
      earliest = value;
    }
  }
  return earliest;
}

function latestStartedAt(steps = []) {
  let latest = 0;
  for (const item of Array.isArray(steps) ? steps : []) {
    const value = parseTimestamp(item?.startedAt || item?.StartedAt || item?.createdAt || item?.CreatedAt);
    if (!value) continue;
    if (latest === 0 || value > latest) {
      latest = value;
    }
  }
  return latest;
}

function formatDurationClock(total) {
  if (!Number.isFinite(total) || total <= 0) return '';
  const seconds = Math.max(0, Math.round(total / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function plainText(value) {
  return String(value || '')
    .replace(/[`*_>#-]/g, ' ')
    .replace(/\[(.*?)\]\((.*?)\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseMaybeJSON(value) {
  if (!value) return null;
  if (typeof value === 'object') return value;
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || (!(text.startsWith('{')) && !(text.startsWith('[')))) return null;
  try {
    return JSON.parse(text);
  } catch (_) {
    return null;
  }
}

function extractAgentIdFromPayload(payload = null) {
  const parsed = parseMaybeJSON(payload);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
  return String(
    parsed?.metadata?.agentId
    || parsed?.metadata?.agentID
    || parsed?.agentId
    || parsed?.agentID
    || parsed?.AgentID
    || ''
  ).trim();
}

function truncate(value, limit = 80) {
  const text = plainText(value);
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 1)).trimEnd()}…`;
}

function normalizedTextKey(value) {
  return plainText(value)
    .toLowerCase()
    .replace(/\b(i am|i'm|i will|i'll|going to)\b/g, ' ')
    .replace(/[.,;:!?()[\]{}"'`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function deriveToolNamesFromModelStep(step = {}) {
  const payload = step?.responsePayload
    || step?.providerResponsePayload
    || parseMaybeJSON(step?.responsePayload)
    || parseMaybeJSON(step?.providerResponsePayload)
    || null;
  const choices = Array.isArray(payload?.choices) ? payload.choices : [];
  const names = [];
  for (const choice of choices) {
    const toolCalls = Array.isArray(choice?.message?.tool_calls) ? choice.message.tool_calls : [];
    for (const call of toolCalls) {
      const name = String(call?.name || call?.function?.name || '').trim();
      if (name) names.push(name);
    }
  }
  return [...new Set(names)];
}

function deriveToolNamesFromSteps(steps = []) {
  const names = [];
  (Array.isArray(steps) ? steps : []).forEach((step) => {
    const kind = String(step?.kind || '').toLowerCase();
    if (kind === 'model') {
      names.push(...deriveToolNamesFromModelStep(step));
      return;
    }
    const toolName = String(step?.toolName || '').trim();
    if (toolName && toolName.toLowerCase() !== 'tool') {
      names.push(toolName);
    }
  });
  return [...new Set(names)];
}

function delegatedAgentAssistantText(step = {}) {
  if (!isAgentRunTool(step)) return '';
  const payloads = [
    step?.responsePayload,
    step?.providerResponsePayload,
    parseMaybeJSON(step?.responsePayload),
    parseMaybeJSON(step?.providerResponsePayload)
  ];
  for (const payload of payloads) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
    const text = plainText(
      payload?.assistantResponse
      || payload?.assistant_response
      || payload?.response
      || payload?.content
      || ''
    );
    if (text) return text;
  }
  return '';
}

export function toolStepSummaryText(step = {}) {
  const explicit = truncate(step?.content || '', 120);
  if (explicit) return explicit;
  const payloads = [
    step?.responsePayload,
    step?.providerResponsePayload,
    parseMaybeJSON(step?.responsePayload),
    parseMaybeJSON(step?.providerResponsePayload)
  ];
  for (const payload of payloads) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) continue;
    const text = truncate(
      payload?.message
      || payload?.assistantResponse
      || payload?.assistant_response
      || payload?.response
      || payload?.content
      || '',
      120
    );
    if (text) return text;
  }
  return '';
}

function groupTitleFromSteps({ narration, modelStep, toolSteps = [] } = {}) {
  const explicit = truncate(narration?.content || '', 80);
  if (explicit) return explicit;
  const delegatedAssistantText = [...(Array.isArray(toolSteps) ? toolSteps : [])]
    .reverse()
    .map((step) => delegatedAgentAssistantText(step))
    .find(Boolean);
  if (delegatedAssistantText) {
    return truncate(delegatedAssistantText, 80);
  }
  if (modelStep) {
    return truncate(stepTitle(modelStep), 80);
  }
  return 'Execution step';
}

function normalizeToolName(name) {
  return String(name || '').trim().toLowerCase().replace(/[\/:\-_]/g, '');
}

function toolStepKey(step = {}) {
  const explicitID = String(step?.id || '').trim();
  if (explicitID) return explicitID;
  const toolCallID = String(step?.toolCallId || step?.ToolCallID || '').trim();
  if (toolCallID) return `call:${toolCallID}`;
  const requestId = String(step?.requestPayloadId || '').trim();
  const responseId = String(step?.responsePayloadId || '').trim();
  if (requestId || responseId) {
    return `payload:${requestId}:${responseId}:${normalizeToolName(step?.toolName)}`;
  }
  return `name:${normalizeToolName(step?.toolName)}`;
}

function toolMessageId(step = {}) {
  return String(step?.toolMessageId || step?.ToolMessageId || '').trim();
}

function toolParentMessageId(step = {}) {
  return String(step?.parentMessageId || step?.ParentMessageId || '').trim();
}

export function buildToolStepTree(toolSteps = []) {
  const orderedSteps = Array.isArray(toolSteps) ? toolSteps : [];
  const nodes = orderedSteps.map((step) => ({
    ...step,
    childToolSteps: []
  }));
  const nodeByToolMessageId = new Map();
  nodes.forEach((node) => {
    const messageID = toolMessageId(node);
    if (messageID) {
      nodeByToolMessageId.set(messageID, node);
    }
  });
  const roots = [];
  nodes.forEach((node) => {
    const parentMessageID = toolParentMessageId(node);
    if (!parentMessageID) {
      roots.push(node);
      return;
    }
    const parentNode = nodeByToolMessageId.get(parentMessageID);
    if (!parentNode || parentNode === node) {
      roots.push(node);
      return;
    }
    parentNode.childToolSteps.push(node);
  });
  return roots;
}

function agentLabel(value = '') {
  const text = String(value || '').trim();
  if (!text) return '';
  return text
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function matchesAgentEntry(entry = {}, target = '') {
  const normalizedTarget = String(target || '').trim();
  if (!normalizedTarget) return false;
  const candidates = [
    entry?.id,
    entry?.value,
    entry?.name,
    entry?.label,
    entry?.title
  ].map((value) => String(value || '').trim()).filter(Boolean);
  return candidates.includes(normalizedTarget);
}

export function resolveIterationAgentLabel(data = {}, context = null) {
  const explicitAgentName = String(data?.agentName || data?.AgentName || '').trim();
  if (explicitAgentName) return explicitAgentName;
  const groupDerivedAgent = (() => {
    const groups = Array.isArray(data?.executionGroups) ? data.executionGroups : [];
    for (const group of groups) {
      const modelStep = group?.modelStep
        || (Array.isArray(group?.modelSteps) ? group.modelSteps[0] : null)
        || group?.modelCall
        || null;
      const fromModel = extractAgentIdFromPayload(modelStep?.requestPayload)
        || extractAgentIdFromPayload(modelStep?.providerRequestPayload);
      if (fromModel) return fromModel;
      const toolSteps = Array.isArray(group?.toolSteps) ? group.toolSteps : [];
      for (const step of toolSteps) {
        const fromTool = extractAgentIdFromPayload(step?.requestPayload)
          || extractAgentIdFromPayload(step?.providerRequestPayload);
        if (fromTool) return fromTool;
      }
    }
    return '';
  })();
  const explicitAgentId = String(
    data?.agentIdUsed
    || data?.AgentIdUsed
    || data?.agentId
    || data?.AgentId
    || groupDerivedAgent
    || ''
  ).trim();
  const conversationsDS = context?.Context?.('conversations')?.handlers?.dataSource;
  const metaDS = context?.Context?.('meta')?.handlers?.dataSource;
  const convForm = conversationsDS?.peekFormData?.() || {};
  const metaForm = metaDS?.peekFormData?.() || {};
  const fallbackAgentId = String(
    convForm?.agent
    || metaForm?.agent
    || metaForm?.defaults?.agent
    || ''
  ).trim();
  const resolvedAgentId = explicitAgentId || fallbackAgentId;
  if (!resolvedAgentId) return '';
  if (String(resolvedAgentId).trim().toLowerCase() === 'auto') {
    return 'Auto-select agent';
  }

  const byKey = metaForm?.agentInfo?.[resolvedAgentId] || null;
  const keyedName = String(byKey?.label || byKey?.name || byKey?.title || '').trim();
  if (keyedName) return keyedName;

  const optionLists = [
    ...(Array.isArray(metaForm?.agentOptions) ? metaForm.agentOptions : []),
    ...(Array.isArray(metaForm?.agentInfos) ? metaForm.agentInfos : [])
  ];
  const matched = optionLists.find((entry) => matchesAgentEntry(entry, resolvedAgentId)) || null;
  const matchedName = String(matched?.label || matched?.name || matched?.title || '').trim();
  if (matchedName) return matchedName;
  return agentLabel(humanizeAgentId(resolvedAgentId));
}

export function resolveIterationModelLabel(context = null) {
  const conversationsDS = context?.Context?.('conversations')?.handlers?.dataSource;
  const metaDS = context?.Context?.('meta')?.handlers?.dataSource;
  const convForm = conversationsDS?.peekFormData?.() || {};
  const metaForm = metaDS?.peekFormData?.() || {};
  return String(
    convForm?.model
    || metaForm?.model
    || metaForm?.defaults?.model
    || ''
  ).trim();
}

export function mapCanonicalExecutionGroups(groups = []) {
  return (Array.isArray(groups) ? groups : []).map((group, index) => {
    /* Canonical page fields (preferred) with legacy ExecutionGroup fallbacks */
    const modelStep0 = (Array.isArray(group?.modelSteps) ? group.modelSteps : [])[0]
      || group?.modelCall || group?.ModelCall || null;
    const toolStepsRaw = Array.isArray(group?.toolSteps) ? group.toolSteps
      : Array.isArray(group?.toolCalls || group?.ToolCalls) ? (group.toolCalls || group.ToolCalls)
      : [];
    const plannedToolCalls = Array.isArray(group?.toolCallsPlanned || group?.ToolCallsPlanned)
      ? (group.toolCallsPlanned || group.ToolCallsPlanned)
      : [];
    /* Build toolMessage lookup: prefer canonical toolSteps, then legacy toolMessages */
    const toolMessageByID = new Map();
    const legacyToolMessages = Array.isArray(group?.toolMessages || group?.ToolMessages) ? (group.toolMessages || group.ToolMessages) : [];
    legacyToolMessages.forEach((message) => {
      const id = String(message?.id || message?.Id || message?.toolCall?.messageId || message?.ToolCall?.MessageId || '').trim();
      if (id) toolMessageByID.set(id, message);
    });
    toolStepsRaw.forEach((ts) => {
      const id = String(ts?.toolMessageId || ts?.id || ts?.Id || '').trim();
      if (id && !toolMessageByID.has(id)) toolMessageByID.set(id, ts);
    });
    const modelStep = modelStep0 ? {
      id: modelStep0?.modelCallId || modelStep0?.assistantMessageId || group?.modelMessageId || group?.ModelMessageID || group?.parentMessageId || group?.ParentMessageID || `model:${index}`,
      modelCallId: modelStep0?.modelCallId || '',
      assistantMessageId: modelStep0?.assistantMessageId || group?.assistantMessageId || group?.pageId || '',
      kind: 'model',
      reason: group?.finalResponse || group?.FinalResponse ? 'final_response' : 'thinking',
      executionRole:
        modelStep0?.executionRole
        || modelStep0?.ExecutionRole
        || group?.executionRole
        || group?.ExecutionRole
        || (String(modelStep0?.phase || modelStep0?.Phase || group?.phase || group?.Phase || '').trim().toLowerCase() === 'intake' ? 'intake' : ''),
      phase: modelStep0?.phase || modelStep0?.Phase || group?.phase || group?.Phase || '',
      provider: modelStep0?.provider || modelStep0?.Provider || '',
      model: modelStep0?.model || modelStep0?.Model || '',
      status: modelStep0?.status || modelStep0?.Status || group?.status || group?.Status || '',
      latencyMs: modelStep0?.latencyMs || modelStep0?.LatencyMs || null,
      startedAt: modelStep0?.startedAt || modelStep0?.StartedAt || '',
      completedAt: modelStep0?.completedAt || modelStep0?.CompletedAt || '',
      requestPayloadId: modelStep0?.requestPayloadId || modelStep0?.RequestPayloadId || '',
      responsePayloadId: modelStep0?.responsePayloadId || modelStep0?.ResponsePayloadId || '',
      providerRequestPayloadId: modelStep0?.providerRequestPayloadId || modelStep0?.ProviderRequestPayloadId || '',
      providerResponsePayloadId: modelStep0?.providerResponsePayloadId || modelStep0?.ProviderResponsePayloadId || '',
      streamPayloadId: modelStep0?.streamPayloadId || modelStep0?.StreamPayloadId || '',
      requestPayload: modelStep0?.modelCallRequestPayload || modelStep0?.ModelCallRequestPayload || modelStep0?.requestPayload || modelStep0?.RequestPayload || null,
      responsePayload: modelStep0?.modelCallResponsePayload || modelStep0?.ModelCallResponsePayload || modelStep0?.responsePayload || modelStep0?.ResponsePayload || null,
      providerRequestPayload: modelStep0?.modelCallProviderRequestPayload || modelStep0?.ModelCallProviderRequestPayload || null,
      providerResponsePayload: modelStep0?.modelCallProviderResponsePayload || modelStep0?.ModelCallProviderResponsePayload || null,
      streamPayload: modelStep0?.modelCallStreamPayload || modelStep0?.ModelCallStreamPayload || null
    } : null;
    const actualToolSteps = toolStepsRaw.map((ts, toolIndex) => {
      const messageID = String(ts?.toolMessageId || ts?.messageId || ts?.MessageId || '').trim();
      const toolMessage = messageID ? toolMessageByID.get(messageID) : null;
      const stepKind = String(ts?.kind || '').trim().toLowerCase() || 'tool';
      const stepReason = String(ts?.reason || '').trim() || (stepKind === 'turn' ? String(ts?.toolName || '').trim() : 'tool_call');
      return {
        id: ts?.toolCallId || ts?.ToolCallID || ts?.opId || ts?.OpId || messageID || `tool:${index}:${toolIndex}`,
        toolCallId: ts?.toolCallId || ts?.ToolCallID || ts?.opId || ts?.OpId || '',
        kind: stepKind,
        reason: stepReason,
        executionRole: ts?.executionRole || ts?.ExecutionRole || group?.executionRole || group?.ExecutionRole || '',
        toolName: ts?.toolName || ts?.ToolName || toolMessage?.toolName || toolMessage?.ToolName || 'tool',
        content: ts?.content || ts?.Content || toolMessage?.content || toolMessage?.Content || '',
        status: ts?.status || ts?.Status || '',
        latencyMs: ts?.latencyMs || ts?.LatencyMs || null,
        startedAt: ts?.startedAt || ts?.StartedAt || '',
        completedAt: ts?.completedAt || ts?.CompletedAt || '',
        toolMessageId: messageID,
        parentMessageId: ts?.parentMessageId || ts?.ParentMessageId || toolMessage?.parentMessageId || toolMessage?.ParentMessageId || '',
        requestPayloadId: ts?.requestPayloadId || ts?.RequestPayloadId || '',
        responsePayloadId: ts?.responsePayloadId || ts?.ResponsePayloadId || '',
        requestPayload: ts?.requestPayload || ts?.RequestPayload || null,
        responsePayload: ts?.responsePayload || ts?.ResponsePayload || null,
        uiResourceUri: ts?.uiResourceUri || ts?.UIResourceURI || '',
        linkedConversationId: ts?.linkedConversationId || ts?.LinkedConversationId || toolMessage?.linkedConversationId || toolMessage?.LinkedConversationId || '',
        linkedConversationAgentId: ts?.linkedConversationAgentId || ts?.LinkedConversationAgentId || toolMessage?.linkedConversationAgentId || toolMessage?.LinkedConversationAgentId || '',
        linkedConversationTitle: ts?.linkedConversationTitle || ts?.LinkedConversationTitle || toolMessage?.linkedConversationTitle || toolMessage?.LinkedConversationTitle || ''
      };
    });
    const actualByKey = new Set(actualToolSteps.map((step) => toolStepKey(step)));
    const plannedToolSteps = plannedToolCalls
      .map((call, toolIndex) => ({
        id: call?.toolCallId || call?.ToolCallID || `planned:${index}:${toolIndex}:${call?.toolName || call?.ToolName || 'tool'}`,
        toolCallId: call?.toolCallId || call?.ToolCallID || '',
        kind: 'tool',
        reason: 'tool_call',
        toolName: call?.toolName || call?.ToolName || 'tool',
        status: modelStep0?.status || group?.status || group?.Status || 'planned',
        latencyMs: null,
        toolMessageId: '',
        parentMessageId: '',
        requestPayloadId: '',
        responsePayloadId: '',
        requestPayload: null,
        responsePayload: null,
        linkedConversationId: ''
      }))
      .filter((step) => {
        const key = toolStepKey(step);
        return key && !actualByKey.has(key);
      });
    const toolSteps = [...actualToolSteps, ...plannedToolSteps];
    const lifecycleOnly = !modelStep0
      && toolSteps.length > 0
      && toolSteps.every((step) => String(step?.kind || '').trim().toLowerCase() === 'turn');
    const groupPhase = String(
      group?.phase
      || group?.Phase
      || modelStep?.phase
      || ''
    ).trim().toLowerCase();
    const rawPreambleContent = String(group?.narration || group?.Narration || '').trim();
    const narrationContent = rawPreambleContent;
    const rawGroupStatus = String(group?.status || group?.Status || '').trim();
    const status = modelStep
      ? String(modelStep?.status || rawGroupStatus).trim()
      : deriveToolOnlyGroupStatus(rawGroupStatus, toolSteps);
    const errorMessage = String(group?.errorMessage || group?.ErrorMessage || modelStep0?.errorMessage || modelStep0?.ErrorMessage || '').trim();
    const modelStepWithError = modelStep ? {
      ...modelStep,
      errorMessage: errorMessage || modelStep?.errorMessage || ''
    } : null;
    const effectiveModelStep = modelStepWithError || (errorMessage ? {
      id: String(group?.pageId || group?.assistantMessageId || group?.parentMessageId || group?.ParentMessageID || `failed-model:${index}`),
      kind: 'model',
      reason: 'thinking',
      provider: '',
      model: resolveIterationModelLabel(null) || 'model',
      status,
      errorMessage
    } : null);
    const finalContent = String(group?.content || group?.Content || '').trim();
    const intakeSummary = groupPhase === 'intake'
      ? intakeClassificationSummary(
        finalContent,
        rawPreambleContent,
        modelStep0?.responsePayload,
        modelStep0?.ResponsePayload,
        modelStep0?.modelCallResponsePayload,
        modelStep0?.ModelCallResponsePayload,
      )
      : '';
    const renderedContent = group?.renderedContent || group?.RenderedContent || null;
    const title = groupTitleFromSteps({
      narration: narrationContent ? { content: narrationContent } : null,
      modelStep: effectiveModelStep,
      toolSteps
    });
    const lifecycleTitle = lifecycleOnly
      ? String(displayStepTitle(toolSteps[0] || {})).trim()
      : '';
    const semanticTitle = intakeSummary
      || lifecycleTitle
      || (groupPhase === 'bootstrap'
        ? 'Bootstrap'
        : (groupPhase === 'sidecar'
          ? 'Run Sidecar'
          : (groupPhase === 'summary'
            ? 'Summary'
            : title)));
    return {
      id: String(group?.parentMessageId || group?.ParentMessageID || group?.modelMessageId || group?.ModelMessageID || `group:${index}`),
      pageId: String(group?.pageId || ''),
      groupKind: lifecycleOnly
        ? 'lifecycle'
        : (groupPhase === 'intake'
          ? 'intake'
          : (groupPhase === 'bootstrap'
            ? 'bootstrap'
          : (groupPhase === 'sidecar'
            ? 'sidecar'
            : (groupPhase === 'summary'
            ? 'summary'
              : (effectiveModelStep ? 'model' : 'tool'))))),
      title: semanticTitle,
      fullTitle: plainText(intakeSummary || narrationContent || semanticTitle),
      narrationContent: groupPhase === 'intake' ? '' : narrationContent,
      modelStep: effectiveModelStep,
      toolSteps,
      detailStep: effectiveModelStep || toolSteps[0] || null,
      status,
      errorMessage,
      finalResponse: groupPhase === 'intake' ? false : Boolean(group?.finalResponse || group?.FinalResponse),
      finalContent: groupPhase === 'intake' ? '' : finalContent,
      renderedContent,
      elapsed: aggregateLatencyLabel([...(effectiveModelStep ? [effectiveModelStep] : []), ...toolSteps]),
      stepCount: (effectiveModelStep ? 1 : 0) + toolSteps.length
    };
  }).filter((group) => {
    const hasModel = !!group?.modelStep;
    const hasTools = Array.isArray(group?.toolSteps) && group.toolSteps.length > 0;
    const hasPreamble = String(group?.narrationContent || '').trim() !== '';
    const hasFinal = !!group?.finalResponse || String(group?.finalContent || '').trim() !== '';
    const hasError = String(group?.errorMessage || '').trim() !== '';
    return hasModel || hasTools || hasPreamble || hasFinal || hasError;
  });
}

function mapFallbackExecutionGroups(data = {}) {
  const steps = Array.isArray(data?.toolCalls) ? data.toolCalls : [];
  if (steps.length === 0) return [];
  const modelSteps = steps.filter((step) => String(step?.kind || '').toLowerCase() === 'model');
  const toolSteps = steps.filter((step) => String(step?.kind || '').toLowerCase() !== 'model');
  const primaryModel = modelSteps[0] || null;
  const status = String(
    data?.status
    || primaryModel?.status
    || toolSteps[toolSteps.length - 1]?.status
    || ''
  ).trim();
  return [{
    id: `fallback:${String(data?.turnId || 'iteration').trim() || 'iteration'}`,
    title: groupTitleFromSteps({
      narration: data?.narration || null,
      modelStep: primaryModel,
      toolSteps
    }),
    fullTitle: '',
    narrationContent: String(data?.narration?.content || '').trim(),
    modelStep: primaryModel,
    toolSteps,
    detailStep: primaryModel || toolSteps[0] || null,
    status,
    finalResponse: false,
    finalContent: '',
    elapsed: aggregateLatencyLabel([...(primaryModel ? [primaryModel] : []), ...toolSteps]),
    stepCount: (primaryModel ? 1 : 0) + toolSteps.length
  }];
}

export function resolveVisibleBubbleContent(visibleGroups = []) {
  const groups = Array.isArray(visibleGroups) ? visibleGroups : [];
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index] || {};
    const finalText = stripLeadingStructuredEnvelope(String(group?.finalContent || '').trim());
    if (group?.finalResponse && finalText) {
      const embedded = extractEmbeddedElicitationPayload(finalText);
      if (embedded?.message) return String(embedded.message).trim();
      if (!looksLikeStructuredJSON(finalText)) return finalText;
    }
  }
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index] || {};
    const preambleText = String(group?.narrationContent || '').trim();
    if (preambleText) {
      return preambleText;
    }
    const delegatedText = [...(Array.isArray(group?.toolSteps) ? group.toolSteps : [])]
      .reverse()
      .map((step) => delegatedAgentAssistantText(step))
      .find(Boolean);
    if (delegatedText) {
      return truncate(delegatedText, 120);
    }
    const titleText = String(group?.title || '').trim();
    const groupKind = String(group?.groupKind || '').trim().toLowerCase();
    if (
      titleText
      && titleText.toLowerCase() !== 'execution step'
      && groupKind !== 'intake'
      && !!group?.modelStep
      && !isModelIdentityTitle(titleText, group.modelStep)
    ) {
      return titleText;
    }
  }
  return '';
}

function structuredObject(value) {
  if (!value) return null;
  if (typeof value === 'object' && !Array.isArray(value)) {
    if (value.classification && typeof value.classification === 'object') return value;
    for (const nested of [value.content, value.output, value.result]) {
      const parsed = structuredObject(nested);
      if (parsed) return parsed;
    }
    return null;
  }
  const raw = String(value || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if (!raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch (_) {
    return null;
  }
}

export function intakeClassificationSummary(...values) {
  for (const value of values) {
    const parsed = structuredObject(value);
    const intent = String(parsed?.classification?.intent || '').trim();
    if (intent) return `Intake classified as ${intent}`;
  }
  return 'Intake classified';
}

function isModelIdentityTitle(title = '', modelStep = {}) {
  const normalize = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const normalizedTitle = normalize(title);
  if (!normalizedTitle) return false;
  const provider = String(modelStep?.provider || '').trim();
  const model = String(modelStep?.model || '').trim();
  const candidates = [model, provider && model ? `${provider}/${model}` : '']
    .map(normalize)
    .filter(Boolean);
  return candidates.includes(normalizedTitle);
}

export function resolveVisibleBubbleRenderedContent(visibleGroups = [], fallback = null) {
  const groups = Array.isArray(visibleGroups) ? visibleGroups : [];
  for (let index = groups.length - 1; index >= 0; index -= 1) {
    const group = groups[index] || {};
    if (group?.finalResponse && group?.renderedContent) {
      return group.renderedContent;
    }
  }
  return fallback || null;
}

function looksLikeStructuredJSON(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (!(raw.startsWith('{') || raw.startsWith('['))) return false;
  try {
    const parsed = JSON.parse(raw);
    return !!parsed && typeof parsed === 'object';
  } catch (_) {
    return false;
  }
}

function splitLeadingJSONObject(text = '') {
  const raw = String(text || '').trim();
  if (!raw.startsWith('{')) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          prefix: raw.slice(0, i + 1),
          suffix: raw.slice(i + 1).trim(),
        };
      }
    }
  }
  return null;
}

function looksLikeRoutingEnvelope(value = null) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return (
    (value.classification && typeof value.classification === 'object')
    || (value.prompting && typeof value.prompting === 'object')
    || (value.scope && typeof value.scope === 'object')
  );
}

function stripLeadingStructuredEnvelope(text = '') {
  const raw = String(text || '').trim();
  if (!raw.startsWith('{')) return raw;
  const parts = splitLeadingJSONObject(raw);
  if (!parts || !parts.suffix) return raw;
  try {
    const parsed = JSON.parse(parts.prefix);
    if (looksLikeRoutingEnvelope(parsed)) {
      return parts.suffix;
    }
  } catch (_) {
    return raw;
  }
  return raw;
}

function isStructuredAssistantArtifact(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return false;
  if (raw.startsWith('<!-- CHART_SPEC:')) return true;
  if (/^```(?:json)?\s*/i.test(raw)) return true;
  return looksLikeStructuredJSON(raw);
}

function extractEmbeddedElicitationPayload(text = '') {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1));
    if (!parsed || typeof parsed !== 'object') return null;
    if (String(parsed.type || '').trim().toLowerCase() !== 'elicitation') return null;
    return {
      message: String(parsed.message || parsed.prompt || '').trim(),
      requestedSchema: parsed.requestedSchema || null,
    };
  } catch (_) {
    return null;
  }
}

function resolveFailedBubbleContent(visibleGroups = [], fallbackError = '') {
  const explicit = String(fallbackError || '').trim();
  if (explicit) return 'This request couldn’t be completed. You can try again.';
  const groups = Array.isArray(visibleGroups) ? visibleGroups : [];
  const hasError = groups.some((group) => {
    const status = String(group?.status || group?.modelStep?.status || '').trim().toLowerCase();
    return status === 'failed'
      || status === 'error'
      || status === 'terminated'
      || String(group?.errorMessage || group?.modelStep?.errorMessage || '').trim() !== '';
  });
  return hasError ? 'This request couldn’t be completed. You can try again.' : '';
}

export function resolveIterationBubbleContent({
  visibleGroups = [],
  iterationContent = '',
  responseContent = '',
  narrationContent = '',
  streamContent = '',
  errorMessage = ''
} = {}) {
  const groups = Array.isArray(visibleGroups) ? visibleGroups : [];
  const authoredReportWithLeadIn = [streamContent, responseContent, iterationContent]
    .map((value) => String(value || ''))
    .find((value) => {
      const fenceIndex = value.search(/```forge-(?:report|data)\b/i);
      return fenceIndex > 0 && value.slice(0, fenceIndex).trim() !== '';
    });
  if (authoredReportWithLeadIn) return authoredReportWithLeadIn.trim();
  const finalVisibleBubble = String(resolveVisibleBubbleContent(visibleGroups) || '').trim();
  const visibleStreamBubble = isStructuredAssistantArtifact(streamContent) ? '' : String(streamContent || '').trim();
  const explicitNarrationBubble = isStructuredAssistantArtifact(narrationContent) ? '' : String(narrationContent || '').trim();
  const visibleResponseBubble = isStructuredAssistantArtifact(responseContent) ? '' : String(responseContent || '').trim();
  const hasFinalVisibleGroup = groups.some((group) => {
    const finalText = String(group?.finalContent || '').trim();
    return !!group?.finalResponse && finalText !== '';
  });
  if (groups.length > 0) {
    return String(
      (hasFinalVisibleGroup ? finalVisibleBubble : '')
      || (!hasFinalVisibleGroup ? visibleStreamBubble : '')
      || (!hasFinalVisibleGroup ? finalVisibleBubble : '')
      || (!hasFinalVisibleGroup ? explicitNarrationBubble : '')
      || visibleResponseBubble
      || finalVisibleBubble
      || resolveFailedBubbleContent(groups, errorMessage)
      || ''
    ).trim();
  }
  return String(
    (hasFinalVisibleGroup ? finalVisibleBubble : '')
    || streamContent
    || finalVisibleBubble
    || iterationContent
    || visibleResponseBubble
    || narrationContent
    || resolveFailedBubbleContent(visibleGroups, errorMessage)
    || ''
  ).trim();
}

export function extractProgressiveReportLeadIn(...values) {
  for (const value of values) {
    const text = String(value || '');
    const fenceIndex = text.search(/```forge-(?:report|data)\b/i);
    if (fenceIndex <= 0) continue;
    const leadIn = text.slice(0, fenceIndex).trim();
    if (leadIn) return leadIn;
  }
  return '';
}

export function shouldShowNarrationBubble(visibleGroups = [], visibleText = '', responseContent = '') {
  return sdkShouldShowNarrationBubble(visibleGroups, visibleText, responseContent);
}

export function hasPendingElicitationStep(visibleGroups = [], isInline = () => false) {
  return (Array.isArray(visibleGroups) ? visibleGroups : []).some((group) =>
    (Array.isArray(group?.toolSteps) ? group.toolSteps : []).some((step) => {
      if (String(step?.kind || '').trim().toLowerCase() !== 'elicitation' || isInline(step)) return false;
      return isPendingElicitationStatus(step?.status);
    })
  );
}

export function isPendingElicitationStatus(status = '') {
  const normalized = normalizeElicitationStatus(status);
  return normalized === '' || normalized === 'pending' || normalized === 'open';
}

export function hasPendingVisibleElicitationPrompt(data = {}) {
  const elicitation = data?.response?.elicitation && typeof data.response.elicitation === 'object'
    ? data.response.elicitation
    : null;
  if (!elicitation?.requestedSchema) return false;
  return isPendingElicitationStatus(
    elicitation?.status
    || data?.response?.elicitationStatus
    || data?.elicitationStatus
    || ''
  );
}

function hasAnyElicitationStep(visibleGroups = [], isInline = () => false) {
  return (Array.isArray(visibleGroups) ? visibleGroups : []).some((group) =>
    (Array.isArray(group?.toolSteps) ? group.toolSteps : []).some((step) => (
      String(step?.kind || '').trim().toLowerCase() === 'elicitation' && !isInline(step)
    ))
  );
}

function summaryModeMessageContent(value = {}) {
  return String(value?.content || '').trim();
}

function linkedConversationId(step = {}) {
  return String(step?.linkedConversationId || step?.LinkedConversationId || '').trim();
}

function linkedConversationStartedAt(step = {}) {
  return parseTimestamp(step?.startedAt || step?.StartedAt || step?.createdAt || step?.CreatedAt || '');
}

export function linkedConversationLatencyLabel(step = {}, now = Date.now(), fallbackStartedAt = 0) {
  return latencyLabel(step, now, linkedConversationStartedAt(step) || fallbackStartedAt);
}

function canOpenLinkedConversation(step = {}) {
  const id = linkedConversationId(step);
  if (!id) return false;
  const kind = String(step?.kind || '').toLowerCase();
  const reason = String(step?.reason || '').toLowerCase();
  if (reason === 'link') return true;
  if (kind !== 'tool') return false;
  return isAgentRunTool(step);
}

export function linkedPreviewTargetIds(linkedConversations = [], linkedSectionExpanded = false, expandedLinkedIds = {}) {
  const ids = [];
  const seen = new Set();
  for (const step of Array.isArray(linkedConversations) ? linkedConversations : []) {
    const id = String(step?.conversationId || step?.linkedConversationId || '').trim();
    if (!id || seen.has(id)) continue;
    if (!linkedSectionExpanded && !expandedLinkedIds?.[id]) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function previewGroupsKey(groups = []) {
  try {
    return JSON.stringify(Array.isArray(groups) ? groups : []);
  } catch (_) {
    return '';
  }
}

function linkedPreviewFieldsEqual(left = {}, right = {}) {
  return String(left?.title || '') === String(right?.title || '')
    && String(left?.agentId || '') === String(right?.agentId || '')
    && String(left?.status || '') === String(right?.status || '')
    && String(left?.response || '') === String(right?.response || '')
    && String(left?.updatedAt || '') === String(right?.updatedAt || '')
    && previewGroupsKey(left?.previewGroups) === previewGroupsKey(right?.previewGroups);
}

export function mergeLinkedConversationPreviewStates(current = [], updates = []) {
  const list = Array.isArray(current) ? current : [];
  const updateMap = new Map((Array.isArray(updates) ? updates : [])
    .filter(Boolean)
    .map((entry) => [String(entry?.conversationId || '').trim(), entry])
    .filter(([id]) => id));
  if (updateMap.size === 0) return list;
  let changed = false;
  const next = list.map((entry) => {
    const id = String(entry?.conversationId || '').trim();
    const update = updateMap.get(id);
    if (!update) return entry;
    const merged = {
      ...entry,
      ...update,
      title: String(update?.title || entry?.title || '').trim(),
      agentId: String(update?.agentId || entry?.agentId || '').trim(),
      status: String(update?.status || entry?.status || '').trim(),
      response: String(update?.response || entry?.response || '').trim(),
      updatedAt: String(update?.updatedAt || entry?.updatedAt || '').trim(),
      previewGroups: Array.isArray(update?.previewGroups) && update.previewGroups.length > 0
        ? update.previewGroups
        : (Array.isArray(entry?.previewGroups) ? entry.previewGroups : [])
    };
    if (linkedPreviewFieldsEqual(entry, merged)) return entry;
    changed = true;
    return merged;
  });
  return changed ? next : list;
}

export function hasActiveLinkedPreviewUpdate(updates = [], current = []) {
  const currentById = new Map((Array.isArray(current) ? current : []).map((entry) => [
    String(entry?.conversationId || '').trim(),
    entry
  ]));
  return (Array.isArray(updates) ? updates : []).filter(Boolean).some((entry) => {
    const id = String(entry?.conversationId || '').trim();
    const previous = id ? currentById.get(id) : null;
    return isLinkedConversationActive(entry?.status || previous?.status || '');
  });
}

export function mergeLinkedConversationSummaryRows(current = [], rows = []) {
  const list = Array.isArray(current) ? current : [];
  const previousById = new Map(list.map((entry) => [
    String(entry?.conversationId || '').trim(),
    entry
  ]).filter(([id]) => id));
  const next = (Array.isArray(rows) ? rows : []).map((entry) => {
    const conversationId = String(entry?.conversationId || entry?.ConversationId || '').trim();
    const previous = conversationId ? previousById.get(conversationId) : null;
    return {
      ...(previous || {}),
      ...(entry || {}),
      conversationId,
      title: String(entry?.title || entry?.Title || previous?.title || '').trim(),
      agentId: String(entry?.agentId || entry?.AgentId || previous?.agentId || '').trim(),
      status: String(entry?.status || entry?.Status || previous?.status || '').trim(),
      response: String(entry?.response || entry?.Response || previous?.response || '').trim(),
      updatedAt: String(entry?.updatedAt || entry?.UpdatedAt || previous?.updatedAt || '').trim(),
      previewGroups: Array.isArray(previous?.previewGroups) ? previous.previewGroups : []
    };
  });
  if (next.length === list.length && next.every((entry, index) => {
    const previous = list[index] || {};
    return String(entry?.conversationId || '') === String(previous?.conversationId || '')
      && linkedPreviewFieldsEqual(previous, entry);
  })) {
    return list;
  }
  return next;
}

export function shouldPollLinkedConversationSummaries(parentActive = false, linkedStates = []) {
  return !!parentActive || (Array.isArray(linkedStates) ? linkedStates : [])
    .some((entry) => isLinkedConversationActive(entry?.status || entry?.Status || ''));
}

export function mergeLinkedConversationDisplayStates(baseEntries = [], linkedStates = []) {
  const seen = new Map();
  for (const entry of Array.isArray(baseEntries) ? baseEntries : []) {
    const id = String(entry?.conversationId || entry?.linkedConversationId || '').trim();
    if (!id || seen.has(id)) continue;
    seen.set(id, {
      ...entry,
      linkedConversationId: entry?.linkedConversationId || id,
      conversationId: entry?.conversationId || id
    });
  }
  for (const state of Array.isArray(linkedStates) ? linkedStates : []) {
    const id = String(state?.conversationId || '').trim();
    if (!id) continue;
    const existing = seen.get(id) || {
      linkedConversationId: id,
      conversationId: id
    };
    seen.set(id, {
      ...existing,
      status: state?.status || existing?.status || '',
      createdAt: state?.createdAt || existing?.createdAt || '',
      updatedAt: state?.updatedAt || existing?.updatedAt || '',
      agentId: state?.agentId || existing?.agentId || '',
      title: state?.title || existing?.title || '',
      response: state?.response || existing?.response || '',
      previewGroups: Array.isArray(state?.previewGroups) && state.previewGroups.length > 0
        ? state.previewGroups
        : (Array.isArray(existing?.previewGroups) ? existing.previewGroups : [])
    });
  }
  return [...seen.values()].filter((entry) => !isQueuedLinkedConversationPreview(entry));
}

function isTerminalTurnStatus(value) {
  const text = String(value || '').trim().toLowerCase();
  return text === 'completed'
    || text === 'succeeded'
    || text === 'success'
    || text === 'done'
    || text === 'failed'
    || text === 'error'
    || text === 'canceled'
    || text === 'cancelled';
}

function openLinkedConversation(step = {}) {
  const id = linkedConversationId(step);
  if (!id) return;
  openLinkedConversationWindow(id);
}

function openElicitationReview(step = {}) {
  const conversationId = currentConversationId();
  openElicitationDialog({
    elicitationId: step?.elicitationId,
    requestedSchema: step?.requestedSchema,
    deadline: step?.deadline,
    message: step?.message,
    callbackURL: step?.callbackURL,
    conversationId,
    turnId: step?.turnId,
    status: step?.status,
    url: step?.url,
    mode: step?.mode
  }, conversationId);
}

function paginate(total, visible, offset) {
  const effectiveVisible = visible === 'all' ? total : visible;
  if (total <= effectiveVisible) {
    return { total, start: 0, end: total, maxOffset: 0, anchoredLatest: true };
  }
  const maxOffset = Math.max(0, total - effectiveVisible);
  const anchoredLatest = offset == null;
  const safeOffset = anchoredLatest
    ? maxOffset
    : Math.min(Math.max(0, offset), maxOffset);
  return {
    total,
    start: safeOffset,
    end: Math.min(total, safeOffset + effectiveVisible),
    maxOffset,
    anchoredLatest
  };
}

function isPresentableGroup(group = {}) {
  const hasModel = !!group?.modelStep;
  const preambleText = String(group?.narrationContent || '').trim();
  const finalText = String(group?.finalContent || '').trim();
  const errorText = String(group?.errorMessage || group?.modelStep?.errorMessage || '').trim();
  const toolCount = Array.isArray(group?.toolSteps) ? group.toolSteps.length : 0;
  const plannedCount = Array.isArray(group?.toolCallsPlanned) ? group.toolCallsPlanned.length : 0;
  const groupKind = String(group?.groupKind || '').trim().toLowerCase();
  const isFinal = !!group?.modelStep && String(group?.modelStep?.reason || '').toLowerCase() === 'final_response';
  return isFinal
    || hasModel
    || groupKind === 'intake'
    || toolCount > 0
    || plannedCount > 0
    || preambleText !== ''
    || finalText !== ''
    || errorText !== '';
}

export function buildSyntheticModelGroup({ data = {}, message = {}, context = null, visibleText = '' } = {}) {
  const text = String(visibleText || '').trim();
  const errorText = String(data?.errorMessage || message?.errorMessage || '').trim();
  if (!text && !errorText && !isActiveStatus(data?.status || message?.status)) return null;
  const modelLabel = resolveIterationModelLabel(context);
  const status = String(data?.status || message?.turnStatus || message?.status || (text ? 'completed' : 'running')).trim();
  const isFailed = isErrorStatus(status);
  const finalResponse = text !== '' && !isActiveStatus(status) && !isFailed;
  const content = finalResponse ? text : '';
  const narrationContent = finalResponse ? '' : text;
  return {
    id: `synthetic:${String(message?.id || data?.turnId || 'iteration').trim() || 'iteration'}`,
    title: modelLabel || 'model',
    fullTitle: modelLabel || 'model',
    narrationContent,
    modelStep: {
      id: `synthetic-model:${String(message?.id || data?.turnId || 'iteration').trim() || 'iteration'}`,
      kind: 'model',
      reason: finalResponse ? 'final_response' : 'thinking',
      provider: '',
      model: modelLabel || 'model',
      status,
      errorMessage: errorText
    },
    toolSteps: [],
    detailStep: {
      id: `synthetic-model:${String(message?.id || data?.turnId || 'iteration').trim() || 'iteration'}`,
      kind: 'model',
      reason: finalResponse ? 'final_response' : 'thinking',
      provider: '',
      model: modelLabel || 'model',
      status,
      errorMessage: errorText
    },
    status,
    errorMessage: errorText,
    finalResponse,
    finalContent: content,
    elapsed: '',
    stepCount: 1
  };
}

export function phaseBadgeLabel(group = {}) {
  const modelStep = group?.modelStep || null;
  if (modelStep) return executionRoleLabel({ ...group, ...modelStep, groupKind: group?.groupKind, mode: group?.mode });
  const firstToolStep = Array.isArray(group?.toolSteps) ? group.toolSteps[0] : null;
  if (firstToolStep) return executionRoleLabel({ ...group, ...firstToolStep, groupKind: group?.groupKind, mode: group?.mode });
  return executionRoleLabel(group);
}

export function resolveIterationStatusDetail(data = {}) {
  const errorText = String(data?.errorMessage || data?.response?.errorMessage || '').trim();
  if (errorText) return errorText;
  const status = String(data?.status || '').trim().toLowerCase();
  if (status === 'canceled' || status === 'cancelled') return 'Canceled';
  if (status === 'terminated') return 'Terminated';
  return '';
}

export function resolveTerminalFailureMessage(errorMessage = '', fallbackMessage = 'I couldn’t complete this request. You can review the details and retry.') {
  const text = String(errorMessage || '').trim();
  if (/api key is required/i.test(text)) return 'The selected model has no API key configured. Choose a configured model or add its provider API key, then try again.';
  if (/^load template "/i.test(text)) return 'The selected output template could not be loaded.';
  if (resolveMCPLinkRequired(text)) {
    return 'A required connection needs authorization before this request can continue.';
  }
  const match = text.match(/requested tool bundles resolved zero tool definitions:\s*([^\n]+)/i);
  if (match) {
    const bundles = String(match[1] || '').trim();
    return `Required tools are unavailable${bundles ? ` (${bundles})` : ''}. Check the configured connection or authorization, then retry.`;
  }
  return fallbackMessage;
}

export function resolveMCPLinkRequired(errorMessage = '') {
  const text = String(errorMessage || '').trim();
  if (!/\bmcp_oauth_link_required\b/i.test(text)) return null;
  const serverMatch = text.match(/\bserver=(?:"([^"]+)"|'([^']+)'|([^\s,;]+))/i);
  const server = String(serverMatch?.[1] || serverMatch?.[2] || serverMatch?.[3] || '').trim();
  return server ? { server } : null;
}

function lastPresentableGroupIndex(groups = []) {
  const list = Array.isArray(groups) ? groups : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (isPresentableGroup(list[index])) return index;
  }
  return Math.max(0, list.length - 1);
}

function currentConversationId() {
  if (typeof window === 'undefined') return '';
  const match = String(window.location?.pathname || '').match(/\/conversation\/([^/?#]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

export function stripSuppressedForgeReports(content = '', reportIds = []) {
  const suppressed = new Set((Array.isArray(reportIds) ? reportIds : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean));
  if (suppressed.size === 0) return String(content || '');
  return String(content || '').replace(/```(forge-report|forge-data)\s*([\s\S]*?)```/gi, (full, kind, body) => {
    try {
      const payload = JSON.parse(String(body || '').trim());
      const id = String(kind.toLowerCase() === 'forge-data' ? payload?.reportRef : payload?.id || '').trim();
      return id && suppressed.has(id) ? '' : full;
    } catch (_) {
      return full;
    }
  }).trim();
}

export function filterSuppressedRenderedReports(renderedContent = null, reportIds = []) {
  if (!renderedContent || typeof renderedContent !== 'object') return renderedContent;
  const suppressed = new Set((Array.isArray(reportIds) ? reportIds : [])
    .map((value) => String(value || '').trim())
    .filter(Boolean));
  if (suppressed.size === 0 || !Array.isArray(renderedContent.reports)) return renderedContent;
  return {
    ...renderedContent,
    reports: renderedContent.reports.filter((report) => !suppressed.has(String(report?.id || '').trim())),
  };
}

function iterationDebugEnabled() {
  if (isStreamDebugEnabled()) return true;
  if (typeof window === 'undefined') return false;
  try {
    const raw = String(window.localStorage?.getItem('agently.debugIterationCollapse') || '').trim().toLowerCase();
    return raw === '1' || raw === 'true' || raw === 'on';
  } catch (_) {
    return false;
  }
}

function logIterationDebug(event, detail = {}) {
  if (!iterationDebugEnabled()) return;
  try {
    // eslint-disable-next-line no-console
    console.log('[iteration-collapse]', {
      event,
      ts: new Date().toISOString(),
      ...detail
    });
  } catch (_) {}
}

function isLinkedConversationActive(status = '') {
  const text = String(status || '').trim().toLowerCase();
  return text === '' || text === 'running' || text === 'thinking' || text === 'processing' || text === 'queued' || text === 'pending' || text === 'in_progress' || text === 'open';
}

function isErrorStatus(value = '') {
  const text = String(value || '').trim().toLowerCase();
  return text === 'failed' || text === 'error' || text === 'terminated';
}

export function collectLinkedConversationStatuses(data = {}, groups = [], linkedStates = []) {
  const statuses = [];
  const seen = new Set();
  const append = (conversationId, status) => {
    const id = String(conversationId || '').trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    statuses.push(String(status || '').trim());
  };
  for (const entry of Array.isArray(data?.linkedConversations) ? data.linkedConversations : []) {
    append(entry?.conversationId || entry?.ConversationId, entry?.status || entry?.Status);
  }
  for (const group of Array.isArray(groups) ? groups : []) {
    for (const step of Array.isArray(group?.toolSteps) ? group.toolSteps : []) {
      append(step?.linkedConversationId || step?.LinkedConversationId, step?.status || step?.Status);
    }
  }
  for (const step of Array.isArray(data?.toolCalls) ? data.toolCalls : []) {
    append(step?.linkedConversationId || step?.LinkedConversationId, step?.status || step?.Status);
  }
  for (const entry of Array.isArray(linkedStates) ? linkedStates : []) {
    append(entry?.conversationId, entry?.status);
  }
  return statuses;
}

export function resolveIterationDisplayStatus(data = {}, groups = [], linkedStatuses = []) {
  const groupList = Array.isArray(groups) ? groups : [];
  const linkedList = Array.isArray(linkedStatuses) ? linkedStatuses : [];
  const dataStatus = String(data?.status || '').trim();
  const normalizedDataStatus = dataStatus.toLowerCase();
  const lifecycleSteps = groupList
    .filter((group) => String(group?.groupKind || '').trim().toLowerCase() === 'lifecycle')
    .flatMap((group) => Array.isArray(group?.toolSteps) ? group.toolSteps : []);
  const terminalLifecycleStep = [...lifecycleSteps].reverse().find((step) => {
    const reason = String(step?.reason || step?.toolName || '').trim().toLowerCase();
    return reason === 'turn_completed'
      || reason === 'turn_failed'
      || reason === 'turn_canceled'
      || reason === 'turn_cancelled';
  });
  if (terminalLifecycleStep) {
    const reason = String(terminalLifecycleStep?.reason || terminalLifecycleStep?.toolName || '').trim().toLowerCase();
    if (reason === 'turn_failed') return 'failed';
    if (reason === 'turn_canceled' || reason === 'turn_cancelled') return 'canceled';
    return 'completed';
  }
  const hasStartedLifecycle = lifecycleSteps.some((step) => {
    const reason = String(step?.reason || step?.toolName || '').trim().toLowerCase();
    return reason === 'turn_started';
  });
  if (hasStartedLifecycle) {
    return 'running';
  }
  if (isTerminalTurnStatus(normalizedDataStatus)) {
    return normalizedDataStatus === 'success' || normalizedDataStatus === 'succeeded' || normalizedDataStatus === 'done'
      ? 'completed'
      : normalizedDataStatus === 'cancelled'
        ? 'canceled'
        : normalizedDataStatus;
  }
  if (linkedList.some((status) => isLinkedConversationActive(status))) {
    return 'running';
  }
  if (groupList.some((group) => (
    isActiveStatus(group?.status)
    || isActiveStatus(group?.modelStep?.status)
    || (Array.isArray(group?.toolSteps) && group.toolSteps.some((step) => isActiveStatus(step?.status)))
  ))) {
    return 'running';
  }
  if (isErrorStatus(normalizedDataStatus)) {
    return normalizedDataStatus;
  }
  if (groupList.some((group) => (
    isErrorStatus(group?.status)
    || isErrorStatus(group?.modelStep?.status)
    || (Array.isArray(group?.toolSteps) && group.toolSteps.some((step) => isErrorStatus(step?.status)))
  )) || linkedList.some((status) => isErrorStatus(status))) {
    return 'failed';
  }
  if (normalizedDataStatus) {
    return normalizedDataStatus;
  }
  const completedGroup = groupList.some((group) => (
    !isActiveStatus(group?.status)
    && !isErrorStatus(group?.status)
    && (String(group?.status || '').trim() !== ''
      || String(group?.modelStep?.status || '').trim() !== ''
      || (Array.isArray(group?.toolSteps) && group.toolSteps.some((step) => String(step?.status || '').trim() !== '')))
  ));
  if (completedGroup || linkedList.some((status) => String(status || '').trim() !== '')) {
    return 'completed';
  }
  return '';
}

export function isIterationActive(data = {}, groups = [], linkedStatuses = []) {
  return isActiveStatus(resolveIterationDisplayStatus(data, groups, linkedStatuses));
}

export function resolveIterationElapsedAnchor(data = {}, groups = [], linkedConversationStates = [], message = {}, isActive = false) {
  const turnStartedAt = parseTimestamp(data?.turnStartedAt || '');
  const allSteps = (Array.isArray(groups) ? groups : []).flatMap((group) => [
    ...(group?.modelStep ? [group.modelStep] : []),
    ...(Array.isArray(group?.toolSteps) ? group.toolSteps : [])
  ]);
  const latestPreambleStartedAt = latestStartedAt([
    data?.narration,
    ...(Array.isArray(data?.narrations) ? data.narrations : []),
    data?.response
  ]);
  const streamStartedAt = parseTimestamp(data?.streamCreatedAt || '');
  if (!isActive) {
    return turnStartedAt
      || earliestStartedAt(allSteps)
      || earliestStartedAt(linkedConversationStates)
      || streamStartedAt
      || latestPreambleStartedAt
      || parseTimestamp(data?.startedAt || data?.StartedAt || '')
      || parseTimestamp(message?.createdAt)
      || 0;
  }
  return turnStartedAt
    || parseTimestamp(data?.startedAt || data?.StartedAt || '')
    || streamStartedAt
    || parseTimestamp(message?.createdAt)
    || earliestStartedAt(allSteps)
    || earliestStartedAt(linkedConversationStates)
    || latestPreambleStartedAt
    || 0;
}

export function shouldAutoScrollExecutionGroups({ collapsed = false, isActiveIteration = false, iterationDisplayStatus = '' } = {}) {
  if (collapsed) return false;
  if (!isActiveIteration) return false;
  if (isTerminalTurnStatus(iterationDisplayStatus)) return false;
  return true;
}

export function buildIterationDataFromCanonicalRow(canonicalRow = null, message = {}) {
  if (!canonicalRow || String(canonicalRow?.kind || '').trim().toLowerCase() !== 'iteration') {
    return message?._iterationData || {};
  }
  const rounds = Array.isArray(canonicalRow?.rounds) ? canonicalRow.rounds : [];
  const canonicalElicitations = Array.isArray(canonicalRow?.elicitations)
    ? canonicalRow.elicitations.filter((item) => item && typeof item === 'object')
    : [];
  const canonicalElicitation = canonicalRow?.elicitation && typeof canonicalRow.elicitation === 'object'
    ? canonicalRow.elicitation
    : (canonicalElicitations[0] || null);
  const elicitations = canonicalElicitations.length > 0
    ? canonicalElicitations
    : (Array.isArray(message?._iterationData?.elicitations) && message._iterationData.elicitations.length > 0
      ? message._iterationData.elicitations
      : (canonicalElicitation ? [canonicalElicitation] : []));
  const executionGroups = rounds.map((round) => ({
    pageId: round?.pageId || round?.renderKey || '',
    assistantMessageId: (Array.isArray(round?.modelSteps) ? round.modelSteps[0]?.assistantMessageId : '') || '',
    iteration: Number(round?.iteration || 0) || 0,
    phase: round?.phase || '',
    narration: round?.narration || '',
    content: round?.content || '',
    renderedContent: round?.renderedContent || null,
    status: round?.status || '',
    finalResponse: !!round?.finalResponse,
    executionRole: (Array.isArray(round?.modelSteps) ? round.modelSteps[0]?.executionRole : '') || round?.executionRole || '',
    modelSteps: Array.isArray(round?.modelSteps) ? round.modelSteps : [],
    toolSteps: Array.isArray(round?.toolCalls) ? round.toolCalls : [],
    toolCallsPlanned: Array.isArray(round?.toolCallsPlanned) ? round.toolCallsPlanned : [],
  }));
  const firstNarration = rounds.map((round) => String(round?.narration || '').trim()).find(Boolean) || '';
  const finalRound = [...rounds].reverse().find((round) => String(round?.content || '').trim()) || null;
  const finalContent = String(finalRound?.content || canonicalRow?.assistantFinal?.content || '').trim();
  const finalRenderedContent = finalRound?.renderedContent || canonicalRow?.assistantFinal?.renderedContent || null;
  return {
    ...(message?._iterationData || {}),
    connectionProfile: canonicalRow?.connectionProfile,
    hostEffectsAllowed: canonicalRow?.hostEffectsAllowed,
    turnId: canonicalRow?.turnId || message?._iterationData?.turnId || '',
    status: canonicalRow?.lifecycle || message?._iterationData?.status || '',
    errorMessage: canonicalRow?.errorMessage || message?._iterationData?.errorMessage || '',
    turnStartedAt: canonicalRow?.turnStartedAt || '',
    narration: firstNarration ? { content: firstNarration } : (message?._iterationData?.narration || null),
    elicitation: canonicalElicitation || message?._iterationData?.elicitation || null,
    elicitations,
    elicitationId: canonicalElicitation?.elicitationId || message?._iterationData?.elicitationId || '',
    elicitationStatus: canonicalElicitation?.status || message?._iterationData?.elicitationStatus || '',
    response: {
      ...(message?._iterationData?.response || {}),
      content: finalContent || message?._iterationData?.response?.content || '',
      renderedContent: finalRenderedContent || message?._iterationData?.response?.renderedContent || null,
      status: canonicalRow?.lifecycle || message?._iterationData?.response?.status || '',
      elicitation: canonicalElicitation || message?._iterationData?.response?.elicitation || null,
      elicitations,
      elicitationId: canonicalElicitation?.elicitationId || message?._iterationData?.response?.elicitationId || '',
      elicitationStatus: canonicalElicitation?.status || message?._iterationData?.response?.elicitationStatus || '',
    },
    executionGroups,
    linkedConversations: Array.isArray(canonicalRow?.linkedConversations) ? canonicalRow.linkedConversations : (message?._iterationData?.linkedConversations || []),
    isLatestIteration: !!canonicalRow?.isStreaming,
  };
}

export function resolveCanonicalDetailStep(canonicalRow = null, step = {}) {
  if (!canonicalRow || !step || typeof step !== 'object') return step;
  const rounds = Array.isArray(canonicalRow?.rounds) ? canonicalRow.rounds : [];
  const targetKind = String(step?.kind || '').trim().toLowerCase();
  const targetIds = new Set(
    [
      step?.modelCallId,
      step?.assistantMessageId,
      step?.toolCallId,
      step?.toolMessageId,
      step?.id
    ]
      .map((value) => String(value || '').trim())
      .filter(Boolean)
  );
  if (!targetKind || targetIds.size === 0) return step;
  for (const round of rounds) {
    if (targetKind === 'model') {
      for (const modelStep of Array.isArray(round?.modelSteps) ? round.modelSteps : []) {
        const candidateIds = [
          modelStep?.modelCallId,
          modelStep?.assistantMessageId,
          modelStep?.renderKey,
          modelStep?.id
        ]
          .map((value) => String(value || '').trim())
          .filter(Boolean);
        if (candidateIds.some((candidateId) => targetIds.has(candidateId))) {
          return {
            ...step,
            modelCallId: modelStep?.modelCallId || step?.modelCallId || '',
            assistantMessageId: modelStep?.assistantMessageId || step?.assistantMessageId || '',
            parentMessageId: modelStep?.parentMessageId || step?.parentMessageId || '',
            requestPayloadId: modelStep?.requestPayloadId || step?.requestPayloadId || '',
            responsePayloadId: modelStep?.responsePayloadId || step?.responsePayloadId || '',
            providerRequestPayloadId: modelStep?.providerRequestPayloadId || step?.providerRequestPayloadId || '',
            providerResponsePayloadId: modelStep?.providerResponsePayloadId || step?.providerResponsePayloadId || '',
            streamPayloadId: modelStep?.streamPayloadId || step?.streamPayloadId || '',
            requestPayload: modelStep?.requestPayload ?? step?.requestPayload ?? null,
            responsePayload: modelStep?.responsePayload ?? step?.responsePayload ?? null,
            providerRequestPayload: modelStep?.providerRequestPayload ?? step?.providerRequestPayload ?? null,
            providerResponsePayload: modelStep?.providerResponsePayload ?? step?.providerResponsePayload ?? null,
            streamPayload: modelStep?.streamPayload ?? step?.streamPayload ?? null,
          };
        }
      }
      continue;
    }
    for (const toolStep of Array.isArray(round?.toolCalls) ? round.toolCalls : []) {
      const candidateIds = [
        toolStep?.toolCallId,
        toolStep?.toolMessageId,
        toolStep?.renderKey,
        toolStep?.id
      ]
        .map((value) => String(value || '').trim())
        .filter(Boolean);
      if (candidateIds.some((candidateId) => targetIds.has(candidateId))) {
        return {
          ...step,
          toolCallId: toolStep?.toolCallId || step?.toolCallId || '',
          toolMessageId: toolStep?.toolMessageId || step?.toolMessageId || '',
          parentMessageId: toolStep?.parentMessageId || step?.parentMessageId || '',
          requestPayloadId: toolStep?.requestPayloadId || step?.requestPayloadId || '',
          responsePayloadId: toolStep?.responsePayloadId || step?.responsePayloadId || '',
          requestPayload: toolStep?.requestPayload ?? step?.requestPayload ?? null,
          responsePayload: toolStep?.responsePayload ?? step?.responsePayload ?? null,
          linkedConversationId: toolStep?.linkedConversationId || step?.linkedConversationId || '',
          linkedConversationAgentId: toolStep?.linkedConversationAgentId || step?.linkedConversationAgentId || '',
          linkedConversationTitle: toolStep?.linkedConversationTitle || step?.linkedConversationTitle || '',
        };
      }
    }
  }
  return step;
}

function NativeIterationBlock({ message, canonicalRow = null, conversationId = '', progress = null, context, showToolFeedDetail = true, suppressBubble = false, retryPrompt = '', attachment = null }) {
  const { showDetail } = useContext(DetailContext);
  const { developerMode = false, showIntakeDetails = false, toolFeedDock = 'inline', presentation, inlineQuestionConversationId } = useContext(ConversationViewContext);
  const workspaceStyle = useWorkspaceStyle();
  const stateIcons = presentation === 'document' && usesSharedDesignSystem(workspaceStyle?.state);
  const stepStatusIcon = (status, fallback) => {
    if (!stateIcons) return fallback;
    const tone = statusTone(status);
    return <SharedIcon name={tone === 'success' ? 'lucide:check'
      : tone === 'error' || tone === 'warning' ? 'lucide:circle-alert'
        : tone === 'running' ? 'lucide:loader-circle' : 'lucide:circle'}
      className={tone === 'running' ? 'app-run-progress-spinner' : undefined} aria-hidden="true"/>;
  };
  const executionDetailsId = React.useId();
  const ReviewRequestButton = presentation === 'document' ? SharedButton : Button;
  const data = buildIterationDataFromCanonicalRow(canonicalRow, message);
  const iterationConversationId = String(conversationId || canonicalRow?.conversationId || data?.conversationId || message?.conversationId || '').trim() || currentConversationId();
  const [activeFeeds, setActiveFeeds] = useState(getActiveFeeds);
  useEffect(() => onFeedChange((next) => setActiveFeeds(Array.isArray(next) ? next : [])), []);
  const suppressedReportIds = useMemo(() => {
    const turnId = String(data?.turnId || canonicalRow?.turnId || '').trim();
    return (Array.isArray(activeFeeds) ? activeFeeds : [])
      .filter((feed) => {
        const feedConversationId = String(feed?.conversationId || '').trim();
        const feedTurnId = String(feed?.turnId || '').trim();
        return (!iterationConversationId || !feedConversationId || feedConversationId === iterationConversationId)
          && (!turnId || !feedTurnId || feedTurnId === turnId);
      })
      .flatMap((feed) => Array.isArray(feed?.presentation?.suppressReportIds) ? feed.presentation.suppressReportIds : [])
      .map((value) => String(value || '').trim())
      .filter((value, index, values) => value && values.indexOf(value) === index);
  }, [activeFeeds, canonicalRow?.turnId, data?.turnId, iterationConversationId]);
  const toolCalls = Array.isArray(data.toolCalls) ? data.toolCalls : [];
  const displayToolCalls = useMemo(
    () => (Array.isArray(toolCalls) ? [...toolCalls] : []),
    [toolCalls]
  );
  const isLatestIteration = !!data?.isLatestIteration;
  const [now, setNow] = useState(Date.now());
  const [isElicitationOpen, setIsElicitationOpen] = useState(false);
  const [linkedConversationStates, setLinkedConversationStates] = useState([]);
  const [expandedLinkedIds, setExpandedLinkedIds] = useState({});
  const [linkedSectionExpanded, setLinkedSectionExpanded] = useState(false);
  const [mcpConnectError, setMCPConnectError] = useState('');
  const [mcpConnectPending, setMCPConnectPending] = useState(false);
  const [mcpConnectionReady, setMCPConnectionReady] = useState(false);
  const linkedConversationStatesRef = useRef([]);
  const groupsRef = useRef(null);
  linkedConversationStatesRef.current = linkedConversationStates;

  const stepKey = (step) => {
    const explicitID = String(step?.id || '').trim();
    if (explicitID) return explicitID;
    return [
      String(step?.kind || ''),
      normalizeToolName(step?.toolName),
      String(step?.requestPayloadId || ''),
      String(step?.responsePayloadId || ''),
      String(step?.providerRequestPayloadId || ''),
      String(step?.providerResponsePayloadId || ''),
      String(step?.streamPayloadId || '')
    ].join('::');
  };

  const allGroupEntries = useMemo(() => {
    const canonicalGroups = Array.isArray(data.executionGroups) ? data.executionGroups : [];
    let groups = canonicalGroups.length > 0
      ? mapCanonicalExecutionGroups(canonicalGroups)
      : mapFallbackExecutionGroups(data);
    const responseContent = String(data?.response?.content || '').trim();
    const hasExplicitFinalGroup = groups.some((group) => {
      const finalText = String(group?.finalContent || '').trim();
      return !!group?.finalResponse && finalText !== '';
    });
    if (responseContent && groups.length > 0 && !hasExplicitFinalGroup) {
      const lastIndex = groups.length - 1;
      const last = groups[lastIndex] || {};
      groups = groups.slice();
      groups[lastIndex] = {
        ...last,
        finalResponse: true,
        finalContent: responseContent,
        status: String(last?.status || data?.status || 'completed').trim() || 'completed'
      };
    }
    // Inject elicitations as steps in the last group so they appear in execution details.
    const rawElicitations = Array.isArray(message?.elicitations) && message.elicitations.length > 0
      ? message.elicitations
      : (Array.isArray(data?.elicitations) && data.elicitations.length > 0
        ? data.elicitations
        : (Array.isArray(data?.response?.elicitations) && data.response.elicitations.length > 0
          ? data.response.elicitations
          : []));
    const fallbackElicitation = message?.elicitation || data?.elicitation || data?.response?.elicitation;
    const fallbackElicitationId = String(message?.elicitationId || data?.elicitationId || data?.response?.elicitationId || data?.response?.elicitation?.elicitationId || '').trim();
    const elicitationItems = rawElicitations.length > 0
      ? rawElicitations
      : (fallbackElicitation && fallbackElicitationId ? [{ ...fallbackElicitation, elicitationId: fallbackElicitationId }] : []);
    if (elicitationItems.length > 0 && groups.length === 0) {
      groups = [{
        id: `elicitation-group:${String(data?.turnId || message?.turnId || 'turn').trim() || 'turn'}`,
        groupKind: 'tool',
        title: 'Needs input',
        fullTitle: 'Needs input',
        narrationContent: '',
        modelStep: null,
        toolSteps: [],
        detailStep: null,
        status: String(data?.status || message?.status || 'pending').trim() || 'pending',
        errorMessage: '',
        finalResponse: false,
        finalContent: '',
        elapsed: '',
        stepCount: 0
      }];
    }
    if (elicitationItems.length > 0 && groups.length > 0) {
      const last = groups[groups.length - 1];
      const existingToolSteps = Array.isArray(last.toolSteps) ? last.toolSteps : [];
      const terminalLifecycleSteps = existingToolSteps.filter((step) => {
        const kind = String(step?.kind || '').trim().toLowerCase();
        const reason = String(step?.reason || step?.toolName || '').trim().toLowerCase();
        return kind === 'turn' && (reason === 'turn_completed' || reason === 'turn_failed' || reason === 'turn_canceled' || reason === 'turn_cancelled');
      });
      const nonTerminalSteps = existingToolSteps.filter((step) => !terminalLifecycleSteps.includes(step));
      const existingElicitationIds = new Set(nonTerminalSteps
        .filter((step) => String(step?.kind || '').trim().toLowerCase() === 'elicitation')
        .map((step) => String(step?.elicitationId || '').trim())
        .filter(Boolean));
      const elicitationSteps = [];
      for (const elic of elicitationItems) {
        const elicId = String(elic?.elicitationId || elic?.ElicitationId || '').trim();
        if (!elicId || existingElicitationIds.has(elicId)) continue;
        existingElicitationIds.add(elicId);
        const elicStatus = normalizeElicitationStatus(
          elic?.status
          || elic?.elicitationStatus
          || message?.elicitationStatus
          || data?.elicitationStatus
          || data?.response?.elicitationStatus
          || message?.status
          || data?.response?.status
          || data?.status
        ) || 'pending';
        elicitationSteps.push({
          id: `elicitation:${elicId}`,
          elicitationId: elicId,
          kind: 'elicitation',
          reason: 'elicitation',
          toolName: elicitationStepLabel(elicStatus),
          message: elic?.message || '',
          status: elicStatus,
          startedAt: message?.createdAt || '',
          completedAt: '',
          latencyMs: null,
          requestedSchema: elic?.requestedSchema || null,
          deadline: elic?.deadline || null,
          callbackURL: elic?.callbackUrl || elic?.callbackURL || '',
          conversationId: String(elic?.conversationId || message?.conversationId || data?.conversationId || '').trim(),
          turnId: String(elic?.turnId || message?.turnId || data?.turnId || '').trim(),
          url: elic?.url || '',
          mode: elic?.mode || ''
        });
      }
      if (elicitationSteps.length > 0) {
        groups[groups.length - 1] = {
          ...last,
          toolSteps: [...nonTerminalSteps, ...elicitationSteps, ...terminalLifecycleSteps],
          stepCount: Number(last.stepCount || 0) + elicitationSteps.length
        };
      }
    }
    return groups;
  }, [data, message?.elicitation, message?.elicitationId, message?.elicitations, message?.status, message?.createdAt, data?.elicitation, data?.elicitationId, data?.elicitations, data?.response?.elicitation, data?.response?.elicitationId, data?.response?.elicitations, data?.response?.status]);
  const includeExecutionGroup = (group) => {
    const groupKind = String(group?.groupKind || '').trim().toLowerCase();
    if (groupKind === 'intake' && !showIntakeDetails && !developerMode) return false;
    return isPresentableGroup(group);
  };

  const visiblePreambleText = useMemo(() => resolveIterationBubbleContent({
    visibleGroups: allGroupEntries.filter((group) => includeExecutionGroup(group)),
    iterationContent: message?.content,
    responseContent: data?.response?.content,
    narrationContent: data?.narration?.content,
    streamContent: data?.streamContent,
    errorMessage: data?.errorMessage
  }), [allGroupEntries, data?.errorMessage, data?.narration?.content, data?.response?.content, data?.streamContent, includeExecutionGroup, message?.content]);
  const displayGroupEntries = useMemo(
    () => {
      const presentable = allGroupEntries.filter((group) => includeExecutionGroup(group));
      if (presentable.length > 0) return presentable;
      const synthetic = buildSyntheticModelGroup({ data, message, context, visibleText: visiblePreambleText });
      return synthetic ? [synthetic] : [];
    },
    [allGroupEntries, context, data, message, visiblePreambleText, includeExecutionGroup]
  );
  const historyScope = `${iterationConversationId}:${data?.turnId || message?.id || ''}`;
  const recordedHistory = useRef({scope: '', groups: []});
  const historyScopeChanged = recordedHistory.current.scope !== historyScope;
  if (historyScopeChanged) recordedHistory.current = {scope: historyScope, groups: []};
  const hasRecordedGroups = allGroupEntries.some(includeExecutionGroup);
  if (presentation === 'document' && hasRecordedGroups) recordedHistory.current.groups = displayGroupEntries;
  const executionGroupEntries = presentation === 'document' && !hasRecordedGroups && isTerminalTurnStatus(data?.status)
    ? recordedHistory.current.groups.filter(includeExecutionGroup) : displayGroupEntries;

  const linkedConversationIds = useMemo(() => {
    const ids = [];
    const seen = new Set();
    for (const entry of Array.isArray(data?.linkedConversations) ? data.linkedConversations : []) {
      const id = String(entry?.conversationId || entry?.ConversationId || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    for (const group of allGroupEntries) {
      for (const step of Array.isArray(group?.toolSteps) ? group.toolSteps : []) {
        const id = linkedConversationId(step);
        if (!id || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
    }
    return ids;
  }, [allGroupEntries]);
  const linkedConversationIdsKey = useMemo(
    () => linkedConversationIds.join('|'),
    [linkedConversationIds]
  );
  const linkedStatusValues = useMemo(
    () => collectLinkedConversationStatuses(data, allGroupEntries, linkedConversationStates),
    [allGroupEntries, data, linkedConversationStates]
  );
  const isActiveIteration = useMemo(
    () => isIterationActive(data, allGroupEntries, linkedStatusValues),
    [allGroupEntries, data, linkedStatusValues]
  );
  const useLiveWallClock = isLatestIteration && isActiveIteration;
  const inlineQuestionScope = presentation === 'document' && inlineQuestionConversationId === iterationConversationId;
  const questionItems = [data?.elicitation, ...(data?.elicitations || []), ...allGroupEntries.flatMap(group => group.toolSteps || []).filter(step => step.kind === 'elicitation')];
  const awaitingQuestion = inlineQuestionScope && questionItems.some(item => isInlineQuestion({...item, conversationId:iterationConversationId}, inlineQuestionConversationId));
  const hasExecutionElicitation = useMemo(
    () => hasAnyElicitationStep(allGroupEntries, step => inlineQuestionScope && isOrdinaryQuestion(step)),
    [allGroupEntries, inlineQuestionScope]
  );

  const iterationDisplayStatus = useMemo(
    () => resolveIterationDisplayStatus(data, allGroupEntries, linkedStatusValues),
    [allGroupEntries, data, linkedStatusValues]
  );
  const [collapsed, setCollapsed] = useState(() => !hasExecutionElicitation && (presentation === 'document' || !(isLatestIteration && isActiveIteration)));
  const lastProgress = useRef(progress);
  const observedCompletion = useRef(null);
  if (historyScopeChanged) {lastProgress.current = progress; observedCompletion.current = null;}
  if (progress) lastProgress.current = progress;
  const completedProgress = presentation === 'document' && (lastProgress.current || executionGroupEntries.length > 0)
    && isTerminalTurnStatus(canonicalRow?.lifecycle || iterationDisplayStatus);
  if (completedProgress && lastProgress.current && observedCompletion.current === null) observedCompletion.current = Date.now();
  const showExecutionDetails = presentation === 'document' ? executionGroupEntries.length > 0 || !!lastProgress.current : developerMode;
  const canInspect = developerMode || presentation !== 'document';
  const prevLatestRef = useRef(isLatestIteration);
  const prevActiveRef = useRef(isActiveIteration);

  // Shared turn start time — used by both the header timer and individual step timers.
  const turnStartedAt = useMemo(() => {
    return resolveIterationElapsedAnchor(data, allGroupEntries, linkedConversationStates, message, isActiveIteration);
  }, [allGroupEntries, linkedConversationStates, data, message, isActiveIteration]);

  const elapsedLabel = useMemo(() => {
    const sourceSteps = allGroupEntries.flatMap((group) => [
      ...(group?.modelStep ? [group.modelStep] : []),
      ...(Array.isArray(group?.toolSteps) ? group.toolSteps : [])
    ]);
    const explicit = formatDurationClock(totalLatencyMs(sourceSteps));
    const turnCompletedAt = parseTimestamp(data?.turnCompletedAt || '');
    if (!useLiveWallClock) {
      if (turnStartedAt && turnCompletedAt && turnCompletedAt >= turnStartedAt) {
        return formatDurationClock(turnCompletedAt - turnStartedAt) || explicit;
      }
      return explicit;
    }
    if (!turnStartedAt) return explicit;
    return formatDurationClock(Math.max(0, now - turnStartedAt)) || explicit;
  }, [allGroupEntries, useLiveWallClock, turnStartedAt, data?.turnCompletedAt, now]);

  const activityProgress = presentation === 'document' ? (progress || completedProgress ? React.cloneElement(progress || lastProgress.current || <RunProgressView/>, {
    completed: completedProgress, startedAt: canonicalRow?.turnStartedAt || (progress || lastProgress.current)?.props?.startedAt,
    onToggleDetails: showExecutionDetails ? () => setCollapsed(value => !value) : undefined,
    expanded: !collapsed, controls: executionDetailsId,
    ...(completedProgress ? {durationSeconds: observedCompletion.current && turnStartedAt ? Math.max(0, Math.round((observedCompletion.current - turnStartedAt) / 1000))
      : elapsedLabel ? elapsedLabel.split(':').reduce((total, part) => total * 60 + Number(part), 0) : undefined} : {}),
  }) : null) : progress;

  const linkedConversations = useMemo(() => {
    const seen = new Map();
    const canonicalLinked = Array.isArray(data?.linkedConversations) ? data.linkedConversations : [];
    for (const entry of canonicalLinked) {
      const id = String(entry?.conversationId || entry?.ConversationId || '').trim();
      if (!id) continue;
      if (!seen.has(id)) {
        seen.set(id, {
          linkedConversationId: id,
          conversationId: id,
          linkedConversationAgentId: String(entry?.agentId || entry?.AgentId || '').trim(),
          agentId: String(entry?.agentId || entry?.AgentId || '').trim(),
          linkedConversationTitle: String(entry?.title || entry?.Title || '').trim(),
          title: String(entry?.title || entry?.Title || '').trim(),
          status: String(entry?.status || entry?.Status || '').trim(),
          response: String(entry?.response || entry?.Response || '').trim(),
          createdAt: entry?.createdAt || entry?.CreatedAt || '',
          updatedAt: entry?.updatedAt || entry?.UpdatedAt || '',
        });
      }
    }
    for (const group of allGroupEntries) {
      for (const step of group.toolSteps) {
        const id = linkedConversationId(step);
        if (!id || !canOpenLinkedConversation(step)) continue;
        if (!seen.has(id)) seen.set(id, step);
      }
    }
    for (const step of Array.isArray(data?.toolCalls) ? data.toolCalls : []) {
      const id = linkedConversationId(step);
      if (!id || !canOpenLinkedConversation(step)) continue;
      if (!seen.has(id)) seen.set(id, step);
    }
    return mergeLinkedConversationDisplayStates([...seen.values()], linkedConversationStates);
  }, [allGroupEntries, linkedConversationStates, data?.linkedConversations, data?.toolCalls]);
  const linkedPreviewIds = useMemo(
    () => linkedPreviewTargetIds(linkedConversations, linkedSectionExpanded, expandedLinkedIds),
    [linkedConversations, linkedSectionExpanded, expandedLinkedIds]
  );
  const linkedPreviewIdsKey = useMemo(
    () => linkedPreviewIds.join('|'),
    [linkedPreviewIds]
  );
  const hasActiveLinkedConversation = useMemo(
    () => linkedStatusValues.some((status) => isLinkedConversationActive(status)),
    [linkedStatusValues]
  );

  const iterationAgentLabel = useMemo(
    () => resolveIterationAgentLabel(data, context),
    [context, data]
  );
  const iterationStatusDetail = useMemo(
    () => resolveIterationStatusDetail({ ...data, status: iterationDisplayStatus || data?.status || '' }),
    [data, iterationDisplayStatus]
  );
  const operationalNarrationPreview = isActiveIteration && !(presentation === 'document' && progress) ? plainText(canonicalRow?.operationalNarration) : '';

  const visibleGroups = displayGroupEntries;

  const visibleRenderedText = useMemo(() => resolveIterationBubbleContent({
    visibleGroups,
    iterationContent: message?.content,
    responseContent: data?.response?.content,
    narrationContent: data?.narration?.content,
    streamContent: data?.streamContent,
    errorMessage: data?.errorMessage
  }), [data?.errorMessage, data?.narration?.content, data?.response?.content, data?.streamContent, message?.content, visibleGroups]);
  const currentReportLeadIn = useMemo(() => extractProgressiveReportLeadIn(
    data?.streamContent,
    data?.response?.content,
    message?.content,
    ...visibleGroups.map((group) => group?.finalContent)
  ), [data?.response?.content, data?.streamContent, message?.content, visibleGroups]);
  const reportLeadInRef = useRef('');
  if (currentReportLeadIn) reportLeadInRef.current = currentReportLeadIn;
  const effectiveReportLeadIn = currentReportLeadIn || reportLeadInRef.current;
  const continuousRenderedText = useMemo(() => {
    const rendered = String(visibleRenderedText || '').trim();
    if (!effectiveReportLeadIn) return rendered;
    if (!rendered) return effectiveReportLeadIn;
    if (rendered.includes(effectiveReportLeadIn)) return rendered;
    if (/```forge-(?:report|data)\b/i.test(rendered)) {
      return `${effectiveReportLeadIn}\n\n${rendered}`;
    }
    return rendered;
  }, [effectiveReportLeadIn, visibleRenderedText]);
  const displayContinuousRenderedText = useMemo(
    () => stripSuppressedForgeReports(continuousRenderedText, suppressedReportIds),
    [continuousRenderedText, suppressedReportIds],
  );
  const visibleRenderedContent = useMemo(
    () => resolveVisibleBubbleRenderedContent(
      visibleGroups,
      data?.response?.renderedContent || message?.renderedContent || null,
    ),
    [data?.response?.renderedContent, message?.renderedContent, visibleGroups],
  );
  const displayRenderedContent = useMemo(
    () => filterSuppressedRenderedReports(visibleRenderedContent, suppressedReportIds),
    [visibleRenderedContent, suppressedReportIds],
  );
  const hasPublicTypedPendingReport = Array.isArray(displayRenderedContent?.reports)
    && displayRenderedContent.reports.some(report => report?.status === 'rendering');
  const hasPublicTypedReport = Array.isArray(displayRenderedContent?.reports)
    && displayRenderedContent.reports.some(report => report?.status === 'rendering'
      || report?.status === 'committed' && Array.isArray(report?.source?.blocks) && report.source.blocks.length > 0);


  useEffect(() => {
    logIterationDebug('presentation-state', {
      messageId: message?.id || '',
      turnId: data?.turnId || '',
      iterationDisplayStatus: iterationDisplayStatus || '',
      dataStatus: String(data?.status || '').trim(),
      responseHead: String(data?.response?.content || '').slice(0, 160),
      narrationHead: String(data?.narration?.content || '').slice(0, 160),
      visiblePreambleHead: String(visiblePreambleText || '').slice(0, 160),
      visibleRenderedTextHead: String(visibleRenderedText || '').slice(0, 160),
      displayGroupCount: displayGroupEntries.length,
      displayGroups: displayGroupEntries.map((group) => ({
        id: group?.id,
        title: group?.title,
        groupKind: group?.groupKind,
        phase: group?.phase,
        status: group?.status,
        preambleHead: String(group?.preamble || '').slice(0, 160),
        finalHead: String(group?.finalContent || '').slice(0, 160),
        stepCount: group?.stepCount,
        modelSteps: (Array.isArray(group?.modelSteps) ? group.modelSteps : []).map((step) => ({
          assistantMessageId: step?.assistantMessageId,
          modelCallId: step?.modelCallId,
          provider: step?.provider,
          model: step?.model,
          status: step?.status,
          requestPayloadId: step?.requestPayloadId,
          responsePayloadId: step?.responsePayloadId,
        })),
        toolSteps: (Array.isArray(group?.toolSteps) ? group.toolSteps : []).map((step) => ({
          kind: step?.kind,
          toolName: step?.toolName,
          status: step?.status,
          linkedConversationId: step?.linkedConversationId,
          contentHead: String(step?.content || '').slice(0, 120),
        })),
      })),
    });
  }, [data, displayGroupEntries, iterationDisplayStatus, message?.id, visiblePreambleText, visibleRenderedText]);
  const hasPendingVisibleElicitation = !awaitingQuestion && hasPendingVisibleElicitationPrompt(data);
  const hasPendingExecutionElicitation = useMemo(
    () => hasPendingElicitationStep(visibleGroups, step => inlineQuestionScope && isOrdinaryQuestion(step)),
    [visibleGroups, inlineQuestionScope]
  );
  const summaryContent = String(summaryModeMessageContent(data?.summary)).trim();
  const generatedFiles = Array.isArray(message?.generatedFiles) ? message.generatedFiles : [];
  const normalizedTerminalStatus = String(iterationDisplayStatus || '').trim().toLowerCase();
  const terminalFailed = isErrorStatus(normalizedTerminalStatus);
  const showTerminalNotice = !developerMode && (
    terminalFailed
    || normalizedTerminalStatus === 'canceled'
    || normalizedTerminalStatus === 'cancelled'
  );
  const terminalDetailStep = useMemo(() => {
    const candidates = (Array.isArray(visibleGroups) ? visibleGroups : []).flatMap((group) => [
      ...(Array.isArray(group?.toolSteps) ? group.toolSteps : []),
      ...(Array.isArray(group?.modelSteps) ? group.modelSteps.map((step) => ({ ...step, kind: 'model' })) : []),
    ]);
    return [...candidates].reverse().find((step) => isErrorStatus(step?.status) || String(step?.errorMessage || step?.error || '').trim()) || null;
  }, [visibleGroups]);
  const terminalCategory = normalizedTerminalStatus.startsWith('cancel')
    ? 'Canceled'
    : (normalizedTerminalStatus.includes('timeout') ? 'Timed out' : 'Needs attention');
  const terminalError = data?.errorMessage || message?.errorMessage;
  const retryPromptText = String(retryPrompt || '').trim();
  const canRetry = Boolean(retryPromptText);
  const showFailureBanner = terminalFailed && !mcpConnectionReady;
  const retryGuidance = canRetry ? 'Select Retry to restore your original question without sending it.' : 'Try sending your request again.';
  const terminalFailureMessage = resolveTerminalFailureMessage(terminalError, presentation === 'document' ? retryGuidance : undefined);
  const mcpLinkRequired = resolveMCPLinkRequired(terminalError);

  useEffect(() => {
    const server = mcpLinkRequired?.server;
    if (!server || !pendingMCPAuth(server)) return undefined;
    let active = true;
    client.getMCPAuthStatus(server)
      .then((status) => {
        if (!active || status?.connected !== true) return;
        clearPendingMCPAuth(server);
        setMCPConnectionReady(true);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [mcpLinkRequired?.server]);

  const connectRequiredMCP = async () => {
    if (!mcpLinkRequired?.server || mcpConnectPending) return;
    setMCPConnectError('');
    setMCPConnectPending(true);
    try {
      const result = await beginBrowserMCPAuth(mcpLinkRequired.server, { forceRestart: true });
      if (result?.connected === true) {
        clearPendingMCPAuth(mcpLinkRequired.server);
        setMCPConnectionReady(true);
        setMCPConnectPending(false);
      }
    } catch (_) {
      setMCPConnectPending(false);
      setMCPConnectError('Connection could not be started. Please try again.');
    }
  };

  const prefillRetry = () => {
    if (!canRetry || typeof window === 'undefined') return;
    try {
      window.dispatchEvent(new CustomEvent('forge:composer-prefill', {
        detail: { prompt: retryPromptText, conversationId: iterationConversationId }
      }));
    } catch (_) {}
  };

  const renderGroupRow = (group, groupIndex) => (
    (() => {
      const modelStep = group.modelStep || null;
      const withPricingModel = (toolStep = {}) => ({
        ...toolStep,
        pricingProvider: String(toolStep?.pricingProvider || toolStep?.provider || modelStep?.provider || '').trim(),
        pricingModel: String(toolStep?.pricingModel || toolStep?.model || modelStep?.model || '').trim()
      });
      const renderToolStepNode = (toolStep, nodeKey, depth = 0) => (
        <React.Fragment key={nodeKey}>
          <div className="app-iteration-tool-row">
            <div className="app-iteration-tool-row-main">
              <span className="app-iteration-tool-icon">{stepStatusIcon(toolStep?.status, presentation === 'document' ? <SharedIcon name="lucide:sliders-horizontal"/> : displayItemRowIcon(toolStep))}</span>
              <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-tool-row-title">{displayItemRowTitle(toolStep)}</span>
              {canInspect && toolStepSummaryText(toolStep) ? (
                <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-model-summary">{toolStepSummaryText(toolStep)}</span>
              ) : null}
            </div>
            <div className="app-iteration-tool-row-meta">
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(toolStep?.status)}`}>{statusLabel(toolStep?.status)}</span>
              {latencyLabel(toolStep, now, turnStartedAt, useLiveWallClock) ? (
                <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-group-time">{latencyLabel(toolStep, now, turnStartedAt, useLiveWallClock)}</span>
              ) : null}
              {String(toolStep?.kind || '').toLowerCase() === 'elicitation' ? (
                <ReviewAction appearance={presentation} minimal small className="app-iteration-link" onClick={() => openElicitationReview(toolStep)}>Open review</ReviewAction>
              ) : null}
              {canInspect ? <ReviewAction appearance={presentation} minimal small className="app-iteration-link" onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, withPricingModel(toolStep)))}>Details</ReviewAction> : null}
            </div>
          </div>
          {Array.isArray(toolStep?.childToolSteps) && toolStep.childToolSteps.length > 0 ? (
            <div className={`app-iteration-tool-list app-iteration-tool-list-nested depth-${depth + 1}`}>
              {toolStep.childToolSteps.map((childStep, childIndex) => (
                renderToolStepNode(childStep, `${nodeKey}:child:${childIndex}:${stepKey(childStep)}`, depth + 1)
              ))}
            </div>
          ) : null}
        </React.Fragment>
      );
      const showToolOnlyHeader = !modelStep
        && group.groupKind !== 'lifecycle'
        && (
          String(group?.title || '').trim() !== ''
          || String(phaseBadgeLabel(group) || '').trim() !== ''
        );
      return (
        <div
          className="app-iteration-group"
          key={`${group.id}:${groupIndex}`}
          data-group-id={group.id}
          data-page-id={group.pageId || undefined}
          data-group-kind={group.groupKind}
          data-group-status={group.status || undefined}
          data-model-call-id={modelStep?.modelCallId || undefined}
          data-tool-call-ids={JSON.stringify(group.toolSteps.map((step) => step.toolCallId).filter(Boolean))}
          data-tool-message-ids={JSON.stringify(group.toolSteps.map((step) => step.toolMessageId).filter(Boolean))}
        >
      {modelStep ? (
        <div className="app-iteration-model-row">
          <div className="app-iteration-tool-row-main">
            <span className="app-iteration-model-icon">{stepStatusIcon(modelStep?.status, presentation === 'document' ? <SharedIcon name="lucide:message-square"/> : displayStepIcon({ ...modelStep, kind: 'model' }))}</span>
            <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-model-title">{canInspect ? stepTitle({ ...modelStep, kind: 'model' }) : 'Preparing response'}</span>
            {canInspect && phaseBadgeLabel(group) ? (
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-model-summary">{phaseBadgeLabel(group)}</span>
            ) : null}
            {canInspect && group.title && group.title !== stepTitle({ ...modelStep, kind: 'model' }) ? (
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-model-summary">{group.title}</span>
            ) : null}
          </div>
          <div className="app-iteration-tool-row-meta">
            <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(modelStep?.status)}`}>{statusLabel(modelStep?.status)}</span>
            {latencyLabel(modelStep, now, turnStartedAt, useLiveWallClock) ? (
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-group-time">{latencyLabel(modelStep, now, turnStartedAt, useLiveWallClock)}</span>
            ) : null}
              {canInspect ? <ReviewAction appearance={presentation}
              minimal
              small
              className="app-iteration-link"
              onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, { ...modelStep, kind: 'model' }))}
            >
              Details
            </ReviewAction> : null}
          </div>
        </div>
      ) : null}
      {showToolOnlyHeader ? (
        <div className="app-iteration-model-row">
          <div className="app-iteration-tool-row-main">
            <span className="app-iteration-model-icon">{stepStatusIcon(group?.status, presentation === 'document' ? <SharedIcon name="lucide:sliders-horizontal"/> : phaseBadgeLabel(group) || displayStepIcon({ kind: 'tool' }))}</span>
            <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-model-title">{String(group?.title || '').trim() || 'Execution step'}</span>
          </div>
          <div className="app-iteration-tool-row-meta">
            <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(group?.status)}`}>{statusLabel(group?.status)}</span>
            {String(group?.elapsed || '').trim() ? (
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-group-time">{group.elapsed}</span>
            ) : null}
          </div>
        </div>
      ) : null}
      {group.toolSteps.length > 0 ? (() => {
        const lifecycleTools = group.toolSteps.filter((toolStep) => String(toolStep?.kind || '').toLowerCase() === 'turn');
        const regularTools = group.toolSteps.filter((toolStep) => String(toolStep?.kind || '').toLowerCase() !== 'turn');
        const regularToolTree = buildToolStepTree(regularTools);
        return (
          <div className="app-iteration-tool-list">
            {lifecycleTools.map((toolStep, toolIndex) => (
              <div className="app-iteration-tool-row" key={`${group.id}:lifecycle:${toolIndex}:${stepKey(toolStep)}`}>
                <div className="app-iteration-tool-row-main">
                  <span className="app-iteration-tool-icon">{stepStatusIcon(toolStep?.status, presentation === 'document' ? <SharedIcon name="lucide:sliders-horizontal"/> : displayItemRowIcon(toolStep))}</span>
                  <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-tool-row-title">{displayItemRowTitle(toolStep)}</span>
                  {canInspect && toolStepSummaryText(toolStep) ? (
                    <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-model-summary">{toolStepSummaryText(toolStep)}</span>
                  ) : null}
                </div>
                <div className="app-iteration-tool-row-meta">
                  <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(toolStep?.status)}`}>{statusLabel(toolStep?.status)}</span>
                  {latencyLabel(toolStep, now, turnStartedAt, useLiveWallClock) ? (
                    <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-group-time">{latencyLabel(toolStep, now, turnStartedAt, useLiveWallClock)}</span>
                  ) : null}
                  {String(toolStep?.kind || '').toLowerCase() === 'elicitation' ? (
                    <ReviewAction appearance={presentation} minimal small className="app-iteration-link" onClick={() => openElicitationReview(toolStep)}>Open review</ReviewAction>
                  ) : null}
                  {canInspect ? <ReviewAction appearance={presentation} minimal small className="app-iteration-link" onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, withPricingModel(toolStep)))}>Details</ReviewAction> : null}
                </div>
              </div>
            ))}
            {regularToolTree.map((toolStep, toolIndex) => (
              renderToolStepNode(toolStep, `${group.id}:tool:${toolIndex}:${stepKey(toolStep)}`)
            ))}
          </div>
        );
      })() : null}
        </div>
      );
    })()
  );

  const renderLinkedPreviewGroup = (preview, previewIndex) => {
    const modelStep = preview?.modelStep || null;
    const toolSteps = Array.isArray(preview?.toolSteps) ? preview.toolSteps : [];
    return (
      <div className="app-iteration-group app-iteration-linked-preview-group" key={`${String(preview?.id || previewIndex)}:group`}>
        {modelStep ? (
          <div className="app-iteration-model-row">
            <div className="app-iteration-tool-row-main">
              <span className="app-iteration-model-icon">{stepStatusIcon(modelStep?.status, presentation === 'document' ? <SharedIcon name="lucide:message-square"/> : displayStepIcon({ ...modelStep, kind: 'model' }))}</span>
              <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-model-title">{stepTitle({ ...modelStep, kind: 'model' })}</span>
              {preview?.title && preview.title !== stepTitle({ ...modelStep, kind: 'model' }) ? (
                <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className="app-iteration-model-summary">{preview.title}</span>
              ) : null}
            </div>
            <div className="app-iteration-tool-row-meta">
              <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(modelStep?.status)}`}>{statusLabel(modelStep?.status)}</span>
              <ReviewAction appearance={presentation}
                minimal
                small
                className="app-iteration-link"
                onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, modelStep))}
              >
                Details
              </ReviewAction>
            </div>
          </div>
        ) : null}
        {toolSteps.length > 0 ? (
          <div className="app-iteration-tool-list">
            {toolSteps.map((toolStep, toolIndex) => (
              <div className="app-iteration-tool-row" key={`${String(preview?.id || previewIndex)}:tool:${toolIndex}`}>
                <div className="app-iteration-tool-row-main">
                  <span className="app-iteration-tool-icon">{stepStatusIcon(toolStep?.status, presentation === 'document' ? <SharedIcon name="lucide:sliders-horizontal"/> : displayItemRowIcon(toolStep))}</span>
                  <span {...(presentation === 'document' ? typographyProps('label') : {})} className="app-iteration-tool-row-title">{displayItemRowTitle(toolStep)}</span>
                </div>
                <div className="app-iteration-tool-row-meta">
                  <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(toolStep?.status)}`}>{statusLabel(toolStep?.status)}</span>
                  <ReviewAction appearance={presentation}
                    minimal
                    small
                    className="app-iteration-link"
                    onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, {
                      ...toolStep,
                      pricingProvider: String(toolStep?.pricingProvider || toolStep?.provider || modelStep?.provider || '').trim(),
                      pricingModel: String(toolStep?.pricingModel || toolStep?.model || modelStep?.model || '').trim()
                    }))}
                  >
                    Details
                  </ReviewAction>
                </div>
              </div>
            ))}
          </div>
        ) : null}
        {!modelStep && toolSteps.length === 0 ? (
          <div className="app-iteration-linked-conv-expanded-head">
            <span className="app-iteration-linked-conv-expanded-title-wrap">
              <span className="app-iteration-linked-conv-expanded-icon">{displayStepIcon({ kind: preview?.stepKind })}</span>
              <span className="app-iteration-linked-conv-preview-title">{String(preview?.title || '').trim()}</span>
            </span>
            <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(preview?.status)}`}>{statusLabel(preview?.status)}</span>
          </div>
        ) : null}
        {previewGroupContent(preview) ? (
          <div className="app-iteration-linked-conv-expanded-body">{previewGroupContent(preview)}</div>
        ) : null}
      </div>
    );
  };

  useEffect(() => {
    const parentConversationID = currentConversationId();
    const parentTurnID = String(data?.turnId || '').trim();
    if (!parentConversationID || !parentTurnID || linkedConversationIds.length === 0) {
      setLinkedConversationStates([]);
      return undefined;
    }
    let cancelled = false;
    let timer = null;
    const loadLinkedStatuses = async () => {
      let latestRows = Array.isArray(linkedConversationStatesRef.current) ? linkedConversationStatesRef.current : [];
      try {
        const page = await client.listLinkedConversations({
          parentConversationId: parentConversationID,
          parentTurnId: parentTurnID
        });
        if (cancelled) return;
        const baseRows = Array.isArray(page?.data) ? page.data : [];
        const currentRows = Array.isArray(linkedConversationStatesRef.current) ? linkedConversationStatesRef.current : [];
        const rows = mergeLinkedConversationSummaryRows(currentRows, baseRows);
        latestRows = rows;
        if (cancelled) return;
        if (rows !== currentRows) {
          linkedConversationStatesRef.current = rows;
          setLinkedConversationStates(rows);
        }
        logIterationDebug('linked-status', {
          turnId: parentTurnID,
          messageId: message?.id || '',
          linked: rows.map((entry) => ({
            id: entry?.conversationId || '',
            status: entry?.status || ''
          }))
        });
      } catch (err) {
        if (cancelled) return;
        logIterationDebug('linked-status-error', {
          turnId: parentTurnID,
          messageId: message?.id || '',
          error: String(err?.message || err || '')
        });
      }
      if (!cancelled && shouldPollLinkedConversationSummaries(isLatestIteration && isActiveIteration, latestRows)) {
        timer = window.setTimeout(loadLinkedStatuses, 1500);
      }
    };
    void loadLinkedStatuses();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [data?.turnId, isActiveIteration, isLatestIteration, linkedConversationIdsKey, message?.id]);

  useEffect(() => {
    if (isLatestIteration && isActiveIteration) {
      return undefined;
    }
    const idsToHydrate = linkedPreviewIdsKey.split('|').map((id) => id.trim()).filter(Boolean);
    if (idsToHydrate.length === 0) return undefined;
    let cancelled = false;
    let timer = null;
    const loadLinkedPreview = async () => {
      const rows = await Promise.all(idsToHydrate.map(async (conversationId) => {
        try {
          const [conversation, transcript] = await Promise.all([
            client.getConversation(conversationId).catch(() => null),
            client.getTranscript({
              conversationId,
              includeModelCalls: true,
              includeToolCalls: true
            }, {
              executionGroupLimit: 1,
              executionGroupOffset: 0,
              selectors: {
                Transcript: { limit: 1, orderBy: 'created_at DESC,id DESC' },
                Message: { limit: 8, orderBy: 'created_at DESC,id DESC' },
                ToolMessage: { limit: 10 }
              }
            }).catch(() => null)
          ]);
          const preview = transcript ? sdkSummarizeLinkedConversationTranscript(transcript) : null;
          return {
            conversationId,
            title: String(conversation?.title || '').trim(),
            agentId: String(conversation?.agentId || '').trim(),
            status: String(preview?.status || '').trim(),
            response: String(preview?.response || '').trim(),
            updatedAt: String(preview?.updatedAt || '').trim(),
            previewGroups: Array.isArray(preview?.previewGroups) ? preview.previewGroups : []
          };
        } catch (_) {
          return null;
        }
      }));
      if (cancelled) return;
      const updates = rows.filter(Boolean);
      if (updates.length === 0) return;
      const current = Array.isArray(linkedConversationStatesRef.current) ? linkedConversationStatesRef.current : [];
      const next = mergeLinkedConversationPreviewStates(current, updates);
      if (next !== current) {
        linkedConversationStatesRef.current = next;
        setLinkedConversationStates(next);
      }
      if (!cancelled && hasActiveLinkedPreviewUpdate(updates, next)) {
        timer = window.setTimeout(loadLinkedPreview, 1500);
      }
    };
    void loadLinkedPreview();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [linkedPreviewIdsKey, isLatestIteration, isActiveIteration]);

  useEffect(() => {
    const turnTerminal = isTerminalTurnStatus(iterationDisplayStatus);
    const linkedActive = hasActiveLinkedConversation;
    if (presentation !== 'document' && isLatestIteration && isActiveIteration) {
      logIterationDebug('expand-latest-active', {
        messageId: message?.id || '',
        turnId: data?.turnId || '',
        turnStatus: iterationDisplayStatus || '',
        isLatestIteration,
        isActiveIteration,
        linkedActive,
        linkedConversationStates
      });
      setCollapsed(false);
    } else if (turnTerminal) {
      logIterationDebug('terminal-no-autocollapse', {
        messageId: message?.id || '',
        turnId: data?.turnId || '',
        turnStatus: iterationDisplayStatus || '',
        isLatestIteration,
        isActiveIteration,
        linkedActive,
        linkedConversationStates
      });
    }
    prevLatestRef.current = isLatestIteration;
    prevActiveRef.current = isActiveIteration;
  }, [presentation, iterationDisplayStatus, isActiveIteration, isLatestIteration, linkedConversationStates, hasActiveLinkedConversation, message?.id, data?.turnId]);

  useEffect(() => {
    if (presentation === 'document' || !hasActiveLinkedConversation) return;
    logIterationDebug('expand-linked-active', {
      messageId: message?.id || '',
      turnId: data?.turnId || '',
      turnStatus: iterationDisplayStatus || '',
      isLatestIteration,
      isActiveIteration,
      linkedConversationStates
    });
    setCollapsed(false);
  }, [presentation, hasActiveLinkedConversation, message?.id, data?.turnId, iterationDisplayStatus, isLatestIteration, isActiveIteration, linkedConversationStates]);

  useEffect(() => {
    const lifecycleOnly = displayGroupEntries.length > 0
      && displayGroupEntries.every((group) => String(group?.groupKind || '').trim().toLowerCase() === 'lifecycle');
    if (displayGroupEntries.length === 0 || lifecycleOnly) {
      logIterationDebug('structure-anomaly', {
        messageId: message?.id || '',
        turnId: data?.turnId || '',
        displayGroupCount: displayGroupEntries.length,
        allGroupCount: allGroupEntries.length,
        lifecycleOnly,
        iterationDisplayStatus: iterationDisplayStatus || '',
        dataStatus: String(data?.status || '').trim(),
        messageStatus: String(message?.status || message?.turnStatus || '').trim(),
        visibleRenderedText: visibleRenderedText || '',
        allGroupKinds: allGroupEntries.map((group) => String(group?.groupKind || '').trim()),
        displayGroupKinds: displayGroupEntries.map((group) => String(group?.groupKind || '').trim()),
      });
    }
  }, [allGroupEntries, data?.status, data?.turnId, displayGroupEntries, iterationDisplayStatus, message?.id, message?.status, message?.turnStatus, visibleRenderedText]);

  useEffect(() => {
    if (hasExecutionElicitation) {
      setCollapsed(false);
      return;
    }
    if (presentation !== 'document' && isLatestIteration && isActiveIteration) {
      setCollapsed(false);
    }
  }, [presentation, message?.id, data?.turnId, isActiveIteration, isLatestIteration, hasExecutionElicitation]);

  useEffect(() => {
    if (!useLiveWallClock) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [useLiveWallClock]);

  useEffect(() => {
    setExpandedLinkedIds({});
    setLinkedSectionExpanded(false);
  }, [message?.id, data?.turnId]);

  useEffect(() => {
    if (hasPendingVisibleElicitation) {
      setIsElicitationOpen(true);
    }
  }, [hasPendingVisibleElicitation, message?.id]);

  useEffect(() => {
    if (presentation === 'document' || !shouldAutoScrollExecutionGroups({ collapsed, isActiveIteration, iterationDisplayStatus })) return;
    const el = groupsRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [presentation, collapsed, isActiveIteration, iterationDisplayStatus, visibleGroups]);

  return (
    <>
      {activityProgress || showExecutionDetails || showTerminalNotice || hasPendingExecutionElicitation ? <RunActivity appearance={presentation} progress={activityProgress}>
      {showTerminalNotice && presentation === 'document' ? <RunNotice data-testid="turn-terminal-notice"
        tone={showFailureBanner ? 'danger' : 'neutral'}
        title={mcpConnectionReady ? 'Connection ready' : normalizedTerminalStatus.startsWith('cancel') ? 'Request canceled' : 'Request couldn’t be completed'}
        message={normalizedTerminalStatus.startsWith('cancel') ? 'The current request was stopped.' : mcpConnectionReady ? 'Connection is ready. Retry this request to continue.' : terminalFailureMessage}>
        {mcpLinkRequired && !mcpConnectionReady ? <SharedButton variant="primary" size="compact" icon="lucide:link" loading={mcpConnectPending} onClick={connectRequiredMCP}>Connect {mcpLinkRequired.server}</SharedButton> : null}
        {canRetry ? <SharedButton variant={showFailureBanner ? 'link' : 'secondary'} size="compact" icon={showFailureBanner ? undefined : 'lucide:rotate-ccw'} onClick={prefillRetry}>{showFailureBanner ? 'Retry' : 'Review and retry'}</SharedButton> : null}
        {mcpConnectError ? <span role="alert">{mcpConnectError}</span> : null}
      </RunNotice> : showTerminalNotice ? (
        <section className={`app-turn-terminal-notice${normalizedTerminalStatus.startsWith('cancel') ? ' is-canceled' : ''}${mcpConnectionReady ? ' is-connected' : ''}`} data-testid="turn-terminal-notice">
          <div>
            <div className="app-turn-terminal-title">{mcpConnectionReady
              ? 'Connection ready'
              : (normalizedTerminalStatus.startsWith('cancel') ? 'Request canceled' : 'Request couldn’t be completed')}</div>
            <div className="app-turn-terminal-message">{normalizedTerminalStatus.startsWith('cancel')
              ? 'The current request was stopped.'
              : (mcpConnectionReady ? 'Connection is ready. Retry this request to continue.' : terminalFailureMessage)}</div>
          </div>
          <div className="app-turn-terminal-actions">
            {mcpConnectionReady ? <span className="app-turn-terminal-category">Connected</span> : null}
            {mcpLinkRequired && !mcpConnectionReady ? (
              <Button
                intent="primary"
                small
                icon={<UnifiedIcon name="link"/>}
                loading={mcpConnectPending}
                text={`Connect ${mcpLinkRequired.server}`}
                onClick={connectRequiredMCP}
              />
            ) : null}
            {developerMode && terminalDetailStep ? (
              <Button
                minimal
                small
                icon={<UnifiedIcon name="wrench"/>}
                text="Developer details"
                onClick={() => showDetail?.(resolveCanonicalDetailStep(canonicalRow, terminalDetailStep))}
              />
            ) : null}
            {canRetry ? <Button minimal small icon={<UnifiedIcon name="redo"/>} text="Try again" onClick={prefillRetry} /> : null}
          </div>
          {mcpConnectError ? <div className="app-turn-terminal-message">{mcpConnectError}</div> : null}
        </section>
      ) : null}
      {!developerMode && hasPendingExecutionElicitation ? (
        <ReviewRequestButton variant={presentation === 'document' ? 'secondary' : undefined} icon={presentation === 'document' ? 'lucide:circle-help' : 'help'} onClick={() => {
          const step = visibleGroups.flatMap(group => group.toolSteps || []).find(step => String(step?.kind || '').toLowerCase() === 'elicitation' && isPendingElicitationStatus(step?.status));
          if (step) openElicitationReview(step);
        }}>Review request</ReviewRequestButton>
      ) : null}
      {showExecutionDetails ? (
        <section className={`app-iteration-card tone-${statusTone(iterationDisplayStatus)}${presentation === 'document' ? ' is-contained' : ''}`}>
          {!activityProgress ? <button type="button" className="app-iteration-head" aria-expanded={!collapsed} aria-controls={executionDetailsId}
            {...(presentation === 'document' ? typographyProps('label') : {})} onClick={() => setCollapsed((value) => !value)}>
            <span className="app-iteration-head-main">
              <span className="app-iteration-title" {...(presentation === 'document' ? typographyProps('label') : {})}>
                {!(presentation === 'document' && activityProgress) ? <span className="app-iteration-title-time" {...(presentation === 'document' ? typographyProps('metadata') : {})}>{elapsedLabel || '00:00'}</span> : null}
                <span>
                  Execution details
                  {iterationAgentLabel ? ` · ${iterationAgentLabel}` : ''}
                  {` (${executionGroupEntries.length})`}
                </span>
              </span>
              {developerMode && (operationalNarrationPreview || iterationStatusDetail) ? (
                <span className="app-iteration-status-detail" {...(presentation === 'document' ? typographyProps('metadata') : {})} data-testid={operationalNarrationPreview ? 'execution-status-narration' : undefined}
                  title={operationalNarrationPreview || iterationStatusDetail}>
                  {operationalNarrationPreview || iterationStatusDetail}
                </span>
              ) : null}
            </span>
            <span className="app-iteration-toggle" aria-hidden="true">{presentation === 'document'
              ? <SharedIcon name={collapsed ? 'lucide:chevron-right' : 'lucide:chevron-down'}/>
              : collapsed ? '▸' : '▾'}</span>
          </button> : null}

          <div id={executionDetailsId} hidden={collapsed}>
          {!collapsed && executionGroupEntries.length > 0 ? (
            <>
              <div className="app-iteration-groups" ref={groupsRef}>
                {executionGroupEntries.map((group, index) => renderGroupRow(group, index))}
              </div>
              {canInspect && linkedConversations.length > 0 ? (
                <div className="app-iteration-linked-section">
                  <button
                    type="button"
                    className="app-iteration-linked-label"
                    onClick={() => setLinkedSectionExpanded((value) => !value)}
                  >
                    <span className="app-iteration-linked-label-icon">🔗</span>
                    <span>Linked conversations</span>
                    <span className="app-iteration-linked-conv-arrow">{linkedSectionExpanded ? '▾' : '▸'}</span>
                  </button>
                  {linkedSectionExpanded ? (
                  <div className="app-iteration-linked-list">
                    {linkedConversations.map((step, idx) => {
                      const id = linkedConversationId(step);
                      const previewExpanded = !!expandedLinkedIds[id];
                      return (
                        <div
                          key={`${id}:${idx}`}
                          className="app-iteration-linked-conv-item"
                          onClick={() => openLinkedConversation(step)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openLinkedConversation(step); }}
                          title={`Open linked conversation: ${id}`}
                        >
                          <div className="app-iteration-linked-conv-icon">{displayLinkedConversationIcon()}</div>
                          <div className="app-iteration-linked-conv-info">
                            <div className="app-iteration-linked-conv-head">
                              <span className="app-iteration-linked-conv-title">{displayLinkedConversationTitle(step, context)}</span>
                              <div className="app-iteration-linked-conv-meta">
                                <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(step?.status)}`}>{statusLabel(step?.status)}</span>
                                {linkedConversationLatencyLabel(step, now, turnStartedAt) ? <span className="app-iteration-linked-conv-time">{linkedConversationLatencyLabel(step, now, turnStartedAt)}</span> : null}
                              </div>
                            </div>
                            {displayLinkedConversationSubtitle(step) ? (
                              <div className="app-iteration-linked-conv-subtitle">{displayLinkedConversationSubtitle(step)}</div>
                            ) : null}
                            {Array.isArray(step?.previewGroups) && step.previewGroups.length > 0 ? (
                              <>
                                <div className="app-iteration-linked-conv-preview">
                                  {step.previewGroups.map((preview, previewIndex) => (
                                    <div key={`${String(preview?.id || previewIndex)}:${previewIndex}`} className="app-iteration-linked-conv-preview-row">
                                      <span className="app-iteration-linked-conv-preview-title">{String(preview?.title || '').trim()}</span>
                                      <span {...(presentation === 'document' ? typographyProps('metadata') : {})} className={`app-iteration-status tone-${statusTone(preview?.status)}`}>{statusLabel(preview?.status)}</span>
                                    </div>
                                  ))}
                                </div>
                                <button
                                  type="button"
                                  className="app-iteration-linked-conv-toggle"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setExpandedLinkedIds((current) => ({ ...current, [id]: !current[id] }));
                                  }}
                                >
                                  {previewExpanded ? 'Hide details' : 'Show details'}
                                </button>
                                {previewExpanded ? (
                                  <div className="app-iteration-linked-conv-expanded">
                                    {step.previewGroups.map((preview, previewIndex) => renderLinkedPreviewGroup(preview, previewIndex))}
                                  </div>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                          <span className="app-iteration-linked-conv-arrow">→</span>
                        </div>
                      );
                    })}
                  </div>
                  ) : null}
                </div>
              ) : null}
              {summaryContent && presentation !== 'document' ? (
                <details className="app-iteration-summary-section">
                  <summary className="app-iteration-summary-head">Summary</summary>
                  <div className="app-iteration-summary-body">
                    <div className="app-iteration-summary-content">
                      <RichContent context={context} content={summaryContent} generatedFiles={generatedFiles} conversationId={iterationConversationId} messageId={String(message?.id || '').trim()} />
                    </div>
                  </div>
                </details>
              ) : null}
            </>
          ) : !collapsed && presentation === 'document' ? <div className="app-iteration-groups"><p {...typographyProps('metadata')}>No steps were recorded for this request.</p></div> : null}
          </div>
        </section>
      ) : null}
      </RunActivity> : null}
      {showToolFeedDetail && (developerMode || !isActiveIteration) ? (
        <ToolFeedDetail context={context} conversationId={iterationConversationId} turnId={String(data?.turnId || canonicalRow?.turnId || '').trim()} placement="inline" includeAuto={toolFeedDock !== 'right'} />
      ) : null}
      {(developerMode || !isActiveIteration || hasPublicTypedPendingReport) && !showTerminalNotice && !suppressBubble && !hasPendingVisibleElicitation && !hasPendingExecutionElicitation && (attachment || hasPublicTypedReport || shouldShowNarrationBubble(visibleGroups, displayContinuousRenderedText, stripSuppressedForgeReports(data?.response?.content, suppressedReportIds))) ? (
        <BubbleMessage
          context={context}
          conversationId={iterationConversationId}
          attachment={attachment}
          deferContent={presentation === 'document' && isActiveIteration}
          message={{
            id: `${message?.id || 'iteration'}:narration`,
            role: 'assistant',
            content: displayContinuousRenderedText,
            renderedContent: displayRenderedContent,
            generatedFiles
          }}
        />
      ) : null}
    </>
  );
}

/** Select the passive path before any native execution/feed/payload hooks mount. */
export default function IterationBlock(props) {
  const { canonicalRow, message } = props;
  const sources = [canonicalRow, message, message?._iterationData];
  const denied = sources.some(source => source?.hostEffectsAllowed === false || source?.connectionProfile === 'standard');
  if (!denied) return <NativeIterationBlock {...props} />;
  const data = buildIterationDataFromCanonicalRow(canonicalRow,message);
  const groups = Array.isArray(data.executionGroups) ? data.executionGroups : [];
  return <div className="app-iteration-block" data-host-effects="disabled">
    <details className="app-execution-details"><summary>Execution details</summary>
      {groups.map((group,index) => <div key={group.pageId || index}>
        {group.narration ? <div style={{whiteSpace:'pre-wrap'}}>{String(group.narration)}</div> : null}
        {(group.toolSteps || []).map((step,toolIndex) => <div key={step.toolCallId || toolIndex} style={{whiteSpace:'pre-wrap'}}>
          <span>{String(step.toolName || 'Tool')} · {String(step.status || 'requested')}</span>
          {step.content ? <pre>{String(step.content)}</pre> : null}
        </div>)}
      </div>)}
    </details>
    {!props.suppressBubble && groups.filter(group=>group.content).map((group,index)=><BubbleMessage key={group.pageId || index}
      message={{id:group.pageId || `standard-${index}`,role:'assistant',content:group.content,hostEffectsAllowed:false,connectionProfile:'standard'}} />)}
  </div>;
}
