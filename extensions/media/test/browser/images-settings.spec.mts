import { type Locator, type Page } from '@playwright/test';
import { test, expect, mockPortal, reply } from '../../../../tests/browser/portal-mock';

test.use({ installed: ['extensions/media'] });

/** One image provider as the server keeps it: the list entry the page is told of, never a key. */
interface Provider {
  id: string;
  name: string;
  baseUrl: string;
  keySet: boolean;
  generate: { enabled: boolean; model: string; size: string };
  edit: { enabled: boolean; model: string; multiple: boolean; maxSize: string };
  sdExtras: boolean;
  models: string[];
  hiddenModels: string[];
}

/**
 * A portal with image providers, as the server keeps them: a list, the active one, and the flat copy of the active
 * provider the page is told of. The first provider added is the active one; removing the active one moves it to the
 * first that is left. A provider that makes or changes pictures needs an address, as the server holds it.
 */
async function portal(page: Page, { listed = [] as string[], waiting = 1 } = {}) {
  const sent: { path: string; method: string; body: any }[] = [];
  let providers: Provider[] = [];
  let activeId: string | null = null;
  let timeoutSeconds = 300;
  let seq = 0;

  const active = () => providers.find((p) => p.id === activeId);
  const ready = (p?: Provider) => !!p?.generate.enabled && p.baseUrl !== '';
  const editReady = (p?: Provider) => !!p?.edit.enabled && p.baseUrl !== '';
  const multiple = (p?: Provider) => editReady(p) && !!p?.edit.multiple;
  /** The endpoint edits go to, as the server's editProvider picks it: the one in use where it changes pictures, else the first that does. */
  const editing = () => (editReady(active()) ? active() : providers.find(editReady));
  /** The tools' availability, to say whether a change reloads the chats, as the server's withImageReload does. */
  const tools = () => [ready(active()), editReady(editing()), multiple(editing())];

  /** The flat copy of the active provider and of the one edits go to, as the page is told it, and the list beside. */
  const feature = () => {
    const a = active();
    const e = editing() ?? a;
    const base = {
      enabled: false, baseUrl: '', model: '', size: '', keySet: false,
      editEnabled: false, editBaseUrl: '', editModel: '', editMultiple: false, editMaxSize: '', editKeySet: false,
      timeoutSeconds, sdExtras: false, editSdExtras: false, models: [], hiddenModels: [], editModels: [], editHiddenModels: [], ready: false, editReady: false,
      providers, activeId, editId: editing()?.id ?? null,
    };
    if (!a || !e) return base;
    return {
      ...base,
      enabled: a.generate.enabled, baseUrl: a.baseUrl, model: a.generate.model, size: a.generate.size, keySet: a.keySet,
      editEnabled: e.edit.enabled, editBaseUrl: e.baseUrl, editModel: e.edit.model, editMultiple: e.edit.multiple,
      editMaxSize: e.edit.maxSize, editKeySet: e.keySet, sdExtras: a.sdExtras, editSdExtras: e.sdExtras, models: a.models, hiddenModels: a.hiddenModels, editModels: e.models, editHiddenModels: e.hiddenModels,
      ready: ready(a), editReady: editReady(editing()),
    };
  };

  const clone = (p: Provider): Provider => JSON.parse(JSON.stringify(p));
  const apply = (p: Provider, patch: any) => {
    if (patch.name !== undefined) p.name = patch.name;
    if (patch.baseUrl !== undefined) p.baseUrl = patch.baseUrl;
    if (patch.apiKey !== undefined) p.keySet = patch.apiKey !== '';
    if (patch.generateEnabled !== undefined) p.generate.enabled = patch.generateEnabled;
    if (patch.generateModel !== undefined) p.generate.model = patch.generateModel;
    if (patch.generateSize !== undefined) p.generate.size = patch.generateSize;
    if (patch.editEnabled !== undefined) p.edit.enabled = patch.editEnabled;
    if (patch.editModel !== undefined) p.edit.model = patch.editModel;
    if (patch.editMultiple !== undefined) p.edit.multiple = patch.editMultiple;
    if (patch.editMaxSize !== undefined) p.edit.maxSize = patch.editMaxSize;
    if (patch.sdExtras !== undefined) p.sdExtras = patch.sdExtras;
    if (patch.models !== undefined) p.models = patch.models;
    if (patch.hiddenModels !== undefined) p.hiddenModels = patch.hiddenModels;
  };
  /** The answer a provider route gives: whether the tools changed, and the reload that follows. */
  const answer = (before: boolean[]) => {
    const after = tools();
    const changed = before[0] !== after[0] || before[1] !== after[1] || before[2] !== after[2];
    return { images: feature(), changed, reloaded: changed ? 1 : 0, waiting: changed ? waiting : 0 };
  };

  await mockPortal(page, async ({ path: p, method, json }) => {
    // Settings lists the extension as the portal has it installed.
    if (p === '/api/extensions') return { settingsPath: '/a/settings.json', extensions: [{ spec: 'extensions/media', name: 'pithagoras-media', version: '0.1.0', settings: [] }] };
    // As the server half says it: pictures can be made or changed.
    if (p === '/api/x/pithagoras-media/state') return { images: { enabled: ready(active()) || editReady(editing()) }, videos: { enabled: false } };
    // The page has the video model beside the image model: here it is not set up.
    if (p === '/api/x/pithagoras-media/settings/videos' && method === 'GET') return { videos: { enabled: false, backend: 'sdcpp', backends: [{ id: 'sdcpp', label: 'stable-diffusion.cpp' }], baseUrl: '', model: '', size: '', frames: null, fps: null, keySet: false, timeoutSeconds: 1800, storageLimitMb: 0, ready: false } };
    if (p === '/api/x/pithagoras-media/settings/images' && method === 'GET') return { images: feature() };
    // The model menus ask the endpoint for its models; here it lists `listed`, none by default.
    if (p === '/api/x/pithagoras-media/settings/images/models' && method === 'GET') return { models: listed };
    if (p === '/api/x/pithagoras-media/settings/images/providers' && method === 'POST') {
      const patch = json();
      sent.push({ path: p, method, body: patch });
      const before = tools();
      const provider: Provider = { id: `p${++seq}`, name: '', baseUrl: '', keySet: false, generate: { enabled: false, model: '', size: '' }, edit: { enabled: false, model: '', multiple: false, maxSize: '' }, sdExtras: false, models: [], hiddenModels: [] };
      apply(provider, patch);
      providers.push(provider);
      if (!activeId) activeId = provider.id;
      return answer(before);
    }
    const m = p.match(/^\/api\/x\/pithagoras-media\/settings\/images\/providers\/([^/]+)$/);
    if (m && method === 'PATCH') {
      const patch = json();
      sent.push({ path: p, method, body: patch });
      const idx = providers.findIndex((x) => x.id === m[1]);
      if (idx === -1) return reply(404, { error: 'That image endpoint is not set up' });
      const before = tools();
      const next = clone(providers[idx]);
      apply(next, patch);
      // A provider that makes or changes pictures needs an address, as the server holds it.
      if ((next.generate.enabled || next.edit.enabled) && next.baseUrl === '') return reply(400, { error: 'Set the address of the image endpoint before switching it on' });
      providers[idx] = next;
      return answer(before);
    }
    if (m && method === 'DELETE') {
      sent.push({ path: p, method, body: undefined });
      const before = tools();
      providers = providers.filter((x) => x.id !== m[1]);
      if (activeId === m[1]) activeId = providers[0]?.id ?? null;
      return answer(before);
    }
    if (p === '/api/x/pithagoras-media/settings/images/active' && method === 'PUT') {
      const body = json();
      sent.push({ path: p, method, body });
      const before = tools();
      activeId = body.id;
      return answer(before);
    }
    if (p === '/api/x/pithagoras-media/settings/images' && method === 'PUT') {
      const patch = json();
      sent.push({ path: p, method, body: patch });
      // null takes a saved limit away: the default again.
      if (patch.timeoutSeconds === null) timeoutSeconds = 300;
      else if (typeof patch.timeoutSeconds === 'number') timeoutSeconds = patch.timeoutSeconds;
      return { images: feature(), changed: false, reloaded: 0, waiting: 0 };
    }
  }, { settings: true });
  return { sent };
}

