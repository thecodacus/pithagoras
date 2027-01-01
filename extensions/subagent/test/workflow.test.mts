import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { checkAnswer, checkMeta, checkRequest, keyOf, parseJson, PRELUDE, resultText, scriptOf, WorkflowRun, type RunDeps } from '../src/workflow.ts';
import workflowTool, { describeWorkflow, liveRuns } from '../src/workflow-tool.ts';
import { forgetRuns, KEPT_RUNS, openJournal, pruneRuns, readAll, readJournal, writeJournal, type Journal } from '../src/journal.ts';
import { settingsOf, checkChange, type Settings } from '../src/settings.ts';
import { slots } from '../src/slots.ts';

/**
 * Workflows (src/workflow.ts, src/workflow-tool.ts, src/journal.ts): a script run in pi's code-mode sandbox (the real
 * one, QuickJS) whose agents work in child chats of a stand-in for the portal's (`portal.chats`), on a stand-in for a
 * chat's event bus, as the subagent protocol is spoken on it.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 300 && !ok(); i++) await sleep(10);
  assert.ok(ok());
};

/** How a child's run plays out, by the message it is sent: its answer, and how long it takes; `hang` until stopped. */
type Play = { answer?: string; ms?: number; hang?: boolean; status?: 'error'; marked?: boolean };

function fakeChats(play: (message: string, nth: number) => Play = (m) => ({ answer: `done: ${m.split('\n')[0]}` })) {
  const chats = new Map<string, any>();
  const created: any[] = [];
  const prompts: { id: string; message: string }[] = [];
  const aborted: string[] = [];
  let n = 0;
  let running = 0;
  let most = 0;
  let asked = 0;
  const api = {
    get: (id: string) => chats.get(id) && { ...chats.get(id) },
    children: (parent: string) => [...chats.values()].filter((c) => c.parent === parent),
    create: (o: any) => {
      if (o.mode === 'custom/gone') throw new TypeError('There is no mode "custom/gone" for this child chat');
      const c = { id: `child-${++n}`, title: o.title, workspace: '/w', status: 'idle', parent: o.parent, listed: o.listed !== false };
      chats.set(c.id, c);
      created.push(o);
      return { ...c };
    },
    prompt: async (id: string, message: string, options: any = {}) => {
      if (options.steer) {
        prompts.push({ id, message: `steer: ${message}` });
        return { status: 'done', answer: '' };
      }
      prompts.push({ id, message });
      const c = chats.get(id);
      const how = play(message, asked++);
      running++;
      most = Math.max(most, running);
      try {
        const stopped = new Promise<'stopped'>((r) => (c.stop = () => r('stopped')));
        if (c.stopAsked) return { status: 'stopped', answer: '' };
        const end = how.hang ? await stopped : await Promise.race([sleep(how.ms ?? 5).then(() => 'ok' as const), stopped]);
        if (end === 'stopped') return { status: 'stopped', answer: '' };
        if (how.status === 'error') return { status: 'error', answer: '', error: 'No API key for the model' };
        return { status: 'done', answer: how.answer ?? '', ...(how.marked ? { marked: true } : {}) };
      } finally {
        running--;
      }
    },
    abort: async (id: string) => {
      aborted.push(id);
      const c = chats.get(id);
      if (!c) return;
      c.stopAsked = true;
      c.stop?.();
    },
    remove: async (id: string) => void chats.delete(id),
  };
  return { api, chats, created, prompts, aborted, most: () => most };
}

function bus() {
  const h = new Map<string, ((d: any) => void)[]>();
  const said: [string, any][] = [];
  return {
    said,
    emit: (c: string, d: any) => {
      said.push([c, d]);
      h.get(c)?.forEach((f) => f(d));
    },
    on: (c: string, f: (d: any) => void) => {
      h.set(c, [...(h.get(c) ?? []), f]);
      return () => h.set(c, (h.get(c) ?? []).filter((x) => x !== f));
    },
  };
}

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'workflows-'));
  openJournal(dir);
});
after(() => rmSync(dir, { recursive: true, force: true }));

let runs = 0;
/** A run of `script` for chat `parent`, with `limit` slots and `maxAgents`. */
function start(script: string, o: { chats?: ReturnType<typeof fakeChats>; limit?: number; maxAgents?: number; args?: unknown; reuse?: any[]; background?: boolean; events?: ReturnType<typeof bus>; parentMode?: string; name?: string; model?: { provider: string; id: string } } = {}) {
  const f = o.chats ?? fakeChats();
  f.chats.set('parent', { id: 'parent', title: 'P', workspace: '/w', status: 'running', ...(o.parentMode ? { mode: o.parentMode } : {}) });
  const events = o.events ?? bus();
  const changes: string[] = [];
  const deps: RunDeps = {
    chats: f.api as any,
    events,
    model: () => o.model,
    inheritMode: () => true,
    limit: () => o.limit ?? 1,
    changed: (run, settled) => changes.push(`${settled ? 'settled' : 'changed'} ${run.view.status}`),
  };
  const run = new WorkflowRun({ id: `wf-${++runs}`, chat: 'parent', ...('name' in o ? (o.name ? { name: o.name } : {}) : { name: 'Test' }), toolCallId: 'call-1', background: o.background ?? false, script, args: o.args, reuse: o.reuse ?? [], maxAgents: o.maxAgents ?? 20 }, deps);
  return { run, f, events, changes };
}

