import { test } from "node:test";
import assert from "node:assert/strict";
import { access, chmod, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

// The builtin channel packages against a stand-in for their platform, which is
// all they talk to: Telegram over fetch.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
/** Where Telegram serves the files of the bot whose token is "t": /file comes before the bot, unlike a method. */
const TELEGRAM_FILES = "https://api.telegram.org/file/bott/";
/** A file from there, and a 404 at any other address, as Telegram answers. */
const telegramFile = (url: string, bytes: Buffer) =>
  url.startsWith(TELEGRAM_FILES) ? new Response(bytes) : new Response("Not Found", { status: 404 });

/** What the portal says of a message before it is asked: here everybody is let in, and "stop" is the one stop. */
const portal = { admits: (_from: unknown) => true, interrupts: (text: string) => text === "stop" };

/** A Telegram that answers what the package asks, and hands it what the test puts in the inbox. */
function telegram() {
  const calls: { method: string; body: any }[] = [];
  const inbox: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) => {
    const method = String(url).split("/").pop()!;
    calls.push({ method, body: JSON.parse(init.body) });
    if (method === "getUpdates") {
      while (!inbox.length) {
        if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        await sleep(5);
      }
      return json({ ok: true, result: inbox.splice(0) });
    }
    return json({ ok: true, result: method === "getMe" ? { username: "bot" } : {} });
  }) as any;
  return { calls, inbox, restore: () => (globalThis.fetch = real) };
}

test("a Telegram button is answered only by somebody the portal says may, and stays open for them", async () => {
  const api = telegram();
  const controller = new AbortController();
  const { start } = await import("../channels/telegram/index.js");
  const channel = await start({ config: { botToken: "t" }, ...portal, log() {}, signal: controller.signal, ask: async () => "" });
  try {
    const answer = channel.prompt("chat:1", {
      id: "abcdefghijklmnopqrstuvwxyz",
      method: "confirm",
      question: "Delete branch release?",
      // As the portal answers it: the person it was put to, or the primary user.
      canAnswer: (senderId: string) => senderId === "111",
    });
    let settled: any;
    void answer.then((value: any) => (settled = value));
    await sleep(20);

    // The button's data is the last sixteen characters of the portal's id, and the index.
    const data = `${"abcdefghijklmnopqrstuvwxyz".slice(-16)}:0`;
    const tap = (from: number) => ({ update_id: Math.floor(Math.random() * 1e9), callback_query: { id: `q${from}`, data, from: { id: from }, message: { chat: { id: 1 }, message_id: 5 } } });

    api.inbox.push(tap(999));
    await sleep(60);
    assert.equal(settled, undefined, "a member of the group who is not that person did not answer it");
    assert.equal(api.calls.some((c) => c.method === "editMessageText"), false, "the buttons are still there");
    const refused = api.calls.find((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === "q999");
    assert.match(refused!.body.text, /not for you/);

    api.inbox.push(tap(111));
    await sleep(60);
    assert.deepEqual(settled, { value: true });
    assert.ok(api.calls.some((c) => c.method === "editMessageText"), "the question now reads as decided");
  } finally {
    controller.abort();
    await channel.stop();
    api.restore();
  }
});

test("a tap on a Telegram one-tap reply reaches the agent as if it were typed, and the buttons come off", async () => {
  const api = telegram();
  const controller = new AbortController();
  const asked: { text: string; meta: any }[] = [];
  const { start } = await import("../channels/telegram/index.js");
  const channel = await start({
    config: { botToken: "t" },
    ...portal,
    log() {},
    signal: controller.signal,
    ask: async (text: string, meta: any) => (asked.push({ text, meta }), "on it"),
  });
  try {
    api.inbox.push({
      update_id: 1,
      callback_query: { id: "q1", data: "say:yes", from: { id: 42, first_name: "Kim" }, message: { chat: { id: 7 }, message_id: 5, text: "Shall I go on?" } },
    });
    await until(() => api.calls.some((c) => c.method === "editMessageReplyMarkup"), "the buttons came off");
    assert.equal(asked.length, 1);
    assert.equal(asked[0].text, "yes", "the reply the button stands for, not the question it was under");
    assert.equal(asked[0].meta.chatId, "7");
    assert.equal(asked[0].meta.from.id, "42", "from the person who tapped");
    const said = api.calls.filter((c) => c.method === "sendMessage");
    assert.deepEqual(said.map((c) => [c.body.chat_id, c.body.text]), [["7", "on it"]]);
  } finally {
    controller.abort();
    await channel.stop();
    api.restore();
  }
});

test("a picture or a clip Telegram refuses is a failure the portal hears of, so it can name the file instead", async () => {
  const api = telegram();
  const answered = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any) =>
    /\/send(Photo|Video)$/.test(String(url)) ? json({ ok: false, description: "file is too big" }) : answered(url, init)) as any;
  const controller = new AbortController();
  const failed: string[] = [];
  const { start } = await import("../channels/telegram/index.js");
  const channel = await start({
    config: { botToken: "t" },
    ...portal,
    log() {},
    signal: controller.signal,
    ask: async (_text: string, meta: any) => {
      const file = { name: "a.bin", data: Buffer.from("x").toString("base64") };
      await meta.onPicture(file).catch((e: Error) => failed.push(`picture: ${e.message}`));
      await meta.onVideo(file).catch((e: Error) => failed.push(`video: ${e.message}`));
      return "done";
    },
  });
  try {
    api.inbox.push({ update_id: 1, message: { chat: { id: 7 }, from: { id: 42 }, message_id: 1, text: "show me" } });
    await until(() => api.calls.some((c) => c.method === "sendMessage"), "the answer came back");
    assert.deepEqual(failed, ["picture: file is too big", "video: file is too big"]);
  } finally {
    controller.abort();
    await channel.stop();
    api.restore();
  }
});

