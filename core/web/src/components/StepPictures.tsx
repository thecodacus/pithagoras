import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { CallPicture } from "../chat-pictures";
import { tp } from "../i18n";
import { isEscape } from "../shortcuts";
import { firstShownPicture } from "../step-groups";

/** A picture's side and the space between two, in pixels: as chat.css draws them (`.chat-step-picture`). */
const SIZE = 26;
const GAP = 4;

/**
 * The pictures the calls of a folded group looked at, small, in the order they came, at the right of its first line:
 * as many as there is room for, the last of them, and a "+N" for the ones before. A click on one, or Enter, opens it in
 * the chat's viewer, which steps through the others; "+N" opens the first of the ones it stands for. Pointed at, one
 * shows a larger look at it with its name, and so does one the keyboard has reached.
 */
export function StepPictures({ pictures, onOpen }: { pictures: CallPicture[]; onOpen: (id: string) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = row.current!;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const from = firstShownPicture(pictures.length, room, SIZE, GAP);
  return (
    <div ref={row} className="chat-step-pictures">
      {from > 0 && (
        <button type="button" className="chat-step-pictures-more" aria-haspopup="dialog" title={tp(from, "{n} more picture", "{n} more pictures")} onClick={() => onOpen(pictures[0].id)}>
          +{from}
        </button>
      )}
      {pictures.slice(from).map((picture) => (
        <Thumbnail key={picture.id} picture={picture} onOpen={onOpen} />
      ))}
    </div>
  );
}

function Thumbnail({ picture, onOpen }: { picture: CallPicture; onOpen: (id: string) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [peek, setPeek] = useState(false);
  // Pointed at while the keys are elsewhere (in the message box), Escape takes the look away too.
  useEffect(() => {
    if (!peek) return;
    const close = (e: KeyboardEvent) => isEscape(e) && setPeek(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [peek]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="chat-step-picture"
        data-picture-id={picture.id}
        aria-label={picture.name}
        aria-haspopup="dialog"
        onClick={() => {
          setPeek(false);
          onOpen(picture.id);
        }}
        // Not on a touch: there a tap opens the picture, and nothing is pointed at.
        onPointerEnter={(e) => e.pointerType === "mouse" && setPeek(true)}
        onPointerLeave={() => setPeek(false)}
        onFocus={(e) => e.currentTarget.matches(":focus-visible") && setPeek(true)}
        onBlur={() => setPeek(false)}
        onKeyDown={(e) => {
          if (!isEscape(e) || !peek) return;
          e.stopPropagation();
          setPeek(false);
        }}
      >
        <img src={picture.src} alt="" draggable={false} />
      </button>
      {peek && <Peek at={button} picture={picture} />}
    </>
  );
}

/**
 * The larger look at a picture pointed at: the picture with its name under it, in a thin frame, over its thumbnail, or
 * under it where there is no room above, and inside the window either way. It follows its thumbnail, which moves as the
 * conversation scrolls and grows.
 */
function Peek({ at, picture }: { at: RefObject<HTMLButtonElement>; picture: CallPicture }) {
  const card = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      const thumb = at.current?.getBoundingClientRect();
      const el = card.current;
      if (thumb && el) {
        const { width: w, height: h } = el.getBoundingClientRect();
        const top = thumb.top - h - 6 >= 8 ? thumb.top - h - 6 : thumb.bottom + 6;
        // In a window too short for it either side, over the thumbnail rather than out of sight.
        el.style.top = `${Math.max(8, Math.min(top, window.innerHeight - h - 8))}px`;
        el.style.left = `${Math.max(8, Math.min(thumb.right - w, window.innerWidth - w - 8))}px`;
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [at]);
  return createPortal(
    <div ref={card} className={`chat-step-peek${ready ? " is-ready" : ""}`} aria-hidden>
      <img src={picture.src} alt="" onLoad={() => setReady(true)} />
      <span>{picture.name}</span>
    </div>,
    document.body,
  );
}
