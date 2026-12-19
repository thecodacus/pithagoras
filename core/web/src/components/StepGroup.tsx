import { memo, useMemo, useState } from "react";
import { LuChevronRight, LuListTree } from "react-icons/lu";
import { t, tp, useLanguage } from "../i18n";
import type { Chat } from "../extensions/slots";
import { callPictures } from "../chat-pictures";
import { failedSteps, type Step } from "../step-groups";
import { StepPictures } from "./StepPictures";
import { TranscriptRow, type RowActions } from "./TranscriptRow";

type Props = {
  /** Its name in the conversation, which stays the same while steps are added (see groupSteps). */
  id: string;
  steps: Step[];
  /** The classes that play each step in, as the chat works them out for every row (see TranscriptRow's `enter`). */
  enters: string[];
  /** Whether the group came in while the chat was open, for the moment it is played in when it has loaded (motion.css). */
  live: string;
  /** Whether the agent is still at its run: shut, it shows the step it is at only then. */
  going: boolean;
  running: boolean;
  sessionId: string;
  chat?: Chat;
  act: RowActions;
};

/**
 * A run of the agent's steps, its reasoning and its tool calls, folded to its
 * head, which says how many steps there are and how many calls failed, and
 * while the agent is still at it, under the head, the newest step: the one that
 * says what it is doing now. The head opens it to all of them in the order they
 * came.
 *
 * Shut, the head shows at its right the pictures its calls looked at (see
 * StepPictures), as a step on its own does beside its card: what the agent saw,
 * without opening every call.
 *
 * Open or shut stays as it was set while steps are added: the group is the same
 * element for as long as its run goes on (see groupSteps). A step comes in as
 * any row does, and shut, it takes the place of the one before it.
 */
export const StepGroup = memo(function StepGroup({ id, steps, enters, live, going, running, sessionId, chat, act }: Props) {
  useLanguage();
  const [open, setOpen] = useState(false);
  const many = steps.length > 1;
  // Keyed by the step: opened, what was the front one stays the element it was, and whatever it has open stays open.
  const first = open || !many ? 0 : going ? steps.length - 1 : steps.length;
  const failed = failedSteps(steps);
  const pictures = useMemo(() => steps.flatMap((step) => (step.kind === "tool" ? callPictures(step) : [])), [steps]);
  const shown = steps.slice(first).map((step, i) => (
    <TranscriptRow
      key={step.id}
      item={step}
      step
      enter={enters[first + i]}
      mine=""
      // What it is for, a notice that shakes as it comes in, is never a step.
      entering={false}
      running={running}
      editing={false}
      last={false}
      switching={false}
      sessionId={sessionId}
      chat={chat}
      // A step is reasoning or a call: no markdown, so no diagrams.
      mermaid={null}
      mermaidOptions={undefined}
      act={act}
    />
  ));
  return (
    <div data-key={id} className={`chat-steps${open ? " is-open" : ""}${live}`}>
      {many && (
        <div className="chat-steps-bar">
          <button
            type="button"
            className="chat-steps-head"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            title={open ? t("Show only the latest step") : t("Show every step")}
          >
            <span className="chat-steps-icon" aria-hidden>
              <LuListTree />
            </span>
            <span>{tp(steps.length, "{n} step", "{n} steps")}</span>
            {failed > 0 && <span className="chat-tool-badge is-error">{tp(failed, "{n} failed", "{n} failed")}</span>}
            <LuChevronRight className="chat-chevron" aria-hidden />
          </button>
          {!open && pictures.length > 0 && <StepPictures pictures={pictures} onOpen={act.openPicture} />}
        </div>
      )}
      {!many && pictures.length > 0 ? (
        // A step on its own is its own head: its pictures are beside its card.
        <div className="chat-steps-bar is-one">
          {shown}
          <StepPictures pictures={pictures} onOpen={act.openPicture} />
        </div>
      ) : (
        shown
      )}
    </div>
  );
}, sameProps);

/** Drawn again only when what it shows changes: its steps and how each comes in are new lists with every draw of the chat. */
function sameProps(a: Props, b: Props): boolean {
  return (Object.keys(a) as (keyof Props)[]).every((key) => {
    const x = a[key];
    const y = b[key];
    return Array.isArray(x) && Array.isArray(y) ? x.length === y.length && x.every((v, i) => v === y[i]) : x === y;
  });
}
