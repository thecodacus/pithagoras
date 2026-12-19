import { type Locator, type Page } from '@playwright/test';
import { test, expect } from './portal-mock';

/**
 * The pictures a folded group's calls looked at, at the right of its head (StepPictures.tsx): pi's `read` of a picture
 * answers with the picture beside its text. Over the chat fixture (core/web/tests/chat.tsx): `?phase=reads`, a run of
 * two reads of the same render, drawn again in between (2×1, then 1×2), and `?phase=tools`, a run the test adds to.
 */

/** Sends the chat an event, as the server would stream it (see `window.emit` in core/web/tests/chat.tsx). */
const emit = (page: Page, type: string, payload: unknown) => page.evaluate(([type, payload]) => (window as any).emit(type, payload), [type, payload] as const);

const WIDE = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGM4oaFxQkMDAAjvAjGUj0GrAAAAAElFTkSuQmCC';
const TALL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAACCAIAAAAW4yFwAAAADklEQVR4nGPQ0DjBAMQAB4gCMW/OJHYAAAAASUVORK5CYII=';

/** A read of a picture, started and answered as pi answers it: its text and the picture. */
async function read(page: Page, id: string, path: string, data: string) {
  await emit(page, 'tool_execution_start', { toolCallId: id, toolName: 'read', args: { path } });
  await emit(page, 'tool_execution_end', { toolCallId: id, toolName: 'read', result: { content: [{ type: 'text', text: 'Read image file [image/png]' }, { type: 'image', data, mimeType: 'image/png' }] } });
}

const viewer = (page: Page) => page.getByRole('dialog', { name: 'Picture viewer' });
const sizes = (images: Locator) => images.evaluateAll((all: HTMLImageElement[]) => all.map((i) => [i.naturalWidth, i.naturalHeight]));
const box = async (el: Locator) => (await el.boundingBox())!;

/** Once what comes in has come in: a row slides in, a picture pops in, and what spins or shimmers goes on for good. */
const settled = (el: Locator) =>
  el.evaluate((root) => Promise.all(root.getAnimations({ subtree: true }).filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));

/** The run of the two reads in `?phase=reads`, shut, its pictures at the right of its head. */
async function reads(page: Page) {
  await page.goto('/tests/chat.html?phase=reads');
  await expect(page.getByText('The crate looks right.')).toBeVisible();
  return page.locator('.chat-steps', { has: page.locator('.chat-steps-head', { hasText: '2 steps' }) });
}

test('a folded run shows the pictures its reads looked at, in order, at the right of its head, and only while it is shut', async ({ page }) => {
  const run = await reads(page);
  const head = run.locator('.chat-steps-head');
  const thumbs = run.locator('.chat-step-picture');
  await expect(thumbs).toHaveCount(2);
  // Each the render as the model was given it, named by its file.
  await expect.poll(() => sizes(thumbs.locator('img'))).toEqual([[2, 1], [1, 2]]);
  for (const thumb of await thumbs.all()) await expect(thumb).toHaveAccessibleName('crate.png');
  // On the line of the head, at the right edge of the conversation.
  await settled(run);
  const [bar, h, last] = [await box(run.locator('.chat-steps-bar')), await box(head), await box(thumbs.last())];
  expect(Math.abs(last.y + last.height / 2 - (h.y + h.height / 2))).toBeLessThan(2);
  expect(Math.abs(last.x + last.width - (bar.x + bar.width))).toBeLessThan(1);
  // The run before it read no picture, and shows none.
  await expect(page.locator('.chat-step-pictures')).toHaveCount(1);

  // Opened, every step is there to open: the pictures are in its reads' cards.
  await head.click();
  await expect(run.locator('.chat-step-pictures')).toHaveCount(0);
  await head.click();
  await expect(thumbs).toHaveCount(2);
});

test('a click on one opens it in the chat viewer, which steps through the others, opens it in a tab and saves it', async ({ page, context }) => {
  const run = await reads(page);
  const thumb = run.locator('.chat-step-picture').last();
  await thumb.click();
  const dialog = viewer(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('img[data-picture]')).toHaveAttribute('src', `data:image/png;base64,${TALL}`);
  await expect(dialog.getByText('2 / 2', { exact: true })).toBeVisible();
  await expect(dialog).toContainText('.skap/renders/crate.png');
  await dialog.getByRole('button', { name: 'Previous picture' }).click();
  await expect(dialog.locator('img[data-picture]')).toHaveAttribute('src', `data:image/png;base64,${WIDE}`);

  // A browser opens no `data:` address in a tab of its own: the same picture opens at a `blob:` one.
  const [tab] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('link', { name: 'Open in a new tab' }).click()]);
  expect(tab.url()).toMatch(/^blob:/);
  await expect.poll(() => tab.evaluate(() => [document.images[0]?.naturalWidth, document.images[0]?.naturalHeight])).toEqual([2, 1]);
  await tab.close();
  // Opened again, it is the same address, not another copy of the picture.
  const [again] = await Promise.all([context.waitForEvent('page'), dialog.getByRole('link', { name: 'Open in a new tab' }).click()]);
  expect(again.url()).toBe(tab.url());
  await again.close();
  const [file] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('link', { name: 'Download the picture' }).click()]);
  expect(file.suggestedFilename()).toBe('crate.png');

  // Back on the picture it was at when it closed.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(run.locator('.chat-step-picture').first()).toBeFocused();
});

