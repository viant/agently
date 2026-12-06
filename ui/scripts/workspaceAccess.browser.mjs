import assert from 'node:assert/strict';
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
        const button = screen.getByRole('button', {name: 'Sign in with Viant', exact: true});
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
          const description = node.querySelector('.app-workspace-access__description');
          const button = node.querySelector('button');
          const image = node.querySelector('img');
          const note = node.querySelector('.app-workspace-access__note');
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

export async function verifySignedOutWorkspace() {
  const server = await createServer({mode: 'test', server: {host: '127.0.0.1', port: 0}});
  let browser;
  try {
    await server.listen();
    const baseURL = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
    await verifyWorkspaceAccess(browser, baseURL);
  } finally {
    await browser?.close();
    await server.close();
  }
}
