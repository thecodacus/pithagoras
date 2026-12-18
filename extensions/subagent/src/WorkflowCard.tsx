import { useState } from "react";
import type { SlotMap, ToolCallView } from "@pithagoras/extension-api";
import { StopIcon } from "./icons";
import { portal, t, tp } from "./portal";
import { useRun } from "./runs";
import { SwarmGrid } from "./Swarm";
import { secondsOf, STATUS, stopRun } from "./WorkflowPanel";

/**
 * A call of the `workflow` tool in the conversation (`chat.tool`), kept to one line: the run's grid, a dot for each
 * agent the script has asked for and those at work glowing; its name; how far it is; and Stop while it runs. A click
 * opens the run in full in the Swarm panel beside the chat (WorkflowPanel.tsx). Its run is as the server half tells it
 * (runs.ts), live while it runs and as it was kept once it is over, in either mode. Before its run is heard of (the
 * model is still writing the call), the portal's own card.
 */
export function WorkflowCard({ chat, call, card, panels }: SlotMap["chat.tool"]["props"]) {
  portal.locale.use();
  const run = useRun(chat.id, call.callId);
  const running = run?.status === "running";
  const now = portal.ui.useNow(running);
  const [error, setError] = useState<string | null>(null);
  if (!run) return <>{card}</>;
  const done = run.agents.filter((a) => a.status === "done" || a.status === "reused").length;
  const working = run.agents.filter((a) => a.status === "running").length;
  const progress = running
    ? run.agents.length
      ? [t("{done} of {n} done", { done, n: run.agents.length }), ...(working ? [tp(working, "{n} working", "{n} working")] : [])]
      : [t("starting")]
    : [tp(run.agents.length, "{n} agent", "{n} agents")];
  return (
    <div className={`wf-card is-${run.status}`}>
      <button type="button" className="wf-open" onClick={() => panels.open("workflow", { run: run.id })} title={t("Open the run beside the chat")}>
        <span className="wf-grid-box">
          <SwarmGrid agents={run.agents} running={running} />
        </span>
        <span className="wf-text-box">
          <span className="wf-title">{run.name}</span>
          <span className="wf-detail">
            {running ? <portal.ui.Shimmer>{t(STATUS.running)}</portal.ui.Shimmer> : t(STATUS[run.status])}
            {[...progress, portal.format.elapsed(secondsOf(run.since, running ? undefined : run.until, now))].map((part) => ` · ${part}`).join("")}
          </span>
          {run.error && <span className="wf-card-error">{run.error}</span>}
        </span>
      </button>
      {running && (
        <button type="button" className="sub-stop" onClick={() => void stopRun(chat.id, run.id).catch((e: Error) => setError(e.message))}>
          <StopIcon /> {t("Stop")}
        </button>
      )}
      {error && <p className="sub-error">{error}</p>}
    </div>
  );
}

/** What voice mode's card says of a call: Swarm, and the run's name as the call gives it. */
export function describeCall(call: ToolCallView): { label: string; detail?: string } {
  const name = typeof call.input?.name === "string" ? call.input.name : undefined;
  return { label: t("Swarm"), ...(name ? { detail: name } : {}) };
}
