import {useEffect, useMemo, useRef, useState} from 'react';
import {activeWindows, findControlSignal, findMetadataSignal, findFormSignal, getWindowContext, selectedTabId, selectedWindowId} from 'forge/core';
import {isContainerVisible, resolveChildContext} from 'forge/components/visibleWhen.js';
import {getDashboardVisibleWhen} from 'forge/components/dashboard/dashboardUtils.js';
import {permissionBoundaryAllows} from 'forge/components/primitives/PermissionBoundary.jsx';
import {MissingDataSourceReferenceError} from 'forge/core/context/dataSourceReference.js';
import {resolveDynamicDataSourceRef} from 'forge/runtime/dataSourceRef.js';
import {resolveWidgetPresentation} from 'forge/runtime/WidgetRenderer.jsx';
import {resolveLinkTarget} from 'forge/utils/linkTarget.js';
import {resolveScopedWindowKey} from 'forge/utils/windowResourceKey.js';
import {resolveTableLink} from 'forge/utils/tableLink.js';

// Index only the single row identity explicitly declared by an admitted list.
// The URL never supplies a window key, a provider, or a map of executable inputs.
function listLinks(metadata, owner) {
  const links = [];
  function visit(container, parents = []) {
    if (!container || container.visible === false) return;
    const path = [...parents,container];
    const columns = container.table?.columns;
    for (const column of Array.isArray(columns) ? columns : []) {
      const link = column?.link;
      if (!container.id || !column?.id || column.visible === false || column.visibleWhen || column.hiddenWhen ||
          link?.kind !== 'window' || typeof link.windowKey !== 'string' || !link.windowKey || link.kindSelector || link.inTab === false ||
          link.modal || link.awaitResult || link.onResult || link.closeDialogOnOpen ||
          link.disabled || link.disabledWhen || link.visibleWhen ||
          !Array.isArray(link.identityParameters) || link.identityParameters.length !== 1) continue;
      // An ID alone cannot establish the row-specific visibility of a native cell.
      if (column.cellProperties?.disabled || (Array.isArray(column.on) && column.on.some(action => action?.event === 'onVisible'))) continue;
      const [key] = link.identityParameters;
      if (typeof key !== 'string' || !key || !Object.hasOwn(link.parameters || {}, key)) continue;
      const field = link.parameters[key];
      if (field?.source !== 'row' || field.selector !== 'id') continue;
      // Reusable tabs have one wrapped ID. Fresh result links may add only
      // literal inputs from this layout, never another row or context binding.
      const fresh = link.newInstance === true;
      if (fresh ? field.wrap !== undefined : field.wrap !== 'array') continue;
      const fixed = Object.entries(link.parameters).filter(([name]) => name !== key);
      if (!fresh && fixed.length) continue;
      if (fixed.some(([name, value]) => !name ||
          (typeof value !== 'string' && typeof value !== 'boolean' && !Number.isFinite(value)))) continue;
      // A rejected relative target makes only that link ineligible for restoration.
      let windowKey;
      try { windowKey = resolveScopedWindowKey(link.windowKey, owner); } catch { continue; }
      links.push({container, path, column, key, fixed, fresh, windowKey,
        address:id=>JSON.stringify([container.id, column.id, key, id])});
    }
    if (Array.isArray(container.containers)) container.containers.forEach(child=>visit(child,path));
  }
  visit(metadata?.view?.content);
  return links;
}

function fromAddress(links, address) {
  if (!address) return null;
  let id;
  try { id = JSON.parse(address)?.[3]; } catch { return null; }
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const matches = links.filter(link=>link.address(id) === address);
  return matches.length === 1 ? {link:matches[0],id} : null;
}

function recordId(entry, link) {
  if (entry?.windowKey !== link.windowKey || !Array.isArray(entry.identityParameters) || entry.identityParameters.length !== 1 ||
      entry.identityParameters[0] !== link.key || Object.keys(entry.parameters || {}).length !== 1 + link.fixed.length ||
      !link.fixed.every(([name,value])=>entry.parameters[name] === value)) return;
  const value = entry.parameters[link.key];
  const id = link.fresh ? value : Array.isArray(value) && value.length === 1 ? value[0] : undefined;
  if (Number.isSafeInteger(id) && id > 0) return id;
}