test("a Telegram photo reaches the agent as a picture, a voice note as its transcript, and what is not taken is said to be left out", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
  const posts: { url: string; body: any }[] = [];
  const inbox: any[] = [];
  const sent: string[] = [];
  const asked: { text: string; meta: any }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = String(url);
    const method = u.split("/").pop()!;
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body;
    posts.push({ url: u, body });
    if (u.includes("/file/")) return telegramFile(u, jpeg);
    if (u.endsWith("/audio/transcriptions")) {
      assert.ok(body instanceof FormData, "the recording goes as a multipart upload");
      return json({ text: "hello world" });
    }
    if (method === "getUpdates") {
      while (!inbox.length) {
        if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        await sleep(5);
      }
      return json({ ok: true, result: inbox.splice(0) });
    }
    if (method === "getMe") return json({ ok: true, result: { username: "bot" } });
    if (method === "getFile") return json({ ok: true, result: { file_path: `files/${body.file_id}` } });
    if (method === "sendMessage") sent.push(String(body.text));
    return json({ ok: true, result: {} });
  }) as any;
  const controller = new AbortController();
  let channel: any;
  try {
    const { start } = await import("../channels/telegram/index.js");
    channel = await start({
      config: { botToken: "t", transcribeUrl: "https://stt.test/v1", transcribeKey: "k" },
      ...portal,
      log() {},
      signal: controller.signal,
      ask: async (text: string, meta: any) => (asked.push({ text, meta }), "got it"),
    });
    inbox.push({
      update_id: 1,
      message: {
        chat: { id: 7 },
        from: { id: 42, first_name: "Kim" },
        message_id: 3,
        photo: [{ file_id: "p1", file_size: jpeg.length }, { file_id: "p2", file_size: jpeg.length }],
        caption: "what is this?",
        voice: { file_id: "v1", file_size: 100 },
        sticker: { file_id: "s1" },
      },
    });
    await until(() => asked.length === 1, "the agent was asked");
    await until(() => sent.includes("got it"), "the answer came back");

    assert.equal(asked[0].text, "what is this?\n\n[voice note transcript] hello world", "the caption and the transcript reach the agent together");
    assert.equal(asked[0].meta.images.length, 1, "the largest photo size is the one fetched");
    assert.equal(asked[0].meta.images[0].mimeType, "image/jpeg");
    assert.equal(asked[0].meta.images[0].data, jpeg.toString("base64"));
    assert.ok(posts.some((p) => p.url === `${TELEGRAM_FILES}files/p2`), "the last photo size is the one downloaded");
    assert.ok(sent.some((s) => /left out a sticker/.test(s)), "what is not taken is said to be left out");
  } finally {
    controller.abort();
    await channel?.stop();
    globalThis.fetch = real;
  }
});

test("a Telegram voice note is transcribed by the local whisper in its folder, set up once and reused", async () => {
  const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]);
  const dir = await mkdtemp(path.join(tmpdir(), "tg-whisper-"));
  await writeFile(
    path.join(dir, "run.sh"),
    "#!/bin/sh\necho hello from local whisper\n"
  );
  await chmod(path.join(dir, "run.sh"), 0o755);
  const sent: string[] = [];
  const asked: string[] = [];
  const inbox: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = String(url);
    const method = u.split("/").pop()!;
    if (u.includes("/file/")) return telegramFile(u, ogg);
    if (method === "getUpdates") {
      while (!inbox.length) {
        if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        await sleep(5);
      }
      return json({ ok: true, result: inbox.splice(0) });
    }
    if (method === "getMe") return json({ ok: true, result: { username: "bot" } });
    if (method === "getFile") return json({ ok: true, result: { file_path: `files/${JSON.parse(init.body).file_id}` } });
    if (method === "sendMessage") sent.push(String(JSON.parse(init.body).text));
    return json({ ok: true, result: {} });
  }) as any;
  const controller = new AbortController();
  let channel: any;
  try {
    const { start } = await import("../channels/telegram/index.js");
    channel = await start({
      config: { botToken: "t", whisperDir: dir },
      ...portal,
      log() {},
      signal: controller.signal,
      ask: async (text: string) => (asked.push(text), "got it"),
    });
    const voiceNote = (id: number) => ({
      update_id: id,
      message: { chat: { id: 7 }, from: { id: 42 }, message_id: id, voice: { file_id: `v${id}`, file_size: ogg.length } },
    });
    inbox.push(voiceNote(1));
    await until(() => asked.length === 1, "the first voice note was transcribed");
    assert.match(asked[0], /\[voice note transcript\] hello from local whisper/);
    inbox.push(voiceNote(2));
    await until(() => asked.length === 2, "the second voice note was transcribed");
    assert.match(asked[1], /\[voice note transcript\] hello from local whisper/);
    assert.equal(sent.filter((s) => /setting up local speech recognition/.test(s)).length, 0, "an install already in place is not announced again");
  } finally {
    controller.abort();
    await channel?.stop();
    globalThis.fetch = real;
    await rm(dir, { recursive: true, force: true });
  }
});

test("a Telegram voice note falls back to the local command when no endpoint is set, and its output is the transcript", async () => {
  const ogg = Buffer.from([0x4f, 0x67, 0x67, 0x53, 1, 2, 3]);
  const sent: string[] = [];
  const asked: string[] = [];
  const inbox: any[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = String(url);
    const method = u.split("/").pop()!;
    if (u.includes("/file/")) return telegramFile(u, ogg);
    if (method === "getUpdates") {
      while (!inbox.length) {
        if (init.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
        await sleep(5);
      }
      return json({ ok: true, result: inbox.splice(0) });
    }
    if (method === "getMe") return json({ ok: true, result: { username: "bot" } });
    if (method === "getFile") return json({ ok: true, result: { file_path: `files/${JSON.parse(init.body).file_id}` } });
    if (method === "sendMessage") sent.push(String(JSON.parse(init.body).text));
    return json({ ok: true, result: {} });
  }) as any;
  const controller = new AbortController();
  let channel: any;
  try {
    const { start } = await import("../channels/telegram/index.js");
    channel = await start({
      config: { botToken: "t", transcribeCommand: "echo 'hello from the local machine'" },
      ...portal,
      log() {},
      signal: controller.signal,
      ask: async (text: string) => (asked.push(text), "got it"),
    });
    inbox.push({
      update_id: 1,
      message: { chat: { id: 7 }, from: { id: 42 }, message_id: 1, voice: { file_id: "v1", file_size: ogg.length } },
    });
    await until(() => asked.length === 1, "the agent was asked");
    assert.equal(asked[0], "[voice note transcript] hello from the local machine", "the command's output is the transcript");
    assert.ok(sent.includes("got it"));
  } finally {
    controller.abort();
    await channel?.stop();
    globalThis.fetch = real;
  }
});

