import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { inProcessHome, runToEnd } from "./server-harness.mjs";

/**
 * Opening the database while another process writes to it, as `npm run reset-password` may beside a portal that starts.
 */
inProcessHome("pithagoras-db-open-");
const { dbFile } = await import("../dist/schema-version.js");
const DB = new URL("../dist/db.js", import.meta.url).href;

test("opening the database waits for another process's write, and does not fail for it", async () => {
  const script = (code) => ["--input-type=module", "-e", code];
  const made = await runToEnd(script(`const { getDb } = await import(${JSON.stringify(DB)}); getDb().close();`), process.env);
  assert.equal(made.code, 0, made.err);

  // Loaded first: on a slow machine it would take longer than the write is held.
  const { getDb } = await import(DB);
  // Holds a write for a second, then commits it.
  const writer = spawn(process.execPath, script(`
    import Database from "better-sqlite3";
    const d = new Database(${JSON.stringify(dbFile())});
    d.exec("BEGIN IMMEDIATE; INSERT INTO settings (key, value) VALUES ('written', 'beside')");
    console.log("writing");
    setTimeout(() => d.exec("COMMIT"), 1000);
  `), { stdio: ["ignore", "pipe", "inherit"], cwd: new URL("..", import.meta.url) });
  const ended = once(writer, "exit");
  await once(writer.stdout, "data");
  assert.equal(getDb().prepare("SELECT value FROM settings WHERE key = 'written'").get()?.value, "beside");
  getDb().close();
  assert.equal((await ended)[0], 0, "the other write went through as well");
});
