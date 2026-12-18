import { type Locator, type Page } from '@playwright/test';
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

/** Code longer than is coloured (128 K characters), in long lines: a browser takes its time over each line put in. */
const tooLong = `${code}${`// ${'one more line of the file, '.repeat(4)}and a long one\n`.repeat(1100)}`;

/** The Files panel over a folder with code files and a plain one, opened on `name`. */
async function open(page: Page, name: string) {
  const disk: Record<string, string> = {
    'app.ts': code,
    'long.ts': Array.from({ length: 200 }, (_, i) => `const line${i} = ${i};\n`).join(''),
    'big.ts': tooLong,
    'notes.txt': 'just words\n',
  };
  // When each file last changed: a save changes it, and what is read after it is what was saved.
  const mtimes: Record<string, number> = {};
  await page.route('**/api/x/pithagoras-files/chats/*/file*', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/files')) {
      return route.fulfill({ json: { path: '', entries: Object.entries(disk).map(([n, c]) => ({ name: n, type: 'file', size: c.length, mtime: mtimes[n] ?? 1 })), truncated: false } });
    }
    const path = url.searchParams.get('path') ?? '';
    if (route.request().method() === 'PUT') {
      disk[path] = (route.request().postDataJSON() as { content: string }).content;
      mtimes[path] = (mtimes[path] ?? 1) + 1;
      return route.fulfill({ json: { ok: true, size: disk[path].length, mtime: mtimes[path] } });
    }
    const content = disk[path];
    return route.fulfill({ json: { content, binary: false, size: content.length, mtime: mtimes[path] ?? 1 } });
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

/** Marks the box, to tell later whether it is still the same one. */
const mark = (box: Locator) => box.evaluate((el) => ((el as HTMLTextAreaElement & { marked?: true }).marked = true));
const marked = (box: Locator) => box.evaluate((el) => (el as HTMLTextAreaElement & { marked?: true }).marked === true);

test('text typed past the length that is coloured is plain, in the same box, and coloured again once short enough', async ({ page }) => {
  const box = await open(page, 'app.ts');
  await expect(drawn(page).locator('.hljs-keyword').first()).toBeVisible();
  await mark(box);
  await box.fill(tooLong);
  await expect(drawn(page)).toHaveCount(0);
  expect(await box.evaluate((el) => getComputedStyle(el).color)).not.toBe('rgba(0, 0, 0, 0)');
  // Typed into where it was, and still typed into.
  await expect(box).toBeFocused();
  expect(await marked(box)).toBe(true);
  expect(await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart === el.value.length)).toBe(true);
  // Scrolled by the box itself now, from where it was.
  expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await box.fill(code);
  await expect(drawn(page).locator('.hljs-title', { hasText: 'greet' })).toBeVisible();
  await expect(box).toBeFocused();
  expect(await marked(box)).toBe(true);
  expect(await alike(page)).toEqual({ width: 0, height: 0 });
});

test('a code file too long to colour is plain, and saving it short enough to colour keeps the box', async ({ page }) => {
  const box = await open(page, 'big.ts');
  await expect(box).toHaveValue(tooLong);
  await expect(drawn(page)).toHaveCount(0);
  await mark(box);
  await box.fill(code);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(drawn(page).locator('.hljs-keyword').first()).toBeVisible();
  await expect(box).toBeFocused();
  expect(await marked(box)).toBe(true);
});

test('where it is typed stays in view as the text grows too long to colour, and as it shrinks back', async ({ page }) => {
  const box = await open(page, 'long.ts');
  await expect(drawn(page).locator('.hljs-keyword').first()).toBeVisible();
  const short = await box.inputValue();
  await box.click();
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await page.keyboard.insertText(tooLong);
  await expect(drawn(page)).toHaveCount(0);
  // Plain: the box scrolls itself, to where the text was put in.
  expect(await box.evaluate((el) => el.scrollHeight > el.clientHeight * 2 && el.scrollTop + el.clientHeight >= el.scrollHeight - 40)).toBe(true);
  await box.evaluate((el: HTMLTextAreaElement, from) => el.setSelectionRange(from, el.value.length), short.length);
  await page.keyboard.press('Backspace');
  await expect(box).toHaveValue(short);
  await expect(drawn(page).locator('.hljs-keyword').first()).toBeVisible();
  // In colour again: the frame scrolls, to where the text was taken out.
  const frame = page.locator('.files-code');
  expect(await frame.evaluate((el) => el.scrollHeight > el.clientHeight * 2 && el.scrollTop + el.clientHeight >= el.scrollHeight - 40)).toBe(true);
});

test('a language that cannot be fetched leaves the text plain, and still typed in, with no error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/chunks/typescript-*.js', (route) => route.abort());
  const box = await open(page, 'app.ts');
  await expect(drawn(page)).toContainText('greet');
  await box.fill(`${code}let more = 1;\n`);
  await expect(drawn(page)).toContainText('let more = 1;');
  // Past the pause, when it would have been coloured again.
  await page.waitForTimeout(500);
  await expect(drawn(page).locator('.hljs-keyword')).toHaveCount(0);
  expect(errors).toEqual([]);
});