function focusTab(id) {
  selectedTabId.value = id;
  selectedWindowId.value = id;
}

function splitAddress(detail) {
  try {
    const address = JSON.parse(detail);
    if (address?.length === 2 && address.every(part => Array.isArray(part) && part.length === 4) &&
        JSON.stringify(address) === detail) return address.map(part => JSON.stringify(part));
  } catch { /* The flat record parser also rejects malformed addresses. */ }
  return [detail];
}

function metricLinks(metadata, owner) {
  const links = [];
  const page = metadata?.view?.content;
  if (page?.kind !== 'details.page') return links;
  const breadcrumbs = page.containers?.find(container=>container.role === 'details-breadcrumbs');
  if (!breadcrumbs?.containers?.some(container=>container.role === 'details-breadcrumb-current') ||
      page.visible === false || breadcrumbs.visible === false) return links;
  function visit(container, parents) {
    if (!container || container.visible === false) return;
    const path = [...parents, container];
    if (container.role === 'details-breadcrumb-compact') {
      container.containers?.forEach(child=>visit(child, path));
      return;
    }
    if (container.role === 'details-breadcrumb-parent') {
      const item = container.items?.[0];
      const link = item?.link;
      // The nested address carries only an identity. It cannot restore a
      // revision-specific link through the ordinary window reader.
      if (link?.revision != null && link.revision !== '') return;
      if (!container.id || !item?.id || item.type !== 'link' || item.scope !== 'metrics' ||
          item.visible === false || item.disabled || item.on?.length || item.properties?.disabled ||
          link?.kind !== 'window' || typeof link.windowKey !== 'string' || !link.windowKey || link.kindSelector ||
          link.inTab === false || link.modal || link.awaitResult || link.onResult || link.closeDialogOnOpen ||
          link.disabled || link.disabledWhen || link.visibleWhen ||
          !Array.isArray(link.identityParameters) || link.identityParameters.length !== 1 ||
          Object.keys(link.parameters || {}).length !== 1) return;
      const [key] = link.identityParameters;
      if (typeof key !== 'string' || !key || !Object.hasOwn(link.parameters, key)) return;
      const field = link.parameters[key];
      const fresh = link.newInstance === true;
      if (field?.source !== 'metrics' || typeof field.selector !== 'string' || !field.selector ||
          (fresh ? field.wrap !== undefined : field.wrap !== 'array')) return;
      let windowKey;
      try { windowKey = resolveScopedWindowKey(link.windowKey, owner); } catch { return; }
      links.push({path, item, key, fixed:[], fresh, windowKey,
        address:id=>JSON.stringify([container.id, item.id, key, id])});
    }
  }
  breadcrumbs.containers.forEach(container=>visit(container, [page, breadcrumbs]));
  return links;
}

// While metrics are pending, evaluate independent guards without assuming what
// a source-bound predicate will report after the native read.
function pendingCondition(condition, context, fallback) {
  if (!condition) return true;
  if (Array.isArray(condition.all)) return condition.all.every(child=>pendingCondition(child, context, fallback));
  if (Array.isArray(condition.any)) return condition.any.some(child=>pendingCondition(child, context, fallback));
  if (condition.not) return !pendingCondition(condition.not, context, !fallback);
  return ['windowform', 'authorization'].includes(String(condition.source || '').toLowerCase())
    ? isContainerVisible({visibleWhen:condition}, context) : fallback;
}

function metricTarget(link, ownerContext, id) {
  try {
    return resolveMetricTarget(link, ownerContext, id);
  } catch (error) {
    // A conditional source may be absent from this layout. Match the
    // breadcrumb renderer for the entire read, including visibility rules.
    if (!(error instanceof MissingDataSourceReferenceError)) throw error;
    return null;
  }
}

