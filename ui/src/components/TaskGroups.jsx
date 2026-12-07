import React from 'react';
import RequestReviewDialog, {ReviewAction} from './RequestReviewDialog.jsx';

export function TaskGroups({groups, onChoose}) {
  return groups.map(group => (
    <section key={group.id} aria-label={group.label} className="app-task-group">
      <strong className="app-approval-title">{group.label}{group.count ? ` (${group.count})` : ''}</strong>
      {group.error ? <div role="status">Tasks unavailable. <ReviewAction minimal small onClick={group.retry}>Retry</ReviewAction></div>
        : group.loading ? <div role="status">Loading tasks…</div>
          : !group.items.length ? <div className="app-approval-subtitle">No pending tasks</div>
            : <div className="app-approval-list">
              {group.items.map(item => <button key={item.id} className="app-approval-row" type="button"
                onClick={() => {group.choose(item); onChoose();}}>
                <div className="app-approval-title">{item.title}</div>
                {item.subtitle && <div className="app-approval-subtitle">{item.subtitle}</div>}
              </button>)}
            </div>}
      {(group.previous || group.next) && !group.error && <div className="app-approval-pagination">
        <ReviewAction minimal small disabled={!group.previous} onClick={group.previous}>Previous</ReviewAction>
        <ReviewAction minimal small disabled={!group.next} onClick={group.next}>Next</ReviewAction>
      </div>}
    </section>
  ));
}

export function TaskDialog({tasks, appearance}) {
  if (!tasks?.selected) return null;
  const {View, source, item, callTool} = tasks.selected;
  return <RequestReviewDialog isOpen appearance={appearance} title={item.title} onClose={tasks.close}>
    <div className="app-approval-dialog">
      <View key={JSON.stringify([source.id, item.id])} taskID={item.id} callTool={callTool} onDecision={tasks.complete}/>
    </div>
  </RequestReviewDialog>;
}
