import createHostConfig, {resolveForgeRoot} from '../vite.config.js';
import {conversation as outputConversation} from '../src/components/outputHandoffFixture.js';
import {verifyDocumentChat,verifyExecutionDetails} from './documentChat.browser.mjs';
import {verifyTurnFeedback} from './turnFeedback.browser.mjs';
import {verifySignedOutWorkspace} from './workspaceAccess.browser.mjs';
import assert from 'node:assert/strict';
import {realpathSync, readFileSync, existsSync, mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createServer} from 'vite';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const dependencies = realpathSync(fileURLToPath(new URL('../node_modules', import.meta.url)));
const cacheDir = fileURLToPath(new URL('../.vite/typography-proof', import.meta.url));
const core = path.resolve(process.env.AGENTLY_CORE_SOURCE_ROOT || path.resolve(root, '../../agently-core'));
const forge = resolveForgeRoot(root, process.env);
const hostConfig = createHostConfig({mode: 'test', command: 'serve'});
const {verifyChartFoundation,verifyAuthoredCharts} = await import(pathToFileURL(path.join(forge,'src/demos/theme/chartFoundation.browser.mjs')));
const {verifyCalendarOpening} = await import(pathToFileURL(path.join(forge,'src/demos/theme/calendarOpening.browser.mjs')));
const proofDirectory = process.env.AGENTLY_TYPOGRAPHY_WORKSPACE_PROOF;
const readProof = name => readFileSync(path.join(proofDirectory, name));
const revision = 'a'.repeat(64);
const metadata = proofDirectory ? JSON.parse(readProof('metadata.json')) : {workspaceId:'typography-proof', uiStyles:{version:1,revision,themeRevision:revision,href:`/v1/workspace/ui/styles/${revision}.css`}, uiThemes:{version:1,revision,href:`/v1/workspace/ui/themes/${revision}.json`}};
const catalog = JSON.parse(proofDirectory ? readProof('catalog.json') : readFileSync(path.join(core,'protocol/ui/theme/testdata/baseline.json')));
const css = proofDirectory ? readProof('workspace.css') : readFileSync(path.join(core,'protocol/ui/theme/testdata/baseline.css'));
const pilot = process.env.AGENTLY_TYPOGRAPHY_PILOT_JSON ? JSON.parse(readFileSync(process.env.AGENTLY_TYPOGRAPHY_PILOT_JSON)) : null;
const server = await createServer({
  configFile: false,
  root,
  cacheDir,
  resolve: hostConfig.resolve,
  plugins: [{name:'typography-proof-fixture',
    resolveId(source) { if (source === '/__typography/fixture.js') return '\0typography-fixture'; },
    load(id) { if (id === '\0typography-fixture') return `export default ${JSON.stringify({metadata,pilot})}`; },
    configureServer(server) {
    server.middlewares.use((req,res,next) => {
      if (['/api/auth/me','/v1/api/auth/me'].includes(req.url)) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({provider:'fixture',subject:'specimen-reader',sessionBinding:'proof-session',displayName:'Example Reviewer'}));return;}
      if (req.url?.startsWith(`/v1/conversations/${outputConversation.conversationId}/transcript`)) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify({conversation:outputConversation}));return;}
      if (req.url === '/__typography/fixture.js') {res.setHeader('Content-Type','text/javascript');res.end(`export default ${JSON.stringify({metadata,pilot})}`);return;}
      if (req.url === metadata.uiStyles.href) {res.setHeader('Content-Type','text/css');res.end(css);return;}
      if (req.url === metadata.uiThemes.href) {res.setHeader('Content-Type','application/json');res.end(JSON.stringify(catalog));return;}
      if (proofDirectory && /^\/v1\/workspace\/ui\/fonts\/[a-f0-9]{64}\.woff2$/.test(req.url || '')) {
        const file=path.join(proofDirectory,req.url);
        if (existsSync(file)) {res.setHeader('Content-Type','font/woff2');res.end(readFileSync(file));return;}
      }
      next();
    });
  }}],
  // Scan both proof pages before interactions can discover dependencies and reload the page.
  optimizeDeps: {...hostConfig.optimizeDeps, entries: ['typography-proof.html', 'typography-components-proof.html']},
  server: {host: '127.0.0.1', port: 0, fs: {allow: [root, dependencies, forge, core]}},
});
let browser;

async function auditViewport(baseURL, viewport) {
  const page = await browser.newPage({viewport, ...(viewport.width<500 ? {hasTouch:true,isMobile:true} : {})});
  await page.goto(`${baseURL}/typography-proof.html`);
  const result = await page.evaluate(() => {
    const visible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    return Array.from(document.querySelectorAll('h1, p, button, input, textarea, select, option, code'))
      .filter(visible)
      .map((element) => ({tag: element.tagName.toLowerCase(), family: getComputedStyle(element).fontFamily}));
  });
  for (const item of result) {
    if (item.tag === 'code') assert.match(item.family, /mono/i, `${item.tag} must retain an approved monospace family`);
    else assert.match(item.family, /Georgia/i, `${item.tag} must use the registered workspace-primary family`);
  }
  await page.close();
}

