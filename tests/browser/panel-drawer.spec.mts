import { type Page } from '@playwright/test';
import { test, expect, openPanels, panelDrawer, panelsButton, panelTile, togglePanel } from './portal-mock';

// The chat's panels in one drawer under one button in its header (core/web/src/components/PanelDrawer.tsx): a console
// stand-in, and a stand-in for a portal with many extensions, a dozen panels, of which one is at work and one hidden.
test.use({ installed: ['tests/fixtures/extensions/console', 'tests/fixtures/extensions/many-panels'] });

const header = (page: Page) => page.locator('.chat-header');
const search = (page: Page) => panelDrawer(page).getByRole('searchbox', { name: 'Search panels' });
const all = (page: Page) => panelDrawer(page).getByRole('region', { name: 'All panels' });
const recents = (page: Page) => panelDrawer(page).getByRole('region', { name: 'Recents' });
/** The panel beside the conversation whose head says `name`. */
const panel = (page: Page, name: string) => page.locator('.chat-aside-head', { hasText: name });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto('/tests/chat.html?phase=tools');
  await expect(panelsButton(page)).toBeVisible();
});

test('the header has one button for its panels, which opens a drawer of all of them with the search in focus', async ({ page }) => {
  // No panel has a button of its own there any more.
  await expect(header(page).getByRole('button', { name: 'Console', exact: true })).toHaveCount(0);
  await expect(header(page).getByRole('button', { name: 'Logs', exact: true })).toHaveCount(0);
  await expect(panelsButton(page)).toHaveAttribute('aria-expanded', 'false');

  await panelsButton(page).click();
  await expect(panelsButton(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(search(page)).toBeFocused();
  // Every panel there is, in the order the slot has them, but the one its extension hides.
  const names = await all(page).getByRole('button').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
  expect(names).toEqual(['Console', 'Logs', 'Metrics', 'Database', 'Calendar', 'Mail', 'Translator', 'Weather', 'Kubernetes', 'Notebook', 'Diagrams', 'Snippets', 'Timer']);
  // Nothing was opened from it yet.
  await expect(recents(page)).toHaveCount(0);
  // Long, it scrolls inside itself: the drawer stays under its button.
  const list = page.locator('.panel-drawer > div').last();
  expect(await list.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const drawer = (await panelDrawer(page).boundingBox())!;
  expect(drawer.y + drawer.height).toBeLessThanOrEqual(800);
});

test('a panel opens from its tile, which closes the drawer, and its tile then says it is open', async ({ page }) => {
  await togglePanel(page, 'Metrics');
  await expect(panelDrawer(page)).toHaveCount(0);
  await expect(page.locator('[data-many-panels="metrics"]')).toBeVisible();
  await expect(panelsButton(page)).toBeFocused();

  await openPanels(page);
  await expect(panelTile(page, 'Metrics')).toHaveAttribute('aria-pressed', 'true');
  await expect(panelTile(page, 'Metrics')).toHaveAttribute('title', 'Hide Metrics');
  await expect(panelTile(page, 'Logs')).toHaveAttribute('aria-pressed', 'false');
  // What its extension says of it, as its button did.
  await expect(panelTile(page, 'Logs')).toHaveAttribute('title', 'Logs: a panel of the many-panels stand-in');
  // Chosen again, an open panel is closed, as its button in the header did.
  await panelTile(page, 'Metrics').click();
  await expect(page.locator('[data-many-panels="metrics"]')).toHaveCount(0);
});

test('the search finds panels by name as it is typed, the arrow keys go through what it found, and Enter opens one', async ({ page }) => {
  await panelsButton(page).click();
  await search(page).fill('t');
  // Those whose name starts with it first, then those that have it, each in the order the drawer lists them.
  const found = panelDrawer(page).locator('[data-tile]');
  await expect(found).toHaveText(['Translator', 'Timer', 'Metrics', 'Database', 'Weather', 'Kubernetes', 'Notebook', 'Snippets']);
  await search(page).fill('zzz');
  await expect(found).toHaveCount(0);
  await expect(panelDrawer(page).getByRole('status')).toHaveText('Nothing matches “zzz”.');

  // Enter in the search opens the first of what it found.
  await search(page).fill('kube');
  await search(page).press('Enter');
  await expect(page.locator('[data-many-panels="kubernetes"]')).toBeVisible();
  await expect(panelDrawer(page)).toHaveCount(0);

  // Down from the search goes to the first tile, the arrows on from there, and Enter opens the one in focus.
  await panelsButton(page).click();
  await search(page).fill('a');
  // Two rows of three.
  await expect(found).toHaveText(['Database', 'Calendar', 'Mail', 'Translator', 'Weather', 'Diagrams']);
  await search(page).press('ArrowDown');
  await expect(found.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(found.nth(1)).toBeFocused();
  // Down is the tile under it, in the next row.
  await page.keyboard.press('ArrowDown');
  await expect(found.nth(4)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(found.nth(3)).toBeFocused();
  await page.keyboard.press('End');
  await expect(found.nth(5)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(found.nth(0)).toBeFocused();
  // Up from the first row is the search again, and typing on a tile goes on in the search.
  await page.keyboard.press('ArrowUp');
  await expect(search(page)).toBeFocused();
  await search(page).press('ArrowDown');
  await page.keyboard.type('g');
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue('ag');
  await expect(found).toHaveText(['Diagrams']);
  await search(page).press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-many-panels="diagrams"]')).toBeVisible();
});

test('the panels opened from the drawer come first in it, newest first, from one visit to the next', async ({ page }) => {
  const recent = () => recents(page).getByRole('button').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
  await togglePanel(page, 'Weather');
  await togglePanel(page, 'Console');
  await openPanels(page);
  expect(await recent()).toEqual(['Console', 'Weather']);
  // Open, a recent one is marked as one in the list is.
  await expect(recents(page).getByRole('button', { name: 'Console' })).toHaveAttribute('aria-pressed', 'true');
  // While the search has something in it, what it found is all there is.
  await search(page).fill('w');
  await expect(recents(page)).toHaveCount(0);

  // Kept in this browser: after a reload, with no panel open, they are first still, and open from there.
  await page.reload();
  await openPanels(page);
  expect(await recent()).toEqual(['Console', 'Weather']);
  await recents(page).getByRole('button', { name: 'Weather' }).click();
  await expect(page.locator('[data-many-panels="weather"]')).toBeVisible();
  await openPanels(page);
  expect(await recent()).toEqual(['Weather', 'Console']);
  // Closing one is not opening it: the order stays.
  await panelTile(page, 'Weather').click();
  await openPanels(page);
  expect(await recent()).toEqual(['Weather', 'Console']);
});

test('Escape, a press outside and Tab away each close the drawer', async ({ page }) => {
  await panelsButton(page).click();
  await page.keyboard.press('Escape');
  await expect(panelDrawer(page)).toHaveCount(0);
  await expect(panelsButton(page)).toBeFocused();

  await panelsButton(page).click();
  await page.locator('[data-transcript]').click({ position: { x: 20, y: 20 } });
  await expect(panelDrawer(page)).toHaveCount(0);

  // With the keyboard alone: the button opens it with Enter or the down arrow, and Tab goes on past it.
  await panelsButton(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(search(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panelDrawer(page).locator('[data-tile]').first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panelDrawer(page)).toHaveCount(0);
});

test('a panel at work puts a dot on the drawer button and on its tile', async ({ page }) => {
  await expect(panelsButton(page).locator('.header-live-dot')).toHaveCount(1);
  await openPanels(page);
  await expect(panelTile(page, 'Timer').locator('.header-live-dot')).toHaveCount(1);
  await expect(panelTile(page, 'Logs').locator('.header-live-dot')).toHaveCount(0);
  // Open, it is in view: no dot for it.
  await panelTile(page, 'Timer').click();
  await openPanels(page);
  await expect(panelTile(page, 'Timer').locator('.header-live-dot')).toHaveCount(0);
});

test('on a phone, the drawer fits the screen under its button', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await panelsButton(page).click();
  const drawer = (await panelDrawer(page).boundingBox())!;
  expect(drawer.x).toBeGreaterThanOrEqual(0);
  expect(drawer.x + drawer.width).toBeLessThanOrEqual(375);
  await panelTile(page, 'Logs').click();
  await expect(page.locator('[data-many-panels="logs"]')).toBeVisible();
});