/** A Telegram channel on a stand-in that serves files too, with what it asked, said and logged. */
async function telegramChannel(config: Record<string, unknown>, extra: Record<string, unknown> = {}, slow: Record<string, number> = {}) {
  // With two bots at once, each has a stand-in of its own, by its token.
  const token = String(config.botToken ?? "t");
  const others = globalThis.fetch;
  const api = telegram();
  const answered = globalThis.fetch;
  const fetched: string[] = [];
  globalThis.fetch = (async (url: string, init: any) => {
    const u = String(url);
    if (!u.includes(`/bot${token}/`)) return others(url, init);
    if (u.startsWith(`https://api.telegram.org/file/bot${token}/`)) {
      const id = u.split("/").pop()!;
      fetched.push(id);
      await sleep(slow[id] ?? 0);
      return new Response(Buffer.from([0xff, 0xd8, 0xff, 1]));
    }
    if (u.endsWith("/getFile")) return json({ ok: true, result: { file_path: `files/${JSON.parse(init.body).file_id}` } });
    return answered(url, init);
  }) as any;
  const controller = new AbortController();
  const asked: { text: string; meta: any }[] = [];
  const logged: string[] = [];
  const { start } = await import("../channels/telegram/index.js");
  const channel = await start({
    config: { botToken: "t", ...config },
    ...portal,
    log: (line: string) => logged.push(line),
    signal: controller.signal,
    ask: async (text: string, meta: any) => (asked.push({ text, meta }), ""),
    ...extra,
  });
  let id = 0;
  return {
    asked,
    fetched,
    logged,
    said: () => api.calls.filter((c) => c.method === "sendMessage").map((c) => c.body.text as string),
    write: (...messages: Record<string, unknown>[]) =>
      api.inbox.push(...messages.map((m) => ({ update_id: ++id, message: { chat: { id: 7 }, from: { id: 42 }, message_id: id, ...m } }))),
    stop: async () => (controller.abort(), await channel.stop()),
    done: async () => {
      controller.abort();
      await channel.stop();
      api.restore();
    },
  };
}

const voice = { voice: { file_id: "v1", file_size: 4 } };

test("nothing a stranger sends on Telegram is fetched or transcribed, and the portal is still the one to answer them", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "tg-stranger-"));
  const asked: { text: string; images: unknown }[] = [];
  const t = await telegramChannel(
    { transcribeCommand: `touch ${dir}/ran; echo hi` },
    {
      admits: (from: any) => from.id === "42",
      ask: async (text: string, meta: any) => (asked.push({ text, images: meta.images }), "I only talk to people I have been introduced to."),
    },
  );
  try {
    t.write({ ...voice, from: { id: 999 } }, { photo: [{ file_id: "p1", file_size: 4 }], caption: "look", from: { id: 999 } });
    await until(() => t.said().length === 2, "both were answered");
    assert.deepEqual(asked, [{ text: "(a message without words)", images: undefined }, { text: "look", images: undefined }]);
    assert.deepEqual(t.fetched, [], "no file was downloaded");
    await assert.rejects(access(path.join(dir, "ran")), "and no command was run");
    assert.ok(t.said().every((line) => line.startsWith("I only talk to people")));

    t.write(voice);
    await until(() => asked.length === 3, "somebody the portal knows is heard");
    assert.equal(asked[2].text, "[voice note transcript] hi");
  } finally {
    await t.done();
    await rm(dir, { recursive: true, force: true });
  }
});

test("a transcription command that fails is neither shown in the Telegram chat nor written to the log", async () => {
  const t = await telegramChannel({ transcribeCommand: "STT_KEY=hunter2 false" });
  try {
    t.write(voice);
    await until(() => t.said().length === 1, "the chat was told");
    assert.match(t.said()[0], /left out the voice note \(it could not be transcribed\)\.$/);
    assert.ok(t.logged.some((line) => line.endsWith("failed with exit code 1")), "the log says what went wrong");
    assert.doesNotMatch([...t.said(), ...t.logged].join("\n"), /hunter2/);
  } finally {
    await t.done();
  }
});

test("a transcription command that never stops printing is stopped", async () => {
  const t = await telegramChannel({ transcribeCommand: "yes" });
  try {
    t.write(voice);
    await until(() => t.said().length === 1, "the chat was told");
    assert.ok(t.logged.some((line) => line.endsWith("it printed more than 4 MB")));
  } finally {
    await t.done();
  }
});

test("what is written after a Telegram picture or voice note reaches the agent after it, and a stop waits for neither", async () => {
  const t = await telegramChannel({ transcribeCommand: "sleep 0.2; echo spoken" }, {}, { p1: 150 });
  try {
    t.write({ photo: [{ file_id: "p1", file_size: 4 }] }, { text: "what is in it?" }, voice, { text: "and that?" }, { text: "stop" }, { text: "elsewhere", chat: { id: 8 } });
    await until(() => t.asked.length === 6, "all of it was asked");
    const here = t.asked.filter((a) => a.meta.chatId === "7").map((a) => a.text);
    assert.deepEqual(here, ["stop", "", "what is in it?", "[voice note transcript] spoken", "and that?"]);
    assert.ok(t.asked.findIndex((a) => a.text === "elsewhere") < 2, "another chat does not wait for this one");
  } finally {
    await t.done();
  }
});

test("a stop that is only the caption of a Telegram voice note keeps the note's place", async () => {
  const t = await telegramChannel({ transcribeCommand: "echo spoken" }, {}, { p1: 150 });
  try {
    t.write({ photo: [{ file_id: "p1", file_size: 4 }], caption: "first" }, { ...voice, caption: "stop" });
    await until(() => t.asked.length === 2, "both were asked");
    assert.deepEqual(t.asked.map((a) => a.text), ["first", "stop\n\n[voice note transcript] spoken"]);
  } finally {
    await t.done();
  }
});

test("an answer the agent is still working on does not hold back the chat's next Telegram message", async () => {
  const asked: string[] = [];
  const t = await telegramChannel({}, { ask: (text: string) => (asked.push(text), new Promise<string>(() => {})) });
  try {
    t.write({ text: "a long job" }, { text: "yes" });
    await until(() => asked.length === 2, "the second was asked while the first is unanswered");
    assert.deepEqual(asked, ["a long job", "yes"]);
  } finally {
    await t.done();
  }
});

