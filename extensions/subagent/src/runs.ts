import { useSyncExternalStore } from "react";
import type { RunView } from "./journal";
import { portal } from "./portal";

/**
 * The runs of a workflow (workflow.ts) of each chat, as the server half tells the pages open on it: all of a chat's
 * that it keeps as a page opens the chat (`workflows`), then each that changes (`workflow`). A run's card is drawn from
 * them (WorkflowCard.tsx). Heard from the moment the module is called, as the portal hands over what came before.
 */

const byChat = new Map<string, Map<string, RunView>>();
const watchers = new Set<() => void>();

const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};

const isRun = (value: unknown): value is RunView =>
  !!value && typeof (value as RunView).id === "string" && typeof (value as RunView).toolCallId === "string" && Array.isArray((value as RunView).agents);

/** Listens for what the server half says of runs: called once, as the module is. */
export function hearRuns(): void {
  portal.server.on((chatId, data) => {
    const said = data as { type?: string; run?: unknown; runs?: unknown };
    if (said?.type === "workflows" && Array.isArray(said.runs)) {
      byChat.set(chatId, new Map(said.runs.filter(isRun).map((run) => [run.id, run])));
    } else if (said?.type === "workflow" && isRun(said.run)) {
      const runs = new Map(byChat.get(chatId) ?? []);
      runs.set(said.run.id, said.run);
      byChat.set(chatId, runs);
    } else return;
    for (const watcher of [...watchers]) watcher();
  });
}

/** The run a call of the tool started, by the call's id: drawn again when it changes. */
export const useRun = (chatId: string, callId: string | undefined): RunView | undefined =>
  useSyncExternalStore(watch, () => (callId ? [...(byChat.get(chatId)?.values() ?? [])].find((run) => run.toolCallId === callId) : undefined));

/** Each chat's runs as a list, made again only when its runs changed: a hook's answer must stay the same until then. */
const lists = new WeakMap<Map<string, RunView>, RunView[]>();
const NONE: RunView[] = [];

/** A chat's runs, the oldest first: drawn again when one of them changes. */
export const useRuns = (chatId: string): RunView[] =>
  useSyncExternalStore(watch, () => {
    const runs = byChat.get(chatId);
    if (!runs) return NONE;
    let list = lists.get(runs);
    if (!list) lists.set(runs, (list = [...runs.values()].sort((a, b) => a.since - b.since)));
    return list;
  });
