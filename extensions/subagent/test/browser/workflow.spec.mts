import { type Page } from '@playwright/test';
import { test, expect, openPanels, panelTile, togglePanel } from '../../../../tests/browser/portal-mock';

/**
 * A workflow's run (src/WorkflowCard.tsx, src/WorkflowPanel.tsx): its card in the conversation, one line with a dot
 * for each agent, and the Swarm panel a click on it opens. `?phase=workflow` of the portal's test page of a chat has
 * two calls of the tool, one ended (wf-call-1) and one running (wf-call-2); their runs are told the page as the server
 * half tells them (`window.serverPush`).
 */
test.use({ installed: ['extensions/subagent'] });

const now = Date.now();
const finished = {
  id: 'wf-1', chat: 'preview', name: 'Review the auth change', toolCallId: 'wf-call-1', status: 'done', since: now - 60_000, until: now - 40_000, result: 'No bugs found.', output: 'Checked login\nChecked tokens',
  phases: [{ title: 'Find' }],
  agents: [
    { n: 0, label: 'Look at login', phase: 'Find', status: 'done', id: 'kid-1', since: now - 59_000, until: now - 50_000 },
    { n: 1, label: 'Look at tokens', phase: 'Find', status: 'reused' },
  ],
  log: ['2 files looked at'],
};
const running = {
  id: 'wf-2', chat: 'preview', name: 'Sweep the docs', toolCallId: 'wf-call-2', status: 'running', since: now - 20_000,
  phases: [],
  agents: [
    { n: 0, label: 'a.md', status: 'done', since: now - 19_000, until: now - 10_000 },
    { n: 1, label: 'b.md', status: 'done', since: now - 19_000, until: now - 9_000 },
    { n: 2, label: 'c.md', status: 'running', id: 'wf-kid', since: now - 9_000 },
    { n: 3, label: 'd.md', status: 'running', since: now - 8_000 },
    { n: 4, label: 'e.md', status: 'queued' },
  ],
  log: [],
};

const push = (page: Page, data: unknown) => page.evaluate((d) => (window as any).serverPush('pithagoras-subagent', d), data);
const card = (page: Page, name: string) => page.locator('.wf-card').filter({ hasText: name });
const panel = (page: Page) => page.locator('.sub-panel');

