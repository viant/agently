import {Icon as UnifiedIcon} from 'forge/components';
import {Popover} from 'forge/components';
import './skillHints.css';
import {createPortal} from 'react-dom';
import InlinePromptLookup from './InlinePromptLookup.jsx';
import {lookupSurfaceInvocation} from './surface.js';
import {client as skillClient} from '../../services/agentlyClient';
import {skillHintQuery, matchingSkills, insertSkillPrefix} from './skillHints.js';
import {useSignals} from '@preact/signals-react/runtime';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Menu,
  MenuItem,
  InputGroup,
  Spinner,
  Tag,
  Button,
} from '@blueprintjs/core';
import {
  parseAuthored,
  parseTokens,
  rehydrate,
  serializeToken,
  serializeManualToken,
  isValidMoney,
  missingStarterLookup,
  matchesPickerSelection,
  inlineLookupSource,
} from './tokens.js';
import { listLookupRegistry, readLookupRegistry, fetchDatasource } from './client.js';
import {lookupOwnerFromContext} from './owner.js';
import { resolveComposerPromptMacros } from '../chat/starterPromptMacros.js';
import { applyResolvedChipToken, createEditingChipState, shouldSkipEditorSync, unwrapLookupSelection as unwrapSelection, draftWithEditedChip, lookupPlaceholderAtTrigger } from './chipEditing.js';
import { DEFAULT_LOOKUP_TRIGGER, filterLookupRegistry, findLookupTriggerStart, shouldClearSoleLookupTrigger } from './lookupTrigger.js';

const DEFAULT_TRIGGER = DEFAULT_LOOKUP_TRIGGER;
const EMPTY_ENTRIES = [];
const DATE_CHIP_NAMES = new Set(['date_from', 'date_to']);

function isDateChipName(name = '') {
  return DATE_CHIP_NAMES.has(String(name || '').trim().toLowerCase());
}

function isDirectInputChip(name) {
  return isDateChipName(name) || name === 'money';
}

function isValidISODate(value = '') {
  const match = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day;
}

function serializeDateChip(name, value) {
  const normalizedName = String(name || '').trim().toLowerCase();
  const label = normalizedName === 'date_from' ? 'From' : 'To';
  return `@{${normalizedName}:${value} "${label}: ${value}"}`;
}

function displaySegments(storedValue = '') {
  return rehydrate(storedValue);
}

function serializeEditor(root) {
  if (!root) return '';
  const parts = [];
  for (const node of Array.from(root.childNodes || [])) {
    if (node.nodeType === Node.TEXT_NODE) {
      parts.push(node.textContent || '');
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) continue;
    const token = node.getAttribute('data-token');
    if (token) {
      parts.push(token);
      continue;
    }
    parts.push(node.textContent || '');
  }
  return parts.join('');
}

function caretOffsetWithin(root) {
  const selection = window.getSelection?.();
  if (!root || !selection || selection.rangeCount === 0) return 0;
  const range = selection.getRangeAt(0).cloneRange();
  const pre = range.cloneRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.endContainer, range.endOffset);
  return pre.toString().length;
}

function locatePoint(root, target) {
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_TEXT,
    null
  );
  let node = walker.nextNode();
  let remaining = Math.max(0, target);
  while (node) {
    const text = node.textContent || '';
    if (remaining <= text.length) {
      return { node, offset: remaining };
    }
    remaining -= text.length;
    node = walker.nextNode();
  }
  return { node: root, offset: root.childNodes.length };
}

function replaceDisplayRangeWithChip(root, start, end, tokenText, label) {
  if (!root) return '';
  const range = document.createRange();
  const startPoint = locatePoint(root, start);
  const endPoint = locatePoint(root, end);
  range.setStart(startPoint.node, startPoint.offset);
  range.setEnd(endPoint.node, endPoint.offset);
  range.deleteContents();

  const chip = document.createElement('span');
  chip.setAttribute('data-token', tokenText);
  chip.setAttribute('contenteditable', 'false');
  chip.className = 'named-lookup-inline-chip';
  chip.textContent = label;
  range.insertNode(chip);

  const spacer = document.createTextNode('');
  chip.after(spacer);

  const selection = window.getSelection?.();
  if (selection) {
    const nextRange = document.createRange();
    nextRange.setStart(spacer, 0);
    nextRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(nextRange);
  }

  return serializeEditor(root);
}

function replaceChipToken(root, rawToken, nextToken, nextLabel) {
  if (!root) return '';
  const chip = Array.from(root.querySelectorAll('[data-token]')).find(
    (node) => node.getAttribute('data-token') === rawToken
  );
  if (!chip) return '';
  chip.setAttribute('data-token', nextToken);
  chip.textContent = nextLabel;
  return serializeEditor(root);
}

function syncEditorContent(root, segments, options = {}) {
  const {
    disabled = false,
    editingChip = null,
    setChipEditInputElement = null,
    onChipEditFocus = null,
    onChipEditInput = null,
    onChipEditCommit = null,
    onChipEditCancel = null,
    onChipEditLookup = null,
    onChipActivate = null,
    onInlineTarget = null,
  } = options;
  if (!root) return;
  if (typeof setChipEditInputElement === 'function') {
    setChipEditInputElement(null);
  }
  while (root.firstChild) {
    root.removeChild(root.firstChild);
  }
  for (const segment of segments) {
    if (segment.kind === 'text') {
      root.appendChild(document.createTextNode(segment.value || ''));
      continue;
    }
    if (segment.inlineSource || segment.usePickerTrigger) {
      const target = document.createElement('span');
      target.setAttribute('contenteditable', 'false');
      target.setAttribute('data-token', segment.raw);
      root.appendChild(target);
      onInlineTarget?.(target, segment, () => onChipActivate?.(segment));
      continue;
    }
    if (editingChip && editingChip.raw === segment.raw) {
      const wrap = document.createElement('span');
      wrap.setAttribute('data-token', segment.raw);
      wrap.setAttribute('data-name', segment.name);
      wrap.setAttribute('data-chip-editor', 'true');
      wrap.setAttribute('contenteditable', 'false');
      wrap.style.display = 'inline-flex';
      wrap.style.alignItems = 'center';
      wrap.style.gap = '6px';
      wrap.style.margin = '0 2px';
      wrap.style.padding = '3px 6px 3px 10px';
      wrap.style.borderRadius = '999px';
      wrap.style.minHeight = '34px';
      wrap.style.border = editingChip.error ? '1px solid #c23030' : '1px solid #d7e3f0';
      wrap.style.background = editingChip.error ? '#fff7f7' : '#ffffff';
      wrap.style.boxShadow = editingChip.error
        ? '0 0 0 2px rgba(193, 48, 48, 0.08), 0 1px 2px rgba(15, 23, 42, 0.06)'
        : '0 0 0 2px rgba(47, 112, 225, 0.08), 0 1px 2px rgba(15, 23, 42, 0.06)';
      wrap.style.verticalAlign = 'middle';

      const input = document.createElement('input');
      if (typeof setChipEditInputElement === 'function') {
        setChipEditInputElement(input);
      }
      input.type = isDateChipName(segment.name) ? 'date' : 'text';
      input.disabled = disabled;
      if (segment.name === 'money') {
        input.inputMode = 'decimal';
        input.setAttribute('aria-label', 'Money amount');
      }
      input.setAttribute('data-testid', `named-lookup-inline-editor-${segment.name}`);
      input.value = String(editingChip.value || '');
      input.placeholder = segment.name === 'money' ? '___' : unresolvedChipLabel(segment.name);
      input.style.border = 'none';
      input.style.outline = 'none';
      input.style.background = 'transparent';
      input.style.font = 'inherit';
      input.style.fontSize = '15px';
      input.style.fontWeight = '500';
      input.style.lineHeight = '20px';
      input.style.color = '#182026';
      input.style.caretColor = '#2f70e1';
      input.style.padding = '0';
      input.style.minWidth = '56px';
      input.style.width = `${Math.max(56, Math.min(220, (String(editingChip.value || '').length + 1) * 10))}px`;
      input.title = editingChip.error || '';
      input.addEventListener('focus', () => {
        onChipEditFocus?.();
      });
      input.addEventListener('input', (event) => {
        onChipEditInput?.(event?.target?.value ?? '');
      });
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          onChipEditCommit?.(input.value, segment);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onChipEditCancel?.();
        } else {
          emitNamedLookupDebug('chip.input.keydown', {
            raw: segment.raw,
            name: segment.name,
            key: event.key,
            value: input.value,
          });
        }
      });
      input.addEventListener('blur', (event) => {
        if (event.relatedTarget && wrap.contains(event.relatedTarget)) return;
        emitNamedLookupDebug('chip.input.blur', {
          raw: segment.raw,
          name: segment.name,
          value: input.value,
        });
        // Focus changes may be opening a picker; Enter commits explicitly.
      });

      const button = document.createElement('button');
      button.type = 'button';
      button.disabled = disabled;
      button.textContent = '▾';
      button.setAttribute('aria-label', `Open lookup for ${segment.name}`);
      button.setAttribute('title', `Browse ${segment.name}`);
      button.setAttribute('data-testid', `named-lookup-inline-browse-${segment.name}`);
      button.tabIndex = -1;
      button.style.border = '1px solid #0f6b43';
      button.style.background = 'linear-gradient(180deg, #187a4f 0%, #0f633d 100%)';
      button.style.cursor = 'pointer';
      button.style.padding = '0';
      button.style.height = '26px';
      button.style.minWidth = '26px';
      button.style.borderRadius = '999px';
      button.style.color = '#ffffff';
      button.style.boxShadow = '0 1px 1px rgba(15, 23, 42, 0.05)';
      button.style.font = 'inherit';
      button.style.fontSize = '14px';
      button.style.fontWeight = '600';
      button.style.lineHeight = '1';
      button.style.display = 'inline-flex';
      button.style.alignItems = 'center';
      button.style.justifyContent = 'center';
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      });
      button.addEventListener('mousedown', (event) => {
        event.preventDefault();
      });
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onChipEditLookup?.();
      });

      if (segment.name === 'money') wrap.appendChild(document.createTextNode('$'));
      wrap.appendChild(input);
      if (!isDirectInputChip(segment.name)) {
        wrap.appendChild(button);
      }
      root.appendChild(wrap);
      continue;
    }
    const chip = document.createElement('button');
    chip.setAttribute('type', 'button');
    chip.disabled = disabled;
    chip.setAttribute('data-token', segment.raw);
    chip.setAttribute('data-name', segment.name);
    chip.setAttribute('contenteditable', 'false');
    chip.setAttribute('data-testid', `named-lookup-chip-${segment.name}`);
    chip.tabIndex = segment.lookupTitle ? 0 : -1;
    chip.className = `forge-lookup-chip${segment.unresolved ? ' is-unresolved' : ''}`;
    chip.style.margin = '0 2px';
    chip.style.userSelect = 'none';
    chip.style.font = 'inherit';
    chip.style.lineHeight = 'inherit';
    chip.style.appearance = 'none';
    chip.textContent = segment.unresolved
      ? (segment.lookupTitle || unresolvedChipLabel(segment.name))
      : (segment.label || unresolvedChipLabel(segment.name));
    chip.addEventListener('mousedown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    chip.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      onChipActivate?.(segment);
    });
    chip.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onChipActivate?.(segment);
    });
    root.appendChild(chip);
  }
}

