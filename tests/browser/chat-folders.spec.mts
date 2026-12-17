import { type Page } from '@playwright/test';
import { test, expect, mockPortal, reply, HANG } from './portal-mock';

/**
 * The chat folders: the person's own to gather the chats of one agent's home or
 * one project in. They come with the places, are listed under their home or
 * project, and a chat is gathered in one from its row's move — the chat keeps
 * working where it was made to, only where it is listed changes.
 */
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const chat = (id: string, title: string, workspace: string, minutesAgo: number, extra: Record<string, unknown> = {}) =>
  ({ id, title, workspace, status: 'idle', kind: 'task', pinned: false, updated_at: at(minutesAgo), created_at: at(minutesAgo), ...extra });

const HOME = '/data/agent';

/** A portal with chats and the person's chat folders; a made folder is kept among them, as the server would. */
async function portal(page: Page, sessions: ReturnType<typeof chat>[], folders: { id: string; owner: string; name: string }[] = [], opts: { failFirstMove?: boolean } = {}) {
  const sent: { method: string; path: string; body: any }[] = [];
  let failed = false;
  await mockPortal(page, async ({ path: p, method, json }) => {
    const body = json();
    if (method !== 'GET') sent.push({ method, path: p, body });
    if (p === '/api/sessions' && method === 'GET') return { sessions, executor: 'host' };
    if (/^\/api\/sessions\/[^/]+$/.test(p) && method === 'PATCH') {
      // The first move refused, as a portal that would not take it: the folder made for it stays made.
      if (opts.failFirstMove && !failed) {
        failed = true;
        return reply(500, { error: 'the move did not take' });
      }
      const s = sessions.find((x) => x.id === p.split('/').pop());
      if (s && body && 'folder' in body) s.folder = body.folder;
      return s;
    }
    if (/^\/api\/sessions\/[^/]+$/.test(p) && method === 'GET') return sessions.find((x) => x.id === p.split('/').pop()) ?? null;
    // What the opened chat's composer asks: never answered, as a portal still on its way.
    if (/^\/api\/sessions\/[^/]+\/config$/.test(p)) return HANG;
    if (p === '/api/chat-folders' && method === 'POST') {
      const made = { id: `f${folders.length + 1}`, owner: body.owner, name: body.name };
      folders.push(made);
      return made;
    }
    if (p === '/api/projects') {
      return {
        root: '/w', home: HOME,
        projects: [{ name: 'site', path: '/w/site', isGit: false, hasInstructions: false, sessions: 0, lastActive: null }],
        folders,
      };
    }
    if (p === '/api/models') return { models: [{ provider: 'x', id: 'm', name: 'M', reasoning: false }], providers: {} };
  }, { settings: true });
  return Object.assign(sent, { sessions });
}

const sidebar = (page: Page) => page.getByRole('complementary', { name: 'Sidebar' });
const folder = (scope: ReturnType<Page['locator']>, name: string) => scope.getByRole('button', { name, exact: true });

test('a chat gathered in one of the folders is listed under it, in the sidebar and on the Sessions page', async ({ page }) => {
  await portal(page, [
    chat('h1', 'Home chat', HOME, 30, { folder: 'f1' }),
    chat('h2', 'Plain chat', HOME, 20),
    chat('s1', 'Site chat', '/w/site', 5),
  ], [{ id: 'f1', owner: 'agent:home', name: 'Trips' }]);
  await page.goto('/sessions');
  const side = sidebar(page);
  const main = page.getByRole('main');
  // The child is shut in the sidebar, as any folder there but Home is; open on the Sessions page, where there is room.
  await expect(side.locator('[data-folder="chatfolder:f1"]')).toBeVisible();
  await expect(side.getByRole('group', { name: 'Trips' })).toHaveCount(0);
  await side.locator('[data-folder="chatfolder:f1"] button[aria-expanded]').click();
  await expect(side.getByRole('group', { name: 'Trips' }).getByText('Home chat')).toBeVisible();
  await expect(main.getByRole('group', { name: 'Trips' }).getByText('Home chat')).toBeVisible();
  // Gathered out of Home's own list: its count is the one that stays.
  await expect(side.locator('[data-folder="home"]').getByText(/^\d+ chats?$/).first()).toHaveText('1 chat');
  await expect(side.locator('[data-folder="chatfolder:f1"]').getByText(/^\d+ chats?$/).first()).toHaveText('1 chat');
});

