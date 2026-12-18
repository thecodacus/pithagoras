import type { Chat } from "@pithagoras/extension-api/server";
import type { ChildChats } from "./runner";

/** What a chat that is in no mode stores, and what a child chat is put in to be in none. */
export const STANDARD = "standard";

/**
 * A child chat of `parent` for a subagent to work in: in its parent's mode where `inheritMode` says so (code mode, a
 * mode the person made, an extension's), else in Standard; in Standard too where its parent's mode is not there for a
 * child (its extension is off, the person's mode is gone), which `fell` names for the result to say.
 */
export function makeChild(
  chats: ChildChats,
  parent: string,
  options: { title: string; listed: boolean; model?: { provider: string; id: string }; inheritMode: boolean },
): { chat: Chat; fell?: string } {
  const parentMode = chats.get(parent)?.mode;
  const wantMode = !parentMode ? undefined : options.inheritMode ? parentMode : STANDARD;
  const make = (into: string | undefined) =>
    chats.create({ parent, title: options.title, listed: options.listed, ...(options.model ? { model: options.model } : {}), ...(into ? { mode: into } : {}) });
  try {
    return { chat: make(wantMode) };
  } catch (e) {
    // Only a refusal of the mode (core's say "mode"): any other reason is not the mode's, and is not hidden by a
    // second try that happens to work.
    if (!wantMode || wantMode === STANDARD || !(e instanceof TypeError) || !/\bmode\b/.test(e.message)) throw e;
    return { chat: make(STANDARD), fell: wantMode };
  }
}
