import { useEffect, useId, useState, type CSSProperties } from "react";
import type { Chat } from "@pithagoras/extension-api";
import { msg, portal, t } from "./portal";
import { fetchSwarm, setSwarm, useSwarm } from "./swarm-state";

/**
 * Swarm, at the top of a chat's effort menu (`chat.effort.menu`): the switch that gives the chat's agent the `workflow`
 * tool, apart from how hard it thinks. Its track is a field of dots that light up and twinkle while it is on, a swarm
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

export function SwarmRow({ chat }: { chat: Chat }) {
  portal.locale.use();
  // Asked again as the menu opens: the chat's tools menu or Settings → Tools may have switched it meanwhile.
  useEffect(() => fetchSwarm(chat.id), [chat.id]);
  const state = useSwarm(chat.id);
  const tip = useId();
  // Shown on hover and on focus, and by a tap where there is no hover.
  const [help, setHelp] = useState(false);
  if (!state?.offered) return null;
  return (
    <div className="swarm-row">
      <div className="swarm-label">
        <span className="swarm-name">{t("Swarm")}</span>
        <button
          type="button"
          className="swarm-help"
          aria-label={t("What Swarm does")}
          aria-describedby={tip}
          aria-expanded={help}
          onClick={() => setHelp(!help)}
          onBlur={() => setHelp(false)}
        >
          ?
        </button>
        <span role="tooltip" id={tip} className={`swarm-tip${help ? " is-open" : ""}`}>
          {t(SWARM_HELP)}
        </span>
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
