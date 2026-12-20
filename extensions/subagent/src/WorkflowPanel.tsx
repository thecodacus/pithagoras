import { useLayoutEffect, useState, type ReactNode } from "react";
import type { Chat, ChatFeed, PanelHandle, PanelProps } from "@pithagoras/extension-api";
import type { AgentView, PhaseView, RunView } from "./journal";
import { ChevronIcon, StopIcon } from "./icons";
import { msg, portal, t, tp } from "./portal";
import { useRuns } from "./runs";
import { byPhase, PhaseDots } from "./Swarm";

/**
 * The Swarm panel beside a chat (`chat.panel`, by the name "workflow"): a workflow's run in full, opened from its card
 * in the conversation, the chat's other runs a step away (‹ 2/3 ›). Its head says how the run stands, the latest line
 * its script logged while it runs, and Stop. Under it the run's grid and what its blocks count, its agents by phase
 * (each opened in the Subagents panel), and, folded, what the script returned, the whole log, and the script with its
 * args.
 */

export const STATUS: Record<RunView["status"], string> = {
  running: msg("Running"),
  done: msg("Finished"),
  error: msg("Failed"),
  stopped: msg("Stopped"),
  interrupted: msg("Cut off by a restart"),
};

export const stopRun = (chatId: string, runId: string) =>
  portal.api.json(portal.api.url(`/chats/${encodeURIComponent(chatId)}/workflows/${encodeURIComponent(runId)}/stop`), { method: "POST" });

/** How long a run or an agent has gone on, in whole seconds: to now while it runs. */
export const secondsOf = (since: number, until: number | undefined, now: number): number => Math.max(0, Math.floor(((until ?? now) - since) / 1000));

/** Text as a fenced block for `ui.Markdown`, its fence longer than any run of backticks in it. */
const fenced = (text: string, lang = "") => {
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${text}\n${fence}`;
};

/** What the script returned (`RunView.result`), as Markdown: JSON as a block of code, and text as it is, to wrap and read. */
function returned(value: string): string {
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
      {/* Not keyed by the run: the step to the run before or after keeps its place, and the focus it has. */}
      <RunDetails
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

/** What the call of the tool that started a run was given: its script and args, as text. */
type Called = { script?: string; args?: string };

const sameCall = (a: Called | undefined, b: Called | undefined) => a === b || (!!a && !!b && a.script === b.script && a.args === b.args);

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
  // A Stop that failed, said with the run it was for: another run shown is not said to have failed to stop.
  const [failed, setFailed] = useState<{ run: string; text: string } | null>(null);
  const error = failed?.run === run.id ? failed.text : null;
  const stop = () => {
    setFailed(null);
    void stopRun(chat.id, run.id).catch((e: Error) => setFailed({ run: run.id, text: e.message }));
  };
  const called = portal.chats.use(
    chat.id,
    (feed: ChatFeed): Called | undefined => {
      const call = feed.call(run.toolCallId);
      if (!call) return undefined;
      return {
        ...(typeof call.input.script === "string" ? { script: call.input.script } : {}),
        ...(call.input.args !== undefined ? { args: JSON.stringify(call.input.args, null, 2) } : {}),
      };
    },
    sameCall,
  );
  const latest = running ? run.log[run.log.length - 1] : undefined;
  const groups = byPhase(run);
  return (
    <div className="sub-body wf-body">
      <div className="wf-top">
        <div className="min-w-0 flex-1">
          <div className="wf-name">{run.name}</div>
          <div className="wf-state">
            {running ? <portal.ui.Shimmer>{t(STATUS.running)}</portal.ui.Shimmer> : t(STATUS[run.status])}
            {` · ${portal.format.elapsed(secondsOf(run.since, running ? undefined : run.until, now))}`}
          </div>
          <p className="wf-id">
            {run.id}
            {run.resumedFrom && ` · ${t("resumed from {run}", { run: run.resumedFrom })}`}
          </p>
        </div>
        {running && (
          <button type="button" className="wf-stop" aria-label={t("Stop")} title={t("Stop")} onClick={stop}>
            <StopIcon />
          </button>
        )}
        {nav}
      </div>
      {latest && <p className="wf-latest">{latest}</p>}
      {(error || run.error) && <p className="wf-error">{error ?? run.error}</p>}

      <div key={`script:${run.id}`} className="wf-folds">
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

      {groups.length > 0 && (
        <div className="wf-agents">
          {groups.map((group) => (
            <PhaseSection key={`${run.id}:${group.phase?.title ?? ""}`} phase={group.phase} agents={group.agents} now={now} panel={panel} />
          ))}
        </div>
      )}

      {(run.result !== undefined || run.output !== undefined || run.log.length > 0) && (
        <div key={`end:${run.id}`} className="wf-folds">
          {run.result !== undefined && (
            <Fold title={t("Result")}>
              <div className="wf-result">
                <portal.ui.Markdown>{returned(run.result)}</portal.ui.Markdown>
              </div>
            </Fold>
          )}
          {run.output !== undefined && (
            // What the script printed, which the agent got with its result: the chat no longer shows it.
            <Fold title={t("Output")} size={tp(run.output.split("\n").length, "{n} line", "{n} lines")}>
              <div className="wf-log">
                {run.output.split("\n").map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
              </div>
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
        </div>
      )}
    </div>
  );
}

/** An agent: its block (glowing while it works), its name, and its time; failed or stopped, said in place of the time. */
/**
 * A phase of the run, open until its head (a bar) is clicked: its title, and how many of its agents are done of how many;
 * folded, its blocks in the bar on a row under them, starting where the title does. Those in no phase are "Agents"; a phase the script's `meta` lists and none has
 * started in yet is "not started".
 */
function PhaseSection({ phase, agents, now, panel }: { phase?: PhaseView; agents: AgentView[]; now: number; panel: PanelHandle }) {
  const done = agents.filter((a) => a.status === "done" || a.status === "reused").length;
  return (
    <details className="wf-group" open>
      <summary className="wf-phase" title={phase?.detail}>
        <span className="wf-phase-main">
          <span className="wf-phase-line">
            <span className="wf-phase-title">{phase ? phase.title : t("Agents")}</span>
            <span className="wf-phase-count">{agents.length ? `${done}/${agents.length}` : t("not started")}</span>
          </span>
          <PhaseDots agents={agents} />
        </span>
      </summary>
      {agents.map((agent) => (
        <AgentRow key={agent.n} agent={agent} now={now} open={agent.id ? () => panel.open("agents", { id: agent.id }) : undefined} />
      ))}
    </details>
  );
}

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
