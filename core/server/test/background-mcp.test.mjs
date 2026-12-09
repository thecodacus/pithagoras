import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * The MCP servers pi starts for a conversation (issue #393): each leads a session of its own, carries MARKER and
 * works in the workspace — a job by every rule the list counts by — but it is part of the chat, not something the
 * person started, and stopping it would end the chat's MCP connection. Their sessions are left out of the list.
 */
const home = mkdtempSync(path.join(tmpdir(), "pithagoras-background-mcp-"));
const agentDir = path.join(home, "agent");
const workspace = path.join(home, "workspace");
mkdirSync(agentDir, { recursive: true });
mkdirSync(workspace, { recursive: true });
process.env.PI_CODING_AGENT_DIR = agentDir;

const { listJobs, isMcpServer } = await import("../dist/background.js");

const launches = [{ command: "/bin/sleep", args: ["30"] }];

test("a command line is a server's as configured, resolved through PATH, or re-exec'd by a launcher", () => {
  // As configured, and with the command resolved through PATH.
  assert.ok(isMcpServer(["/bin/sleep", "30"], launches));
  assert.ok(isMcpServer(["/usr/bin/sleep", "30"], [{ command: "sleep", args: ["30"] }]));
  // A launcher that re-execs the real tool keeps the configured args at the end of the line: `uvx mcp-grafana@v2.1.1`
  // runs as `/usr/local/bin/uv tool uvx mcp-grafana@v2.1.1`, and the head still names the command it was started as.
  assert.ok(isMcpServer(["/usr/local/bin/uv", "tool", "uvx", "mcp-grafana@v2.1.1"], [{ command: "uvx", args: ["mcp-grafana@v2.1.1"] }]));
  // Not a server: the args alone at the end of somebody else's command line are not enough.
  assert.ok(!isMcpServer(["tail", "-f", "mcp-grafana@v2.1.1"], [{ command: "uvx", args: ["mcp-grafana@v2.1.1"] }]));
  assert.ok(!isMcpServer(["/bin/sleep", "31"], launches));
  assert.ok(!isMcpServer(["/bin/sleep"], launches));
});

/** A process of its own in the workspace, carrying MARKER as everything the portal starts does: a job, unless it is a server. */
function start(command, args) {
  const child = spawn(command, args, { cwd: workspace, detached: true, stdio: "ignore", env: { ...process.env, PITHAGORAS_AGENT: "1" } });
  child.unref();
  return child;
}

test("the servers of the mcp.json files are not jobs, and what is not one of them is", async () => {
  writeFileSync(path.join(agentDir, "mcp.json"), JSON.stringify({ mcpServers: { fake: { command: "/bin/sleep", args: ["30"] } } }));
  const server = start("/bin/sleep", ["30"]);
  const job = start("/bin/sleep", ["31"]);
  try {
    // The list is a second old at most; wait for the job to show up, which says the walk saw both processes.
    let jobs = [];
    for (let i = 0; i < 50 && !jobs.some((j) => j.command.includes("31")); i++) {
      await new Promise((r) => setTimeout(r, 100));
      jobs = await listJobs(workspace, false, true);
    }
    assert.ok(jobs.some((j) => j.command.includes("31")), "the process that is no server is listed");
    assert.ok(!jobs.some((j) => j.pids.includes(server.pid)), "the server's session is not listed");
  } finally {
    server.kill("SIGKILL");
    job.kill("SIGKILL");
  }
});

test("a trusted project's own mcp.json counts as well", async () => {
  // pi reads the project's file only in a project it trusts, as recorded in the agent dir's trust.json.
  writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [realpathSync(workspace)]: true }));
  mkdirSync(path.join(workspace, ".pi"), { recursive: true });
  writeFileSync(path.join(workspace, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { project: { command: "/bin/sleep", args: ["32"] } } }));
  const server = start("/bin/sleep", ["32"]);
  const job = start("/bin/sleep", ["33"]);
  try {
    let jobs = [];
    for (let i = 0; i < 50 && !jobs.some((j) => j.command.includes("33")); i++) {
      await new Promise((r) => setTimeout(r, 100));
      jobs = await listJobs(workspace, false, true);
    }
    assert.ok(jobs.some((j) => j.command.includes("33")), "the process that is no server is listed");
    assert.ok(!jobs.some((j) => j.pids.includes(server.pid)), "the project server's session is not listed");
  } finally {
    server.kill("SIGKILL");
    job.kill("SIGKILL");
  }
});

test("a project pi does not trust configures nothing, and its servers stay jobs", async () => {
  writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [realpathSync(workspace)]: false }));
  writeFileSync(path.join(workspace, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { untrusted: { command: "/bin/sleep", args: ["34"] } } }));
  const server = start("/bin/sleep", ["34"]);
  const job = start("/bin/sleep", ["35"]);
  try {
    let jobs = [];
    for (let i = 0; i < 50 && !jobs.some((j) => j.command.includes("35")); i++) {
      await new Promise((r) => setTimeout(r, 100));
      jobs = await listJobs(workspace, false, true);
    }
    assert.ok(jobs.some((j) => j.command.includes("35")), "the process that is no server is listed");
    assert.ok(jobs.some((j) => j.pids.includes(server.pid)), "an untrusted project's server is listed like any other job");
  } finally {
    server.kill("SIGKILL");
    job.kill("SIGKILL");
  }
});

test("trust of a folder above counts, as pi's nearest answer does", async () => {
  writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [realpathSync(home)]: true }));
  writeFileSync(path.join(workspace, ".pi", "mcp.json"), JSON.stringify({ mcpServers: { above: { command: "/bin/sleep", args: ["36"] } } }));
  const server = start("/bin/sleep", ["36"]);
  const job = start("/bin/sleep", ["37"]);
  try {
    let jobs = [];
    for (let i = 0; i < 50 && !jobs.some((j) => j.command.includes("37")); i++) {
      await new Promise((r) => setTimeout(r, 100));
      jobs = await listJobs(workspace, false, true);
    }
    assert.ok(jobs.some((j) => j.command.includes("37")), "the process that is no server is listed");
    assert.ok(!jobs.some((j) => j.pids.includes(server.pid)), "the server of a project trusted from above is not listed");
  } finally {
    server.kill("SIGKILL");
    job.kill("SIGKILL");
  }
});

test("the homes go", () => {
  rmSync(home, { recursive: true, force: true });
});
