import { type Page } from '@playwright/test';
import { test, expect } from '../../../../tests/browser/portal-mock';

// Files, as a portal that ships it has it.
test.use({ installed: ['extensions/files'] });

const code = [
  'import { readFile } from "node:fs/promises";',
  '/* a comment',
  '   over two lines */',
  `const answer: number = 42; // ${'a long line that has to wrap in the panel, '.repeat(4)}`,
  'export function greet(name: string) {',
  '  return `hi ${name}`;',
  '}',
  '',
].join('\n');

/** The Files panel over a folder with a code file and a plain one, opened on `name`. */
async function open(page: Page, name: string) {
  const disk: Record<string, string> = { 'app.ts': code, 'long.ts': Array.from({ length: 200 }, (_, i) => `const line${i} = ${i};\n`).join(''), 'notes.txt': 'just words\n' };
  await page.route('**/api/x/pithagoras-files/chats/*/file*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/files')) {
      return route.fulfill({ json: { path: '', entries: Object.entries(disk).map(([n, c]) => ({ name: n, type: 'file', size: c.length, mtime: 1 })), truncated: false } });
    }
    if (route.request().method() === 'PUT') return route.fulfill({ json: { ok: true, size: 1, mtime: 2 } });
    const content = disk[url.searchParams.get('path') ?? ''];
    return route.fulfill({ json: { content, binary: false, size: content.length, mtime: 1 } });
  });
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.goto('/tests/chat.html?phase=switch');
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}( [\\d.]+ K?B)?$`) }).click();
  return page.getByRole('textbox', { name: `Contents of ${name}` });
}

/** The coloured copy under the box. */
const drawn = (page: Page) => page.locator('.files-code pre');
/**
 * Whether the box and the copy under it are laid out alike: as wide, and the box's own text, measured with the box
 * as short as it goes, as tall as the copy, line for line (a line wrapped in one and not the other would add one).
 */
const alike = (page: Page) =>
  page.locator('.files-code').evaluate((frame) => {
    const pre = frame.querySelector('pre')!;
    const box = frame.querySelector('textarea')!;
    box.style.height = '0px';
    const tall = box.scrollHeight;
    box.style.height = '';
    return { width: box.getBoundingClientRect().width - pre.getBoundingClientRect().width, height: tall - pre.offsetHeight };
  });

test('a code file is shown in colour, in the box it is edited in, and laid out as the box is', async ({ page }) => {
  const box = await open(page, 'app.ts');
  await expect(box).toHaveValue(code);
  await expect(drawn(page).locator('.hljs-keyword', { hasText: 'const' })).toBeVisible();
  await expect(drawn(page).locator('.hljs-title', { hasText: 'greet' })).toBeVisible();
  // A comment over two lines is a comment on both.
  await expect(drawn(page).locator('.hljs-comment', { hasText: 'over two lines */' })).toHaveCount(1);
  // What is read is the box's, and its own letters are clear: the coloured copy is not read out.
  await expect(drawn(page)).toHaveAttribute('aria-hidden', 'true');
  expect(await box.evaluate((el) => getComputedStyle(el).color)).toBe('rgba(0, 0, 0, 0)');
  expect(await alike(page)).toEqual({ width: 0, height: 0 });
});

test('what is typed is drawn at once, and coloured again once typing pauses', async ({ page }) => {
  const box = await open(page, 'app.ts');
  await expect(drawn(page).locator('.hljs-keyword').first()).toBeVisible();
  await box.fill(`${code}let more = "typed";\n`);
  await expect(drawn(page)).toContainText('let more = "typed";');
  await expect(drawn(page).locator('.hljs-string', { hasText: '"typed"' })).toBeVisible();
  // Lines above the change keep their colours.
  await expect(drawn(page).locator('.hljs-title', { hasText: 'greet' })).toBeVisible();
  expect(await drawn(page).evaluate((el) => el.textContent)).toBe(`${code}let more = "typed";\n\n`);
  expect(await alike(page)).toEqual({ width: 0, height: 0 });
});

test('typing at the end of a long file keeps where it is typed in view', async ({ page }) => {
  const box = await open(page, 'long.ts');
  await box.click();
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.type('const typed = "at the end";');
  await expect(drawn(page)).toContainText('const typed = "at the end";');
  const frame = page.locator('.files-code');
  expect(await frame.evaluate((el) => el.scrollHeight > el.clientHeight * 2 && el.scrollTop + el.clientHeight >= el.scrollHeight - 40)).toBe(true);
});

test('a file that is not code is the plain box it was', async ({ page }) => {
  const box = await open(page, 'notes.txt');
  await expect(box).toHaveValue('just words\n');
  await expect(page.locator('.files-code')).toHaveCount(0);
});
