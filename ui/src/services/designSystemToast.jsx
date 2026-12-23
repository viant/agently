import React from 'react';
import {createRoot} from 'react-dom/client';
import {Classes,OverlayToaster,Position} from '@blueprintjs/core';
import {Icon} from 'forge/components';

// Blueprint positions the owner, so each placement shares its own native stack.
// Timing, hover/focus pause, dismissal and announcements remain native Toast work.
const owners = new WeakMap();
const icons={danger:'lucide:circle-alert',warning:'lucide:triangle-alert',success:'lucide:circle-check',primary:'lucide:info'};

export async function showDesignSystemToast(container, message, {intent='danger', ttlMs=4000, centered=false}={}) {
  let toasters = owners.get(container);
  if (!toasters) {
    toasters = new Map();
    owners.set(container, toasters);
  }
  const position = centered ? Position.BOTTOM : Position.BOTTOM_RIGHT;
  if (!toasters.has(position)) {
    toasters.set(position, OverlayToaster.create({
      position,
      autoFocus: false,
      className: centered ? 'agently-toast-bottom-center' : undefined,
    }, {
      container: container.ownerDocument.body,
      // Use the host's existing Blueprint portal layer and application theme.
      domRenderer: (element, root) => {
        root.classList.add(Classes.PORTAL);
        createRoot(root).render(element);
      },
    }));
  }
  const toaster = await toasters.get(position);
  const tone=intent==='info'?'primary':intent;
  const key=toaster.show({message,intent:tone,icon:<Icon className="bp6-icon" name={icons[tone]||icons.primary}/>,
    timeout:ttlMs,isCloseButtonShown:false});
  return ()=>toaster.dismiss(key);
}
