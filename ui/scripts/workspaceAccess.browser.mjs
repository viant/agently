import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {createServer} from 'vite';

const colors = {
  light: {canvas: 'rgb(247, 250, 255)', text: 'rgb(27, 33, 43)', secondary: 'rgb(74, 86, 113)', action: 'rgb(26, 58, 143)', label: 'rgb(255, 255, 255)'},
  dark: {canvas: 'rgb(18, 21, 28)', text: 'rgb(255, 255, 255)', secondary: 'rgb(194, 200, 216)', action: 'rgb(154, 183, 228)', label: 'rgb(18, 21, 28)'},
};

async function verifyWorkspaceAccess(browser, baseURL) {
  for (const colorScheme of ['light', 'dark']) {
    for (const width of [1440, 390]) {
      const page = await browser.newPage({colorScheme, viewport: {width, height: 844}});
      try {
        let loginRequests = 0;
        const pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== baseURL) return route.abort();
          if (url.pathname.endsWith('/api/auth/providers')) {
            return route.fulfill({json: {providers: [{id: 'oauth', name: 'Viant', type: 'bff'}]}});
          }
          if (url.pathname.endsWith('/api/auth/oauth/config')) {
            return route.fulfill({json: {usePopupLogin: false}});
          }
          if (url.pathname.endsWith('/api/auth/idp/login')) {
            loginRequests++;
            return route.fulfill({body: 'Synthetic login route reached'});
          }
          if (url.pathname.endsWith('/workspace/metadata')
              || (url.pathname.includes('/api/') && !url.pathname.endsWith('/auth/oauth/callback'))) {
            return route.fulfill({status: 401, json: {error: 'Authentication required'}});
          }
          return route.continue();
        });
        await page.goto(baseURL);
        const screen = page.locator('main.app-workspace-access');
        const title = screen.getByRole('heading', {name: 'Sign in to your workspace', exact: true});
        const button = screen.getByRole('button', {name: 'Sign in', exact: true});
        await title.waitFor({timeout: 20000}).catch(async error => {
          console.error({pageErrors, body: (await page.locator('body').innerText()).slice(0, 300)});
          throw error;
        });
        await button.waitFor({timeout: 12000}).catch(async error => {
          console.error({pageErrors, body: (await screen.innerText()).slice(0, 400)});
          throw error;
        });
        await screen.getByText('Use your Viant account to continue to your conversations and workspace.', {exact: true}).waitFor();
        await page.evaluate(() => document.fonts.ready);
        const actual = await screen.evaluate(node => {
          const heading = node.querySelector('h1');
          const description = node.querySelector('.forge-access-page__description');
          const button = node.querySelector('button');
          const image = node.querySelector('img');
          const note = node.querySelector('.forge-access-page__note');
          const headingStyle = getComputedStyle(heading);
          const buttonStyle = getComputedStyle(button);
          const noteStyle = getComputedStyle(note);
          const headingBounds = heading.getBoundingClientRect();
          return {
            colors: {
              canvas: getComputedStyle(node).backgroundColor,
              text: headingStyle.color,
              secondary: getComputedStyle(description).color,
              action: buttonStyle.backgroundColor,
              label: buttonStyle.color,
            },
            fontLoaded: [...document.fonts].some(font => font.family.includes('Plus Jakarta Sans Access') && font.status === 'loaded'),
            hierarchy: [headingStyle.fontSize, headingStyle.lineHeight, noteStyle.fontSize, noteStyle.lineHeight],
            actionHeight: button.getBoundingClientRect().height,
            actionRadius: buttonStyle.borderRadius,
            actionWidth: button.getBoundingClientRect().width,
            titleWidth: headingBounds.width,
            rightEdge: headingBounds.right,
            brandLoaded: image.complete && image.naturalWidth > 0,
          };
        });
        assert.deepEqual(actual.colors, colors[colorScheme]);
        assert.equal(actual.fontLoaded, true);
        assert.deepEqual(actual.hierarchy, ['24px', '32px', '12px', '16px']);
        assert.ok(actual.actionHeight >= 40);
        assert.equal(actual.actionRadius, '8px');
        assert.equal(actual.actionWidth, actual.titleWidth);
        assert.ok(actual.rightEdge <= width);
        assert.equal(actual.brandLoaded, true);
        await page.keyboard.press('Tab');
        assert.equal(await button.evaluate(node => node === document.activeElement && getComputedStyle(node).outlineStyle === 'solid'), true);
        if (width === 1440 && colorScheme === 'light') {
          await button.press('Enter');
          await page.getByText('Synthetic login route reached', {exact: true}).waitFor();
          assert.equal(loginRequests, 1);
        }
        await page.goto(`${baseURL}/v1/api/auth/oauth/callback`);
        await page.getByRole('heading', {name: 'Sign-in couldn’t be completed', exact: true}).waitFor();
        assert.match(await page.getByRole('alert').textContent(), /Missing OAuth code or state parameter/);
        assert.equal(await page.getByRole('button', {name: 'Return to app', exact: true}).isEnabled(), true);
      } finally {
        await page.close();
      }
    }
  }
  console.log('Signed-out sign-in appearance and native authentication actions passed in four browser cases');
}

