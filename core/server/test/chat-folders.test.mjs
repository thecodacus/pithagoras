import { test, before } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync } from "node:fs";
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
const { createSession, folderOwnerOf, getDb } = await import("../dist/db.js");
const { newChildChat } = await import("../dist/child-chats.js");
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
  await newFolder(`agent:${altAgent}`, "Taken");
  // Its own name in another case is its own: the folder being renamed is no rival of itself.
  const same = await call("PATCH", `/api/chat-folders/${one.id}`, { name: "rEnAmEs tRiPs" });
  assert.equal(same.status, 200);
  // A name another of the owner's folders has taken, in whatever case, is refused.
  const taken = await call("PATCH", `/api/chat-folders/${two.id}`, { name: "tAkEn" });
  assert.equal(taken.status, 400);
  assert.match(taken.body.error, /already/i);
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

test("the folder owner is the deepest place that holds the chat, as the web gathers it", async () => {
  // An agent's home made inside a project's folder: the chats of it are the agent's, not the project's.
  const nested = path.join(workspace, "site", "home");
  mkdirSync(path.join(nested, "docs"), { recursive: true });
  // A project whose folder is an agent's home: the home is not listed as a project.
  const asHome = path.join(workspace, "a");
  mkdirSync(path.join(asHome, "sub"), { recursive: true });
  const saved = process.env.AGENT_HOME;
  try {
    process.env.AGENT_HOME = nested;
    assert.equal(folderOwnerOf(path.join(nested, "docs")), "agent:home");
    process.env.AGENT_HOME = asHome;
    assert.equal(folderOwnerOf(path.join(asHome, "sub")), "agent:home");
    // Where no home holds the chat the project does, and the root neither.
    assert.equal(folderOwnerOf(site), "project:site");
    assert.equal(folderOwnerOf(workspace), null);
  } finally {
    process.env.AGENT_HOME = saved;
  }
});

test("folder ownership follows the stored path through a link, as the web gathers it", async () => {
  const notes = path.join(workspace, "notes");
  mkdirSync(notes, { recursive: true });
  const linked = path.join(site, "linked");
  symlinkSync(notes, linked, "dir");
  assert.equal(folderOwnerOf(linked), "project:site");
  const chat = await newChat(linked);
  const drafts = await newFolder("project:site", "Linked drafts");
  assert.equal((await move(chat.id, drafts.id)).status, 200);
  assert.equal(await folderOf(chat.id), drafts.id);
});

test("a refused folder leaves the title and the pin as they were", async () => {
  const chat = await newChat();
  const drafts = await newFolder("project:site", "Whole drafts");
  const patch = await call("PATCH", `/api/sessions/${chat.id}`, { title: "Renamed", pinned: true, folder: drafts.id });
  assert.equal(patch.status, 400);
  const after = (await call("GET", "/api/sessions")).body.sessions.find((s) => s.id === chat.id);
  assert.equal(after.title, "Chat");
  assert.equal(after.pinned, false);
  assert.equal(after.folder, null);
});

test("a move changes only where the chat is listed, not when it last worked", async () => {
  const chat = await newChat();
  getDb().prepare("UPDATE sessions SET updated_at = '2020-01-01 00:00:00' WHERE id = ?").run(chat.id);
  const trips = await newFolder(`agent:${firstAgent}`, "Bump trips");
  assert.equal((await move(chat.id, trips.id)).status, 200);
  const after = (await call("GET", "/api/sessions")).body.sessions.find((s) => s.id === chat.id);
  assert.equal(after.updated_at, "2020-01-01 00:00:00");
  assert.equal(after.folder, trips.id);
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

test("a child made after its chat moved inherits the folder", async () => {
  const chat = await newChat();
  const trips = await newFolder(`agent:${firstAgent}`, "Later kid trips");
  assert.equal((await move(chat.id, trips.id)).status, 200);
  const kid = newChildChat({ parent: chat.id, title: "Made after the move" }, "helper");
  assert.equal(kid.folder, trips.id);
  assert.equal(await folderOf(kid.id), trips.id);
});

test("a chat that is no chat is unknown", async () => {
  assert.equal((await move("nope", null)).status, 404);
});
