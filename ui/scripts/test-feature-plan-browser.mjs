// Point at a disposable, freshly bootstrapped local server. Approval runs Coder.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

const author = process.argv.includes('--author');
const url = new URL(process.argv[2]);
assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Use a disposable local workspace.');
const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CHANNEL || 'chromium'});
try {
  const errors = [];
  const counts = new Map();
  const openSession = async () => {
    const tab = await browser.newPage();
    tab.on('pageerror', error => errors.push(error.name));
    tab.on('request', request => {
      const name = decodeURIComponent(new URL(request.url()).pathname).match(/\/tools\/workflow:workflow_(\w+)\/execute$/)?.[1];
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    });
    return tab;
  };
  let page = await openSession();
  const started = Date.now();
  const label = text => page.getByText(text, {exact: true}).filter({visible: true});
  let approve = label('Approve and send to Coder');
  const waitForPhase = async target => {
    await target.or(page.getByText(/^Run (failed|cancelled)|^Workflow request failed/)).first().waitFor({timeout: 180000});
    assert.ok(await target.isVisible(), 'Workflow did not reach the expected stage.');
  };
  const read = async (name, data) => {
    const response = await page.request.post(new URL('/v1/tools/' + encodeURIComponent(name) + '/execute', url).href,
      {headers: {Origin: url.origin}, data});
    assert.equal(response.status(), 200, name);
    return JSON.parse((await response.json()).result);
  };
  const runs = async () => (await read('workflow:workflow_list_runs', {pageSize: 2})).runs;
  await page.goto(url.href);
  const planner = page.getByRole('button', {name: 'Feature planner', exact: true});
  await planner.waitFor();
  assert.equal((await runs()).length, 0, 'Expected an empty local workspace.');
  const opened = Date.now();
  const idea = 'Let a shop manager download the filtered orders as a CSV with column headers.';
  let workflowURI = 'workflow://default/feature-plan';
  if (author) {
    await label('No conversations').waitFor();
    let lastTurn;
    const send = async prompt => {
      const editor = page.getByPlaceholder('Type your message…');
      await editor.fill(prompt);
      await page.getByRole('button', {name: 'Send', exact: true}).click();
      await page.waitForURL(/\/conversation\/[^/]+/);
      const id = new URL(page.url()).pathname.split('/').at(-1);
      // Chat can briefly be idle while tool results are being committed.
      // Wait for this specific turn before reading personal resources.
      const deadline = Date.now() + 180000;
      while (Date.now() < deadline) {
        const response = await page.request.get(new URL('/v1/conversations?pageSize=8', url).href);
        assert.equal(response.status(), 200);
        const item = (await response.json()).Rows.find(row => row.id === id);
        if (item?.lastTurnId && item.lastTurnId !== lastTurn) {
          assert.ok(!['failed', 'cancelled', 'waiting_for_user'].includes(item.status), item.status);
          if (item.status === 'succeeded') {
            lastTurn = item.lastTurnId;
            return;
          }
        }
        await page.waitForTimeout(1500);
      }
      assert.fail('Chat turn did not finish');
    };
    await send("Save a personal workflow called Shop Launch. Create a new Agent called Launch Writer to write a launch brief, and a new reusable skill called Risk Check that tells it to include a section titled Risk Check. Have Chatter use both to write the brief from my idea, pause for my approval, then have Coder use the built-in feature review to write the implementation plan. Use the Feature planner example and keep its approval choices. Save all three in My Workspace. Don't run it yet.");
    for (const kind of ['playbook', 'skill', 'workflow']) {
      const {items} = await read('my_workspace:resource', {action: 'list', kind});
      assert.equal(items?.length, 1, kind);
      assert.ok(items[0].uri.startsWith(kind + '://users/'));
      if (kind === 'workflow') workflowURI = items[0].uri;
    }
    assert.equal((await runs()).length, 0, 'Saving must not dispatch an agent.');
    await send('Run Shop Launch now with my Risk Check skill. Stop for my approval. My idea is ' + idea);
    await planner.click();
  } else {
    await planner.click();
    await label('Start with an idea. You’ll review the brief before Coder runs.').waitFor();
    await page.locator('textarea:visible').last().fill(idea);
    await label('Draft brief').click();
  }
  await waitForPhase(approve);
  const ready = Date.now();
  const [pending] = await runs();
  assert.equal(pending.uri, workflowURI);
  assert.equal(pending.businessState, 'awaiting_review');
  if (author) assert.match(await page.locator('body').innerText(), /Risk Check/i);
  assert.equal(counts.get('respond'), undefined);
  assert.equal(await label('Coder finished the plan.').count(), 0);
  // Restore using a new browser session with no saved tabs or form state.
  await page.close();
  page = await openSession();
  await page.goto(url.href);
  await page.getByRole('button', {name: 'Feature planner', exact: true}).click();
  approve = label('Approve and send to Coder');
  await waitForPhase(approve);
  const decided = Date.now();
  await approve.click();
  await waitForPhase(label('Coder finished the plan.'));
  assert.equal(await approve.count(), 0);
  await label('Next pending approval').click();
  await label('No pending approvals.').waitFor();
  assert.equal(counts.get('respond'), 1);
  if (!author) assert.equal(counts.get('start'), 1);
  const finished = await runs();
  assert.equal(finished.length, 1);
  assert.equal(finished[0].id, pending.id);
  assert.equal(finished[0].businessState, 'plan_ready');
  assert.equal((await read('workflow:workflow_count_assignments', {})).count, 0);
  assert.deepEqual(errors, []);
  console.log({openMs: opened - started, draftMs: ready - opened, restoreMs: decided - ready,
    planAndReadbackMs: Date.now() - decided, calls: Object.fromEntries(counts)});
} finally {
  await browser.close();
}