function resolveMetricTarget(link, ownerContext, id) {
  let scope = ownerContext;
  const contexts = link.path.map(container=>{
    scope = resolveChildContext(scope, resolveDynamicDataSourceRef(container, scope));
    return scope;
  });
  const context = resolveChildContext(scope, resolveDynamicDataSourceRef(link.item, scope));
  const control = context?.signals?.control;
  const status = control?.peek();
  if (!control) return null;
  if (status?.error) return null;
  const pending = !status?.loaded || status.loading || status.stale || status.inactive;
  const visible = link.path.every((container,index)=>{
    const scope = contexts[index];
    const {hiddenWhen, permissionBoundary} = container;
    if (!pending) return isContainerVisible(container, scope) && permissionBoundaryAllows(permissionBoundary, scope);
    return pendingCondition(getDashboardVisibleWhen(container), scope, true) &&
      (!hiddenWhen || !pendingCondition(hiddenWhen, scope, false)) &&
      pendingCondition(permissionBoundary?.visibleWhen, scope, true);
  });
  if (!visible) return null;
  if (pending) return {pending:control};
  const presentation = resolveWidgetPresentation({item:link.item, context:scope});
  const props = presentation?.widgetProps;
  if (!props || props.disabled || props.readOnly || props.onClick || props.link !== link.item.link) return null;
  const target = resolveLinkTarget({linkConfig:props.link, value:props.value, context});
  return target?.kind === 'window' && recordId({...target,windowKey:link.windowKey}, link) === id
    ? {context, target} : null;
}

