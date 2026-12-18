import { useSyncExternalStore } from "react";
import { portal } from "./portal";

/**
 * Swarm in a chat: the `workflow` tool's switch in that chat (workflow-tool.ts), shown at the bottom of its effort menu
 * (Swarm.tsx). `offered` where the chat can have it: the server half gives the tool to the chat (not to a subagent's
 * own chat, nor to a heartbeat), and the chat's tools list it (a portal that runs chats in containers has no
 * switches). Read and set through the portal's own switches (`/api/sessions/:id/tools`), so the chat's tools menu and
 * Swarm never disagree. Fetched with the chat (client.tsx), and again as the menu opens.
 */
export interface SwarmState {
  offered: boolean;
  on: boolean;
  /** A change is on its way. */
  busy?: boolean;
  /** Why the last change was not taken. */
  error?: string;
}

export const SWARM_TOOL = "workflow";

const held = new Map<string, SwarmState>();
const watchers = new Set<() => void>();

function put(chatId: string, state: SwarmState): void {
  held.set(chatId, state);
  for (const watcher of [...watchers]) watcher();
}

const watch = (watcher: () => void) => {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
};

/** The chat's tool switches, as the portal keeps them: the whole off list, which a change sends back whole. */
const toolsUrl = (chatId: string) => `/api/sessions/${encodeURIComponent(chatId)}/tools`;
type Tools = { tools: { name: string }[]; off: string[] };

/** How many changes each chat has had: an answer to an ask made before the latest, or come while one is saved, is let go. */
const changes = new Map<string, number>();

/** Asks how Swarm stands in a chat. One that cannot be asked (the half is off, the chat is new) is not offered. */
export function fetchSwarm(chatId: string): void {
  const at = changes.get(chatId) ?? 0;
  const current = () => (changes.get(chatId) ?? 0) === at && !held.get(chatId)?.busy;
  Promise.resolve()
    .then(() =>
      Promise.all([
        portal.api.json<{ offered: boolean }>(portal.api.url(`/chats/${encodeURIComponent(chatId)}/swarm`)),
        portal.api.json<Tools>(toolsUrl(chatId)),
      ]),
    )
    .then(
      ([{ offered }, tools]) => {
        if (!current()) return;
        const listed = tools.tools.some((tool) => tool.name === SWARM_TOOL);
        put(chatId, { offered: offered === true && listed, on: listed && !tools.off.includes(SWARM_TOOL) });
      },
      () => current() && put(chatId, { offered: false, on: false }),
    );
}

/** Switches Swarm in a chat: its switches read afresh, and sent back with the tool's changed. */
export async function setSwarm(chatId: string, on: boolean): Promise<void> {
  const before = held.get(chatId) ?? { offered: true, on: !on };
  changes.set(chatId, (changes.get(chatId) ?? 0) + 1);
  put(chatId, { ...before, on, busy: true, error: undefined });
  try {
    const { off } = await portal.api.json<Tools>(toolsUrl(chatId));
    const next = on ? off.filter((name) => name !== SWARM_TOOL) : [...new Set([...off, SWARM_TOOL])];
    const saved = await portal.api.json<{ off: string[] }>(toolsUrl(chatId), { method: "PUT", body: JSON.stringify({ off: next }) });
    put(chatId, { offered: true, on: !saved.off.includes(SWARM_TOOL) });
  } catch (e) {
    // Put back as it was, and said why.
    put(chatId, { ...before, busy: false, error: (e as Error).message });
  }
}

/** How Swarm stands in a chat, drawn again when that changes; nothing until it has been asked. */
export const useSwarm = (chatId: string): SwarmState | undefined => useSyncExternalStore(watch, () => held.get(chatId));