test("a local whisper install that failed is started afresh for the next Telegram voice note", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "tg-install-"));
  const PATH = process.env.PATH;
  // As uv does: no venv over one that is there. The first download of the packages fails.
  await writeFile(
    path.join(dir, "uv"),
    `#!/bin/sh
if [ "$1" = venv ]; then
  [ -e "$2" ] && { echo "already exists" >&2; exit 2; }
  mkdir -p "$2/bin" && printf '#!/bin/sh\\necho heard\\n' > "$2/bin/python" && chmod +x "$2/bin/python"
elif [ ! -e "${dir}/tried" ]; then
  touch "${dir}/tried"; echo "no network" >&2; exit 1
fi
`,
  );
  await chmod(path.join(dir, "uv"), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  const whisperDir = path.join(dir, "whisper");
  const t = await telegramChannel({ whisperDir });
  try {
    t.write(voice);
    await until(() => t.said().some((line) => /could not be transcribed/.test(line)), "the first one failed");
    assert.ok(t.logged.some((line) => line.endsWith("no network")));
    await assert.rejects(access(path.join(whisperDir, "run.sh")), "nothing says the install is done");
    t.write(voice);
    await until(() => t.asked.length === 1, "the second one was transcribed");
    assert.equal(t.asked[0].text, "[voice note transcript] heard");
  } finally {
    await t.done();
    process.env.PATH = PATH;
    await rm(dir, { recursive: true, force: true });
  }
});

test("two Telegram bots that need the local whisper at once share one install", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "tg-two-"));
  const PATH = process.env.PATH;
  await writeFile(
    path.join(dir, "uv"),
    `#!/bin/sh
if [ "$1" = venv ]; then
  echo one >> "${dir}/installs"
  mkdir -p "$2/bin" && printf '#!/bin/sh\\necho heard\\n' > "$2/bin/python" && chmod +x "$2/bin/python"
fi
sleep 0.2
`,
  );
  await chmod(path.join(dir, "uv"), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  const whisperDir = path.join(dir, "whisper");
  const one = await telegramChannel({ whisperDir });
  const two = await telegramChannel({ whisperDir, botToken: "u" });
  try {
    one.write(voice);
    two.write(voice);
    await until(() => one.asked.length + two.asked.length === 2, "both were transcribed");
    assert.deepEqual([one.asked[0].text, two.asked[0].text], ["[voice note transcript] heard", "[voice note transcript] heard"]);
    assert.equal(await readFile(path.join(dir, "installs"), "utf8"), "one\n");
  } finally {
    await two.done();
    await one.done();
    process.env.PATH = PATH;
    await rm(dir, { recursive: true, force: true });
  }
});

test("stopping the Telegram channel stops a transcription, with what it started", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "tg-stop-"));
  const there = (name: string) => access(path.join(dir, name)).then(() => true, () => false);
  const t = await telegramChannel({ transcribeCommand: `cd ${dir}; (sleep 0.5; touch finished) & touch started; wait` });
  try {
    t.write(voice);
    for (let i = 0; i < 400 && !(await there("started")); i++) await sleep(5);
    assert.ok(await there("started"), "the command is running");
    await t.stop();
    await sleep(800);
    assert.equal(await there("finished"), false, "what the command started did not go on");
  } finally {
    await t.done();
    await rm(dir, { recursive: true, force: true });
  }
});

test("what Telegram sends twice for older bots is named once as left out, and a dice, a venue or a game is named too", async () => {
  const t = await telegramChannel({});
  try {
    t.write({ animation: { file_id: "g" }, document: { file_id: "g" } }, { venue: {}, location: {} }, { dice: {} }, { game: {} }, { document: {} }, { location: {} });
    await until(() => t.said().length === 6, "each was named");
    assert.deepEqual(t.said().map((line) => line.replace(/^.*I left out /, "")), ["an animated GIF.", "a venue.", "a dice roll.", "a game.", "a document.", "a location."]);
    t.write({ new_chat_members: [{ id: 1 }] }, { pinned_message: {} });
    await sleep(50);
    assert.equal(t.said().length, 6, "somebody joining, or a pin, is nothing anybody sent");
    assert.equal(t.asked.length, 0);
  } finally {
    await t.done();
  }
});

/** A WebSocket the test drives by hand: what the platform would push, fired at the package. */
class FakeSocket {
  static all: FakeSocket[] = [];
  listeners: Record<string, ((event: any) => unknown)[]> = {};
  sent: string[] = [];
  constructor(public url: string) {
    FakeSocket.all.push(this);
  }
  addEventListener(type: string, fn: (event: any) => unknown) {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {}
  async fire(type: string, event: any) {
    await Promise.all((this.listeners[type] ?? []).map((fn) => fn(event)));
  }
}

/** What a channel package gets from the portal, with `ask` answered by the test. */
function context(config: Record<string, unknown>, ask: (text: string, meta: any) => Promise<string>) {
  const controller = new AbortController();
  const asked: { text: string; meta: any }[] = [];
  return {
    controller,
    asked,
    ctx: { config, ...portal, log() {}, signal: controller.signal, ask: async (text: string, meta: any) => (asked.push({ text, meta }), ask(text, meta)) },
  };
}

function platform(answer: (url: string, body: any) => unknown) {
  const posts: { url: string; body: any }[] = [];
  const real = { fetch: globalThis.fetch, WebSocket: (globalThis as any).WebSocket };
  FakeSocket.all = [];
  (globalThis as any).WebSocket = FakeSocket;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    posts.push({ url: String(url), body });
    return json(answer(String(url), body));
  }) as any;
  return { posts, socket: () => FakeSocket.all.at(-1)!, restore: () => Object.assign(globalThis, { fetch: real.fetch, WebSocket: real.WebSocket }) };
}

const slackEvent = (event: Record<string, unknown>) => ({
  data: JSON.stringify({ envelope_id: `e-${Math.random()}`, type: "events_api", payload: { event: { type: "message", channel: "C1", user: "U1", ts: "1.1", text: "hello", ...event } } }),
});

async function slack(ask: (text: string, meta: any) => Promise<string>) {
  const api = platform((url) => (url.endsWith("auth.test") ? { ok: true, user: "bot", team: "T", user_id: "UBOT" } : url.endsWith("apps.connections.open") ? { ok: true, url: "wss://fake" } : { ok: true }));
  const { start } = await import("../channels/slack/index.js");
  const { ctx, controller, asked } = context({ appToken: "a", botToken: "b" }, ask);
  const channel = await start(ctx);
  const posted = () => api.posts.filter((p) => p.url.endsWith("chat.postMessage")).map((p) => p.body.text);
  return { api, asked, posted, socket: api.socket(), done: async () => (controller.abort(), await channel.stop(), api.restore()) };
}

