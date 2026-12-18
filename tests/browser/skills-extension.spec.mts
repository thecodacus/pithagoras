import { test, expect, mockPortal } from './portal-mock';

/** Settings → Skills with a skill an extension's server half gives chats, over canned answers. */
test('a skill an extension gives is listed with that extension and opens read-only, saying it is there while the extension gives it', async ({ page }) => {
  const writes: string[] = [];
  const given = { name: 'skap', description: 'Make game assets with skap', path: '/data/extensions/skap/skills/skap/SKILL.md', scope: 'temporary', editable: false, manualOnly: false, broken: false, enabled: true, source: null, extension: '@pithagoras/skap', content: '' };
  await mockPortal(page, ({ path, method }) => {
    if (path.startsWith('/api/skills/') && method !== 'GET') writes.push(`${method} ${path}`);
    if (path === '/api/skills') return { root: '/agent/skills', skills: [given], diagnostics: [] };
  }, { settings: true });
  await page.goto('/settings/skills');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByText('Built in, from packages and extensions (1)')).toBeVisible();
  const row = dialog.getByRole('button', { name: /skap/ });
  await expect(row).toContainText('@pithagoras/skap');

  await row.click();
  await expect(dialog.getByText(/gives chats this skill, and it is listed here only while it does/)).toContainText('@pithagoras/skap');
  await expect(dialog.getByRole('textbox')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  expect(writes).toEqual([]);
});
