// @vitest-environment jsdom
import React,{act} from 'react';
import {expect,it,vi} from 'vitest';
import {showDesignSystemToast} from './designSystemToast.jsx';
import {showToast} from './httpClient.js';

it('uses the native themed Toast portal, announces failures and keeps keyboard focus',async()=>{
  vi.useFakeTimers();
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const owner=document.documentElement;
  owner.classList.add('agently-application');
  owner.dataset.agentlyTheme='design-system-2';
  const field=document.createElement('input');document.body.append(field);field.focus();
  let dismiss;
  // The native create() promise resolves after React mounts the imperative owner.
  let ready;
  await act(async()=>{ready=showDesignSystemToast(owner,'Options unavailable',{intent:'danger',ttlMs:4000});await Promise.resolve();});
  await act(async()=>{dismiss=await ready;});
  const toast=document.querySelector('.bp6-toast');
  expect(toast).toBeTruthy();
  expect(toast.closest('.bp6-portal').parentElement).toBe(document.body);
  expect(toast.classList.contains('bp6-intent-danger')).toBe(true);
  expect(toast.querySelector('[role=alert]').textContent).toBe('Options unavailable');
  expect(toast.querySelector('svg')).toBeTruthy();
  expect(toast.querySelector('button[aria-label=Close]')).toBeNull();
  expect(document.activeElement).toBe(field);
  await act(async()=>vi.advanceTimersByTimeAsync(4000));
  expect(toast.classList.contains('bp6-toast-exit')).toBe(true);
  await act(async()=>vi.advanceTimersByTimeAsync(400));
  expect(document.querySelector('.bp6-toast')).toBeNull();
  await act(async()=>dismiss());
  vi.useRealTimers();
  field.remove();owner.classList.remove('agently-application');delete owner.dataset.agentlyTheme;
});

it('routes only opted-in notices to the native bottom-center stack', async () => {
  const owner = document.documentElement;
  owner.classList.add('agently-application');
  owner.dataset.agentlyComponentSystem = 'shared';
  const locate = (message) => [...document.querySelectorAll('.bp6-toast')]
    .find((toast) => toast.textContent === message);
  let dismissDefault, dismissCentered;
  try {
    await act(async () => {
      dismissDefault = showToast('Existing notice', {ttlMs: 10000});
      dismissCentered = showToast('Centered notice', {
        intent: 'success', placement: 'bottom-center', ttlMs: 10000,
      });
      await vi.dynamicImportSettled();
    });
    const defaultOwner = locate('Existing notice').closest('.bp6-toast-container');
    const centeredToast = locate('Centered notice');
    const centeredOwner = centeredToast.closest('.bp6-toast-container');
    expect(defaultOwner.classList.contains('bp6-toast-container-right')).toBe(true);
    expect(centeredOwner.classList.contains('bp6-toast-container-bottom')).toBe(true);
    expect(centeredOwner.classList.contains('agently-toast-bottom-center')).toBe(true);
    expect(centeredOwner.classList.contains('bp6-toast-container-right')).toBe(false);
    expect(centeredToast.classList.contains('bp6-intent-success')).toBe(true);
    await act(async () => dismissCentered());
    expect(locate('Existing notice')).toBeTruthy();
  } finally {
    await act(async () => {
      dismissCentered?.();
      dismissDefault?.();
    });
    owner.classList.remove('agently-application');
    delete owner.dataset.agentlyComponentSystem;
  }
});

it('keeps the compatibility notification stacks independent', () => {
  const dismissDefault = showToast('Compatibility default');
  const dismissCentered = showToast('Compatibility centered', {placement: 'bottom-center'});
  const standard = document.getElementById('agently-toast-root');
  const centered = document.getElementById('agently-toast-root-bottom-center');
  try {
    expect(standard.style.right).toBe('18px');
    expect(standard.textContent).toBe('Compatibility default');
    expect(centered.style.alignItems).toBe('center');
    expect(centered.style.pointerEvents).toBe('none');
    expect(centered.textContent).toBe('Compatibility centered');
    dismissCentered();
    expect(centered.textContent).toBe('');
    expect(standard.textContent).toBe('Compatibility default');
  } finally {
    dismissCentered();
    dismissDefault();
    standard.remove();
    centered.remove();
  }
});
