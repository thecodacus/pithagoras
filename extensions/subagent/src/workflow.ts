import { createHash } from "node:crypto";
import { CodemodeSandbox } from "@earendil-works/pi-codemode";
import Value from "typebox/value";
import type { SubagentProtocol } from "@pithagoras/extension-api/server";
import { makeChild } from "./child";
import { LOG_LINES, type AgentStatus, type AgentView, type Journal, type Kept, type PhaseView, type RunView } from "./journal";
import { startRunner, type ChildChats, type Hear, type Runner, type Status } from "./runner";
import { busy, takeSlot, wakeAll } from "./slots";

/**
 * One run of a workflow: a script the agent wrote, which hands parts of a task to many agents in the order it says
 * (`agent()`, `parallel()`, `pipeline()`), and whose return value is the run's result.
 *
 * The script runs in pi's own code-mode sandbox (`CodemodeSandbox`): QuickJS compiled to WebAssembly, in a worker
 * thread, with no files, network, timers, `process` or `require`. What it can do is call four functions of the run's:
 * `__agent`, `__log`, `__declare` and `load("args")`; `agent`, `parallel`, `pipeline`, `phase` and `log` are plain
 * JavaScript over them (PRELUDE), and so is what reads the script's `export const meta` (`scriptOf`). Everything that touches a file or the network is done by the agents it starts, each in a child chat
 * of the chat (as a `subagent` call's: its folder, guard, sandbox user, mode and tool switches), never listed as a
 * sub-chat. They take the same slots as every subagent of the process (slots.ts), and are announced on the subagent
 * protocol with the workflow's tool call, so the chat's Subagents panel shows each one, and takes messages and stops
 * for it.
 *
 * What an agent that finished gave is kept with the run (journal.ts), by what it was asked (`keyOf`): a run resumed
 * from it gives the same answer at once to a call that asks the same, the n-th such call the n-th answer.
 */

const START = "subagent:v1:start" satisfies keyof SubagentProtocol;
const END = "subagent:v1:end" satisfies keyof SubagentProtocol;
const INPUT = "subagent:v1:input" satisfies keyof SubagentProtocol;
const STOP = "subagent:v1:stop" satisfies keyof SubagentProtocol;

/** The VM's memory, at most: a script orders agents about, it does not hold their work. */
const MEMORY_BYTES = 64 * 1024 * 1024;
/** How long a `log()` line may be. */
const LOG_CHARS = 500;
/** How much of the result goes back to the agent that called it. */
export const RESULT_CHARS = 30_000;

/** What QuickJS says of a name declared twice, a given one or one of the script's own: it does not say which. */
const REDECLARED = "invalid redefinition of lexical identifier";
const GIVEN = "args, phase, log, agent, parallel and pipeline";
/** An `import` line, which a script run as a function body cannot have: QuickJS only names the token after it. */
const IMPORT = /^[ \t]*import\s/m;

/**
 * The script's functions, on its first line so that a line an error names is the script's own. `phase` is kept in
 * the VM, so an agent started after it is in it whatever the order its call reaches the run in. A value that cannot
 * be said (thrown or logged) is said as best it can be, so a failed item of `parallel()` or `pipeline()` is still
 * `null`. What the script prints (`console.*`, `text()`) the sandbox's own prelude holds to 16 MiB or 100,000 calls,
 * past which the script fails.
 */
export const PRELUDE = [
  'const args = load("args");',
  'const __why = (e) => { try { return String((e && e.message) || e); } catch { return "an error that cannot be shown"; } };',
  'const __show = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v); } catch { return __why(v); } };',
  "let __phaseNow;",
  "const phase = (title) => { __phaseNow = String(title); };",
  "const __meta = { set value(m) { __declare(m).catch(() => {}); } };",
  'const log = (text) => { __log(__show(text)).catch(() => {}); };',
  "const agent = (prompt, opts) => __agent({ prompt, opts, phase: opts && opts.phase !== undefined ? opts.phase : __phaseNow }).then((r) => r.value);",
  'const parallel = async (thunks) => { if (!Array.isArray(thunks)) throw new TypeError("parallel takes a list of functions"); return Promise.all(thunks.map(async (thunk, i) => { try { return await thunk(); } catch (e) { log(`parallel: task ${i + 1} failed: ${__why(e)}`); return null; } })); };',
  'const pipeline = async (items, ...stages) => { if (!Array.isArray(items)) throw new TypeError("pipeline takes a list of items"); return Promise.all(items.map(async (item, i) => { let value = item; for (let s = 0; s < stages.length; s++) { try { value = await stages[s](value, item, i); } catch (e) { log(`pipeline: item ${i + 1} failed at stage ${s + 1}: ${__why(e)}`); return null; } } return value; })); };',
].join(" ");

