import { useState } from "react";
import type { SlotMap, ToolCallView } from "@pithagoras/extension-api";
import type { AgentView, RunView } from "./journal";
import { StopIcon } from "./icons";
import { msg, portal, t, tp } from "./portal";
import { useRun } from "./runs";
import { SwarmGlyph } from "./Swarm";

/**
 * A call of the `workflow` tool in the conversation (`chat.tool`): its run as the server half tells it (runs.ts), live
 * while it runs and as it was kept once it is over, in either mode. Its head says what it is and how far it is, with
 * Stop while it runs; under it each phase with its agents, each opened in the Subagents panel; the last lines the
 * script logged; and the portal's own card for the call, folded, with the script and what came back. Before its run is
 * heard of (the model is still writing the call), the portal's card alone.
 */

/** How many of a run's log lines the card shows: the latest. */
const LOG_SHOWN = 4;

const STATUS: Record<RunView["status"], string> = {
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

/** The run's agents by phase, in the order the phases began; those in none first. */
function grouped(run: RunView): { phase?: string; agents: AgentView[] }[] {
  const loose = run.agents.filter((a) => !a.phase);
  return [...(loose.length ? [{ agents: loose }] : []), ...run.phases.map((phase) => ({ phase, agents: run.agents.filter((a) => a.phase === phase) }))].filter((g) => g.agents.length);
}

const stopRun = (chatId: string, runId: string) =>
  portal.api.json(portal.api.url(`/chats/${encodeURIComponent(chatId)}/workflows/${encodeURIComponent(runId)}/stop`), { method: "POST" });

export function WorkflowCard({ chat, call, card, panels }: SlotMap["chat.tool"]["props"]) {
  portal.locale.use();
  const run = useRun(chat.id, call.callId);
  const running = run?.status === "running";
  const now = portal.ui.useNow(running);
  const [error, setError] = useState<string | null>(null);
  if (!run) return <>{card}</>;
  const seconds = Math.max(0, Math.floor(((running ? now : run.until ?? now) - run.since) / 1000));
  const working = run.agents.filter((a) => a.status === "running").length;
  return (
    <div className={`wf-card is-${run.status}`}>
      <div className="wf-head">
        <span className="wf-icon">
          <SwarmGlyph lit={running} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="wf-title">{run.name}</div>
          <div className="wf-detail">
            {running ? <portal.ui.Shimmer>{t(STATUS.running)}</portal.ui.Shimmer> : t(STATUS[run.status])}
            {" · "}
            {tp(run.agents.length, "{n} agent", "{n} agents")}
            {running && working > 0 && ` · ${tp(working, "{n} working", "{n} working")}`}
            {` · ${portal.format.elapsed(seconds)}`}
          </div>
        </div>
        {running && (
          <button type="button" className="sub-stop" onClick={() => void stopRun(chat.id, run.id).catch((e: Error) => setError(e.message))}>
            <StopIcon /> {t("Stop")}
          </button>
        )}
      </div>
      {error && <p className="sub-error">{error}</p>}
      {run.agents.length > 0 && (
        <div className="wf-groups">
          {grouped(run).map((group) => (
            <div key={group.phase ?? ""} className="wf-group">
              {group.phase && <div className="wf-phase">{group.phase}</div>}
              {group.agents.map((agent) => (
                <AgentRow key={agent.n} agent={agent} now={now} open={agent.id ? () => panels.open("agents", { id: agent.id }) : undefined} />
              ))}
            </div>
          ))}
        </div>
      )}
      {run.log.length > 0 && (
        <div className="wf-log">
          {run.log.slice(-LOG_SHOWN).map((line, i) => (
            <div key={`${run.log.length}-${i}`}>{line}</div>
          ))}
        </div>
      )}
      {run.error && <p className="wf-error">{run.error}</p>}
      {card}
    </div>
  );
}

function AgentRow({ agent, now, open }: { agent: AgentView; now: number; open?: () => void }) {
  const seconds = agent.since ? Math.max(0, Math.floor(((agent.status === "running" ? now : agent.until ?? now) - agent.since) / 1000)) : undefined;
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

/** What voice mode's card says of a call: Swarm, and the run's name as the call gives it. */
export function describeCall(call: ToolCallView): { label: string; detail?: string } {
  const name = typeof call.input?.name === "string" ? call.input.name : undefined;
  return { label: t("Swarm"), ...(name ? { detail: name } : {}) };
}
