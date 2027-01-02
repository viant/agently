import {useEffect, useMemo, useRef, useState} from 'react';
import {activeWindows, findControlSignal, findMetadataSignal, findFormSignal, getWindowContext, selectedTabId, selectedWindowId} from 'forge/core';
import {evaluatePlainVisibleWhen, isContainerVisible, resolveChildContext} from 'forge/components/visibleWhen.js';
import {getDashboardVisibleWhen} from 'forge/components/dashboard/dashboardUtils.js';
import {permissionBoundaryAllows} from 'forge/components/primitives/PermissionBoundary.jsx';
import {MissingDataSourceReferenceError} from 'forge/core/context/dataSourceReference.js';
import {resolveDynamicDataSourceRef} from 'forge/runtime/dataSourceRef.js';
import {resolveWidgetPresentation} from 'forge/runtime/WidgetRenderer.jsx';
import {resolveLinkTarget} from 'forge/utils/linkTarget.js';
import {resolveKey} from 'forge/utils/selector.js';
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
          link.disabled || link.disabledWhen ||
          !Array.isArray(link.identityParameters) || link.identityParameters.length !== 1) continue;
      // An ID alone cannot establish the row-specific visibility of a native cell.
      if (column.cellProperties?.disabled || (Array.isArray(column.on) && column.on.some(action => action?.event === 'onVisible'))) continue;
      const [key] = link.identityParameters;
      if (typeof key !== 'string' || !key || !Object.hasOwn(link.parameters || {}, key)) continue;
      const field = link.parameters[key];
      if (field?.source !== 'row' || !field.selector) continue;
      // Reusable tabs have one wrapped ID. Additional row bindings require a
      // current native row. Fresh result links retain their literal inputs.
      const fresh = link.newInstance === true;
      if (fresh ? field.wrap !== undefined : field.wrap !== 'array') continue;
      const extras = Object.entries(link.parameters).filter(([name]) => name !== key);
      const alternateIdentity = field.selector !== 'id';
      if (alternateIdentity ? (
        field.selector !== column.id || fresh || !link.visibleWhen || extras.length !== 1 || extras[0][1]?.wrap !== 'array'
      ) : link.visibleWhen) continue;
      const companions = fresh ? [] : extras;
      const fixed = fresh ? extras : [];
      if (fixed.some(([name, value]) => !name || !parameterScalar(value))) continue;
      if (companions.length && (!supportsNativeRow(column) ||
          companions.some(([name, spec]) => !name || spec?.source !== 'row' ||
            typeof spec.selector !== 'string' || !spec.selector.trim() ||
            spec.wrap !== 'array'))) continue;
      // A rejected relative target makes only that link ineligible for restoration.
      let windowKey;
      try { windowKey = resolveScopedWindowKey(link.windowKey, owner); } catch { continue; }
      links.push({container, path, column, key, fixed, companions, fresh, windowKey, alternateIdentity,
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
  const companions = link.companions || [];
  if (entry?.windowKey !== link.windowKey || !Array.isArray(entry.identityParameters) || entry.identityParameters.length !== 1 ||
      entry.identityParameters[0] !== link.key ||
      Object.keys(entry.parameters || {}).length !== 1 + link.fixed.length + companions.length ||
      !Object.hasOwn(entry.parameters, link.key) ||
      !companions.every(([name])=>Object.hasOwn(entry.parameters, name)) ||
      !link.fixed.every(([name,value])=>entry.parameters[name] === value)) return;
  const value = entry.parameters[link.key];
  const id = link.fresh ? value : Array.isArray(value) && value.length === 1 ? value[0] : undefined;
  if (Number.isSafeInteger(id) && id > 0) return id;
}

function parameterScalar(value) {
  return typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value);
}

function positiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

function supportsNativeRow(column) {
  return column.type === 'link' && column.format !== 'relationCount' && !column.link.revision &&
    !column.hiddenInThemes?.length && !column.disabledWhen && !column.readOnlyWhen &&
    !column.on?.some?.(action=>['onValue', 'onProperties', 'onReadonly'].includes(action?.event));
}