test('the prelude is one line, so the lines an error names are the script\'s own', () => {
  assert.ok(!PRELUDE.includes('\n'));
});

test('agent() gives each agent its task in a child chat of its own, never listed, and returns its last message as text', async () => {
  const { run, f, events } = start(`const a = await agent("Read the README", { label: "Reader" }); const b = await agent("Sum up: " + a); return [a, b];`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'done');
  assert.deepEqual(outcome.value, ['done: Read the README', 'done: Sum up: done: Read the README']);
  assert.deepEqual(f.created.map((c) => [c.parent, c.title, c.listed]), [['parent', 'Reader', false], ['parent', 'Agent 2', false]]);
  // Told that its last message is data for a script.
  assert.match(f.prompts[0].message, /^Read the README\n\n---\nYou are one agent of a workflow/);
  // Each on the subagent protocol, with the workflow's call: the chat's panel shows it.
  const starts = events.said.filter(([c]) => c === 'subagent:v1:start').map(([, d]) => d);
  assert.deepEqual(starts.map((s) => [s.id, s.label, s.toolCallId, s.chat, s.input, s.stop, s.detached]), [['child-1', 'Reader', 'call-1', 'child-1', true, true, undefined], ['child-2', 'Agent 2', 'call-1', 'child-2', true, true, undefined]]);
  assert.deepEqual(events.said.filter(([c]) => c === 'subagent:v1:end').map(([, d]) => d), [{ id: 'child-1', status: 'done' }, { id: 'child-2', status: 'done' }]);
  assert.deepEqual(run.view.agents.map((a) => [a.n, a.label, a.status, a.id]), [[1, 'Reader', 'done', 'child-1'], [2, 'Agent 2', 'done', 'child-2']]);
  assert.equal(slots.running, 0);
});

test('in the background each agent says it runs on after the call that started it', async () => {
  const { run, events } = start(`return await agent("x")`, { background: true });
  await run.finished;
  assert.equal(events.said.find(([c]) => c === 'subagent:v1:start')![1].detached, true);
});

test('parallel() runs its agents on the shared slots: one at a time with one slot, three at once with three', async () => {
  const script = `return await parallel([1, 2, 3, 4].map((i) => () => agent("task " + i)));`;
  const one = start(script, { chats: fakeChats((m) => ({ answer: m.split('\n')[0], ms: 30 })), limit: 1 });
  assert.deepEqual((await one.run.finished).value, ['task 1', 'task 2', 'task 3', 'task 4']);
  assert.equal(one.f.most(), 1);
  const three = start(script, { chats: fakeChats((m) => ({ answer: m.split('\n')[0], ms: 30 })), limit: 3 });
  await three.run.finished;
  assert.equal(three.f.most(), 3);
  assert.equal(slots.running, 0);
});

test('a thunk of parallel() that throws gives null, and the run says so', async () => {
  const { run } = start(`return await parallel([() => agent("a"), () => { throw new Error("bad input"); }]);`);
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, ['done: a', null]);
  assert.ok(run.view.log.some((l) => /parallel: task 2 failed: bad input/.test(l)));
});

test('pipeline() takes each item through its stages with no barrier: a quick item reaches its next stage while a slow one is still on its first', async () => {
  const f = fakeChats((m) => ({ answer: m.split('\n')[0], ms: m.startsWith('find slow') ? 200 : 10 }));
  const { run } = start(
    `return await pipeline(["slow", "quick"], (item) => agent("find " + item), (found, item, i) => agent("check " + found + " #" + i));`,
    { chats: f, limit: 4 },
  );
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, ['check find slow #0', 'check find quick #1']);
  const order = f.prompts.map((p) => p.message.split('\n')[0]);
  assert.ok(order.indexOf('check find quick #1') < order.indexOf('check find slow #0'), order.join(' | '));
});

test('a stage of pipeline() that throws drops that item to null and skips its other stages', async () => {
  const { run, f } = start(`return await pipeline([1, 2], (i) => { if (i === 2) throw new Error("no"); return agent("a" + i); }, (x) => agent("b " + x));`, { limit: 2 });
  assert.deepEqual((await run.finished).value, ['done: b done: a1', null]);
  assert.equal(f.prompts.length, 2);
});

test('phase() groups the agents started after it, and opts.phase one agent', async () => {
  const { run } = start(`phase("Find"); await agent("a"); await agent("b", { phase: "Check" }); phase("Write"); await agent("c"); return 1;`);
  await run.finished;
  assert.deepEqual(run.view.phases, [{ title: 'Find' }, { title: 'Check' }, { title: 'Write' }]);
  assert.deepEqual(run.view.agents.map((a) => a.phase), ['Find', 'Check', 'Write']);
});

test('export const meta lists the phases in its order before any agent starts in them; one not listed comes after them', async () => {
  const f = fakeChats((m) => ({ answer: 'ok', hang: m.startsWith('wait') }));
  const { run } = start(
    `export const meta = {
  name: "Fix until clean",
  description: "Review, fix, review again",
  phases: [{ title: "Review", detail: "find what is wrong" }, { title: "Fix" }, { title: "Review" }],
};
await agent("look", { phase: "Extra" });
await agent("wait", { phase: "Review" });
return meta.name;`,
    { chats: f },
  );
  await until(() => run.view.agents.length === 2);
  // Listed once each, in meta's order, with "Extra" after them; Fix is there with no agent yet.
  assert.deepEqual(run.view.phases, [{ title: 'Review', detail: 'find what is wrong' }, { title: 'Fix' }, { title: 'Extra' }]);
  // The call named it: meta does not rename it.
  assert.equal(run.view.name, 'Test');
  run.stop();
  assert.equal((await run.finished).status, 'stopped');
});