const addons = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
/** The image model's half of Media's page in Settings: the video model's has fields of the same names. */
const imagePanel = (page: Page) => addons(page).getByRole('region', { name: 'Image model' });
/** A provider's group (its DetailsGroup), opened if it is closed. Each provider is a `details` of its own. */
async function openProvider(panel: Locator, index = 0) {
  const group = panel.locator('details').nth(index);
  if (!(await group.evaluate((el: HTMLDetailsElement) => el.open))) await group.locator('summary').click();
  await expect(group).toHaveAttribute('open', '');
  return group;
}
/** Sets a model the way the picker takes one the endpoint does not list: the plus adds it by name. */
async function addModelByName(scope: Locator, name: string) {
  await scope.getByRole('button', { name: 'Add a model by name' }).click();
  await scope.getByLabel("The model's name").fill(name);
  await scope.getByRole('button', { name: 'Add', exact: true }).click();
}

test('escape over an endpoint that was typed but not saved asks first, and over one that was saved does not', async ({ page }) => {
  await portal(page);
  const ask = page.getByRole('alertdialog', { name: 'Discard your changes?' });
  await page.goto('/settings/x/pithagoras-media');
  // Nothing typed: Escape closes the page at once.
  await expect(imagePanel(page).getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(addons(page)).toBeHidden();

  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(group.getByLabel('API address')).toHaveValue('https://images.example.com/v1');
  // Saved: Escape closes the page without asking.
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(addons(page)).toBeHidden();
});

test('a provider is added with its key sent once, the switch turns making on, and the key is never shown again', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await expect(imagePanel(page).getByText('No image endpoint is set up. Add one to make and change pictures.')).toBeVisible();
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('Name').fill('My endpoint');
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByLabel('API key').fill('sk-test-123');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  expect(sent.at(-1)!.body).toEqual({ name: 'My endpoint', baseUrl: 'https://images.example.com/v1', generateModel: '', generateSize: '', editModel: '', apiKey: 'sk-test-123' });
  // The page is told only that a key is set: the field is empty and says so.
  await expect(group.getByLabel('API key')).toHaveValue('');
  await expect(group.getByLabel('API key')).toHaveAttribute('placeholder', 'saved — type to replace');

  const makeSwitch = group.getByRole('switch', { name: 'Make pictures', exact: true });
  await expect(makeSwitch).toHaveAttribute('aria-checked', 'false');
  await makeSwitch.click();
  await expect(makeSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByText('On: pictures are made on the Media page and by the agent.')).toBeVisible();
  await expect(imagePanel(page).getByText(/one busy chat has it from its next step/)).toBeVisible();
  expect(sent.at(-1)!.body).toEqual({ generateEnabled: true });
  // The key was sent once, in the save.
  expect(sent.filter((s) => s.body && s.body.apiKey !== undefined)).toHaveLength(1);

  // Changing only the name keeps the key: it is not sent again. (Exact: the model menu's 'Add a model by name' also carries the word name.)
  await group.getByLabel('Name', { exact: true }).fill('My endpoint 2');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  expect(sent.at(-1)!.body).toEqual({ name: 'My endpoint 2', baseUrl: 'https://images.example.com/v1', generateModel: '', generateSize: '', editModel: '' });

  await group.getByRole('button', { name: 'Remove the saved key' }).click();
  await expect(group.getByLabel('API key')).toHaveAttribute('placeholder', 'none needed for a local server');
  expect(sent.at(-1)!.body).toEqual({ apiKey: '' });
});

