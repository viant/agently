import assert from 'node:assert/strict';
import fs from 'node:fs';
import {it} from 'vitest';

it('keeps workspace and chat surfaces on shared semantic tokens', () => {
  const workspace = fs.readFileSync(new URL('./ConversationWorkspaceSurface.jsx', import.meta.url), 'utf8');
  const dock = fs.readFileSync(new URL('./WorkspaceChatDock.jsx', import.meta.url), 'utf8');
  const styles = fs.readFileSync(new URL('./workspaceChatDock.css', import.meta.url), 'utf8');
  const shell = fs.readFileSync(new URL('../styles/shell.css', import.meta.url), 'utf8');
  const sharedComponentStyles = fs.readFileSync(new URL('../styles/shared-components.css', import.meta.url), 'utf8');

  assert.match(workspace, /data-forge-component="workspace-surface"/);
  assert.match(dock, /data-forge-component="chat-dock"/);
  assert.match(styles, /var\(--forge-border-color/);
  assert.match(styles, /var\(--forge-surface/);
  assert.match(styles, /var\(--forge-spacing-2/);
  assert.match(styles, /var\(--forge-radius-surface/);
  assert.match(styles, /var\(--forge-overlay-shadow/);
  const sharedComponentRules = Array.from(styles.matchAll(/\.agently-application\[data-agently-component-system="shared"\][^{]*\{[^}]*\}/g), match => match[0]).join('\n');
  assert.match(sharedComponentRules, /--forge-border-color/);
  assert.match(sharedComponentRules, /--forge-surface/);
  assert.doesNotMatch(sharedComponentRules, /#d8dee8|#fff\b/);
  for (const role of [
    '--forge-canvas',
    '--forge-surface',
    '--forge-border-color',
    '--forge-text',
    '--forge-interaction-color',
    '--forge-selected-background',
    '--forge-status-danger-background',
    '--forge-font-family',
    '--forge-type-body-size',
    '--forge-radius-surface',
  ]) assert.match(sharedComponentStyles, new RegExp(`--app-[^:]+: var\\(${role.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}`));
  assert.match(shell, /\.app-user-menu\s*\{[^}]*border-radius: var\(--app-shell-menu-radius, 12px\)/s);
  assert.match(sharedComponentStyles, /data-agently-component-system="shared"\] \.app-user-menu/);
  assert.doesNotMatch(sharedComponentStyles, /data-agently-theme="baseline"/);
});