/**
 * The script as the sandbox runs it: `export const meta = {...}`, as a workflow of Claude Code's begins, which a script
 * run as a function body cannot say, is a `const` handed to the run as it is made (PRELUDE's `__meta`), on the same line.
 */
export const scriptOf = (script: string): string => script.replace(/^([ \t]*)export\s+const\s+meta\s*=/m, "$1const meta = __meta.value =");

/** What a script's `meta` says, checked: the run's name and its phases. A TypeError says what is wrong. */
export function checkMeta(raw: unknown): { name?: string; phases: PhaseView[] } {
  if (!isPlainObject(raw)) throw new TypeError("meta is an object: { name, phases: [{ title, detail }] }");
  const { name, phases } = raw;
  if (name !== undefined && typeof name !== "string") throw new TypeError("meta.name is text");
  const listed = phases ?? [];
  if (!Array.isArray(listed) || !listed.every((p) => isPlainObject(p) && typeof p.title === "string" && p.title.trim() && (p.detail === undefined || typeof p.detail === "string"))) {
    throw new TypeError("meta.phases is a list of { title, detail }, each title text");
  }
  const seen = new Set<string>();
  const list: PhaseView[] = [];
  for (const phase of listed as { title: string; detail?: string }[]) {
    const title = phase.title.trim();
    if (seen.has(title)) continue;
    seen.add(title);
    list.push({ title, ...(phase.detail?.trim() ? { detail: phase.detail.trim() } : {}) });
  }
  return { ...(name?.trim() ? { name: name.trim() } : {}), phases: list };
}

/** Keywords whose value is data, not a schema: no pattern in them is one. */
const DATA = new Set(["const", "enum", "default", "examples"]);

/**
 * A schema's patterns, each a regular expression as a check would make it: one that is not would throw only once an
 * answer reached it, after its agent had done the work. (A schema is checked as it is read, never compiled to code.)
 */
function checkPatterns(schema: unknown): void {
  if (Array.isArray(schema)) return schema.forEach(checkPatterns);
  if (!isPlainObject(schema)) return;
  for (const [key, value] of Object.entries(schema)) {
    if (DATA.has(key)) continue;
    if (key === "pattern" && typeof value === "string") new RegExp(value, "u");
    if (key === "patternProperties" && isPlainObject(value)) for (const pattern of Object.keys(value)) new RegExp(pattern, "u");
    checkPatterns(value);
  }
}

/** What one `agent()` call asks for, checked. */
export interface AgentRequest {
  prompt: string;
  label?: string;
  phase?: string;
  schema?: Record<string, unknown>;
  /** "provider/model", in place of the model the chat's subagents run on. */
  model?: { provider: string; id: string };
}

const isPlainObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** An `agent()` call as the script made it, checked: a TypeError that says what is wrong, which the script gets. */
export function checkRequest(raw: unknown): AgentRequest {
  const { prompt, opts, phase } = (isPlainObject(raw) ? raw : {}) as Record<string, unknown>;
  if (typeof prompt !== "string" || !prompt.trim()) throw new TypeError("agent() needs a prompt: the whole task, as text");
  if (opts !== undefined && opts !== null && !isPlainObject(opts)) throw new TypeError("agent()'s second argument is an object of options");
  const { label, schema, model } = (opts ?? {}) as Record<string, unknown>;
  if (label !== undefined && typeof label !== "string") throw new TypeError("agent()'s label is text");
  if (phase !== undefined && phase !== null && typeof phase !== "string") throw new TypeError("agent()'s phase is text");
  if (schema !== undefined && !isPlainObject(schema)) throw new TypeError("agent()'s schema is a JSON Schema, as an object");
  if (schema !== undefined) {
    try {
      Value.Check(schema, null);
      checkPatterns(schema);
    } catch (e) {
      throw new TypeError(`agent()'s schema cannot be checked against: ${(e as Error).message}`);
    }
  }
  let ref: AgentRequest["model"];
  if (model !== undefined) {
    const at = typeof model === "string" ? model.indexOf("/") : -1;
    if (typeof model !== "string" || at <= 0 || at === model.length - 1 || /\s/.test(model)) throw new TypeError('agent()\'s model is "provider/model"');
    ref = { provider: model.slice(0, at), id: model.slice(at + 1) };
  }
  return {
    prompt,
    ...(label?.trim() ? { label: label.trim() } : {}),
    ...(typeof phase === "string" && phase.trim() ? { phase: phase.trim() } : {}),
    ...(schema ? { schema } : {}),
    ...(ref ? { model: ref } : {}),
  };
}

/** What a call asks, as its answer is kept by: its prompt, its schema and the model it runs on (the chat's subagents' where it names none). Its label and phase only show it. */
export const keyOf = (request: AgentRequest): string =>
  createHash("sha256")
    .update(JSON.stringify([request.prompt, request.schema ?? null, request.model ? `${request.model.provider}/${request.model.id}` : null]))
    .digest("hex");

/** The task as its agent is given it: the prompt, and that its last message is data for a script. */
export function taskText(request: AgentRequest): string {
  const end = request.schema
    ? `End with only a JSON value that matches this JSON Schema, with nothing before or after it:\n${JSON.stringify(request.schema)}`
    : "End with the result itself, with nothing before or after it.";
  return `${request.prompt}\n\n---\nYou are one agent of a workflow that a script runs. Your last message is handed to the script as data, not shown to a person. ${end}`;
}

/** What an agent whose answer did not match its schema is asked, in its chat, once. */
export const repairText = (errors: string[]): string =>
  `Your answer did not match the JSON Schema: ${errors.join("; ")}. Reply again with only the JSON value, nothing before or after it.`;