// Use a new context and the real host with a synthetic session. No identity
// provider, workspace endpoint or logout request leaves the browser.
async function verifyAccountMenu(browser, baseURL) {
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, serviceWorkers: 'block'});
  const principal = {provider: 'local', subject: 'fixture', displayName: 'Example Reviewer', sessionBinding: 'fixture'};
  const logout = [];
  const core = process.env.AGENTLY_CORE_SOURCE_ROOT || fileURLToPath(new URL('../../../agently-core', import.meta.url));
  const themeCatalog = JSON.parse(readFileSync(resolve(core, 'protocol/ui/theme/testdata/baseline.json')));
  const style = {schemaVersion: 1, tokens: {'--forge-component-system': 'shared'}, themeCatalog};
  const metadata = {workspaceId: 'fixture', uiStyleSource: 'managed', globalStyle: {
    resourceUri: 'style://global/workspace', resourceConnection: 'public', providerIdentity: 'fixture', styleRevision: 'one',
  }};
  const categories = Array.from({length: 10}, (_, index) => ({id: 'section-' + index, title: 'Section ' + index}));
  const fixture = {...metadata, layoutRevision: 'fixture', layout: {
    id: 'test', left: {navigation: {enabled: true, presentation: 'sections', groups: [
      ...categories.map(category => ({...category, items: [{applicationId: 'fixture', menuPath: [category.id]}]})),
      {id: 'more', title: 'More', items: [{applicationId: 'fixture', menuPath: ['*']}]},
    ]}, history: {enabled: false}},
    applications: [{id: 'fixture', title: 'Workspace', menus: [
      ...categories.map(category => ({...category, action: {type: 'window', windowKey: category.id}})),
      {id: 'library', title: 'Library', children: [
        {id: 'records', title: 'Records', action: {type: 'window', windowKey: 'records'}},
        {id: 'restricted', title: 'Restricted', disabled: true, action: {type: 'window', windowKey: 'restricted'}},
      ]},
    ]}],
  }};
  try {
    await page.route('**/*', route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== baseURL) return route.abort();
      if (!url.pathname.startsWith('/v1/')) return route.continue();
      if (url.pathname === '/v1/api/auth/providers') return route.fulfill({json: {providers: [{id: 'oauth', type: 'bff'}]}});
      if (url.pathname === '/v1/api/auth/oauth/config') return route.fulfill({json: {usePopupLogin: false}});
      if (url.pathname === '/v1/api/auth/logout') {
        logout.push(request.method());
        return route.fulfill({json: {}});
      }
      if (logout.length) return route.fulfill({status: 401, json: {error: 'Authentication required'}});
      if (url.pathname === '/v1/api/auth/me') return route.fulfill({json: principal});
      if (url.pathname === '/v1/workspace/layout') return route.fulfill({json: fixture});
      if (url.pathname === '/v1/workspace/metadata') return route.fulfill({json: metadata});
      if (url.searchParams.get('uri') === metadata.globalStyle.resourceUri) {
        return route.fulfill({json: {contents: [{uri: metadata.globalStyle.resourceUri, text: JSON.stringify(style)}]}});
      }
      return route.fulfill({json: {}});
    });
    await page.goto(baseURL, {timeout: 90000});
    const rail = page.getByRole('navigation', {name: 'App sections'});
    const railButton = name => rail.getByRole('button', {name, exact: true});
    const account = railButton('Account: Example Reviewer');
    const menu = page.getByTestId('user-menu');
    await account.waitFor({timeout: 20000}).catch(async error => {
      console.error((await page.locator('body').innerText()).slice(0, 240));
      throw error;
    });
    const originalURL = page.url();

    // P49-01: hints and dismissal must not activate a destination.
    const activeItem = rail.locator('[aria-current="page"]');
    const selected = await activeItem.first().getAttribute('aria-label');
    for (const label of ['Chat', 'Workspaces', 'Reload navigation', 'Theme settings', 'Account: Example Reviewer']) {
      const hint = page.getByRole('tooltip').filter({hasText: label});
      await railButton(label).hover();
      await hint.first().waitFor({timeout: 4000});
      assert.equal(await menu.isVisible(), false);
      await page.mouse.move(800, 450);
      await hint.first().waitFor({state: 'hidden'});
    }
    await railButton('Reload navigation').focus();
    await page.getByRole('tooltip').filter({hasText: 'Reload navigation'}).first().waitFor({timeout: 4000});
    assert.equal(await activeItem.first().getAttribute('aria-label'), selected);
    assert.equal(page.url(), originalURL);
    await account.click();
    await menu.waitFor();
    await page.keyboard.press('Escape');
    await menu.waitFor({state: 'hidden'});
    assert.equal(await account.evaluate(node => document.activeElement === node), true);
    await account.click();
    await menu.waitFor();
    await page.mouse.click(800, 450);
    await menu.waitFor({state: 'hidden'});

    // P49-04: Settings stays over the current page. Logout is a mock POST.
    await account.click();
    await menu.getByRole('menuitem', {name: 'UI Settings'}).click();
    const settings = page.getByRole('dialog', {name: 'UI Settings'});
    await settings.waitFor();
    assert.equal(await settings.getAttribute('aria-modal'), 'true');
    assert.equal(await settings.getByRole('tab', {name: 'Preferences'}).getAttribute('aria-selected'), 'true');
    assert.equal(page.url(), originalURL);
    // Blueprint moves focus to a sibling of the drawer on the next frame.
    // Require its overlay to own the keyboard before testing Escape.
    await page.locator('.bp6-overlay:focus-within').filter({has: settings}).waitFor({state: 'attached', timeout: 4000});
    await page.keyboard.press('Escape');
    await settings.waitFor({state: 'hidden'});
    await account.and(page.locator(':focus')).waitFor({timeout: 4000});
    assert.equal(page.url(), originalURL);
    assert.deepEqual(logout, []);

    // A mounted submenu can still be clipped by the scrollable category.
    // Cross the actual gap and let a real click prove pointer admission.
    await railButton('Workspaces').click();
    // P48-01. Start with only the top half of the last item visible. A
    // locator.hover() would scroll it into view and hide this regression.
    const more = railButton('More');
    await more.waitFor();
    const initial = await more.boundingBox();
    await page.setViewportSize({width: 1440, height: Math.floor(initial.y + initial.height / 2)});
    const clipped = await more.boundingBox();
    const boundary = await rail.boundingBox();
    const bottom = boundary.y + boundary.height;
    assert.ok(clipped.y < bottom && clipped.y + clipped.height > bottom, 'fixture must expose a clipped rail item');
    await railButton(categories.at(-1).title).focus();
    await page.keyboard.press('Tab');
    const focused = await more.boundingBox();
    assert.equal(await more.evaluate(button => document.activeElement === button), true);
    assert.ok(focused.y + focused.height <= bottom + 1, 'Tab must reveal the entire trigger');
    await page.keyboard.press('Shift+Tab');
    await rail.evaluate(node => {node.scrollTop = 0;});
    assert.ok((await more.boundingBox()).y + clipped.height > bottom, 'restore the clipped boundary for the pointer');
    await page.mouse.move(clipped.x + clipped.width / 2, (clipped.y + bottom) / 2);
    const parent = page.getByRole('menuitem', {name: 'Library', exact: true});
    const child = page.getByRole('menuitem', {name: 'Records', exact: true});
    await parent.waitFor({timeout: 4000});
    const revealed = await more.boundingBox();
    assert.ok(revealed.y + revealed.height <= bottom + 1,
      'The active menu trigger must be fully visible ' + JSON.stringify({clipped, revealed, bottom}));
    assert.equal(await page.evaluate(() => window.scrollY), 0);
    await parent.hover();
    await child.waitFor();
    assert.equal(await page.getByRole('menuitem', {name: 'Restricted'}).isDisabled(), true);
    const bounds = await parent.boundingBox();
    await page.mouse.move(bounds.x + bounds.width + 1, bounds.y + bounds.height / 2);
    await page.waitForTimeout(90);
    await child.hover({timeout: 3000});
    await child.click({timeout: 3000});
    await page.waitForURL(url => url.searchParams.get('destination') === JSON.stringify(['fixture', 'library', 'records']));

    await account.click();
    await menu.getByRole('menuitem', {name: 'Logout'}).click();
    await page.getByRole('heading', {name: 'Sign in to your workspace', exact: true}).waitFor();
    assert.deepEqual(logout, ['POST']);
    assert.equal(await account.isVisible(), false);
  } finally {
    await page.close();
  }
}

export async function verifySignedOutWorkspace() {
  const server = await createServer({mode: 'test', server: {host: '127.0.0.1', port: 0}});
  let browser;
  try {
    await server.listen();
    const baseURL = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
    await verifyAccountMenu(browser, baseURL);
    console.log('Rail hints, account menu, settings drawer and mock logout passed');
    await verifyWorkspaceAccess(browser, baseURL);
  } finally {
    await browser?.close();
    await server.close();
  }
}
