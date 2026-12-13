import { type Page } from '@playwright/test';
import { test, expect, mockPortal } from '../../../../tests/browser/portal-mock';

test.use({ installed: ['extensions/media'] });

/**
 * Media's page in Settings: one page for the image model and the video model, over a portal where the image model has
 * the `providers` it is given. The image model's own settings are tested in images-settings.spec.mts; here the page
 * around them is: that Media is one tab, that each model is a section of its own, and that the sections open and shut.
 */
async function portal(page: Page, { providers = [] as any[], activeId = null as string | null } = {}) {
  const active = providers.find((p: any) => p.id === activeId);
  const changes = (p: any) => !!p?.edit.enabled && p.baseUrl !== '';
  // The endpoint edits go to, as the server picks it: the one in use where it changes pictures, else the first that does.
  const editing = changes(active) ? active : (providers.find(changes) ?? active);
  const images = {
    enabled: !!active?.generate.enabled, baseUrl: active?.baseUrl ?? '', model: active?.generate.model ?? '', size: active?.generate.size ?? '', keySet: active?.keySet ?? false,
    editEnabled: !!editing?.edit.enabled, editBaseUrl: editing?.baseUrl ?? '', editModel: editing?.edit.model ?? '', editMultiple: !!editing?.edit.multiple, editMaxSize: editing?.edit.maxSize ?? '', editKeySet: editing?.keySet ?? false,
    timeoutSeconds: 300, sdExtras: active?.sdExtras ?? false, editSdExtras: editing?.sdExtras ?? false, models: active?.models ?? [], hiddenModels: active?.hiddenModels ?? [], editModels: editing?.models ?? [], editHiddenModels: editing?.hiddenModels ?? [],
    ready: !!active?.generate.enabled && active.baseUrl !== '', editReady: changes(editing),
    providers, activeId, editId: changes(editing) ? editing.id : null,
  };
  const videos = { enabled: false, backend: 'sdcpp', backends: [{ id: 'sdcpp', label: 'stable-diffusion.cpp' }], baseUrl: '', model: '', size: '', frames: null, fps: null, keySet: false, timeoutSeconds: 1800, storageLimitMb: 0, ready: false };
  await mockPortal(page, async ({ path: p, method }) => {
    if (method !== 'GET') return undefined;
    // Settings lists the extension as the portal has it installed.
    if (p === '/api/extensions') return { settingsPath: '/a/settings.json', extensions: [{ spec: 'extensions/media', name: 'pithagoras-media', version: '0.1.0', settings: [] }] };
    if (p === '/api/x/pithagoras-media/state') return { images: { enabled: images.ready }, videos: { enabled: videos.ready } };
    if (p === '/api/x/pithagoras-media/settings/images') return { images };
    if (p === '/api/x/pithagoras-media/settings/videos') return { videos };
  }, { settings: true });
}

const settings = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const section = (page: Page, name: 'Image model' | 'Video model') => settings(page).getByRole('region', { name });
/** The button that opens and closes a section: its heading. */
const toggle = (page: Page, name: 'Image model' | 'Video model') => section(page, name).getByRole('button', { name: new RegExp(`^${name}`) });

test("Media is one page of Settings, listed by the extension's title and icon, with the image model and the video model as two sections", async ({ page }) => {
  await portal(page);
  await page.goto('/settings/general');
  const dialog = settings(page);
  const entry = dialog.getByRole('navigation').getByRole('button', { name: 'Media', exact: true });
  // Its title and its own mark, not the package's name.
  await expect(entry.locator('svg')).toHaveCount(1);
  await expect(dialog.getByRole('navigation').getByRole('button', { name: 'pithagoras-media' })).toHaveCount(0);
  await entry.click();
  await expect(entry).toHaveAttribute('aria-current', 'page');
  // Each model is a section of its own, and the tab has no Images or Videos beside it.
  await expect(section(page, 'Image model')).toBeVisible();
  await expect(section(page, 'Video model')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Images/ })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Videos/ })).toHaveCount(0);
  // The image model is not set up: it offers to add an endpoint. The video model is open with its address field.
  await expect(section(page, 'Image model').getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
  await expect(section(page, 'Video model').getByLabel('API address')).toBeVisible();
});

test('the image model, not set up, is open, and a click on its heading closes it to a line that says so', async ({ page }) => {
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  const image = section(page, 'Image model');
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'true');
  await expect(image.getByText('No image endpoint is set up. Add one to make and change pictures.')).toBeVisible();
  await toggle(page, 'Image model').click();
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, 'Image model')).toContainText('Not set up');
  await expect(image.getByRole('button', { name: 'Add image endpoint' })).toBeHidden();
  // The video model has not moved.
  await expect(toggle(page, 'Video model')).toHaveAttribute('aria-expanded', 'true');
  await toggle(page, 'Image model').click();
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'true');
  await expect(image.getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
});

test('the image model with an endpoint is closed to its address, and the choice to open it is kept', async ({ page }) => {
  const provider = { id: 'p1', name: '', baseUrl: 'https://images.example.com/v1', keySet: false, generate: { enabled: true, model: '', size: '' }, edit: { enabled: false, model: '', multiple: false, maxSize: '' }, sdExtras: false, models: [], hiddenModels: [] };
  await portal(page, { providers: [provider], activeId: 'p1' });
  await page.goto('/settings/x/pithagoras-media');
  // A model that is set up is closed, to the host of its address.
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, 'Image model')).toContainText('images.example.com');
  await expect(section(page, 'Image model').getByRole('button', { name: 'Add image endpoint' })).toBeHidden();
  await toggle(page, 'Image model').click();
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'true');
  await expect(section(page, 'Image model').getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
  // The choice is kept for the next visit.
  await page.reload();
  await expect(toggle(page, 'Image model')).toHaveAttribute('aria-expanded', 'true');
});

test('the Media tab fits a phone, with both sections in it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await expect(settings(page).getByRole('switch', { name: 'Video generation', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