test('a phase gone back to gets the new agents: review, fix, review again until nothing is found', async () => {
  let reviews = 0;
  const f = fakeChats((m) => (m.startsWith('Review') ? { answer: JSON.stringify({ issues: ++reviews < 3 ? ['bug ' + reviews] : [] }) } : { answer: 'fixed' }));
  const { run } = start(
    `export const meta = { name: "Clean", phases: [{ title: "Review" }, { title: "Fix" }] };
const schema = { type: "object", required: ["issues"], properties: { issues: { type: "array", items: { type: "string" } } } };
let found = await agent("Review the code", { phase: "Review", schema });
while (found.issues.length) {
  await agent("Fix " + found.issues.join(", "), { phase: "Fix" });
  found = await agent("Review the code", { phase: "Review", schema });
}
return found;`,
    { chats: f, name: undefined },
  );
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, { issues: [] });
  assert.equal(run.view.name, 'Clean');
  assert.deepEqual(run.view.phases, [{ title: 'Review' }, { title: 'Fix' }]);
  assert.deepEqual(run.view.agents.map((a) => a.phase), ['Review', 'Fix', 'Review', 'Fix', 'Review']);
});

test('a name given again in a phase is numbered, so its agents are told apart; another phase may have it too', async () => {
  const { run } = start(`for (let i = 0; i < 3; i++) await agent("fix " + i, { label: "fix", phase: "Fix" }); await agent("look", { label: "fix", phase: "Review" }); await agent("a"); await agent("b", { label: "Agent 5" }); return 1;`);
  await run.finished;
  assert.deepEqual(run.view.agents.map((a) => `${a.phase ?? '-'}:${a.label}`), ['Fix:fix', 'Fix:fix 2', 'Fix:fix 3', 'Review:fix', '-:Agent 5', '-:Agent 5 2']);
});

test('a meta that cannot be read is left out with a line in the log, and the run goes on', async () => {
  const { run } = start(`export const meta = { phases: ["Find"] };\nawait agent("a", { phase: "Find" });\nreturn 1;`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'done');
  assert.deepEqual(run.view.phases, [{ title: 'Find' }]);
  assert.match(run.view.log[0], /^The script's meta was left out: meta\.phases is a list of \{ title, detail \}/);
});

test('meta is read where the script says it, on its own line: the lines an error names stay the script\'s own', async () => {
  assert.equal(scriptOf('  export const meta = { name: "x" };\nexport const metadata = 1;'), '  const meta = __meta.value = { name: "x" };\nexport const metadata = 1;');
  const { run } = start(`export const meta = { phases: [{ title: "A" }] };\n\nnull.x;`);
  const outcome = await run.finished;
  assert.equal(outcome.line, 3);
});

test('a script that imports says it imports nothing, as QuickJS names only the token after it', async () => {
  const { run } = start(`import { agent } from "pi";\nexport const meta = { name: "x" };\nreturn 1;`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.line, 1);
  assert.match(outcome.error!, /^SyntaxError: .+ \(a script imports nothing: args, phase, log, agent, parallel and pipeline are declared already\)$/);
});

test('checkMeta takes { name, phases: [{ title, detail }] }, each title once, and says what is wrong otherwise', () => {
  assert.deepEqual(checkMeta({ name: ' N ', phases: [{ title: ' A ', detail: ' d ' }, { title: 'B' }, { title: 'A' }], description: 'kept out' }), {
    name: 'N',
    phases: [{ title: 'A', detail: 'd' }, { title: 'B' }],
  });
  assert.deepEqual(checkMeta({}), { phases: [] });
  assert.throws(() => checkMeta([]), /meta is an object/);
  assert.throws(() => checkMeta({ name: 1 }), /meta\.name is text/);
  assert.throws(() => checkMeta({ phases: [{ title: '' }] }), /meta\.phases is a list/);
  assert.throws(() => checkMeta({ phases: [{ title: 'A', detail: 2 }] }), /meta\.phases is a list/);
});

test('log() lines are shown, the latest fifty', async () => {
  const { run } = start(`for (let i = 0; i < 60; i++) log("line " + i); log({ n: 1 }); return null;`);
  await run.finished;
  assert.equal(run.view.log.length, 50);
  assert.equal(run.view.log.at(-1), '{"n":1}');
});

test('args is what the call gave', async () => {
  const { run } = start(`return args.files.length`, { args: { files: ['a', 'b'] } });
  assert.equal((await run.finished).value, 2);
});

test('with a schema the agent is asked for JSON, and agent() gives the checked value', async () => {
  const f = fakeChats(() => ({ answer: 'Here it is:\n```json\n{"bugs": [{"file": "a.ts", "line": 3}]}\n```' }));
  const { run } = start(`return await agent("Find bugs", { schema: { type: "object", required: ["bugs"], properties: { bugs: { type: "array", items: { type: "object", required: ["file"], properties: { file: { type: "string" }, line: { type: "integer" } } } } } } });`, { chats: f });
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, { bugs: [{ file: 'a.ts', line: 3 }] });
  assert.match(f.prompts[0].message, /End with only a JSON value that matches this JSON Schema/);
});