function parametersMatch(parameters, expected) {
  return Object.keys(parameters || {}).length === Object.keys(expected).length &&
    Object.entries(expected).every(([name, value]) => {
      if (!Object.hasOwn(parameters, name)) return false;
      const actual = parameters[name];
      return Array.isArray(value)
        ? Array.isArray(actual) && value.length === actual.length &&
          value.every((item, index) => Object.hasOwn(actual, index) && item === actual[index])
        : actual === value;
    });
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

function tableTarget(link, ownerContext, id) {
  try {
    let context = ownerContext;
    const scopes = [];
    for (const container of link.path) {
      const ref = resolveDynamicDataSourceRef(container, context, context.identity?.dataSourceRef);
      if (ref && !context.metadata?.dataSource?.[ref]) return null;
      context = resolveChildContext(context, ref);
      scopes.push({container, context});
    }
    const control = context?.signals?.control;
    const status = control?.peek();
    if (!control || status?.error) return null;
    const pending = !status?.loaded || status.loading || status.stale || status.inactive;
    const visible = scopes.every(({container, context})=>{
      const {hiddenWhen, permissionBoundary} = container;
      if (!pending) return isContainerVisible(container, context) && permissionBoundaryAllows(permissionBoundary, context);
      return pendingCondition(getDashboardVisibleWhen(container), context, true) &&
        (!hiddenWhen || !pendingCondition(hiddenWhen, context, false)) &&
        pendingCondition(permissionBoundary?.visibleWhen, context, true);
    });
    if (!visible) return null;
    if (pending) return {pending:control};
    const rows = context.signals.collection?.peek();
    const matches = Array.isArray(rows) ? rows.filter(row=>(
      link.alternateIdentity ? row && resolveKey(row, link.column.id) : row?.id
    ) === id) : [];
    if (!matches.length || (!link.alternateIdentity && matches.length !== 1)) return null;
    let target;
    for (const row of matches) {
      const value = resolveKey(row, link.column.id);
      if (link.alternateIdentity && !evaluatePlainVisibleWhen(link.column.link.visibleWhen, context, row)) return null;
      const resolved = resolveTableLink({column:link.column, context, row, value});
      if (resolved?.kind !== 'window' || recordId({...resolved, windowKey:link.windowKey}, link) !== id) return null;
      for (const [name, spec] of link.companions) {
        const parameter = resolved.parameters[name];
        if (link.alternateIdentity) {
          if (!Array.isArray(parameter) || parameter.length !== 1 || !positiveId(parameter[0])) return null;
        } else if (spec.wrap === 'array' ? !Array.isArray(parameter) || !parameter.length || !Array.from(parameter).every(parameterScalar)
          : !parameterScalar(parameter)) return null;
      }
      if (target && !parametersMatch(target.parameters, resolved.parameters)) return null;
      target = resolved;
    }
    return {context, target};
  } catch (error) {
    if (!(error instanceof MissingDataSourceReferenceError)) throw error;
    return null;
  }
}

function nestedTarget(link, context, id) {
  return link.column ? tableTarget(link, context, id) : metricTarget(link, context, id);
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
  const rootVisit = useMemo(() => ({rootId, visit}), [rootId, visit]);
  const metadata = rootId && findMetadataSignal(rootId)?.value;
  const links = useMemo(()=>listLinks(metadata, metadata?.resource?.uri || root?.windowKey),
    [metadata, root?.windowKey]);
  const selected = rootId && selectedTabId.value;
  const tabs = rootId ? activeWindows.value : [];
  const handled = useRef(null);
  const failedNested = useRef(null);
  const [restoringNested, setRestoringNested] = useState(null);
  const [rootRead, setRootRead] = useState(null);
  // A user can select another record without starting a new section visit.
  // Restore the address now shown in history if the root is replaced.
  const currentDetail = navigation?.currentDetail ?? visit?.detail;
  const [recordAddress, metricAddress] = useMemo(()=>splitAddress(currentDetail),[currentDetail]);
  const requested = useMemo(()=>fromAddress(links, recordAddress),[links,recordAddress]);
  const pending = handled.current !== rootVisit && requested;
  // Wait for the normal list read, including its account and visibility gates.
  // Never issue a second fetch or reopen a link on a later list refresh.
  const ref = pending && resolveDynamicDataSourceRef(pending.link.container,
    {signals:{windowForm:findFormSignal(rootId + ':windowForm')}});
  const status = ref && findControlSignal(rootId + 'DS' + ref)?.value;
  if (pending && rootRead?.rootVisit === rootVisit) rootRead.control.value;
  const selectRecord = navigation?.selectRecord;
  const children = tabs.filter(tab=>tab.parentKey === rootId && tab.inTab !== false && !tab.windowScopeId);
  const selectedTab = tabs.find(tab=>tab.windowId === selected && tab.inTab !== false && !tab.windowScopeId);
  const restoration = restoringNested?.rootVisit === rootVisit ? restoringNested : null;
  const owner = restoration ? children.find(tab=>tab.windowId === restoration.ownerId)
    : children.find(tab=>tab.windowId === selectedTab?.parentKey);
  const ownerMetadata = owner && findMetadataSignal(owner.windowId)?.value;
  const itemLinks = useMemo(()=>{
    const key = ownerMetadata?.resource?.uri || owner?.windowKey;
    const tables = listLinks(ownerMetadata, key).filter(({column})=>supportsNativeRow(column));
    return [...metricLinks(ownerMetadata, key), ...tables];
  },
    [ownerMetadata, owner?.windowKey]);
  const itemRequest = fromAddress(itemLinks, metricAddress);
  const activeItemLinks = itemLinks.filter(link=>recordId(selectedTab, link));
  // Subscribe after the mounted context identifies the native read.
  restoration?.control?.value;
  useEffect(()=>{
    if (!rootId || !metadata || metadata.__provisionalInline || !links.length ||
      !activeWindows.peek().some(tab => tab.windowId === rootId)) return;
    if (restoration) {
      if (handled.current === rootVisit) return;
      if (selected !== restoration.ownerId) {
        handled.current = rootVisit;
        setRestoringNested(null);
        return;
      }
      if (owner && (!ownerMetadata || ownerMetadata.__provisionalInline)) return;
      const context = owner && getWindowContext(owner.windowId);
      if (owner && context?.metadata !== ownerMetadata) return;
      const result = itemRequest && context && nestedTarget(itemRequest.link, context, itemRequest.id);
      if (result?.pending) {
        if (restoration.control !== result.pending) setRestoringNested({...restoration, control:result.pending});
        return;
      }
      handled.current = rootVisit;
      setRestoringNested(null);
      if (result?.target) {
        const existing = !itemRequest.link.fresh && tabs.find(tab=>tab.parentKey === owner.windowId &&
          tab.inTab !== false && !tab.windowScopeId && recordId(tab, itemRequest.link) === itemRequest.id &&
          (!itemRequest.link.column || parametersMatch(tab.parameters, result.target.parameters)));
        if (existing) focusTab(existing.windowId);
        else result.context.handlers.window.openTarget({context:result.context, target:result.target});
      } else {
        failedNested.current = {rootVisit, selected};
      }
      return;
    }
    if (handled.current !== rootVisit) {
      const rowBound = !!requested?.link.companions.length;
      if (requested && !rowBound && !status?.error && (!status?.loaded || status.loading || status.stale || status.inactive)) return;
      if (!requested || (!rowBound && status?.error)) {
        handled.current = rootVisit;
        if (owner || children.includes(selectedTab)) focusTab(rootId);
        return;
      }
      const {id,link} = requested;
      const rootContext = getWindowContext(rootId);
      // A retained list can still report loaded while its context is remounting.
      // Keep the visit pending until the current owner can evaluate its link.
      if (!rootContext || rootContext.metadata !== metadata) return;
      const result = rowBound ? tableTarget(link, rootContext, id) : null;
      if (result?.pending) {
        if (rootRead?.rootVisit !== rootVisit || rootRead.control !== result.pending) {
          setRootRead({rootVisit, control:result.pending});
        }
        return;
      }
      if (rowBound ? !result?.target : !link.path.every(node=>isContainerVisible(node,rootContext))) {
        handled.current = rootVisit;
        return;
      }
      const child = !link.fresh && children.find(tab=>recordId(tab, link) === id &&
        (!rowBound || parametersMatch(tab.parameters, result.target.parameters)));
      if (child) {
        focusTab(child.windowId);
      } else if (rowBound) {
        result.context.handlers.window.openTarget({context:result.context, target:result.target});
      } else {
        const context = rootContext.Context(ref);
        const target = resolveTableLink({column:link.column, context, row:{id}, value:link.column.link.windowTitle || link.column.name || String(id)});
        if (target?.kind === 'window') context.handlers.window.openTarget({context, target});
      }
      if (metricAddress) {
        const opened = child || activeWindows.peek().find(tab=>tab.windowId === selectedTabId.peek() &&
          tab.parentKey === rootId && tab.inTab !== false && !tab.windowScopeId && recordId(tab, link) === id &&
          (!rowBound || parametersMatch(tab.parameters, result.target.parameters)));
        if (opened) {
          setRestoringNested({rootVisit, ownerId:opened.windowId});
          return;
        }
      }
      handled.current = rootVisit;
      return;
    }
    if (failedNested.current?.rootVisit === rootVisit && failedNested.current.selected === selected) return;
    failedNested.current = null;
    const child = owner || children.find(tab=>tab.windowId === selected);
    if (!child && selected !== rootId) return;
    let detail = '';
    if (child) {
      // Mutually exclusive tables can open identical targets. Apply the same
      // visibility check on click as on restore so the address can reopen.
      const context = getWindowContext(rootId);
      if (!context || context.metadata !== metadata) return;
      const visible = (link, id) => {
        if (!link.companions.length) return link.path.every(node => isContainerVisible(node, context));
        const target = tableTarget(link, context, id)?.target;
        return target && parametersMatch(child.parameters, target.parameters);
      };
      // Preserve the admitted column when two visible columns share a target.
      if (requested && recordId(child, requested.link) === requested.id && visible(requested.link, requested.id)) {
        detail = recordAddress;
      } else {
        for (const link of links) {
          const id = recordId(child, link);
          if (id && visible(link, id)) {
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
      const metric = candidates.find(link=>{
        const target = nestedTarget(link, context, recordId(selectedTab, link))?.target;
        return target && (!link.column || parametersMatch(selectedTab.parameters, target.parameters));
      });
      if (!metric) return;
      const address = metric.address(recordId(selectedTab, metric));
      if (!fromAddress(itemLinks, address)) return;
      detail = JSON.stringify([JSON.parse(detail), JSON.parse(address)]);
      if (detail.length > 512) return;
    }
    if (detail || navigation.hasRecord) selectRecord(detail);
  });
}
