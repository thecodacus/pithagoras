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
  id: 'wf-1', chat: 'preview', name: 'Review the auth change', toolCallId: 'wf-call-1', background: false, status: 'done', since: now - 60_000, until: now - 40_000,
  phases: ['Find'],
  agents: [
    { n: 0, label: 'Look at login', phase: 'Find', status: 'done', id: 'kid-1', since: now - 59_000, until: now - 50_000 },
    { n: 1, label: 'Look at tokens', phase: 'Find', status: 'reused' },
  ],
  log: ['2 files looked at'],
};
const running = {
  id: 'wf-2', chat: 'preview', name: 'Sweep the docs', toolCallId: 'wf-call-2', background: false, status: 'running', since: now - 20_000,
  phases: [],
  agents: [
    { n: 0, label: 'a.md', status: 'done', since: now - 19_000, until: now - 10_000 },
    { n: 1, label: 'b.md', status: 'done', since: now - 19_000, until: now - 9_000 },
    { n: 2, label: 'c.md', status: 'running', since: now - 9_000 },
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
  await expect(live.locator('.wf-detail')).toHaveText(/^Running · 2 of 5 done · 2 working · \d+s$/);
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
  await expect(over.locator('.wf-detail')).toHaveText(/^Finished · 2 agents · 20s$/);
  await expect(over.locator('.swarm-grid i.is-running')).toHaveCount(0);
  await expect(over.getByRole('button', { name: 'Stop' })).toHaveCount(0);
});

test('a click on a card opens its run in the Swarm panel: the grid and what it counts, the agents by phase, the log, what came back, and the script folded', async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 900 });
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [finished, running] });
  // The panel's button is there once the chat has had a run.
  await expect(page.locator('.chat-header').getByRole('button', { name: 'Swarm', exact: true })).toBeVisible();

  await card(page, 'Review the auth change').locator('.wf-open').click();
  await expect(panel(page).locator('.sub-head-title')).toHaveText('Review the auth change');
  await expect(panel(page).getByRole('tab')).toHaveText(['Review the auth change', 'Sweep the docs']);
  await expect(panel(page).getByRole('tab', { name: 'Review the auth change' })).toHaveAttribute('aria-selected', 'true');
  await expect(panel(page).locator('.wf-counts')).toHaveText('1 done1 reused');
  await expect(panel(page).locator('.wf-phase')).toHaveText('Find');
  await expect(panel(page).locator('.wf-agent')).toHaveText([/Look at login\s*done · 9s/, /Look at tokens\s*reused/]);
  await expect(panel(page).locator('.wf-log')).toHaveText('2 files looked at');
  await expect(panel(page).locator('.wf-section').filter({ hasText: 'What came back' })).toContainText('No bugs found.');
  // The script and the args, folded until opened.
  const script = panel(page).locator('details').filter({ hasText: 'Script' });
  await expect(script.locator('summary')).toHaveText(/Script\s*2 lines/);
  await expect(script).not.toHaveAttribute('open', '');
  await script.locator('summary').click();
  await expect(script).toContainText('Look for bugs in auth/');
  await expect(panel(page).locator('details').filter({ hasText: 'Args' })).toBeAttached();
  await expect(panel(page).locator('.wf-id')).toHaveText('Run wf-1');

  // The other run, from its tab: still at work, with Stop, and nothing came back yet.
  await panel(page).getByRole('tab', { name: 'Sweep the docs' }).click();
  await expect(panel(page).locator('.wf-counts')).toHaveText('2 working2 done1 waiting');
  await expect(panel(page).locator('.sub-head').getByRole('button', { name: 'Stop' })).toBeVisible();
  await expect(panel(page).getByText('What came back')).toHaveCount(0);

  // An agent that has a chat opens in the Subagents panel, beside this one.
  await panel(page).getByRole('tab', { name: 'Review the auth change' }).click();
  await panel(page).getByRole('button', { name: /Look at login/ }).click();
  await expect(page.getByText('No subagents in this chat yet', { exact: false })).toBeVisible();
  await expect(page.locator('.sub-head-title').filter({ hasText: 'Review the auth change' })).toBeVisible();
});

test('a chat that has had no run has no Swarm panel button', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=workflow');
  await push(page, { type: 'workflows', runs: [] });
  await expect(page.locator('.wf-card')).toHaveCount(0);
  await expect(page.locator('.chat-header').getByRole('button', { name: 'Swarm', exact: true })).toHaveCount(0);
});
