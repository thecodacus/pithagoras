import { useLayoutEffect, useState, type ReactNode } from "react";
import type { Chat, ChatFeed, PanelHandle, PanelProps } from "@pithagoras/extension-api";
import type { AgentView, RunView } from "./journal";
import { ChevronIcon, StopIcon } from "./icons";
import { msg, portal, t, tp } from "./portal";
import { useRuns } from "./runs";
import { SwarmGrid } from "./Swarm";

/**
 * The Swarm panel beside a chat (`chat.panel`, by the name "workflow"): a workflow's run in full, opened from its card
 * in the conversation, the chat's other runs a step away (‹ 2/3 ›). Its head says how the run stands, the latest line
 * its script logged while it runs, and Stop. Under it the run's grid and what its dots count, its agents by phase (each
 * opened in the Subagents panel), and, folded, what came back, the whole log, and the script with its args.
 */

export const STATUS: Record<RunView["status"], string> = {
  running: msg("Running"),
  done: msg("Finished"),
  error: msg("Failed"),
  stopped: msg("Stopped"),
  interrupted: msg("Cut off by a restart"),
};

/** What the grid's dots count, in the order they are said: those at work first. */
const COUNTED: [AgentView["status"], (n: number) => string][] = [
  ["running", (n) => tp(n, "{n} working", "{n} working")],
  ["done", (n) => tp(n, "{n} done", "{n} done")],
  ["reused", (n) => tp(n, "{n} reused", "{n} reused")],
  ["queued", (n) => tp(n, "{n} waiting", "{n} waiting")],
  ["error", (n) => tp(n, "{n} failed", "{n} failed")],
  ["stopped", (n) => tp(n, "{n} stopped", "{n} stopped")],
];

export const stopRun = (chatId: string, runId: string) =>
  portal.api.json(portal.api.url(`/chats/${encodeURIComponent(chatId)}/workflows/${encodeURIComponent(runId)}/stop`), { method: "POST" });

/** How long a run or an agent has gone on, in whole seconds: to now while it runs. */
export const secondsOf = (since: number, until: number | undefined, now: number): number => Math.max(0, Math.floor(((until ?? now) - since) / 1000));

/** The run's agents by phase, in the order the phases began; those in none first. */
function grouped(run: RunView): { phase?: string; agents: AgentView[] }[] {
  const loose = run.agents.filter((a) => !a.phase);
  return [...(loose.length ? [{ agents: loose }] : []), ...run.phases.map((phase) => ({ phase, agents: run.agents.filter((a) => a.phase === phase) }))].filter((g) => g.agents.length);
}

