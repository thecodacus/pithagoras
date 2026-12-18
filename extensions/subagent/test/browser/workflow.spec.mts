import { type Page } from '@playwright/test';
import { test, expect } from '../../../../tests/browser/portal-mock';

/**
 * A workflow's run (src/WorkflowCard.tsx, src/WorkflowPanel.tsx): its card in the conversation, one line with a dot
 * for each agent, and the Swarm panel a click on it opens. `?phase=workflow` of the portal's test page of a chat has
 * two calls of the tool, one ended (wf-call-1) and one running (wf-call-2); their runs are told the page as the server
 * half tells them (`window.serverPush`).
 */
test.use({ installed: ['extensions/subagent'] });

const now = Date.now();
const finished = {
  id: 'wf-1', chat: 'preview', name: 'Review the auth change', toolCallId: 'wf-call-1', status: 'done', since: now - 60_000, until: now - 40_000, result: 'No bugs found.',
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
  // The panel's button is there once the chat has had a run.
  await expect(page.locator('.chat-header').getByRole('button', { name: 'Swarm', exact: true })).toBeVisible();

  await card(page, 'Review the auth change').locator('.wf-open').click();
  await expect(panel(page).locator('.wf-name')).toHaveText('Review the auth change');
  await expect(panel(page).locator('.wf-state')).toHaveText('Finished · 20s');
  // No tab for each run: a step to the one before and the one after.
  await expect(panel(page).getByRole('tab')).toHaveCount(0);
  await expect(panel(page).locator('.wf-nav')).toContainText('1 of 2');
  await expect(panel(page).getByRole('button', { name: 'The run before' })).toBeDisabled();
  await expect(panel(page).locator('.wf-counts')).toHaveText('1 done1 reused');
  await expect(panel(page).locator('.wf-phase')).toHaveText('Find2');
  await expect(panel(page).locator('.wf-agent')).toHaveText([/Look at login\s*9s/, /Look at tokens\s*reused/]);
  // What came back, the log, and the script with its args: folded until opened, each saying how much there is.
  const fold = (name: string) => panel(page).locator('details.wf-fold').filter({ has: page.locator('summary', { hasText: name }) });
  await expect(panel(page).locator('details.wf-fold summary')).toHaveText(['Result', /Log\s*1 line/, /Script\s*2 lines/]);
  await expect(panel(page).locator('details.wf-fold[open]')).toHaveCount(0);
  await fold('Result').locator('summary').click();
  await expect(fold('Result').locator('.wf-result')).toHaveText('No bugs found.');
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
  await expect(panel(page).locator('.wf-counts')).toHaveText('2 working2 done1 waiting');
  await expect(panel(page).locator('.wf-top').getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(panel(page).locator('details.wf-fold summary')).toHaveText([/Script/]);

  // An agent that has a chat opens in the Subagents panel, beside this one, on that agent.
  await panel(page).getByRole('button', { name: /c\.md/ }).click();
  await expect(page.locator('.sub-panel').getByRole('tab', { name: /c\.md/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.wf-name').filter({ hasText: 'Sweep the docs' })).toBeVisible();
});

test("in the panel the grid fills the panel's width a row at a time, its blocks evenly spaced across and down", async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/tests/chat.html?phase=workflow');
  const many = { ...running, agents: Array.from({ length: 60 }, (_, n) => ({ n, label: `file ${n}`, status: n < 20 ? 'done' : n < 26 ? 'running' : 'queued' })) };
  await push(page, { type: 'workflows', runs: [finished, many] });
  await card(page, 'Sweep the docs').locator('.wf-open').click();
  const band = panel(page).locator('.swarm-grid');
  const blocks = await band.locator('i').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height, right: r.right })));
  const box = (await band.boundingBox())!;
  const rows = [...new Set(blocks.map((b) => Math.round(b.y)))];
  const first = blocks.filter((b) => Math.round(b.y) === rows[0]);
  // Square, as many rows as the width needs, the first row reaching to within a block of the band's far edge.
  expect(blocks[0]!.w).toBe(blocks[0]!.h);
  expect(rows.length).toBe(Math.ceil(60 / first.length));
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
  await page.locator('.chat-header').getByRole('button', { name: 'Subagents', exact: true }).click();
  await expect(page.locator('.sub-panel').getByRole('tab')).toHaveText([/c\.md/, /Deploy audit/]);
});

test("a run's phases divide its grid: side by side on its card, a lane each in the panel, one its meta lists and none has started faint", async ({ page }) => {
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
  const names = panel(page).locator('.swarm-lane-name');
  await expect(names).toHaveText(['Review', 'Fix', 'Verify']);
  await expect(names.first()).toHaveAttribute('title', 'Find what is wrong');
  const lanes = panel(page).locator('.swarm-grid.is-big');
  await expect(lanes.nth(0).locator('i')).toHaveCount(2);
  await expect(lanes.nth(1).locator('i')).toHaveCount(1);
  await expect(lanes.nth(2).locator('i.is-pending')).toHaveCount(1);
  // Every lane's blocks start at the same place, under one another.
  const starts = await lanes.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  expect(new Set(starts).size).toBe(1);
  // The list has the phases agents are in, the second review with the first.
  await expect(panel(page).locator('.wf-phase')).toHaveText(['Review2', 'Fix1']);
});

test('a chat that has had no run has no Swarm panel button', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [] });
  await expect(page.locator('.wf-card')).toHaveCount(0);
  await expect(page.locator('.chat-header').getByRole('button', { name: 'Swarm', exact: true })).toHaveCount(0);
});
