import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { freePort, inProcessHome, serverEnv, startServer } from "./server-harness.mjs";

/**
 * The chat folders: the person's own to gather the chats of one agent's home or
 * one project in, for tidiness only. A chat keeps the workspace it was made in;
 * the folder is where the sidebar lists it. Folders travel with the places
 * (`/api/projects?bare=1`), and a chat may only be gathered in a folder of the
 * agent or project it works in — a child is moved with its chat.
 */
const home = inProcessHome("pithagoras-chat-folders-");
const { createSession, getDb } = await import("../dist/db.js");
const workspace = process.env.WORKSPACE_ROOT;
// A project to gather chats in, and a chat of the workspace root itself: one with no owner, listed under Elsewhere.
const site = path.join(workspace, "site");
mkdirSync(site, { recursive: true });
createSession({ id: "elsewhere", title: "Loose", workspace, executor: "host" });

let base;
let firstAgent;
let altAgent;
before(async () => {
  ({ base } = await startServer(serverEnv(home, await freePort())));
  firstAgent = ((await (await fetch(`${base}/api/projects?bare=1`)).json()).agents)[0].id;
  altAgent = (await call("POST", "/api/agents", { name: "Alt" })).body.id;
});
test.after(() => getDb().close());

const call = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  return { status: res.status, body: await res.json() };
};

/** A chat started in an agent's home, or in a project, as the portal starts them. */
const newChat = async (where) => (await call("POST", where === undefined ? "/api/agent/sessions" : "/api/sessions", where === undefined ? { title: "Chat" } : { workspace: where, title: "Chat" })).body;

/** Make a folder of an owner, as the web's move dialog does. */
const newFolder = async (owner, name) => {
  const made = await call("POST", "/api/chat-folders", { owner, name });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  return made.body;
};

/** The folder a chat is gathered in now, as the chat list shows it. */
const folderOf = async (id) => ((await call("GET", "/api/sessions")).body.sessions.find((s) => s.id === id) ?? {}).folder;

const move = (id, folder) => call("PATCH", `/api/sessions/${id}`, { folder });

test("the folders come with the places, and hold what the person made", async () => {
  assert.deepEqual((await call("GET", "/api/projects?bare=1")).body.folders, []);
  const [trips, drafts] = [await newFolder(`agent:${firstAgent}`, "Trips"), await newFolder("project:site", "Drafts")];
  const places = (await call("GET", "/api/projects?bare=1")).body;
  assert.deepEqual(places.folders, [drafts, trips].sort((a, b) => a.name.localeCompare(b.name)));
  assert.equal(places.projects.some((p) => p.name === "site"), true);
});

test("a folder's name is asked of the owner's folders alone, whatever its case", async () => {
  const made = await newFolder(`agent:${firstAgent}`, "Names trips");
  const same = await call("POST", "/api/chat-folders", { owner: `agent:${firstAgent}`, name: "  nAmEs tRiPs " });
  assert.equal(same.status, 400);
  assert.match(same.body.error, /already/i);
  const other = await newFolder(`agent:${altAgent}`, "Names trips");
  assert.notEqual(other.id, made.id);
});

test("a folder without a name, one too long, or one whose owner is no more is refused", async () => {
  for (const [body, why] of [
    [{ owner: `agent:${firstAgent}`, name: "   " }, "no name"],
    [{ owner: `agent:${firstAgent}`, name: "x".repeat(81) }, "too long"],
    [{ owner: "agent:nope", name: "Trips" }, "no such agent"],
    [{ owner: "project:gone", name: "Trips" }, "no such project"],
    [{ owner: "nonsense", name: "Trips" }, "not an owner"],
  ]) {
    const res = await call("POST", "/api/chat-folders", body);
    assert.equal(res.status, 400, `${why}: ${JSON.stringify(res.body)}`);
  }
});

test("a folder is renamed for its owner, a name its owner has taken refused", async () => {
  const [one, two] = [await newFolder(`agent:${altAgent}`, "Renames trips"), await newFolder(`agent:${altAgent}`, "Old")];
  const taken = await call("PATCH", `/api/chat-folders/${one.id}`, { name: "rEnAmEs tRiPs" });
  assert.equal(taken.status, 400);
  const renamed = await call("PATCH", `/api/chat-folders/${two.id}`, { name: "  Old name  " });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.name, "Old name");
  assert.equal(renamed.body.owner, `agent:${altAgent}`);
});

