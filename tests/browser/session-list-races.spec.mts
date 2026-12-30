import { type Page, type Route } from '@playwright/test';
import { test, expect, mockPortal, reply, DONE } from './portal-mock';

const at = '2026-01-01T00:00:00.000Z';
const chat = (title: string) => ({
  id: 'a', title, workspace: '/w/site', status: 'idle', kind: 'task', pinned: false,
  updated_at: at, created_at: at, provider: null, model: null, thinking_level: null,
});
const HOME = '/data/agent';

type Phase = 'initial' | 'hold' | 'fail';
const state = () => ({ phase: 'initial' as Phase, held: [] as Route[] });

async function portal(page: Page, current: ReturnType<typeof state>) {
  await mockPortal(page, ({ path, method, route, json }) => {
    if (path === '/api/sessions' && method === 'GET') {
      if (current.phase === 'initial') return { sessions: [chat('Before')], executor: 'host' };
      if (current.phase === 'hold') {
        current.held.push(route);
        return DONE;
      }
      return reply(502, { error: 'list refresh failed' });
    }
    if (path === '/api/sessions/a' && method === 'PATCH') return { ...chat('Before'), ...json() };
    if (path === '/api/projects') return { root: '/w', home: HOME, projects: [] };
    return undefined;
  }, { settings: true });
}

async function poll(page: Page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

test('an older list success can fill in after a newer poll fails', async ({ page }) => {
  const current = state();
  await portal(page, current);
  await page.goto('/sessions');
  await page.waitForLoadState('networkidle');
  const main = page.getByRole('main');
  await expect(main.getByText('Before', { exact: true })).toBeVisible();

  current.phase = 'hold';
  await poll(page);
  await expect.poll(() => current.held.length).toBeGreaterThan(0);
  current.phase = 'fail';
  const failed = page.waitForResponse((r) => r.url().endsWith('/api/sessions') && r.status() === 502);
  await poll(page);
  await failed;

  for (const route of current.held.splice(0)) {
    await route.fulfill({ json: { sessions: [chat('Older success')], executor: 'host' } });
  }
  await expect(main.getByText('Older success', { exact: true })).toBeVisible();
  await expect(main.getByText('Before', { exact: true })).toHaveCount(0);
});

test('a response from before a rename cannot undo the saved title', async ({ page }) => {
  const current = state();
  await portal(page, current);
  await page.goto('/sessions');
  await page.waitForLoadState('networkidle');
  const main = page.getByRole('main');
  await expect(main.getByText('Before', { exact: true })).toBeVisible();

  current.phase = 'hold';
  await poll(page);
  await expect.poll(() => current.held.length).toBeGreaterThan(0);
  current.phase = 'fail';
  await main.getByRole('button', { name: 'Rename Before' }).click();
  const field = page.getByLabel('Session name');
  await field.fill('After');
  const failed = page.waitForResponse((r) => r.url().endsWith('/api/sessions') && r.status() === 502);
  await field.press('Enter');
  await failed;
  await expect(main.getByText('After', { exact: true })).toBeVisible();

  for (const route of current.held.splice(0)) {
    await route.fulfill({ json: { sessions: [chat('Before')], executor: 'host' } });
  }
  await expect(main.getByText('After', { exact: true })).toBeVisible();
  await expect(main.getByText('Before', { exact: true })).toHaveCount(0);
});