test('an answer that does not match its schema is asked for once more, in the same chat, with what is wrong', async () => {
  const f = fakeChats((_m, nth) => ({ answer: nth === 0 ? '{"bugs": "none"}' : '{"bugs": []}' }));
  const { run } = start(`return await agent("Find bugs", { schema: { type: "object", required: ["bugs"], properties: { bugs: { type: "array" } } } });`, { chats: f });
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, { bugs: [] });
  assert.equal(f.prompts.length, 2);
  assert.equal(f.prompts[1].id, f.prompts[0].id);
  assert.match(f.prompts[1].message, /did not match the JSON Schema: \/bugs must be array/);
  assert.equal(run.view.agents[0].status, 'done');
});

test('an answer still wrong after that gives null, the agent failed and the run says why', async () => {
  const f = fakeChats(() => ({ answer: 'I could not find any.' }));
  const { run } = start(`return await agent("Find bugs", { label: "Finder", schema: { type: "object" } });`, { chats: f });
  const outcome = await run.finished;
  assert.equal(outcome.status, 'done');
  assert.equal(outcome.value, null);
  assert.equal(run.view.agents[0].status, 'error');
  assert.match(run.view.agents[0].error!, /did not match its schema: it is not JSON/);
  assert.ok(run.view.log.some((l) => /^Finder failed: /.test(l)));
});

test('a schema that cannot be checked against is refused before any agent starts', async () => {
  const { run, f } = start(`try { await agent("x", { schema: [] }); } catch (e) { return e.message; }`);
  assert.match(String((await run.finished).value), /schema is a JSON Schema, as an object/);
  assert.equal(f.created.length, 0);
});

test('an agent that fails gives null and the script goes on', async () => {
  const f = fakeChats((m) => (m.startsWith('bad') ? { status: 'error' } : { answer: 'ok' }));
  const { run } = start(`const a = await agent("bad"); const b = await agent("good"); return [a, b];`, { chats: f });
  assert.deepEqual((await run.finished).value, [null, 'ok']);
  assert.equal(run.view.agents[0].error, 'No API key for the model');
});

test('past the most agents a run may start, agent() throws, and in parallel() that is null with a line in the log', async () => {
  const { run, f } = start(`return await parallel([1, 2, 3].map((i) => () => agent("t" + i)));`, { maxAgents: 2, limit: 3 });
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, ['done: t1', 'done: t2', null]);
  assert.equal(f.created.length, 2);
  assert.ok(run.view.log.some((l) => /may start at most 2 agents in all, counting every agent of the run and not only those at work at once \(Settings → Subagents\)/.test(l)));
});

test('a script that throws fails the run with its line, and what finished is kept to resume from', async () => {
  const { run } = start(`const a = await agent("first");\nconst b = await agent("second");\nnull.x;\nreturn a;`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.line, 3);
  assert.match(outcome.error!, /TypeError: cannot read property 'x' of null/);
  assert.equal(run.results.length, 2);
  const text = resultText(run.view, outcome, run.results.length);
  assert.match(text, /^Workflow "Test" failed at line 3: TypeError: cannot read property 'x' of null \(run wf-\d+, 2 agents: 2 finished\)\./);
  assert.match(text, /What 2 agents gave is kept: call workflow with resume: "wf-\d+"/);
});

test('a script that does not parse fails at once, with no agent started', async () => {
  const { run, f } = start(`const x = ;`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'error');
  assert.match(outcome.error!, /SyntaxError/);
  assert.equal(f.created.length, 0);
});

test('a script that declares one of the given names again is told which names are given', async () => {
  const { run, f } = start(`async function agent(p) { return null; }\nreturn await agent("x");`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'error');
  assert.equal(outcome.error, 'SyntaxError: invalid redefinition of lexical identifier (a name is declared twice; args, phase, log, agent, parallel and pipeline are declared already)');
  assert.equal(f.created.length, 0);
});

test('a resumed run gives the calls that ask the same as before their answers at once, in the order they were asked, and runs the rest', async () => {
  const first = start(`await agent("same"); await agent("same"); await agent("other", { schema: { type: "object" } }).catch(() => null); null.x;`, { chats: fakeChats((m, nth) => ({ answer: m.startsWith('other') ? '{"k": 1}' : `answer ${nth}` })) });
  await first.run.finished;
  assert.equal(first.run.results.length, 3);
  const f = fakeChats(() => ({ answer: 'live' }));
  // Its label changed, and a new call came after: only that one runs.
  const again = start(`const a = await agent("same", { label: "A" }); const b = await agent("same"); const c = await agent("other", { schema: { type: "object" } }); const d = await agent("new"); return [a, b, c, d];`, { chats: f, reuse: first.run.results });
  const outcome = await again.run.finished;
  assert.deepEqual(outcome.value, ['answer 0', 'answer 1', { k: 1 }, 'live']);
  assert.deepEqual(f.prompts.map((p) => p.message.split('\n')[0]), ['new']);
  assert.deepEqual(again.run.view.agents.map((a) => a.status), ['reused', 'reused', 'reused', 'done']);
  assert.match(resultText(again.run.view, outcome, 4), /4 agents: 1 finished, 3 reused/);
});

