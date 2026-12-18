import { type Page } from '@playwright/test';
import { test, expect, openPanels, panelDrawer, panelsButton, panelTile, pinnedButton, togglePanel } from './portal-mock';

// The chat's panels in one drawer under one button in its header (core/web/src/components/PanelDrawer.tsx): a console
// stand-in, and a stand-in for a portal with many extensions, a dozen panels, of which one is at work and one hidden.
test.use({ installed: ['tests/fixtures/extensions/console', 'tests/fixtures/extensions/many-panels'] });

const header = (page: Page) => page.locator('.chat-header');
const search = (page: Page) => panelDrawer(page).getByRole('searchbox', { name: 'Search panels' });
const all = (page: Page) => panelDrawer(page).getByRole('region', { name: 'All panels' });
const recents = (page: Page) => panelDrawer(page).getByRole('region', { name: 'Recents' });
/** A tile's pin in the drawer, by what it does now. */
const pinOf = (page: Page, name: string) => all(page).getByRole('button', { name: `Pin ${name} to the header`, exact: true });
const unpinOf = (page: Page, name: string) => all(page).getByRole('button', { name: `Unpin ${name} from the header`, exact: true });
/** The panels pinned to the header, in its order. */
const pinned = (page: Page) => page.locator('.chat-header [data-pinned]');
const pinnedNames = (page: Page) => pinned(page).evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')));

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
  // Every panel there is, in the order the slot has them, but the one its extension hides: each extension loads on its
  // own, so as many as are in by now.
  await expect
    .poll(() => all(page).locator('[data-tile]').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label'))))
    .toEqual(['Console', 'Logs', 'Metrics', 'Database', 'Calendar', 'Mail', 'Translator', 'Weather', 'Kubernetes', 'Notebook', 'Diagrams', 'Snippets', 'Timer']);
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
  const recent = () => recents(page).locator('[data-tile]').evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')));
  await togglePanel(page, 'Weather');
  await togglePanel(page, 'Console');
  await openPanels(page);
  await expect.poll(recent).toEqual(['Console', 'Weather']);
  // Open, a recent one is marked as one in the list is.
  await expect(recents(page).getByRole('button', { name: 'Console' })).toHaveAttribute('aria-pressed', 'true');
  // While the search has something in it, what it found is all there is.
  await search(page).fill('w');
  await expect(recents(page)).toHaveCount(0);

  // Kept in this browser: after a reload, with no panel open, they are first still, and open from there.
  await page.reload();
  await openPanels(page);
  await expect.poll(recent).toEqual(['Console', 'Weather']);
  await recents(page).getByRole('button', { name: 'Weather' }).click();
  await expect(page.locator('[data-many-panels="weather"]')).toBeVisible();
  await openPanels(page);
  await expect.poll(recent).toEqual(['Weather', 'Console']);
  // Closing one is not opening it: the order stays.
  await panelTile(page, 'Weather').click();
  await openPanels(page);
  await expect.poll(recent).toEqual(['Weather', 'Console']);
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
  // Then the pin of the tile in focus, and then out of the drawer.
  await page.keyboard.press('Tab');
  await expect(pinOf(page, 'Console')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(panelDrawer(page)).toHaveCount(0);
});