test("a run's card is one line: a dot for each agent the script asked for, those at work glowing, how far it is, and Stop while it runs", async ({ page }) => {
  const stops: string[] = [];
  await page.route('**/api/x/pithagoras-subagent/chats/preview/workflows/*/stop', async (route) => {
    stops.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto('/tests/chat.html?phase=workflow');
  // Before its run is heard of, the portal's own card.
  await expect(page.locator('.wf-card')).toHaveCount(0);
  await push(page, { type: 'workflows', runs: [finished, running] });

  const live = card(page, 'Sweep the docs');
  await expect(live.locator('.wf-title')).toHaveText('Sweep the docs');
  await expect(live.locator('.wf-detail')).toHaveText('2 of 5 done · 2 working');
  await expect(live.locator('.wf-time')).toHaveText(/^\d+s$/);
  await expect(live.locator('.swarm-grid i')).toHaveCount(5);
  await expect(live.locator('.swarm-grid i.is-running')).toHaveCount(2);
  await expect(live.locator('.swarm-grid i.is-queued')).toHaveCount(1);
  // One line: no agent listed, no log, not the portal's card under it.
  await expect(live.locator('.wf-agent')).toHaveCount(0);
  const box = (await live.boundingBox())!;
  expect(box.height).toBeLessThan(60);
  await live.getByRole('button', { name: 'Stop' }).click();
  await expect.poll(() => stops).toEqual(['/api/x/pithagoras-subagent/chats/preview/workflows/wf-2/stop']);

  // A dot more as the script asks for another.
  await push(page, { type: 'workflow', run: { ...running, agents: [...running.agents, { n: 5, label: 'f.md', status: 'queued' }] } });
  await expect(live.locator('.swarm-grid i')).toHaveCount(6);

  const over = card(page, 'Review the auth change');
  await expect(over.locator('.wf-detail')).toHaveText('Finished · 2 agents');
  await expect(over.locator('.wf-time')).toHaveText('20s');
  await expect(over.locator('.swarm-grid i.is-running')).toHaveCount(0);
  await expect(over.getByRole('button', { name: 'Stop' })).toHaveCount(0);
});

test('a click on a card opens its run in the Swarm panel: the grid and what it counts, the agents by phase, and folded what came back, the log and the script', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [finished, running] });
  // The panel is in the drawer once the chat has had a run.
  await openPanels(page);
  await expect(panelTile(page, 'Swarm')).toBeVisible();
  await page.keyboard.press('Escape');

  await card(page, 'Review the auth change').locator('.wf-open').click();
  await expect(panel(page).locator('.wf-name')).toHaveText('Review the auth change');
  await expect(panel(page).locator('.wf-state')).toHaveText('Finished · 20s');
  // No tab for each run: a step to the one before and the one after.
  await expect(panel(page).getByRole('tab')).toHaveCount(0);
  await expect(panel(page).locator('.wf-nav')).toContainText('1 of 2');
  await expect(panel(page).getByRole('button', { name: 'The run before' })).toBeDisabled();
  // No count of the whole run: each phase says its own.
  await expect(panel(page).locator('.wf-counts')).toHaveCount(0);
  // The agents by phase, open: the phase's title and how many are done of how many, its blocks only once it is folded.
  await expect(panel(page).locator('.wf-phase')).toHaveText('Find2/2');
  await expect(panel(page).locator('.wf-phase .swarm-grid')).toBeHidden();
  await expect(panel(page).locator('.wf-agent')).toHaveText([/Look at login\s*9s/, /Look at tokens\s*reused/]);
  // What came back, what the script printed, the log, and the script with its args: folded until opened, each saying how much there is.
  const fold = (name: string) => panel(page).locator('details.wf-fold').filter({ has: page.locator('summary', { hasText: name }) });
  // The id under the run's state; the script at the top, above the phases, and what came back and the log under them.
  await expect(panel(page).locator('.wf-top .wf-id')).toHaveText('wf-1');
  await expect(panel(page).locator('details.wf-fold summary')).toHaveText([/Script\s*2 lines/, 'Result', /Output\s*2 lines/, /Log\s*1 line/]);
  const [script, phases, result] = await panel(page).evaluate((el) => [el.querySelector('details.wf-fold')!, el.querySelector('.wf-agents')!, el.querySelectorAll('details.wf-fold')[1]!].map((e) => e.getBoundingClientRect().top));
  expect(script).toBeLessThan(phases!);
  expect(phases).toBeLessThan(result!);
  await expect(panel(page).locator('details.wf-fold[open]')).toHaveCount(0);
  await fold('Result').locator('summary').click();
  await expect(fold('Result').locator('.wf-result')).toHaveText('No bugs found.');
  await fold('Output').locator('summary').click();
  await expect(fold('Output').locator('.wf-log > div')).toHaveText(['Checked login', 'Checked tokens']);
  await fold('Log').locator('summary').click();
  await expect(fold('Log').locator('.wf-log')).toHaveText('2 files looked at');
  await fold('Script').locator('summary').click();
  await expect(fold('Script')).toContainText('Look for bugs in auth/');
  await expect(fold('Script').locator('.wf-args')).toHaveText('Args');
  await expect(panel(page).locator('.wf-id')).toHaveText('wf-1');

  // The other run, a step on: still at work, with Stop, and nothing came back yet.
  await panel(page).getByRole('button', { name: 'The run after' }).click();
  await expect(panel(page).locator('.wf-name')).toHaveText('Sweep the docs');
  await expect(panel(page).locator('.wf-nav')).toContainText('2 of 2');
  await expect(panel(page).getByRole('button', { name: 'The run after' })).toBeDisabled();
  // Those in no phase are Agents.
  await expect(panel(page).locator('.wf-phase')).toHaveText('Agents2/5');
  await expect(panel(page).locator('.wf-top').getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(panel(page).locator('details.wf-fold summary')).toHaveText([/Script/]);

  // An agent that has a chat opens in the Subagents panel, beside this one, on that agent.
  await panel(page).getByRole('button', { name: /c\.md/ }).click();
  await expect(page.locator('.sub-panel').getByRole('tab', { name: /c\.md/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.wf-name').filter({ hasText: 'Sweep the docs' })).toBeVisible();
});

test("a phase folded up has its blocks on a row of their own under its title, across the panel's width, evenly spaced across and down", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/tests/chat.html?phase=workflow');
  const many = { ...running, agents: Array.from({ length: 150 }, (_, n) => ({ n: n + 1, label: `file ${n}`, status: n < 20 ? 'done' : n < 26 ? 'running' : 'queued' })) };
  await push(page, { type: 'workflows', runs: [finished, many] });
  await card(page, 'Sweep the docs').locator('.wf-open').click();
  const head = panel(page).locator('.wf-phase');
  await head.click();
  await expect(panel(page).locator('.wf-agent:visible')).toHaveCount(0);
  const band = head.locator('.swarm-grid');
  await expect(band).toBeVisible();
  // In the head's bar, under the title and its count, not beside them, starting where the title does.
  const [bar, title, count, dots] = await head.evaluate((el) => [el, el.querySelector('.wf-phase-title')!, el.querySelector('.wf-phase-count')!, el.querySelector('.swarm-grid')!].map((e) => e.getBoundingClientRect().toJSON()));
  expect(dots.top).toBeGreaterThan(count.top + 8);
  expect(Math.abs(dots.left - title.left)).toBeLessThan(0.5);
  expect(dots.bottom).toBeLessThanOrEqual(bar.bottom);
  // A bar of its own colour, to click.
  expect(await head.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
  const blocks = await band.locator('i').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height, right: r.right })));
  const box = (await band.boundingBox())!;
  const rows = [...new Set(blocks.map((b) => Math.round(b.y)))];
  const first = blocks.filter((b) => Math.round(b.y) === rows[0]);
  // Square and small, close together, as many rows as the width needs, the first row reaching to within a block of the band's far edge.
  expect(blocks[0]!.w).toBe(blocks[0]!.h);
  expect(blocks[0]!.w).toBe(5);
  expect(blocks[1]!.x - blocks[0]!.right).toBe(2);
  expect(rows.length).toBe(Math.ceil(150 / first.length));
  expect(rows.length).toBeGreaterThan(1);
  expect(box.x + box.width - first[first.length - 1]!.right).toBeLessThan(first[1]!.x - first[0]!.x);
  // The same gap across as down.
  const across = first[1]!.x - first[0]!.x;
  expect(Math.abs(across - (rows[1]! - rows[0]!))).toBeLessThan(0.5);
  expect(first.every((b, i) => i === 0 || Math.abs(b.x - first[i - 1]!.x - across) < 0.5)).toBe(true);
});

