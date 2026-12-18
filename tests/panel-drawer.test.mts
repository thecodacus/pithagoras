import test from "node:test";
import assert from "node:assert/strict";
import { activePins, matchPanels, pinnedPanels, pinPanel, PIN_LIMIT, recentPanels, rememberPanel } from "../core/web/src/panel-drawer.ts";

const NAMES = ["Console", "Logs", "Metrics", "Database", "Translator", "Weather", "Timer", "Session canvases", "Café notes"];
const find = (query: string) => matchPanels(NAMES, query, (name) => name);

test("the drawer's search finds a panel by any part of its name, those it starts a word of first", () => {
  assert.deepEqual(find(""), NAMES, "nothing typed is every panel, in its order");
  assert.deepEqual(find("  "), NAMES);
  assert.deepEqual(find("t"), ["Translator", "Timer", "Metrics", "Database", "Weather", "Café notes"]);
  assert.deepEqual(find("CAN"), ["Session canvases"], "a word inside the name starts there too, whatever the case");
  assert.deepEqual(find("cafe"), ["Café notes"], "accents aside");
  assert.deepEqual(matchPanels(["Canon", "Annotated notes"], "no", (name) => name), ["Annotated notes", "Canon"], "a word it starts later in the name counts, though it is inside one before");
  assert.deepEqual(find("zzz"), []);
});

test("the panels opened from the drawer are kept newest first, each once, twelve at most", () => {
  const kept = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  try {
    assert.deepEqual(recentPanels(), []);
    rememberPanel("a/files");
    rememberPanel("b/git");
    assert.deepEqual(rememberPanel("a/files"), ["a/files", "b/git"]);
    assert.deepEqual(recentPanels(), ["a/files", "b/git"]);
    // Cleared in the browser, it is none: not what this page wrote before.
    kept.delete("panelRecents");
    assert.deepEqual(recentPanels(), []);
    for (let i = 0; i < 20; i++) rememberPanel(`x/${i}`);
    assert.equal(recentPanels().length, 12);
    assert.equal(recentPanels()[0], "x/19");
    // What cannot be read is none, and what is not a key is left out.
    kept.set("panelRecents", "{not json");
    assert.deepEqual(recentPanels(), []);
    kept.set("panelRecents", JSON.stringify(["a/files", 3, null]));
    assert.deepEqual(recentPanels(), ["a/files"]);
  } finally {
    delete (globalThis as any).localStorage;
  }
});

test("panels are pinned in the order they were, no more than the limit, and one whose panel is not there holds no place and stays pinned", () => {
  const kept = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
  };
  const there = new Set(["a/1", "a/2", "a/3", "a/4", "a/5"]);
  const present = (key: string) => there.has(key);
  try {
    assert.equal(PIN_LIMIT, 4);
    assert.deepEqual(pinnedPanels(), []);
    for (const key of ["a/1", "a/2", "a/3", "a/4"]) pinPanel(key, true, present);
    assert.deepEqual(pinnedPanels(), ["a/1", "a/2", "a/3", "a/4"]);
    // One more is not pinned, and none is pushed out.
    assert.deepEqual(pinPanel("a/5", true, present), ["a/1", "a/2", "a/3", "a/4"]);
    // Pinned again, one keeps its place; unpinned, it is let go.
    assert.deepEqual(pinPanel("a/2", true, present), ["a/1", "a/2", "a/3", "a/4"]);
    assert.deepEqual(pinPanel("a/3", false, present), ["a/1", "a/2", "a/4"]);
    // A panel that is not there (its extension loading, failed or taken out) makes room, and keeps its pin.
    there.delete("a/1");
    assert.deepEqual(pinPanel("a/5", true, present), ["a/1", "a/2", "a/4", "a/5"]);
    // Back, it holds its place again: four, and the next is refused.
    there.add("a/1");
    assert.deepEqual(pinPanel("a/3", true, present), ["a/1", "a/2", "a/4", "a/5"]);
    // One pinned while another was away waits behind the four when it is back, and moves up when one goes.
    there.delete("a/2");
    assert.deepEqual(pinPanel("a/3", true, present), ["a/1", "a/2", "a/4", "a/5", "a/3"]);
    there.add("a/2");
    assert.deepEqual(activePins(pinnedPanels(), present), ["a/1", "a/2", "a/4", "a/5"]);
    assert.deepEqual(activePins(pinPanel("a/4", false, present), present), ["a/1", "a/2", "a/5", "a/3"]);
  } finally {
    delete (globalThis as any).localStorage;
  }
});

test("where the browser keeps nothing, what was pinned and opened lasts as long as the page", () => {
  const all = () => true;
  try {
    // Full: what was there is read, and what is written is not kept.
    (globalThis as any).localStorage = { getItem: () => "[]", setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    pinPanel("full/a", true, all);
    assert.deepEqual(pinPanel("full/b", true, all), ["full/a", "full/b"]);
    assert.deepEqual(pinnedPanels(), ["full/a", "full/b"]);
    // Another tab that writes one the browser keeps: that is what there is, not what this page could not keep.
    (globalThis as any).localStorage = { getItem: () => JSON.stringify(["other/x"]), setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    assert.deepEqual(pinnedPanels(), ["other/x"]);
    // Blocked: nothing can be read or written.
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
    pinPanel("blocked/a", true, all);
    assert.deepEqual(pinPanel("blocked/b", true, all), ["blocked/a", "blocked/b"]);
    assert.deepEqual(pinPanel("blocked/a", false, all), ["blocked/b"]);
    rememberPanel("blocked/a");
    rememberPanel("blocked/b");
    assert.deepEqual(recentPanels(), ["blocked/b", "blocked/a"]);
  } finally {
    delete (globalThis as any).localStorage;
  }
});
