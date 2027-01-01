import { randomUUID } from "node:crypto";
import type { Chat } from "@pithagoras/extension-api/server";
import { flagged } from "./flagged";
import { readJournal, writeJournal, type RunView } from "./journal";
import { childModel } from "./pi";
import type { ChildChats, Hear } from "./runner";
import type { Settings } from "./settings";
import { resultText, WorkflowRun } from "./workflow";

/**
 * `workflow`: the agent hands a task to many agents at once, through a script it writes (workflow.ts). The person turns
 * it on per chat with Swarm, at the bottom of the effort menu (client.tsx), which is this tool's switch in the chat: it is
 * registered off until switched on (`offByDefault`), so it is in no chat's tools before the person asks for it.
 *
 * By default it runs in the background, whatever the settings' mode says of a subagent: the call returns at once, so the
 * chat is free while its agents work and the person can go on talking to its agent; the result arrives later as a
 * message that starts a turn, or waits for the one going on, and the chat's Stop leaves it running (its card and the
 * Swarm panel stop it). With "Workflows in the background" off in the settings the call waits for the script's
 * result, and the chat's Stop stops the run.
 */

/** The runs at work in the process, by their id: their cards, and their Stop (server.ts). */
export const liveRuns: Map<string, WorkflowRun> = ((globalThis as any)[Symbol.for("pithagoras-subagent:workflows")] ??= new Map<string, WorkflowRun>());

/** What the model is told of the tool: the script's functions, how many agents it may start and run at once, and how it returns. */
export function describeWorkflow(background: boolean, limit: number, maxAgents: number): string {
  const room = limit === 1 ? "Agents run one at a time; the rest wait their turn." : `At most ${limit} agents run at once; the rest wait.`;
  const when = background ? "It runs in the background: this call returns at once and the result arrives later as a message." : "The call waits for the script's result.";
  return [
    "Run a JavaScript script that splits a task across many agents in a fixed order, and get one result back: for work too big or too broad for one agent (a review from several sides, a sweep over many files, research across many sources). Each agent works in this chat's folder with tools of its own (it reads and changes the files there itself: name them, don't paste them) and a context of its own; it sees nothing of this chat, so give each prompt all it needs.",
    "In the script: agent(prompt, {label, phase, schema, model}) gives the agent's final answer as text, or with schema (a JSON Schema) the checked value, and null if it failed or was stopped. parallel([() => agent(...), ...]) gives every result once all are done (a thrown one is null). pipeline(items, stage1, stage2, ...) runs each item through the stages on its own, with no waiting between stages; a stage gets (previous, item, index), and a thrown one gives null. phase(title) puts the agents after it in that phase. label names the agent to the person: give each agent of a phase a name of its own (what it works on, or its round), as one given again is numbered. log(text) shows a line to the person. args is the args given. These six are declared already: don't declare them again. Return the result.",
    "The script may begin with export const meta = { name, phases: [{ title, detail }] }, a plain object: it names the run and lists its phases in order, so the person sees every phase from the start, the agents of each as a group of their own. A phase may be gone back to: an agent started in an earlier phase later (a review again after a fix, until it finds nothing) joins that phase's group.",
    `Plain JavaScript with top-level await, and no files, network, timers or require: the agents do that work. Leave model out unless asked. A run may start at most ${maxAgents} agents in all, however they are batched. ${room} ${when} Pass resume with the id of an earlier run to run it again, with a fixed script if need be: calls that ask the same as before get their earlier answers at once.`,
  ].join("\n\n");
}

/** What the server half gives the tool of a chat's pi. */
export interface WorkflowGiven {
  /** The chat whose pi it is. */
  chat: Pick<Chat, "id">;
  chats: ChildChats;
  settings: () => Settings;
  /** What this chat says its subagents run on (per-chat.ts). */
  chatModel?: () => string | undefined;
  hear?: Hear;
  /** Tells the pages open on the chat how a run stands (`portal.chats.send`). */
  show?: (run: RunView) => void;
  /** Says in the portal's log what went wrong outside any run's own work. */
  log?: (text: string) => void;
}