test("a workflow's agents are not in the running tray, which has the chat's other subagents; the Subagents panel has them all", async ({ page }) => {
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [finished, running] });
  const tray = page.getByRole('group', { name: 'Running beside the conversation' });
  await expect(tray.getByRole('button', { name: /Deploy audit/ })).toBeVisible();
  await expect(tray.getByRole('button', { name: /c\.md/ })).toHaveCount(0);
  await togglePanel(page, 'Subagents');
  await expect(page.locator('.sub-panel').getByRole('tab')).toHaveText([/c\.md/, /Deploy audit/]);
  // One a run lists is left out even where its call is not on the page, as after a reload of a long chat.
  await push(page, { type: 'workflow', run: { ...running, id: 'wf-9', toolCallId: 'wf-call-gone', agents: [{ n: 1, label: 'Deploy audit', status: 'running', id: 'sub1' }] } });
  await expect(tray.getByRole('button', { name: /Deploy audit/ })).toHaveCount(0);
});

test('stepping to another run keeps the focus on the step; a Stop that failed is said until one is tried again', async ({ page }) => {
  let stops = 0;
  await page.route('**/api/x/pithagoras-subagent/chats/preview/workflows/*/stop', (route) =>
    ++stops === 1 ? route.fulfill({ status: 500, json: { error: 'The run could not be stopped' } }) : route.fulfill({ json: { ok: true } }),
  );
  await page.goto('/tests/chat.html?phase=workflow');
  const older = { ...finished, id: 'wf-0', toolCallId: 'wf-call-0', name: 'An older run', since: now - 120_000, until: now - 110_000 };
  await push(page, { type: 'workflows', runs: [older, finished, running] });
  await card(page, 'Sweep the docs').locator('.wf-open').click();
  const stop = panel(page).locator('.wf-top').getByRole('button', { name: 'Stop' });
  await stop.click();
  await expect(panel(page).locator('.wf-error')).toContainText('could not be stopped');
  await stop.click();
  await expect(panel(page).locator('.wf-error')).toHaveCount(0);
  const before = panel(page).getByRole('button', { name: 'The run before' });
  await before.click();
  await expect(panel(page).locator('.wf-name')).toHaveText('Review the auth change');
  await expect(before).toBeFocused();
});