test('a panel pinned from the drawer has a button of its own in the header, which opens it, until it is unpinned; pins are kept', async ({ page }) => {
  await openPanels(page);
  await pinOf(page, 'Metrics').click();
  // Pinning leaves the drawer open, the tile marked as pinned, and the panel shut.
  await expect(unpinOf(page, 'Metrics')).toHaveAttribute('aria-pressed', 'true');
  await expect(pinnedButton(page, 'Metrics')).toBeVisible();
  await expect(page.locator('[data-many-panels="metrics"]')).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Its button is as a panel's was before the drawer: it opens the panel, says so, and closes it.
  const button = pinnedButton(page, 'Metrics');
  await expect(button).toHaveAttribute('title', 'Metrics: a panel of the many-panels stand-in');
  await button.click();
  await expect(page.locator('[data-many-panels="metrics"]')).toBeVisible();
  await expect(button).toHaveAttribute('aria-expanded', 'true');
  await expect(button).toHaveAttribute('title', 'Hide Metrics');
  await button.click();
  await expect(page.locator('[data-many-panels="metrics"]')).toHaveCount(0);
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  // Before the drawer's button, and with the dot of a panel at work.
  await openPanels(page);
  await pinOf(page, 'Timer').click();
  await page.keyboard.press('Escape');
  await expect.poll(() => pinnedNames(page)).toEqual(['Metrics', 'Timer']);
  await expect(pinnedButton(page, 'Timer').locator('.header-live-dot')).toHaveCount(1);
  const [metrics, plus] = [await button.boundingBox(), await panelsButton(page).boundingBox()];
  expect(metrics!.x).toBeLessThan(plus!.x);

  // Kept in this browser, in their order.
  await page.reload();
  await expect(pinnedButton(page, 'Metrics')).toBeVisible();
  await expect.poll(() => pinnedNames(page)).toEqual(['Metrics', 'Timer']);

  // Unpinned, it is gone from the header and stays in the drawer, after a reload too.
  await openPanels(page);
  await unpinOf(page, 'Metrics').click();
  await expect(pinnedButton(page, 'Metrics')).toHaveCount(0);
  await expect(panelTile(page, 'Metrics')).toBeVisible();
  await page.reload();
  await expect(panelsButton(page)).toBeVisible();
  await expect.poll(() => pinnedNames(page)).toEqual(['Timer']);
});

test("a pin waits for its extension, and one pinned while it loads waits behind the four for a place", async ({ page }) => {
  await openPanels(page);
  for (const name of ['Metrics', 'Logs', 'Database', 'Calendar']) await pinOf(page, name).click();
  await expect.poll(() => pinnedNames(page)).toEqual(['Metrics', 'Logs', 'Database', 'Calendar']);
  // Reloaded with the many-panels stand-in late: only the console's panel is there yet, and there is room for it.
  let arrive!: () => void;
  const late = new Promise<void>((resolve) => { arrive = resolve; });
  await page.route('**/api/extension-ui/test-many-panels/client.js*', async (route) => { await late; await route.fallback(); });
  await page.reload();
  await openPanels(page);
  await expect(panelTile(page, 'Console')).toBeVisible();
  await expect(panelTile(page, 'Metrics')).toHaveCount(0);
  await pinOf(page, 'Console').click();
  await expect.poll(() => pinnedNames(page)).toEqual(['Console']);
  // Back, the four pinned before have the header, and the console's pin waits: four at most, and says so.
  arrive();
  await expect.poll(() => pinnedNames(page)).toEqual(['Metrics', 'Logs', 'Database', 'Calendar']);
  await openPanels(page);
  await expect(panelDrawer(page).getByRole('status')).toHaveText('4 of 4 pinned. Unpin one to pin another.');
  // Waiting, it is pinned still, and can be unpinned.
  await expect(unpinOf(page, 'Console')).not.toHaveAttribute('aria-disabled', 'true');
  // One unpinned, it has its place.
  await unpinOf(page, 'Metrics').click();
  await expect.poll(() => pinnedNames(page)).toEqual(['Logs', 'Database', 'Calendar', 'Console']);
});