/** The JSON in an answer: the whole of it, else its last fenced block, else from its first bracket to its last. */
export function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const tries = [text.trim(), ...[...text.matchAll(/```(?:json)?[ \t]*\n([\s\S]*?)```/g)].map((m) => m[1].trim()).reverse()];
  const first = text.search(/[[{]/);
  const last = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (first >= 0 && last > first) tries.push(text.slice(first, last + 1));
  for (const candidate of tries) {
    try {
      return { ok: true, value: JSON.parse(candidate) };
    } catch {
      // The next way of finding it.
    }
  }
  return { ok: false };
}

/** An answer read against its schema: the value, or what is wrong with it (the first five). */
export function checkAnswer(schema: Record<string, unknown>, text: string): { ok: true; value: unknown } | { ok: false; errors: string[] } {
  const parsed = parseJson(text);
  if (!parsed.ok) return { ok: false, errors: ["it is not JSON"] };
  if (Value.Check(schema, parsed.value)) return { ok: true, value: parsed.value };
  return { ok: false, errors: Value.Errors(schema, parsed.value).slice(0, 5).map((e) => `${e.instancePath || "/"} ${e.message}`) };
}

/** What a run needs of the chat it runs for. */
export interface RunDeps {
  chats: ChildChats;
  hear?: Hear;
  /** The chat's event bus (`pi.events`): the subagent protocol. */
  events: { emit(channel: string, data: unknown): void; on(channel: string, handler: (data: any) => void): () => void };
  /** What an agent runs on where its call names nothing: the model the chat's subagents run on (pi.ts `childModel`). */
  model: () => { provider: string; id: string } | undefined;
  /** Whether its chat is made in the mode of the chat it works for (the settings' "Subagents work in the chat's mode"). */
  inheritMode: () => boolean;
  /** How many subagents run at once, read as each takes a slot. */
  limit: () => number;
  /** Something of the run changed; `settled` where an agent or the run itself has ended, for what is kept of it. */
  changed: (run: WorkflowRun, settled: boolean) => void;
}

/** What a run starts with. */
export interface RunStart {
  id: string;
  chat: string;
  /** What its call names it; where it names nothing, the script's `meta` does, else "Workflow". */
  name?: string;
  toolCallId: string;
  /** Its call returns at once, and the run goes on after it: its agents say so. */
  background: boolean;
  script: string;
  args?: unknown;
  /** What the agents of the run resumed gave. */
  reuse: Kept[];
  resumedFrom?: string;
  /** How many agents it may start (the settings' "Most agents in one workflow"). */
  maxAgents: number;
}

/** How a run ended. `line` is the script's line its error names. */
export interface Outcome {
  status: "done" | "error" | "stopped";
  value?: unknown;
  /** What the script put out with `text()` or `console.*`. */
  output: string[];
  error?: string;
  line?: number;
  /** One of its agents had read outside content (`ChildRun.marked`): its result is handed on flagged. */
  marked: boolean;
}

export class WorkflowRun {
  readonly view: RunView;
  /** What its agents that finished gave, reused ones included: what a run resumed from it reuses. */
  readonly results: Kept[] = [];
  readonly finished: Promise<Outcome>;
  private readonly stopper = new AbortController();
  private readonly working = new Set<Promise<unknown>>();
  /** How many calls of each key it has had: the n-th is given the n-th kept answer. */
  private readonly seen = new Map<string, number>();
  private started = 0;
  private marked = false;
  private stopping = false;

  constructor(
    private readonly start: RunStart,
    private readonly deps: RunDeps,
  ) {
    this.view = {
      id: start.id,
      chat: start.chat,
      name: start.name ?? "Workflow",
      toolCallId: start.toolCallId,
      status: "running",
      since: Date.now(),
      phases: [],
      agents: [],
      log: [],
      ...(start.resumedFrom ? { resumedFrom: start.resumedFrom } : {}),
    };
    this.finished = this.go();
  }

  /** The run as it is kept. */
  journal(): Journal {
    return { format: 1, view: this.view, script: this.start.script, ...(this.start.args !== undefined ? { args: this.start.args } : {}), results: this.results };
  }

  /**
   * Stops the script and every agent of the run: the sandbox ends each call of the script's as it stops it, and an agent
   * stops with its call. One waiting for a slot does not start.
   */
  stop(): void {
    if (this.view.status !== "running" || this.stopping) return;
    this.stopping = true;
    this.stopper.abort();
    wakeAll();
  }

  /** A `log()` line, or the run's own word on what happened. */
  log(text: string): void {
    this.view.log.push(text.length > LOG_CHARS ? `${text.slice(0, LOG_CHARS)}…` : text);
    this.view.log.splice(0, Math.max(0, this.view.log.length - LOG_LINES));
    this.deps.changed(this, false);
  }

  private async go(): Promise<Outcome> {
    // Not before the constructor has returned: whoever made the run has it before it first changes.
    await Promise.resolve();
    const sandbox = new CodemodeSandbox({
      timeoutMs: Infinity,
      memoryLimitBytes: MEMORY_BYTES,
      globals: [
        { name: "__agent", execute: (args, { signal }) => this.agent(args, signal) },
        {
          name: "__declare",
          execute: (meta) => {
            this.declare(meta);
            return null;
          },
        },
        {
          name: "__log",
          execute: (text) => {
            this.log(typeof text === "string" ? text : String(text ?? ""));
            return null;
          },
        },
      ],
    });
    let outcome: Outcome;
    try {
      const result = await sandbox.execute(`${PRELUDE} ${scriptOf(this.start.script)}`, {
        signal: this.stopper.signal,
        store: this.start.args !== undefined ? { args: this.start.args } : {},
      });
      const output = result.output.flatMap((item) => (item.type === "text" ? [item.text] : []));
      if (result.ok) outcome = { status: "done", value: result.value, output, marked: false };
      else if (result.error.kind === "aborted") outcome = { status: "stopped", output, marked: false };
      else {
        const line = Number(/codemode\.js:(\d+):\d+/.exec(result.error.stack ?? "")?.[1]);
        const name = result.error.name && result.error.name !== "Error" ? `${result.error.name}: ` : "";
        // QuickJS names neither the name nor, for a function, its line; the likeliest one is one of the script's own.
        const syntax = result.error.name === "SyntaxError";
        const twice = syntax && result.error.message === REDECLARED ? ` (a name is declared twice; ${GIVEN} are declared already)` : "";
        const imported = syntax && IMPORT.test(this.start.script) ? ` (a script imports nothing: ${GIVEN} are declared already)` : "";
        outcome = {
          status: "error",
          output,
          error: result.error.kind === "script" ? `${name}${result.error.message}${twice}${imported}` : `the sandbox failed (${result.error.kind}): ${result.error.message}`,
          ...(Number.isInteger(line) && line > 0 ? { line } : {}),
          marked: false,
        };
      }
    } catch (e) {
      outcome = { status: "error", output: [], error: `the sandbox failed: ${(e as Error)?.message ?? String(e)}`, marked: false };
    } finally {
      await sandbox.close().catch(() => undefined);
    }
    // Calls the script never waited for were stopped as it ended (their signal): their ends are written before the run's.
    await Promise.allSettled([...this.working]);
    outcome.marked = this.marked;
    let result: string | undefined;
    try {
      result = outcome.status === "done" ? valueText(outcome.value) : undefined;
    } catch (e) {
      // A value too deep, or too odd, to be said as JSON: the run fails with why, rather than never settling.
      outcome = { status: "error", output: outcome.output, error: `its result cannot be said as JSON: ${(e as Error)?.message ?? String(e)}`, marked: outcome.marked };
    }
    this.view.status = outcome.status;
    this.view.until = Date.now();
    if (outcome.error) this.view.error = outcome.line ? `Line ${outcome.line}: ${outcome.error}` : outcome.error;
    if (result !== undefined) this.view.result = result.length > RESULT_CHARS ? result.slice(0, RESULT_CHARS) : result;
    const printed = outcome.output.join("\n");
    if (printed) this.view.output = printed.length > RESULT_CHARS ? printed.slice(0, RESULT_CHARS) : printed;
    this.deps.changed(this, true);
    return outcome;
  }

  /**
   * The script's `meta`: its phases come first, in its order, before any agent has started in them (one already begun
   * and not listed after them), and its name names the run where the call named nothing. It only says how the run is
   * shown, so one that cannot be read is said in the log and the run goes on without it.
   */
  private declare(raw: unknown): void {
    let meta: ReturnType<typeof checkMeta>;
    try {
      meta = checkMeta(raw);
    } catch (e) {
      this.log(`The script's meta was left out: ${(e as Error).message}.`);
      return;
    }
    const listed = new Set(meta.phases.map((p) => p.title));
    this.view.phases = [...meta.phases, ...this.view.phases.filter((p) => !listed.has(p.title))];
    if (!this.start.name && meta.name) this.view.name = meta.name;
    this.deps.changed(this, false);
  }

  /** A name no other agent of the phase has, so each is told apart in its list: one given again gets the next number ("fix", "fix 2"). */
  private labelOf(wanted: string, phase: string | undefined): string {
    const taken = new Set(this.view.agents.filter((a) => a.phase === phase).map((a) => a.label));
    let label = wanted;
    for (let i = 2; taken.has(label); i++) label = `${wanted} ${i}`;
    return label;
  }

  /** `agent()`: its answer, a reused one at once, or null where it failed or was stopped. */
  private async agent(raw: unknown, signal: AbortSignal): Promise<{ value: unknown }> {
    const request = checkRequest(raw);
    if (this.started >= this.start.maxAgents) {
      throw new Error(`A workflow may start at most ${this.start.maxAgents} agents in all, counting every agent of the run and not only those at work at once (Settings → Subagents), so "${request.label ?? request.prompt.slice(0, 40)}" was not started`);
    }
    const n = ++this.started;
    const view: AgentView = { n, label: this.labelOf(request.label ?? `Agent ${n}`, request.phase), ...(request.phase ? { phase: request.phase } : {}), status: "queued" };
    if (request.phase && !this.view.phases.some((p) => p.title === request.phase)) this.view.phases.push({ title: request.phase });
    this.view.agents.push(view);
    // Asked of the model it would run on now: a resume after the chat's subagents were moved to another model asks again.
    const model = request.model ?? this.deps.model();
    const asked: AgentRequest = { ...request, ...(model ? { model } : {}) };
    const key = keyOf(asked);
    const nth = this.seen.get(key) ?? 0;
    this.seen.set(key, nth + 1);
    // The answer of the call at the same place among those that ask the same, whatever order they finished in.
    const kept = this.start.reuse.find((one) => one.key === key && one.nth === nth);
    if (kept) {
      this.results.push(kept);
      if (kept.marked) this.marked = true;
      this.settle(view, "reused");
      return { value: kept.value };
    }
    this.deps.changed(this, false);
    const work = this.live(asked, key, nth, view, signal);
    this.working.add(work);
    try {
      return await work;
    } finally {
      this.working.delete(work);
    }
  }

  private settle(view: AgentView, status: AgentStatus, error?: string): void {
    view.status = status;
    view.until = Date.now();
    if (error) view.error = error;
    this.deps.changed(this, true);
  }

  /** One agent at work in a child chat of its own, from its slot to its end. */
  private async live(request: AgentRequest, key: string, nth: number, view: AgentView, signal: AbortSignal): Promise<{ value: unknown }> {
    const { chats, events } = this.deps;
    const givenUp = () => this.stopping || signal.aborted;
    const release = await takeSlot(this.deps.limit, givenUp, (wake) => {
      signal.addEventListener("abort", wake, { once: true });
      this.stopper.signal.addEventListener("abort", wake, { once: true });
      return () => {
        signal.removeEventListener("abort", wake);
        this.stopper.signal.removeEventListener("abort", wake);
      };
    });
    // Stopped as its slot came: it starts nothing, and gives the slot back.
    if (!release || givenUp()) {
      release?.();
      this.settle(view, "stopped", "stopped before it started");
      return { value: null };
    }
    let id: string | undefined;
    let runner: Runner | undefined;
    let byPerson = false;
    const off: (() => void)[] = [];
    try {
      const model = request.model ?? this.deps.model();
      const { chat: child, fell } = makeChild(chats, this.start.chat, { title: view.label, listed: false, model, inheritMode: this.deps.inheritMode() });
      id = child.id;
      const own = id;
      busy.add(own);
      view.id = own;
      events.emit(START, {
        id: own,
        label: view.label,
        toolCallId: this.start.toolCallId,
        input: true,
        stop: true,
        detail: model ? `Starting on ${model.provider}/${model.id}` : "Starting",
        chat: own,
        ...(this.start.background ? { detached: true } : {}),
      });
      view.status = "running";
      view.since = Date.now();
      this.deps.changed(this, false);
      if (fell) this.log(`${view.label}: the chat's mode, ${fell}, is not there for it, so it works in Standard mode.`);
      const stopNow = () => runner?.stop();
      off.push(events.on(INPUT, (d) => d?.id === own && typeof d.text === "string" && void runner?.send(d.text)));
      off.push(
        events.on(STOP, (d) => {
          if (d?.id !== own) return;
          byPerson = true;
          stopNow();
        }),
      );
      signal.addEventListener("abort", stopNow);
      off.push(() => signal.removeEventListener("abort", stopNow));
      const ask = (text: string) => {
        runner = startRunner(chats, own, text, this.deps.hear);
        // Stopped before it was handed the task: it stops as it starts.
        if (givenUp()) runner.stop();
        return runner.finished;
      };
      let ended = await ask(taskText(request));
      let marked = ended.marked === true;
      let status: Status = ended.status;
      let failure = status === "error" ? ended.failure ?? "it ended early" : undefined;
      let value: unknown = ended.answer;
      if (status === "done" && request.schema) {
        let checked = checkAnswer(request.schema, ended.answer);
        if (!checked.ok && !givenUp()) {
          this.log(`${view.label}: its answer did not match its schema (${checked.errors.join("; ")}), so it was asked once more.`);
          ended = await ask(repairText(checked.errors));
          marked ||= ended.marked === true;
          status = ended.status;
          if (status === "done") checked = checkAnswer(request.schema, ended.answer);
          else failure = status === "error" ? ended.failure ?? "it ended early" : undefined;
        }
        if (status === "done") {
          if (checked.ok) value = checked.value;
          else {
            status = "error";
            failure = `its answer did not match its schema: ${checked.errors.join("; ")}`;
          }
        }
      }
      if (marked) this.marked = true;
      events.emit(END, { id: own, status, ...(failure ? { error: failure } : {}) });
      if (status === "done") {
        this.results.push({ key, nth, value, ...(marked ? { marked: true as const } : {}) });
        this.settle(view, "done");
        return { value };
      }
      if (status === "stopped") {
        this.settle(view, "stopped", byPerson ? "stopped by you" : undefined);
        if (byPerson) this.log(`${view.label} was stopped: the script gets null for it.`);
      } else {
        this.settle(view, "error", failure);
        this.log(`${view.label} failed: ${failure}. The script gets null for it.`);
      }
      return { value: null };
    } catch (e) {
      // Its chat could not be made, or its start could not be said: nothing ran.
      const why = (e as Error)?.message ?? String(e);
      if (id) events.emit(END, { id, status: "error", error: why });
      this.settle(view, "error", why);
      this.log(`${view.label} could not start: ${why}. The script gets null for it.`);
      return { value: null };
    } finally {
      off.forEach((f) => f());
      release();
      if (id) busy.delete(id);
    }
  }
}

/** How a count of agents is said: "3 agents: 2 finished, 1 failed". */
function counted(agents: AgentView[]): string {
  const by = (status: AgentStatus) => agents.filter((a) => a.status === status).length;
  const parts = [
    [by("done"), "finished"],
    [by("reused"), "reused"],
    [by("error"), "failed"],
    [by("stopped"), "stopped"],
    [by("running") + by("queued"), "unfinished"],
  ]
    .filter(([n]) => (n as number) > 0)
    .map(([n, word]) => `${n} ${word}`);
  return `${agents.length === 1 ? "1 agent" : `${agents.length} agents`}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}

/** A value the script returned, as text: a string as it is, anything else as JSON. */
const valueText = (value: unknown): string | undefined => (value === undefined ? undefined : typeof value === "string" ? value : JSON.stringify(value, null, 2));

/** What the agent that called the workflow is told of how it ended: its result, or why there is none, and how to resume. */
export function resultText(view: RunView, outcome: Outcome, kept: number): string {
  const head =
    outcome.status === "done"
      ? `Workflow "${view.name}" finished (run ${view.id}, ${counted(view.agents)}).`
      : outcome.status === "stopped"
        ? // Its card's Stop, the Swarm panel's or the chat's: the only stops an agent reads of (a session's end and a deleted chat leave none to).
          `Workflow "${view.name}" was stopped by the person (run ${view.id}, ${counted(view.agents)}). Don't run it again unless they ask.`
        : `Workflow "${view.name}" failed${outcome.line ? ` at line ${outcome.line}` : ""}: ${outcome.error} (run ${view.id}, ${counted(view.agents)}).`;
  const troubles = view.agents.filter((a) => a.status === "error" || (a.status === "stopped" && a.error)).map((a) => `- ${a.label}: ${a.status === "error" ? "failed" : "stopped"}${a.error ? `: ${a.error}` : ""}`);
  const parts = [head];
  if (troubles.length) parts.push(`Agents that gave the script null:\n${troubles.join("\n")}`);
  if (outcome.status === "done") {
    const value = valueText(outcome.value);
    if (outcome.output.length) parts.push(`Output:\n${outcome.output.join("\n")}`);
    parts.push(value === undefined ? "(The script returned nothing.)" : `Result:\n${value}`);
  } else if (kept) {
    parts.push(`What ${kept === 1 ? "one agent" : `${kept} agents`} gave is kept: call workflow with resume: "${view.id}" (and the script fixed, if it needs to be) to run it again without redoing them.`);
  }
  const text = parts.join("\n\n");
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}\n\n(Cut at ${RESULT_CHARS} characters: return less, or have the agents write what is long to files.)` : text;
}
