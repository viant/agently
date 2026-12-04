import React, {useEffect, useRef, useState} from 'react';
import {useSetting} from 'forge/core';
import {Button, Icon, SearchableDropdown} from 'forge/components';
import {fetchDatasource} from './client.js';
import {parseTokens, serializeToken} from './tokens.js';
import {admitLookupWindow} from './windowSource.js';

export default function InlinePromptLookup({entry, label, currentLabel, value, source, disabled, debounceMs, testId, onOpenPicker, onSelect}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [admission, setAdmission] = useState(null);
  const windowId = useRef(null);
  const {targetContext} = useSetting();
  useEffect(() => {
    if (!open || !source?.windowSource || disabled) return;
    const controller = new AbortController();
    windowId.current ||= crypto.randomUUID();
    admitLookupWindow(source, entry.pickerRoot, windowId.current, targetContext, controller.signal)
      .then(search => {
        if (!controller.signal.aborted) setAdmission({source, search});
      }, () => {
        if (!controller.signal.aborted) setAdmission({source, error: true});
      });
    return () => controller.abort();
  }, [disabled, entry.pickerRoot, open, source, targetContext]);

  const windowAdmission = admission?.source === source ? admission : null;
  useEffect(() => {
    if (!open || !source || disabled || (source.windowSource && !windowAdmission?.search)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const inputs = {[source.queryInput]: query.trim()};
        const response = source.windowSource
          ? await windowAdmission.search(inputs, controller.signal)
          : await fetchDatasource(entry.dataSource, inputs, {
            reference: source.reference, providerIdentity: source.providerIdentity, signal: controller.signal,
          });
        if (controller.signal.aborted) return;
        const items = new Map();
        for (const row of response?.rows || []) {
          const token = serializeToken(entry, row);
          const parsed = parseTokens(token)[0];
          if (parsed?.id && parsed.id !== '?' && parsed.label?.trim()) {
            items.set(parsed.id, {value: parsed.id, label: parsed.label, detail: parsed.id, token});
          }
        }
        setResult({query, items: Array.from(items.values())});
      } catch {
        if (!controller.signal.aborted) setResult({query, items: [], error: true});
      }
    }, query ? debounceMs : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, disabled, debounceMs, entry, query, source, windowAdmission]);

  if (!source) {
    const triggerLabel = currentLabel || label;
    return <span className="forge-searchable-dropdown-inline" onKeyDown={event => {
      event.stopPropagation();
      if ((event.key === 'Enter' || event.key === ' ') && !disabled) {
        event.preventDefault();
        onOpenPicker?.();
      }
    }}>
      <Button variant="ghost" size="compact" className="forge-searchable-dropdown-trigger" disabled={disabled}
        aria-label={triggerLabel === label ? label : `${label}, ${triggerLabel}`} aria-haspopup="dialog" data-testid={testId}
        onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
        onClick={event => { event.stopPropagation(); onOpenPicker?.(); }}>
        <span className="forge-searchable-dropdown-value">{triggerLabel}</span>
        <Icon name="lucide:chevron-down"/>
      </Button>
    </span>;
  }

  const current = result?.query === query ? result : null;
  return <SearchableDropdown label={label} inline items={current?.items || []} value={value}
    disabled={disabled} query={query} onQueryChange={setQuery}
    searchLabel={`Search ${label} by name or ID`} searchPlaceholder="Search by name or ID"
    statusText={current?.error || windowAdmission?.error ? 'Could not load options. Reopen to retry.' : !current ? 'Loading options…' : undefined}
    onOpenChange={next => {setOpen(next); if (!next) {setResult(null); setAdmission(null); setQuery('');}}}
    onChange={item => {if (open && !disabled && current?.items.includes(item)) onSelect(item.token);}}>
    {currentLabel}
  </SearchableDropdown>;
}