test("what the portal answers on Slack is posted, with Progress off or on: the return value is the rest", async () => {
  const s = await slack(async () => "Stopped.");
  try {
    await s.socket.fire("message", slackEvent({ text: "stop" }));
    assert.deepEqual(s.posted(), ["Stopped."], "the portal's own word is returned, never relayed");
  } finally {
    await s.done();
  }
});

test("a mention Slack delivers twice runs the agent once, and what is not said to it does not run it at all", async () => {
  const s = await slack(async () => "");
  try {
    await s.socket.fire("message", slackEvent({ ts: "5.5", text: "<@UBOT> summarise the incident" }));
    await s.socket.fire("message", slackEvent({ ts: "5.5", type: "app_mention", text: "<@UBOT> summarise the incident" }));
    assert.equal(s.asked.length, 1, "message and app_mention for the same message are one turn");
    assert.equal(s.asked[0].text, "summarise the incident");

    await s.socket.fire("message", slackEvent({ ts: "6.6", subtype: "channel_join", text: "<@U2> has joined the channel" }));
    await s.socket.fire("message", slackEvent({ ts: "7.7", subtype: "message_changed", text: "edited" }));
    assert.equal(s.asked.length, 1, "somebody joining, or a message edited, is not something said to the agent");

    await s.socket.fire("message", slackEvent({ ts: "8.8", subtype: "file_share", text: "here is the log" }));
    await s.socket.fire("message", slackEvent({ ts: "9.9", subtype: "thread_broadcast", text: "also for the channel" }));
    assert.equal(s.asked.length, 3);

    // Another channel's message at the same moment is its own.
    await s.socket.fire("message", slackEvent({ ts: "5.5", channel: "C2", text: "same instant elsewhere" }));
    assert.equal(s.asked.length, 4);
  } finally {
    await s.done();
  }
});

test("what the portal answers on Discord is posted too", async () => {
  const api = platform((url) => (url.endsWith("/users/@me") ? { id: "BOT", username: "bot" } : url.endsWith("/gateway/bot") ? { url: "wss://gw" } : {}));
  const { start } = await import("../channels/discord/index.js");
  const { ctx, controller } = context({ botToken: "t" }, async () => "I only talk to people I have been introduced to.");
  const channel = await start(ctx);
  try {
    const socket = api.socket();
    await socket.fire("message", { data: JSON.stringify({ op: 10, d: { heartbeat_interval: 1e9 } }) });
    await socket.fire("message", { data: JSON.stringify({ op: 0, t: "MESSAGE_CREATE", s: 1, d: { content: "hello", channel_id: "c1", author: { id: "u1", username: "kim" }, mentions: [] } }) });
    const said = api.posts.filter((p) => p.url.endsWith("/channels/c1/messages")).map((p) => p.body.content);
    assert.deepEqual(said, ["I only talk to people I have been introduced to."]);
  } finally {
    controller.abort();
    await channel.stop();
    api.restore();
  }
});

test("stopping the webhook does not wait for the turn of a request that is still open, and tells it", async () => {
  const { createServer } = await import("node:net");
  const port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as any;
      probe.close(() => resolve(port));
    });
  });
  const { start } = await import("../channels/webhook/index.js");
  // An agent turn that takes as long as it likes.
  const { ctx, controller, asked } = context({ secret: "s3cret", port }, () => new Promise(() => {}));
  const channel = await start(ctx);
  const request = fetch(`http://127.0.0.1:${port}/`, { method: "POST", headers: { "x-portal-secret": "s3cret" }, body: JSON.stringify({ message: "run the report", from: { id: "ci" } }) });
  while (!asked.length) await sleep(5);

  controller.abort();
  // Unref'd: once the channel has stopped, the 3 s left to it would hold the file open after its tests.
  const stopped = await Promise.race([channel.stop().then(() => "stopped"), new Promise((resolve) => setTimeout(resolve, 3000, "still waiting").unref())]);
  assert.equal(stopped, "stopped", "the channel stops without waiting for the agent");
  const answer = await request;
  assert.equal(answer.status, 503, "the caller is told the channel is stopping");
  assert.match((await answer.json()).error, /stopping/);
});

/**
 * A signal-cli daemon, as its HTTP endpoints answer: JSON-RPC calls answered
 * by the test, and an event stream the test writes into.
 */
function signalDaemon(answer: (method: string, params: any) => unknown = () => ({})) {
  const rpc: { method: string; params: any }[] = [];
  const streams: { url: URL; headers: any; push: (event: unknown) => void; beat: () => void }[] = [];
  const real = globalThis.fetch;
  let seq = 0;
  globalThis.fetch = (async (url: string, init: any = {}) => {
    const u = new URL(String(url));
    if (u.pathname === "/api/v1/rpc") {
      const body = JSON.parse(init.body);
      rpc.push({ method: body.method, params: body.params });
      try {
        // As fetch does: a call that is aborted ends, whatever it was waiting for.
        const aborted = new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
        aborted.catch(() => {});
        const result = await Promise.race([answer(body.method, body.params), aborted]);
        return json({ jsonrpc: "2.0", id: body.id, result });
      } catch (e: any) {
        if (e.name === "AbortError") throw e;
        return json({ jsonrpc: "2.0", id: body.id, error: { code: e.code ?? -1, message: e.message } });
      }
    }
    if (u.pathname === "/api/v1/events") {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (stream = c) });
      init.signal?.addEventListener("abort", () => {
        try {
          stream.error(Object.assign(new Error("aborted"), { name: "AbortError" }));
        } catch {}
      });
      // As signal-cli writes them: an id, the event's name, the message as its data, and a keep-alive between.
      const push = (event: unknown) => stream.enqueue(new TextEncoder().encode(`:\nid:${++seq}\nevent:receive\ndata:${JSON.stringify(event)}\n\n`));
      // signal-cli's keep-alive, which it writes every fifteen seconds.
      const beat = () => stream.enqueue(new TextEncoder().encode(":\n"));
      streams.push({ url: u, headers: init.headers, push, beat });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }
    return new Response("", { status: 404 });
  }) as any;
  return {
    rpc,
    sent: () => rpc.filter((c) => c.method === "send").map((c) => c.params),
    streams,
    connected: async () => {
      while (!streams.length) await sleep(5);
      return streams.at(-1)!;
    },
    restore: () => (globalThis.fetch = real),
  };
}