export function useSectionRecord(root, navigation) {
  const visit = navigation?.visit;
  const rootId = visit && root?.windowId;
  const metadata = rootId && findMetadataSignal(rootId)?.value;
  const links = useMemo(()=>listLinks(metadata, metadata?.resource?.uri || root?.windowKey),
    [metadata, root?.windowKey]);
  const selected = rootId && selectedTabId.value;
  const tabs = rootId ? activeWindows.value : [];
  const handled = useRef(null);
  const failedNested = useRef(null);
  const [restoringNested, setRestoringNested] = useState(null);
  const [recordAddress, metricAddress] = useMemo(()=>splitAddress(visit?.detail),[visit]);
  const requested = useMemo(()=>fromAddress(links, recordAddress),[links,recordAddress]);
  const pending = handled.current !== visit && requested;
  // Wait for the normal list read, including its account and visibility gates.
  // Never issue a second fetch or reopen a link on a later list refresh.
  const ref = pending && resolveDynamicDataSourceRef(pending.link.container,
    {signals:{windowForm:findFormSignal(rootId + ':windowForm')}});
  const status = ref && findControlSignal(rootId + 'DS' + ref)?.value;
  const selectRecord = navigation?.selectRecord;
  const children = tabs.filter(tab=>tab.parentKey === rootId && tab.inTab !== false && !tab.windowScopeId);
  const selectedTab = tabs.find(tab=>tab.windowId === selected && tab.inTab !== false && !tab.windowScopeId);
  const restoration = restoringNested?.visit === visit && restoringNested?.rootId === rootId ? restoringNested : null;
  const owner = restoration ? children.find(tab=>tab.windowId === restoration.ownerId)
    : children.find(tab=>tab.windowId === selectedTab?.parentKey);
  const ownerMetadata = owner && findMetadataSignal(owner.windowId)?.value;
  const itemLinks = useMemo(()=>metricLinks(ownerMetadata, ownerMetadata?.resource?.uri || owner?.windowKey),
    [ownerMetadata, owner?.windowKey]);
  const itemRequest = fromAddress(itemLinks, metricAddress);
  const activeItemLinks = itemLinks.filter(link=>recordId(selectedTab, link));
  // Subscribe after the mounted context identifies the native read.
  restoration?.control?.value;
  useEffect(()=>{
    if (!rootId || !metadata || metadata.__provisionalInline || !links.length) return;
    if (restoration) {
      if (handled.current === visit) return;
      if (selected !== restoration.ownerId) {
        handled.current = visit;
        setRestoringNested(null);
        return;
      }
      if (owner && (!ownerMetadata || ownerMetadata.__provisionalInline)) return;
      const context = owner && getWindowContext(owner.windowId);
      if (owner && context?.metadata !== ownerMetadata) return;
      const result = itemRequest && context && metricTarget(itemRequest.link, context, itemRequest.id);
      if (result?.pending) {
        if (restoration.control !== result.pending) setRestoringNested({...restoration, control:result.pending});
        return;
      }
      handled.current = visit;
      setRestoringNested(null);
      if (result?.target) {
        const existing = !itemRequest.link.fresh && tabs.find(tab=>tab.parentKey === owner.windowId &&
          tab.inTab !== false && !tab.windowScopeId && recordId(tab, itemRequest.link) === itemRequest.id);
        if (existing) focusTab(existing.windowId);
        else result.context.handlers.window.openTarget({context:result.context, target:result.target});
      } else {
        failedNested.current = {visit, selected};
      }
      return;
    }
    if (handled.current !== visit) {
      if (requested && !status?.error && (!status?.loaded || status.loading || status.stale || status.inactive)) return;
      if (!requested || status?.error) {
        handled.current = visit;
        if (owner || children.includes(selectedTab)) focusTab(rootId);
        return;
      }
      const {id,link} = requested;
      const rootContext = getWindowContext(rootId);
      // A retained list can still report loaded while its context is remounting.
      // Keep the visit pending until the current owner can evaluate its link.
      if (!rootContext || rootContext.metadata !== metadata) return;
      if (!link.path.every(node=>isContainerVisible(node,rootContext))) {
        handled.current = visit;
        return;
      }
      const child = !link.fresh && children.find(tab=>recordId(tab, link) === id);
      if (child) {
        focusTab(child.windowId);
      } else {
        const context = rootContext.Context(ref);
        const target = resolveTableLink({column:link.column, context, row:{id}, value:link.column.link.windowTitle || link.column.name || String(id)});
        if (target?.kind === 'window') context.handlers.window.openTarget({context, target});
      }
      if (metricAddress) {
        const opened = child || activeWindows.peek().find(tab=>tab.windowId === selectedTabId.peek() &&
          tab.parentKey === rootId && tab.inTab !== false && !tab.windowScopeId && recordId(tab, link) === id);
        if (opened) {
          setRestoringNested({visit, rootId, ownerId:opened.windowId});
          return;
        }
      }
      handled.current = visit;
      return;
    }
    if (failedNested.current?.visit === visit && failedNested.current.selected === selected) return;
    failedNested.current = null;
    const child = owner || children.find(tab=>tab.windowId === selected);
    if (!child && selected !== rootId) return;
    let detail = '';
    if (child) {
      // Mutually exclusive tables can open identical targets. Apply the same
      // visibility check on click as on restore so the address can reopen.
      const context = getWindowContext(rootId);
      if (!context || context.metadata !== metadata) return;
      const visible = link => link.path.every(node => isContainerVisible(node, context));
      // Preserve the admitted column when two visible columns share a target.
      if (requested && recordId(child, requested.link) === requested.id && visible(requested.link)) {
        detail = recordAddress;
      } else {
        for (const link of links) {
          const id = recordId(child, link);
          if (id && visible(link)) {
            detail = link.address(id);
            break;
          }
        }
      }
    }
    if (owner) {
      if (!detail || !ownerMetadata || ownerMetadata.__provisionalInline) return;
      const context = getWindowContext(owner.windowId);
      if (!context || context.metadata !== ownerMetadata) return;
      const candidates = activeItemLinks.includes(itemRequest?.link)
        ? [itemRequest.link, ...activeItemLinks.filter(link=>link !== itemRequest.link)] : activeItemLinks;
      const metric = candidates.find(link=>metricTarget(link, context, recordId(selectedTab, link))?.target);
      if (!metric) return;
      const address = metric.address(recordId(selectedTab, metric));
      if (!fromAddress(itemLinks, address)) return;
      detail = JSON.stringify([JSON.parse(detail), JSON.parse(address)]);
      if (detail.length > 512) return;
    }
    if (detail || navigation.hasRecord) selectRecord(detail);
  });
}
