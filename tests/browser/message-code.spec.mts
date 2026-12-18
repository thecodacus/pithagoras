import { type Page } from '@playwright/test';
import { test, expect } from './portal-mock';

/** Sends the chat an event, as the server would stream it (see `window.emit` in core/web/tests/chat.tsx). */
const emit = (page: Page, type: string, payload: unknown) => page.evaluate(([type, payload]) => (window as any).emit(type, payload), [type, payload] as const);

test("the person's code is drawn as code, a span and a block as a reply draws them, and the rest as it was typed", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto('/tests/chat.html?phase=tools');
  const address = `https://api.example.test/repos/x/actions/runs/50154365956/jobs/${'a-path-with-no-spaces-'.repeat(5)}end`;
  const message = [
    'Run `npm test` and keep **this** as typed:',
    'a line of its own',
    '',
    '```js',
    `const answer = 42; // ${'a long line that goes on, '.repeat(6)}`,
    '```',
    '',
    address,
  ].join('\n');
  await emit(page, 'portal_prompt', { message });
  const bubble = page.locator('.chat-list .rounded-2xl', { hasText: 'a line of its own' }).last();
  await expect(bubble).toBeVisible();

  // A span is code; what else markdown would read is left as it was, and so is a line that was broken.
  await expect(bubble.locator('code', { hasText: 'npm test' })).toBeVisible();
  expect(await bubble.innerText()).toContain('keep **this** as typed:\na line of its own');
  // The block is the one a reply has, with what it offers.
  const block = bubble.locator('[data-streamdown="code-block"]');
  await expect(block).toContainText('const answer = 42;');
  await expect(block.getByRole('button', { name: /copy/i })).toBeVisible();

  // All of it stays in the bubble, and the bubble in the conversation: the address breaks, the block scrolls.
  const fits = await bubble.evaluate((el) => {
    const list = document.querySelector('.chat-list')!.getBoundingClientRect();
    const pre = el.querySelector('pre')!;
    return { inList: el.getBoundingClientRect().right <= list.right + 1, noSpill: el.scrollWidth <= el.clientWidth, scrolls: pre.scrollWidth > pre.clientWidth };
  });
  expect(fits).toEqual({ inList: true, noSpill: true, scrolls: true });
});

test('a message with no code is drawn as it was typed', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  await emit(page, 'portal_prompt', { message: '# not a heading\n- not a list\n*not emphasis* and a ` lone backtick' });
  const bubble = page.locator('.chat-list .rounded-2xl', { hasText: 'not a heading' }).last();
  await expect(bubble).toBeVisible();
  expect(await bubble.innerText()).toBe('# not a heading\n- not a list\n*not emphasis* and a ` lone backtick');
  await expect(bubble.locator('code, h1, ul, em')).toHaveCount(0);
});
