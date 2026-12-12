import { useCallback, useState } from "react";
import { local } from "./safe-storage";

const KEY = "pithagoras.anchorFollow";

/**
 * Whether a new answer is read from its start: the chat then scrolls only until
 * the start of the answer is at the top edge of the window, and the text grows
 * downward under the reader (see the `anchor` of use-follow-bottom). Kept in
 * this browser, off until turned on in Settings.
 */
export function useAnchorFollow(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => local.get(KEY) === "1");
  const change = useCallback((yes: boolean) => {
    setOn(yes);
    local.set(KEY, yes ? "1" : "0");
  }, []);
  return [on, change];
}