function placeCaretAtEnd(root) {
  if (!root) return;
  const selection = window.getSelection?.();
  if (!selection) return;
  const range = document.createRange();
  const nodes = Array.from(root.childNodes || []);
  const last = nodes[nodes.length - 1] || root;
  if (last.nodeType === Node.TEXT_NODE) {
    const text = last.textContent || '';
    range.setStart(last, text.length);
    range.collapse(true);
  } else {
    range.selectNodeContents(root);
    range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

function textBeforeCaret(displayText = '', caret = 0) {
  return displayText.slice(0, Math.max(0, caret));
}

function humanizeLookupName(name = '') {
  const spaced = String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!spaced) return '';
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function unresolvedChipLabel(name = '') {
  if (name === 'money') return '$[___]';
  return humanizeLookupName(name) || String(name || '');
}

function lookupMenuLabel(entry = {}) {
  const explicit = String(entry?.title || '').trim();
  const base = explicit || unresolvedChipLabel(entry?.name || '');
  return base;
}

function emitNamedLookupDebug(type, payload = {}) {
  if (!namedLookupDebugEnabled()) return;
  const event = {
    at: Date.now(),
    type,
    ...payload,
  };
  window.__namedLookupDebug = window.__namedLookupDebug || [];
  window.__namedLookupDebug.push(event);
  if (window.__namedLookupDebug.length > 200) {
    window.__namedLookupDebug.splice(0, window.__namedLookupDebug.length - 200);
  }
  window.dispatchEvent(new CustomEvent('named-lookup:debug', { detail: event }));
  console.debug('[named-lookup]', event);
}

function namedLookupDebugEnabled() {
  if (!import.meta.env?.DEV || typeof window === 'undefined') return false;
  try {
    return String(window.localStorage?.getItem('agently.debugLookups') || '').trim() === '1';
  } catch (_) {
    return false;
  }
}

function tokenLabel(tokenText = '', fallback = '') {
  const parsed = parseTokens(tokenText);
  return parsed[0]?.label || fallback;
}

function firstNonEmptyString(...values) {
  for (const value of values) {
    const normalized = String(value ?? '').trim();
    if (normalized) return normalized;
  }
  return '';
}

function resolveLookupRowLabel(row = null) {
  return firstNonEmptyString(
    row?.name,
    row?.title,
    row?.label,
    row?.displayName,
    row?.text,
  );
}

function resolveLookupRowIdentifier(row = null) {
  return firstNonEmptyString(
    row?.id,
    row?.key,
    row?.value,
    row?.code,
  );
}

function normalizeLookupInputs(inputs = []) {
  return (Array.isArray(inputs) ? inputs : []).map((p) => ({
    ...p,
    from: p?.from || ':form',
    to: p?.to || ':query',
  }));
}

function chipEditorFromTarget(target) {
  return target?.closest?.('[data-chip-editor="true"]') || null;
}

function chipStateFromElement(chip) {
  const raw = chip?.getAttribute?.('data-token') || '';
  const name = chip?.getAttribute?.('data-name') || '';
  const parsed = parseTokens(raw)[0];
  return {
    raw,
    name,
    label: parsed?.label || unresolvedChipLabel(name),
    unresolved: parsed?.id === '?',
  };
}

export default function NamedLookupInput({
  value = '',
  onChange,
  onValidityChange,
  onValueResolver,
  context,
  starterLookup,
  contextKind = 'chat-composer',
  contextID = 'default',
  skillsEnabled = false,
  skillAgentID = '',
  skillConversationID = '',
  multiline = false,
  placeholder,
  disabled,
  debounceMs = 150,
  requestTrigger = 'blur',
  autoResolveAuthored = true,
  onRegistryLoaded,
  style,
  className,
  onFocus,
  onBlur,
  onKeyDown,
  'data-testid': dataTestId,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'data-forge-type': typeRole,
  appearance,
  ...rest
}) {
  useSignals();
  const [registry, setRegistry] = useState([]);
  const owningLookup = lookupOwnerFromContext(context, {reactive: true});
  const owningLookupKey = JSON.stringify(owningLookup);
  const starterKey = starterLookup ? `${owningLookupKey}:${contextID}:${starterLookup.id}:${starterLookup.fingerprint}` : '';
  const [starterRegistry, setStarterRegistry] = useState(null);
  const starterEntries = starterRegistry?.key === starterKey ? starterRegistry.entries : EMPTY_ENTRIES;
  const lookupRegistry = useMemo(() => starterEntries.length
    ? [...starterEntries, ...registry.filter(entry => !starterEntries.some(starter => starter.name === entry.name))]
    : registry, [registry, starterEntries]);
  const pickerScope = useRef(null);
  const scopedPaused = !!starterKey && !!disabled;
  if (pickerScope.current?.starterKey !== starterKey || pickerScope.current?.paused !== scopedPaused) {
    pickerScope.current = {starterKey, paused: scopedPaused};
  }
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const [pickerSelections, setPickerSelections] = useState(null);
  const verifiedSelections = pickerSelections?.key === starterKey ? pickerSelections.tokens : EMPTY_ENTRIES;
  useEffect(() => {setPickerSelections(null);}, [starterKey]);
  const [activeTrigger, setActiveTrigger] = useState(null);
  const skillMenuID = React.useId();
  const dismissedSkillValue = useRef(null);
  const [skills, setSkills] = useState([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [skillsError, setSkillsError] = useState('');
  const [skillIndex, setSkillIndex] = useState(0);
  const [skillRetry, setSkillRetry] = useState(0);
  const skillOpen = skillsEnabled && activeTrigger?.phase === 'skillPicker';
  const skillItems = useMemo(() => matchingSkills(skills, activeTrigger?.query || ''), [skills, activeTrigger?.query]);
  useEffect(() => {setSkillIndex(0);}, [activeTrigger?.query, skills]);
  useEffect(() => {
    setSkills([]);
    setActiveTrigger(current => current?.phase === 'skillPicker' ? null : current);
  }, [skillAgentID, skillConversationID]);
  useEffect(() => {
    if (!skillOpen) return;
    let canceled = false;
    setSkillsLoading(true); setSkillsError(''); setSkills([]);
    const agentId = ['auto', 'default'].includes(skillAgentID) ? '' : skillAgentID;
    if (!agentId && !skillConversationID) {
      setSkillsLoading(false); setSkillsError('Choose an agent to see its skills.'); return;
    }
    skillClient.listSkills({agentId, conversationId: skillConversationID || undefined})
      .then(result => {if (!canceled) setSkills(result.items || []);})
      .catch(() => {if (!canceled) setSkillsError('Could not load skills. Retry');})
      .finally(() => {if (!canceled) setSkillsLoading(false);});
    return () => {canceled = true;};
  }, [skillOpen, skillAgentID, skillConversationID, skillRetry]);
  const [rows, setRows] = useState([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  useEffect(() => {
    if (!scopedPaused) return;
    setActiveTrigger(null);
    setRows([]);
    setRowsLoading(false);
  }, [scopedPaused]);
  const [retainInlineEditor, setRetainInlineEditor] = useState(false);
  const [editingChip, setEditingChip] = useState(null);
  const [debugEvents, setDebugEvents] = useState([]);
  const editorRef = useRef(null);
  const syncedPickerDisplay = useRef({entries: EMPTY_ENTRIES, scopes: EMPTY_ENTRIES, selections: EMPTY_ENTRIES, disabled: false});
  const [inlineTargets, setInlineTargets] = useState(EMPTY_ENTRIES);
  const focusInlineOrdinal = useRef(null);
  const inputRef = useRef(null);
  const chipEditInputRef = useRef(null);
  const fetchTimer = useRef(null);
  const lastSyncedValueRef = useRef(value);
  const previousInlineModeRef = useRef(null);
  const skipChipBlurRef = useRef(false);
  const editingChipRef = useRef(editingChip);
  const currentValueRef = useRef(value);
  currentValueRef.current = value;
  const registryRef = useRef(lookupRegistry);
  const chipEditFocusedRef = useRef(false);

  useLayoutEffect(() => {
    if (typeof onValueResolver !== 'function') return;
    onValueResolver(() => {
      const draft = multiline && editorRef.current ? serializeEditor(editorRef.current) : currentValueRef.current;
      const chip = editingChipRef.current;
      if (starterKey) {
        if (!starterEntries.length || missingStarterLookup(draft, starterLookup.prompt, starterEntries, verifiedSelections)) return null;
        const content = starterEntries.some(entry => entry.required && entry.name === chip?.name)
          ? draft
          : draftWithEditedChip(draft, chip, chipEditInputRef.current?.value ?? chip?.value);
        return {content, lookupSelections: verifiedSelections};
      }
      return draftWithEditedChip(draft, chip, chipEditInputRef.current?.value ?? chip?.value);
    });
  }, [multiline, onValueResolver, starterKey, starterEntries, starterLookup?.prompt, value, verifiedSelections]);

  useEffect(() => {
    let cancelled = false;
    setRegistry([]);
    setStarterRegistry(null);
    const request = starterKey
      ? readLookupRegistry(contextKind, contextID, owningLookup, starterLookup)
      : listLookupRegistry(contextKind, contextID, owningLookup).then(entries => ({entries}));
    request.then(({entries, starterEntries}) => {
        if (cancelled) return;
        emitNamedLookupDebug('registry.loaded', {
          context: `${contextKind}:${contextID}`,
          count: entries.length,
          hasOrder: entries.some((entry) => entry?.name === 'order'),
        });
        setRegistry(entries);
        if (starterKey) setStarterRegistry({key: starterKey, entries: starterEntries});
        onRegistryLoaded?.(starterEntries?.length ? [...entries, ...starterEntries] : entries);
      })
      .catch((e) => {
        if (cancelled) return;
        setRegistry([]);
        if (starterKey) setStarterRegistry({key: starterKey, entries: [], error: true});
        onRegistryLoaded?.([]);
        emitNamedLookupDebug('registry.error', {
          context: `${contextKind}:${contextID}`,
          reason: String(e?.message || e || 'unknown'),
        });
        console.warn('lookup registry load failed', e);
      });
    return () => {
      cancelled = true;
    };
  }, [contextKind, contextID, owningLookupKey, onRegistryLoaded, starterKey]);

  useEffect(() => {
    const expandedValue = resolveComposerPromptMacros(value);
    if (expandedValue !== value) { onChange(expandedValue); return; }
    if (!autoResolveAuthored || lookupRegistry.length === 0) return;
    const segments = parseAuthored(value, lookupRegistry);
    if (!segments.some((s) => s.kind === 'picker')) return;
    const rebuilt = segments
      .map((segment) => {
        if (segment.kind === 'text') return segment.value;
        const title = starterEntries.includes(segment.entry) ? segment.entry.title : '';
        return `@{${segment.entry.name}:? "${(title || unresolvedChipLabel(segment.entry.name)).replace(/"/g, '\\"')}"}`;
      })
      .join('');
    if (rebuilt !== value) onChange(rebuilt);
  }, [autoResolveAuthored, onChange, lookupRegistry, starterEntries, value]);

  const segments = useMemo(() => displaySegments(value).map(segment => {
    if (segment.kind !== 'chip') return segment;
    const attached = starterEntries.find(entry => entry.name === segment.name);
    const entry = attached || lookupRegistry.find(item => item.name === segment.name);
    const inlinePicker = multiline && contextKind === 'chat-composer' && !isDirectInputChip(segment.name);
    const inlineSource = inlinePicker ? inlineLookupSource(entry) : null;
    // Keep required modal-only starters usable with the same inline trigger.
    const usePickerTrigger = inlinePicker && attached?.required && !attached.token?.resolveInput &&
      Boolean(attached.pickerResource || attached.windowId || attached.dialogId);
    return {
      ...segment,
      lookupTitle: attached?.title || (attached && unresolvedChipLabel(segment.name)),
      unresolved: segment.unresolved || (attached?.required && !verifiedSelections.some(selection => matchesPickerSelection(selection, segment.raw, attached))),
      inlineSource,
      usePickerTrigger,
      entry,
    };
  }), [contextKind, multiline, lookupRegistry, starterEntries, value, verifiedSelections]);
  const chips = useMemo(
    () => segments.filter((segment) => segment.kind === 'chip'),
    [segments]
  );
  const hasInlineChips = chips.length > 0;
  const useInlineEditor = multiline && (hasInlineChips || retainInlineEditor);
  const hasUnresolvedRequired = useMemo(
    () =>
      chips.some((chip) => {
        if (!chip.unresolved) return false;
        if (chip.name === 'money') return true;
        const entry = lookupRegistry.find((item) => item.name === chip.name);
        return !!entry?.required;
      }),
    [chips, lookupRegistry]
  );
  const editingChipEntry = useMemo(
    () => lookupRegistry.find((entry) => entry.name === editingChip?.name) || null,
    [editingChip?.name, lookupRegistry]
  );

  useEffect(() => {
    editingChipRef.current = editingChip;
  }, [editingChip]);

  useEffect(() => {
    registryRef.current = lookupRegistry;
  }, [lookupRegistry]);

  useEffect(() => {
    if (!namedLookupDebugEnabled()) return undefined;
    const handleDebugEvent = (event) => {
      const detail = event?.detail;
      if (!detail) return;
      setDebugEvents((current) => [...current.slice(-5), detail]);
    };
    window.addEventListener('named-lookup:debug', handleDebugEvent);
    return () => window.removeEventListener('named-lookup:debug', handleDebugEvent);
  }, []);

  const invalidStarter = !!starterKey && (!starterEntries.length || !!missingStarterLookup(value, starterLookup.prompt, starterEntries, verifiedSelections));
  useLayoutEffect(() => {
    onValidityChange?.(hasUnresolvedRequired || invalidStarter);
  }, [hasUnresolvedRequired, invalidStarter, onValidityChange]);

  useEffect(() => {
    if (hasInlineChips) {
      setRetainInlineEditor(true);
    }
  }, [hasInlineChips]);

  useEffect(() => {
    if (!activeTrigger || activeTrigger.chipRaw) return;
    const display = multiline && editorRef.current
      ? String(editorRef.current.innerText || '')
      : String(value || '');
    if (activeTrigger.phase === 'skillPicker' && skillHintQuery(display.slice(0, activeTrigger.caret)) !== null) return;
    const slash = findLookupTriggerStart(display, DEFAULT_TRIGGER);
    if (slash >= 0 && !/\s/.test(display.slice(slash + 1))) return;
    setRows([]);
    setActiveTrigger(null);
  }, [activeTrigger, multiline, value]);

  useEffect(() => {
    if (!editingChip || !chipEditInputRef.current || disabled) return;
    const target = chipEditInputRef.current;
    const frame = requestAnimationFrame(() => {
      // Do not steal a later editor or a selection the user already controls.
      if (chipEditInputRef.current !== target || document.activeElement === target) return;
      try {
        target.focus();
        const end = String(target.value || '').length;
        target.setSelectionRange?.(end, end);
      } catch (_) {}
    });
    return () => cancelAnimationFrame(frame);
  }, [disabled, editingChip?.raw]);

  useLayoutEffect(() => {
    const previous = previousInlineModeRef.current;
    previousInlineModeRef.current = useInlineEditor;
    if (previous === null || previous === useInlineEditor) {
      return;
    }

    if (useInlineEditor) {
      if (!editorRef.current || disabled) return;
      requestAnimationFrame(() => {
        try {
          editorRef.current?.focus();
          placeCaretAtEnd(editorRef.current);
        } catch (_) {}
      });
      return;
    }

    if (!inputRef.current || disabled) return;
    requestAnimationFrame(() => {
      try {
        const target = inputRef.current;
        target.focus();
        const nextValue = String(value || '');
        if (typeof target.setSelectionRange === 'function') {
          const end = nextValue.length;
          target.setSelectionRange(end, end);
        }
      } catch (_) {}
    });
  }, [disabled, useInlineEditor, value]);

  const scheduleFetch = useCallback(
    (entry, q) => {
      if (fetchTimer.current) clearTimeout(fetchTimer.current);
      fetchTimer.current = setTimeout(async () => {
        setRowsLoading(true);
        try {
          const input = {};
          const qKey = entry?.token?.queryInput || 'q';
          input[qKey] = q;
          const res = await fetchDatasource(entry.dataSource, input, { reference: entry.dataSourceResource, providerIdentity: entry.providerIdentity });
          setRows(res?.rows || []);
        } catch (e) {
          console.error('datasource fetch failed', e);
          setRows([]);
        } finally {
          setRowsLoading(false);
        }
      }, debounceMs);
    },
    [debounceMs]
  );

  const pickSkill = useCallback(entry => {
    const root = editorRef.current;
    const stored = root ? serializeEditor(root) : String(value || '');
    const replacement = insertSkillPrefix(stored, entry.name);
    if (!replacement) return;
    let next = replacement.value;
    if (root) {
      const range = document.createRange();
      const start = locatePoint(root, 0), end = locatePoint(root, replacement.end);
      range.setStart(start.node, start.offset); range.setEnd(end.node, end.offset);
      range.deleteContents();
      const node = document.createTextNode(replacement.prefix);
      range.insertNode(node); range.setStartAfter(node); range.collapse(true);
      root.focus(); const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
      next = serializeEditor(root);
    }
    lastSyncedValueRef.current = next;
    onChange(next); setActiveTrigger(null);
    if (!root) requestAnimationFrame(() => {inputRef.current?.focus(); inputRef.current?.setSelectionRange(replacement.caret,replacement.caret);});
  }, [value, onChange]);

  const handleTextChange = useCallback(
    (nextValue, caret) => {
      dismissedSkillValue.current = null;
      onChange(nextValue);
      const display = textBeforeCaret(
        editorRef.current ? editorRef.current.innerText || '' : String(nextValue || ''),
        caret
      );
      const skillQuery = skillsEnabled ? skillHintQuery(display) : null;
      if (skillQuery !== null) {
        setActiveTrigger({phase: 'skillPicker', start: 0, caret, query: skillQuery}); return;
      }
      const slash = findLookupTriggerStart(display, DEFAULT_TRIGGER);
      if (slash === -1) {
        setActiveTrigger(null);
        return;
      }
      const query = display.slice(slash + 1);
      if (/\s/.test(query)) {
        setActiveTrigger(null);
        return;
      }
      if (!activeTrigger) {
        setActiveTrigger({ phase: 'namePicker', start: slash, caret, query });
        return;
      }
      if (activeTrigger.phase === 'namePicker') {
        setActiveTrigger({ ...activeTrigger, start: slash, caret, query });
        return;
      }
      const rowQuery = query.replace(`${activeTrigger.entry?.name || ''}`, '').trimStart();
      setActiveTrigger({ ...activeTrigger, caret, query: rowQuery });
      if (requestTrigger === 'change') scheduleFetch(activeTrigger.entry, rowQuery);
    },
    [activeTrigger, onChange, scheduleFetch, requestTrigger, skillsEnabled]
  );

  const handleLookupBlur = (event) => {
    if (requestTrigger !== 'change' && activeTrigger?.phase === 'rowPicker' && !activeTrigger.chipRaw) {
      scheduleFetch(activeTrigger.entry, activeTrigger.query || '');
    }
    onBlur?.(event);
  };

  const handleEditableInput = useCallback(
    (event) => {
      const nextStored = serializeEditor(editorRef.current);
      lastSyncedValueRef.current = nextStored;
      const caret = caretOffsetWithin(editorRef.current);
      handleTextChange(nextStored, caret);
      if (typeof onFocus === 'function' && event?.type === 'focus') onFocus(event);
    },
    [handleTextChange, onFocus]
  );

  const handlePlainInput = useCallback(
    (event) => {
      const next = event?.target?.value ?? event;
      const caret = event?.target?.selectionStart ?? String(next || '').length;
      handleTextChange(next, caret);
    },
    [handleTextChange]
  );

  const handleLookupKeyDown = useCallback((event) => {
    if (skillOpen && event.key === 'Tab' && (!skillItems.length || skillsLoading)) { dismissedSkillValue.current = value; setActiveTrigger(null); return; }
    if (skillOpen && ['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(event.key)) {
      event.preventDefault(); event.stopPropagation();
      if (event.key === 'Escape') { dismissedSkillValue.current = value; setActiveTrigger(null); }
      else if (event.key === 'ArrowDown') setSkillIndex(index => skillItems.length ? (index + 1) % skillItems.length : 0);
      else if (event.key === 'ArrowUp') setSkillIndex(index => skillItems.length ? (index - 1 + skillItems.length) % skillItems.length : 0);
      else if (!skillsLoading && skillItems[skillIndex]) pickSkill(skillItems[skillIndex]);
      return;
    }
    const currentValue = multiline && editorRef.current
      ? serializeEditor(editorRef.current)
      : String(value || '');
    const selectionStart = multiline && editorRef.current
      ? caretOffsetWithin(editorRef.current)
      : event?.currentTarget?.selectionStart;
    const selectionEnd = multiline && editorRef.current
      ? selectionStart
      : event?.currentTarget?.selectionEnd;
    if (shouldClearSoleLookupTrigger({
      value: currentValue,
      key: event?.key,
      selectionStart,
      selectionEnd,
      trigger: DEFAULT_TRIGGER,
    })) {
      event.preventDefault();
      event.stopPropagation();
      if (editorRef.current) editorRef.current.textContent = '';
      lastSyncedValueRef.current = '';
      setRows([]);
      setActiveTrigger(null);
      onChange('');
      return;
    }
    if (event?.key === 'Escape' && activeTrigger) {
      event.preventDefault();
      setRows([]);
      setActiveTrigger(null);
      return;
    }
    onKeyDown?.(event);
  }, [activeTrigger, multiline, onChange, onKeyDown, value, skillOpen, skillItems, skillIndex, skillsLoading, pickSkill]);

  const pickName = useCallback(
    (entry) => {
      const caret = multiline
        ? caretOffsetWithin(editorRef.current)
        : inputRef.current?.selectionStart ?? String(value || '').length;
      setActiveTrigger({
        phase: 'rowPicker',
        start: activeTrigger?.start ?? caret - 1,
        caret,
        query: '',
        entry,
      });
      scheduleFetch(entry, '');
    },
    [activeTrigger, multiline, scheduleFetch, value]
  );

  const openLookupSurface = useCallback(
    async (entry, options = {}) => {
      if (disabledRef.current) return true;
      const openingScope = pickerScope.current;
      console.debug('[named-lookup][picker.route]', JSON.stringify({hasDialog:!!entry?.dialogId,hasWindow:!!entry?.windowId,hasResource:!!entry?.pickerResource?.uri,hasHandlers:!!context?.handlers?.window}));
      if (!entry?.dialogId && !entry?.windowId && !entry?.pickerResource?.uri) return false;
      const windowHandlers = context?.handlers?.window;
      if (!windowHandlers) {
        console.error('lookup window handlers unavailable', { entry });
        return true;
      }

      const triggerStart = options.start ?? activeTrigger?.start ?? 0;
      const triggerCaret = options.caret ?? activeTrigger?.caret ?? triggerStart;
      const chipRaw = options.chipRaw ?? activeTrigger?.chipRaw ?? '';
      const initialParameters = (options.parameters && typeof options.parameters === 'object')
        ? options.parameters
        : {};
      const paramDefs = normalizeLookupInputs(entry.inputs);

      setRowsLoading(true);
      try {
        let record;
        const invocation = lookupSurfaceInvocation(entry, context, paramDefs);
        console.debug('[named-lookup][picker.invoke]', JSON.stringify({handler:invocation.handler,handlerType:typeof windowHandlers[invocation.handler]}));
        record = await windowHandlers[invocation.handler]({
          execution: {args: invocation.args, parameters: paramDefs},
          parameters: initialParameters,
          context,
        });
        if (openingScope !== pickerScope.current) return true;
        const selected = unwrapSelection(record);
        if (!selected) return true;

        const token = serializeToken(entry, selected);
        const parsedSelection = parseTokens(token)[0];
        if (!parsedSelection?.id || parsedSelection.id === '?' || !String(parsedSelection.label || '').replace(/\|/g, '').trim()) return false;
        const label = tokenLabel(token, unresolvedChipLabel(entry.name));
        let nextStored = '';
        const placeholder = !chipRaw ? lookupPlaceholderAtTrigger(
          currentValueRef.current, entry.name, triggerStart, !!(multiline && editorRef.current)
        ) : null;
        const replacedChipRaw = chipRaw || placeholder?.raw;
        if (replacedChipRaw) {
          const resolved = applyResolvedChipToken(currentValueRef.current, replacedChipRaw, token, placeholder?.index);
          if (!resolved.ok) { setEditingChip(prev => prev ? {...prev, error: resolved.error} : prev); return false; }
          nextStored = resolved.nextStored;
        } else if (multiline && editorRef.current) {
          nextStored = replaceDisplayRangeWithChip(
            editorRef.current,
            triggerStart,
            triggerCaret,
            token,
            label
          );
        } else {
          const before = String(value || '').slice(0, triggerStart);
          const after = String(value || '').slice(triggerCaret);
          nextStored = before + token + after;
        }
        if (starterEntries.includes(entry)) {
          setPickerSelections(previous => {
            const tokens = previous?.key === starterKey ? [...previous.tokens] : [];
            const replaced = tokens.findIndex(selection => selection.token === replacedChipRaw);
            if (replaced >= 0) tokens.splice(replaced, 1);
            tokens.push({token, pickerRoot: entry.pickerRoot});
            return {key: starterKey, tokens};
          });
        }
        onChange(nextStored || token);
        lastSyncedValueRef.current = nextStored || token;
        return true;
      } catch (e) {
        if (openingScope === pickerScope.current) console.error('lookup open failed', e);
        return true;
      } finally {
        if (openingScope === pickerScope.current) {
          setRows([]);
          setRowsLoading(false);
          setActiveTrigger(null);
        }
      }
    },
    [activeTrigger, context, multiline, onChange, starterEntries, starterKey, value]
  );

  const pickRow = useCallback(
    (entry, row) => {
      if (disabledRef.current) return;
      const token = serializeToken(entry, row);
      const label = tokenLabel(token, resolveLookupRowLabel(row) || unresolvedChipLabel(entry?.name));
      let nextStored = '';
      if (multiline && editorRef.current) {
        nextStored = replaceDisplayRangeWithChip(
          editorRef.current,
          activeTrigger?.start ?? 0,
          activeTrigger?.caret ?? activeTrigger?.start ?? 0,
          token,
          label
        );
      } else {
        const before = String(value || '').slice(0, activeTrigger?.start ?? 0);
        const after = String(value || '').slice(activeTrigger?.caret ?? 0);
        nextStored = before + token + after;
      }
      onChange(nextStored);
      lastSyncedValueRef.current = nextStored;
      setRows([]);
      setActiveTrigger(null);
    },
    [activeTrigger, multiline, onChange, value]
  );

  const handleChipClick = useCallback(
    async (chip) => {
      if (disabledRef.current) return;
      emitNamedLookupDebug('chip.activate', {
        name: chip.name,
        raw: chip.raw,
        unresolved: !!chip.unresolved,
        registryReady: lookupRegistry.some((item) => item.name === chip.name),
      });
      setActiveTrigger(null);
      setRows([]);
      chipEditFocusedRef.current = false;
      const attached = starterEntries.find(entry => entry.required && entry.name === chip.name);
      if (attached && !attached.token?.resolveInput) {
        await openLookupSurface(attached, {chipRaw: chip.raw});
        return;
      }
      setEditingChip(createEditingChipState(chip));
    },
    [lookupRegistry, openLookupSurface, starterEntries]
  );

  const handleChipRowPick = useCallback(
    (entry, row) => {
      if (disabledRef.current) return;
      const token = serializeToken(entry, row);
      const label = tokenLabel(token, resolveLookupRowLabel(row) || unresolvedChipLabel(entry?.name));
      let nextStored = '';
      if (editorRef.current && activeTrigger?.chipRaw) {
        nextStored = replaceChipToken(editorRef.current, activeTrigger.chipRaw, token, label);
      }
      if (!nextStored) {
        const resolved = applyResolvedChipToken(currentValueRef.current, activeTrigger?.chipRaw, token);
        if (!resolved.ok) return;
        nextStored = resolved.nextStored;
      }
      onChange(nextStored);
      lastSyncedValueRef.current = nextStored;
      setRows([]);
      setActiveTrigger(null);
    },
    [activeTrigger, onChange]
  );

  const nameMenuItems = useMemo(() => {
    if (!activeTrigger || activeTrigger.phase !== 'namePicker') return [];
    return filterLookupRegistry(lookupRegistry, activeTrigger.query);
  }, [activeTrigger, lookupRegistry]);

  const resolveEditingChip = useCallback(async (options = {}) => {
    if (disabledRef.current) return false;
    const current = options.raw || options.name
      ? {
          raw: options.raw || editingChipRef.current?.raw || '',
          name: options.name || editingChipRef.current?.name || '',
          value: options.valueOverride ?? editingChipRef.current?.value ?? '',
        }
      : editingChipRef.current;
    const entry = (registryRef.current || []).find((item) => item.name === current?.name) || null;
    if (!current) return false;
    const raw = String(options.valueOverride ?? current.value ?? '').trim();
    if (!raw) {
      chipEditFocusedRef.current = false;
      setEditingChip(null);
      return true;
    }
    if (isDateChipName(current.name) && !isValidISODate(raw)) {
      setEditingChip((prev) => prev ? { ...prev, error: 'Choose a valid date.' } : prev);
      return false;
    }
    if (current.name === 'money' && !isValidMoney(raw)) {
      setEditingChip((prev) => prev ? { ...prev, error: 'Enter a valid amount with up to two decimal places.' } : prev);
      return false;
    }
    if (!entry && !isDirectInputChip(current.name)) return false;
    if (starterEntries.some(item => item.required && item.name === current.name)) {
      setEditingChip(prev => prev ? {...prev, error: 'Choose an option from the picker.'} : prev);
      return false;
    }
    const token = isDateChipName(current.name)
      ? serializeDateChip(current.name, raw)
      : serializeManualToken(current.name, raw);
    const resolved = applyResolvedChipToken(value, current.raw, token);
    if (!resolved.ok) {
      setEditingChip((prev) => prev ? { ...prev, error: resolved.error } : prev);
      return false;
    }
    emitNamedLookupDebug('chip.input.commit-manual', {
      raw: current.raw,
      name: current.name,
      value: raw,
    });
    const nextStored = resolved.nextStored;
    onChange(nextStored);
    lastSyncedValueRef.current = nextStored;
    chipEditFocusedRef.current = false;
    setEditingChip(null);
    return true;
  }, [onChange, starterEntries, value]);

  const openEditingChipLookup = useCallback(async () => {
    if (disabledRef.current) return;
    const openingScope = pickerScope.current;
    const current = editingChip;
    const entry = editingChipEntry;
    if (!current || !entry) return;
    chipEditFocusedRef.current = false;
    const liveInputValue = chipEditInputRef.current?.value;
    const currentValue = String(
      liveInputValue != null ? liveInputValue : (current.value || '')
    ).trim();
    const seededParameters = {};
    if (currentValue) {
      const resolveInput = String(entry?.token?.resolveInput || '').trim();
      const queryInput = String(entry?.token?.queryInput || '').trim();
      if (resolveInput) {
        seededParameters[resolveInput] = currentValue;
      } else if (queryInput) {
        seededParameters[queryInput] = currentValue;
      }
    }
    emitNamedLookupDebug('chip.lookup.open', {
      raw: current.raw,
      name: current.name,
      value: currentValue,
      liveValue: liveInputValue != null ? String(liveInputValue) : '',
      seededKeys: Object.keys(seededParameters).join(','),
    });
    console.debug(
      '[named-lookup][chip.lookup.open]',
      JSON.stringify({
        raw: current.raw,
        name: current.name,
        currentValue,
        liveValue: liveInputValue != null ? String(liveInputValue) : '',
        seededParameters,
      })
    );
    const opened = await openLookupSurface(entry, {
      chipRaw: current.raw,
      parameters: seededParameters,
    });
    if (openingScope !== pickerScope.current) return;
    if (opened) {
      setEditingChip(null);
    } else if (entry && !entry.dialogId && !entry.windowId) {
      setActiveTrigger({ phase: 'rowPicker', chipRaw: current.raw, entry, query: '' });
      scheduleFetch(entry, '');
    }
  }, [editingChip, editingChipEntry, openLookupSurface, scheduleFetch]);

  useEffect(() => {
    if (!useInlineEditor || !editorRef.current) {
      setInlineTargets(EMPTY_ENTRIES);
      return;
    }
    const previousDisplay = syncedPickerDisplay.current;
    const pickerDisplayChanged = previousDisplay.entries !== starterEntries || previousDisplay.scopes !== lookupRegistry || previousDisplay.selections !== verifiedSelections || previousDisplay.disabled !== !!disabled;
    syncedPickerDisplay.current = {entries: starterEntries, scopes: lookupRegistry, selections: verifiedSelections, disabled: !!disabled};
    const currentStored = serializeEditor(editorRef.current);
    const activeChipEditor = editorRef.current.querySelector?.('[data-chip-editor="true"]');
    const hasChipEditor = !!activeChipEditor;
    const activeChipRaw = activeChipEditor?.getAttribute?.('data-token') || '';
    if (!pickerDisplayChanged && shouldSkipEditorSync({
      editingChip,
      currentStored,
      lastSyncedValue: lastSyncedValueRef.current,
      nextValue: value,
      hasChipEditor,
      activeChipRaw,
      chipCountMatches: editorRef.current.querySelectorAll('[data-token]').length === segments.filter(segment => segment.kind === 'chip').length,
    })) {
      emitNamedLookupDebug('chip.sync.skipped', {
        raw: editingChip?.raw,
        activeChipRaw,
      });
      return;
    }
    const targets = [];
    syncEditorContent(editorRef.current, segments, {
      disabled,
      onInlineTarget: (node, segment, activate) => targets.push({node, segment, activate, scope: pickerScope.current}),
      editingChip,
      setChipEditInputElement: (node) => {
        chipEditInputRef.current = node || null;
      },
      onChipActivate: (segment) => {
        emitNamedLookupDebug('chip.event.direct', {
          name: segment.name,
          raw: segment.raw,
        });
        const parsed = parseTokens(segment.raw)[0];
        handleChipClick({
          raw: segment.raw,
          name: segment.name,
          id: parsed?.id,
          label: parsed?.label || unresolvedChipLabel(segment.name),
          unresolved: parsed?.id === '?',
        });
      },
      onChipEditInput: (nextValue) => {
        setEditingChip((prev) => prev ? { ...prev, value: nextValue, error: '' } : prev);
      },
      onChipEditFocus: () => {
        emitNamedLookupDebug('chip.input.focus', {
          raw: editingChip?.raw,
          name: editingChip?.name,
        });
        chipEditFocusedRef.current = true;
      },
      onChipEditCommit: (nextValue, segment) => {
        if (skipChipBlurRef.current) {
          skipChipBlurRef.current = false;
          return;
        }
        emitNamedLookupDebug('chip.input.commit', {
          raw: segment?.raw,
          name: segment?.name,
          value: nextValue,
        });
        resolveEditingChip({
          valueOverride: nextValue,
          raw: segment?.raw,
          name: segment?.name,
        });
      },
      onChipEditCancel: () => {
        emitNamedLookupDebug('chip.input.cancel', {
          raw: editingChip?.raw,
          name: editingChip?.name,
        });
        chipEditFocusedRef.current = false;
        setEditingChip(null);
      },
      onChipEditLookup: () => {
        skipChipBlurRef.current = true;
        openEditingChipLookup();
      },
    });
    setInlineTargets(targets.length ? targets : EMPTY_ENTRIES);
    lastSyncedValueRef.current = value;
    if (editingChip && !disabled) {
      const target = chipEditInputRef.current;
      const frame = requestAnimationFrame(() => {
        if (!target || chipEditInputRef.current !== target || document.activeElement === target) return;
        try {
          try {
            editorRef.current?.blur?.();
          } catch (_) {}
          try {
            window.getSelection?.()?.removeAllRanges?.();
          } catch (_) {}
          emitNamedLookupDebug('chip.input.focus-attempt', {
            raw: editingChip.raw,
            name: editingChip.name,
            found: !!target,
          });
          target?.focus?.({ preventScroll: true });
          const end = String(target.value || '').length;
          target.setSelectionRange?.(end, end);
          emitNamedLookupDebug('chip.input.focus-state', {
            raw: editingChip.raw,
            name: editingChip.name,
            activeTag: document?.activeElement?.tagName || '',
            activeRole: document?.activeElement?.getAttribute?.('role') || '',
          });
        } catch (_) {}
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [disabled, editingChip, lookupRegistry, openEditingChipLookup, resolveEditingChip, segments, starterEntries, useInlineEditor, value, verifiedSelections]);

  useLayoutEffect(() => {
    if (focusInlineOrdinal.current === null) return;
    inlineTargets[focusInlineOrdinal.current]?.node.querySelector('button')?.focus({preventScroll: true});
    focusInlineOrdinal.current = null;
  }, [inlineTargets]);

  const selectInlineToken = (target, token, ordinal) => {
    const editor = editorRef.current;
    if (disabledRef.current || target.scope !== pickerScope.current || target.node.parentNode !== editor) return;
    const {segment} = target;
    const prefix = Array.from(editor.childNodes).slice(0, Array.from(editor.childNodes).indexOf(target.node));
    const index = prefix.reduce((length, node) => length + (node.getAttribute?.('data-token') || node.textContent || '').length, 0);
    const resolved = applyResolvedChipToken(serializeEditor(editor), segment.raw, token, index);
    if (!resolved.ok || token === segment.raw && !segment.unresolved) return;
    if (starterEntries.includes(segment.entry)) {
      setPickerSelections(previous => {
        const tokens = previous?.key === starterKey ? [...previous.tokens] : [];
        const replaced = tokens.findIndex(selection => selection.token === segment.raw);
        if (replaced >= 0) tokens.splice(replaced, 1);
        tokens.push({token, pickerRoot: segment.entry.pickerRoot, lookupSource: segment.inlineSource});
        return {key: starterKey, tokens};
      });
    }
    focusInlineOrdinal.current = ordinal;
    onChange(resolved.nextStored);
  };

  const popoverContent = (
    <Menu id={skillMenuID} className={skillOpen ? 'agently-skill-hints' : undefined} aria-label={skillOpen ? 'Available skills' : 'Lookups'}>
      {skillOpen && skillsLoading ? <MenuItem disabled text="Loading skills…" /> : null}
      {skillOpen && skillsError ? <MenuItem text={skillsError} onClick={() => setSkillRetry(n => n + 1)} /> : null}
      {skillOpen && !skillsLoading && !skillsError && !skillItems.length ? <MenuItem disabled text="No matching skills" /> : null}
      {skillOpen && !skillsLoading && !skillsError ? skillItems.map((entry,index) => <MenuItem
        key={entry.name} id={`${skillMenuID}-${index}`} text={`$${entry.name}`} label={entry.description || ''} title={entry.description || entry.name}
        active={index === skillIndex} onMouseEnter={() => setSkillIndex(index)} onClick={() => pickSkill(entry)} />) : null}
      {activeTrigger?.phase === 'namePicker' && nameMenuItems.length === 0 ? (
        <MenuItem disabled text="No matching lookups" />
      ) : null}
      {activeTrigger?.phase === 'namePicker'
        ? nameMenuItems.map((entry) => (
            <MenuItem
              key={entry.name}
              text={`/${entry.name}`}
              label={lookupMenuLabel(entry)}
              onClick={async () => {
                if (entry.dialogId || entry.windowId) {
                  const opened = await openLookupSurface(entry, {
                    start: activeTrigger?.start ?? 0,
                    caret: activeTrigger?.caret ?? activeTrigger?.start ?? 0,
                  });
                  if (opened) return;
                }
                pickName(entry);
              }}
            />
          ))
        : null}
      {activeTrigger?.phase === 'rowPicker' && rowsLoading ? (
        <MenuItem disabled text={<Spinner size={16} />} />
      ) : null}
      {activeTrigger?.phase === 'rowPicker' && !rowsLoading && rows.length === 0 ? (
        <MenuItem disabled text="No matches" />
      ) : null}
      {activeTrigger?.phase === 'rowPicker'
        ? rows.map((row) => {
            const entry = activeTrigger.entry;
            const label = entry?.token?.display
              ? entry.token.display.replace(/\$\{(\w+)\}/g, (_, key) => String(row?.[key] ?? ''))
              : resolveLookupRowLabel(row);
            const id = entry?.token?.store
              ? entry.token.store.replace(/\$\{(\w+)\}/g, (_, key) => String(row?.[key] ?? ''))
              : resolveLookupRowIdentifier(row);
            return (
              <MenuItem
                key={`${id}:${label}`}
                text={label}
                label={id}
                onClick={() =>
                  activeTrigger?.chipRaw
                    ? handleChipRowPick(entry, row)
                    : pickRow(entry, row)
                }
              />
            );
          })
        : null}
    </Menu>
  );

  const editorStyle = appearance === 'document' ? {display: 'block', width: '100%', boxSizing: 'border-box', whiteSpace: 'pre-wrap', ...style} : {
    display: 'block',
    width: '100%',
    boxSizing: 'border-box',
    borderRadius: 12,
    resize: 'none',
    minHeight: 40,
    maxHeight: '216px',
    overflowY: 'auto',
    border: "1px solid var(--app-border, #ced9e0)",
    padding: '10px 12px',
    lineHeight: 1.5,
    whiteSpace: 'pre-wrap',
    outline: 'none',
    background: disabled ? 'var(--forge-disabled-bg, #f5f8fa)' : 'var(--forge-control-bg, #fff)',
    color: 'var(--forge-control-text, #182026)',
    ...style,
  };

  const inputShell = (
    <div style={{ width: '100%', minWidth: 0 }}>
      {starterKey && !starterEntries.length ? <span role="status">{starterRegistry?.error ? 'This task’s lookups are unavailable. Reopen the task to retry.' : 'Loading task lookups…'}</span> : null}
      {useInlineEditor ? (
        <div
          ref={editorRef}
          contentEditable={!disabled}
          suppressContentEditableWarning
          role="textbox"
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          data-forge-type={typeRole}
          aria-multiline="true"
          data-testid={dataTestId || 'chat-composer-input'}
          aria-autocomplete={skillsEnabled ? 'list' : undefined}
          aria-expanded={skillOpen || undefined}
          aria-controls={skillOpen ? skillMenuID : undefined}
          aria-activedescendant={skillOpen && skillItems[skillIndex] ? `${skillMenuID}-${skillIndex}` : undefined}
          className={className}
          onInput={handleEditableInput}
          onClick={(event) => {
            if (chipEditorFromTarget(event.target)) {
              return;
            }
            const caret = caretOffsetWithin(editorRef.current);
            const text = editorRef.current?.innerText || '';
            const display = textBeforeCaret(text, caret);
            const skillQuery = skillsEnabled ? skillHintQuery(display) : null;
            if (skillQuery !== null && dismissedSkillValue.current !== value) { setActiveTrigger({phase:'skillPicker',start:0,caret,query:skillQuery}); return; }
            const slash = findLookupTriggerStart(display, DEFAULT_TRIGGER);
            if (slash >= 0 && !/\s/.test(display.slice(slash + 1))) {
              setActiveTrigger({ phase: 'namePicker', start: slash, caret, query: display.slice(slash + 1) });
            }
          }}
          onFocus={(event) => {
            setRetainInlineEditor(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            if (!hasInlineChips) {
              setRetainInlineEditor(false);
            }
            handleLookupBlur(event);
          }}
          onKeyDown={handleLookupKeyDown}
          style={editorStyle}
        />
      ) : (
        multiline ? (
          <textarea
            ref={inputRef}
            rows={appearance === 'document' ? 1 : undefined}
            aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          data-forge-type={typeRole}
            value={value}
            placeholder={placeholder}
            disabled={disabled}
            onChange={handlePlainInput}
            onFocus={onFocus}
            onBlur={handleLookupBlur}
            onSelect={(event) => {
              const pos = event.target.selectionStart || 0;
              const display = textBeforeCaret(String(event.target.value || ''), pos);
              const skillQuery = skillsEnabled ? skillHintQuery(display) : null;
              if (skillQuery !== null && dismissedSkillValue.current !== value) { setActiveTrigger({phase:'skillPicker',start:0,caret:pos,query:skillQuery}); return; }
              const slash = findLookupTriggerStart(display, DEFAULT_TRIGGER);
              if (slash >= 0 && !/\s/.test(display.slice(slash + 1))) {
                setActiveTrigger({ phase: 'namePicker', start: slash, caret: pos, query: display.slice(slash + 1) });
              }
            }}
            data-testid={dataTestId || 'chat-composer-input'}
          aria-autocomplete={skillsEnabled ? 'list' : undefined}
          aria-expanded={skillOpen || undefined}
          aria-controls={skillOpen ? skillMenuID : undefined}
          aria-activedescendant={skillOpen && skillItems[skillIndex] ? `${skillMenuID}-${skillIndex}` : undefined}
            className={className}
            style={editorStyle}
            onKeyDown={handleLookupKeyDown}
          />
        ) : (
          <>
            {chips.length > 0 && (
              <div className="named-lookup-chips" style={{ marginBottom: 4 }}>
                {chips.map((chip) => (
                  editingChip?.raw === chip.raw ? (
                    <div
                      key={chip.raw + ':' + chip.id}
                      style={{ display: 'inline-flex', flexDirection: 'column', marginRight: 6, verticalAlign: 'top' }}
                    >
                      <InputGroup
                        inputRef={chipEditInputRef}
                        disabled={disabled}
                        type={isDateChipName(chip.name) ? 'date' : 'text'}
                        inputMode={chip.name === 'money' ? 'decimal' : undefined}
                        leftElement={chip.name === 'money' ? <span style={{ padding: '6px' }}>$</span> : undefined}
                        value={editingChip?.value || ''}
                        onChange={(event) => {
                          const nextValue = event?.target?.value ?? '';
                          setEditingChip((prev) => prev ? { ...prev, value: nextValue, error: '' } : prev);
                        }}
                        onFocus={() => {
                          chipEditFocusedRef.current = true;
                        }}
                        onBlur={(event) => {
                          if (skipChipBlurRef.current) {
                            skipChipBlurRef.current = false;
                            return;
                          }
                          emitNamedLookupDebug('chip.input.blur', {
                            raw: editingChip?.raw,
                            name: editingChip?.name,
                            value: event?.target?.value ?? '',
                          });
                          resolveEditingChip({ valueOverride: event?.target?.value ?? '' });
                        }}
                        onKeyDown={async (event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            await resolveEditingChip({ valueOverride: event?.currentTarget?.value });
                          } else if (event.key === 'Escape') {
                            event.preventDefault();
                            chipEditFocusedRef.current = false;
                            setEditingChip(null);
                          }
                        }}
                        rightElement={isDirectInputChip(chip.name) ? undefined : (
                          <Button
                            disabled={disabled}
                            icon={<UnifiedIcon name="caret-down"/>}
                            minimal
                            small
                            tabIndex={-1}
                            data-testid={`named-lookup-chip-browse-${chip.name}`}
                            aria-label={`Browse ${chip.name}`}
                            title={`Browse ${chip.name}`}
                            style={{
                              borderRadius: 999,
                              background: "linear-gradient(180deg, var(--app-surface, #f8fbff) 0%, var(--app-surface-soft, #eef4fb) 100%)",
                              border: "1px solid var(--app-border, #d7e3f0)",
                              color: "var(--app-text-secondary, #4b6480)",
                              boxShadow: "var(--app-shadow, 0 1px 1px rgba(15, 23, 42, 0.06))",
                              marginRight: 2,
                            }}
                            onMouseDown={(event) => {
                              event.preventDefault();
                              skipChipBlurRef.current = true;
                            }}
                            onClick={(event) => {
                              event.preventDefault();
                              openEditingChipLookup();
                            }}
                          />
                        )}
                        data-testid={`named-lookup-chip-input-${chip.name}`}
                        intent={editingChip?.error ? 'danger' : undefined}
                        style={{ minWidth: 160 }}
                      />
                      {editingChip?.error ? (
                        <div style={{ fontSize: 11, color: "var(--agently-theme-status-danger-foreground, #c23030)", marginTop: 4, paddingLeft: 2 }}>
                          {editingChip.error}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <Tag
                      key={chip.raw + ':' + chip.id}
                      minimal
                      interactive={!disabled}
                      round
                      intent={chip.unresolved ? 'warning' : 'success'}
                      style={{ marginRight: 4 }}
                      onClick={() => handleChipClick(chip)}
                    >
                      {chip.unresolved
                        ? (chip.lookupTitle || unresolvedChipLabel(chip.name))
                        : (chip.label || unresolvedChipLabel(chip.name))}
                    </Tag>
                  )
                ))}
              </div>
            )}
            <InputGroup
              inputRef={inputRef}
              value={value}
              placeholder={placeholder}
              disabled={disabled}
              onChange={handlePlainInput}
              onSelect={(event) => {
                const pos = event.target.selectionStart || 0;
                const display = textBeforeCaret(String(event.target.value || ''), pos);
                const slash = findLookupTriggerStart(display, DEFAULT_TRIGGER);
                if (slash >= 0 && !/\s/.test(display.slice(slash + 1))) {
                  setActiveTrigger({ phase: 'namePicker', start: slash, caret: pos, query: display.slice(slash + 1) });
                }
              }}
              fill
              data-testid={dataTestId || 'chat-composer-input'}
          aria-autocomplete={skillsEnabled ? 'list' : undefined}
          aria-expanded={skillOpen || undefined}
          aria-controls={skillOpen ? skillMenuID : undefined}
          aria-activedescendant={skillOpen && skillItems[skillIndex] ? `${skillMenuID}-${skillIndex}` : undefined}
              className={className}
              onKeyDown={handleLookupKeyDown}
            />
          </>
        )
      )}
    </div>
  );

  return (
    <div className="named-lookup-input" style={{ width: '100%' }}>
      <Popover
          targetProps={appearance === 'document' ? {style: {display: 'block'}} : undefined}
          isOpen={!!activeTrigger}
          disabled={disabled || !activeTrigger}
          onClose={() => { if (skillOpen) dismissedSkillValue.current = value; setActiveTrigger(null); }}
          content={popoverContent}
          placement="top-start"
          minimal
          autoFocus={false}
          enforceFocus={false}
        >
          {inputShell}
      </Popover>
      {inlineTargets.map((target, ordinal) => {
        const {node, segment} = target;
        return createPortal(<InlinePromptLookup entry={segment.entry} source={segment.inlineSource}
          label={segment.entry.title || unresolvedChipLabel(segment.name)} currentLabel={!segment.unresolved ? segment.label : undefined}
          value={segment.unresolved ? undefined : segment.id}
          disabled={disabled || target.scope !== pickerScope.current} debounceMs={debounceMs}
          testId={`named-lookup-chip-${segment.name}`}
          onOpenPicker={target.activate} onSelect={token => selectInlineToken(target, token, ordinal)}/>, node, ordinal);
      })}
      {namedLookupDebugEnabled() && debugEvents.length > 0 ? (
        <div
          data-testid="named-lookup-debug-events"
          style={{
            marginTop: 6,
            padding: '6px 8px',
            borderRadius: 8,
            background: "var(--app-surface-soft, #f4f7fb)",
            border: "1px solid var(--app-border, #d8e1ec)",
            color: "var(--app-text-secondary, #4f5f73)",
            fontSize: 11,
            fontFamily: "var(--agently-theme-type-code-family, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace)",
            overflowX: 'auto',
            whiteSpace: 'nowrap',
          }}
        >
          {debugEvents.map((event) => {
            const extras = [];
            if (event?.name) extras.push(event.name);
            if (event?.context) extras.push(event.context);
            if (event?.count !== undefined) extras.push(`count=${event.count}`);
            if (event?.hasOrder !== undefined) extras.push(`hasOrder=${event.hasOrder}`);
            if (event?.found !== undefined) extras.push(`found=${event.found}`);
            if (event?.reason) extras.push(event.reason);
            if (event?.value !== undefined) extras.push(`value=${JSON.stringify(event.value)}`);
            return `${event.type}${extras.length ? `(${extras.join(', ')})` : ''}`;
          }).join(' -> ')}
        </div>
      ) : null}
    </div>
  );
}