test('where the endpoint in use only makes pictures, the section says which endpoint changes them', async ({ page }) => {
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  const panel = imagePanel(page);
  await panel.getByRole('button', { name: 'Add image endpoint' }).click();
  const maker = await openProvider(panel);
  await maker.getByLabel('Name').fill('Maker');
  await maker.getByLabel('API address').fill('https://make.example.com/v1');
  await maker.getByRole('button', { name: 'Save', exact: true }).click();
  await maker.getByRole('switch', { name: 'Make pictures', exact: true }).click();
  await expect(panel.getByText('Pictures are made by')).toHaveCount(0);

  await panel.getByRole('button', { name: 'Add image endpoint' }).click();
  const editor = await openProvider(panel, 1);
  await editor.getByLabel('Name').fill('Editor');
  await editor.getByLabel('API address').fill('https://edit.example.com/v1');
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  // Saving an endpoint that is not the one in use closes its group, as it is not the one that opens by itself.
  await expect(editor.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  const saved = await openProvider(panel, 1);
  await saved.getByRole('switch', { name: 'Change pictures', exact: true }).click();
  await expect(panel.getByText('Pictures are made by Maker and changed by Editor.')).toBeVisible();

  // The one in use changes pictures itself: edits go to it, and nothing is said.
  await maker.getByRole('switch', { name: 'Change pictures', exact: true }).click();
  await expect(panel.getByText('Pictures are made by')).toHaveCount(0);
});

test('the Media page is in the sidebar while image generation is on, and the switch moves it at once', async ({ page }) => {
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  const entry = page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'Media' });
  await expect(entry).toHaveCount(0);
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  // An address is not enough: the tool is still off.
  await expect(entry).toHaveCount(0);
  await group.getByRole('switch', { name: 'Make pictures', exact: true }).click();
  await expect(entry).toHaveCount(1);
  await group.getByRole('switch', { name: 'Make pictures', exact: true }).click();
  await expect(entry).toHaveCount(0);
});

