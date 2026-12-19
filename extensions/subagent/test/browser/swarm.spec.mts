import { type Page } from '@playwright/test';
import { test, expect } from '../../../../tests/browser/portal-mock';

/**
 * Swarm (src/Swarm.tsx, src/swarm-state.ts): the `workflow` tool's switch in a chat, at the bottom of its effort menu, with
 * its mark after the effort pill while it is on. Read and set through the chat's own tool switches, on the portal's own
 * test page of a chat (core/web/tests/chat.html).
 */
test.use({ installed: ['extensions/subagent'] });

/** The chat's model and its levels, as the composer's pills ask for them. */
const levels = (page: Page) =>
  page.route(/\/api\/sessions\/preview\/(config|models)$/, (route) =>
    route.fulfill({ json: { live: true, stats: null, thinking: { levels: ['off', 'low', 'medium', 'high'] }, state: { model: { id: 'Model A', name: 'Model A', provider: 'llama-server' }, thinkingLevel: 'low' }, models: { models: [] } } }),
  );

/** The server half's word on the chat, and the chat's switches: `listed` whether the portal has seen the tool, `off` its off list, kept across a PUT. */
async function chat(page: Page, { offered = true, listed = true, off = ['workflow'] }: { offered?: boolean; listed?: boolean; off?: string[] } = {}) {
  const puts: string[][] = [];
  let now = off;
  await page.route('**/api/x/pithagoras-subagent/chats/preview/swarm', (route) => route.fulfill({ json: { offered } }));
  await page.route('**/api/sessions/preview/tools', async (route) => {
    if (route.request().method() === 'PUT') {
      now = route.request().postDataJSON().off;
      puts.push(now);
    }
    await route.fulfill({ json: { live: false, tools: [{ name: 'read', source: 'builtin' }, ...(listed ? [{ name: 'workflow', source: 'pithagoras-subagent' }] : [])], off: now } });
  });
  return puts;
}

const menu = (page: Page) => page.getByRole('group', { name: 'Effort' });
const openMenu = (page: Page) => page.locator('.composer-settings').getByRole('button', { name: 'Effort: low' }).click();

test('Swarm is at the bottom of the effort menu, under the level, off until switched on, and on at any level, with its mark after the pill', async ({ page }) => {
  await levels(page);
  const puts = await chat(page, { off: ['codemode', 'workflow'] });
  await page.goto('/tests/chat.html?phase=model');
  await expect(page.locator('.swarm-mark')).toHaveCount(0);
  await openMenu(page);
  const swarm = menu(page).getByRole('switch', { name: 'Swarm' });
  await expect(swarm).toHaveAttribute('aria-checked', 'false');
  const [row, slider] = await Promise.all([swarm.boundingBox(), menu(page).getByRole('slider', { name: 'Effort' }).boundingBox()]);
  expect(row!.y).toBeGreaterThan(slider!.y);
  await swarm.click();
  await expect(swarm).toHaveAttribute('aria-checked', 'true');
  // The chat's off list sent back whole, with only the tool taken out of it (the switch moves before it is answered).
  await expect.poll(() => puts).toEqual([['codemode']]);
  // The level is as it was: Swarm is not a level.
  await page.keyboard.press('Escape');
  await expect(page.getByTitle('Effort / thinking level')).toHaveText('low');
  const mark = page.locator('.composer-settings .swarm-mark');
  await expect(mark).toHaveText('swarm');
  const [pill, markBox] = await Promise.all([page.getByTitle('Effort / thinking level').boundingBox(), mark.boundingBox()]);
  expect(markBox!.x).toBeGreaterThanOrEqual(pill!.x + pill!.width - 1);
  // And off again.
  await openMenu(page);
  await menu(page).getByRole('switch', { name: 'Swarm' }).click();
  await expect(menu(page).getByRole('switch', { name: 'Swarm' })).toHaveAttribute('aria-checked', 'false');
  await expect.poll(() => puts).toEqual([['codemode'], ['codemode', 'workflow']]);
  await page.keyboard.press('Escape');
  await expect(mark).toHaveCount(0);
});

test('its help says what Swarm does, on hover and on a click, above its row and not cut off by the menu', async ({ page }) => {
  await levels(page);
  await chat(page);
  await page.goto('/tests/chat.html?phase=model');
  await openMenu(page);
  const help = menu(page).getByRole('button', { name: 'What Swarm does' });
  // Over the page, not in the menu, which cuts off what reaches out of it.
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveCount(0);
  await help.hover();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('split a big task across many agents');
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  await help.click();
  await expect(help).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.move(0, 0);
  await expect(tip).toBeVisible();
  // Above the row, over the level, all of it in the window, and on top of the menu where they overlap.
  const [box, row] = await Promise.all([tip.boundingBox(), menu(page).getByRole('switch', { name: 'Swarm' }).boundingBox()]);
  expect(box!.y + box!.height).toBeLessThanOrEqual(row!.y);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  const onTop = await tip.evaluate((el) => {
    const r = el.getBoundingClientRect();
    el.style.pointerEvents = 'auto';
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    el.style.pointerEvents = '';
    return !!hit && el.contains(hit);
  });
  expect(onTop).toBe(true);
  // The switch is described by it whether it shows or not.
  await expect(menu(page).getByRole('switch', { name: 'Swarm' })).toHaveAccessibleDescription(/split a big task across many agents/);
});

for (const [why, given] of [
  ['the server half does not give the tool to', { offered: false }],
  ['the tools do not list the tool of', { listed: false }],
] as const) {
  test(`a chat ${why} has no Swarm, and its effort menu is as before`, async ({ page }) => {
    await levels(page);
    await chat(page, given);
    await page.goto('/tests/chat.html?phase=model');
    await openMenu(page);
    await expect(menu(page).getByRole('slider', { name: 'Effort' })).toBeVisible();
    await expect(menu(page).getByRole('switch', { name: 'Swarm' })).toHaveCount(0);
  });
}

test('a switch the portal refuses goes back, and says why', async ({ page }) => {
  await levels(page);
  await chat(page);
  await page.route('**/api/sessions/preview/tools', async (route) => {
    if (route.request().method() === 'PUT') return route.fulfill({ status: 400, json: { error: 'off must be a list of tool names' } });
    await route.fallback();
  });
  await page.goto('/tests/chat.html?phase=model');
  await openMenu(page);
  const swarm = menu(page).getByRole('switch', { name: 'Swarm' });
  await swarm.click();
  await expect(menu(page)).toContainText('off must be a list of tool names');
  await expect(swarm).toHaveAttribute('aria-checked', 'false');
});