/** Text as a fenced block for `ui.Markdown`, its fence longer than any run of backticks in it. */
const fenced = (text: string, lang = "") => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${text}\n${fence}`;
};

/**
 * What the script returned, out of what the call gave (workflow.ts's `resultText`), as Markdown: JSON as a block of
 * code, and text as it is, to wrap and read.
 */
function returned(output: string): string {
  const at = output.indexOf("\nResult:\n");
  const value = at >= 0 ? output.slice(at + "\nResult:\n".length) : output;
  try {
    JSON.parse(value);
    return fenced(value, "json");
  } catch {
    return value;
  }
}

/** Which run the panel shows: kept while it is open (`panel.state`), and set by what it is opened with. */
const selectedOf = (panel: PanelHandle): string | null => {
  const id = (panel.state as { selected?: unknown } | undefined)?.selected;
  return typeof id === "string" ? id : null;
};

export function WorkflowPanel({ chat, panel }: PanelProps) {
  portal.locale.use();
  const runs = useRuns(chat.id);
  // Opened on one (its card): that one, before the panel is shown.
  useLayoutEffect(() => {
    const asked = (panel.params as { run?: unknown } | undefined)?.run;
    if (typeof asked === "string") panel.setState({ selected: asked });
  }, [panel.params]);
  const selected = selectedOf(panel);
  const run = runs.find((r) => r.id === selected) ?? runs[runs.length - 1];
  if (!run) {
    return (
      <div className="sub-panel">
        <p className="sub-empty">{t("No workflow has run in this chat yet. With Swarm on (in the effort menu), the agent can hand a big task to many agents, and each run is shown here.")}</p>
      </div>
    );
  }
  const index = runs.indexOf(run);
  const go = (to: number) => panel.setState({ selected: runs[to]!.id });
  return (
    <div className="sub-panel">
      <RunDetails
        key={run.id}
        chat={chat}
        run={run}
        panel={panel}
        nav={
          runs.length > 1 && (
            <div className="wf-nav" aria-label={t("Workflows")}>
              <button type="button" aria-label={t("The run before")} disabled={index === 0} onClick={() => go(index - 1)}>
                <ChevronIcon left />
              </button>
              <span>{t("{at} of {n}", { at: index + 1, n: runs.length })}</span>
              <button type="button" aria-label={t("The run after")} disabled={index === runs.length - 1} onClick={() => go(index + 1)}>
                <ChevronIcon />
              </button>
            </div>
          )
        }
      />
    </div>
  );
}

/** What the call of the tool that started a run says: its script and args, and what came back, as text. */
type Called = { script?: string; args?: string; output?: string; status: string };

const sameCall = (a: Called | undefined, b: Called | undefined) =>
  a === b || (!!a && !!b && a.script === b.script && a.args === b.args && a.output === b.output && a.status === b.status);

/** A part of the run that is there to check, not to read each time: folded, its name and how much there is. */
function Fold({ title, size, children }: { title: string; size?: string; children: ReactNode }) {
  return (
    <details className="wf-fold">
      <summary>
        {title}
        {size && <span>{size}</span>}
      </summary>
      <div className="wf-fold-body">{children}</div>
    </details>
  );
}

function RunDetails({ chat, run, panel, nav }: { chat: Chat; run: RunView; panel: PanelHandle; nav: ReactNode }) {
  portal.locale.use();
  const running = run.status === "running";
  const now = portal.ui.useNow(running);
  const [error, setError] = useState<string | null>(null);
  const called = portal.chats.use(
    chat.id,
    (feed: ChatFeed): Called | undefined => {
      const call = feed.call(run.toolCallId);
      if (!call) return undefined;
      return {
        status: call.status,
        ...(typeof call.input.script === "string" ? { script: call.input.script } : {}),
        ...(call.input.args !== undefined ? { args: JSON.stringify(call.input.args, null, 2) } : {}),
        ...(call.output ? { output: call.output } : {}),
      };
    },
    sameCall,
  );
  const counts = COUNTED.map(([status, say]) => ({ status, n: run.agents.filter((a) => a.status === status).length, say })).filter((c) => c.n > 0);
  const latest = running ? run.log[run.log.length - 1] : undefined;
  return (
    <div className="sub-body wf-body">
      <div className="wf-top">
        <div className="min-w-0 flex-1">
          <div className="wf-name">{run.name}</div>
          <div className="wf-state">
            {running ? <portal.ui.Shimmer>{t(STATUS.running)}</portal.ui.Shimmer> : t(STATUS[run.status])}
            {` · ${portal.format.elapsed(secondsOf(run.since, running ? undefined : run.until, now))}`}
          </div>
        </div>
        {running && (
          <button type="button" className="wf-stop" aria-label={t("Stop")} title={t("Stop")} onClick={() => void stopRun(chat.id, run.id).catch((e: Error) => setError(e.message))}>
            <StopIcon />
          </button>
        )}
        {nav}
      </div>
      {latest && <p className="wf-latest">{latest}</p>}
      {(error || run.error) && <p className="wf-error">{error ?? run.error}</p>}

      <div className="wf-swarm">
        <SwarmGrid agents={run.agents} running={running} big />
        <div className="wf-counts">
          {counts.length ? (
            counts.map(({ status, n, say }) => (
              <span key={status}>
                <i className={`is-${status}`} aria-hidden />
                {say(n)}
              </span>
            ))
          ) : (
            <span>{running ? t("No agent asked for yet") : t("No agents")}</span>
          )}
        </div>
      </div>

      {run.agents.length > 0 && (
        <div className="wf-agents">
          {grouped(run).map((group) => (
            <div key={group.phase ?? ""} className="wf-group">
              {group.phase && (
                <div className="wf-phase">
                  {group.phase}
                  <span>{group.agents.length}</span>
                </div>
              )}
              {group.agents.map((agent) => (
                <AgentRow key={agent.n} agent={agent} now={now} open={agent.id ? () => panel.open("agents", { id: agent.id }) : undefined} />
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="wf-folds">
        {!running && (
          <Fold title={t("Result")}>
            {run.background ? (
              <p className="wf-note">{t("It ran in the background: what it gave came to the chat as a message.")}</p>
            ) : called?.output ? (
              <div className="wf-result">
                <portal.ui.Markdown>{returned(called.output)}</portal.ui.Markdown>
              </div>
            ) : (
              <p className="wf-note">{t("This page does not have what the call gave.")}</p>
            )}
          </Fold>
        )}
        {run.log.length > 0 && (
          <Fold title={t("Log")} size={tp(run.log.length, "{n} line", "{n} lines")}>
            <div className="wf-log">
              {run.log.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </Fold>
        )}
        <Fold title={t("Script")} size={called?.script ? tp(called.script.split("\n").length, "{n} line", "{n} lines") : undefined}>
          {called?.script ? (
            <portal.ui.Markdown>{fenced(called.script, "js")}</portal.ui.Markdown>
          ) : (
            <p className="wf-note">{run.resumedFrom ? t("The script of run {run}, run again.", { run: run.resumedFrom }) : t("This page does not have the call's script.")}</p>
          )}
          {called?.args && (
            <>
              <div className="wf-args">{t("Args")}</div>
              <portal.ui.Markdown>{fenced(called.args, "json")}</portal.ui.Markdown>
            </>
          )}
        </Fold>
      </div>

      <p className="wf-id">
        {run.id}
        {run.resumedFrom && ` · ${t("resumed from {run}", { run: run.resumedFrom })}`}
      </p>
    </div>
  );
}

/** An agent: its block (glowing while it works), its name, and its time; failed or stopped, said in place of the time. */
function AgentRow({ agent, now, open }: { agent: AgentView; now: number; open?: () => void }) {
  const seconds = agent.since ? secondsOf(agent.since, agent.status === "running" ? undefined : agent.until, now) : undefined;
  const said = agent.status === "error" ? t("failed") : agent.status === "stopped" ? t("stopped") : agent.status === "reused" ? t("reused") : undefined;
  const body = (
    <>
      <i className={`wf-dot is-${agent.status}`} aria-hidden />
      <span className="wf-agent-label">{agent.label}</span>
      <span className="wf-agent-state">{said ?? (seconds !== undefined && agent.status !== "queued" ? portal.format.elapsed(seconds) : "")}</span>
    </>
  );
  const title = agent.error ? `${agent.label}: ${agent.error}` : undefined;
  return open ? (
    <button type="button" className={`wf-agent is-${agent.status}`} onClick={open} title={title ?? t("Watch it in the Subagents panel")}>
      {body}
    </button>
  ) : (
    <div className={`wf-agent is-${agent.status}`} title={title}>
      {body}
    </div>
  );
}