try {
  await server.listen();
  const address = server.httpServer.address();
  const baseURL = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
  await auditViewport(baseURL, {width: 1440, height: 900});
  await auditViewport(baseURL, {width: 390, height: 844});
  // The feedback dialog and stable toolbar also cover the tablet breakpoint.
  {
    const page = await browser.newPage({viewport:{width:768,height:1024}});
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    await page.clock.install();
    await page.goto(`${baseURL}/typography-components-proof.html`);
    await page.locator('#foundation-chat .app-rich-prose').first().waitFor().catch(async error => {
      console.error('Typography fixture diagnostics', JSON.stringify({pageErrors, text: (await page.locator('body').innerText()).slice(0, 2000)}));
      throw error;
    });
    await page.evaluate(() => document.fonts.ready);
    await verifyTurnFeedback(page);
    await page.close();
  }
  for (const viewport of [{width:1440,height:900},{width:390,height:844}]) {
    const page = await browser.newPage({viewport, ...(viewport.width<500 ? {hasTouch:true,isMobile:true} : {})});
    await page.clock.install();
    const failures = [];
    page.on('pageerror', error => failures.push(error.message));
    await page.goto(`${baseURL}/typography-components-proof.html`);
    const activate = locator => viewport.width < 500 ? locator.tap() : locator.click();
    await page.locator('.app-ui-settings-title[data-forge-type="section"]').waitFor();
    if (pilot?.themeId) await page.getByRole('combobox',{name:'Workspace theme',exact:true}).selectOption(pilot.themeId);
    await page.evaluate(() => document.fonts.ready);
    const section = page.locator('#foundation-inline-section');
    const questionSection = section.locator('.forge-section').first();
    assert.equal(await questionSection.getByRole('heading', {name:'Choose the next check'}).getAttribute('data-forge-type'), 'section');
    // A late legacy stylesheet must not repaint a declared document section.
    const lateBlueprint = await page.addStyleTag({path:path.join(dependencies, '@blueprintjs/core/lib/css/blueprint.css')});
    await section.evaluate(node => node.classList.add('bp6-dark'));
    try {
      const paint = await questionSection.evaluate(node => {
        const probe = document.createElement('span');
        probe.style.background = 'var(--forge-surface)';
        probe.style.color = 'var(--forge-text)';
        node.append(probe);
        const expected = getComputedStyle(probe);
        const actual = getComputedStyle(node);
        const result = {background:actual.backgroundColor, expectedBackground:expected.backgroundColor,
          shadow:actual.boxShadow, title:getComputedStyle(node.querySelector('[data-forge-part="section-title"]')).color,
          expectedTitle:expected.color};
        probe.remove();
        return result;
      });
      assert.equal(paint.background, paint.expectedBackground, 'Document section keeps its semantic surface after late Blueprint dark CSS');
      assert.equal(paint.title, paint.expectedTitle, 'Document section heading keeps its semantic foreground');
      assert.equal(paint.shadow, 'none', 'Document section retains its quiet border');
    } finally {
      await lateBlueprint.evaluate(node => node.remove());
      await section.evaluate(node => node.classList.remove('bp6-dark'));
    }
    for (const node of await section.locator('.forge-section, [data-forge-part="section-actions"] button').all()) {
      const bounds = await node.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= viewport.width + 1, 'Inline sections and actions fit the viewport');
    }
    const evidenceToggle = section.getByRole('button', {name:'Expand Example evidence'});
    assert.equal(await evidenceToggle.getAttribute('aria-expanded'), 'false');
    await evidenceToggle.focus();
    await evidenceToggle.press('Enter');
    assert.equal(await section.getByRole('button', {name:'Collapse Example evidence'}).getAttribute('aria-expanded'), 'true');
    await section.getByText('Supporting details expand with the same section control.').waitFor();
    await section.getByRole('button', {name:'Collapse Example evidence'}).press('Space');
    assert.equal(await section.getByRole('button', {name:'Expand Example evidence'}).getAttribute('aria-expanded'), 'false');
    const guided = page.locator('#foundation-guided-result');
    const guidedStyle = await guided.getAttribute('style');
    await guided.evaluate(node => {node.style.maxWidth='350px';node.style.overflowWrap='anywhere';});
    const guidedCopy = guided.getByRole('button', {name:'Copy',exact:true});
    const copyLines = await guidedCopy.evaluate(node => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getClientRects().length;
    });
    await guided.evaluate((node, style) => {if(style === null) node.removeAttribute('style');else node.setAttribute('style',style);}, guidedStyle);
    assert.equal(copyLines, 1, 'A long recorded-example title must not wrap the Copy label');
    const receipt = guided.locator('.forge-guided-result--receipt');
    const fixToggle = receipt.getByRole('button', {name:'Expand How to fix this',exact:true});
    const detailToggle = receipt.getByRole('button', {name:'Expand Check details',exact:true});
    const closedLayout = await receipt.evaluate(node => {
      const body=node.querySelector(':scope > [data-forge-part="section-content"]');
      return {inset:parseFloat(getComputedStyle(body).paddingTop),expected:parseFloat(getComputedStyle(body).getPropertyValue('--forge-spacing-4').trim()||'16px'),gap:node.querySelector('.forge-guided-result__scope').getBoundingClientRect().top-node.querySelector(':scope > [data-forge-part="section-header"]').getBoundingClientRect().bottom,fixHeight:node.querySelector('.forge-guided-result__next').getBoundingClientRect().height,evidenceHeight:node.querySelector('.forge-guided-result__evidence').getBoundingClientRect().height};
    });
    assert.equal(closedLayout.inset, closedLayout.expected, 'The receipt keeps its semantic top inset');
    assert.equal(closedLayout.gap, closedLayout.expected, 'The first observation is separated from the receipt header');
    assert.ok(Math.abs(closedLayout.fixHeight-closedLayout.evidenceHeight)<=1, 'Matching collapsed disclosures use matching geometry');
    assert.equal(await fixToggle.getAttribute('aria-expanded'), 'false');
    assert.equal(await detailToggle.getAttribute('aria-expanded'), 'false');
    await fixToggle.press('Enter');
    assert.equal(await receipt.locator('.forge-guided-result__next ol > li').count(), 2);
    assert.equal(await detailToggle.getAttribute('aria-expanded'), 'false');
    await detailToggle.press('Space');
    assert.equal(await receipt.getByRole('button', {name:'Collapse How to fix this',exact:true}).getAttribute('aria-expanded'), 'true');
    assert.equal(await receipt.getByRole('button', {name:'Collapse Check details',exact:true}).getAttribute('aria-expanded'), 'true');
    for (const title of ['How to fix this', 'Check details']) {
      const toggle=receipt.getByRole('button', {name:`Collapse ${title}`,exact:true});
      await toggle.press('ArrowRight');
      const focus=await toggle.evaluate(node => {
        const style=getComputedStyle(node),bounds=node.getBoundingClientRect();
        const clip=node.closest('.forge-guided-result__disclosure').getBoundingClientRect();
        const outset=parseFloat(style.outlineWidth)+parseFloat(style.outlineOffset);
        return {visible:node.matches(':focus-visible'),outset,fits:bounds.left-outset>=clip.left && bounds.right+outset<=clip.right && bounds.top-outset>=clip.top && bounds.bottom+outset<=clip.bottom};
      });
      assert.equal(focus.visible,true,'Disclosure keyboard focus remains visible');
      assert.ok(focus.outset>0 && focus.fits,'The complete native focus outline fits inside its disclosure');
    }
    const receiptLayout = await receipt.evaluate(node => ({fits:node.scrollWidth<=node.clientWidth,divider:getComputedStyle(node.querySelector(':scope > [data-forge-part="section-header"]')).borderBottomWidth,coarse:matchMedia('(pointer:coarse)').matches,targets:[...node.querySelectorAll('button')].map(button=>({width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height}))}));
    assert.equal(receiptLayout.fits, true, 'Inspection receipt and expanded details fit their host');
    assert.notEqual(receiptLayout.divider, '0px', 'The receipt remains visually separate from its finding');
    if(receiptLayout.coarse) assert.ok(receiptLayout.targets.every(target=>target.width>=44 && target.height>=44), 'Disclosure targets fit touch input');
    const navigation = page.getByRole('region', {name: 'Section navigation specimen'});
    const rail = navigation.getByRole('navigation', {name: 'App sections'});
    await activate(rail.getByRole('button', {name: 'Workspaces', exact: true}));
    assert.equal(await rail.getByRole('button', {name: 'Workspaces', exact: true}).getAttribute('aria-current'), 'page');
    await navigation.getByRole('heading', {name: 'Workspaces', exact: true}).waitFor();
    const records = navigation.getByRole('button', {name: 'Example records', exact: true});
    await records.click();
    assert.equal(await records.getAttribute('aria-current'), 'page');
    assert.equal(await records.getAttribute('data-forge-type'), 'body');
    assert.equal(await records.evaluate(node => getComputedStyle(node).outlineWidth), '0px');
    assert.equal(await navigation.getByRole('button', {name: 'Overview', exact: true}).getAttribute('aria-current'), null);
    assert.equal(await navigation.getByRole('button', {name: 'Unavailable destination', exact: true}).isEnabled(), false);
    await records.press('Shift+Tab');
    const overview = navigation.getByRole('button', {name: 'Overview', exact: true});
    assert.equal(await overview.evaluate(node => node === document.activeElement && node.matches(':focus-visible')), true);
    assert.equal(await overview.evaluate(node => getComputedStyle(node).outlineWidth), await overview.evaluate(node => getComputedStyle(node).getPropertyValue('--agently-theme-focus-width').trim() || '2px'));
    const menu = navigation.locator('.app-section-menu');
    const menuStyle = await menu.getAttribute('style');
    await menu.evaluate(node => {
      for (const [key, value] of Object.entries({size:'17px',weight:'500','line-height':'24px','letter-spacing':'0.03em',family:'monospace'})) node.style.setProperty(`--forge-type-body-${key}`, value);
    });
    const menuType = await records.evaluate(node => {const css=getComputedStyle(node);return [css.fontSize,css.fontWeight,css.lineHeight,css.letterSpacing,css.fontFamily];});
    assert.deepEqual(menuType.slice(0,4), ['17px','500','24px','0.51px']);
    assert.match(menuType[4], /monospace/);
    await menu.evaluate((node, style) => {if(style === null) node.removeAttribute('style'); else node.setAttribute('style',style);}, menuStyle);
    assert.equal(await rail.getByRole('button', {name: 'Unavailable section', exact: true}).isDisabled(), true);
    await activate(rail.getByRole('button', {name: 'Chat', exact: true}));
    await navigation.getByRole('heading', {name: 'Conversations', exact: true}).waitFor();
    assert.equal(await navigation.locator('.app-section-menu').getAttribute('data-forge-type'), 'body');
    if (viewport.width < 500) assert.ok(await rail.getByRole('button', {name: 'Chat', exact: true}).evaluate(node => node.getBoundingClientRect().height >= 44));
    const viewer = navigation.locator('.app-header-specimen');
    const verifyOverlayComposer = async () => {
      const input = viewer.getByTestId('chat-composer-input');
      await input.fill('Keep this draft across layout changes.');
      const geometry = await viewer.locator('.app-summary-conversation').evaluate(overlay => {
        const bounds = overlay.getBoundingClientRect();
        const surface = overlay.parentElement.getBoundingClientRect();
        const controls = ['chat-composer', 'chat-composer-input', 'chat-composer-send'].map(id => {
          const node = overlay.querySelector(`[data-testid="${id}"]`); const box = node.getBoundingClientRect();
          return {id, height: box.height, contained: box.top >= bounds.top && box.bottom <= bounds.bottom && box.left >= bounds.left && box.right <= bounds.right};
        });
        const feed = overlay.querySelector('[data-testid="chat-feed-stage"]');
        return {height: bounds.height, contained: bounds.top >= surface.top && bounds.bottom <= surface.bottom, controls,
          feedHeight: feed.clientHeight, feedScrollHeight: feed.scrollHeight};
      });
      console.log(JSON.stringify({viewport, overlayComposer: geometry}));
      if(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) await viewer.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS, `workspace-overlay-${viewport.width}.png`)});
      assert.equal(geometry.contained, true);
      for (const control of geometry.controls) {assert.ok(control.height > 0, control.id); assert.equal(control.contained, true, `${control.id} must stay inside the expanded overlay`);}
      assert.ok(geometry.feedHeight >= 40 && geometry.feedScrollHeight > geometry.feedHeight, 'Long history scrolls independently above the visible composer');
      assert.equal(await viewer.getByTestId('chat-composer-send').isEnabled(), true);
    };

    await viewer.getByRole('tab', {name: 'Example output', exact: true}).waitFor();
    const viewerGeometry = await viewer.evaluate(node => {
      const surface = node.querySelector('.app-summary-surface-shell');
      const header = node.querySelector('header');
      const panel = node.querySelector('.app-summary-workspace');
      const chat = node.querySelector('.app-summary-conversation');
      const viewerHeader = header.querySelector('.app-shell-viewer-header');
      const divider = getComputedStyle(viewerHeader, '::before');
      const glyph = header.querySelector(innerWidth < 761 ? '.app-shell-menu-toggle svg' : '.app-shell-history svg');
      const headerBox = header.getBoundingClientRect();
      const controlsContained = [...header.querySelectorAll('button, [role=tab]')].every(control => {const box = control.getBoundingClientRect(); return box.height === 0 || (box.top >= headerBox.top && box.bottom <= headerBox.bottom);});
      return {direction: getComputedStyle(surface).flexDirection, headerHeight: headerBox.height, headerMinHeight: parseFloat(getComputedStyle(header).minHeight), controlsContained,
        headerBasis: getComputedStyle(header.querySelector('.app-shell-navigation')).flexBasis,
        headerDividerX: viewerHeader.getBoundingClientRect().left + parseFloat(divider.insetInlineStart),
        headerDividerWidth: parseFloat(divider.inlineSize),
        insetDivider: divider.content !== 'none' && parseFloat(divider.insetBlockStart) > 0,
        chatDividerX: chat.getBoundingClientRect().right - parseFloat(getComputedStyle(chat).borderInlineEndWidth),
        chatDividerWidth: parseFloat(getComputedStyle(chat).borderInlineEndWidth),
        panelDividerWidth: parseFloat(getComputedStyle(panel).borderInlineStartWidth),
        sideBySide: panel.getBoundingClientRect().x > chat.getBoundingClientRect().x, chatVisible: getComputedStyle(chat).display !== 'none',
        glyph: glyph.getBoundingClientRect().width, role: header.querySelector('h1').dataset.forgeType,
        titleSize: getComputedStyle(header.querySelector('h1')).fontSize};
    });
    assert.equal(viewerGeometry.direction, viewport.width > 500 ? 'row' : 'column');
    assert.equal(viewerGeometry.role, 'label');
    assert.equal(viewerGeometry.glyph, 18);
    if (viewport.width > 500) {assert.equal(viewerGeometry.headerMinHeight, 54); assert.equal(viewerGeometry.headerHeight, viewerGeometry.headerMinHeight); assert.equal(viewerGeometry.controlsContained, true); assert.equal(viewerGeometry.sideBySide, true); assert.equal(viewerGeometry.chatVisible, true);}
    else {assert.equal(viewerGeometry.headerMinHeight, 56); assert.equal(viewerGeometry.headerHeight, viewerGeometry.headerMinHeight); assert.equal(viewerGeometry.controlsContained, true); assert.equal(viewerGeometry.chatVisible, true); assert.equal(await viewer.getByRole('button', {name: 'Show composer', exact: true}).isVisible(), true); assert.equal(viewerGeometry.headerBasis, 'auto');}
    assert.equal(viewerGeometry.headerDividerWidth, 1);
    assert.equal(viewerGeometry.insetDivider, true);
    assert.equal(await viewer.getByRole('button', {name:'Saved outputs (1)', exact:true}).count(), 0);
    if (viewport.width > 500) {
      assert.equal(viewerGeometry.chatDividerX, viewerGeometry.headerDividerX, 'The split divider must meet the header without a one-pixel step');
      assert.equal(viewerGeometry.chatDividerWidth, 1);
      assert.equal(viewerGeometry.panelDividerWidth, 0, 'Only the conversation owns the split divider');
    }
    if (viewport.width < 500) {
      const content = viewer.locator('.app-summary-conversation > :not(.app-workspace-composer-toggle)').first();
      assert.equal(await content.isVisible(), false, 'Collapsed composer content stays hidden');
      await activate(viewer.getByRole('button', {name: 'Show composer', exact: true}));
      assert.equal(await content.isVisible(), true, 'Expanded composer content remains available');
      await verifyOverlayComposer();
      await activate(viewer.getByRole('button', {name: 'Hide composer', exact: true}));
      assert.equal(await content.isVisible(), false, 'Collapsing restores hidden content');
    }
    for (const name of ['Go back', 'Go forward']) assert.equal(await viewer.getByRole('button', {name, exact: true}).isVisible(), true);
    const closeGlyph = viewer.getByRole('button', {name: 'Close Example output', exact: true}).locator('svg');
    assert.equal(await closeGlyph.isVisible(), true, 'the tab-close glyph remains visible on phones');
    const close = viewer.getByRole('button', {name: 'Close Example output', exact: true});
    if (viewport.width > 500) {
      const readHeaderLayout = () => viewer.locator('header.app-topbar').evaluate(header => {
        const headerTop = header.getBoundingClientRect().top;
        const bounds = node => {
          const {x, y, width, height} = node.getBoundingClientRect();
          return {x, y: y - headerTop, width, height};
        };
        return [header, header.querySelector('.app-shell-navigation'), header.querySelector('.app-shell-viewer-header'), header.querySelector('[role="tablist"]')].map(bounds);
      });
      const splitHeaderLayout = await readHeaderLayout();
      await activate(viewer.getByRole('button', {name: 'Enter full screen', exact: true}));
      assert.deepEqual(await readHeaderLayout(), splitHeaderLayout, 'Full screen keeps the header and divider in place');
      const restore = viewer.getByRole('button', {name: 'Exit full screen', exact: true});
      const overlayContained = await viewer.locator('.app-summary-conversation.is-composer-only').evaluate(node => { const box = node.getBoundingClientRect(); const surface = node.parentElement.getBoundingClientRect(); return box.top >= surface.top && box.bottom <= surface.bottom; });
      assert.equal(overlayContained, true, 'Overlay composer stays inside the workspace and cannot cover header controls');
      assert.equal(await viewer.locator('.app-summary-surface-shell.is-split').count(), 0);
      assert.equal(await viewer.locator('.app-summary-conversation.is-composer-only').count(), 1);
      const pointer = await restore.evaluate(node => {
        const css = getComputedStyle(node), box = node.getBoundingClientRect();
        const other = node.nextElementSibling.getBoundingClientRect();
        return {focusVisible: node.matches(':focus-visible'), outline: css.outlineWidth, border: css.borderWidth,
          size: [box.width, box.height], closeSize: [other.width, other.height],
          sameTab: node.parentElement.firstElementChild.getAttribute('role') === 'tab',
          expandBeforeClose: box.right <= other.left};
      });
      assert.equal(pointer.focusVisible, false);
      assert.equal(pointer.outline, '0px', 'Pointer focus must not inherit Blueprint’s global outline');
      assert.equal(pointer.border, '0px');
      assert.deepEqual(pointer.size, [36, 36]);
      assert.deepEqual(pointer.closeSize, pointer.size);
      assert.equal(pointer.sameTab, true);
      assert.equal(pointer.expandBeforeClose, true);
      await verifyOverlayComposer();
      await restore.press('Tab');
      const keyboard = await close.evaluate(node => ({focused: node === document.activeElement,
        visible: node.matches(':focus-visible'), outline: getComputedStyle(node).outlineWidth,
        expectedOutline: getComputedStyle(node).getPropertyValue('--agently-theme-focus-width').trim() || '2px'}));
      assert.equal(keyboard.focused, true);
      assert.equal(keyboard.visible, true);
      assert.equal(keyboard.outline, keyboard.expectedOutline);
      await activate(restore);
      assert.deepEqual(await readHeaderLayout(), splitHeaderLayout, 'Restoring split keeps the same header layout');
      assert.equal(await viewer.locator('.app-summary-surface-shell.is-split').count(), 1);
      assert.equal(await viewer.locator('.app-summary-conversation.is-composer-only').count(), 0);
      assert.equal(await viewer.getByTestId('chat-composer-input').inputValue(), 'Keep this draft across layout changes.');
      console.log(JSON.stringify({viewport, shellPointerFocus: pointer, shellKeyboardFocus: keyboard}));
    }

    if (viewport.width < 500) assert.ok(await close.evaluate(node => node.getBoundingClientRect().width >= 44 && node.getBoundingClientRect().height >= 44));
    await activate(close);
    assert.equal(await viewer.locator('header.app-topbar').evaluate(node => node.getBoundingClientRect().height), viewerGeometry.headerHeight);
    assert.equal(await viewer.getByRole('tab', {name: 'Example output', exact: true}).count(), 0);
    assert.equal(await viewer.locator('[role="tabpanel"]').count(), 0);
    const chatOnly = await viewer.evaluate(node => {
      const chat = node.querySelector('.forge-document-chat');
      const style = getComputedStyle(chat);
      const available = chat.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const composer = chat.querySelector('.forge-document-composer').getBoundingClientRect();
      const feed = chat.querySelector('.app-chat-feed, .chat-feed').getBoundingClientRect();
      const stage = chat.querySelector('.chat-feed-stage');
      const stageStyle = getComputedStyle(stage);
      return {available, limit: parseFloat(getComputedStyle(node).getPropertyValue('--app-chat-max-width')) || 1440,
        feedAvailable: stage.clientWidth - parseFloat(stageStyle.paddingLeft) - parseFloat(stageStyle.paddingRight),
        composer: composer.width, feed: feed.width, pane: chat.getBoundingClientRect().width,
        chatClass: chat.className, surfaceClass: node.querySelector('.app-summary-surface-shell').className};
    });
    console.log(JSON.stringify({viewport, chatOnly}));
    const expectedChatWidth = Math.min(chatOnly.available, chatOnly.limit);
    assert.ok(Math.abs(chatOnly.composer - expectedChatWidth) < 2, 'Chat-only composer uses the available host width');
    assert.ok(Math.abs(chatOnly.feed - Math.min(chatOnly.feedAvailable, chatOnly.limit)) < 2, 'Chat-only feed uses its available width while preserving content gutters');
    assert.ok(chatOnly.composer <= chatOnly.pane, 'Chat-only composer remains contained on phones');
    if (process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) {
      mkdirSync(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS, {recursive:true});
      await viewer.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`chat-only-width-${viewport.width}.png`)});
    }
    await activate(viewer.getByRole('button', {name: 'Saved outputs (1)', exact: true}));
    await activate(viewer.getByRole('button', {name: 'Open Example output', exact: true}));
    await viewer.getByRole('tab', {name: 'Example output', exact: true}).waitFor();
    console.log(JSON.stringify({viewport, shell: viewerGeometry}));
    console.log(JSON.stringify({viewport,charts:await verifyChartFoundation(page,{expectedFont:pilot?.expectedFont})}));
    if(pilot?.charts?.length) console.log(JSON.stringify({viewport,pilotCharts:await verifyAuthoredCharts(page,pilot.charts,pilot.chartReferenceStyles)}));
    const size = selector => page.locator(selector).first().evaluate(node => getComputedStyle(node).fontSize);
    await verifyDocumentChat(page, {touch: viewport.width < 500});
    await verifyTurnFeedback(page, {touch: viewport.width < 500});
    await verifyExecutionDetails(page, {touch: viewport.width < 500});
    const lifecycle=page.getByRole('region',{name:'Request lifecycle specimen'});
    const activity=lifecycle.getByRole('region',{name:'Request activity',exact:true})
      .filter({hasNot:page.getByTestId('turn-terminal-notice')});
    await lifecycle.getByRole('button',{name:'Complete example step',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('#foundation-request-lifecycle').textContent.includes('No new updates'));
    assert.equal(await activity.getByTestId('turn-progress-status').count(),1);
    const execution=activity.locator('.app-iteration-head');
    assert.ok((await activity.boundingBox()).height<=44,'Collapsed running activity is one compact row');
    assert.equal(await execution.getAttribute('data-forge-type'),'label');
    assert.equal(await execution.getAttribute('aria-expanded'),'false');
    await execution.focus();await execution.press('Enter');
    assert.equal(await execution.getAttribute('aria-expanded'),'true');
    assert.equal(await activity.locator('.app-iteration-groups').count(),1);
    const stepRow=activity.locator('.app-iteration-tool-row').first();
    assert.equal(await stepRow.locator('.app-iteration-tool-row-title').getAttribute('data-forge-type'),'label');
    assert.equal(await stepRow.locator('.app-iteration-status').getAttribute('data-forge-type'),'metadata');
    assert.equal(await stepRow.evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)');
    assert.ok(await activity.evaluate(node=>node.scrollWidth<=node.clientWidth));
    const activityStyle=await activity.evaluate(node=>({border:getComputedStyle(node).borderTopWidth,innerBorder:getComputedStyle(node.querySelector('.app-iteration-card')).borderInlineStartWidth,shadow:getComputedStyle(node.querySelector('.app-iteration-card')).boxShadow}));
    assert.deepEqual(activityStyle,{border:'0px',innerBorder:'0px',shadow:'none'});
    const history=activity.locator('.app-iteration-groups');
    assert.equal(await history.locator('.app-iteration-tool-row').count(),6);
    assert.equal(await history.evaluate(node=>getComputedStyle(node).maxHeight),'none');
    assert.equal(await history.evaluate(node=>getComputedStyle(node).overflowY),'visible');
    await execution.press('Space');
    assert.equal(await execution.getAttribute('aria-expanded'),'false');
    const narration=lifecycle.getByTestId('turn-progress-narration');
    assert.equal(await narration.count(),0);
    await execution.press('Enter');
    await narration.getByRole('heading',{name:'Progress update',exact:true}).waitFor();
    assert.equal(await narration.locator('li').count(),2);
    assert.equal(await narration.locator('strong').textContent(),'Reviewing evidence:');
    assert.equal(await narration.locator('code').count(),2);
    assert.equal(await narration.getAttribute('data-forge-type'),'body');
    assert.doesNotMatch(await narration.textContent(),/###|\*\*|`/);
    const spinner=lifecycle.locator('.app-run-progress-spinner');
    assert.equal(await spinner.evaluate(node=>getComputedStyle(node).animationName),'app-run-progress-spin');
    assert.ok(parseFloat(await spinner.evaluate(node=>getComputedStyle(node).animationDuration))>0);
    await spinner.evaluate(node=>node.style.setProperty('--agently-theme-motion-fast','200ms'));
    assert.equal(await spinner.evaluate(node=>getComputedStyle(node).animationDuration),'1.6s');
    await spinner.evaluate(node=>node.style.removeProperty('--agently-theme-motion-fast'));
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await spinner.evaluate(node=>getComputedStyle(node).animationName),'none');
    await page.emulateMedia({reducedMotion:'no-preference'});
    const advance=lifecycle.getByRole('button',{name:'Complete example step',exact:true});
    await advance.click();
    assert.match(await lifecycle.getByTestId('turn-progress-summary').textContent(),/4 steps completed/);
    await execution.press('Space');
    if(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) {
      mkdirSync(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,{recursive:true});
      await lifecycle.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`progress-active-${viewport.width}.png`)});
    }
    await page.clock.fastForward(31000);
    assert.match(await lifecycle.textContent(),/Reviewing evidence/);
    assert.match(await lifecycle.textContent(),/No new updates/);
    assert.equal(await lifecycle.locator('.app-run-progress').evaluate(node=>node.scrollWidth<=node.clientWidth),true);
    if(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) await lifecycle.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`progress-quiet-${viewport.width}.png`)});
    await advance.click();
    await page.waitForFunction(()=>!document.querySelector('#foundation-request-lifecycle').textContent.includes('No new updates'));
    assert.equal(await activity.getByRole('button',{name:'Stop request',exact:true}).count(),0);
    assert.equal(await lifecycle.getByTestId('chat-composer-send').count(),0);
    await lifecycle.getByRole('button',{name:'Stop response',exact:true}).click();
    assert.match(await lifecycle.textContent(),/Request canceled/);
    assert.match(await execution.textContent(),/Worked for /);
    await execution.press('Enter');
    assert.equal(await history.locator('.app-iteration-tool-row').count(),6);
    await execution.press('Space');
    await lifecycle.getByRole('button',{name:'Review and retry',exact:true}).click();
    await lifecycle.getByRole('button',{name:'Complete example request',exact:true}).click();
    await lifecycle.getByTestId('turn-completed-status').waitFor();
    assert.match(await execution.textContent(),/Worked for /);
    assert.equal(await execution.getAttribute('data-forge-type'),'metadata');
    assert.equal(await execution.getAttribute('aria-expanded'),'false');
    assert.ok((await activity.boundingBox()).height<=(viewport.width<500?44:32));
    assert.equal(await lifecycle.getByRole('button',{name:'Stop response',exact:true}).count(),0);
    assert.equal(await lifecycle.getByTestId('chat-composer-send').count(),1);
    assert.doesNotMatch(await activity.textContent(),/Your response is ready|Request complete|Execution details/);
    const failedNotice = lifecycle.getByTestId('turn-terminal-notice');
    const retry = failedNotice.getByRole('button',{name:'Retry',exact:true});
    assert.equal(await retry.getAttribute('data-forge-variant'),'link');
    await activate(retry);
    assert.equal(await lifecycle.getByTestId('chat-composer-input').inputValue(),'Summarize the example findings.');
    if(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS)await activity.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`activity-complete-${viewport.width}.png`)});
    await execution.press('Enter');
    assert.equal(await history.locator('.app-iteration-tool-row').count(),6);
    if(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS)await activity.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`activity-expanded-${viewport.width}.png`)});
    await execution.press('Space');
    await lifecycle.getByRole('button',{name:'Open example review',exact:true}).click();
    const review=page.locator('.app-request-review-dialog');await review.waitFor();
    const locked=review.locator('[data-forge-review-table=example-locked-approval]');
    assert.equal(await locked.getByRole('checkbox').first().isDisabled(),true);
    assert.equal(await review.getByRole('button',{name:'Download CSV',exact:true}).count(),0);
    for(const role of ['section','body','metadata','label']) {
      const target=review.locator(`[data-forge-type="${role}"]`).first();
      assert.equal(await target.evaluate((node,role)=>{const s=getComputedStyle(node),p=`--forge-type-${role}-`,probe=document.createElement('span');probe.style.fontSize=s.getPropertyValue(p+'size');node.appendChild(probe);const resolved=getComputedStyle(probe).fontSize;probe.remove();return s.fontSize===resolved && s.fontWeight===s.getPropertyValue(p+'weight').trim();},role),true);
    }
    await review.getByRole('button',{name:'Close example',exact:true}).click();
    const selected = await page.getByRole('combobox',{name:'Workspace theme',exact:true}).inputValue();
    const roleTokens = catalog.themes.find(theme => theme.id === selected).modes.light;
    const selectedTheme=catalog.themes.find(theme=>theme.id===selected);
    const profileTheme=catalog.themes.find(theme=>theme.id===selectedTheme.presentations?.document)||selectedTheme;
    const profileTokens=profileTheme.modes.light||profileTheme.modes[profileTheme.fallbackMode];
    for(const [key,tokens] of [['profile-legacy',roleTokens],['profile-document',profileTokens]]) {
      const text=page.locator(`#foundation-presentation-profile [data-forge-window-key="${key}"] p`);
      const type=await text.evaluate(node=>{const s=getComputedStyle(node);return {size:s.fontSize,weight:s.fontWeight,leading:s.lineHeight};});
      if(tokens['typography.body.size']!=null) assert.equal(type.size,`${tokens['typography.body.size']}px`);
      if(tokens['typography.body.weight']!=null) assert.equal(type.weight,String(tokens['typography.body.weight']));
      if(tokens['typography.body.lineHeight']!=null) assert.equal(type.leading,`${tokens['typography.body.lineHeight']}px`);
    }

    for (const label of ['Workspace theme', 'Workspace color mode']) {
      const select = page.getByRole('combobox', {name:label,exact:true});
      const geometry = await select.evaluate(node => {
        const icon = node.parentElement.querySelector('svg');
        const control = node.getBoundingClientRect();
        const glyph = icon?.getBoundingClientRect();
        const css = getComputedStyle(node);
        return {native:node.tagName,shared:node.parentElement.classList.contains('forge-select-control'),appearance:css.appearance,baseSelectSupported:CSS.supports('appearance','base-select'),padding:parseFloat(css.paddingInlineEnd),inset:glyph ? control.right-glyph.right : null,size:glyph?.width,decorative:icon?.getAttribute('aria-hidden'),pointer:icon ? getComputedStyle(icon).pointerEvents : null,height:control.height};
      });
      assert.equal(geometry.native, 'SELECT');
      assert.equal(geometry.shared, true, 'Settings dropdowns must use the shared select');
      assert.equal(geometry.appearance, geometry.baseSelectSupported ? 'base-select' : 'none', 'Settings retain the shared native popup appearance and platform fallback');
      assert.equal(geometry.padding, 32);
      assert.ok(Math.abs(geometry.inset-10)<0.1, 'Chevron must be inset from the right edge');
      assert.equal(geometry.size, 16);
      assert.equal(geometry.decorative, 'true');
      assert.equal(geometry.pointer, 'none');
      if (viewport.width<500) assert.ok(geometry.height>=44);
    }
    if (process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) {
      mkdirSync(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,{recursive:true});
      await page.locator('.app-ui-settings-card').first().screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`settings-${viewport.width}.png`)});
    }
    const mode = page.getByRole('combobox',{name:'Workspace color mode',exact:true});
    await mode.selectOption('light');
    assert.equal(await mode.inputValue(), 'light');
    const resolvedColor = value => page.evaluate(color => {const node = document.createElement('span'); node.style.color = color; document.body.appendChild(node); const result = getComputedStyle(node).color; node.remove(); return result;}, value);
    for (const status of ['info', 'success', 'warning', 'danger']) {
      const callout = page.locator(`.bp6-callout[data-forge-status="${status}"]`);
      const expected = roleTokens[`status.${status}.background`] || await callout.evaluate(node => getComputedStyle(node.closest('.agently-workspace')).getPropertyValue(`--forge-status-${node.dataset.forgeStatus}-background`).trim());
      assert.equal(await callout.evaluate(node => getComputedStyle(node).backgroundColor), await resolvedColor(expected));
    }
    const refresh = page.getByRole('button', {name: 'Reload workspace appearance', exact: true});
    assert.equal(await refresh.getAttribute('data-forge-variant'), 'ghost');
    assert.equal(await refresh.evaluate(node => getComputedStyle(node).fontSize), `${roleTokens['typography.label.size']}px`);
    await activate(refresh);
    assert.equal(await page.evaluate(() => window.__foundationRefresh), 1);
    assert.equal(await size('.app-ui-settings-title'), `${roleTokens['typography.section.size']}px`);
    assert.equal(await size('.forge-type-specimen [data-forge-type="section"]'), `${roleTokens['typography.section.size']}px`);
    for (const check of pilot?.elements || []) {
      assert.equal(await size(check.selector), `${roleTokens[`typography.${check.role}.size`]}px`);
      const actualType = await page.locator(check.selector).evaluate(node => {const css=getComputedStyle(node); return {weight:css.fontWeight,leading:css.lineHeight,tracking:css.letterSpacing};});
      assert.equal(actualType.weight, `${roleTokens[`typography.${check.role}.weight`]}`);
      assert.ok(Math.abs(parseFloat(actualType.leading)-roleTokens[`typography.${check.role}.lineHeight`])<0.01, 'Pilot role leading must inherit the catalog');
      assert.ok(Math.abs((parseFloat(actualType.tracking)||0)-roleTokens[`typography.${check.role}.letterSpacing`]*roleTokens[`typography.${check.role}.size`])<0.01, 'Pilot role tracking must inherit the catalog');
      if (pilot.expectedFont) assert.ok((await page.locator(check.selector).evaluate(node => getComputedStyle(node).fontFamily)).includes(pilot.expectedFont));
    }
    for (const check of pilot?.nonOverlap || []) {
      const first = await page.locator(check.first).boundingBox();
      const second = await page.locator(check.second).boundingBox();
      assert.ok(first.y + first.height <= second.y, 'Pilot content must not overlap');
    }
    if (pilot?.expectedFont) assert.equal(await page.evaluate(family => [...document.fonts].some(face => face.family.includes(family) && face.status === 'loaded'), pilot.expectedFont), true);
    for (const check of pilot?.actions || []) {
      const action = page.locator('[data-foundation-pilot]').getByRole('button', {name: check.name, exact: true});
      assert.equal(await action.getAttribute('data-forge-variant'), check.variant);
      assert.equal(await action.locator('svg.forge-icon').count(), 1);
      await activate(action);
      assert.equal(await page.evaluate(() => window.__foundationActions?.at(-1)), check.handler);
      assert.equal(await action.textContent(), check.name, 'Action label must render once');
      assert.equal(await action.evaluate(node => getComputedStyle(node, '::after').content), 'none', 'Migrated actions must not depend on generated labels');
    }
    if (pilot?.iconStyle) {
      for (const example of pilot.iconExamples) {
        const svg = page.locator(`.forge-foundation-icon-example svg.lucide-${example.name.slice(7)}`);
        assert.equal(await svg.getAttribute('viewBox'), '0 0 24 24');
        const actual = await svg.evaluate(node => {const css = getComputedStyle(node); return {size: parseFloat(css.width), strokeWidth: parseFloat(css.strokeWidth)};});
        assert.deepEqual(actual, pilot.iconStyle);
        assert.ok((await svg.getAttribute('class')).includes(example.name.slice(7)));
      }
    }
    if (viewport.width < 500) assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true, 'Touch checks must retain a coarse pointer');
    for (const [index, table] of (pilot?.tables || []).entries()) {
      const scope = page.locator('[data-foundation-table-pilot]').nth(index);
      const rendered = scope.locator('.forge-document-table');
      const header = rendered.locator('th').first();
      const headerStyle = await header.evaluate(node => {const css = getComputedStyle(node); return {weight: css.fontWeight, transform: css.textTransform, leftBorder: css.borderLeftWidth, size: css.fontSize};});
      for (const check of table.checks.referenceStyles || []) {
        const actual = await rendered.locator(check.selector).first().evaluate((node, properties) => Object.fromEntries(properties.map(property => [property, getComputedStyle(node)[property]])), Object.keys(check.styles));
        const expected={...check.styles};
        if (viewport.width<500 && 'minHeight' in expected) expected.minHeight='44px';
        assert.deepEqual(actual, expected, `Reviewed reference styles for ${check.selector}`);
      }
      assert.equal(headerStyle.weight, table.checks.headerWeight);
      assert.equal(headerStyle.transform, 'none');
      assert.equal(headerStyle.leftBorder, '0px');
      assert.equal(headerStyle.size, `${table.checks.headerSize || roleTokens['typography.metadata.size']}px`);
      const bodyOverride=await page.addStyleTag({content:`.agently-workspace[data-forge-theme="${selected}"][data-forge-color-mode="light"] .forge-document-table-wrap {--forge-type-body-size:14px;--forge-type-body-weight:500;--forge-type-body-line-height:22px;--forge-type-body-letter-spacing:0.02em;--forge-type-body-family:monospace;}`});
      for (const actual of await rendered.locator('[data-column-align="right"] input, td[data-read-only] span').evaluateAll(nodes=>nodes.map(node=>{const css=getComputedStyle(node);return [css.fontSize,css.fontWeight,css.lineHeight,css.letterSpacing,css.fontFamily];}))) {
        assert.deepEqual(actual.slice(0,4),['14px','500','22px','0.28px']);
        assert.match(actual[4],/monospace/);
      }
      await bodyOverride.evaluate(node=>node.remove());
      assert.equal(await rendered.locator('.forge-table-row-details').count(), 0);
      const wrap = scope.locator('.forge-document-table-wrap');
      const details = scope.locator(`td[data-column-key="${table.checks.detailsField}"] span`).first();
      const multiline = rendered.locator('td:first-child textarea').first();
      assert.equal(await multiline.evaluate(node => node.style.height), 'auto', 'Native content sizing follows theme/font loading');
      assert.ok(await multiline.evaluate(node => node.scrollHeight <= node.clientHeight + 1), 'Long names remain fully visible');
      assert.equal(await details.textContent(), String(table.rows[0][table.checks.detailsField]));
      assert.equal(await rendered.getByRole('columnheader', {name: table.container.columns.find(column=>column.key===table.checks.detailsField).label,exact:true}).count(),1);
      assert.equal(await rendered.locator('thead svg').count(),0);
      if (process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) {
        mkdirSync(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,{recursive:true});
        await scope.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`table-${viewport.width}.png`)});
        await page.locator('#foundation-actions').screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`icons-${viewport.width}.png`)});
      }
      const quantity=rendered.locator('[data-column-align="right"] input').first();
      const originalQuantity=await quantity.inputValue();
      if (viewport.width<500) {
        await quantity.tap();
        assert.equal(await quantity.evaluate(node=>node===document.activeElement),true);
        assert.ok((await quantity.boundingBox()).height>=44);
        await quantity.press('Escape');
      }

      if (viewport.width>1000) {
        await quantity.hover();
        assert.notEqual(await quantity.evaluate(node=>getComputedStyle(node).borderTopColor),'rgba(0, 0, 0, 0)');
        assert.equal(await multiline.evaluate(node=>getComputedStyle(node).borderTopColor),'rgba(0, 0, 0, 0)');
      }
      assert.equal(await details.locator('input,select,textarea').count(),0);
      const nameColumn = table.container.columns.find(column => column.key === table.checks.nameKey);
      const name = scope.getByRole('textbox', {name: `${nameColumn.label} row 1`, exact: true});
      await name.fill('Edited example name');
      const numberColumn = table.container.columns.find(column => column.key === table.checks.numberKey);
      await scope.getByRole('spinbutton', {name: `${numberColumn.label} row 1`, exact: true}).fill('9876');
      assert.equal(await page.evaluate(key => window.__foundationTableRows[0][key], table.checks.nameKey), 'Edited example name');
      assert.equal(await page.evaluate(key => window.__foundationTableRows[0][key], table.checks.numberKey), 9876);
      const numeric=scope.getByRole('spinbutton', {name: `${numberColumn.label} row 1`, exact:true});
      await numeric.press('Escape');
      assert.equal(await numeric.inputValue(),originalQuantity);
      assert.equal(await name.inputValue(),'Edited example name','Cancel preserves another field edit');
      await numeric.fill('9876');
      await numeric.press('Enter');
      assert.equal(await numeric.evaluate(node=>node===document.activeElement),false);

      assert.equal(await page.evaluate(key => window.__foundationTableRows[0][key], table.checks.detailsField), table.rows[0][table.checks.detailsField]);
      await activate(scope.getByRole('button', {name: `${table.container.removeRowLabel || 'Remove row'} 2`, exact: true}));
      assert.equal(await rendered.locator('tbody > tr').count(), table.rows.length - 1);
      assert.equal((await page.evaluate(() => window.__foundationTableRows)).length, table.rows.length - 1);
    }
    if (process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS) {
      mkdirSync(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.AGENTLY_TYPOGRAPHY_SCREENSHOTS,`foundation-${viewport.width}.png`),fullPage:true});
    }
    // Quiet actions keep the same boundary on hover; only keyboard focus adds a ring.
    if (viewport.width > 500) {
      const quiet = [page.getByRole('button',{name:'Ghost action',exact:true}), page.getByRole('button',{name:'Reset example count',exact:true})];
      for (const colorMode of ['light','dark']) {
        await mode.selectOption(colorMode);
        for (const action of quiet) {
          await action.click();
          await action.hover();
          await page.waitForFunction(node=>getComputedStyle(node).backgroundColor!=='rgba(0, 0, 0, 0)',await action.elementHandle());
          const hovered=await action.evaluate(node=>{const s=getComputedStyle(node);return {border:s.borderColor,outline:s.outlineWidth,outlineStyle:s.outlineStyle,shadow:s.boxShadow};});
          assert.match(hovered.border,/transparent|rgba\(0, 0, 0, 0\)/,'Quiet hover must not add a border');
          assert.ok(hovered.outlineStyle==='none'||parseFloat(hovered.outline)===0,'Hover must not draw a focus ring');
          assert.equal(hovered.shadow,'none','Quiet hover must not add an outline-like shadow');
        }
      }
      await mode.selectOption('light');
    }
    for (const calendarMode of ['light', 'dark']) {
      await mode.selectOption(calendarMode);
      await verifyCalendarOpening(page);
    }
    await mode.selectOption('light');
    const before = await size('.app-ui-settings-title');
    await page.evaluate(content => { document.querySelector('style[data-workspace-style]').textContent += content; }, `.agently-application[data-agently-theme="${selected}"][data-agently-color-mode="light"], .agently-application[data-agently-theme="${selected}"][data-agently-color-mode="light"] [data-agently-presentation] {--agently-theme-type-section-size:21px;--agently-theme-type-section-weight:400;--agently-theme-type-section-line-height:30px;--agently-theme-type-section-letter-spacing:0.02em;--forge-type-section-size:21px;--forge-type-section-weight:400;--forge-type-section-line-height:30px;--forge-type-section-letter-spacing:0.02em;} .agently-workspace[data-forge-theme="${selected}"][data-forge-color-mode="light"] {--forge-type-section-size:21px;--forge-type-section-weight:400;--forge-type-section-line-height:30px;--forge-type-section-letter-spacing:0.02em;}`);
    assert.notEqual(before, '21px');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.app-ui-settings-title')).fontSize === '21px');
    for (const selector of ['.app-ui-settings-title', '.forge-type-specimen [data-forge-type="section"]']) {
      const actual=await page.locator(selector).evaluate(node=>{const css=getComputedStyle(node);return [css.fontSize,css.fontWeight,css.lineHeight,css.letterSpacing];});
      assert.deepEqual(actual,['21px','400','30px','0.42px']);
    }
    await page.evaluate(content => { document.querySelector('style[data-workspace-style]').textContent += content; }, `.agently-application[data-agently-theme="${selected}"][data-agently-color-mode="light"], .agently-application[data-agently-theme="${selected}"][data-agently-color-mode="light"] [data-agently-presentation] {--agently-theme-type-metadata-size:13px;--agently-theme-type-metadata-weight:600;--agently-theme-type-metadata-line-height:18px;--agently-theme-type-metadata-letter-spacing:0.01em;--agently-theme-type-metadata-family:monospace;--forge-type-metadata-size:13px;--forge-type-metadata-weight:600;--forge-type-metadata-line-height:18px;--forge-type-metadata-letter-spacing:0.01em;--forge-type-metadata-family:monospace;} .agently-workspace[data-forge-theme="${selected}"][data-forge-color-mode="light"] {--forge-type-metadata-size:13px;--forge-type-metadata-weight:600;--forge-type-metadata-line-height:18px;--forge-type-metadata-letter-spacing:0.01em;--forge-type-metadata-family:monospace;}`);
    for (const selector of ['.app-workspace-appearance-controls [data-forge-type="metadata"]', '.forge-type-specimen [data-forge-type="metadata"]', ...(pilot?.elements || []).filter(check => check.role === 'metadata').map(check => check.selector)]) {
      const consumers=await page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{const css=getComputedStyle(node);return [css.fontSize,css.fontWeight,css.lineHeight,css.letterSpacing,css.fontFamily];}));
      assert.ok(consumers.length>0);
      for (const actual of consumers) {
        assert.deepEqual(actual.slice(0,4),['13px','600','18px','0.13px']);
        assert.match(actual[4],/monospace/);
      }
    }
    const themePicker = page.getByRole('combobox',{name:'Workspace theme',exact:true});
    const offeredThemes = await themePicker.locator('option').evaluateAll(options => options.map(option => ({id:option.value,label:option.textContent})));
    assert.deepEqual(offeredThemes,catalog.themes.map(theme => ({id:theme.id,label:theme.label})), 'The picker must offer exactly the published catalog themes');
    assert.equal(offeredThemes.some(theme => theme.id === 'forge-default'),false,'The retired fallback must not appear as a theme choice');
    await themePicker.selectOption(catalog.defaultTheme);
    assert.equal(await mode.isDisabled(),false,'The named catalog default keeps its color modes available');
    assert.equal(await mode.evaluate(node=>node.parentElement.classList.contains('forge-select-control')),true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true);
    assert.deepEqual(failures,[]);
    await page.close();
  }
  console.log('shared component and workspace role propagation passed');
  console.log('typography browser proof passed: desktop, narrow, controls, portal, and approved monospace');
} finally {
  await browser?.close();
  await server.close();
}

await verifySignedOutWorkspace();
