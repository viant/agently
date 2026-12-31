export const workspaceApplicationKey = app => JSON.stringify([app.providerIdentity || '', app.id]);
export const workspaceMenuKey = (app, path) => JSON.stringify([app.providerIdentity || '', app.id, ...path]);

// Group the visible projection only. Executable destinations and application
// context remain in the original admitted layout; references grant no access.
export function layoutNavigationGroups(layout, applications = [], preferences = {}) {
  return layoutNavigationPlacements(layout, applications, preferences).groups;
}

export function layoutNavigationPlacements(layout, applications = [], preferences = {}) {
  const groups = layout?.left?.navigation?.groups;
  const actions = layout?.topbar?.actions;
  const items = layout?.topbar?.items;
  const hasGroups = Array.isArray(groups) && groups.length > 0;
  const hasHeader = Array.isArray(items) && items.length > 0;
  if (!hasGroups && !hasHeader) return {groups: null, actions};
  // Reserve header paths before expanding the sidebar's catch-all group.
  const header = hasHeader && {items};
  const definitions = hasHeader ? [header, ...(hasGroups ? groups : [])] : groups;
  const byApp = new Map();
  for (const application of applications) {
    const key = workspaceApplicationKey(application);
    if (!byApp.has(key)) byApp.set(key, application);
  }
  const references = definitions.map(group => (group.items || []).flatMap(reference => {
    const {providerIdentity, applicationId, menuPath} = reference;
    const application = byApp.get(workspaceApplicationKey({providerIdentity, id: applicationId}));
    if (!application || !menuPath?.length) return [];
    const children = menuPath.at(-1) === '*';
    const path = children ? menuPath.slice(0, -1) : menuPath;
    let menu, disabled = !!application.disabled;
    let menus = application.menus;
    for (const id of path) {
      menu = menus?.find(item => item.id === id);
      if (!menu) return [];
      disabled ||= !!menu.disabled;
      menus = menu.children;
    }
    if (children && !menus?.length) return [];
    return [{application, menu, path, disabled, children, title: reference.title}];
  }));
  // Reserve explicit placements across groups before expanding any parent.
  // A curated item can be moved or renamed without appearing twice.
  const placed = new Set();
  for (const items of references) {
    for (const {application, path} of items) {
      // Keep paths already represented by a group out of a broader expansion.
      for (let length = 1; length <= path.length; length++) {
        placed.add(workspaceMenuKey(application, path.slice(0, length)));
      }
    }
  }
  const headerActions = [];
  const actionIds = new Set((actions || []).map(item => item.id));
  const navigation = definitions.flatMap((group, index) => {
    const entries = [];
    const seen = new Set();
    for (const {application, menu, path, disabled, children, title} of references[index]) {
      if (children) {
        const visible = menu ? menu.children : application.menus;
        for (const child of visible || []) {
          const key = workspaceMenuKey(application, [...path, child.id]);
          if (placed.has(key)) continue;
          placed.add(key);
          entries.push({key, application, parentPath: path,
            menu: disabled ? {...child, disabled: true} : child,
            title: preferences.menuLabels?.[key] || child.title});
        }
        continue;
      }
      const key = workspaceMenuKey(application, path);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({key, application, menu: disabled && !menu.disabled ? {...menu, disabled} : menu, parentPath: path.slice(0, -1),
        title: preferences.menuLabels?.[key] || title || menu.title});
    }
    if (group === header) {
      for (const {application, menu, title} of entries) {
        // Existing shell actions own their IDs. A placement cannot redirect them.
        if (!menu.action || !menu.id || actionIds.has(menu.id)) continue;
        actionIds.add(menu.id);
        headerActions.push({...menu, title, applicationId: application.id, providerIdentity: application.providerIdentity || ''});
      }
      return [];
    }
    return entries.length ? [{...group, entries}] : [];
  });
  return {groups: hasGroups ? navigation : null, actions: headerActions.length ? [...headerActions, ...(actions || [])] : actions};
}

// Display names are a projection of the authorized layout. Theme defaults are
// workspace-owned metadata; an explicit personal name has the final say.
export function resolveLayoutLabels(layout, themeId = '', preferences = {}) {
  if (!layout) return layout;
  const defaults = layout.left?.navigation?.labelsByTheme?.[themeId] || {};
  const applications = (layout.applications || []).map(app => {
    const visit = (items, parents = []) => {
      if (!items) return items;
      const result = items.map(item => {
        const path = [...parents, item.id];
        const children = visit(item.children, path);
        const key = workspaceMenuKey(app, path);
        const title = preferences.menuLabels?.[key] || defaults[key] || item.title;
        return title === item.title && children === item.children ? item : {...item, title, ...(children ? {children} : {})};
      });
      return result.every((item, index) => item === items[index]) ? items : result;
    };
    const menus = visit(app.menus);
    const title = preferences.applicationLabels?.[workspaceApplicationKey(app)] || app.title;
    return menus === app.menus && title === app.title ? app : {...app, title, menus};
  });
  return applications.every((app, index) => app === layout.applications[index]) ? layout : {...layout, applications};
}

// Navigation URLs come from trusted catalogs; still reject executable schemes
// and credentials, and allow plain HTTP only for local development hosts.
export function resolveLayoutURL(action = {}) {
  const raw = action?.type === 'url' ? action.url : '';
  if (typeof raw !== 'string' || !raw || raw.trim() !== raw || /[\\\s]/.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.username || url.password) return '';
    const loopback = url.hostname === 'localhost' || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
    return url.protocol === 'https:' || (url.protocol === 'http:' && loopback) ? url.href : '';
  } catch (_) { return ''; }
}

export function openLayoutURL(action) {
  const url = resolveLayoutURL(action);
  if (!url) return false;
  window.open(url, '_blank', 'noopener,noreferrer');
  return true;
}

// Route identities come from catalog IDs, never executable window keys or inputs.
export function layoutWindowDestinations(layout = {}) {
  const destinations = [];
  for (const app of layout.applications || []) {
    const visit = (menus, path = [], disabled = app.disabled) => {
      for (const menu of menus || []) {
        const ids = [...path, menu.id];
        if (menu.children?.length) visit(menu.children, ids, disabled || menu.disabled);
        else if (['window', 'report'].includes(menu.action?.type)) destinations.push({...menu, applicationId: app.id,
          destination: JSON.stringify([app.id, ...ids]), disabled: !!(disabled || menu.disabled)});
      }
    };
    visit(app.menus);
  }
  return destinations;
}