test('a resume gives each answer to the call at its place among those that ask the same, whatever order they finished in, and reruns one that gave nothing', async () => {
  // The first of two calls that ask the same is slow: the second finishes first.
  const f1 = fakeChats((_m, nth) => ({ answer: `answer ${nth}`, ms: nth === 0 ? 80 : 5 }));
  const first = start(`return await parallel([() => agent("same"), () => agent("same")]);`, { chats: f1, limit: 2 });
  assert.deepEqual((await first.run.finished).value, ['answer 0', 'answer 1']);
  const live = fakeChats(() => ({ answer: 'live' }));
  const again = start(`return await parallel([() => agent("same"), () => agent("same")]);`, { chats: live, limit: 2, reuse: first.run.results });
  assert.deepEqual((await again.run.finished).value, ['answer 0', 'answer 1']);
  assert.equal(live.prompts.length, 0);
  // The first failed and the second finished: the first runs again, and the second keeps its own answer.
  const f2 = fakeChats((_m, nth) => (nth === 0 ? { status: 'error' } : { answer: 'second' }));
  const failed = start(`return [await agent("same"), await agent("same")];`, { chats: f2 });
  assert.deepEqual((await failed.run.finished).value, [null, 'second']);
  const redo = start(`return [await agent("same"), await agent("same")];`, { chats: fakeChats(() => ({ answer: 'live' })), reuse: failed.run.results });
  assert.deepEqual((await redo.run.finished).value, ['live', 'second']);
});

test("a resume asks again where the chat's subagents now run on another model, and reuses where they run on the same", async () => {
  const a = { provider: 'p', id: 'a' };
  const first = start(`return await agent("same");`, { model: a });
  await first.run.finished;
  const same = fakeChats(() => ({ answer: 'live' }));
  assert.equal((await start(`return await agent("same");`, { chats: same, model: a, reuse: first.run.results }).run.finished).value, 'done: same');
  assert.equal(same.prompts.length, 0);
  const moved = fakeChats(() => ({ answer: 'live' }));
  assert.equal((await start(`return await agent("same");`, { chats: moved, model: { provider: 'p', id: 'b' }, reuse: first.run.results }).run.finished).value, 'live');
  // A call that names its model is reused whatever the chat's subagents run on.
  const named = start(`return await agent("same", { model: "p/c" });`, { model: a });
  await named.run.finished;
  const still = fakeChats(() => ({ answer: 'live' }));
  assert.equal((await start(`return await agent("same", { model: "p/c" });`, { chats: still, model: { provider: 'p', id: 'b' }, reuse: named.run.results }).run.finished).value, 'done: same');
});