test('pointed at, one shows a larger look at it with its name, and the keyboard reaches it, shows it and opens it', async ({ page }) => {
  const run = await reads(page);
  const thumbs = run.locator('.chat-step-picture');
  const peek = page.locator('.chat-step-peek');
  await expect(peek).toHaveCount(0);
  await settled(run);
  await thumbs.last().hover();
  await expect(peek).toHaveClass(/is-ready/);
  await expect(peek).toHaveText('crate.png');
  await expect.poll(() => sizes(peek.locator('img'))).toEqual([[1, 2]]);
  // Over it, its right edge on the thumbnail's, and nothing in the way of the pointer.
  const [p, t] = [await box(peek), await box(thumbs.last())];
  expect(p.y + p.height).toBeLessThanOrEqual(t.y);
  expect(Math.abs(p.x + p.width - (t.x + t.width))).toBeLessThan(1);
  expect(p.height).toBeGreaterThan(t.height * 3);
  await expect(peek).toHaveCSS('pointer-events', 'none');
  await page.mouse.move(5, 5);
  await expect(peek).toHaveCount(0);

  // From the head, Tab is on the first picture, and shows it; Escape takes the look away, and Enter opens the picture.
  await run.locator('.chat-steps-head').focus();
  await page.keyboard.press('Tab');
  await expect(thumbs.first()).toBeFocused();
  await expect(peek).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(thumbs.first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(thumbs.last()).toBeFocused();
  await expect(peek).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(viewer(page).getByText('2 / 2', { exact: true })).toBeVisible();
  await expect(peek).toHaveCount(0);
});

test('pointed at while the keys are in the message box, Escape takes the look away there too', async ({ page }) => {
  const run = await reads(page);
  const composer = page.getByRole('textbox').last();
  await composer.click();
  await settled(run);
  await run.locator('.chat-step-picture').last().hover();
  const peek = page.locator('.chat-step-peek');
  await expect(peek).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(peek).toHaveCount(0);
  await expect(composer).toBeFocused();
});

test('bytes that say they are a page or a drawing that can run a script are not opened in a tab at the portal\'s address', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
  const page64 = Buffer.from('<script>parent.ran = true</script>').toString('base64');
  const svg64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>parent.ran = true</script></svg>').toString('base64');
  for (const [id, data, mimeType] of [['x1', page64, 'text/html'], ['x2', svg64, 'image/svg+xml'], ['x3', WIDE, 'image/png']]) {
    await emit(page, 'tool_execution_start', { toolCallId: id, toolName: 'mcp_tool', args: {} });
    await emit(page, 'tool_execution_end', { toolCallId: id, toolName: 'mcp_tool', result: { content: [{ type: 'image', data, mimeType }] } });
  }
  const run = page.locator('.chat-steps').last();
  await expect(run.locator('.chat-step-picture')).toHaveCount(3);
  await run.locator('.chat-step-picture').first().click();
  const dialog = viewer(page);
  const tab = dialog.getByRole('link', { name: 'Open in a new tab' });
  await expect(dialog.getByText('1 / 3', { exact: true })).toBeVisible();
  await expect(tab).toHaveCount(0);
  // Saving it is still offered: a file saved is not run.
  await expect(dialog.getByRole('link', { name: 'Download the picture' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Next picture' }).click();
  await expect(dialog.getByText('2 / 3', { exact: true })).toBeVisible();
  await expect(tab).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Next picture' }).click();
  await expect(tab).toHaveCount(1);
});

test('while the agent reads, each picture comes in as its read ends; past the room there is, the last show beside a "+N" for the rest', async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 800 });
  await page.goto('/tests/chat.html?phase=tools');
  const run = page.locator('.chat-steps').last();
  await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
  await emit(page, 'tool_execution_start', { toolCallId: 's1', toolName: 'read', args: { path: 'shots/1.png' } });
  await expect(run.locator('.chat-steps-head')).toContainText('2 steps');
  // Not yet: the picture is in the read's answer.
  await expect(run.locator('.chat-step-picture')).toHaveCount(0);
  await emit(page, 'tool_execution_end', { toolCallId: 's1', toolName: 'read', result: { content: [{ type: 'text', text: 'Read image file [image/png]' }, { type: 'image', data: WIDE, mimeType: 'image/png' }] } });
  await expect(run.locator('.chat-step-picture')).toHaveCount(1);
  // The step it is at is still under the head, the picture beside the head.
  await expect(run.locator('.chat-tool-detail')).toHaveText('shots/1.png');

  for (let i = 2; i <= 12; i++) await read(page, `s${i}`, `shots/${i}.png`, i % 2 ? WIDE : TALL);
  await expect(run.locator('.chat-steps-head')).toContainText('13 steps');
  const more = run.locator('.chat-step-pictures-more');
  await expect(more).toBeVisible();
  const hidden = Number((await more.textContent())!.slice(1));
  const thumbs = run.locator('.chat-step-picture');
  // The last ones, and all twelve between them and the "+N".
  const shown = await thumbs.evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
  expect(hidden + shown.length).toBe(12);
  expect(shown).toEqual(Array.from({ length: shown.length }, (_, i) => `${12 - shown.length + i + 1}.png`));
  // In the room there is: beside the head, and not out past the conversation.
  await settled(run);
  const [bar, head, m, last] = [await box(run.locator('.chat-steps-bar')), await box(run.locator('.chat-steps-head')), await box(more), await box(thumbs.last())];
  expect(m.x).toBeGreaterThan(head.x + head.width);
  expect(last.x + last.width).toBeLessThanOrEqual(bar.x + bar.width + 0.5);
  await expect(more).toHaveAttribute('title', `${hidden} more pictures`);

  // "+N" opens the first of them; the viewer steps on from there.
  await more.click();
  await expect(viewer(page).getByText('1 / 12', { exact: true })).toBeVisible();
  await expect(viewer(page)).toContainText('shots/1.png');
  await page.keyboard.press('Escape');

  // With room for them all, all of them.
  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(thumbs).toHaveCount(12);
  await expect(more).toHaveCount(0);
});

