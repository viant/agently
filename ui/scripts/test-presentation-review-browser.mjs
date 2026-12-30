// Run only against a disposable local workspace with a configured model.
// The test makes two model calls and accepts a synthetic presentation.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from 'playwright';

const url = new URL(process.argv[2]);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
const dir = path.resolve(process.argv[3] || '../output/playwright/presentation');
await mkdir(dir, {recursive: true});
const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
let page;
let decisions = 0;
const errors = [];
const button = (name) => page.getByRole('button', {name, exact: true}).filter({visible: true});
async function open() {
  if (page) await page.close();
  page = await browser.newPage({viewport: {width: 1350, height: 910}, acceptDownloads: true});
  page.on('pageerror', (e) => errors.push(e.name));
  page.on('request', (r) => {
    if (decodeURIComponent(r.url()).includes('workflow:workflow_respond/execute')) decisions++;
  });
  page.setDefaultTimeout(18000);
  await page.goto(url.href, {waitUntil: 'domcontentloaded'});
  await button('My Tasks').waitFor({timeout: 60000});
}
const shot = (name) => page.screenshot({path: path.join(dir, name + '.png')});
async function waitForStep(name) {
  const target = button(name);
  const failed = page.locator('.pw-content [role=alert]').filter({visible: true});
  await target.or(failed).first().waitFor({timeout: 175000});
  if (!(await target.count()))
    throw new Error('Review did not open: ' + (await failed.first().innerText()).slice(0, 200));
}
try {
  await open();
  await button('My Agents').click();
  await page.getByText('Outline Writer', {exact: true}).first().waitFor();
  await shot('agents');
  await button('Workflows').click();
  await page.getByText('Document to PowerPoint', {exact: true}).first().waitFor();
  await shot('workflows');
  const builtin = page
    .locator('.pw-list > .pw-row')
    .filter({has: page.getByText('Document to PowerPoint', {exact: true})});
  await builtin.getByRole('button', {name: 'Customize', exact: true}).click();
  const title = 'Inbox trial review';
  await page.getByRole('region', {name: 'Workflow builder'}).waitFor();
  await page.getByRole('textbox', {name: 'Name', exact: true}).fill(title);
  const agent = page.getByLabel('Agent reference', {exact: true});
  await agent.fill('coder');
  await button('Save workflow').click();
  const personal = page
    .locator('.pw-list > .pw-row')
    .filter({has: page.getByText(title, {exact: true})})
    .first();
  await personal.getByRole('button', {name: 'Edit', exact: true}).click();
  await agent.waitFor();
  assert.equal(await agent.inputValue(), 'coder');
  await agent.fill('chatter');
  await shot('diagram');
  await button('Save workflow').click();
  await personal.getByRole('button', {name: 'Run', exact: true}).click();
  const source =
    'The support team ran a four-week trial of a shared inbox. Median reply time fell from 6 hours to 4 hours. Duplicate replies dropped from 18 to 7 a week. Only two teams participated. Managers propose a second trial with the weekend team before any wider rollout.';
  await page
    .getByLabel('Upload source document', {exact: true})
    .setInputFiles({name: 'inbox-trial.txt', mimeType: 'text/plain', buffer: Buffer.from(source)});
  await page.getByLabel('Source document', {exact: true}).waitFor();
  await page.waitForFunction((s) => document.querySelector('textarea[id$="-document"]')?.value === s, source);
  await page
    .getByLabel('Audience and presentation goals', {exact: true})
    .fill(
      'Present the inbox trial to the operations directors in four slides. Close with the proposal for a second trial.'
    );
  await shot('document');
  await button('Draft outline').click();
  await waitForStep('Approve outline');
  assert.equal(await button('Download PowerPoint').count(), 0);
  assert.equal(await button('Accept slides').count(), 0);
  console.log('Outline awaiting review');
  await shot('outline');
  await open();
  const bell = page.getByRole('button', {name: /Tasks and approvals .*pending/i});
  await bell.click({timeout: 26000});
  await page
    .getByRole('button', {name: /Approve presentation outline/})
    .first()
    .waitFor();
  await shot('bell');
  await page
    .getByRole('button', {name: /Approve presentation outline/})
    .first()
    .click();
  await page.getByRole('dialog').getByRole('button', {name: 'Approve outline'}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state: 'hidden'});
  await button('My Tasks').click();
  await button('Review').first().waitFor();
  await shot('tasks');
  await page
    .locator('.pw-list > .pw-row')
    .filter({hasText: 'Approve presentation outline'})
    .first()
    .getByRole('button', {name: 'Review', exact: true})
    .click();
  await button('Approve outline').click();
  await waitForStep('Accept slides');
  assert.equal(decisions, 1);
  assert.equal(await button('Download PowerPoint').count(), 0);
  const n = await page.locator('.pw-slide:visible').count();
  assert.ok(n >= 3 && n <= 8);
  console.log('Final review', n, 'slides');
  await shot('slides');
  await button('Accept slides').click();
  await waitForStep('Download PowerPoint');
  const download = page.waitForEvent('download');
  await button('Download PowerPoint').click();
  const data = await download;
  assert.ok(data.suggestedFilename().endsWith('.pptx'));
  await data.saveAs(path.join(dir, 'reviewed.pptx'));
  assert.equal(decisions, 2);
  await open();
  await button('My Tasks').click();
  await page.getByLabel('Task status').selectOption('completed');
  await page.getByText('Accept PowerPoint slides', {exact: true}).first().waitFor();
  assert.ok((await button('Open').count()) >= 2);
  await shot('history');
  await page
    .locator('.pw-list > .pw-row')
    .filter({hasText: 'Accept PowerPoint slides'})
    .first()
    .getByRole('button', {name: 'Open'})
    .click();
  await waitForStep('Download PowerPoint');
  assert.equal(await page.locator('.pw-slide:visible').count(), n);
  assert.deepEqual(errors, []);
  console.log('PASS: two decisions, download, history and reopen.');
} catch (e) {
  if (page) {
    await shot('failure');
    console.log((await page.locator('body').innerText()).slice(-520));
  }
  throw e;
} finally {
  await browser.close();
}
