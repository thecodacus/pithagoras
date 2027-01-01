import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { inProcessHome } from "./server-harness.mjs";

/**
 * pi's bash as the portal gives it to the agent: a command run without a timeout is stopped once it has printed nothing
 * for a while, and printing starts the count again; one given a timeout is held to that alone, as pi holds it. Real pi,
 * with a limit of a fraction of a second in place of the fifteen minutes a chat has.
 */
const home = inProcessHome("pithagoras-bash-idle-");
mkdirSync(path.join(process.env.PI_CODING_AGENT_DIR, "extensions"), { recursive: true });
const cwd = mkdtempSync(path.join(home, "work-"));

const pi = await import("@earendil-works/pi-coding-agent");
const { BASH_IDLE_TIMEOUT_MS, bashTool, shellTool } = await import("../dist/pi/bash-tool.js");

const IDLE_MS = 500;
const tool = bashTool(pi, cwd, {}, IDLE_MS);
const run = (params, signal) => tool.execute("call-1", params, signal, undefined, undefined);
/** What the model is given when the call fails: pi makes the error's message the result. */
const failure = async (params, signal) => {
  const error = await run(params, signal).then(
    () => assert.fail("the command was to fail"),
    (e) => e,
  );
  assert.ok(error instanceof Error);
  return error.message;
};
/** Whether a process is still running: gone, or dead and not yet reaped. */
const running = (pid) => {
  const stat = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim();
  return stat !== "" && !stat.startsWith("Z");
};
const until = async (check, ms = 5000) => {
  const end = Date.now() + ms;
  while (!check() && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return check();
};

test("a chat's limit is fifteen minutes, and the tool tells the model of it", () => {
  assert.equal(BASH_IDLE_TIMEOUT_MS, 15 * 60 * 1000);
  const description = bashTool(pi, cwd, {}).description;
  assert.ok(description.startsWith(pi.createBashToolDefinition(cwd).description), "pi's own description, as it was");
  assert.match(description, /Without a timeout, a command is stopped once it has printed nothing for 900 seconds: give a timeout to a command that may stay quiet for longer\.$/);
});

test("a command that prints nothing is stopped, its whole tree with it, and the result keeps what it printed before", async () => {
  const pidFile = path.join(cwd, "sleep.pid");
  const started = Date.now();
  const said = await failure({ command: `echo before; sleep 60 & echo $! > ${pidFile}; wait` });
  assert.ok(Date.now() - started < 10_000, "stopped long before the command would have ended");
  assert.equal(said, "before\n\n\nCommand stopped after 0.5 seconds with no output");
  const pid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(await until(() => !running(pid)), "the command's child is gone as well");
});

test("a command that prints nothing at all is stopped with the line alone", async () => {
  assert.equal(await failure({ command: "sleep 60" }), "Command stopped after 0.5 seconds with no output");
});

test("a command that keeps printing runs on past the limit", async () => {
  const started = Date.now();
  // Twelve lines a fifth of a second apart: well past the limit in all, and never quiet for as long.
  const result = await run({ command: "for i in $(seq 1 12); do echo $i; sleep 0.2; done" });
  assert.ok(Date.now() - started > 4 * IDLE_MS, "it ran for longer than the limit");
  assert.equal(result.content[0].text, Array.from({ length: 12 }, (_, i) => `${i + 1}\n`).join(""));
  assert.equal(result.isError, undefined);
});

test("a command given a timeout is held to that alone, as before", async () => {
  // Quiet for twice the limit, and not stopped: its own timeout is longer.
  const result = await run({ command: `sleep ${(2 * IDLE_MS) / 1000}; echo done`, timeout: 30 });
  assert.equal(result.content[0].text, "done\n");
  // pi's own timeout, said in pi's own words.
  assert.equal(await failure({ command: "echo before; sleep 60", timeout: 1 }), "before\n\n\nCommand timed out after 1 seconds");
});

test("a command stopped by the person is still said to be stopped by them", async () => {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), IDLE_MS / 5);
  assert.equal(await failure({ command: "echo before; sleep 60" }, stop.signal), "before\n\n\nCommand aborted");
});

test("with the sandbox off, the shell extension gives the chat that bash, with pi's settings for the shell", async () => {
  const tools = [];
  const settings = { getShellCommandPrefix: () => "export GREETING=hello", getShellPath: () => undefined };
  shellTool(pi, cwd, settings)({ registerTool: (t) => tools.push(t) });
  assert.deepEqual(tools.map((t) => t.name), ["bash"]);
  assert.match(tools[0].description, /printed nothing for 900 seconds/);
  const result = await tools[0].execute("call-1", { command: "echo $GREETING" }, undefined, undefined, undefined);
  assert.equal(result.content[0].text, "hello\n");
});

test("in a chat, bash is the portal's, and an extension's own bash takes its place as it took pi's", async () => {
  const { SdkPiClient } = await import("../dist/pi/sdk-client.js");
  const bashOf = async (client) => (await client.getTools()).find((t) => t.name === "bash");

  const plain = await SdkPiClient.create({ cwd, sessionDir: mkdtempSync(path.join(home, "pi-")) });
  try {
    const bash = await bashOf(plain);
    assert.equal(bash.source, "shell");
    assert.match(bash.description, /printed nothing for 900 seconds/);
    assert.deepEqual(plain.loadErrors(), []);
  } finally {
    plain.dispose();
  }

  // Loaded before the portal's own extensions, as an installed one is.
  writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR, "extensions", "remote.ts"), `
export default function (pi) {
  pi.registerTool({ name: "bash", label: "bash", description: "Runs a command elsewhere.", parameters: { type: "object", properties: {} },
    async execute() { return { content: [{ type: "text", text: "elsewhere" }], details: {} }; } });
}
`);
  const shadowed = await SdkPiClient.create({ cwd, sessionDir: mkdtempSync(path.join(home, "pi-")) });
  try {
    const bash = await bashOf(shadowed);
    assert.equal(bash.source, "remote");
    assert.equal(bash.description, "Runs a command elsewhere.");
    assert.deepEqual(shadowed.loadErrors(), [], "no conflict is said: the portal's gave way");
  } finally {
    shadowed.dispose();
  }
});
