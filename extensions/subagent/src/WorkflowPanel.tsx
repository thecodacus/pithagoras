import { useLayoutEffect, useState, type KeyboardEvent } from "react";
import type { Chat, ChatFeed, PanelHandle, PanelProps } from "@pithagoras/extension-api";
import type { AgentView, RunView } from "./journal";
import { StopIcon, SwarmIcon } from "./icons";
import { msg, portal, t, tp } from "./portal";
import { useRuns } from "./runs";
import { SwarmGrid } from "./Swarm";

/**
 * The Swarm panel beside a chat (`chat.panel`, by the name "workflow"): a workflow's run in full, opened from its card
 * in the conversation. A tab for each run of the chat's where it has more than one. Its head says how it stands, with
 * Stop while it runs; under it the run's grid and what its dots count, its agents by phase (each opened in the
 * Subagents panel), every line the script logged, what came back, and the script and args it was given.
 */

export const STATUS: Record<RunView["status"], string> = {
  running: msg("Running"),
  done: msg("Finished"),
  error: msg("Failed"),
  stopped: msg("Stopped"),
  interrupted: msg("Cut off by a restart"),
};

const AGENT_STATUS: Record<AgentView["status"], string> = {
  queued: msg("waiting"),
  running: msg("working"),
  done: msg("done"),
  error: msg("failed"),
  stopped: msg("stopped"),
  reused: msg("reused"),
};

/** What the grid's dots count, in the order they are said: those at work first. */
const COUNTED: [AgentView["status"], () => (n: number) => string][] = [
  ["running", () => (n) => tp(n, "{n} working", "{n} working")],
  ["done", () => (n) => tp(n, "{n} done", "{n} done")],
  ["reused", () => (n) => tp(n, "{n} reused", "{n} reused")],
  ["queued", () => (n) => tp(n, "{n} waiting", "{n} waiting")],
  ["error", () => (n) => tp(n, "{n} failed", "{n} failed")],
  ["stopped", () => (n) => tp(n, "{n} stopped", "{n} stopped")],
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

/** Which run the panel shows: kept while it is open (`panel.state`), and set by what it is opened with. */
const selectedOf = (panel: PanelHandle): string | null => {
  const id = (panel.state as { selected?: unknown } | undefined)?.selected;
  return typeof id === "string" ? id : null;
};

/** A run's tab: the run in the Subagents panel's terms, whose dots the tabs share. */
const tabStatus = (status: RunView["status"]) => (status === "interrupted" ? "stopped" : status);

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
  return (
    <div className="sub-panel">
      {runs.length > 1 && (
        <div className="sub-tabs" role="tablist" aria-label={t("Workflows")} onKeyDown={(e: KeyboardEvent<HTMLElement>) => portal.ui.tabKeys(e)}>
          {runs.map((r) => (
            <button key={r.id} type="button" role="tab" aria-selected={r.id === run.id} tabIndex={r.id === run.id ? 0 : -1} onClick={() => panel.setState({ selected: r.id })} className={`sub-tab is-${tabStatus(r.status)}`}>
              {r.status === "running" ? <portal.ui.Ring /> : <i className="sub-dot" aria-hidden />}
              {r.name}
            </button>
          ))}
        </div>
      )}
      <RunDetails key={run.id} chat={chat} run={run} panel={panel} />
    </div>
  );
}

/** What the call of the tool that started a run says: its script and args, and what came back, as text. */
type Called = { script?: string; args?: string; output?: string; status: string };

const sameCall = (a: Called | undefined, b: Called | undefined) =>
  a === b || (!!a && !!b && a.script === b.script && a.args === b.args && a.output === b.output && a.status === b.status);

