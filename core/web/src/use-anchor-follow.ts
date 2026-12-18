import { useEffect, useState } from "react";
import { local } from "./safe-storage";

const KEY = "pithagoras.anchorFollow";
const CHANGED = "anchor-follow-changed";

// As switched in this page, or in another tab since: it counts before what
// storage says, which may be blocked or full and keep nothing, or still hold
// the old value it could neither overwrite nor remove.
let switched: boolean | undefined;

/** Whether anchor follow is on in this browser: off until turned on in Settings. */
export function anchorFollow(): boolean {
  return switched ?? local.get(KEY) === "1";
}

export function setAnchorFollow(on: boolean): void {
  switched = on;
  local.set(KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(CHANGED));
}

/** Switched in another tab (its `storage` event): that holds here too. */
export function heardAnchorFollow(key: string | null, value: string | null): void {
  if (key === KEY || key === null) switched = value === null ? undefined : value === "1";
}

// Heard for as long as the page is open, not only while Settings is: what is
// switched here counts before storage, so a switch in another tab missed here
// would leave this page on the old value for good.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => heardAnchorFollow((e as StorageEvent).key, (e as StorageEvent).newValue));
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
    // Another tab's switch is taken in above, before this is told.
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
