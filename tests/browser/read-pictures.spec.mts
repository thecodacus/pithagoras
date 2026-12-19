import { test, expect } from './portal-mock';

/**
 * What the agent looked at: pi's `read` of a picture answers with the picture beside its text (see toolOutputImages in
 * transcript.ts), and its card draws that very picture once opened. Over the chat fixture (core/web/tests/chat.tsx,
 * `?phase=reads`), where the same render is read twice and drawn again in between.
 */

const size = (img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight];

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/chat.html?phase=reads');
  await expect(page.getByText('The crate looks right.')).toBeVisible();
  // The reads are steps of the agent's work, folded into the group of them (see StepGroup): opened, each is a card.
  for (const head of await page.locator('.chat-steps-head').all()) await head.click();
});

test('a read of a picture shows, once opened, the picture the model was given, and the text it said', async ({ page }) => {
  const reads = page.locator('.chat-tool', { has: page.locator('.chat-tool-head', { hasText: '.skap/renders/crate.png' }) });
  await expect(reads).toHaveCount(2);
  // Nothing is drawn of a card that is closed.
  await expect(page.locator('.chat-tool img')).toHaveCount(0);
  await reads.nth(0).locator('.chat-tool-head').click();
  await reads.nth(1).locator('.chat-tool-head').click();
  // Each the render as it was when it was read, not the file by that path as it is now.
  const first = reads.nth(0).getByRole('img', { name: '.skap/renders/crate.png' });
  const second = reads.nth(1).getByRole('img', { name: '.skap/renders/crate.png' });
  await expect(first).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect.poll(() => first.evaluate(size)).toEqual([2, 1]);
  await expect.poll(() => second.evaluate(size)).toEqual([1, 2]);
  // The text stays, and on the second the note that the model was not given the picture.
  await expect(reads.nth(0).locator('.chat-tool-output')).toHaveText('Read image file [image/png]');
  await expect(reads.nth(1).locator('.chat-tool-output')).toContainText('Read image file [image/png]');
  await expect(reads.nth(1).locator('.chat-tool-output')).toContainText('[Current model does not support images. The image will be omitted from this request.]');
});

test('a read of a text file shows its text and no picture', async ({ page }) => {
  const read = page.locator('.chat-tool', { has: page.locator('.chat-tool-head', { hasText: 'web/src/main.tsx' }) });
  await read.locator('.chat-tool-head').click();
  await expect(read.locator('.chat-tool-output')).toContainText('import React from "react";');
  await expect(read.locator('img')).toHaveCount(0);
});