test('the time limit of a picture is a field of its own: whole seconds from 30 to 3600, saved on blur, emptied is the default', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  const field = imagePanel(page).getByLabel('Time limit (seconds)');
  await expect(field).toHaveValue('300');

  // Out of bounds: nothing to save, and the field says it is not a limit.
  await field.fill('10');
  await field.evaluate((el: HTMLInputElement) => el.blur());
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  expect(sent.filter((s) => s.method === 'PUT' && s.path.endsWith('/settings/images'))).toHaveLength(0);
  await field.fill('600s');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill('900');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await field.evaluate((el: HTMLInputElement) => el.blur());
  await expect.poll(() => sent.some((s) => s.method === 'PUT' && s.path.endsWith('/settings/images'))).toBe(true);
  expect(sent.at(-1)!.body).toEqual({ timeoutSeconds: 900 });
  await expect(field).toHaveValue('900');

  // Empty is the default, which is what the placeholder says: a saved limit is taken away, not stored as 300.
  await field.fill('');
  await field.evaluate((el: HTMLInputElement) => el.blur());
  await expect.poll(() => sent.at(-1)!.body).toEqual({ timeoutSeconds: null });
  await expect(field).toHaveValue('300');
});

test('changing pictures is a provider\'s own switch: it needs an address, and brings its model, size and the several-pictures switch', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();

  const editSwitch = group.getByRole('switch', { name: 'Change pictures', exact: true });
  await expect(editSwitch).toHaveAttribute('aria-checked', 'false');
  await expect(group.getByText('Off: no pictures are changed or used as references.')).toBeVisible();
  await editSwitch.click();
  await expect(editSwitch).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByText('On: pictures are changed, and used as references for new ones, on the Media page and by the agent.')).toBeVisible();
  await expect(imagePanel(page).getByText(/one busy chat has it from its next step/)).toBeVisible();
  expect(sent.at(-1)!.body).toEqual({ editEnabled: true });
  // The editing model and the maximum size are there once changing is on; making is its own switch, still off.
  await expect(group.getByLabel('Maximum picture size')).toBeVisible();
  await expect(group.getByRole('switch', { name: 'Make pictures', exact: true })).toHaveAttribute('aria-checked', 'false');

  // Several pictures per edit is a switch of its own that says what the tool takes.
  const several = group.getByRole('switch', { name: 'Several pictures per edit' });
  await expect(several).toHaveAttribute('aria-checked', 'false');
  await expect(group.getByText('Off: an edit takes one picture.')).toBeVisible();
  await several.click();
  await expect(several).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByText('On: an edit takes up to eight pictures.')).toBeVisible();
  expect(sent.at(-1)!.body).toEqual({ editMultiple: true });
  await several.click();
  // The switch is waited for before what it sent is read: the send is recorded before the answer flips it, so the
  // assertion below cannot run against the send of the first click.
  await expect(several).toHaveAttribute('aria-checked', 'false');
  await expect(sent.at(-1)!.body).toEqual({ editMultiple: false });
});