test("a pinned panel its extension hides stays in the drawer to be unpinned, with no button in the header, and holds its place", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('panelPins', JSON.stringify(['test-many-panels/secrets', 'test-many-panels/logs'])));
  await page.reload();
  await expect(pinnedButton(page, 'Logs')).toBeVisible();
  await expect(pinnedButton(page, 'Secrets')).toHaveCount(0);
  await openPanels(page);
  await expect(unpinOf(page, 'Secrets')).toBeVisible();
  for (const name of ['Metrics', 'Database']) await pinOf(page, name).click();
  await expect(panelDrawer(page).getByRole('status')).toHaveText('4 of 4 pinned. Unpin one to pin another.');
  await expect.poll(() => pinnedNames(page)).toEqual(['Logs', 'Metrics', 'Database']);
  // Unpinned, it is hidden again, and makes room; the focus stays in the drawer, in its search.
  await unpinOf(page, 'Secrets').click();
  await expect(search(page)).toBeFocused();
  await expect(panelDrawer(page)).toBeVisible();
  await expect(panelTile(page, 'Secrets')).toHaveCount(0);
  await expect(panelDrawer(page).getByRole('status')).toHaveCount(0);
});

test('four panels at most are pinned: the next pin says why it is not, and unpinning one makes room again', async ({ page }) => {
  await openPanels(page);
  for (const name of ['Logs', 'Metrics', 'Database', 'Calendar']) await pinOf(page, name).click();
  await expect.poll(() => pinnedNames(page)).toEqual(['Logs', 'Metrics', 'Database', 'Calendar']);
  await expect(panelDrawer(page).getByRole('status')).toHaveText('4 of 4 pinned. Unpin one to pin another.');

  // Refused, and says why: nothing is pinned, and none of the four is pushed out.
  const mail = pinOf(page, 'Mail');
  await expect(mail).toHaveAttribute('aria-disabled', 'true');
  await expect(mail).toHaveAttribute('title', 'Unpin one to pin another');
  await mail.click({ force: true });
  await expect(mail).toHaveAttribute('aria-pressed', 'false');
  await expect.poll(() => pinnedNames(page)).toEqual(['Logs', 'Metrics', 'Database', 'Calendar']);
  // A pinned one can still be unpinned.
  await expect(unpinOf(page, 'Logs')).not.toHaveAttribute('aria-disabled', 'true');

  await unpinOf(page, 'Metrics').click();
  await expect(panelDrawer(page).getByRole('status')).toHaveCount(0);
  await expect(mail).not.toHaveAttribute('aria-disabled', 'true');
  await mail.click();
  await expect.poll(() => pinnedNames(page)).toEqual(['Logs', 'Database', 'Calendar', 'Mail']);
});

test('on a phone the header shows the first two pinned panels, and the drawer has the others', async ({ page }) => {
  await openPanels(page);
  for (const name of ['Logs', 'Metrics', 'Database', 'Calendar']) await pinOf(page, name).click();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 740 });
  await expect(pinnedButton(page, 'Logs')).toBeVisible();
  await expect(pinnedButton(page, 'Metrics')).toBeVisible();
  await expect(pinnedButton(page, 'Database')).toBeHidden();
  await expect(pinnedButton(page, 'Calendar')).toBeHidden();
  // The title keeps room beside them.
  const title = (await page.locator('.chat-title').boundingBox())!;
  expect(title.width).toBeGreaterThan(80);
  await openPanels(page);
  await expect(unpinOf(page, 'Calendar')).toBeVisible();
  await panelTile(page, 'Calendar').click();
  await expect(page.locator('[data-many-panels="calendar"]')).toBeVisible();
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

test.describe('a panel whose icon fails to draw', () => {
  test.use({ installed: ['tests/fixtures/extensions/console', 'tests/fixtures/extensions/cracked-icon'] });

  test('has the puzzle piece in its place, in the drawer and pinned to the header, and the chat and the other panels stay', async ({ page }) => {
    await openPanels(page);
    await expect(panelTile(page, 'Cracked').locator('svg')).toHaveCount(1);
    await expect(panelTile(page, 'Console')).toBeVisible();
    await pinOf(page, 'Cracked').click();
    const button = pinnedButton(page, 'Cracked');
    await expect(button.locator('svg')).toHaveCount(1);
    // Its panel opens from it as any other's.
    await button.click();
    await expect(page.locator('[data-cracked]')).toBeVisible();
    await expect(page.getByText('This page ran into a problem and could not be shown.')).toHaveCount(0);
  });
});