test('a chat is gathered in a folder from its row, and out of it again', async ({ page }) => {
  const sent = await portal(page, [chat('h1', 'Home chat', HOME, 30), chat('h2', 'Plain chat', HOME, 20)], [{ id: 'f1', owner: 'agent:home', name: 'Trips' }]);
  await page.goto('/sessions');
  const side = sidebar(page);
  // The row's buttons show on hover, as they do there.
  await side.locator('[data-flip="h1"]').hover();
  await side.getByRole('button', { name: 'Move Home chat to a folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move “Home chat” to a folder' });
  await expect(dialog).toBeVisible();
  // The folders of the home the chat works in, and no others.
  await expect(dialog.getByText('In Home')).toBeVisible();
  // Picking gathers at once: the radio is busy while the move runs, so click, not check.
  await dialog.getByRole('radio', { name: 'Trips' }).click();
  await expect.poll(() => sent.find((s) => s.method === 'PATCH')?.body).toEqual({ folder: 'f1' });
  await expect(dialog).toHaveCount(0);
  // Gathered under Trips now, out of Home's own list.
  await side.locator('[data-folder="chatfolder:f1"] button[aria-expanded]').click();
  await expect(side.getByRole('group', { name: 'Trips' }).getByText('Home chat')).toBeVisible();
  await expect(side.locator('[data-folder="home"]').getByText(/^\d+ chats?$/).first()).toHaveText('1 chat');
  // And out of it again, to where no folder is.
  await side.locator('[data-flip="h1"]').hover();
  await side.getByRole('button', { name: 'Move Home chat to a folder' }).click();
  await page.getByRole('radio', { name: 'No folder' }).click();
  await expect.poll(() => sent.filter((s) => s.method === 'PATCH').at(-1)?.body).toEqual({ folder: null });
  await expect(side.getByRole('group', { name: 'Home' }).getByText('Home chat')).toBeVisible();
});

test('a new folder is made in the dialog, with the chat gathered in it', async ({ page }) => {
  const sent = await portal(page, [chat('s1', 'Site chat', '/w/site', 5)], []);
  await page.goto('/sessions');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Move Site chat to a folder' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('In site')).toBeVisible();
  await dialog.getByLabel('Folder name').fill('Drafts');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect.poll(() => sent.find((s) => s.method === 'POST' && s.path === '/api/chat-folders')?.body).toEqual({ owner: 'project:site', name: 'Drafts' });
  await expect.poll(() => sent.find((s) => s.method === 'PATCH')?.body).toEqual({ folder: 'f1' });
  await expect(dialog).toHaveCount(0);
  // The folder is there with the places now, and the chat gathered in it.
  await expect(main.getByRole('group', { name: 'Drafts' }).getByText('Site chat')).toBeVisible();
});

test('a chat nowhere has no folders to be gathered in, and is offered no move', async ({ page }) => {
  await portal(page, [chat('r1', 'Root chat', '/w', 5)], [{ id: 'f1', owner: 'agent:home', name: 'Trips' }]);
  await page.goto('/sessions');
  await expect(page.getByRole('button', { name: 'Move Root chat to a folder' })).toHaveCount(0);
});

test('a folder of another home is not offered to the chat', async ({ page }) => {
  await portal(page, [chat('s1', 'Site chat', '/w/site', 5)], [
    { id: 'f1', owner: 'agent:home', name: 'Trips' },
    { id: 'f2', owner: 'project:site', name: 'Drafts' },
  ]);
  await page.goto('/sessions');
  await page.getByRole('button', { name: 'Move Site chat to a folder' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('In site')).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Drafts' })).toBeVisible();
  await expect(dialog.getByRole('radio', { name: 'Trips' })).toHaveCount(0);
});

test('a move that fails after the folder was made is asked again without making it twice', async ({ page }) => {
  const sent = await portal(page, [chat('s1', 'Site chat', '/w/site', 5)], [], { failFirstMove: true });
  await page.goto('/sessions');
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Move Site chat to a folder' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Folder name').fill('Drafts');
  await dialog.getByRole('button', { name: 'Create' }).click();
  // The folder is made, the move into it refused: the error is shown and the dialog stays.
  await expect(dialog.getByRole('alert')).toContainText('the move did not take');
  // Asked again: the folder made is the one asked for, not another made beside it.
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect.poll(() => sent.filter((s) => s.method === 'POST' && s.path === '/api/chat-folders').length).toBe(1);
  await expect.poll(() => sent.filter((s) => s.method === 'PATCH').map((s) => s.body)).toEqual([{ folder: 'f1' }, { folder: 'f1' }]);
  await expect(dialog).toHaveCount(0);
});

test('the chat opened in a folder of a shut folder is shown, its folder opened with it', async ({ page }) => {
  await portal(page, [chat('s1', 'Site chat', '/w/site', 5, { folder: 'f1' })], [{ id: 'f1', owner: 'project:site', name: 'Drafts' }]);
  await page.goto('/s/s1');
  const side = sidebar(page);
  // The project is shut in the sidebar by default; the folder of the chat opens with it, or the chat is not drawn at all.
  await expect(side.getByRole('group', { name: 'Drafts' }).getByText('Site chat')).toBeVisible();
});