// Patient, since some of it starts processes on a machine that may be busy: only a failure takes this long.
const until = async (done: () => unknown, what: string) => {
  for (let i = 0; i < 3000 && !done(); i++) await sleep(5);
  assert.ok(done(), what);
};

const ME = "+15550000001";
const KIM = "+15550000002";

/** The Signal package started against a daemon that holds `accounts`, with what the test sets of its fields. */
async function signal(config: Record<string, unknown>, ask: (text: string, meta: any) => Promise<string>, answer?: (method: string, params: any) => unknown, kept: { value?: unknown } = {}) {
  const daemon = signalDaemon((method, params) => {
    const given = answer?.(method, params);
    if (given !== undefined) return given;
    if (method === "listAccounts") return [{ number: ME, aci: "aci-me" }];
    if (method === "send") return { timestamp: 1 };
    return {};
  });
  const { start } = await import("../channels/signal/index.js");
  const { ctx, controller, asked } = context({ url: "http://signal-cli:8080", account: ME, ...config }, ask);
  const logged: string[] = [];
  const pairings: unknown[] = [];
  // What the portal keeps for the channel between starts, here in memory.
  const state = { get: () => kept.value, set: (value: unknown) => void (kept.value = value) };
  const channel = await start({ ...ctx, log: (line: string) => logged.push(line), showPairing: (p: unknown) => pairings.push(p), state });
  return {
    daemon,
    kept,
    asked,
    logged,
    pairings,
    channel,
    done: async () => {
      controller.abort();
      await channel.stop();
      daemon.restore();
    },
  };
}

const dm = (from: string, message: string, extra: Record<string, unknown> = {}) => ({
  account: ME,
  envelope: { source: from, sourceNumber: from, sourceUuid: `uuid-${from}`, sourceName: "Kim", sourceDevice: 1, timestamp: Date.now(), dataMessage: { timestamp: Date.now(), message, ...extra } },
});

test("a Signal message from somebody allowed is its own conversation, by their account id, and a long answer comes back in pieces Signal takes", async () => {
  const s = await signal({ allowedSenders: `${KIM.slice(0, 5)} ${KIM.slice(5)}` }, async () => `${"wörd ".repeat(900)}\n${"x".repeat(2500)}`);
  try {
    const stream = await s.daemon.connected();
    assert.equal(stream.url.searchParams.get("account"), ME, "the stream is this account's");
    stream.push(dm(KIM, "hello"));
    await until(() => s.daemon.sent().length >= 5, "the reply went out");

    assert.equal(s.asked.length, 1);
    assert.equal(s.asked[0].text, "hello");
    assert.equal(s.asked[0].meta.session, `chat:uuid-${KIM}`);
    assert.deepEqual(s.asked[0].meta.from, { id: `uuid-${KIM}`, name: "Kim" }, "the account id, not the profile name, is who it is");
    const sent = s.daemon.sent();
    for (const p of sent) {
      assert.equal(p.account, ME);
      assert.deepEqual(p.recipient, [`uuid-${KIM}`]);
      // Signal's limit is in bytes: a piece of 2000 umlauted characters would be well over it.
      assert.ok(Buffer.byteLength(p.message) <= 2000, `a piece of ${Buffer.byteLength(p.message)} bytes`);
    }
    assert.equal(sent.map((p) => p.message).join("").replace(/\s/g, ""), `${"wörd".repeat(900)}${"x".repeat(2500)}`, "nothing lost between the pieces");
    assert.ok(sent[0].message.endsWith("wörd"), "broken between words where it can be");
  } finally {
    await s.done();
  }
});

test("on Signal a stranger is not answered at all and is named once, nor is what you write to somebody else from your phone; Note to Self is the agent", async () => {
  const s = await signal({}, async () => "noted");
  try {
    const stream = await s.daemon.connected();
    stream.push(dm("+15550000099", "hi, who is this?"));
    stream.push(dm("+15550000099", "hello?"));
    stream.push({ account: ME, envelope: { sourceNumber: KIM, sourceUuid: "u2", dataMessage: { message: "dinner?", groupInfo: { groupId: "Z3JvdXA=", groupName: "Family", type: "DELIVER" } } } });
    // You, on your phone, writing to Kim: a copy reaches every device of yours.
    stream.push({ account: ME, envelope: { sourceNumber: ME, sourceUuid: "aci-me", syncMessage: { sentMessage: { destinationNumber: KIM, destinationUuid: "u2", message: "see you at 8" } } } });
    // You, writing to yourself.
    stream.push({ account: ME, envelope: { sourceNumber: ME, sourceUuid: "aci-me", syncMessage: { sentMessage: { destinationNumber: ME, destinationUuid: "aci-me", message: "remind me to call the bank" } } } });
    await until(() => s.daemon.sent().length, "Note to Self was answered");

    assert.deepEqual(s.asked.map((a) => a.text), ["remind me to call the bank"]);
    assert.equal(s.asked[0].meta.session, `chat:${ME}`);
    assert.equal(s.asked[0].meta.from.id, ME);
    assert.deepEqual(s.daemon.sent(), [{ account: ME, noteToSelf: true, message: "noted" }], "the answer is a note to yourself, and nobody else heard a thing");
    const named = s.logged.filter((l) => l.includes("+15550000099"));
    assert.equal(named.length, 1, "the stranger is in the log once, for whoever wants to allow them");
    assert.match(named[0], /account id uuid-\+15550000099/, "with the id that the allow list and People know them by");
    assert.ok(s.logged.some((l) => l.includes("Z3JvdXA=") && l.includes("Family")), "so is the group, by its id");
  } finally {
    await s.done();
  }
});

