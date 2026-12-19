import test from "node:test";
import assert from "node:assert/strict";
import { callPictures, chatPictures } from "../core/web/src/chat-pictures.ts";
import type { Item, ShownFile } from "../core/web/src/transcript.ts";

const folder = "/workspaces/proj";
const urls = { sent: (name: string) => `/sent/${name}`, shown: (p: string, v: string) => `/shown/${p}?v=${v}` };
const picture = (path: string, more: Partial<ShownFile> = {}): ShownFile => ({ path, kind: "picture", ...more });
const tool = (id: string, name: string, files?: ShownFile[]): Item => ({ kind: "tool", id, name, status: "done", ...(files ? { files } : {}) });

test("a chat's pictures are what was sent and the pictures calls gave, in the order of the conversation", () => {
  const items: Item[] = [
    { kind: "user", id: "u1", seq: 1, text: "look", images: [{ name: "a.png", mimeType: "image/png" }, { name: "b.png", mimeType: "image/png" }] },
    { kind: "user", id: "u2", seq: 2, text: "no pictures" },
    tool("t3", "bash"),
    tool("t4", "generate_image", [picture("generated-images/x.png", { title: "A lighthouse" })]),
    // Any tool's, and only its pictures: a clip and a file are not in the viewer.
    tool("t5", "plot", [picture("docs/plain.png"), { path: "docs/clip.webm", kind: "video" }, { path: "docs/data.csv", kind: "file" }, picture("docs/second.png")]),
  ];
  const list = chatPictures(items, folder, urls);
  assert.deepEqual(list.map((p) => p.id), ["sent:u1:a.png", "sent:u1:b.png", "shown:t4:generated-images/x.png", "shown:t5:docs/plain.png", "shown:t5:docs/second.png"]);
  assert.equal(list[0].src, "/sent/a.png");
  assert.equal(list[2].src, "/shown/generated-images/x.png?v=t4");
  // A title is the caption; a picture without one has none, and is described by its path.
  assert.equal(list[2].caption, "A lighthouse");
  assert.equal(list[3].caption, undefined);
  assert.equal(list[3].alt, "docs/plain.png");
  assert.equal(list[3].fileName, "plain.png");
});

test("a picture a call gave is asked for by the end that gave it, the address every other place draws it by", () => {
  // Voice mode's window and a card's tile version theirs by the end's seq, and the browser shares one download only between the same address.
  const [made, shown] = chatPictures([{ ...tool("t4", "generate_image", [picture("generated-images/x.png")]), filesSeq: 9 }, tool("t5", "show_image", [picture("docs/plain.png")])], folder, urls);
  assert.equal(made.src, "/shown/generated-images/x.png?v=9");
  assert.equal(shown.src, "/shown/docs/plain.png?v=t5", "from an item that does not say, by the item");
});

test("a changed picture is tied to the latest picture of the file it was made from, by a relative or an absolute path", () => {
  const items: Item[] = [
    tool("t1", "generate_image", [picture("generated-images/x.png")]),
    // The same file shown again is a newer picture, and what the edit after it starts from.
    tool("t2", "show_image", [picture("generated-images/x.png")]),
    tool("t3", "edit_image", [picture("generated-images/x-edited.png", { title: "Blue", from: [`${folder}/generated-images/x.png`] })]),
    tool("t4", "edit_image", [picture("generated-images/x-edited-2.png", { from: ["./generated-images/x-edited.png"] })]),
    // Made from a picture that was never shown here: nothing to tie it to.
    tool("t5", "edit_image", [picture("generated-images/y-edited.png", { from: ["somewhere/else.png"] })]),
    // Made from several pictures: it is tied to the first.
    tool("t7", "restyle", [picture("generated-images/x-edited-3.png", { from: ["generated-images/x-edited.png", "generated-images/x.png"] })]),
  ];
  const list = chatPictures(items, folder, urls);
  assert.deepEqual(list.map((p) => p.from), [undefined, undefined, "shown:t2:generated-images/x.png", "shown:t3:generated-images/x-edited.png", undefined, "shown:t3:generated-images/x-edited.png"]);
});

test("the pictures a call looked at are in the viewer, before the ones it gave, by the path it read", () => {
  const png = { data: "AAAA", mimeType: "image/png" };
  const items: Item[] = [
    { ...tool("t1", "read"), args: { path: ".skap/renders/crate.png" }, images: [png] },
    // Read through `tool_search`: the path is what the tool inside was given.
    { ...tool("t2", "tool_search"), args: { action: "call", name: "read", args: { path: "/tmp/shot.jpg" } }, images: [{ data: "BBBB", mimeType: "image/jpeg" }] },
    // A tool given no path is named by itself, and the picture has no caption and no file name of its own.
    { ...tool("t3", "browser_screenshot", [picture("docs/plain.png")]), images: [png, png] },
  ];
  const list = chatPictures(items, folder, urls);
  assert.deepEqual(list.map((p) => p.id), ["call:t1:0", "call:t2:0", "call:t3:0", "call:t3:1", "shown:t3:docs/plain.png"]);
  assert.equal(list[0].src, "data:image/png;base64,AAAA");
  assert.deepEqual([list[0].alt, list[0].caption, list[0].fileName], [".skap/renders/crate.png", ".skap/renders/crate.png", "crate.png"]);
  assert.deepEqual([list[1].src, list[1].caption, list[1].fileName], ["data:image/jpeg;base64,BBBB", "/tmp/shot.jpg", "shot.jpg"]);
  assert.deepEqual([list[2].alt, list[2].caption, list[2].fileName], ["browser_screenshot", undefined, undefined]);
  assert.deepEqual(callPictures(items[2] as Extract<Item, { kind: "tool" }>).map((p) => p.name), ["browser_screenshot", "browser_screenshot"]);
});
