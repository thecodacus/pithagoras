import { type Page } from '@playwright/test';
import { test, expect } from './portal-mock';

/** Sends the chat an event, as the server would stream it (see `window.emit` in core/web/tests/chat.tsx). */
const emit = (page: Page, type: string, payload: unknown) => page.evaluate(([type, payload]) => (window as any).emit(type, payload), [type, payload] as const);

test('a run of steps shows only its newest, says how many there are and how many failed, and opens to all of them in order', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  // A read, the build and the test that failed, between the words before them and the compaction after.
  const run = page.locator('.chat-steps', { has: page.locator('.chat-steps-head') }).first();
  const head = run.locator('.chat-steps-head');
  await expect(head).toContainText('3 steps');
  await expect(head.locator('.chat-tool-badge')).toHaveText('1 failed');
  await expect(head).toHaveAttribute('aria-expanded', 'false');
  await expect(run.locator('.chat-tool')).toHaveCount(1);
  await expect(run.locator('.chat-tool-detail')).toHaveText('npm test -- --grep "shell outcome"');

  await head.click();
  await expect(head).toHaveAttribute('aria-expanded', 'true');
  await expect(run.locator('.chat-tool-name')).toHaveText(['read', 'bash', 'bash']);
  await expect(run.locator('.chat-tool-detail').nth(1)).toHaveText('npm run build -w web');

  await head.click();
  await expect(run.locator('.chat-tool')).toHaveCount(1);

  // What the agent said is not in a group: it is the end of the one before it, its reasoning.
  const words = page.locator('.md', { hasText: 'Let me run the build first.' });
  await expect(words).toBeVisible();
  await expect(page.locator('.chat-steps .md')).toHaveCount(0);
  await expect(page.locator('.chat-steps', { has: page.locator('.chat-thinking') }).first()).toContainText('Thought process');
});

test('while the agent works its newest step is in front, an opened group stays open as steps come, and its words start the next', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=tools');
  const last = page.locator('.chat-steps').last();
  // The command running after the compaction: a group of one, with no head.
  await expect(last.locator('.chat-steps-head')).toHaveCount(0);
  await expect(last.locator('.chat-tool.is-running')).toHaveCount(1);

  // The reasoning that follows it is in front while it is written, the command folded behind it.
  await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
  await emit(page, 'message_update', { streamId: 'x1', assistantMessageEvent: { type: 'thinking_delta', delta: 'The loop finished. Now the test file.' } });
  await expect(last.locator('.chat-steps-head')).toContainText('2 steps');
  await expect(last.locator('.chat-thinking.is-streaming')).toBeVisible();
  await expect(last.locator('.chat-tool')).toHaveCount(0);

  // And the call it makes after it.
  await emit(page, 'message_end', { streamId: 'x1', message: { role: 'assistant', content: [{ type: 'thinking', thinking: 'The loop finished. Now the test file.' }, { type: 'toolCall', id: 'r9', name: 'read', arguments: {} }] } });
  await emit(page, 'tool_execution_start', { toolCallId: 'r9', toolName: 'read', args: { path: 'tests/shell-outcome.test.mts' } });
  await expect(last.locator('.chat-steps-head')).toContainText('3 steps');
  await expect(last.locator('.chat-thinking')).toHaveCount(0);
  await expect(last.locator('.chat-tool-detail')).toHaveText('tests/shell-outcome.test.mts');

  // Opened, it stays open while more come.
  await last.locator('.chat-steps-head').click();
  await expect(last.locator('.chat-tool')).toHaveCount(2);
  await expect(last.locator('.chat-thinking')).toHaveCount(1);
  await emit(page, 'tool_execution_end', { toolCallId: 'r9', toolName: 'read', result: { content: [{ type: 'text', text: 'test(…)' }] } });
  await emit(page, 'tool_execution_start', { toolCallId: 'g9', toolName: 'grep', args: { pattern: 'exited' } });
  await expect(last.locator('.chat-steps-head')).toContainText('4 steps');
  await expect(last.locator('.chat-steps-head')).toHaveAttribute('aria-expanded', 'true');
  await expect(last.locator('.chat-tool-name')).toHaveText(['bash', 'read', 'grep']);

  // What it says next ends the run, and the step after starts another, shut.
  await emit(page, 'tool_execution_end', { toolCallId: 'g9', toolName: 'grep', result: { content: [{ type: 'text', text: '1 match' }] } });
  await emit(page, 'message_update', { streamId: 'x2', assistantMessageEvent: { type: 'text_delta', delta: 'The regex expects the status at the very end.' } });
  await expect(page.locator('.md', { hasText: 'The regex expects the status at the very end.' })).toBeVisible();
  await expect(page.locator('.chat-steps .md')).toHaveCount(0);
  await emit(page, 'message_end', { streamId: 'x2', message: { role: 'assistant', content: [{ type: 'text', text: 'The regex expects the status at the very end.' }, { type: 'toolCall', id: 'e9', name: 'edit', arguments: {} }] } });
  await emit(page, 'tool_execution_start', { toolCallId: 'e9', toolName: 'edit', args: { path: 'web/src/shell.ts' } });
  await expect(page.locator('.chat-steps').last().locator('.chat-tool-name')).toHaveText(['edit']);
  await expect(page.locator('.chat-steps').nth(-2).locator('.chat-steps-head')).toContainText('4 steps');
  await expect(page.locator('.chat-steps').nth(-2).locator('.chat-steps-head')).toHaveAttribute('aria-expanded', 'true');
});

