import { local } from "./safe-storage";

/**
 * What the chat's panel drawer keeps and finds: the panels opened from it last, those pinned to the header beside
 * it, and those whose name has what was typed in its search. The drawer itself is components/PanelDrawer.tsx.
 */

/** Where the panels opened from the drawer are kept, newest first, by their keys ("<package>/<id>"). For this browser. */
const KEY = "panelRecents";
/** How many are kept: more than the drawer shows, so that one taken out leaves the next in its place. */
const KEPT = 12;

/** The panels opened from the drawer, newest first. What cannot be read is none. */
export function recentPanels(): string[] {
  return readKeys(KEY);
}

/**
 * The lists as this page last wrote them: where the browser keeps nothing (storage blocked), they last as long as the
 * page does, instead of each change starting again from none.
 */
const written = new Map<string, string[]>();

/** A list of panels' keys kept under `name`. What cannot be read is none. */
function readKeys(name: string): string[] {
  const stored = local.get(name);
  if (stored === null) return written.get(name) ?? [];
  try {
    const kept = JSON.parse(stored);
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

function writeKeys(name: string, keys: string[]): string[] {
  written.set(name, keys);
  local.set(name, JSON.stringify(keys));
  return keys;
}

/** `key` opened from the drawer: first, once. Returns the list as it is now. */
export function rememberPanel(key: string): string[] {
  return writeKeys(KEY, [key, ...recentPanels().filter((k) => k !== key)].slice(0, KEPT));
}

/**
 * How many panels can be pinned to the chat's header, beside the drawer's button: four buttons and the drawer's
 * keep the header to a short row beside the chat's title on a desktop. A phone shows fewer of them
 * (`PINS_ON_A_PHONE`); the rest are reached from the drawer, where they are marked as pinned.
 */
export const PIN_LIMIT = 4;
/** How many of the pinned panels a phone's header has room for beside the chat's title and the menu button. */
export const PINS_ON_A_PHONE = 2;
const PINS = "panelPins";

/** The panels pinned to the header, in the order they were pinned, by their keys. For this browser. */
export function pinnedPanels(): string[] {
  return readKeys(PINS);
}

/**
 * `key` pinned (`pin`), last, or unpinned. `kept` is what may stay pinned: a panel whose extension is gone is let
 * go, so it does not hold a place. Returns the list as it is now: one pinned already keeps its place, and one more
 * than `PIN_LIMIT` is not pinned.
 */
export function pinPanel(key: string, pin: boolean, kept: (key: string) => boolean): string[] {
  const was = pinnedPanels().filter(kept);
  return writeKeys(PINS, !pin ? was.filter((k) => k !== key) : was.includes(key) || was.length >= PIN_LIMIT ? was : [...was, key]);
}

/**
 * Those of `items` whose name has `query` in it, case and accents aside: the ones it starts a word of first, then the
 * rest, each in the order they came in. An empty query is all of them.
 */
export function matchPanels<T>(items: readonly T[], query: string, nameOf: (item: T) => string): T[] {
  const want = fold(query.trim());
  if (!want) return [...items];
  const starts: T[] = [];
  const within: T[] = [];
  for (const item of items) {
    const name = fold(nameOf(item));
    let at = name.indexOf(want);
    if (at < 0) continue;
    // Any place it is in the name that starts a word, not only the first.
    while (at > 0 && !/[\s\-_/.(]/.test(name[at - 1])) at = name.indexOf(want, at + 1);
    (at >= 0 ? starts : within).push(item);
  }
  return [...starts, ...within];
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
