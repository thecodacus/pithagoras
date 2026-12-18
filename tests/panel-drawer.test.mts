import test from "node:test";
import assert from "node:assert/strict";
import { matchPanels, pinnedPanels, pinPanel, PIN_LIMIT, recentPanels, rememberPanel } from "../core/web/src/panel-drawer.ts";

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

test("panels are pinned in the order they were, no more than the limit, and one whose extension is gone holds no place", () => {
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
    // An extension taken out: its pin goes at the next change, and makes room.
    there.delete("a/1");
    assert.deepEqual(pinPanel("a/5", true, present), ["a/2", "a/4", "a/5"]);
  } finally {
    delete (globalThis as any).localStorage;
  }
});

test("where the browser keeps nothing, what was pinned and opened lasts as long as the page", () => {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
  const mine = (key: string) => key.startsWith("blocked/");
  try {
    pinPanel("blocked/a", true, mine);
    assert.deepEqual(pinPanel("blocked/b", true, mine), ["blocked/a", "blocked/b"]);
    assert.deepEqual(pinnedPanels(), ["blocked/a", "blocked/b"]);
    rememberPanel("blocked/a");
    rememberPanel("blocked/b");
    assert.deepEqual(recentPanels().slice(0, 2), ["blocked/b", "blocked/a"]);
  } finally {
    delete (globalThis as any).localStorage;
  }
});
