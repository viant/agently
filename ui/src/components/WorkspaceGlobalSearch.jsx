import React, {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {useSignals} from '@preact/signals-react/runtime';
import {GlobalSearchBar, WindowContent, resolveWidgetPresentation} from 'forge/components';
import {addWindow, removeWindow, selectedTabId, selectedWindowId} from 'forge/core';
import {useControlEvents} from 'forge/hooks';
import {expandRepeatItems} from 'forge/utils/repeat.js';
import {managementWindowDestination} from 'forge/host-window/navigation';

function PublishedSearch({context, metadata, onNavigate, onRecord, source}) {
  const dataSource = metadata.view?.content?.dataSourceRef;
  const searchContext = dataSource ? context.Context(dataSource) : context;
  if (!searchContext?.signals?.windowForm) return null;
  return <ReadySearch context={searchContext} metadata={metadata} onNavigate={onNavigate} onRecord={onRecord} source={source}/>;
}

function ReadySearch({context, metadata, onNavigate, onRecord, source}) {
  useSignals();
  const current = useRef(null);
  useLayoutEffect(() => {
    current.current = {onRecord, metadata};
    return () => { current.current = null; };
  }, [onRecord, metadata]);
  const state = context.signals.windowForm.value || {};
  const containers = metadata.view?.content?.containers || [];
  const controls = containers.flatMap(container => container.items || []);
  const queryControl = controls.find(item => item.id === 'searchQuery');
  const categoryControl = controls.find(item => item.id === 'searchCategory');
  const submitControl = controls.find(item => item.id === 'searchSubmit');
  const retryControl = controls.find(item => item.id === 'searchRetry');
  if (!state.searchAllowed || !queryControl || !categoryControl || !submitControl) return null;

  const groups = state.searchGroups || {};
  const visibleGroups = (categoryControl.options || []).filter(({value}) => groups[value]?.visible).map(({value, label}) => {
    const {rows, more} = groups[value];
    const container = containers.find(item => item.id === `${value}Results`);
    const {repeat} = container || {};
    return {id: value, label, hasMore: more, rows, container,
      resultControls: repeat ? expandRepeatItems(rows, repeat, repeat.iterator.name, state) : []};
  });
  const events = useControlEvents(context, [queryControl, categoryControl, submitControl, retryControl,
    ...visibleGroups.flatMap(group => group.resultControls)].filter(Boolean));
  const visible = visibleGroups.map(({rows, container, resultControls, ...group}) => ({
    ...group,
    results: rows.flatMap((row, index) => {
      const item = resultControls[index];
      if (!item?.id) return [];
      const binding = events[item.id];
      const presentation = resolveWidgetPresentation({item, context, container, ...binding});
      if (!presentation) return [];
      const {disabled, readOnly} = presentation.widgetProps;
      return [{
        id: row.id, label: row.name || String(row.id), identifier: row.id, controlId: item.id,
        disabled: !!(disabled || readOnly || !binding?.events?.onClick),
      }];
    }),
  }));
  const categoryOptions = events[categoryControl.id]?.stateEvents.onProperties?.({});
  const counts = new Map((categoryOptions?.options || []).map(option => [
    option.value, Number(option.label.match(/\((\d+)\)$/)?.[1]) || 0,
  ]));
  const categories = (categoryControl.options || []).map(({value, label}) => ({
    id: value, label, count: counts.get(value) ?? (value === 'all'
      ? Object.values(groups).reduce((total, group) => total + (group.rows?.length || 0), 0)
      : groups[value]?.rows?.length || 0),
  }));
  const submit = () => events[submitControl.id]?.events.onClick?.();
  const retry = events[retryControl?.id]?.events.onClick;
  const select = events[categoryControl.id]?.events.onChange;
  const open = async (group, row) => {
    if (row.disabled) return false;
    const activate = events[row.controlId]?.events.onClick;
    if (!activate) return false;
    const routes = metadata.window?.navigation;
    if (onRecord && routes && Object.hasOwn(routes, group)) {
      const parent = managementWindowDestination(group, routes, source);
      if (!parent) return false;
      const route = await activate({detail:'record'});
      const live = context.signals.windowForm.peek();
      if (!live?.searchAllowed || live.searchGroups !== groups || current.current?.metadata !== metadata ||
          !Array.isArray(route?.detail) || route.detail.length !== 4 || route.detail[3] !== row.id ||
          !route.detail.slice(0,3).every(key => typeof key === 'string' && key.length > 0) ||
          !Number.isSafeInteger(row.id) || row.id <= 0) return false;
      return current.current.onRecord?.(parent.resourceUri, source.providerIdentity, route.destination,
        JSON.stringify(route.detail)) === true;
    }
    const previous = selectedWindowId.peek();
    const result = await activate();
    const next = selectedWindowId.peek();
    if (result === false || !next || next === previous) return false;
    onNavigate(next);
    return true;
  };
  const categoryLabels = categories.filter(type => type.id !== 'all').map(type => type.label);
  const placeholder = categoryLabels.length ? `Search for ${new Intl.ListFormat('en', {style:'short'}).format(categoryLabels)}` : 'Search';
  return <GlobalSearchBar placeholder={placeholder}
    query={state.searchQuery || ''} onQueryChange={events[queryControl.id]?.events.onChange}
    onSubmit={submit} onRetry={retry} categories={categories} category={state.searchCategory}
    onCategoryChange={select} onShowMore={select} groups={visible} status={state.searchStatus}
    message={state.searchFeedback || (!state.searchQuery ? 'No recent items.' : '')}
    maxLength={queryControl.properties?.maxLength} onSelectResult={open}/>;
}

export default function WorkspaceGlobalSearch({entry, mount, onNavigate, onRecord}) {
  const [window, setWindow] = useState(null);
  const uri = entry?.action?.resourceUri;
  const providerIdentity = entry?.action?.providerIdentity;
  const title = entry?.title;
  useEffect(() => {
    if (!uri || !mount) return;
    const selection = [selectedWindowId.peek(), selectedTabId.peek()];
    const target = addWindow(title, null, uri, null, true, {}, {
      windowId:'workspace-header-global-search', presentation:'hosted', region:'app.section',
      resourceRef:{uri}, providerIdentity,
    });
    selectedWindowId.value = selection[0];
    selectedTabId.value = selection[1];
    setWindow(target);
    return () => removeWindow(target.windowId);
  }, [uri, title, providerIdentity, mount]);
  if (!window || !mount) return null;
  return createPortal(<div className="app-workspace-global-search">
    <WindowContent window={window} isInTab renderLayout={props =>
      <PublishedSearch {...props} onNavigate={onNavigate} onRecord={onRecord} source={{uri, providerIdentity}}/>}/>
  </div>, mount);
}
