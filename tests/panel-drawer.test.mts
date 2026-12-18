import test from "node:test";
import assert from "node:assert/strict";
import { matchPanels, recentPanels, rememberPanel } from "../core/web/src/panel-drawer.ts";

const NAMES = ["Console", "Logs", "Metrics", "Database", "Translator", "Weather", "Timer", "Session canvases", "Café notes"];
const find = (query: string) => matchPanels(NAMES, query, (name) => name);

test("the drawer's search finds a panel by any part of its name, those it starts a word of first", () => {
  assert.deepEqual(find(""), NAMES, "nothing typed is every panel, in its order");
  assert.deepEqual(find("  "), NAMES);
  assert.deepEqual(find("t"), ["Translator", "Timer", "Metrics", "Database", "Weather", "Café notes"]);
  assert.deepEqual(find("CAN"), ["Session canvases"], "a word inside the name starts there too, whatever the case");
  assert.deepEqual(find("cafe"), ["Café notes"], "accents aside");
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
