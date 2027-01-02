import React from 'react';
import {createPortal} from 'react-dom';
import {ShellHistory} from './ShellHeader.jsx';
import WorkspaceSettingsDestination,{isWorkspaceSettingsWindow} from './WorkspaceSettingsDestination';
import PersonalWorkspaceTiles from './PersonalWorkspaceTiles';
import {EmptyState, WindowManager, Icon, typographyProps} from 'forge/components';
import {activeWindows} from 'forge/core';
import {useSignals} from '@preact/signals-react/runtime';
import {sectionWindowIds} from './sectionWindowTree.js';
import {useSectionRecord} from '../hooks/useSectionRecord.js';
import ReportWindow, {isReportWindow} from './ReportWindow.jsx';
import ConversationAuditWindow, {isConversationAuditWindow} from './ConversationAuditDestination.jsx';

// App destinations share the visible section pane. Conversation-owned outputs
// keep their separate retained viewer and do not select the primary route.
export default function AppSectionContent({window: entry, title = 'Workspace', error = '', headerMount, noHeaderTabs = false, overview, content, navigation, onCloseWindow}) {
  useSignals();
  useSectionRecord(entry, navigation);
  const owned = sectionWindowIds(activeWindows.value, entry?.windowId);
  return <section className="app-section-page" data-agently-presentation="legacy" aria-label={title}>
    {noHeaderTabs && headerMount && navigation?.visit && (navigation.hasRecord || navigation.canGoForward) &&
      createPortal(<ShellHistory history={navigation}/>,headerMount)}
    {entry ? <WindowManager includeHosted onCloseWindow={onCloseWindow} workspaceRuntime={noHeaderTabs ? {tabVisibility:'never'} : headerMount ? {
      tabMount:headerMount, tabListClassName:'app-shell-viewer-tabs', tabItemClassName:'app-shell-viewer-tab',
      renderTabLabel:window=><><Icon name="lucide:file-text"/><span {...typographyProps('label')}>{window.windowTitle || window.windowKey}</span></>,
    } : {}} windowFilter={window => !window.windowScopeId && owned.has(window.windowId)}
      renderWindowContent={({window, defaultContent}) => isWorkspaceSettingsWindow(window) ? <WorkspaceSettingsDestination key={window.windowId}/> : isConversationAuditWindow(window)
        ? <ConversationAuditWindow key={window.windowId}/>
        : isReportWindow(window) ? <ReportWindow key={window.windowId} window={window}/> : defaultContent}/>
      : content && !error ? content : overview ? <PersonalWorkspaceTiles title={overview.title} groups={overview.groups} onSelect={overview.onSelect} onManage={overview.onManage}/> : <div className="app-section-empty">
        <EmptyState
          tone={error ? 'danger' : 'muted'}
          icon={error ? 'lucide:circle-alert' : 'lucide:layout-grid'}
          title={error ? 'Destination unavailable' : title}
          description={error || 'Choose a destination from the menu.'}
        />
      </div>}
  </section>;
}
