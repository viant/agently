import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {preview} from 'vite';

const root = fileURLToPath(new URL('../../deployment/', import.meta.url));
let principal = {provider: 'local', subject: 'first', sessionBinding: 'initial'};
let stalledPath = '';
const layoutRequests = [];
let layoutVersion = 0;
const menuTitle = () => `Records for ${principal.sessionBinding} (revision ${layoutVersion})`;
const server = await preview({
  configFile: false, root, publicDir: false, build: {outDir: 'ui'},
  preview: {host: '127.0.0.1', port: 0},
  plugins: [{
    name: 'navigation-recovery-fixture',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        if (!url.pathname.startsWith('/v1/')) return next();
        res.setHeader('Content-Type', 'application/json');
        if (url.pathname === stalledPath) {
          res.write('{"');
          return;
        }
        let body = {};
        if (url.pathname === '/v1/api/auth/me') body = principal;
        if (url.pathname === '/v1/api/auth/providers') body = {providers: [{type: 'bff'}]};
        if (url.pathname === '/v1/workspace/layout') {
          layoutRequests.push(url.search);
          body = {workspaceId: 'fixture', layoutRevision: menuTitle(), layout: {
            id: 'test', left: {navigation: {enabled: true}, history: {enabled: false}},
            applications: [{id: 'fixture', title: 'Workspace', menus: [
              {id: 'records', title: menuTitle(), action: {type: 'window', windowKey: 'records'}},
            ]}],
          }};
          setTimeout(() => res.end(JSON.stringify(body)), 100);
          return;
        }
        res.end(JSON.stringify(body));
      });
    },
  }],
});
let browser;
try {
  browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  const page = await browser.newPage();
  await page.goto(origin);
  const menu = () => page.getByRole('button', {name: menuTitle(), exact: true});
  await menu().waitFor();
  // Exercise the same mounted sidebar after an explicit reload, a credential
  // rotation and an account switch. The real auth client emits both events.
  layoutVersion++;
  await page.getByRole('button', {name: 'Reload navigation', exact: true}).click();
  await menu().waitFor();
  for (const [subject, sessionBinding] of [['first', 'rotated'], ['second', 'switched']]) {
    const oldMenu = menu();
    principal = {...principal, subject, sessionBinding};
    layoutRequests.length = 0;
    const start = performance.now();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await menu().waitFor({timeout: 5000});
    assert.deepEqual(layoutRequests, [''], 'the new binding needs one unscoped layout GET');
    assert.equal(await oldMenu.count(), 0);
    console.log(sessionBinding, Math.round(performance.now() - start), 'ms, one unscoped layout GET');
  }
  stalledPath = '/v1/api/auth/me';
  layoutRequests.length = 0;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('alert').filter({hasText: 'Unable to load workspace navigation.'}).waitFor({timeout: 8000});
  assert.equal(await menu().isVisible(), true);
  assert.deepEqual(layoutRequests, []);
  stalledPath = '';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('alert').filter({hasText: 'Unable to load workspace navigation.'}).waitFor({state: 'hidden'});
  assert.equal(layoutRequests.length, 1);
  await page.close();
  for (const endpoint of ['providers', 'me']) {
    const cold = await browser.newPage();
    stalledPath = '/v1/api/auth/' + endpoint;
    layoutRequests.length = 0;
    const start = performance.now();
    await cold.goto(origin);
    const recovered = cold.getByRole('button', {name: menuTitle(), exact: true});
    if (endpoint === 'me') {
      // Appearance owns the visible recovery screen while the mounted sidebar
      // waits for a verified identity. Both consumers must recover together.
      await cold.getByRole('button', {name: 'Reload app'}).waitFor({timeout: 8000});
      await cold.getByText('Unable to load workspace navigation.', {exact: true}).waitFor({state: 'attached', timeout: 8000});
      assert.deepEqual(layoutRequests, []);
      stalledPath = '';
      // With no focus event or manual retry, the existing visible-tab poll recovers.
      await recovered.waitFor({timeout: 17000});
    } else {
      await recovered.waitFor({timeout: 8500});
    }
    assert.deepEqual(layoutRequests, ['']);
    console.log('Stalled', endpoint, 'recovered in', Math.round(performance.now() - start), 'ms with one layout GET');
    await cold.close();
    stalledPath = '';
  }
} finally {
  await browser?.close();
  await server.close();
}