export default function workflowTool(pi: any, given: WorkflowGiven) {
  const { chat, chats, settings, hear } = given;
  const chatModel = given.chatModel ?? (() => undefined);
  // As `subagent` does: what the tool tells the model and what it does agree until the chat is loaded again.
  const { maxParallel, maxWorkflowAgents, workflowBackground: background } = settings();
  // This pi's runs: those in the background are stopped with its session, which nobody is left to tell.
  const mine = new Set<WorkflowRun>();

  pi.on?.("session_shutdown", () => {
    for (const run of mine) run.stop();
  });

  pi.registerTool({
    name: "workflow",
    label: "Swarm",
    description: describeWorkflow(background, maxParallel, maxWorkflowAgents),
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "Short title, e.g. Review the auth change" },
        script: { type: "string", description: "The script: plain JavaScript, top-level await" },
        args: { description: "Any JSON value, read in the script as args" },
        resume: { type: "string", description: "The id of an earlier run of this chat" },
      },
    },
    // The person turns it on in a chat (Swarm), or for every chat in Settings → Tools.
    offByDefault: true,
    // What it hands on goes to chats that have not read what this one read, as a `subagent` call's does.
    guard: { acts: ["delegate"] },

    async execute(toolCallId: string, params: { name?: string; script?: string; args?: unknown; resume?: string }, signal: AbortSignal | undefined, _onUpdate: unknown, ctx: any) {
      const resume = typeof params.resume === "string" && params.resume.trim() ? params.resume.trim() : undefined;
      const before = resume ? readJournal(chat.id, resume) : undefined;
      if (resume && !before) throw new Error(`There is no workflow run ${resume} in this chat.`);
      if (resume && liveRuns.get(resume)?.view.status === "running") throw new Error(`Workflow run ${resume} is still running: wait for it, or stop it, before you resume it.`);
      const script = typeof params.script === "string" && params.script.trim() ? params.script : before?.script;
      if (!script) throw new Error("Give the script to run, or the id of an earlier run to resume.");
      const name = (typeof params.name === "string" && params.name.trim()) || before?.view.name;
      let keptFailed = false;
      // How many finished answers the journal last kept: only those can a resume reuse, so only those are offered.
      let saved = 0;
      const run = new WorkflowRun(
        {
          id: `wf-${randomUUID().slice(0, 8)}`,
          chat: chat.id,
          ...(name ? { name } : {}),
          toolCallId,
          background,
          script,
          args: params.args !== undefined ? params.args : before?.args,
          reuse: before?.results ?? [],
          ...(before ? { resumedFrom: before.view.id } : {}),
          maxAgents: settings().maxWorkflowAgents,
        },
        {
          chats,
          hear,
          events: pi.events,
          model: () => childModel(chatModel(), ctx?.model, settings().model),
          inheritMode: () => settings().inheritMode,
          limit: () => settings().maxParallel,
          changed: (changed, settled) => {
            given.show?.(changed.view);
            if (!settled) return;
            try {
              writeJournal(changed.journal());
              saved = changed.results.length;
            } catch (e) {
              // The run goes on: only a resume of it, and its card after a reload, are without what was not kept.
              if (!keptFailed) given.log?.(`could not keep workflow run ${changed.view.id}: ${(e as Error).message}`);
              keptFailed = true;
            }
          },
        },
      );
      liveRuns.set(run.view.id, run);
      mine.add(run);
      given.show?.(run.view);
      try {
        writeJournal(run.journal());
      } catch (e) {
        given.log?.(`could not keep workflow run ${run.view.id}: ${(e as Error).message}`);
        keptFailed = true;
      }
      const ended = run.finished.finally(() => {
        liveRuns.delete(run.view.id);
        mine.delete(run);
      });
      const said = async () => {
        const outcome = await ended;
        const text = resultText(run.view, outcome, saved);
        return { outcome, text: outcome.marked ? flagged(text) : text };
      };

      if (background) {
        void said().then(({ outcome, text }) => {
          try {
            pi.sendMessage(
              // For the agent only: the person sees how the run ended on its card, and what it returned and printed in
              // the Swarm panel, so the chat does not say it again.
              { customType: "workflow", content: text, display: false, details: { run: run.view.id, status: outcome.status } },
              // A stop is the person's: it waits for them rather than starting a turn.
              outcome.status === "stopped" ? { deliverAs: "nextTurn" } : { deliverAs: "followUp", triggerTurn: true },
            );
          } catch {
            // The session it belonged to is gone: nobody is left to tell.
          }
        });
        return {
          content: [{ type: "text", text: `Started ${name ? `workflow "${name}"` : "the workflow"} in the background (run ${run.view.id}). Its result will arrive as a message when it is done; go on with other work meanwhile.` }],
          details: { run: run.view.id, status: "background" },
        };
      }

      const stopped = () => run.stop();
      signal?.addEventListener("abort", stopped, { once: true });
      try {
        const { outcome, text } = await said();
        if (outcome.status === "error") throw new Error(text);
        return { content: [{ type: "text", text }], details: { run: run.view.id, status: outcome.status } };
      } finally {
        signal?.removeEventListener("abort", stopped);
      }
    },
  });
}