test('a read on its own, between what the agent said, shows its picture beside its card', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
  await emit(page, 'message_end', { message: { role: 'assistant', content: [{ type: 'text', text: 'Now the render.' }] } });
  await read(page, 'r1', '.skap/renders/crate.png', WIDE);
  const run = page.locator('.chat-steps').last();
  await expect(run.locator('.chat-steps-head')).toHaveCount(0);
  const thumb = run.locator('.chat-step-picture');
  await expect(thumb).toHaveCount(1);
  // On the line of its card's head.
  await settled(run);
  const [card, t] = [await box(run.locator('.chat-tool-head')), await box(thumb)];
  expect(Math.abs(card.y + card.height / 2 - (t.y + t.height / 2))).toBeLessThan(3);
  await thumb.click();
  await expect(viewer(page)).toContainText('.skap/renders/crate.png');
});

test('a read on its own that was opened while it ran stays open when its picture comes', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
  await emit(page, 'message_end', { message: { role: 'assistant', content: [{ type: 'text', text: 'Now the render.' }] } });
  await emit(page, 'tool_execution_start', { toolCallId: 'r1', toolName: 'read', args: { path: '.skap/renders/crate.png' } });
  const run = page.locator('.chat-steps').last();
  const head = run.locator('.chat-tool-head');
  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await emit(page, 'tool_execution_end', { toolCallId: 'r1', toolName: 'read', result: { content: [{ type: 'text', text: 'Read image file [image/png]' }, { type: 'image', data: WIDE, mimeType: 'image/png' }] } });
  await expect(run.locator('.chat-step-picture')).toHaveCount(1);
  // The same card, still open, now with the picture in it.
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await expect(run.locator('.chat-tool img')).toHaveCount(1);
});

test('in a window too short for the look either side of it, the look stays in the window', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 300 });
  const run = await reads(page);
  const thumb = run.locator('.chat-step-picture').last();
  await thumb.scrollIntoViewIfNeeded();
  await settled(run);
  await thumb.hover();
  const peek = page.locator('.chat-step-peek');
  await expect(peek).toHaveClass(/is-ready/);
  await settled(peek);
  const [p, t] = [await box(peek), await box(thumb)];
  // Taller than the room above or below the thumbnail, so it lies over it.
  expect(p.height).toBeGreaterThan(Math.max(t.y, 300 - t.y - t.height) - 14);
  expect(p.y).toBeGreaterThanOrEqual(8);
  expect(p.y + p.height).toBeLessThanOrEqual(300 - 8 + 0.5);
});

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test('a tap opens the picture, with no look at it first', async ({ page }) => {
    const run = await reads(page);
    await run.locator('.chat-step-picture').first().tap();
    await expect(viewer(page).getByText('1 / 2', { exact: true })).toBeVisible();
    await expect(page.locator('.chat-step-peek')).toHaveCount(0);
  });
});
