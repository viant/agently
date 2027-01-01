import {useEffect, useMemo, useRef} from 'react';
import {activeWindows, findControlSignal, findMetadataSignal, findFormSignal, getWindowContext, selectedTabId, selectedWindowId} from 'forge/core';
import {isContainerVisible} from 'forge/components/visibleWhen.js';
import {resolveDynamicDataSourceRef} from 'forge/runtime/dataSourceRef.js';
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

export function useSectionRecord(root, navigation) {
  const visit = navigation?.visit;
  const rootId = visit && root?.windowId;
  const metadata = rootId && findMetadataSignal(rootId)?.value;
  const links = useMemo(()=>listLinks(metadata, metadata?.resource?.uri || root?.windowKey),
    [metadata, root?.windowKey]);
  const selected = rootId && selectedTabId.value;
  const handled = useRef(null);
  const requested = useMemo(()=>fromAddress(links, visit?.detail),[links,visit]);
  const pending = handled.current !== visit && requested;
  // Wait for the normal list read, including its account and visibility gates.
  // Never issue a second fetch or reopen a link on a later list refresh.
  const ref = pending && resolveDynamicDataSourceRef(pending.link.container,
    {signals:{windowForm:findFormSignal(rootId + ':windowForm')}});
  const status = ref && findControlSignal(rootId + 'DS' + ref)?.value;
  const selectRecord = navigation?.selectRecord;
  useEffect(()=>{
    if (!rootId || !metadata || metadata.__provisionalInline || !links.length) return;
    const tabs = activeWindows.peek();
    const children = tabs.filter(tab=>tab.parentKey === rootId && tab.inTab !== false && !tab.windowScopeId);
    if (handled.current !== visit) {
      if (requested && !status?.error && (!status?.loaded || status.loading || status.stale || status.inactive)) return;
      if (!requested || status?.error) {
        handled.current = visit;
        if (children.some(tab=>tab.windowId === selected)) focusTab(rootId);
        return;
      }
      const {id,link} = requested;
      const rootContext = getWindowContext(rootId);
      // A retained list can still report loaded while its context is remounting.
      // Keep the visit pending until the current owner can evaluate its link.
      if (!rootContext || rootContext.metadata !== metadata) return;
      handled.current = visit;
      if (!link.path.every(node=>isContainerVisible(node,rootContext))) return;
      const child = !link.fresh && children.find(tab=>recordId(tab, link) === id);
      if (child) return focusTab(child.windowId);
      const context = rootContext.Context(ref);
      const target = resolveTableLink({column:link.column, context, row:{id}, value:link.column.link.windowTitle || link.column.name || String(id)});
      if (target?.kind === 'window') context.handlers.window.openTarget({context, target});
      return;
    }
    const child = children.find(tab=>tab.windowId === selected);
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
        detail = visit.detail;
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
    if (detail || navigation.hasRecord) selectRecord(detail);
  }, [rootId, ref, status, requested, metadata, links, selected, visit, selectRecord, navigation?.hasRecord]);
}
