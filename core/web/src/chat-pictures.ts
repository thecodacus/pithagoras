import type { CallImage, Item } from "./transcript";
import { insideFolder } from "./file-activity";
import { unwrapCall } from "./tool-activity";
import type { ViewerPicture } from "./image-viewer";
import { t } from "./i18n";

/** Where a chat's pictures are fetched from: the portal's address for a sent one and for one in the folder. */
export interface PictureUrls {
  sent: (name: string) => string;
  shown: (path: string, version: string) => string;
}

/** The id of a picture the person sent, and of one a call gave, as the viewer is told. */
export const sentPictureId = (itemId: string, name: string) => `sent:${itemId}:${name}`;
export const shownPictureId = (itemId: string, path: string) => `shown:${itemId}:${path}`;
/** The id of a picture a call's answer held, by its place among them. */
export const callPictureId = (itemId: string, index: number) => `call:${itemId}:${index}`;

type ToolItem = Extract<Item, { kind: "tool" }>;

/** A picture a call's answer held (see toolOutputImages), as the chat draws it and opens it. */
export interface CallPicture {
  id: string;
  /** The picture's bytes as an address an <img> takes. */
  src: string;
  /** What it is called: the file's name, where the call was given a path, or else the tool's. */
  name: string;
  /** The path the call was given, where it was given one: what pi's `read` read. */
  path?: string;
}

// One address for each picture, made once: a group's pictures are gone through again with every word of the step it is at.
const addresses = new WeakMap<CallImage, string>();
const addressOf = (image: CallImage): string => {
  let src = addresses.get(image);
  if (src === undefined) addresses.set(image, (src = `data:${image.mimeType};base64,${image.data}`));
  return src;
};

/**
 * The pictures a call's answer held, in their order: pi's `read` of a picture, a screenshot. Each is drawn from the
 * answer itself, the very picture the model was given, which the page already has.
 */
export function callPictures(item: ToolItem): CallPicture[] {
  if (!item.images?.length) return [];
  // Through `tool_search`, the tool inside and what it was given.
  const call = unwrapCall(item.name, item.args);
  const path = typeof call.input.path === "string" && call.input.path ? call.input.path : undefined;
  const name = (path && path.split("/").pop()) || call.name;
  return item.images.map((image, i) => ({ id: callPictureId(item.id, i), src: addressOf(image), name, ...(path ? { path } : {}) }));
}

/**
 * Every picture in a conversation, oldest first: what the person sent, the
 * pictures calls looked at (see callPictures) and the pictures calls gave (see
 * file-outputs.ts). This is what the viewer steps through.
 *
 * A changed picture is tied to the one it was changed from when that was shown
 * in the conversation too: the call says what it was made from (`from`; the
 * first of them, when there are several), and the latest picture by that path
 * before it is the one it started from. An original that never appeared here —
 * a file the agent was told about, a picture it had not shown — has nothing to
 * reach it, and the link is left out.
 */
export function chatPictures(items: Item[], folder: string, urls: PictureUrls): ViewerPicture[] {
  const list: ViewerPicture[] = [];
  const latestByPath = new Map<string, string>();
  for (const item of items) {
    if (item.kind === "user" && item.images) {
      for (const image of item.images) {
        list.push({ id: sentPictureId(item.id, image.name), src: urls.sent(image.name), alt: t("A picture sent with this message"), fileName: image.name });
      }
    } else if (item.kind === "tool") {
      for (const picture of callPictures(item)) {
        list.push({
          id: picture.id,
          src: picture.src,
          alt: picture.path ?? picture.name,
          ...(picture.path ? { caption: picture.path, fileName: picture.name } : {}),
        });
      }
      for (const { path, title, kind, from: made } of item.files ?? []) {
        if (kind !== "picture") continue;
        const id = shownPictureId(item.id, path);
        const changed = made?.[0] && insideFolder(folder, made[0]);
        const from = changed && latestByPath.get(changed);
        list.push({
          id,
          // By the end that showed it, which is the version every other place draws it by (voice mode's window, a card's tile), so that the browser has one download for it, not one for each.
          src: urls.shown(path, String(item.filesSeq ?? item.id)),
          alt: title ?? path,
          ...(title ? { caption: title } : {}),
          fileName: path.split("/").pop() || undefined,
          ...(from ? { from } : {}),
        });
        const own = insideFolder(folder, path);
        if (own) latestByPath.set(own, id);
      }
    }
  }
  return list;
}
