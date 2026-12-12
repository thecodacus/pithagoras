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