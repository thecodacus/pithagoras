import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitFences, splitInlineCode } from '../core/web/src/code-fences.ts';

const fence = '```js\nconst x = 1;\n```';

test('a fenced block is cut out of the text around it, fences and all, and the text is kept as it was typed', () => {
  assert.deepEqual(splitFences(`Look at **this**:\n\n${fence}\n\nand _that_.`), [
    { code: false, text: 'Look at **this**:' },
    { code: true, text: fence },
    { code: false, text: 'and _that_.' },
  ]);
  assert.deepEqual(splitFences('no code here\n  just lines'), [{ code: false, text: 'no code here\n  just lines' }]);
  assert.deepEqual(splitFences(fence), [{ code: true, text: fence }]);
});

test('a fence is closed by one of its own character at least as long, and one left open runs to the end', () => {
  assert.deepEqual(splitFences('~~~\na\n```\nb\n~~~~\nafter'), [
    { code: true, text: '~~~\na\n```\nb\n~~~~' },
    { code: false, text: 'after' },
  ]);
  assert.deepEqual(splitFences('````\n```\nstill code\n````'), [{ code: true, text: '````\n```\nstill code\n````' }]);
  assert.deepEqual(splitFences('before\n```sh\nnpm test'), [
    { code: false, text: 'before' },
    { code: true, text: '```sh\nnpm test' },
  ]);
  // Words after the closing fence: not a close.
  assert.deepEqual(splitFences('```\na\n``` not yet\n```'), [{ code: true, text: '```\na\n``` not yet\n```' }]);
});

test('backticks with a backtick after them, or more than three spaces before them, do not open a fence', () => {
  assert.deepEqual(splitFences('```a`b\nnext'), [{ code: false, text: '```a`b\nnext' }]);
  assert.deepEqual(splitFences('    ```\ncode?'), [{ code: false, text: '    ```\ncode?' }]);
});

test('a code span runs from a run of backticks to the next of the same length, and an unmatched run is text', () => {
  assert.deepEqual(splitInlineCode('run `npm test` now'), [
    { code: false, text: 'run ' },
    { code: true, text: 'npm test' },
    { code: false, text: ' now' },
  ]);
  assert.deepEqual(splitInlineCode('``a ` b`` and `c`'), [
    { code: true, text: 'a ` b' },
    { code: false, text: ' and ' },
    { code: true, text: 'c' },
  ]);
  assert.deepEqual(splitInlineCode('a ` alone'), [{ code: false, text: 'a ` alone' }]);
  assert.deepEqual(splitInlineCode('``one`'), [{ code: false, text: '``one`' }]);
  // One space comes off each end when both have one, so a span can start or end with a backtick.
  assert.deepEqual(splitInlineCode('`` `a` ``'), [{ code: true, text: '`a`' }]);
  assert.deepEqual(splitInlineCode('`  `'), [{ code: true, text: '  ' }]);
});

test('a long run of backticks with no match is text, and is found in one pass', () => {
  const run = '`'.repeat(200_000);
  assert.deepEqual(splitInlineCode(`a ${run} b`), [{ code: false, text: `a ${run} b` }]);
  // Many runs, none of the same length, so none closes another: each is looked at once, not searched past to the end.
  const many = Array.from({ length: 1500 }, (_, i) => `${'`'.repeat(i + 1)}x`).join('');
  const started = performance.now();
  assert.deepEqual(splitInlineCode(many), [{ code: false, text: many }]);
  assert.ok(performance.now() - started < 1000);
});

