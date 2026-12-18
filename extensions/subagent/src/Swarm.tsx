import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { Chat } from "@pithagoras/extension-api";
import type { AgentView, PhaseView, RunView } from "./journal";
import { msg, portal, t } from "./portal";
import { fetchSwarm, setSwarm, useSwarm } from "./swarm-state";

/**
 * Swarm, at the bottom of a chat's effort menu (`chat.effort.menu`): the switch that gives the chat's agent the `workflow`
 * tool, apart from how hard it thinks. Its track is a field of blocks that light up and twinkle while it is on, a swarm
 * of agents ready to work; "?" says what it does. While it is on, its mark sits after the effort pill.
 */

/** What "?" says. */
export const SWARM_HELP = msg(
  "Lets the agent split a big task across many agents. It writes a short script as the plan; the agents work through it in this chat's folder, and their results come back as one answer. Watch or stop each in the Subagents panel. Works at any effort level.",
);

const COLS = 16;
const ROWS = 3;

/** A number of its own for each dot, the same at every draw: the field twinkles as a swarm, not as a grid in step. */
const mix = (i: number) => {
  let x = Math.imul(i + 1, 2654435761) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 2246822519) >>> 0;
  return (x ^ (x >>> 13)) >>> 0;
};

/** Each dot's column (the light runs along them as it comes on), its delay and pace, and how bright it settles. */
const DOTS = Array.from({ length: COLS * ROWS }, (_, i) => {
  const h = mix(i);
  return {
    "--col": i % COLS,
    "--delay": `${(h % 1900) / 1000}s`,
    "--pace": `${1.4 + ((h >>> 11) % 1600) / 1000}s`,
    "--lit": (0.45 + ((h >>> 21) % 55) / 100).toFixed(2),
  } as CSSProperties;
});

/** The field of dots, drawn small for a mark, a card's head. */
export function SwarmGlyph({ lit = true }: { lit?: boolean }) {
  return (
    <span className={`swarm-glyph${lit ? " is-lit" : ""}`} aria-hidden>
      {DOTS.slice(0, 9).map((style, i) => (
        <i key={i} style={style} />
      ))}
    </span>
  );
}

/**
 * How a run's grid is laid out for this many agents: in a card, at most five rows, the blocks smaller as there are more,
 * so it stays one line high; in the panel, about half again as wide as it is tall.
 */
function layoutOf(n: number): { rows: number; dot: number; gap: number } {
  if (n <= 4) return { rows: 1, dot: 6, gap: 3 };
  if (n <= 12) return { rows: 2, dot: 6, gap: 3 };
  if (n <= 36) return { rows: 3, dot: 6, gap: 3 };
  if (n <= 80) return { rows: 4, dot: 4.5, gap: 2.5 };
  return { rows: 5, dot: 3.5, gap: 2 };
}

/** The run's agents by phase: those in none first, then each phase in the run's order, one its `meta` lists and none has started in yet too. */
export function byPhase(run: RunView): { phase?: PhaseView; agents: AgentView[] }[] {
  const loose = run.agents.filter((a) => !a.phase);
  return [...(loose.length ? [{ agents: loose }] : []), ...run.phases.map((phase) => ({ phase, agents: run.agents.filter((a) => a.phase === phase.title) }))];
}

/** A phase's blocks: one for each agent, lit by how it stands; a faint one for a phase none has started in yet. */
const blocksOf = (agents: readonly AgentView[]) =>
  agents.length ? agents.map((agent) => <i key={agent.n} className={`is-${agent.status}`} style={DOTS[(agent.n - 1) % DOTS.length]} />) : <i className="is-pending" />;

/**
 * A run's agents as a swarm: a square block for each the script has asked for (those waiting for a slot too), lit by
 * how it stands, the ones at work glowing, in a group for each phase. Before the script has asked for any or listed a
 * phase, three wait (and breathe while it runs). On a card the groups sit side by side, each filled a column at a
 * time; `big`, in the Swarm panel, each phase is a lane under the one before, its title beside its blocks, which run in
 * rows across the rest of the panel's width, every block as far from the next as from the one under it.
 */
