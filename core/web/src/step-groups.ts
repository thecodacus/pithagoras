import { toolName } from "./tool-activity";
import type { Item } from "./transcript";
import { assistantText } from "./voice";

type AssistantItem = Extract<Item, { kind: "assistant" }>;
type ToolItem = Extract<Item, { kind: "tool" }>;

/**
 * One step of the agent's work, as a group holds it: a stretch of reasoning (an
 * answer's `thinking`; its words, where it has any, are a row of their own after
 * the group), or a tool call.
 */
export type Step = AssistantItem | ToolItem;

/**
 * A row of the conversation as the chat draws it: an entry on its own, or the
 * steps the agent took one after another between the things it said.
 */
export type Row = { kind: "item"; item: Item } | { kind: "steps"; id: string; steps: Step[] };

/**
 * The conversation's rows, each run of reasoning and tool calls in one group.
 *
 * What the agent says ends a run, as does anything else in the conversation (a
 * message, a notice, a compaction), and the next step starts another. So does a
 * call that shows the person something (see `standsAlone`): it is drawn on its
 * own as a reply is, not folded away with the work around it.
 *
 * An answer is one entry, its reasoning and its words: the reasoning is a step,
 * and the words a row after the group it ends. Words that say nothing (the blank
 * lines a model can write before a call, a stray tag the page takes out) are no
 * words: they neither end a run nor make a row. The message that only called
 * tools has neither, and is no row at all.
 *
 * A group is called by the step of it that was seen first, by `seen`, which
 * keeps the order steps were seen in from one call to the next: what the group
 * keeps of itself, open or shut, stays with it as steps are added after it, and
 * as earlier ones are, when the start of a run is loaded after the rest. Seen all
 * at once, as a conversation opened again is, a group is called by its first
 * step, the one it was called by as it streamed. `from` is the first entry drawn
 * (the chat draws the end of a long conversation): what is before it is left
 * out, but a group with a step at or after it is drawn whole, so that it says how
 * many steps it has and does not grow inside itself as more of it is drawn.
 */
export function groupSteps(
  items: readonly Item[],
  views: ReadonlySet<string> = new Set(),
  from = 0,
  seen: Map<string, number> = new Map(),
): Row[] {
  const rows: Row[] = [];
  let run: { steps: Step[]; drawn: boolean } | undefined;
  const step = (item: Step, drawn: boolean) => {
    if (!seen.has(item.id)) seen.set(item.id, seen.size);
    run ??= { steps: [], drawn };
    run.steps.push(item);
    run.drawn ||= drawn;
  };
  const end = () => {
    if (run?.drawn) {
      const named = run.steps.reduce((a, b) => (seen.get(b.id)! < seen.get(a.id)! ? b : a));
      rows.push({ kind: "steps", id: `steps:${named.id}`, steps: run.steps });
    }
    run = undefined;
  };
  items.forEach((item, at) => {
    const drawn = at >= from;
    if (item.kind === "tool" && !standsAlone(item, views)) return step(item, drawn);
    if (item.kind === "assistant") {
      if (item.thinking) step(item, drawn);
      if (!assistantText(item).trim()) return;
    }
    end();
    if (drawn) rows.push({ kind: "item", item });
  });
  end();
  return rows;
}

/**
 * Whether a call is something the person is shown, not a step of the work: it
 * gave them files (a picture, a clip, a file to save, drawn under its card), the
 * guard flagged what it returned and asks them about it, or it is a call of one
 * of `views`, the tools whose extension draws them a view of their own
 * (`chat.tool` with `shows`), by the tool's name as that is matched.
 */
export const standsAlone = (item: ToolItem, views: ReadonlySet<string>): boolean =>
  Boolean(item.files || item.flagged) || views.has(toolName(item.name, item.args));

/** The calls in `steps` that failed, as their cards say: not one the run was stopped in the middle of. */
export const failedSteps = (steps: readonly Step[]): number =>
  steps.filter((step) => step.kind === "tool" && step.status === "error" && !step.interrupted).length;

/**
 * Of `count` pictures in a row of `room` pixels, each `size` wide with `gap` between, the first one drawn: the first
 * of all (0) when they fit, or else the first of the last ones that fit beside a "+N" in the place of one, N being the
 * ones before it. The row has room for one at least.
 */
export function firstShownPicture(count: number, room: number, size: number, gap: number): number {
  const fits = Math.max(1, Math.floor((room + gap) / (size + gap)));
  return count <= fits ? 0 : count - (fits - 1);
}