test('the maximum picture size is sent only when changed, and refuses what is no size', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await group.getByRole('switch', { name: 'Change pictures', exact: true }).click();
  const field = group.getByLabel('Maximum picture size');
  const save = group.getByRole('button', { name: 'Save', exact: true });
  await expect(field).toHaveAttribute('placeholder', '2048x2048');

  // A side of zero is no limit at all, so it is refused as well.
  await field.fill('00x00');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(save).toBeDisabled();
  await field.fill('huge');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill(' 2048x1024 ');
  await expect(field).toHaveAttribute('aria-invalid', 'false');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeHidden();
  expect(sent.at(-1)!.body).toEqual({ name: '', baseUrl: 'https://images.example.com/v1', generateModel: '', generateSize: '', editModel: '', editMaxSize: '2048x1024' });
  await expect(field).toHaveValue('2048x1024');

  // Emptied, the limit is taken away: it is sent as empty, not kept.
  await field.fill('');
  await save.click();
  await expect(save).toBeHidden();
  expect(sent.at(-1)!.body).toEqual({ name: '', baseUrl: 'https://images.example.com/v1', generateModel: '', generateSize: '', editModel: '', editMaxSize: '' });
});

test('Stable Diffusion extra settings is a switch of its own, off by default, that says plainly what it does', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  const sd = group.getByRole('switch', { name: 'Stable Diffusion extra settings' });
  await expect(sd).toHaveAttribute('aria-checked', 'false');
  await expect(group.getByText('Off: the Media page shows only the settings of the OpenAI image format.')).toBeVisible();
  // It is a setting of the endpoint, not of a tool: nothing reloads.
  await sd.click();
  await expect(sd).toHaveAttribute('aria-checked', 'true');
  await expect(group.getByText('On: the Media page shows stable-diffusion.cpp settings under Advanced.')).toBeVisible();
  expect(sent.at(-1)!.body).toEqual({ sdExtras: true });
  await expect(imagePanel(page).getByText(/one busy chat has it from its next step/)).toHaveCount(0);
  await sd.click();
  await expect(sd).toHaveAttribute('aria-checked', 'false');
  expect(sent.at(-1)!.body).toEqual({ sdExtras: false });
});

test('the model lists are kept: added by name at once, and removed, renamed, hidden and shown from the manage panel', async ({ page }) => {
  const { sent } = await portal(page, { listed: ['listed-model'] });
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  // The model menu is there once making is on.
  await group.getByRole('switch', { name: 'Make pictures', exact: true }).click();
  await expect(group.getByRole('switch', { name: 'Make pictures', exact: true })).toHaveAttribute('aria-checked', 'true');
  // Added by name: kept at once, so the Media page has it even before anything of the form is saved.
  await addModelByName(group, 'image-model');
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: ['image-model'] });
  // The manage panel says what every menu knows: what was added, what the endpoint lists.
  await group.getByRole('button', { name: 'Manage the models' }).click();
  await expect(group.getByText('Added by name')).toBeVisible();
  await expect(group.getByText('Listed by the endpoint')).toBeVisible();
  // A listed model is kept out of the menus, and comes back with a show.
  await group.getByRole('button', { name: 'Keep listed-model out of the menus' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ hiddenModels: ['listed-model'] });
  await expect(group.getByText('Hidden')).toBeVisible();
  await group.getByRole('button', { name: 'Bring listed-model back into the menus' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ hiddenModels: [] });
  // An added model is renamed, and the choice follows it.
  await group.getByRole('button', { name: 'Give image-model another name' }).click();
  await group.getByLabel("The model's new name").fill('renamed-model');
  await group.getByRole('button', { name: 'Rename' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: ['renamed-model'] });
  // And removed.
  await group.getByRole('button', { name: 'Remove renamed-model' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: [] });
});

