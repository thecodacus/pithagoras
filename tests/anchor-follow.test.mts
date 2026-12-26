import { test } from "node:test";
import assert from "node:assert/strict";
import { anchorTop } from "../core/web/src/use-follow-bottom";

test("anchorTop puts the content offset at the top edge", () => {
  assert.equal(anchorTop(500, 2000, 800), 500);
});

test("anchorTop clamps above the start", () => {
  assert.equal(anchorTop(-20, 2000, 800), 0);
});

test("anchorTop clamps below the end", () => {
  assert.equal(anchorTop(5000, 2000, 800), 1200);
});

test("anchorTop on a box that shows everything", () => {
  assert.equal(anchorTop(500, 800, 800), 0);
});
test("the switch counts in this page where storage keeps the old value and refuses to change or remove it", async () => {
  // Storage that still answers with what it had, and refuses every change.
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: () => "1",
      setItem: () => { throw new Error("blocked"); },
      removeItem: () => { throw new Error("blocked"); },
    },
  });
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  const { anchorFollow, setAnchorFollow, heardAnchorFollow } = await import("../core/web/src/use-anchor-follow");
  assert.equal(anchorFollow(), true);
  setAnchorFollow(false);
  assert.equal(anchorFollow(), false);
  // Switched on in another tab: that holds here too.
  heardAnchorFollow("pithagoras.anchorFollow", "1");
  assert.equal(anchorFollow(), true);
  heardAnchorFollow("another.key", "0");
  assert.equal(anchorFollow(), true);
  // Heard by the page itself, with Settings shut and no hook listening.
  (globalThis as any).window.dispatchEvent(Object.assign(new Event("storage"), { key: "pithagoras.anchorFollow", newValue: "0" }));
  assert.equal(anchorFollow(), false);
});
