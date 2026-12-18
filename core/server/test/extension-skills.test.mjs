import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import express from "express";
import { inProcessHome } from "./server-harness.mjs";

/**
 * The skills the extensions' server halves give chats (pi's `resources_discover`, from a factory of `chats.extend`), on
 * the Skills page: listed as each half gives them now, read-only, with the extension that gives them. One half in the
 * portal's process and one in a process of its own, each giving a skill while a file of its says it may, as skap gives
 * its skill while its runtime is there.
 */
const home = inProcessHome("pithagoras-extension-skills-");
const host = await import("../dist/extension-host.js");
const { skillsRouter } = await import("../dist/api/skills.js");
host.setLimits(10_000, 1_000, { hang: 3_000 });

const skill = (name) => `---\nname: ${name}\ndescription: "Use it when the tests say so"\n---\n\n# ${name}\n`;
const put = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};

let revs = 0;
/**
 * A server half whose factory gives `skills/` of its folder while `usable` is there, and gives a mode's chats alone
 * `mode-skills/` (as the Creator extension gives its own).
 */
function giver(name, skillName, { isolated }) {
  const dir = path.join(home, "halves", name);
  put(path.join(dir, "skills", skillName, "SKILL.md"), skill(skillName));
  put(path.join(dir, "mode-skills", `${skillName}-in-a-mode`, "SKILL.md"), skill(`${skillName}-in-a-mode`));
  put(path.join(dir, "usable"), "");
  put(path.join(dir, "server.js"), `
import { existsSync } from "node:fs";
export default async function (portal) {
  const MODE = portal.modes.provide({ id: "m", label: "M", description: "Gives a skill of its own." });
  portal.chats.on("started", (id) => portal.log("started " + id));
  portal.chats.on("stopped", (id) => portal.log("stopped " + id));
  portal.chats.extend((pi, chat) => {
    if (existsSync(${JSON.stringify(path.join(dir, "usable"))})) pi.on("resources_discover", () => ({ skillPaths: [${JSON.stringify(path.join(dir, "skills"))}] }));
    if (chat.mode === MODE) pi.on("resources_discover", () => ({ skillPaths: [${JSON.stringify(path.join(dir, "mode-skills"))}] }));
  });
}
`);
  return { half: { name, version: "1.0.0", file: path.join(dir, "server.js"), rev: `r${++revs}`, ...(isolated ? { isolated: true } : {}) }, usable: path.join(dir, "usable") };
}

const inPortal = giver("@example/in-portal", "given-here", { isolated: false });
const ownProcess = giver("@example/own-process", "given-there", { isolated: true });
await host.syncServerHalves([inPortal.half, ownProcess.half]);

const app = express();
app.use(express.json());
app.use("/api", skillsRouter());
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
after(async () => {
  server.closeAllConnections();
  server.close();
  await host.stopServerHalves();
});
const base = `http://127.0.0.1:${server.address().port}`;
const list = async () => {
  const res = await fetch(`${base}/api/skills`);
  assert.equal(res.status, 200);
  return (await res.json()).skills;
};
const byName = async () => Object.fromEntries((await list()).map((s) => [s.name, s]));
const send = (url, method, body) =>
  fetch(base + url, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

test("a skill a server half gives chats is listed, read-only, with the extension that gives it", async () => {
  const skills = await byName();
  for (const [name, extension] of [["given-here", "@example/in-portal"], ["given-there", "@example/own-process"]]) {
    assert.ok(skills[name], `${name} is not listed`);
    assert.equal(skills[name].extension, extension);
    assert.equal(skills[name].editable, false);
    assert.equal(skills[name].content, "", "an extension's skill is not handed out to be edited");
    assert.equal(skills[name].enabled, true);
  }
});

test("it is not changed or deleted from here", async () => {
  const file = path.join(home, "halves", "@example/in-portal", "skills", "given-here", "SKILL.md");
  assert.equal((await send("/api/skills/given-here", "PUT", { content: skill("given-here") + "changed\n" })).status, 400);
  assert.equal((await send("/api/skills/given-here", "DELETE")).status, 400);
  assert.equal(existsSync(file), true);
});

test("a skill a server half gives only the chats of a mode is not listed: the page is what every chat is given", async () => {
  const names = (await list()).map((s) => s.name);
  assert.equal(names.includes("given-here-in-a-mode"), false);
  assert.equal(names.includes("given-there-in-a-mode"), false);
});

test("two looks at once each have the skill of a half in a process of its own", async () => {
  const looks = await Promise.all([list(), list(), list()]);
  for (const skills of looks) assert.ok(skills.some((s) => s.name === "given-there"));
});

test("looking tells none of the halves of a chat", () => {
  for (const name of ["@example/in-portal", "@example/own-process"]) {
    const lines = host.serverHalfStatus(name).lines.map((line) => line.text);
    assert.deepEqual(lines.filter((line) => /started|stopped/.test(line)), [], `${name} heard of a chat`);
  }
});

test("a skill a server half stops giving is gone, and is back once it gives it again", async () => {
  rmSync(inPortal.usable);
  rmSync(ownProcess.usable);
  let names = (await list()).map((s) => s.name);
  assert.equal(names.includes("given-here"), false);
  assert.equal(names.includes("given-there"), false);

  writeFileSync(ownProcess.usable, "");
  names = (await list()).map((s) => s.name);
  assert.equal(names.includes("given-here"), false);
  assert.equal(names.includes("given-there"), true);
});