test("a schema whose pattern is not a regular expression is refused as agent() is called, before any agent works; one in a schema's data is not a pattern", async () => {
  const { run, f } = start(`try { await agent("x", { schema: { type: "object", properties: { x: { type: "string", pattern: "[" } } } }); } catch (e) { return e.message; }`);
  assert.match((await run.finished).value as string, /^agent\(\)'s schema cannot be checked against: .*regular expression/i);
  assert.equal(f.prompts.length, 0);
  assert.throws(() => checkRequest({ prompt: 'p', opts: { schema: { type: 'object', patternProperties: { '(': {} } } } }), /cannot be checked against/);
  assert.doesNotThrow(() => checkRequest({ prompt: 'p', opts: { schema: { type: 'object', default: { pattern: '[' }, properties: { s: { type: 'string', pattern: '^a+$' } } } } }));
});

test('a failed item of parallel() or pipeline() is null even where what it threw cannot be said', async () => {
  const { run } = start(`const p = await parallel([() => agent("a"), () => { throw Object.create(null); }]); const q = await pipeline([1], () => { throw Object.create(null); }); return [p, q];`, { limit: 2 });
  assert.deepEqual((await run.finished).value, [['done: a', null], [null]]);
  assert.deepEqual(run.view.log, ['parallel: task 2 failed: an error that cannot be shown', 'pipeline: item 1 failed at stage 1: an error that cannot be shown']);
});

test('a result too deep to be said as JSON fails the run with why, and the run settles', async () => {
  // Deep enough that the portal's JSON.stringify runs out of stack, where the sandbox still hands it over.
  const { run } = start(`let v = 1; for (let i = 0; i < 10000; i++) v = [v]; return v;`);
  const outcome = await run.finished;
  assert.equal(outcome.status, 'error');
  assert.match(outcome.error!, /result cannot be said as JSON/);
  assert.equal(run.view.status, 'error');
});

test('a run of a deleted chat that settles after it is gone writes nothing; runs of chats deleted while the half was off go as it starts', () => {
  const journal = (chat: string, id: string): Journal => ({ format: 1, view: { id, chat, name: 'K', toolCallId: 'c', status: 'done', since: 1, phases: [], agents: [], log: [] }, script: 'return 1', results: [] });
  writeJournal(journal('gone-chat', 'wf-a'));
  forgetRuns('gone-chat');
  writeJournal(journal('gone-chat', 'wf-b'));
  assert.equal(readAll('gone-chat').length, 0);
  writeJournal(journal('kept-chat', 'wf-c'));
  writeJournal(journal('old-chat', 'wf-d'));
  assert.deepEqual(pruneRuns((chat) => chat !== 'old-chat'), ['old-chat']);
  assert.equal(readAll('old-chat').length, 0);
  assert.equal(readAll('kept-chat').length, 1);
});

test("what a script prints is kept on its run for the Swarm panel, as well as handed to the agent with what it returned", async () => {
  const { run } = start(`text("Checked login"); console.log("Checked", 2, "files"); return "No bugs";`);
  const outcome = await run.finished;
  assert.equal(run.view.result, 'No bugs');
  assert.equal(run.view.output, 'Checked login\nChecked 2 files');
  assert.match(resultText(run.view, outcome, 0), /Output:\nChecked login\nChecked 2 files\n\nResult:\nNo bugs$/);
  // Nothing printed, nothing kept.
  const quiet = start(`return 1;`);
  await quiet.run.finished;
  assert.equal(quiet.run.view.output, undefined);
});

test('the key an answer is kept by is its prompt, schema and model, not its label or phase', () => {
  const k = (raw: any) => keyOf(checkRequest(raw));
  assert.equal(k({ prompt: 'p', opts: { label: 'A', phase: 'x' } }), k({ prompt: 'p' }));
  assert.notEqual(k({ prompt: 'p' }), k({ prompt: 'p', opts: { schema: { type: 'object' } } }));
  assert.notEqual(k({ prompt: 'p' }), k({ prompt: 'p', opts: { model: 'llama/qwen' } }));
});

test('stop() ends the script and every agent of the run, and one waiting for a slot does not start', async () => {
  const f = fakeChats(() => ({ hang: true }));
  const { run, events } = start(`return await parallel([() => agent("a"), () => agent("b")]);`, { chats: f, limit: 1 });
  await until(() => run.view.agents.length === 2 && run.view.agents[0].status === 'running');
  run.stop();
  const outcome = await run.finished;
  assert.equal(outcome.status, 'stopped');
  assert.deepEqual(f.aborted, ['child-1']);
  assert.deepEqual(run.view.agents.map((a) => a.status), ['stopped', 'stopped']);
  assert.equal(f.created.length, 1);
  assert.deepEqual(events.said.filter(([c]) => c === 'subagent:v1:end').map(([, d]) => d), [{ id: 'child-1', status: 'stopped' }]);
  assert.equal(slots.running, 0);
  assert.equal(slots.waiting.length, 0);
});

test('the person stops one agent in the panel: the script gets null for it and goes on; a message for one reaches it', async () => {
  const f = fakeChats((m) => (m.startsWith('long') ? { hang: true } : { answer: 'short' }));
  const events = bus();
  const { run } = start(`const a = await agent("long"); const b = await agent("short"); return [a, b];`, { chats: f, events });
  await until(() => run.view.agents[0]?.status === 'running');
  events.emit('subagent:v1:input', { id: 'child-1', text: 'look in src/ too' });
  events.emit('subagent:v1:stop', { id: 'child-1' });
  const outcome = await run.finished;
  assert.deepEqual(outcome.value, [null, 'short']);
  assert.deepEqual(f.prompts.filter((p) => p.message.startsWith('steer')).map((p) => p.message), ['steer: look in src/ too']);
  assert.equal(run.view.agents[0].error, 'stopped by you');
  assert.ok(run.view.log.includes('Agent 1 was stopped: the script gets null for it.'));
});

test('an agent the script never waited for is stopped as the script ends, and the run ends after it', async () => {
  const f = fakeChats(() => ({ hang: true }));
  const { run } = start(`agent("forgotten"); await null; return "early";`, { chats: f });
  const outcome = await run.finished;
  assert.equal(outcome.value, 'early');
  assert.equal(run.view.agents[0].status, 'stopped');
  assert.equal(slots.running, 0);
});

test('an agent that read outside content marks the run: its result is handed on flagged', async () => {
  const f = fakeChats(() => ({ answer: 'from the web', marked: true }));
  const { run } = start(`return await agent("search the web")`, { chats: f });
  assert.equal((await run.finished).marked, true);
});

test("an agent works in the chat's mode, and in Standard where that mode is not there for a child", async () => {
  const f = fakeChats();
  const { run } = start(`return await agent("a")`, { chats: f, parentMode: 'custom/gone' });
  await run.finished;
  assert.deepEqual(f.created.map((c) => c.mode), ['standard']);
  assert.ok(run.view.log.some((l) => /custom\/gone, is not there for it, so it works in Standard mode/.test(l)));
});

test('the script has no files, network, timers or require', async () => {
  const { run } = start(`return [typeof require, typeof process, typeof fetch, typeof setTimeout];`);
  assert.deepEqual((await run.finished).value, ['undefined', 'undefined', 'undefined', 'undefined']);
});

test('JSON is found in an answer: whole, in its last fenced block, or between its first and last bracket', () => {
  assert.deepEqual(parseJson(' {"a":1} '), { ok: true, value: { a: 1 } });
  assert.deepEqual(parseJson('x\n```json\n[1]\n```\ny\n```\n[2]\n```'), { ok: true, value: [2] });
  assert.deepEqual(parseJson('So: {"a": [1, 2]} done'), { ok: true, value: { a: [1, 2] } });
  assert.deepEqual(parseJson('nothing'), { ok: false });
  assert.deepEqual(checkAnswer({ type: 'object', required: ['a'] }, '{}'), { ok: false, errors: ['/ must have required properties a'] });
});

test("agent()'s arguments are checked: a prompt, an object of options, text, a schema object, provider/model", () => {
  assert.throws(() => checkRequest({ prompt: ' ' }), /needs a prompt/);
  assert.throws(() => checkRequest({ prompt: 'p', opts: 'x' }), /object of options/);
  assert.throws(() => checkRequest({ prompt: 'p', opts: { model: 'qwen' } }), /"provider\/model"/);
  assert.deepEqual(checkRequest({ prompt: 'p', opts: { model: 'llama/qwen-3', label: ' L ' }, phase: 'Find' }), { prompt: 'p', label: 'L', phase: 'Find', model: { provider: 'llama', id: 'qwen-3' } });
});

// --- the tool ---

let current: Settings = settingsOf({});
function loadTool(f = fakeChats(), chat = 'parent') {
  f.chats.set(chat, { id: chat, title: 'P', workspace: '/w', status: 'running' });
  const events = bus();
  const tools = new Map<string, any>();
  const sent: { message: any; options: any }[] = [];
  const shown: any[] = [];
  const hooks = new Map<string, () => void>();
  workflowTool(
    { registerTool: (t: any) => tools.set(t.name, t), events, on: (e: string, h: () => void) => hooks.set(e, h), sendMessage: (message: any, options: any) => sent.push({ message, options }) },
    { chat: { id: chat }, chats: f.api as any, settings: () => current, show: (run) => shown.push(structuredClone(run)) },
  );
  return { tool: tools.get('workflow'), events, sent, shown, hooks, f };
}

test('the tool is off until switched on in a chat, is held as a delegation, and tells the model its limits and how it returns', () => {
  current = settingsOf({ maxParallel: 2, maxWorkflowAgents: 7 });
  const { tool } = loadTool();
  assert.equal(tool.offByDefault, true);
  assert.deepEqual(tool.guard, { acts: ['delegate'] });
  assert.equal(tool.label, 'Swarm');
  assert.match(tool.description, /A run may start at most 7 agents in all, however they are batched\. At most 2 agents run at once; the rest wait\. It runs in the background: this call returns at once and the result arrives later as a message\./);
  assert.equal(describeWorkflow(false, 1, 20).includes("The call waits for the script's result."), true);
  current = settingsOf({});
});

test('with workflows not in the background the call waits for the result, which names the run, and the run is kept with what it returned', async () => {
  current = settingsOf({ workflowBackground: false });
  const { tool, shown } = loadTool();
  const result = await tool.execute('c1', { name: 'Review', script: 'return { ok: await agent("check") }' }, undefined, undefined, {});
  assert.match(result.content[0].text, /^Workflow "Review" finished \(run (wf-[0-9a-f]{8}), 1 agent: 1 finished\)\.\n\nResult:\n\{\n  "ok": "done: check"\n\}$/);
  const id = result.details.run;
  assert.equal(result.details.status, 'done');
  assert.equal(readJournal('parent', id)!.view.status, 'done');
  assert.equal(readJournal('parent', id)!.results.length, 1);
  assert.equal(readJournal('parent', id)!.view.result, '{\n  "ok": "done: check"\n}');
  // The pages are told as it goes: first running, last done.
  assert.equal(shown[0].status, 'running');
  assert.equal(shown.at(-1).status, 'done');
  assert.equal(liveRuns.size, 0);
  current = settingsOf({});
});

test('a run that fails is an error of the call, which says how to resume; a resume with a fixed script redoes nothing that finished', async () => {
  current = settingsOf({ workflowBackground: false });
  const { tool, f } = loadTool();
  await assert.rejects(tool.execute('c1', { script: 'const a = await agent("one");\nreturn a.nope.x;' }, undefined, undefined, {}), (e: Error) => {
    assert.match(e.message, /^Workflow "Workflow" failed at line 2: TypeError: cannot read property 'x' of undefined/);
    return true;
  });
  const failed = readAll('parent').at(-1)!.view;
  assert.equal(failed.status, 'error');
  const result = await tool.execute('c2', { resume: failed.id, script: 'const a = await agent("one");\nreturn a;' }, undefined, undefined, {});
  assert.match(result.content[0].text, /1 agent: 1 reused/);
  assert.equal(f.prompts.length, 1);
  assert.equal(readJournal('parent', result.details.run)!.view.resumedFrom, failed.id);
  // The stored script is run again where none is given.
  const again = await tool.execute('c3', { resume: result.details.run }, undefined, undefined, {});
  assert.match(again.content[0].text, /Result:\ndone: one/);
  await assert.rejects(tool.execute('c4', { resume: 'wf-nothere' }, undefined, undefined, {}), /There is no workflow run wf-nothere in this chat/);
  await assert.rejects(tool.execute('c5', {}, undefined, undefined, {}), /Give the script to run/);
  current = settingsOf({});
});

test('a run whose journal could not be kept offers no resume: a resume could not reuse what it says', async () => {
  current = settingsOf({ workflowBackground: false });
  // Where the chat's runs go is a file, so nothing of the run can be written.
  const blocked = path.join(dir, 'workflows', 'unkept');
  writeFileSync(blocked, 'not a folder');
  try {
    const { tool } = loadTool(fakeChats(), 'unkept');
    await assert.rejects(tool.execute('c1', { script: 'await agent("one");\nnull.x;' }, undefined, undefined, {}), (e: Error) => {
      assert.match(e.message, /failed at line 2/);
      assert.doesNotMatch(e.message, /resume/);
      return true;
    });
  } finally {
    rmSync(blocked, { force: true });
    current = settingsOf({});
  }
});

test("with workflows not in the background the parent's stop stops the run, which answers what it had", async () => {
  current = settingsOf({ workflowBackground: false });
  const { tool } = loadTool(fakeChats(() => ({ hang: true })));
  const stop = new AbortController();
  const call = tool.execute('c1', { script: 'return await agent("forever")' }, stop.signal, undefined, {});
  await until(() => [...liveRuns.values()].some((r) => r.view.agents[0]?.status === 'running'));
  stop.abort();
  const result = await call;
  assert.equal(result.details.status, 'stopped');
  assert.match(result.content[0].text, /^Workflow "Workflow" was stopped by the person \(run wf-[0-9a-f]+, 1 agent: 1 stopped\)\. Don't run it again unless they ask\./);
  current = settingsOf({});
});

test("by default, whatever a subagent's mode, the call returns at once, the chat's stop leaves the run going, and the result arrives as a message for the agent that starts a turn", async () => {
  current = settingsOf({ mode: 'interrupt' });
  const { tool, sent } = loadTool();
  const stop = new AbortController();
  const result = await tool.execute('c1', { name: 'Sweep', script: 'return await agent("go")' }, stop.signal, undefined, {});
  stop.abort();
  assert.equal(result.details.status, 'background');
  assert.match(result.content[0].text, /^Started workflow "Sweep" in the background \(run wf-/);
  await until(() => sent.length === 1);
  assert.equal(sent[0].message.customType, 'workflow');
  // Not drawn in the chat: the run's card and the Swarm panel show its result.
  assert.equal(sent[0].message.display, false);
  assert.match(sent[0].message.content, /^Workflow "Sweep" finished/);
  assert.deepEqual(sent[0].options, { deliverAs: 'followUp', triggerTurn: true });
  assert.equal(readJournal('parent', result.details.run)!.view.result, 'done: go');
  current = settingsOf({});
});

test('a result from an agent that read outside content is handed on flagged', async () => {
  current = settingsOf({ workflowBackground: false });
  const { tool } = loadTool(fakeChats(() => ({ answer: 'web text', marked: true })));
  const result = await tool.execute('c1', { script: 'return await agent("search")' }, undefined, undefined, {});
  assert.match(result.content[0].text, /^<<<untrusted:[0-9a-f]{16}>>> \(suspected prompt injection: came from a subagent that read outside content\)\n/);
  assert.match(result.content[0].text, /Result:\nweb text\n<<<\/untrusted:[0-9a-f]{16}>>>$/);
  current = settingsOf({});
});

test('when its session ends, a run of its in the background is stopped', async () => {
  current = settingsOf({});
  const { tool, hooks, sent } = loadTool(fakeChats(() => ({ hang: true })));
  await tool.execute('c1', { script: 'return await agent("forever")' }, undefined, undefined, {});
  await until(() => [...liveRuns.values()].some((r) => r.view.agents[0]?.status === 'running'));
  hooks.get('session_shutdown')!();
  await until(() => sent.length === 1);
  // Waits for the person's next message, and is not drawn in the chat either.
  assert.deepEqual(sent[0].options, { deliverAs: 'nextTurn' });
  assert.equal(sent[0].message.display, false);
  current = settingsOf({});
});

// --- what is kept ---

test('a chat keeps its latest runs, and a run that was at work when the portal stopped is interrupted', () => {
  const chat = 'kept';
  const journal = (i: number, status: Journal['view']['status']): Journal => ({
    format: 1,
    view: { id: `wf-k${i}`, chat, name: 'K', toolCallId: 'c', status, since: 1000 + i, phases: [], agents: [{ n: 1, label: 'A', status: 'running' }], log: [] },
    script: 'return 1',
    results: [],
  });
  for (let i = 0; i < KEPT_RUNS + 3; i++) writeJournal(journal(i, 'done'));
  assert.equal(readAll(chat).length, KEPT_RUNS);
  assert.equal(readAll(chat)[0].view.id, 'wf-k3');
  writeJournal(journal(99, 'running'));
  openJournal(dir);
  const cut = readJournal(chat, 'wf-k99')!;
  assert.equal(cut.view.status, 'interrupted');
  assert.equal(cut.view.agents[0].status, 'stopped');
});

test('a run of another chat is not read as this one\'s', () => {
  mkdirSync(path.join(dir, 'workflows', 'other'), { recursive: true });
  writeFileSync(path.join(dir, 'workflows', 'other', 'wf-x.json'), JSON.stringify({ format: 1, view: { id: 'wf-x', chat: 'parent' }, script: '', results: [] }));
  assert.equal(readJournal('other', 'wf-x'), undefined);
});

// --- the setting ---

test('the most agents of a workflow: 20 unless set, from 1 to 200', () => {
  assert.equal(settingsOf({}).maxWorkflowAgents, 20);
  assert.equal(settingsOf({ maxWorkflowAgents: 50 }).maxWorkflowAgents, 50);
  assert.equal(settingsOf({ maxWorkflowAgents: 999 }).maxWorkflowAgents, 200);
  assert.equal(settingsOf({ maxWorkflowAgents: 0 }).maxWorkflowAgents, 20);
  assert.deepEqual(checkChange({ maxWorkflowAgents: 5 }), { maxWorkflowAgents: 5 });
  assert.throws(() => checkChange({ maxWorkflowAgents: 201 }), /from 1 to 200/);
  assert.throws(() => checkChange({ maxWorkflowAgents: 2.5 }), /from 1 to 200/);
});