test("an allowed Signal group is one conversation, whoever writes in it, and the answer goes to the group", async () => {
  const s = await signal({ allowedGroups: "Z3JvdXA=" }, async () => "on it");
  try {
    const stream = await s.daemon.connected();
    const inGroup = (from: string, uuid: string, message: string) => ({ account: ME, envelope: { sourceNumber: from, sourceUuid: uuid, sourceName: from, dataMessage: { message, groupInfo: { groupId: "Z3JvdXA=", groupName: "Ops", type: "DELIVER" } } } });
    stream.push(inGroup(KIM, "u2", "deploy the fix"));
    // A member who hides their number is known by their account id.
    stream.push(inGroup(undefined as any, "u3", "￼ can you check the logs?"));
    await until(() => s.daemon.sent().length >= 2, "both were answered");

    assert.deepEqual(s.asked.map((a) => a.meta.session), ["group:Z3JvdXA=", "group:Z3JvdXA="]);
    assert.deepEqual(s.asked.map((a) => a.meta.from.id), ["u2", "u3"]);
    assert.equal(s.asked[0].meta.title, "Ops");
    for (const p of s.daemon.sent()) assert.equal(p.groupId, "Z3JvdXA=");
  } finally {
    await s.done();
  }
});

test("a mention in a Signal message reads as the name it stands for", async () => {
  const s = await signal({ allowedSenders: KIM }, async () => "");
  try {
    const stream = await s.daemon.connected();
    stream.push(dm(KIM, "ask ￼ about it", { mentions: [{ name: "Sam", number: "+15550000003", start: 4, length: 1 }] }));
    await until(() => s.asked.length, "it was asked");
    assert.equal(s.asked[0].text, "ask @Sam about it");
  } finally {
    await s.done();
  }
});

test("pictures go both ways on Signal, and what is not one is said to be left out", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]).toString("base64");
  let showChart!: (picture: any) => Promise<void>;
  const s = await signal({ allowedSenders: KIM }, async (_text, meta) => {
    showChart = () => meta.onPicture({ data: png, mimeType: "image/png", name: "sales chart.png", title: "Sales" });
    await showChart(null);
    return "Here it is.";
  }, (method, params) => (method === "getAttachment" ? (params.id === "a1" ? { data: png } : undefined) : undefined));
  try {
    const stream = await s.daemon.connected();
    stream.push(dm(KIM, "what is in this?", {
      attachments: [
        { id: "a1", contentType: "image/png", size: 11, filename: "photo.png" },
        { id: "a2", contentType: "audio/aac", size: 900, isVoiceNote: true },
        { id: "a3", contentType: "image/jpeg", size: 6 * 1024 * 1024, filename: "huge.jpg" },
        // What a long text comes with: its words are the message already.
        { id: "lt1", contentType: "text/x-signal-plain", size: 3000 },
      ],
    }));
    await until(() => s.daemon.sent().length >= 3, "everything went out");

    assert.deepEqual(s.daemon.rpc.filter((c) => c.method === "getAttachment").map((c) => c.params.id), ["a1"], "only the picture it can take is fetched");
    assert.deepEqual(s.asked[0].meta.images, [{ data: png, mimeType: "image/png" }]);
    const [left, picture, words] = s.daemon.sent();
    assert.match(left.message, /left out a voice note, huge\.jpg\.$/);
    assert.deepEqual(picture.attachments, [`data:image/png;filename=sales_chart.png;base64,${png}`]);
    assert.equal(picture.message, "Sales");
    assert.equal(words.message, "Here it is.", "the words come after the picture they are about");
  } finally {
    await s.done();
  }
});

test("a number signal-cli does not have yet is linked with a code on the channel's page, a new one each time one runs out, and the code goes once scanned", async () => {
  let linked = false;
  let scan!: () => void;
  const scanned = new Promise<void>((resolve) => (scan = resolve));
  let codes = 0;
  const s = await signal({}, async () => "", (method) => {
    if (method === "listAccounts") return linked ? [{ number: ME, aci: "aci-me" }] : [];
    if (method === "startLink") return { deviceLinkUri: `sgnl://linkdevice?uuid=${++codes}&pub_key=k` };
    if (method === "finishLink") {
      if (codes === 1) throw new Error("Link request timed out, please try again.");
      return scanned.then(() => ((linked = true), { number: ME, aci: "aci-me" }));
    }
    return undefined;
  });
  try {
    await until(() => s.pairings.filter(Boolean).length === 2, "a second code after the first ran out");
    assert.deepEqual(s.pairings.map((p: any) => p?.code ?? null), ["sgnl://linkdevice?uuid=1&pub_key=k", null, "sgnl://linkdevice?uuid=2&pub_key=k"], "the one that ran out is taken off first");
    assert.match((s.pairings[0] as any).hint, /Linked devices/);
    const finish = s.daemon.rpc.find((c) => c.method === "finishLink")!;
    assert.equal(finish.params.deviceName, "Pithagoras");
    assert.equal(finish.params.account, undefined, "linking is the daemon's, not an account's");

    scan();
    await s.daemon.connected();
    assert.equal(s.pairings.at(-1), null, "the code is gone once it is used");
    assert.ok(s.logged.includes(`linked as ${ME}`));
  } finally {
    await s.done();
  }
});

test("a Signal number that the phone scanning the code does not have is not taken for it", async () => {
  let linked = false;
  const s = await signal({}, async () => "", (method) => {
    if (method === "listAccounts") return linked ? [{ number: "+15550000077", aci: "other" }] : [];
    if (method === "startLink") return { deviceLinkUri: "sgnl://linkdevice?uuid=1&pub_key=k" };
    if (method === "finishLink") return ((linked = true), { number: "+15550000077", aci: "other" });
    return undefined;
  });
  try {
    await until(() => s.logged.some((l) => l.includes("+15550000077")), "it says which number scanned it");
    assert.match(s.logged.find((l) => l.includes("+15550000077"))!, /not \+15550000001/);
    await sleep(30);
    assert.equal(s.daemon.rpc.some((c) => c.method === "send"), false);
  } finally {
    await s.done();
  }
});

test("a signal-cli daemon that is not there fails the start, so that it is tried again", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  }) as any;
  try {
    const { start } = await import("../channels/signal/index.js");
    const { ctx } = context({ url: "http://127.0.0.1:1", account: ME }, async () => "");
    await assert.rejects(start(ctx), /Could not reach signal-cli at http:\/\/127\.0\.0\.1:1/);
  } finally {
    globalThis.fetch = real;
  }
});

