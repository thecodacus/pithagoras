import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { EventEmitter, once } from 'node:events';
import { realpathSync } from 'node:fs';
import express from 'express';
import media from '../src/server.ts';
import { listModels, parseModelList } from '../src/server/image-models.ts';
import { folderFiles } from '../../../core/server/src/folder-files.ts';
import { scratch } from '../../../tests/helpers.mts';

/**
 * The models an image endpoint lists, for the model menus: what the route answers, which key goes with the ask, and
 * what is said when the endpoint cannot be asked. The endpoint is a stand-in that answers `/models` and keeps every
 * request it gets.
 */

const KEY = 'sk-test-0123456789';

/** The Media server half over a stand-in portal, its routes at `base`. */
async function start(data: string) {
  const life = new EventEmitter();
  const router = express.Router();
  const stop = media({
    extension: 'pithagoras-media',
    log: () => {},
    dataDir: () => data,
    handoffs: { take: () => undefined, done: () => {} },
    tools: { offer: () => {} },
    router,
    http: { json: express.json, raw: express.raw, text: express.text },
    files: folderFiles,
    chats: {
      get: () => undefined,
      on: () => {},
      extend: () => {},
      reload: async () => ({ reloaded: 0, waiting: 0 }),
    },
    folders: { on: () => {} },
  } as any) as () => void;
  const app = express().use('/api/x/pithagoras-media', router);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/x/pithagoras-media`;
  return {
    base,
    stop: async () => {
      stop();
      server.close();
      await once(server, 'close');
    },
  };
}

interface Seen { method?: string; url?: string; auth?: string }
/** An image endpoint that answers `/models` with `models` (or `status`), and keeps every request it gets. */
async function fakeEndpoint(models: unknown, status = 200): Promise<{ origin: string; seen: Seen[]; close: () => void }> {
  const seen: Seen[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(models));
  });
  // A listen that fails is refused, not left to leave the test waiting on a server that never answers.
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, seen, close: () => server.close() };
}

const get = async (url: string) => {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
};
const post = async (url: string, body: unknown) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('listModels asks at {base}/models, whatever the address ends with', async () => {
  const endpoint = await fakeEndpoint({ data: [{ id: 'm' }] });
  try {
    assert.deepEqual(await listModels(`${endpoint.origin}/v1`, ''), ['m']);
    assert.deepEqual(await listModels(`${endpoint.origin}/v1/`, ''), ['m']);
    assert.deepEqual(await listModels(`${endpoint.origin}/v1/models`, ''), ['m']);
    // A saved address may already end with an image route, as it was saved with; the models are at the base's.
    assert.deepEqual(await listModels(`${endpoint.origin}/v1/images/generations`, ''), ['m']);
    assert.deepEqual(await listModels(`${endpoint.origin}/v1/images/edits`, ''), ['m']);
    assert.deepEqual(endpoint.seen.map((s) => [s.method, s.url]), [
      ['GET', '/v1/models'],
      ['GET', '/v1/models'],
      ['GET', '/v1/models'],
      ['GET', '/v1/models'],
      ['GET', '/v1/models'],
    ]);
  } finally {
    endpoint.close();
  }
});

test('parseModelList: the OpenAI shape, a plain list, deduped and sorted; anything else is no list', () => {
  assert.deepEqual(parseModelList({ data: [{ id: 'flux' }, { id: 'sdxl' }] }), ['flux', 'sdxl']);
  assert.deepEqual(parseModelList({ data: [{ id: 'b' }, { id: 'a' }, { id: 'b' }] }), ['a', 'b']);
  assert.deepEqual(parseModelList(['b', 'a']), ['a', 'b']);
  assert.deepEqual(parseModelList({ data: [{ id: 'flux' }, 'sdxl', { id: 42 }, null, {}] }), ['flux', 'sdxl']);
  assert.deepEqual(parseModelList({}), []);
  assert.deepEqual(parseModelList(null), []);
  assert.deepEqual(parseModelList('nonsense'), []);
});

test('the route lists the models of the saved endpoint, with the key it was given for', async () => {
  const data = realpathSync(scratch('media-models-'));
  const half = await start(data);
  // The endpoint is made inside the try: if it cannot listen, the Media server is still stopped.
  const endpoints: { close: () => void }[] = [];
  try {
    const endpoint = await fakeEndpoint({ data: [{ id: 'flux' }, { id: 'sdxl' }] });
    endpoints.push(endpoint);
    await post(`${half.base}/settings/images/providers`, { baseUrl: `${endpoint.origin}/v1`, apiKey: KEY });
    const { status, body } = await get(`${half.base}/settings/images/models?kind=generate`);
    assert.equal(status, 200);
    assert.deepEqual(body, { models: ['flux', 'sdxl'] });
    assert.equal(endpoint.seen.length, 1);
    assert.equal(endpoint.seen[0].method, 'GET');
    assert.equal(endpoint.seen[0].url, '/v1/models');
    assert.equal(endpoint.seen[0].auth, `Bearer ${KEY}`);
  } finally {
    for (const endpoint of endpoints) endpoint.close();
    await half.stop();
  }
});

test('the route asks of an address typed but not saved, and gives the key only to the address it was given for', async () => {
  const data = realpathSync(scratch('media-models-'));
  const half = await start(data);
  // Each endpoint is registered for closing as it starts, inside the try: one that fails to start leaves nothing
  // listening behind.
  const endpoints: { close: () => void }[] = [];
  try {
    const saved = await fakeEndpoint({ data: [{ id: 'saved' }] });
    endpoints.push(saved);
    const other = await fakeEndpoint({ data: [{ id: 'other' }] });
    endpoints.push(other);
    await post(`${half.base}/settings/images/providers`, { baseUrl: `${saved.origin}/v1`, apiKey: KEY });
    // The typed address is the saved one's origin: the key goes along.
    let asked = await get(`${half.base}/settings/images/models?kind=generate&baseUrl=${encodeURIComponent(`${saved.origin}/v1`)}`);
    assert.deepEqual(asked.body, { models: ['saved'] });
    assert.equal(saved.seen.at(-1).auth, `Bearer ${KEY}`);
    // The typed address is another origin: no key goes along.
    asked = await get(`${half.base}/settings/images/models?kind=generate&baseUrl=${encodeURIComponent(`${other.origin}/v1`)}`);
    assert.deepEqual(asked.body, { models: ['other'] });
    assert.equal(other.seen.at(-1).auth, undefined);
    // An address that is not one is said, not asked.
    const bad = await get(`${half.base}/settings/images/models?kind=generate&baseUrl=not-a-url`);
    assert.equal(bad.status, 400);
  } finally {
    for (const endpoint of endpoints) endpoint.close();
    await half.stop();
  }
});

test('the route asks of a provider by id, with the key it was given for, and says so when there is none', async () => {
  const data = realpathSync(scratch('media-models-'));
  const half = await start(data);
  // Each endpoint is registered for closing as it starts, inside the try: one that fails to start leaves nothing
  // listening behind.
  const endpoints: { close: () => void }[] = [];
  try {
    const first = await fakeEndpoint({ data: [{ id: 'first' }] });
    endpoints.push(first);
    const second = await fakeEndpoint({ data: [{ id: 'second' }] });
    endpoints.push(second);
    const a = await post(`${half.base}/settings/images/providers`, { baseUrl: `${first.origin}/v1`, apiKey: KEY });
    const b = await post(`${half.base}/settings/images/providers`, { baseUrl: `${second.origin}/v1` });
    const idA = a.body.images.providers[0].id as string;
    const idB = b.body.images.providers[1].id as string;
    // The provider that is not active is asked, with no key: it was given none.
    const asked = await get(`${half.base}/settings/images/models?providerId=${idB}`);
    assert.deepEqual(asked.body, { models: ['second'] });
    assert.equal(second.seen.at(-1).auth, undefined);
    // The active one is asked when no provider is named.
    const active = await get(`${half.base}/settings/images/models`);
    assert.deepEqual(active.body, { models: ['first'] });
    assert.equal(first.seen.at(-1).auth, `Bearer ${KEY}`);
    // A provider that is not set up is said, not asked.
    const none = await get(`${half.base}/settings/images/models?providerId=not-there`);
    assert.equal(none.status, 404);
  } finally {
    for (const endpoint of endpoints) endpoint.close();
    await half.stop();
  }
});

test('the route says what is wrong when there is no address, or the endpoint cannot be asked', async () => {
  const data = realpathSync(scratch('media-models-'));
  const half = await start(data);
  // The endpoint is made inside the try: if it cannot listen, the Media server is still stopped.
  const endpoints: { close: () => void }[] = [];
  try {
    const endpoint = await fakeEndpoint({ error: { message: 'no such route' } }, 404);
    endpoints.push(endpoint);
    // Nothing saved: said, not asked.
    const none = await get(`${half.base}/settings/images/models?kind=generate`);
    assert.equal(none.status, 400);
    // An endpoint that answers 404: said with what it answered.
    await post(`${half.base}/settings/images/providers`, { baseUrl: `${endpoint.origin}/v1` });
    const failed = await get(`${half.base}/settings/images/models?kind=generate`);
    assert.equal(failed.status, 502);
    assert.match((failed.body as { error: string }).error, /404/);
    assert.match((failed.body as { error: string }).error, /no such route/);
  } finally {
    for (const endpoint of endpoints) endpoint.close();
    await half.stop();
  }
});
