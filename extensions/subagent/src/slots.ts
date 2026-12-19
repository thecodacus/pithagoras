/**
 * The slots every subagent of the process takes one of while it runs, a `subagent` call's and a workflow's agents
 * alike (pi.ts, workflow.ts), and the child chats busy with a task. Shared by every copy of this extension in the
 * process, on `globalThis`: pi loads it once per conversation, and the limit is on how many models run, not on how
 * many run in one chat.
 */
/** How many hold a slot now, and who waits for one. */
export const slots: { running: number; waiting: (() => void)[] } = ((globalThis as any)[Symbol.for("pithagoras-subagent:slots")] ??= {
  running: 0,
  waiting: [],
});

/**
 * A slot, once one is free; its release hands it on. Undefined when `given
 * up` said so first — the parent stopped, the session ended. `onGiveUp` is
 * given, once, what wakes it to look again, and may hand back how to stop
 * listening: the wait leaves nothing behind in the shared list or on the signal.
 */
export async function takeSlot(limit: () => number, givenUp: () => boolean, onGiveUp: (wake: () => void) => (() => void) | void): Promise<(() => void) | undefined> {
  let waiting: (() => void) | undefined;
  const cancel = () => waiting?.();
  const unlisten = onGiveUp(cancel);
  try {
    while (slots.running >= limit()) {
      if (givenUp()) return undefined;
      await new Promise<void>((wake) => {
        waiting = wake;
        slots.waiting.push(wake);
      });
      // Woken by a release, the list was emptied; by giving up, this one is still in it.
      const at = waiting ? slots.waiting.indexOf(waiting) : -1;
      if (at >= 0) slots.waiting.splice(at, 1);
      waiting = undefined;
    }
    if (givenUp()) return undefined;
  } finally {
    unlisten?.();
  }
  slots.running++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    slots.running--;
    // All of them look again, in the order they came: the limit may have
    // been raised meanwhile, and one woken for nothing waits again.
    slots.waiting.splice(0).forEach((wake) => wake());
  };
}

/** Everyone waiting looks again: one of them has given up. */
export const wakeAll = () => slots.waiting.splice(0).forEach((wake) => wake());

/**
 * The child chats busy with a task here: made or continued, and not over yet. Shared as the slots are, for every chat
 * in the process: one that is busy is not given a second task by a chat's pi loaded again meanwhile.
 */
export const busy: Set<string> = ((globalThis as any)[Symbol.for("pithagoras-subagent:busy")] ??= new Set<string>());