test("a folder gone leaves its chats where no folder is, as the list shows them", async () => {
  const chat = await newChat();
  const [trips, old] = [await newFolder(`agent:${firstAgent}`, "Gone trips"), await newFolder(`agent:${firstAgent}`, "Gone old")];
  assert.equal((await move(chat.id, trips.id)).status, 200);
  const gone = await call("DELETE", `/api/chat-folders/${old.id}`);
  assert.equal(gone.status, 200);
  assert.deepEqual(gone.body, { ok: true });
  assert.equal((await call("DELETE", `/api/chat-folders/${old.id}`)).status, 404);
  // A chat gathered in a folder that is gone is listed where no folder is.
  assert.equal(await folderOf(chat.id), trips.id);
  await call("DELETE", `/api/chat-folders/${trips.id}`);
  assert.equal(await folderOf(chat.id), null, "the folder it was in is gone, so the chat names none");
});

test("a chat is gathered in a folder of its own home, and out of one again", async () => {
  const chat = await newChat();
  const trips = await newFolder(`agent:${firstAgent}`, "Move trips");
  const drafts = await newFolder("project:site", "Move drafts");
  assert.equal((await move(chat.id, trips.id)).status, 200);
  assert.equal(await folderOf(chat.id), trips.id);
  // A folder of another home: the folders sort the chats of one place, they do not move a chat to another.
  const cross = await move(chat.id, drafts.id);
  assert.equal(cross.status, 400);
  assert.match(cross.body.error, /agent or project/i);
  assert.equal(await folderOf(chat.id), trips.id, "the refusal leaves the chat where it was");
  // Out of the folder again: where the chats that were never moved are.
  assert.equal((await move(chat.id, null)).status, 200);
  assert.equal(await folderOf(chat.id), null);
  // A folder that is no id, and one that is no folder: refused before anything changes.
  assert.equal((await move(chat.id, 42)).status, 400);
  assert.equal((await move(chat.id, "nope")).status, 404);
});

test("a chat of a project is gathered in the project's folders, not an agent's", async () => {
  const chat = await newChat(site);
  const trips = await newFolder(`agent:${firstAgent}`, "Site trips");
  const drafts = await newFolder("project:site", "Site drafts");
  assert.equal((await move(chat.id, trips.id)).status, 400);
  assert.equal((await move(chat.id, drafts.id)).status, 200);
  assert.equal(await folderOf(chat.id), drafts.id);
});

test("a chat nowhere is no home's chat, and takes no folder", async () => {
  const trips = await newFolder(`agent:${firstAgent}`, "Loose trips");
  const res = await move("elsewhere", trips.id);
  assert.equal(res.status, 400);
  assert.match(res.body.error, /agent or project/i);
  // Out of a folder it never was in: nothing to change, and no error.
  assert.equal((await move("elsewhere", null)).status, 200);
  assert.equal(await folderOf("elsewhere"), null);
});

test("a child is gathered with its chat, and moving the child alone leaves the chat", async () => {
  const chat = await newChat();
  createSession({ id: "kid", title: "A part of it", workspace: chat.workspace, executor: "host", parent_id: chat.id, listed: 1, creator: "helper" });
  const trips = await newFolder(`agent:${firstAgent}`, "Kid trips");
  assert.equal((await move(chat.id, trips.id)).status, 200);
  assert.equal(await folderOf("kid"), trips.id, "the child is listed under the folder its chat was moved to");
  // The web offers no move on a child's own row; a move of it takes nothing else, its chat kept.
  assert.equal((await move("kid", null)).status, 200);
  assert.equal(await folderOf("kid"), null);
  assert.equal(await folderOf(chat.id), trips.id, "the chat is gathered where it was, whatever a child does");
});

test("a chat that is no chat is unknown", async () => {
  assert.equal((await move("nope", null)).status, 404);
});