test('renaming or removing a model that is the saved default fixes the default with it, so a discard cannot bring back a name that is gone', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const group = await openProvider(imagePanel(page));
  await group.getByLabel('API address').fill('https://images.example.com/v1');
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  await group.getByRole('switch', { name: 'Make pictures', exact: true }).click();
  await expect(group.getByRole('switch', { name: 'Make pictures', exact: true })).toHaveAttribute('aria-checked', 'true');
  // 'old' is added by name, chosen in the form that is open with it, and saved as the default with it.
  await addModelByName(group, 'old');
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: ['old'] });
  await group.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  expect(sent.at(-1)!.body).toMatchObject({ generateModel: 'old' });
  const model = group.getByRole('combobox', { name: 'Model', exact: true });
  await expect(model).toContainText('old');
  // Renaming fixes the saved default with the list: a discard keeps the name that is there, not the one gone.
  await group.getByRole('button', { name: 'Manage the models' }).click();
  await group.getByRole('button', { name: 'Give old another name' }).click();
  await group.getByLabel("The model's new name").fill('new-model');
  await group.getByRole('button', { name: 'Rename' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: ['new-model'], generateModel: 'new-model' });
  await group.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(group.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  await expect(model).toContainText('new-model');
  // And it is kept past a reload, as the endpoint's saved default. With an endpoint set up the section starts
  // closed, as it does for a user coming back; it is opened the way a user opens it.
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Image model' }).click();
  const reloaded = await openProvider(imagePanel(page));
  await expect(reloaded.getByRole('combobox', { name: 'Model', exact: true })).toContainText('new-model');
  // Removing the default takes it to none, with the list.
  await reloaded.getByRole('button', { name: 'Manage the models' }).click();
  await reloaded.getByRole('button', { name: 'Remove new-model' }).click();
  await expect.poll(() => sent.at(-1)?.body).toEqual({ models: [], generateModel: '' });
  await reloaded.getByRole('button', { name: 'Discard', exact: true }).click();
  await expect(reloaded.getByRole('combobox', { name: 'Model', exact: true })).toContainText("The endpoint's own");
});

test('a second endpoint can be added, made the one in use, and the first removed', async ({ page }) => {
  const { sent } = await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const first = await openProvider(imagePanel(page));
  await first.getByLabel('Name').fill('First');
  await first.getByLabel('API address').fill('https://first.example.com/v1');
  await first.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(first.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  // The first added is the one in use.
  await expect(first).toContainText('In use');

  await imagePanel(page).getByRole('button', { name: 'Add image endpoint' }).click();
  const second = await openProvider(imagePanel(page), 1);
  await second.getByLabel('Name').fill('Second');
  await second.getByLabel('API address').fill('https://second.example.com/v1');
  await second.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(second.getByRole('button', { name: 'Save', exact: true })).toBeHidden();
  // The second is added but not in use. A saved endpoint that is neither in use nor edited folds away, so open it again.
  const secondGroup = await openProvider(imagePanel(page), 1);
  await expect(secondGroup.getByRole('button', { name: 'Use this endpoint' })).toBeVisible();
  await expect(first).toContainText('In use');
  await secondGroup.getByRole('button', { name: 'Use this endpoint' }).click();
  await expect(secondGroup).toContainText('In use');
  expect(sent.at(-1)!.body).toEqual({ id: 'p2' });
  // The first is no longer in use and folds away; open it to see it can be made the one in use again.
  const firstGroup = await openProvider(imagePanel(page), 0);
  await expect(firstGroup.getByRole('button', { name: 'Use this endpoint' })).toBeVisible();

  // Removing asks first: a cancel keeps the endpoint as it is.
  await secondGroup.getByRole('button', { name: 'Remove this endpoint' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Remove this image endpoint?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(secondGroup.getByRole('button', { name: 'Remove this endpoint' })).toBeVisible();
  expect(sent.some((r) => r.method === 'DELETE')).toBe(false);
  // The confirmation takes it away, and removing the one in use moves it to the first that is left.
  await secondGroup.getByRole('button', { name: 'Remove this endpoint' }).click();
  await ask.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(firstGroup).toContainText('In use');
  expect(sent.at(-1)!.method).toBe('DELETE');
});

test("Media's page in Settings holds the image settings and no switch for the tools themselves", async ({ page }) => {
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  const here = addons(page);
  const panel = imagePanel(page);
  await expect(panel.getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
  // The switches are the feature's, and say so: which chat's agent gets a tool is for the tool lists, in the extension's group.
  await expect(here.getByText(/Which chats' agents get the tools is set in the tool lists \(Settings → Agent → Tools\), in the pithagoras-media group/)).toBeVisible();
  await expect(here.getByText('Picture tools', { exact: true })).toHaveCount(0);
  for (const name of ['show_image', 'generate_image', 'edit_image']) await expect(here.getByRole('switch', { name: `${name} in new chats` })).toHaveCount(0);
});

test("Media's page in Settings fits a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await portal(page);
  await page.goto('/settings/x/pithagoras-media');
  await expect(imagePanel(page).getByRole('button', { name: 'Add image endpoint' })).toBeVisible();
  await expect(addons(page).getByRole('switch', { name: 'Video generation', exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  expect(await addons(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});
