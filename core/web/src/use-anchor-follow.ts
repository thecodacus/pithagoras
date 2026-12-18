import { useEffect, useState } from "react";
import { local } from "./safe-storage";

const KEY = "pithagoras.anchorFollow";
const CHANGED = "anchor-follow-changed";

/** Whether anchor follow is on in this browser: off until turned on in Settings. */
export function anchorFollow(): boolean {
  return local.get(KEY) === "1";
}

export function setAnchorFollow(on: boolean): void {
  local.set(KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(CHANGED));
}

/**
 * Whether a new answer is read from its start: the chat then scrolls only until
 * the start of the answer is at the top edge of the window, and the text grows
 * downward under the reader (see the `anchor` of use-follow-bottom). Kept in
 * this browser, off until turned on in Settings.
 *
 * Kept up to date when it is changed anywhere in the page or in another tab:
 * the chat stays drawn behind Settings, and a switch turned there counts for
 * the next answer, not only once the chat is drawn again.
 */
export function useAnchorFollow(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(anchorFollow);
  useEffect(() => {
    const update = () => setOn(anchorFollow());
    window.addEventListener(CHANGED, update);
    window.addEventListener("storage", update);
    return () => {
      window.removeEventListener(CHANGED, update);
      window.removeEventListener("storage", update);
    };
  }, []);
  return [on, setAnchorFollow];
}
