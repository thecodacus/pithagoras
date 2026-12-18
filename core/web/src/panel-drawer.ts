import { local } from "./safe-storage";

/**
 * What the chat's panel drawer keeps and finds: the panels opened from it last, and those whose name has what was
 * typed in its search. The drawer itself is components/PanelDrawer.tsx.
 */

/** Where the panels opened from the drawer are kept, newest first, by their keys ("<package>/<id>"). For this browser. */
const KEY = "panelRecents";
/** How many are kept: more than the drawer shows, so that one taken out leaves the next in its place. */
const KEPT = 12;

/** The panels opened from the drawer, newest first. What cannot be read is none. */
export function recentPanels(): string[] {
  try {
    const kept = JSON.parse(local.get(KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : [];
  } catch {
    return [];
  }
}

/** `key` opened from the drawer: first, once. Returns the list as it is now. */
export function rememberPanel(key: string): string[] {
  const now = [key, ...recentPanels().filter((k) => k !== key)].slice(0, KEPT);
  local.set(KEY, JSON.stringify(now));
  return now;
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
    const at = name.indexOf(want);
    if (at < 0) continue;
    (at === 0 || /[\s\-_/.(]/.test(name[at - 1]) ? starts : within).push(item);
  }
  return [...starts, ...within];
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
