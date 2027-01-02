// @vitest-environment jsdom
import {afterEach, expect, it, vi} from 'vitest';
import {act, cleanup, renderHook} from '@testing-library/react';
import {
  activeWindows, getCollectionSignal, getControlSignal, getMetadataSignal, removeWindow,
  selectedTabId, selectedWindowId, setWindowContext,
} from 'forge/core';
import {useSectionRecord} from './useSectionRecord.js';

const directory = {windowId:'history-directory', windowKey:'window://example/directory'};
const group = {
  windowId:'history-group', windowKey:'window://example/group', parentKey:directory.windowId,
  identityParameters:['GroupId'], parameters:{GroupId:[7], Region:[3]},
};
const entry = {
  windowId:'history-entry', windowKey:'window://example/entry', parentKey:group.windowId,
  identityParameters:['EntryId'], parameters:{EntryId:[11], GroupId:[7]},
};
const groupAddress = ['groups', 'name', 'GroupId', 7];
const entryAddress = ['entries', 'name', 'EntryId', 11];
const nestedAddress = JSON.stringify([groupAddress, entryAddress]);

function select(tab) {
  selectedWindowId.value = selectedTabId.value = tab.windowId;
}

function setupList(owner, target, {
  id, row, companion, rows = [row], allowed = true, loaded = true, boundary, column,
}) {
  const identity = target.identityParameters[0];
  const [companionName, selector, wrap] = companion;
  const metadata = {
    dataSource:{[id]:{}},
    view:{content:{
      id, dataSourceRef:id,
      visibleWhen:{source:'authorization', field:'canBrowse', equals:true},
      ...(boundary && {permissionBoundary:{visibleWhen:{source:'authorization', field:'canEnter', equals:true}}}),
      table:{columns:[{
        id:'name', name:'Name', type:'link',
        link:{
          kind:'window', windowKey:target.windowKey,
          identityParameters:[identity],
          parameters:{
            [identity]:{source:'row', selector:'id', wrap:'array'},
            [companionName]:{source:'row', selector, wrap},
          },
        },
        ...column,
      }]},
    }},
  };
  const sourceId = owner.windowId + 'DS' + id;
  const control = getControlSignal(sourceId);
  const collection = getCollectionSignal(sourceId);
  control.value = {loaded, loading:!loaded};
  collection.value = loaded ? rows : [];
  getMetadataSignal(owner.windowId).value = metadata;
  const openTarget = vi.fn(({target: opened}) => {
    const tab = {...target, windowKey:opened.windowKey, parameters:opened.parameters};
    activeWindows.value = [...activeWindows.peek(), tab];
    select(tab);
  });
  const context = {
    metadata, identity:{windowId:owner.windowId, dataSourceRef:id, dataSourceId:sourceId},
    authorization:{canBrowse:allowed, canEnter:boundary === 'allowed'}, signals:{control, collection},
    handlers:{window:{openTarget}},
    Context:() => context,
  };
  setWindowContext(owner.windowId, context);
  return {
    openTarget,
    finishRead() {
      collection.value = rows;
      control.value = {loaded:true};
    },
  };
}

function setupDirectory(allowed = true) {
  return setupList(directory, group, {
    id:'groups', row:{id:7, name:'Group Seven', regionId:3}, companion:['Region', 'regionId', 'array'], allowed,
  });
}

function setupGroup(options) {
  return setupList(group, entry, {
    id:'entries', row:{id:11, name:'Entry Eleven', groupId:7}, companion:['GroupId', 'groupId', 'array'],
    ...options,
  });
}

function mount(detail = '') {
  const navigation = {visit:{detail}, hasRecord:!!detail, selectRecord:vi.fn()};
  return {...renderHook(() => useSectionRecord(directory, navigation)), selectRecord:navigation.selectRecord};
}

afterEach(() => {
  cleanup();
  for (const tab of [entry, group, directory]) removeWindow(tab.windowId);
  activeWindows.value = [];
  selectedTabId.value = selectedWindowId.value = null;
});

it('restores a guarded table link with companion parameters from the native row', () => {
  const {openTarget} = setupDirectory();
  activeWindows.value = [directory];
  select(directory);

  mount(JSON.stringify(groupAddress));

  expect(openTarget).toHaveBeenCalledTimes(1);
  expect(openTarget).toHaveBeenCalledWith(expect.objectContaining({
    target:expect.objectContaining({windowKey:group.windowKey, parameters:group.parameters}),
  }));
  expect(selectedWindowId.peek()).toBe(group.windowId);
});

it('publishes a nested table address only for a tab matching the native row parameters', () => {
  setupDirectory();
  setupGroup();
  activeWindows.value = [directory, group, {...entry, parameters:{...entry.parameters, GroupId:[99]}}];
  select(directory);
  const history = mount();

  act(() => select(entry));
  history.rerender();
  expect(history.selectRecord).not.toHaveBeenCalled();

  act(() => {activeWindows.value = [directory, group, entry];});
  history.rerender();
  expect(history.selectRecord).toHaveBeenLastCalledWith(nestedAddress);
});