test("the same person on Signal stays one person and one conversation when signal-cli learns their number", async () => {
  const s = await signal({ allowedSenders: "uuid-kim" }, async () => "ok");
  try {
    const stream = await s.daemon.connected();
    const kim = (sourceNumber: string | undefined, message: string) => ({ account: ME, envelope: { sourceNumber, sourceUuid: "uuid-kim", sourceName: "Kim", dataMessage: { message } } });
    stream.push(kim(undefined, "hidden number"));
    stream.push(kim(KIM, "now it shows"));
    await until(() => s.asked.length === 2, "both reached the agent");
    assert.deepEqual(s.asked.map((a) => [a.meta.session, a.meta.from.id]), [["chat:uuid-kim", "uuid-kim"], ["chat:uuid-kim", "uuid-kim"]]);
    // Allowed by number, the same person gets through whichever they show.
  } finally {
    await s.done();
  }
});

test("a long Signal message is taken as the text it is, without a word about the file it came with", async () => {
  const s = await signal({ allowedSenders: KIM }, async () => "read it");
  try {
    const stream = await s.daemon.connected();
    stream.push(dm(KIM, "ü".repeat(1500), { attachments: [{ contentType: "text/x-signal-plain", id: "lt1", size: 3000 }] }));
    await until(() => s.daemon.sent().length, "it was answered");
    assert.equal(s.asked[0].text, "ü".repeat(1500));
    assert.deepEqual(s.daemon.sent().map((p) => p.message), ["read it"]);
    assert.equal(s.daemon.rpc.some((c) => c.method === "getAttachment"), false);
  } finally {
    await s.done();
  }
});

test("Signal picks up after the last message it took in, across a restart, and only on the same daemon and number", async () => {
  const kept: { value?: unknown } = {};
  const first = await signal({ allowedSenders: KIM }, async () => "ok", undefined, kept);
  try {
    const stream = await first.daemon.connected();
    assert.equal(stream.headers["last-event-id"], undefined, "nothing to pick up after the first time");
    stream.push(dm(KIM, "one"));
    await until(() => first.asked.length, "it was taken in");
    assert.deepEqual(kept.value, { url: "http://signal-cli:8080", account: ME, lastEventId: "1" }, "kept before it is answered");
  } finally {
    await first.done();
  }

  const again = await signal({ allowedSenders: KIM }, async () => "ok", undefined, kept);
  try {
    assert.equal((await again.daemon.connected()).headers["last-event-id"], "1", "so that signal-cli replays what came while it was stopped");
  } finally {
    await again.done();
  }

  const other = await signal({ allowedSenders: KIM, url: "http://elsewhere:8080" }, async () => "ok", undefined, kept);
  try {
    assert.equal((await other.daemon.connected()).headers["last-event-id"], undefined, "another daemon's ids are not this one's");
  } finally {
    await other.done();
  }
});

test("a daemon that runs for another number than the channel's says so, rather than taking in nothing without a word", async () => {
  const s = await signal({ allowedSenders: "*" }, async () => "ok", (method) => {
    if (method === "listAccounts") throw Object.assign(new Error("Method not implemented"), { code: -32601 });
    return undefined;
  });
  try {
    const stream = await s.daemon.connected();
    stream.push({ ...dm(KIM, "hello"), account: "+15550000042" });
    stream.push({ ...dm(KIM, "hello again"), account: "+15550000042" });
    await until(() => s.logged.some((l) => l.includes("+15550000042")), "the daemon's number is named");
    assert.equal(s.logged.filter((l) => l.includes("+15550000042")).length, 1);
    assert.equal(s.asked.length, 0);
  } finally {
    await s.done();
  }
});

test("an expired Signal link code does not stay on the page while there is no new one", async () => {
  let starts = 0;
  const s = await signal({}, async () => "", (method) => {
    if (method === "listAccounts") return [];
    if (method === "startLink") {
      if (++starts > 1) throw new Error("signal-cli is restarting");
      return { deviceLinkUri: "sgnl://linkdevice?uuid=1&pub_key=k" };
    }
    if (method === "finishLink") throw new Error("Link request timed out, please try again.");
    return undefined;
  });
  try {
    await until(() => s.logged.some((l) => l.includes("restarting")), "the next code could not be made");
    assert.equal(s.pairings.at(-1), null, "the old code is gone");
  } finally {
    await s.done();
  }
});

test("a Signal stream that goes quiet is opened again after a minute, rather than waited on for half an hour", async (t) => {
  // Only setTimeout is the test's: what the fake daemon and the stream need runs on immediates.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  };
  const s = await signal({}, async () => "");
  try {
    await settle();
    assert.equal(s.daemon.streams.length, 1);
    // A keep-alive is something heard: the minute starts again.
    t.mock.timers.tick(50_000);
    s.daemon.streams[0].beat();
    await settle();
    t.mock.timers.tick(50_000);
    await settle();
    assert.equal(s.daemon.streams.length, 1, "a stream that keeps beating is left alone");
    assert.equal(s.logged.some((l) => l.startsWith("lost connection")), false);

    t.mock.timers.tick(11_000);
    await settle();
    assert.ok(s.logged.includes("lost connection: nothing came from signal-cli for a minute"), s.logged.join("\n"));
    t.mock.timers.tick(5_000);
    await settle();
    assert.equal(s.daemon.streams.length, 2, "and it is opened again");
  } finally {
    await s.done();
  }
});

test("what signal-cli replays from more than a day ago is taken as read but not answered, and said in one line", async () => {
  const s = await signal({ allowedSenders: KIM }, async () => "ok");
  try {
    const stream = await s.daemon.connected();
    const old = (message: string, daysAgo: number) => {
      const event = dm(KIM, message);
      Object.assign(event.envelope, { serverReceivedTimestamp: Date.now() - daysAgo * 24 * 60 * 60_000 });
      return event;
    };
    stream.push(old("please delete the old branch", 3));
    stream.push(old("and the tag", 2));
    stream.push(dm(KIM, "good morning"));
    // Sent now from a phone whose clock is two days behind: the server's time is what counts.
    const behind = dm(KIM, "my clock is wrong");
    Object.assign(behind.envelope, { timestamp: Date.now() - 2 * 24 * 60 * 60_000, serverReceivedTimestamp: Date.now() });
    stream.push(behind);
    await until(() => s.logged.some((l) => l.startsWith("skipped")) && s.asked.length === 2, "the skipped ones are named");
    assert.deepEqual(s.asked.map((a) => a.text), ["good morning", "my clock is wrong"], "only what is recent reaches the agent");
    assert.ok(s.logged.includes("skipped 2 messages older than a day, which came while this channel was not reading"));
    assert.equal((s.kept.value as any).lastEventId, "4", "nor are they replayed again");
  } finally {
    await s.done();
  }
});
