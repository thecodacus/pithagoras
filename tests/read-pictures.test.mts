import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTranscript } from '../core/web/src/transcript.ts';

// What pi's `read` answers for a picture: its text, then the picture as the model is given it.
const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgAAACAAFUok9dAAAAAElFTkSuQmCC';
const NOTE = '[Current model does not support images. The image will be omitted from this request.]';

const readCall = (path: string, content: unknown[]) => {
  const [tool] = buildTranscript([
    { seq: 1, type: 'tool_execution_start', payload: { toolCallId: 'r', toolName: 'read', args: { path } } },
    { seq: 2, type: 'tool_execution_end', payload: { toolCallId: 'r', toolName: 'read', result: { content } } },
  ]) as any[];
  return tool;
};

test("a read of a picture keeps the picture it answered with, and its text with the note", () => {
  const tool = readCall('.skap/renders/crate.png', [{ type: 'text', text: `Read image file [image/png]\n${NOTE}` }, { type: 'image', data: PIXEL, mimeType: 'image/png' }]);
  assert.deepEqual(tool.images, [{ data: PIXEL, mimeType: 'image/png' }]);
  assert.equal(tool.output, `Read image file [image/png]\n${NOTE}`);
});

test("a picture read from outside the chat's folder is kept too: the model was given it, as the text of a file outside is shown", () => {
  const tool = readCall('/tmp/elsewhere.png', [{ type: 'text', text: 'Read image file [image/png]' }, { type: 'image', data: PIXEL, mimeType: 'image/png' }]);
  assert.deepEqual(tool.images, [{ data: PIXEL, mimeType: 'image/png' }]);
});

test('a read of a text file is as it was: its text, and no picture', () => {
  const tool = readCall('src/main.ts', [{ type: 'text', text: 'export const a = 1;' }]);
  assert.equal(tool.output, 'export const a = 1;');
  assert.equal('images' in tool, false);
});
