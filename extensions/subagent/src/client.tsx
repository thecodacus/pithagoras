import { Suspense, useEffect, useMemo } from "react";
import type { ChatFeed, ChatProps, Portal, SlotMap } from "@pithagoras/extension-api";
import { fetchChoice } from "./chat-model";
import { AgentIcon, AgentsIcon, SwarmIcon } from "./icons";
import { ModelRow } from "./ModelRow";
import { nameOf, SubagentPanel } from "./Panel";
import { msg, portal, setPortal, t } from "./portal";
import { useAsking } from "./asking";
import { agentsOf, type Subagent } from "./subagents";
import { de } from "./de";
import { hearRuns, useRuns } from "./runs";
import { FetchSwarm, SwarmMark, SwarmRow } from "./Swarm";
import { SWARM_TOOL } from "./swarm-state";
import { describeCall, WorkflowCard } from "./WorkflowCard";
import { WorkflowPanel } from "./WorkflowPanel";
import "./client.css";

/**
 * The subagent extension's browser half. Beside a chat: the panel of its subagents, with its button in the chat's
 * header while it has any; a chip in the running tray for each one at work; Watch on the call that started one; and
 * the row in the chat's model menu that says what its subagents run on. Every subagent of the protocol is drawn, this
 * extension's and any other's. Swarm at the bottom of the chat's effort menu, with its mark after the effort pill
 * (Swarm.tsx), the card of a workflow's run (WorkflowCard.tsx), and the Swarm panel that shows a run in full
 * (WorkflowPanel.tsx). In Settings, its page, where how a subagent runs
 * against the agent, the model it runs on, how many run at once and how many a workflow may start are set
 * (web/SubagentSettings.tsx). Its texts in German are in de.ts.
 */
export default function subagent(given: Portal) {
  setPortal(given);
  portal.locale.add("de", de);
  // Before anything is drawn: what the server half said of runs before the module was called is handed over now.
  hearRuns();

  // The panel goes by "agents" for anything in the page to open it by (`portal.panels.open("agents", { id })`).
  portal.slots.register("chat.panel", {
    id: "agents",
    name: "agents",
    title: msg("Subagents"),
    icon: AgentsIcon,
    component: SubagentPanel,
    useButton: ({ chat }) => {
      portal.locale.use();
      const shown = portal.chats.use(chat.id, (feed: ChatFeed) => {
        const agents = agentsOf(chat.id, feed);
        return { any: agents.length > 0, live: agents.some((a) => a.status === "running") };
      });
      // A chat that never had one has no button for it.
      return { hidden: !shown.any, live: shown.live, title: t("The agents working beside this one") };
    },
  });

  portal.slots.register("chat.tray", { id: "running", component: Running });

  // Beside the card's head, so it is there without opening the card: on any call that started a subagent. Not on a
  // workflow's, whose card lists each of its agents to open.
  portal.slots.register("chat.tool.action", { id: "watch", head: true, tool: /^(?!workflow$)/, component: Watch });

  // A workflow's run in full, opened from its card ("workflow"); its button is there once the chat has had a run.
  portal.slots.register("chat.panel", {
    id: "workflow",
    name: "workflow",
    title: msg("Swarm"),
    icon: SwarmIcon,
    component: WorkflowPanel,
    useButton: ({ chat }) => {
      portal.locale.use();
      const runs = useRuns(chat.id);
      return { hidden: runs.length === 0, live: runs.some((run) => run.status === "running"), title: t("The workflows this chat ran") };
    },
  });
  // A workflow's run, for the person to follow: drawn on its own, not folded with the agent's other steps.
  portal.slots.register("chat.tool", { id: "workflow", tool: "workflow", shows: true, describe: describeCall, component: WorkflowCard });
  // Swarm: the chat's switch for the workflow tool, beside how hard the agent works and apart from it.
  portal.slots.register("chat.effort.menu", { id: "swarm", component: SwarmRow, mark: SwarmMark });
  portal.slots.register("chat.background", { id: "swarm", component: FetchSwarm });

  portal.slots.register("chat.model.menu", { id: "model", component: ModelRow });
  // What the chat's subagents run on, fetched with the chat: the model menu opens with it already there.
  portal.slots.register("chat.background", { id: "model", component: FetchChoice });

  // Only fetched once it is opened.
  const Settings = portal.ui.lazy(() => import("./web/SubagentSettings"), "SubagentSettings");
  portal.slots.register("settings.page", {
    id: "subagent",
    title: msg("Subagents"),
    icon: AgentsIcon,
    // Each leads to its part of the page, which is named for it (web/SubagentSettings.tsx).
    search: [
      { title: msg("Subagents"), section: msg("How a subagent runs against the agent"), words: "subagent subagents mode background interrupt teilagenten modus hintergrund unterbrechen" },
      { title: msg("Subagents at once"), section: msg("Subagents at once"), words: "subagent parallel limit slots at once teilagenten gleichzeitig" },
      { title: msg("Subagent model"), section: msg("Subagent model"), words: "subagent model llm teilagenten modell" },
      { title: msg("Keep subagent chats"), section: msg("Keep subagent chats"), words: "subagent keep chats sub-chats continue persistent teilagenten behalten unterchats fortsetzen" },
      { title: msg("Subagents work in the chat's mode"), section: msg("Subagents work in the chat's mode"), words: "subagent mode code custom standard inherit teilagenten modus erben" },
      { title: msg("Most agents in one workflow"), section: msg("Most agents in one workflow"), words: "swarm workflow agents limit script schwarm teilagenten grenze" },
    ],
    component: () => (
      <Suspense fallback={<p className="text-sm text-fg-subtle">{t("Loading…")}</p>}>
        <Settings />
      </Suspense>
    ),
  });
}

