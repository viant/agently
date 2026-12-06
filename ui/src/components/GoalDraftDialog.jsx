import {Dialog} from 'forge/components';
import {Button, Typography, typographyProps, FieldLabel, Icon, anchoredPopoverProps} from 'forge/components';
import {Button as SelectorButton, MenuItem, TextArea} from '@blueprintjs/core';
import {Select} from '@blueprintjs/select';
import './dialogInteriors.css';
import React from 'react';

import { client } from '../services/agentlyClient';
import { refreshGoalFeed } from '../services/chatRuntime';
import { showToast } from '../services/httpClient';

const GOAL_TEMPLATES = [
  {
    id: 'outcome',
    label: 'Outcome',
    summary: 'Outcome-first autonomous goal',
    template: `/goal <desired end state> verified by <specific evidence>\nwhile preserving <constraints>.\nUse <allowed inputs, tools, or boundaries>.\nBetween iterations, <how Codex should choose the next best action>.\nIf blocked or no valid paths remain, <what Codex should report and what would unlock progress>.`,
  },
  {
    id: 'verification',
    label: 'Verification',
    summary: 'Lead with concrete proof of done',
    template: `/goal <desired end state>.\nVerified by <specific evidence or command output> while preserving <constraints>.\nUse <allowed inputs, tools, or boundaries>.\nBetween iterations, pick the next best action that increases verification confidence.\nIf blocked or no valid paths remain, report the blocker and the smallest thing that would unlock progress.`,
  },
  {
    id: 'constraints',
    label: 'Constraints',
    summary: 'Emphasize guardrails and safe boundaries',
    template: `/goal <desired end state> while preserving <constraints>.\nVerified by <specific evidence>.\nUse <allowed inputs, tools, or boundaries>.\nBetween iterations, prefer the highest-signal action that stays inside those constraints.\nIf blocked or no valid paths remain, report the blocker, rejected paths, and what would unlock forward motion.`,
  },
];

export default function GoalDraftDialog({ isOpen = false, conversationId = '', initialDraft = '', onClose = null, onCreated = null }) {
  const [selectedTemplate, setSelectedTemplate] = React.useState(GOAL_TEMPLATES[0].id);
  const [draft, setDraft] = React.useState(GOAL_TEMPLATES[0].template);
  const [saving, setSaving] = React.useState(false);
  const templateId = React.useId();
  const template = GOAL_TEMPLATES.find(item => item.id === selectedTemplate) || GOAL_TEMPLATES[0];

  React.useEffect(() => {
    if (!isOpen) return;
    const incoming = String(initialDraft || '').trim();
    if (incoming) {
      setDraft(incoming);
      return;
    }
    const template = GOAL_TEMPLATES.find((item) => item.id === selectedTemplate) || GOAL_TEMPLATES[0];
    setDraft(template.template);
  }, [initialDraft, isOpen, selectedTemplate]);

  const save = async () => {
    const id = String(conversationId || '').trim();
    const objective = String(draft || '').trim();
    if (!id || !objective) return;
    setSaving(true);
    try {
      try {
        await client.createGoal(id, { objective });
      } catch (err) {
        if (!/already exists/i.test(String(err?.message || err || ''))) throw err;
        await client.updateGoal(id, { objective });
      }
      await refreshGoalFeed(id);
      showToast('Autonomous goal created.', { intent: 'success' });
      onCreated?.(objective);
      onClose?.();
    } catch (err) {
      showToast(String(err?.message || err || 'Goal creation failed'), { intent: 'danger' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      isOpen={isOpen}
      onClose={() => {if (!saving) onClose?.();}}
      busy={saving}
      title="Create an autonomous goal"
      className="app-goal-draft-dialog"
    >
      <div className="app-goal-draft-shell bp6-dialog-body">
        <div className="app-goal-draft-header">
          <Typography as="p" typeRole="body" className="app-goal-draft-copy">
            Choose a template and describe the outcome, how to verify it, any limits or tools to use,
            and what the agent should report if it gets stuck.
          </Typography>
        </div>

        <div className="bp6-form-group app-goal-draft-template-select">
          <FieldLabel id={`${templateId}-label`}>Template</FieldLabel>
          <Select items={GOAL_TEMPLATES} itemsEqual="id" initialActiveItem={template} filterable={false} fill
            menuProps={{'aria-labelledby':`${templateId}-label`}} popoverContentProps={{tabIndex:-1}}
            popoverProps={anchoredPopoverProps({minimal:true,captureDismiss:true,matchTargetWidth:true,popoverClassName:'forge-dropdown-menu'})}
            onItemSelect={item => setSelectedTemplate(item.id)}
            itemRenderer={(item,{handleClick,handleFocus,id,modifiers,ref}) => <MenuItem key={item.id} ref={ref} id={id}
              roleStructure="listoption" selected={selectedTemplate===item.id} active={modifiers.active}
              onClick={handleClick} onFocus={handleFocus} text={item.label}/> }>
            <SelectorButton fill alignText="left" className="forge-button forge-dropdown-trigger"
              data-forge-part="input" {...typographyProps('body')} aria-labelledby={`${templateId}-label ${templateId}-value`}
              text={<span id={`${templateId}-value`}>{template.label}</span>} rightIcon={<Icon name="lucide:chevron-down"/>}/>
          </Select>
          <Typography as="p" typeRole="metadata" className="app-goal-draft-template-summary">{template.summary}</Typography>
        </div>

        <div className="bp6-form-group app-goal-draft-editor"><FieldLabel htmlFor="goal-draft-textarea">Goal draft</FieldLabel>
          <TextArea fill {...typographyProps('body')}
            id="goal-draft-textarea"
            className="forge-textarea forge-textarea--resizable app-goal-draft-textarea" data-forge-part="input"
            value={draft}
            onChange={(event) => setDraft(String(event?.target?.value || ''))}
            rows={9}
          />
        </div>

      </div>
        <div className="bp6-dialog-footer"><div className="bp6-dialog-footer-actions">
          <Button variant="ghost" onClick={() => onClose?.()} disabled={saving}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save} loading={saving} disabled={saving || !String(draft || '').trim()}>
            {saving ? 'Creating…' : 'Create goal'}
          </Button>
        </div></div>
    </Dialog>
  );
}
