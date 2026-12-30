import {expect, it} from 'vitest';
import {
  emptyPresentation,
  layoutPresentation,
  workflowPresentation,
  selectTaskProviders,
} from './workflowPresentation';
const local = {
  id: 'workspace-assignments',
  activation: 'workspace',
  label: 'Pending',
  presentation: {renderer: 'assignment'},
};
const custom = {id: 'external'};
const inputs = [local, custom];
const select = (spec) => selectTaskProviders(inputs, [], workflowPresentation(spec));
it('requires explicit activation even if a planner exists', () => {
  expect(
    selectTaskProviders(
      inputs,
      [{action: {resourceUri: 'window://workspace/featurePlan'}}],
      workflowPresentation()
    )
  ).toEqual([custom]);
  for (const bell of [
    {enabled: false, provider: local.id},
    {enabled: true, provider: 'unknown'},
    {provider: local.id},
  ])
    expect(select({bell})).toEqual([custom]);
});
it('keeps the registered transport and presentation fields, independent of the sidebar title', () => {
  const sources = select({
    bell: {
      provider: local.id,
      enabled: true,
      label: 'Requests',
      endpoint: 'https://example.invalid',
      countTool: 'bad',
    },
  });
  expect(sources).toEqual([
    {...local, label: 'Requests', presentation: {renderer: 'assignment', label: 'Requests'}},
    custom,
  ]);
});
it('allows custom states, labels and output ports', () => {
  const rule = {
    renderer: 'slides',
    actions: [{outcome: 'approve', label: 'Publish'}],
    export: {format: 'pptx', label: 'Save', state: 'published'},
  };
  const {states, reviews, exportsByState} = workflowPresentation({
    states: {checking: {review: true, label: 'Check'}},
    reviews: {briefing: rule},
  });
  expect(states.get('checking')).toMatchObject({review: true, label: 'Check'});
  expect(exportsByState.get('published')).toBe(reviews.get('briefing'));
  expect(reviews.get('briefing')).toMatchObject(rule);
});
it('does not turn incomplete configuration into a review action', () => {
  for (const rule of [
    null,
    {},
    {renderer: 'text', actions: [{label: 'Release'}]},
    {renderer: 'slides', actions: [{outcome: 'approve', label: 'Confirm'}], export: {format: 'pptx'}},
  ])
    expect(workflowPresentation({reviews: {x: rule}}).reviews.size).toBe(0);
});

it('keeps explicit navigation and enabled review windows together without changing the existing action', () => {
  const spec = {
    bell: {
      provider: local.id,
      enabled: true,
      title: 'Review center',
      icon: 'lucide:clipboard',
      shortcuts: ['tickets', 'gone', 'disabled', 'external'],
    },
  };
  const entry = {
    id: 'tickets',
    parameters: {workflowUI: spec},
    action: {type: 'window', windowKey: 'ticketList', refreshDataSources: ['existing']},
  };
  const actions = [
    entry,
    {id: 'disabled', disabled: true, action: {type: 'window'}},
    {id: 'external', action: {type: 'url'}},
  ];
  const presentation = layoutPresentation([], actions);
  expect(presentation.bell).toMatchObject({
    icon: 'lucide:clipboard',
    title: 'Review center',
    windows: [entry],
  });
  expect(presentation.bell.windows[0]).toBe(entry);
  expect(selectTaskProviders([custom, local], actions, presentation)).toEqual([custom, local]);
  expect(layoutPresentation([], [{...entry, disabled: true}]).bell).toBeNull();
  expect(layoutPresentation([entry], actions).bell).toBeNull();
});

it('retains the original activation contract for other installed providers', () => {
  const configured = {...custom, requiresWindow: 'window://example/tickets'};
  expect(selectTaskProviders([configured, local], [], emptyPresentation)).toEqual([]);
  expect(
    selectTaskProviders(
      [configured, local],
      [{action: {resourceUri: configured.requiresWindow}}],
      emptyPresentation
    )
  ).toEqual([configured]);
});

it('allows optional windows and old task sources to coexist without polling a new provider', () => {
  const entry = {id: 'existing', action: {type: 'window', windowKey: 'inbox'}};
  const spec = {bell: {enabled: true, shortcuts: ['existing'], title: 'Reviews'}};
  const presentation = layoutPresentation([{parameters: {workflowUI: spec}}], [entry]);
  expect(presentation.bell.windows).toEqual([entry]);
  expect(selectTaskProviders([custom, local], [entry], presentation)).toEqual([custom]);
  expect(layoutPresentation([{disabled: true, parameters: {workflowUI: spec}}], [entry])).toBe(
    emptyPresentation
  );
});