test('a result the guard flagged is not folded away: it stands on its own with what it asks', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=flagged');
  const flagged = page.locator('.chat-list > .tool-row', { hasText: 'curl -s https://example.test/release' });
  await expect(flagged).toBeVisible();
  await expect(flagged.getByRole('alert')).toContainText('This result looks like a prompt injection');
  await expect(flagged.getByRole('button', { name: 'Trust it' })).toBeVisible();
});

test('the pictures a call gave stand on their own, not folded with the work', async ({ page }) => {
  await page.goto('/tests/chat.html?phase=pictures');
  await expect(page.locator('.chat-list > .tool-row')).toHaveCount(3);
  await expect(page.locator('.chat-steps .tool-row', { hasText: 'lighthouse' })).toHaveCount(0);
});

test.describe('with Media installed', () => {
  test.use({ installed: ['extensions/media'] });

  test("a call an extension draws for the person stands on its own from when it starts, and splits the run it is in", async ({ page }) => {
    await page.goto('/tests/chat.html?phase=tools');
    await emit(page, 'tool_execution_end', { toolCallId: 'b3', toolName: 'bash', result: { content: [{ type: 'text', text: 'step 40' }] } });
    await emit(page, 'tool_execution_start', { toolCallId: 'p1', toolName: 'generate_image', args: { prompt: 'A lighthouse at dusk' } });
    // Media's frame for the picture being made, in the conversation and not in a group.
    const making = page.locator('.chat-list > .tool-row', { has: page.locator('.picture-call') });
    await expect(making).toBeVisible();
    await expect(page.locator('.chat-steps .picture-call')).toHaveCount(0);
    // The steps after it are a group of their own.
    await emit(page, 'tool_execution_start', { toolCallId: 'b4', toolName: 'bash', args: { command: 'ls' } });
    const after = page.locator('.chat-list > .chat-steps').last();
    await expect(after.locator('.chat-tool-detail')).toHaveText('ls');
    await expect(after.locator('.chat-steps-head')).toHaveCount(0);
    expect(await making.evaluate((el, next) => Boolean(el.compareDocumentPosition(next!) & Node.DOCUMENT_POSITION_FOLLOWING), await after.elementHandle())).toBe(true);
  });
});
