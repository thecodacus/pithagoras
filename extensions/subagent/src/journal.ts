import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { writeOwn } from "./settings";

/**
 * What the extension keeps of each run of a workflow (workflow.ts), in its own folder (`portal.dataDir()`), which no
 * agent can write: `workflows/<chat>/<run>.json`. A run's card is drawn from it after the page is reloaded, and a run
 * that ended (stopped, failed, cut off by a restart) is resumed from the results it holds. Each chat keeps its latest
 * KEPT_RUNS; they go with the chat.
 */

/** How one agent of a run stands: waiting for a slot, at work, how it ended, or `reused`, taken from the run resumed. */
export type AgentStatus = "queued" | "running" | "done" | "error" | "stopped" | "reused";

/** One agent of a run, as its card shows it. `id` is its chat's, once it has one. */
export interface AgentView {
  n: number;
  label: string;
  phase?: string;
  status: AgentStatus;
  id?: string;
  since?: number;
  until?: number;
  /** Why it failed or gave nothing. */
  error?: string;
}

/** A phase of a run: its title, and what its script's `meta` says it does. */
export interface PhaseView {
  title: string;
  detail?: string;
}

/** A run as its card shows it: what the extension sends the pages open on its chat. */
export interface RunView {
  id: string;
  chat: string;
  name: string;
  /** The call of the `workflow` tool that started it, whose card this is. */
  toolCallId: string;
  /** `interrupted`: the portal stopped while it ran. */
  status: "running" | "done" | "error" | "stopped" | "interrupted";
  since: number;
  until?: number;
  /** The phases: those its script's `meta` lists, in its order, from the start; then any other, as its first agent starts. */
  phases: PhaseView[];
  agents: AgentView[];
  /** The script's `log()` lines, the latest LOG_LINES. */
  log: string[];
  /** Why it failed, with the script's line where it says. */
  error?: string;
  /** The run it reused the results of. */
  resumedFrom?: string;
  /** What the script returned, as text (JSON for any other value), cut at RESULT_CHARS: what the Swarm panel shows of it. */
  result?: string;
  /** What the script printed (`text()`, `console.*`), a line each, cut at RESULT_CHARS: the agent gets it with the result. */
  output?: string;
}

/** What an agent that finished gave the script, by what it was asked (workflow.ts `keyOf`). */
export interface Kept {
  key: string;
  /** Which of the run's calls that ask the same it answered, the first 0: a resume gives it to the call at that place. */
  nth: number;
  value: unknown;
  /** It had read outside content (`ChildRun.marked`). */
  marked?: true;
}

/** A run as it is kept. */
export interface Journal {
  format: 1;
  view: RunView;
  script: string;
  args?: unknown;
  results: Kept[];
}

/** How many runs a chat keeps: the latest. */
export const KEPT_RUNS = 20;
/** How many `log()` lines a run keeps: the latest. */
export const LOG_LINES = 50;

let root: string | undefined;

/** The folder of a chat's runs. Chat and run ids are the portal's and the extension's own, never a path of the agent's. */
const folder = (chat: string) => {
  if (!root) throw new Error("The workflow journal is not open");
  return path.join(root, encodeURIComponent(chat));
};
const fileOf = (chat: string, run: string) => path.join(folder(chat), `${encodeURIComponent(run)}.json`);

/**
 * Opens the journal in `dir`, as the server half starts. A run that says it is running was cut off: nothing runs it
 * now, so it is marked `interrupted`, to be resumed.
 */
export function openJournal(dir: string): void {
  root = path.join(dir, "workflows");
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (const chat of readdirSync(root)) {
    for (const journal of readAll(decodeURIComponent(chat))) {
      if (journal.view.status !== "running") continue;
      journal.view.status = "interrupted";
      journal.view.until ??= Date.now();
      for (const agent of journal.view.agents) if (agent.status === "queued" || agent.status === "running") agent.status = "stopped";
      writeJournal(journal);
    }
  }
}

/** Writes a run as it stands, and lets the chat's oldest go past KEPT_RUNS. */
export function writeJournal(journal: Journal): void {
  // A run of a deleted chat that settles after it is gone writes nothing: its runs went with it.
  if (forgotten.has(journal.view.chat)) return;
  mkdirSync(folder(journal.view.chat), { recursive: true, mode: 0o700 });
  writeOwn(fileOf(journal.view.chat, journal.view.id), journal);
  const all = readAll(journal.view.chat);
  for (const old of all.slice(0, Math.max(0, all.length - KEPT_RUNS))) rmSync(fileOf(old.view.chat, old.view.id), { force: true });
}

/** A run of the chat's, or nothing for one it does not have. */
export function readJournal(chat: string, run: string): Journal | undefined {
  try {
    const read = JSON.parse(readFileSync(fileOf(chat, run), "utf8"));
    return read?.format === 1 && read.view?.chat === chat ? (read as Journal) : undefined;
  } catch {
    return undefined;
  }
}

/** The chat's runs, oldest first. One that cannot be read is left out. */
export function readAll(chat: string): Journal[] {
  const dir = folder(chat);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .map((name) => readJournal(chat, decodeURIComponent(name.slice(0, -".json".length))))
    .filter((journal): journal is Journal => !!journal)
    .sort((a, b) => a.view.since - b.view.since);
}

/** The chats deleted while the half runs: a run of theirs still settling writes nothing. */
const forgotten = new Set<string>();

/** Every run of a deleted chat goes with it, and none of its runs writes again. */
export function forgetRuns(chat: string): void {
  forgotten.add(chat);
  rmSync(folder(chat), { recursive: true, force: true });
}

/** The runs of chats deleted while the half was off, which told it nothing, go as it starts: the chats whose runs went. */
export function pruneRuns(exists: (chat: string) => boolean): string[] {
  if (!root) throw new Error("The workflow journal is not open");
  const gone = readdirSync(root)
    .map((name) => decodeURIComponent(name))
    .filter((chat) => !exists(chat));
  for (const chat of gone) rmSync(folder(chat), { recursive: true, force: true });
  return gone;
}