test("a run's phases divide its grid on its card, and are sections in the panel that fold up to their blocks; one its meta lists and none has started is faint", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/tests/chat.html?phase=workflow');
  // Review, Fix, and Review again: the second review joins the first; Verify is listed and not begun.
  const phased = {
    ...running,
    name: 'Fix until clean',
    phases: [{ title: 'Review', detail: 'Find what is wrong' }, { title: 'Fix' }, { title: 'Verify' }],
    agents: [
      { n: 1, label: 'Review 1', phase: 'Review', status: 'done' },
      { n: 2, label: 'Fix 1', phase: 'Fix', status: 'done' },
      { n: 3, label: 'Review 2', phase: 'Review', status: 'running', since: now - 5_000 },
    ],
  };
  await push(page, { type: 'workflows', runs: [finished, phased] });

  const groups = card(page, 'Fix until clean').locator('.swarm-group');
  await expect(groups).toHaveCount(3);
  await expect(groups.nth(0).locator('i')).toHaveCount(2);
  await expect(groups.nth(0).locator('i.is-running')).toHaveCount(1);
  await expect(groups.nth(1).locator('i')).toHaveCount(1);
  await expect(groups.nth(2).locator('i.is-pending')).toHaveCount(1);
  // Further apart than the blocks of a group are.
  const [review, fix] = [(await groups.nth(0).boundingBox())!, (await groups.nth(1).boundingBox())!];
  const inGroup = await groups.nth(0).locator('i').evaluateAll((els) => els[1]!.getBoundingClientRect().left - els[0]!.getBoundingClientRect().right);
  expect(fix.x - (review.x + review.width)).toBeGreaterThan(inGroup * 2);

  await card(page, 'Fix until clean').locator('.wf-open').click();
  // No grid at the top: a section for each phase, open, the second review with the first.
  await expect(panel(page).locator('.swarm-grid:visible')).toHaveCount(0);
  const heads = panel(page).locator('.wf-phase');
  await expect(heads.locator('.wf-phase-title')).toHaveText(['Review', 'Fix', 'Verify']);
  await expect(heads.locator('.wf-phase-count')).toHaveText(['1/2', '1/1', 'not started']);
  await expect(heads.first()).toHaveAttribute('title', 'Find what is wrong');
  await expect(panel(page).locator('.wf-agent:visible')).toHaveText([/Review 1/, /Review 2/, /Fix 1/]);
  // Indented under its head: an agent's block starts where its phase's title does (both read at once, as the panel slides in).
  const [title, block] = await panel(page).evaluate((el) => ['.wf-phase-title', '.wf-agent .wf-dot'].map((s) => el.querySelector(s)!.getBoundingClientRect().left));
  expect(Math.abs(block! - title!)).toBeLessThan(0.5);
  // Review folded: its rows go, and its blocks show under its head, the one at work glowing.
  await heads.first().click();
  await expect(panel(page).locator('.wf-agent:visible')).toHaveText([/Fix 1/]);
  await expect(heads.first().locator('.swarm-grid i')).toHaveCount(2);
  await expect(heads.first().locator('.swarm-grid i.is-running')).toHaveCount(1);
  await expect(heads.nth(1).locator('.swarm-grid')).toBeHidden();
  // Verify folded: one faint block. Open again, Review lists its agents.
  await heads.nth(2).click();
  await expect(heads.nth(2).locator('.swarm-grid i.is-pending')).toHaveCount(1);
  await heads.first().click();
  await expect(panel(page).locator('.wf-agent:visible')).toHaveText([/Review 1/, /Review 2/, /Fix 1/]);
  await expect(heads.first().locator('.swarm-grid')).toBeHidden();
  // An agent started in a phase while it is folded: its row of blocks and its count grow, and it stays folded.
  await heads.first().click();
  await push(page, { type: 'workflow', run: { ...phased, agents: [...phased.agents, { n: 4, label: 'Review 3', phase: 'Review', status: 'running', since: now - 1_000 }] } });
  await expect(heads.first().locator('.swarm-grid i')).toHaveCount(3);
  await expect(heads.first().locator('.swarm-grid i.is-running')).toHaveCount(2);
  await expect(heads.first().locator('.wf-phase-count')).toHaveText('1/3');
  await expect(panel(page).locator('.wf-agent:visible')).toHaveText([/Fix 1/]);
});

test('a chat that has had no run has no Swarm panel in its drawer', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [] });
  await expect(page.locator('.wf-card')).toHaveCount(0);
  await openPanels(page);
  await expect(panelTile(page, 'Swarm')).toHaveCount(0);
});