function RunDetails({ chat, run, panel }: { chat: Chat; run: RunView; panel: PanelHandle }) {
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
  const counts = COUNTED.map(([status, say]) => [run.agents.filter((a) => a.status === status).length, say()] as const).filter(([n]) => n > 0);
  return (
    <>
      <div className="sub-head">
        <span className="sub-head-icon">{running ? <portal.ui.Ring /> : <SwarmIcon />}</span>
        <div className="min-w-0 flex-1">
          <div className="sub-head-title">{run.name}</div>
          <div className="sub-head-detail">
            {running ? <portal.ui.Shimmer>{t(STATUS.running)}</portal.ui.Shimmer> : t(STATUS[run.status])}
            {` · ${tp(run.agents.length, "{n} agent", "{n} agents")} · ${portal.format.elapsed(secondsOf(run.since, running ? undefined : run.until, now))}`}
          </div>
        </div>
        {running && (
          <button type="button" className="sub-stop" onClick={() => void stopRun(chat.id, run.id).catch((e: Error) => setError(e.message))}>
            <StopIcon /> {t("Stop")}
          </button>
        )}
      </div>
      {error && <p className="sub-error">{error}</p>}
      <div className="sub-body wf-body">
        <div className="wf-hero">
          <SwarmGrid agents={run.agents} running={running} big />
          <div className="wf-counts">{counts.length ? counts.map(([n, say]) => <span key={say(n)}>{say(n)}</span>) : <span>{running ? t("No agent asked for yet") : t("No agents")}</span>}</div>
        </div>
        {run.error && <p className="wf-error">{run.error}</p>}

        {run.agents.length > 0 && (
          <section className="wf-section">
            <h3>{t("Agents")}</h3>
            {grouped(run).map((group) => (
              <div key={group.phase ?? ""} className="wf-group">
                {group.phase && <div className="wf-phase">{group.phase}</div>}
                {group.agents.map((agent) => (
                  <AgentRow key={agent.n} agent={agent} now={now} open={agent.id ? () => panel.open("agents", { id: agent.id }) : undefined} />
                ))}
              </div>
            ))}
          </section>
        )}

        {run.log.length > 0 && (
          <section className="wf-section">
            <h3>{t("Log")}</h3>
            <div className="wf-log">
              {run.log.map((line, i) => (
                <div key={i}>{line}</div>
              ))}
            </div>
          </section>
        )}

        {!running && (
          <section className="wf-section">
            <h3>{t("What came back")}</h3>
            {run.background ? (
              <p className="wf-note">{t("It ran in the background: what it gave came to the chat as a message.")}</p>
            ) : called?.output ? (
              <div className="wf-text">
                <portal.ui.Markdown>{fenced(called.output)}</portal.ui.Markdown>
              </div>
            ) : (
              <p className="wf-note">{t("This page does not have what the call gave.")}</p>
            )}
          </section>
        )}

        {/* Folded: what the agent wrote is there to check, not to read through each time. */}
        {called?.script ? (
          <details className="wf-section wf-fold">
            <summary>
              {t("Script")} <span>{tp(called.script.split("\n").length, "{n} line", "{n} lines")}</span>
            </summary>
            <div className="wf-text">
              <portal.ui.Markdown>{fenced(called.script, "js")}</portal.ui.Markdown>
            </div>
          </details>
        ) : (
          <section className="wf-section">
            <h3>{t("Script")}</h3>
            <p className="wf-note">{run.resumedFrom ? t("The script of run {run}, run again.", { run: run.resumedFrom }) : t("This page does not have the call's script.")}</p>
          </section>
        )}
        {called?.args && (
          <details className="wf-section wf-fold">
            <summary>{t("Args")}</summary>
            <div className="wf-text">
              <portal.ui.Markdown>{fenced(called.args, "json")}</portal.ui.Markdown>
            </div>
          </details>
        )}

        <p className="wf-id">
          {t("Run {run}", { run: run.id })}
          {run.resumedFrom && ` · ${t("resumed from {run}", { run: run.resumedFrom })}`}
        </p>
      </div>
    </>
  );
}

function AgentRow({ agent, now, open }: { agent: AgentView; now: number; open?: () => void }) {
  const seconds = agent.since ? secondsOf(agent.since, agent.status === "running" ? undefined : agent.until, now) : undefined;
  const body = (
    <>
      {agent.status === "running" ? <portal.ui.Ring className="wf-ring" /> : <i className="wf-dot" aria-hidden />}
      <span className="wf-agent-label">{agent.label}</span>
      <span className="wf-agent-state">
        {t(AGENT_STATUS[agent.status])}
        {seconds !== undefined && agent.status !== "queued" && ` · ${portal.format.elapsed(seconds)}`}
      </span>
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