export function SwarmGrid({ run, big = false }: { run: RunView; big?: boolean }) {
  const groups = byPhase(run);
  const n = run.agents.length;
  const { rows, dot, gap } = big ? { rows: 1, dot: n > 100 ? 7 : 9, gap: n > 100 ? 4 : 5 } : layoutOf(n);
  const style = { "--rows": n ? rows : 1, "--dot": `${dot}px`, "--gap": `${gap}px` } as CSSProperties;
  const running = run.status === "running" ? " is-running" : "";
  if (!groups.length) {
    return (
      <span className={`swarm-grid${big ? " is-big" : ""}${running}`} style={style} aria-hidden>
        <span className="swarm-group">
          {DOTS.slice(0, 3).map((place, i) => (
            <i key={i} className="is-starting" style={place} />
          ))}
        </span>
      </span>
    );
  }
  if (big) {
    return (
      <div className={`swarm-lanes${running}`} style={style} aria-hidden>
        {groups.map((group) => (
          <div key={group.phase?.title ?? ""} className="swarm-lane">
            <span className="swarm-lane-name" title={group.phase?.detail}>
              {group.phase?.title}
            </span>
            <span className="swarm-grid is-big">{blocksOf(group.agents)}</span>
          </div>
        ))}
      </div>
    );
  }
  return (
    <span className={`swarm-grid${running}`} style={style} aria-hidden>
      {groups.map((group) => (
        <span key={group.phase?.title ?? ""} className="swarm-group">
          {blocksOf(group.agents)}
        </span>
      ))}
    </span>
  );
}

export function SwarmRow({ chat }: { chat: Chat }) {
  portal.locale.use();
  // Asked again as the menu opens: the chat's tools menu or Settings → Tools may have switched it meanwhile.
  useEffect(() => fetchSwarm(chat.id), [chat.id]);
  const state = useSwarm(chat.id);
  const tip = useId();
  const row = useRef<HTMLDivElement>(null);
  // Shown on hover and on focus, and kept by a click (a tap, where there is no hover) until the "?" loses the focus.
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  if (!state?.offered) return null;
  const help = hover || pinned;
  return (
    <div className="swarm-row" ref={row}>
      <div className="swarm-label">
        <span className="swarm-name">{t("Swarm")}</span>
        <button
          type="button"
          className="swarm-help"
          aria-label={t("What Swarm does")}
          aria-describedby={tip}
          aria-expanded={help}
          onClick={() => setPinned(!pinned)}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          onFocus={() => setHover(true)}
          onBlur={() => {
            setHover(false);
            setPinned(false);
          }}
        >
          ?
        </button>
        {/* What the switch and "?" are described by, there while the tip is not. */}
        <span id={tip} hidden>
          {t(SWARM_HELP)}
        </span>
        {help && row.current && <SwarmTip by={row.current} />}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={state.on}
        aria-label={t("Swarm")}
        aria-describedby={tip}
        disabled={state.busy}
        onClick={() => void setSwarm(chat.id, !state.on)}
        className="swarm-toggle"
      >
        <span className="swarm-field" aria-hidden>
          {DOTS.map((style, i) => (
            <i key={i} style={style} />
          ))}
        </span>
        <span className="swarm-knob" aria-hidden />
      </button>
      {state.error && (
        <p role="alert" className="swarm-error">
          {state.error}
        </p>
      )}
    </div>
  );
}

/**
 * What Swarm does, over the page above its row (under it where there is no room above): the menu it is in cuts off
 * what reaches out of it, and its row is at the menu's bottom.
 */
function SwarmTip({ by }: { by: HTMLElement }) {
  const at = by.getBoundingClientRect();
  const place: CSSProperties =
    at.top > 160 ? { left: at.left, width: at.width, bottom: window.innerHeight - at.top + 8 } : { left: at.left, width: at.width, top: at.bottom + 8 };
  return createPortal(
    <div data-extension={portal.extension} style={{ display: "contents" }}>
      <span role="tooltip" className="swarm-tip" style={place}>
        {t(SWARM_HELP)}
      </span>
    </div>,
    document.body,
  );
}

/** After the effort pill while Swarm is on in the chat: its dots, and its name. */
export function SwarmMark({ chat }: { chat: Chat }) {
  portal.locale.use();
  const state = useSwarm(chat.id);
  if (!state?.offered || !state.on) return null;
  return (
    <span className="swarm-mark" title={t("Swarm is on: the agent can hand a task to many agents")}>
      <SwarmGlyph />
      {t("swarm")}
    </span>
  );
}

/** Asks how Swarm stands as the chat is opened, so its mark is there before the menu is. */
export function FetchSwarm({ chat }: { chat: Chat }) {
  useEffect(() => fetchSwarm(chat.id), [chat.id]);
  return null;
}
