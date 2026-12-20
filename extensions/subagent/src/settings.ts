import { closeSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * The subagents' settings, the same for every chat: how a subagent runs against its parent, how many run at once,
 * the model they run on unless a chat says another, whether their chats are kept, whether they work in their chat's
 * mode, how many agents one workflow may start, and whether a workflow runs in the background. Kept in `settings.json`
 * in the extension's own folder (`portal.dataDir()`), each left out while it is what the tool does without being told:
 * interrupt, one at a time, the chat's own model, chats not kept, the chat's mode, 20 agents a workflow, workflows in
 * the background.
 */

/** How a subagent runs against its parent: the call waits for its answer, or returns at once and the answer comes later. */
export type Mode = "interrupt" | "background";

export interface Settings {
  mode: Mode;
  /** How many run at once, across every chat in the portal: from 1 to MAX_PARALLEL. */
  maxParallel: number;
  /** What they run on unless a chat says: "auto", the model the chat is on, or "provider/model". */
  model: string;
  /**
   * Whether a subagent's chat is kept: listed under its chat as a sub-chat, and continued by its id. Otherwise it is
   * found by its id alone, and not continued once it has ended. Either way it goes when its chat is deleted.
   */
  keep: boolean;
  /**
   * Whether a subagent's chat is made in the mode of the chat it works for (code mode, a mode the person made, an
   * extension's), with that mode's tools and instructions. Otherwise it works in Standard mode, with the tools Standard
   * gives. A kept subagent keeps the mode it was made in.
   */
  inheritMode: boolean;
  /** How many agents one run of a workflow may start (workflow.ts): from 1 to MAX_WORKFLOW_AGENTS. */
  maxWorkflowAgents: number;
  /**
   * Whether a `workflow` call returns at once, its result going to the agent later as a message, whatever `mode`
   * says of a subagent. Otherwise the call waits for the script's result, and the chat's Stop stops the run.
   */
  workflowBackground: boolean;
}

/** The most that may run at once: each is a model running. */
export const MAX_PARALLEL = 16;

/** The most agents one workflow may be allowed to start. */
export const MAX_WORKFLOW_AGENTS = 200;

export const DEFAULTS: Settings = { mode: "interrupt", maxParallel: 1, model: "auto", keep: false, inheritMode: true, maxWorkflowAgents: 20, workflowBackground: true };

/** "auto", or "provider/model". */
export const isModelChoice = (value: unknown): value is string => typeof value === "string" && (value === "auto" || /^[^/\s]+\/\S+$/.test(value));

/**
 * What is stored, read as the tool reads it: what it cannot read is the default. A limit above the most allowed is
 * the most allowed, as a hand-edited file or an old setting may say.
 */
export function settingsOf(stored: unknown): Settings {
  const kept = stored && typeof stored === "object" ? (stored as Record<string, unknown>) : {};
  const n = Number(kept.maxParallel);
  const agents = Number(kept.maxWorkflowAgents);
  return {
    mode: kept.mode === "background" ? "background" : "interrupt",
    maxParallel: Number.isInteger(n) && n >= 1 ? Math.min(n, MAX_PARALLEL) : 1,
    model: isModelChoice(kept.model) ? kept.model : "auto",
    keep: kept.keep === true,
    inheritMode: kept.inheritMode !== false,
    maxWorkflowAgents: Number.isInteger(agents) && agents >= 1 ? Math.min(agents, MAX_WORKFLOW_AGENTS) : DEFAULTS.maxWorkflowAgents,
    workflowBackground: kept.workflowBackground !== false,
  };
}

/** What a change asks for, checked: each it names, valid, or an Error that says what is wrong. */
export function checkChange(body: unknown): Partial<Settings> {
  const { mode, maxParallel, model, keep, inheritMode, maxWorkflowAgents, workflowBackground } = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  if (mode !== undefined && mode !== "interrupt" && mode !== "background") throw new Error("mode must be interrupt or background");
  if (maxParallel !== undefined && !(Number.isInteger(maxParallel) && (maxParallel as number) >= 1 && (maxParallel as number) <= MAX_PARALLEL)) {
    throw new Error(`maxParallel must be a whole number from 1 to ${MAX_PARALLEL}`);
  }
  if (model !== undefined && !isModelChoice(model)) throw new Error('model must be "auto" or provider/model');
  if (keep !== undefined && typeof keep !== "boolean") throw new Error("keep must be true or false");
  if (inheritMode !== undefined && typeof inheritMode !== "boolean") throw new Error("inheritMode must be true or false");
  if (maxWorkflowAgents !== undefined && !(Number.isInteger(maxWorkflowAgents) && (maxWorkflowAgents as number) >= 1 && (maxWorkflowAgents as number) <= MAX_WORKFLOW_AGENTS)) {
    throw new Error(`maxWorkflowAgents must be a whole number from 1 to ${MAX_WORKFLOW_AGENTS}`);
  }
  if (workflowBackground !== undefined && typeof workflowBackground !== "boolean") throw new Error("workflowBackground must be true or false");
  return {
    ...(mode !== undefined ? { mode } : {}),
    ...(maxParallel !== undefined ? { maxParallel: maxParallel as number } : {}),
    ...(model !== undefined ? { model } : {}),
    ...(keep !== undefined ? { keep } : {}),
    ...(inheritMode !== undefined ? { inheritMode } : {}),
    ...(maxWorkflowAgents !== undefined ? { maxWorkflowAgents: maxWorkflowAgents as number } : {}),
    ...(workflowBackground !== undefined ? { workflowBackground } : {}),
  };
}

let file: string | undefined;
/** As it is in the file: what is left out there is left out here, so a hand-off can tell what the person never said. */
let kept: Record<string, unknown> = {};

/** Reads the settings from `dir`, as the half starts. Nothing there yet is nothing said. */
export function openStore(dir: string): void {
  file = path.join(dir, "settings.json");
  try {
    const read = JSON.parse(readFileSync(file, "utf8"));
    kept = read && typeof read === "object" && !Array.isArray(read) ? read : {};
  } catch {
    kept = {};
  }
}

/** The settings now, as the tool reads them. */
export const settings = (): Settings => settingsOf(kept);

/** What a hand-off gave, and is still what is kept: the file has it beside the settings, under `handedOver`. */
const handedOver = (): Record<string, unknown> => {
  const given = kept.handedOver;
  return given && typeof given === "object" && !Array.isArray(given) ? (given as Record<string, unknown>) : {};
};

/**
 * Which of them the person has said, rather than left at the default or taken from pi's settings (a hand-off gives
 * what the person said there, and a later one, after going back, is newer than that).
 */
export const said = (key: keyof Settings): boolean => kept[key] !== undefined && kept[key] !== handedOver()[key];

/**
 * Saves `next`, each left out where it is the default (writeOwn). `given` is what a hand-off gave with it; of what an
 * earlier one gave, what is still kept as it was given stays marked so.
 */
export function saveSettings(next: Settings, given: Partial<Settings> = {}): void {
  if (!file) throw new Error("The subagent's settings are not open");
  const stored: Record<string, unknown> = {};
  if (next.mode !== DEFAULTS.mode) stored.mode = next.mode;
  if (next.maxParallel !== DEFAULTS.maxParallel) stored.maxParallel = next.maxParallel;
  if (next.model !== DEFAULTS.model) stored.model = next.model;
  if (next.keep !== DEFAULTS.keep) stored.keep = next.keep;
  if (next.inheritMode !== DEFAULTS.inheritMode) stored.inheritMode = next.inheritMode;
  if (next.maxWorkflowAgents !== DEFAULTS.maxWorkflowAgents) stored.maxWorkflowAgents = next.maxWorkflowAgents;
  if (next.workflowBackground !== DEFAULTS.workflowBackground) stored.workflowBackground = next.workflowBackground;
  const handed = Object.fromEntries(Object.entries({ ...handedOver(), ...given }).filter(([key, value]) => stored[key] === value));
  if (Object.keys(handed).length) stored.handedOver = handed;
  writeOwn(file, stored);
  kept = stored;
}

/**
 * Writes `value` as JSON to `file`, for its owner alone (0600), put in place at once: a reader finds the old file or
 * the new one, and a crash after leaves the new one whole, not empty.
 */
export function writeOwn(file: string, value: unknown): void {
  const fd = openSync(`${file}.tmp`, "w", 0o600);
  try {
    writeFileSync(fd, JSON.stringify(value, null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(`${file}.tmp`, file);
}

/**
 * Takes `old` (what pi's settings held) as the settings, each where the person has said nothing of their own and it
 * differs from what is kept; the keys it took.
 */
export function takeSettings(old: Settings): (keyof Settings)[] {
  const own = settings();
  const taken = (Object.keys(old) as (keyof Settings)[]).filter((key) => !said(key) && old[key] !== own[key]);
  if (taken.length) {
    const given = Object.fromEntries(taken.map((key) => [key, old[key]]));
    saveSettings({ ...own, ...given }, given);
  }
  return taken;
}
