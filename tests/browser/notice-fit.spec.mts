import { type Locator, type Page } from '@playwright/test';
import { test, expect, mockPortal } from './portal-mock';
import { DEFAULT_ORB } from '../../core/server/src/orb-style';

/**
 * A notice above the page must not put the page's bottom out of reach (#390): with the update notice shown, the
 * Projects, Sessions and Agents pages scroll to their end and the last card is fully inside the viewport.
 */
const commit = (sha: string, subject: string) => ({ sha: sha.padEnd(40, '0'), subject, date: '2026-10-12T09:00:00+02:00' });
const updateStatus = {
  kind: 'git', boot: 'boot-a', branch: 'main', current: commit('aaa1111', 'Where the checkout is'),
  notice: { count: 2, target: commit('bbb2222', 'Where main is'), since: '2026-10-12T08:00:00Z' }, rebuild: false, run: null,
};

/** The notice, and not the page's own "Loading…", which is a status too while it is there. */
const updateNotice = (page: Page) => page.getByRole('status').filter({ hasNotText: 'Loading…' });

/** Scrolls `scroller` to its end — again as the page draws — until `last` is fully inside the viewport. */
async function scrollToEnd(page: Page, scroller: Locator, last: Locator) {
  const size = page.viewportSize()!;
  await expect(last).toBeAttached();
  await expect
    .poll(
      async () => {
        await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
        // Only once the scroller really is at its end: a card measured mid-scroll or mid-draw says nothing.
        const atEnd = await scroller.evaluate((el) => el.scrollTop >= el.scrollHeight - el.clientHeight - 1);
        if (!atEnd) return false;
        const box = await last.boundingBox();
        return !!box && box.y >= 0 && box.y + box.height <= size.height + 0.5;
      },
      { message: 'the last card is fully inside the viewport after scrolling to the end' },
    )
    .toBe(true);
}

test('with the update notice shown, the Projects page scrolls to its last project', async ({ page }) => {
  const projects = Array.from({ length: 15 }, (_, i) => ({
    name: `project-${String(i).padStart(2, '0')}`, path: `/w/project-${i}`, isGit: true, hasInstructions: false, hasTools: false, sessions: i, lastActive: null,
  }));
  await mockPortal(page, ({ path }) => {
    if (path === '/api/update') return updateStatus;
    if (path === '/api/projects') return { root: '/w', home: '/h', agents: [], projects };
  });
  await page.goto('/projects');
  await expect(updateNotice(page)).toContainText('2 new commits on main, update available');
  const scroller = page.locator('main .scroll-steady');
  await scrollToEnd(page, scroller, scroller.locator('li').filter({ hasText: 'project-14' }));
});

test('with the update notice shown, the Sessions page scrolls to its last chat', async ({ page }) => {
  const at = new Date().toISOString();
  const sessions = Array.from({ length: 25 }, (_, i) => ({
    id: `s${i}`, title: `Chat ${String(i).padStart(2, '0')}`, workspace: `/w/site`, status: 'idle', kind: 'task',
    pinned: false, updated_at: at, created_at: at, provider: null, model: null, thinking_level: null,
  }));
  await mockPortal(page, ({ path }) => {
    if (path === '/api/update') return updateStatus;
    if (path === '/api/sessions') return { sessions, executor: 'host' };
  });
  await page.goto('/sessions');
  await expect(updateNotice(page)).toContainText('2 new commits on main, update available');
  const scroller = page.locator('.sessions-list');
  await scrollToEnd(page, scroller, scroller.getByRole('listitem').filter({ hasText: 'Chat 24' }));
});

test('with the update notice shown, the Agents page scrolls to its last agent', async ({ page }) => {
  const agents = [
    { id: 'home', name: 'Nova', home: '/a/home', first: true, initialised: true, chats: 3, channels: [], orb: DEFAULT_ORB, voice: '', unread: 0 },
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `a${i}`, name: `Agent ${String(i).padStart(2, '0')}`, home: `/a/a${i}`, first: false, initialised: true,
      chats: 1, channels: [], orb: DEFAULT_ORB, voice: '', unread: 0,
    })),
  ];
  await mockPortal(page, ({ path }) => {
    if (path === '/api/update') return updateStatus;
    if (path === '/api/agents') return { agents };
  });
  await page.goto('/agents');
  await expect(updateNotice(page)).toContainText('2 new commits on main, update available');
  const scroller = page.locator('main .scroll-steady');
  await scrollToEnd(page, scroller, scroller.locator('li').filter({ hasText: 'Agent 11' }));
});