it.each([true, false])('waits for the guarded nested table and opens an entry only when visible (%s)', allowed => {
  const groupList = setupDirectory();
  const entryList = setupGroup({allowed, loaded:false});
  activeWindows.value = [directory];
  select(directory);

  const history = mount(nestedAddress);
  expect(groupList.openTarget).toHaveBeenCalledTimes(1);
  expect(selectedWindowId.peek()).toBe(group.windowId);
  expect(entryList.openTarget).not.toHaveBeenCalled();

  act(() => entryList.finishRead());
  history.rerender();
  if (allowed) {
    expect(entryList.openTarget).toHaveBeenCalledTimes(1);
    expect(entryList.openTarget).toHaveBeenCalledWith(expect.objectContaining({
      target:expect.objectContaining({windowKey:entry.windowKey, parameters:entry.parameters}),
    }));
  } else {
    expect(entryList.openTarget).not.toHaveBeenCalled();
  }
  expect(selectedWindowId.peek()).toBe(allowed ? entry.windowId : group.windowId);
});

it('restores and publishes a wrapped companion from the nested native row', () => {
  setupDirectory();
  const {openTarget} = setupGroup({companion:['GroupId', 'groupId', 'array']});
  activeWindows.value = [directory];
  select(directory);

  const history = mount(nestedAddress);
  history.rerender();

  expect(openTarget).toHaveBeenCalledTimes(1);
  expect(openTarget).toHaveBeenCalledWith(expect.objectContaining({
    target:expect.objectContaining({parameters:{EntryId:[11], GroupId:[7]}}),
  }));
  expect(history.selectRecord).toHaveBeenLastCalledWith(nestedAddress);
});

it('restores a top-level tab from a wrapped identity and wrapped companion', () => {
  const {openTarget} = setupList(directory, group, {
    id:'groups', row:{id:7, name:'Group Seven', regionId:3}, companion:['Region', 'regionId', 'array'],
  });
  activeWindows.value = [directory];
  select(directory);

  mount(JSON.stringify(groupAddress));

  expect(openTarget).toHaveBeenCalledWith(expect.objectContaining({
    target:expect.objectContaining({parameters:{GroupId:[7], Region:[3]}}),
  }));
});

it.each([
  ['missing row', {rows:[]}],
  ['missing companion', {row:{id:11, name:'Entry Eleven'}}],
  ['hidden column', {column:{visible:false}}],
  ['permission boundary', {boundary:'denied'}],
  ['ambiguous row', {rows:[
    {id:11, name:'Entry Eleven', groupId:7},
    {id:11, name:'Other Entry', groupId:99},
  ]}],
])('rejects a nested address with a %s', (_reason, options) => {
  setupDirectory();
  const {openTarget} = setupGroup(options);
  activeWindows.value = [directory];
  select(directory);

  const history = mount(nestedAddress);
  history.rerender();

  expect(openTarget).not.toHaveBeenCalled();
  expect(selectedWindowId.peek()).toBe(group.windowId);
  expect(history.selectRecord).not.toHaveBeenCalled();
});

const relatedGroupRow = {id:21, relatedId:7, regionId:3, available:true};
const relatedGroupAddress = JSON.stringify(['groups', 'relatedId', 'GroupId', 7]);

function setupRelatedGroups(rows, allowed = true) {
  return setupList(directory, group, {
    id:'groups', rows, companion:['Region', 'regionId', 'array'], allowed,
    column:{
      id:'relatedId',
      link:{
        kind:'window', windowKey:group.windowKey, identityParameters:['GroupId'],
        visibleWhen:{source:'row', field:'available', equals:true},
        parameters:{
          GroupId:{source:'row', selector:'relatedId', wrap:'array'},
          Region:{source:'row', selector:'regionId', wrap:'array'},
        },
      },
    },
  });
}

it('restores and publishes a related record when repeated visible rows resolve the same safe target', () => {
  const {openTarget} = setupRelatedGroups([relatedGroupRow, {...relatedGroupRow, id:22}]);
  activeWindows.value = [directory];
  select(directory);

  const history = mount(relatedGroupAddress);
  history.rerender();

  expect(openTarget).toHaveBeenCalledTimes(1);
  expect(openTarget).toHaveBeenCalledWith(expect.objectContaining({
    target:expect.objectContaining({parameters:group.parameters}),
  }));
  expect(history.selectRecord).toHaveBeenLastCalledWith(relatedGroupAddress);
});

it.each([
  ['conflicting companion', {...relatedGroupRow, id:22, regionId:4}, true],
  ['invalid companion', {...relatedGroupRow, id:22, regionId:0}, true],
  ['denied cell link', {...relatedGroupRow, id:22, available:false}, true],
  ['denied table', {...relatedGroupRow, id:22}, false],
])('rejects a related record with a %s', (_reason, secondRow, allowed) => {
  const {openTarget} = setupRelatedGroups([relatedGroupRow, secondRow], allowed);
  activeWindows.value = [directory];
  select(directory);

  mount(relatedGroupAddress);

  expect(openTarget).not.toHaveBeenCalled();
  expect(selectedWindowId.peek()).toBe(directory.windowId);
});