/** The same subagents, each the object it was: a chip is drawn again only when its agent has changed. */
const sameAgents = (a: Subagent[], b: Subagent[]) => a.length === b.length && a.every((agent, i) => agent === b[i]);

/**
 * A chip in the running tray for each subagent at work, which opens it in the panel. Not a workflow's agents: they are
 * on its call's card and in the Swarm panel. One is known by a run of the chat's listing it (the server half tells a
 * page every run it keeps as it opens the chat, so it is known after a reload, where the call that started it may be
 * further up than the page has loaded), or, before its run has said so, by its call being a `workflow` call.
 */
function Running({ chat, panels }: ChatProps) {
  portal.locale.use();
  const runs = useRuns(chat.id);
  const swarm = useMemo(() => new Set(runs.flatMap((run) => run.agents.flatMap((agent) => (agent.id ? [agent.id] : [])))), [runs]);
  const running = portal.chats.use(
    chat.id,
    (feed: ChatFeed) =>
      agentsOf(chat.id, feed).filter((a) => a.status === "running" && !swarm.has(a.id) && !(a.toolCallId && feed.call(a.toolCallId)?.name === SWARM_TOOL)),
    sameAgents,
  );
  return (
    <>
      {running.map((a) => (
        <RunningChip key={a.id} agent={a} onClick={() => panels.open("agents", { id: a.id })} />
      ))}
    </>
  );
}

/** One subagent at work in the tray: what it is doing, or that it waits for the person in its chat. */
function RunningChip({ agent, onClick }: { agent: Subagent; onClick: () => void }) {
  const asking = useAsking(agent.chat, true);
  return <portal.ui.TrayChip icon={AgentIcon} label={nameOf(agent)} detail={asking ? t("waiting for you") : agent.detail} since={agent.since} onClick={onClick} />;
}

/** Watch, or Open once it is over: the subagent a call started, in the panel. Nothing on any other call. */
function Watch({ call, chat, panels }: SlotMap["chat.tool.action"]["props"]) {
  portal.locale.use();
  // Any call that started it: one whose chat is kept is given more by later calls, each of which opens it.
  const id = portal.chats.use(chat?.id ?? "", (feed: ChatFeed) => (chat && call.callId ? agentsOf(chat.id, feed).find((a) => a.calls.includes(call.callId!))?.id : undefined));
  if (!id) return null;
  return (
    <portal.ui.ToolLink icon={AgentIcon} onClick={() => panels.open("agents", { id })}>
      {call.status === "running" ? t("Watch") : t("Open")}
    </portal.ui.ToolLink>
  );
}

function FetchChoice({ chat }: ChatProps) {
  useEffect(() => fetchChoice(chat.id), [chat.id]);
  return null;
}
