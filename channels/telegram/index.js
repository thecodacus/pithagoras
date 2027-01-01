/**
 * Telegram, over long polling.
 *
 * Polling rather than webhooks on purpose: the portal is meant to run on a box
 * behind Tailscale with no inbound route from the internet, and getUpdates
 * needs only outbound HTTPS.
 */

import { spawn } from "node:child_process";
import { access, chmod, mkdir, writeFile, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

export const manifest = {
  id: "telegram",
  label: "Telegram",
  blurb: "Message a bot; its replies come back in the same chat.",
  fields: [
    {
      key: "botToken",
      label: "Bot token",
      secret: true,
      required: true,
      hint: "From @BotFather",
      placeholder: "123456:ABC-DEF…",
    },
    {
      key: "allowedChatIds",
      label: "Allowed chat IDs",
      hint: "Comma separated. Leave empty and anyone who finds the bot can drive your agent.",
      placeholder: "12345678, -100987654321",
    },
    {
      key: "transcribeUrl",
      label: "Speech-to-text endpoint",
      hint: "OpenAI-compatible base URL, e.g. https://api.openai.com/v1 — voice notes are transcribed through it. When empty, the local command below is used, or a local whisper is set up on the first voice note.",
      placeholder: "https://api.openai.com/v1",
    },
    {
      key: "transcribeKey",
      label: "Speech-to-text API key",
      secret: true,
      hint: "Sent as a bearer token to the endpoint above.",
    },
    {
      key: "transcribeModel",
      label: "Speech-to-text model",
      hint: "The model name the endpoint knows.",
      placeholder: "whisper-1",
    },
    {
      key: "transcribeCommand",
      label: "Local speech-to-text command",
      hint: "Used when no endpoint is set: run through sh, {input} becomes a path to the downloaded voice note, and its standard output is the transcript. For example a whisper.cpp build. Leave empty to have a local whisper set up automatically.",
      placeholder: "/opt/whisper/run.sh {input}",
    },
    {
      key: "whisperDir",
      label: "Local speech-to-text folder",
      hint: "Where the automatic local whisper (faster-whisper on CPU) is installed. Default: the whisper folder in the portal's data directory.",
    },
  ],
};

const API = "https://api.telegram.org/bot";
/** Files are served beside the methods, not under them: /file comes before the bot. */
const FILE_API = "https://api.telegram.org/file/bot";

/** What the portal takes as a picture, and the limit it sets per one. */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/** What a bot may download in one file, which is also roughly what a transcription endpoint takes. */
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;

/** The most a command may print. */
const MAX_OUTPUT = 4 * 1024 * 1024;

/** The whisper installs under way, by folder: two bots share one, and neither clears away what the other is making. */
const whisperSetups = new Map();

/** Single-quote a path for sh. */
const shellQuote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * What a command printed, run through sh, or its failure with the tail of what
 * it said. Never the command itself, which may have a key in it. It is stopped,
 * with everything it started, when the channel stops, its time is up or it
 * prints more than it may.
 */
function sh(command, signal, timeout = 15 * 60_000) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    // A process group of its own, so that what sh started can be stopped with it.
    const child = spawn("sh", ["-c", command], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let stopped = "";
    const stop = (why) => {
      stopped ||= why;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const onAbort = () => stop("the channel stopped");
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop(`not done after ${timeout / 60_000} minutes`), timeout);
    const settle = (error) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      if (error) reject(new Error(error));
      else resolve(stdout);
    };
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (stdout.length + chunk.length > MAX_OUTPUT) stop("it printed more than 4 MB");
      else stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr = (stderr + chunk).slice(-300)));
    child.on("error", (e) => settle(`could not run sh (${e.code})`));
    child.on("close", (code) => settle(stopped || (code === 0 ? "" : stderr.trim() || `failed with exit code ${code}`)));
  });
}

/** What the automatic install writes as transcribe.py: one file in, the text out. */
const TRANSCRIBE_PY = `#!/usr/bin/env python3
import os, sys

def main():
    if len(sys.argv) != 2:
        print("usage: transcribe.py <audio-file>", file=sys.stderr)
        return 2
    from faster_whisper import WhisperModel

    model = WhisperModel(os.environ.get("WHISPER_MODEL", "small"), device="cpu", compute_type="int8")
    segments, _ = model.transcribe(sys.argv[1], beam_size=5, vad_filter=True)
    print(" ".join(s.text.strip() for s in segments).strip())
    return 0

if __name__ == "__main__":
    sys.exit(main())
`;

/** What it writes as run.sh: the venv's python on transcribe.py. */
const RUN_SH = `#!/bin/sh
DIR=$(cd "$(dirname "$0")" && pwd)
exec "$DIR/venv/bin/python" "$DIR/transcribe.py" "$@"
`;

/** A connection that failed to open is worth another go; a rejected one is not. */
const transient = (e) =>
  e?.name === "TypeError" ||
  /fetch failed|network|socket|ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND/i.test(
    `${e?.message ?? ""} ${e?.cause?.code ?? ""}`
  );

/**
 * Retries the connection, not the request.
 *
 * This box loses its way to api.telegram.org in short bursts, and without this a
 * blip during a button press loses the press: the callback is answered, the
 * work never happens, and nothing says so. An error the API itself returned is
 * deterministic and raised immediately.
 */
async function call(token, method, body, signal, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(`${API}${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
      const data = await res.json();
      if (!data.ok) throw new Error(data.description || `${method} failed`);
      return data.result;
    } catch (e) {
      if (signal?.aborted || attempt >= attempts || !transient(e)) throw e;
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }
}

export async function start(ctx) {
  const token = ctx.config.botToken;
  const allowed = String(ctx.config.allowedChatIds || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const transcribeUrl = String(ctx.config.transcribeUrl || "").trim();
  const transcribeKey = String(ctx.config.transcribeKey || "");
  const transcribeModel = String(ctx.config.transcribeModel || "").trim() || "whisper-1";
  const transcribeCommand = String(ctx.config.transcribeCommand || "").trim();

  /**
   * The local whisper, when neither an endpoint nor a command is configured:
   * faster-whisper on CPU, installed once into the portal's data directory on
   * the first voice note and used ever after. Two voice notes at once share
   * the one install; a failed one is tried again next time.
   */
  const whisperDir = path.resolve(
    String(ctx.config.whisperDir || "").trim() || path.join(process.env.DATA_DIR || "./data", "whisper")
  );
  const whisperScript = path.join(whisperDir, "run.sh");

  /** Resolves once the local whisper is there to run. */
  function ensureLocalWhisper(notice) {
    let setup = whisperSetups.get(whisperDir);
    if (!setup) {
      setup = setupLocalWhisper(notice).finally(() => whisperSetups.delete(whisperDir));
      whisperSetups.set(whisperDir, setup);
    }
    return setup;
  }

  async function setupLocalWhisper(notice) {
    try {
      await access(whisperScript);
    } catch {
      ctx.log("setting up local speech-to-text; the first voice note takes a few minutes");
      if (notice) await notice().catch(() => {});
      await mkdir(whisperDir, { recursive: true });
      const venv = path.join(whisperDir, "venv");
      const py = path.join(venv, "bin", "python");
      // What an install that failed left behind: uv refuses to make a venv over it.
      await rm(venv, { recursive: true, force: true });
      // av 15 dropped an argument faster-whisper still passes; the pin holds it back.
      const haveUv = await sh("command -v uv", ctx.signal).then(
        () => true,
        () => false
      );
      if (haveUv) {
        await sh(`uv venv ${shellQuote(venv)}`, ctx.signal);
        await sh(`uv pip install --python ${shellQuote(py)} faster-whisper 'av==14.0.1'`, ctx.signal);
      } else {
        await sh(`python3 -m venv ${shellQuote(venv)}`, ctx.signal);
        await sh(`${shellQuote(py)} -m pip install --disable-pip-version-check faster-whisper 'av==14.0.1'`, ctx.signal);
      }
      await writeFile(path.join(whisperDir, "transcribe.py"), TRANSCRIBE_PY);
      // Under its own name only once it is whole: that it is there is what says the install is done.
      await writeFile(`${whisperScript}.new`, RUN_SH);
      await chmod(`${whisperScript}.new`, 0o755);
      await rename(`${whisperScript}.new`, whisperScript);
    }
  }

  const me = await call(token, "getMe", {}, ctx.signal);
  ctx.log(`connected as @${me.username}`);
  if (!allowed.length) {
    ctx.log("no chat id restriction — anyone who finds this bot can drive the agent");
  }

  let offset = 0;
  let running = true;
  let offline = false;
  /** Questions waiting on a button press, by the id the portal gave them. */
  const waiting = new Map();
  /** The last message of each chat that is still being got ready. */
  const preparing = new Map();

  const loop = (async () => {
    while (running && !ctx.signal.aborted) {
      let updates;
      try {
        // Long poll: the request parks server-side until something arrives.
        updates = await call(
          token,
          "getUpdates",
          { offset, timeout: 50, allowed_updates: ["message", "callback_query"] },
          ctx.signal
        );
      } catch (e) {
        if (ctx.signal.aborted) break;
        // One line for a blip, one line when it comes back — rather than a line
        // every five seconds for as long as the network is away.
        if (!offline) {
          offline = true;
          ctx.log(`lost connection: ${e.message}`);
        }
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      if (offline) {
        offline = false;
        ctx.log("connection back");
      }

      for (const update of updates) {
        offset = update.update_id + 1;

        // A button press on a question we asked. Answered here rather than
        // through the message loop: it is not a message, and the run waiting on
        // it is not waiting for one.
        if (update.callback_query) {
          const q = update.callback_query;
          const data = String(q.data || "");

          // A one-tap reply. Fed back in as if it were typed, so the button and
          // the text it stands for take exactly the same path.
          if (data.startsWith("say:")) {
            const said = data.slice(4);
            await call(token, "answerCallbackQuery", { callback_query_id: q.id }, ctx.signal).catch(
              () => {}
            );
            // The buttons come off only once the tap has been acted on. Taking
            // them away first meant a failure left a question with no way to
            // answer it and no sign anything had gone wrong.
            void handle({ ...q.message, from: q.from, text: said }, String(q.message.chat.id)).then(
              (ok) =>
                ok &&
                call(
                  token,
                  "editMessageReplyMarkup",
                  { chat_id: q.message.chat.id, message_id: q.message.message_id, reply_markup: {} },
                  ctx.signal
                ).catch(() => {})
            );
            continue;
          }

          const [promptId, index] = data.split(":");
          const pending = waiting.get(promptId);
          // Anybody in a group can press a button: only the person it was asked
          // of, or the primary user, may answer. The question stays open for them.
          if (pending && !pending.canAnswer(String(q.from?.id))) {
            await call(
              token,
              "answerCallbackQuery",
              { callback_query_id: q.id, text: "This question is not for you to answer." },
              ctx.signal
            ).catch(() => {});
            continue;
          }
          await call(token, "answerCallbackQuery", { callback_query_id: q.id }, ctx.signal).catch(
            () => {}
          );
          if (pending) {
            waiting.delete(promptId);
            const chosen = pending.options[Number(index)];
            // Replace the buttons with what was picked, so the chat reads as a
            // record of the decision rather than a question nobody answered.
            await call(
              token,
              "editMessageText",
              {
                chat_id: q.message.chat.id,
                message_id: q.message.message_id,
                text: `${pending.question}\n\n→ ${chosen}`,
              },
              ctx.signal
            ).catch(() => {});
            pending.resolve(pending.confirm ? { value: chosen === "Yes" } : { value: chosen });
          }
          continue;
        }

        const message = update.message;
        if (!message) continue;

        const chatId = String(message.chat.id);
        if (allowed.length && !allowed.includes(chatId)) {
          ctx.log(`ignored a message from ${chatId}`);
          continue;
        }
        if (!hasContent(message)) continue;

        // Deliberately not awaited. A command that opens a menu blocks until
        // somebody answers it — and the answer is the next message, which this
        // loop has to keep polling to receive. Awaiting here meant the reply
        // could never arrive and the chat hung until the dialog timed out.
        //
        // Ordering is safe: handle() puts a chat's messages to the portal in
        // the order they came, the portal serialises them per conversation, and
        // an answer to an open question jumps that queue.
        void handle(message, chatId);
      }
    }
  })();

  /**
   * A file the Bot API knows by id, fetched: base64 for the portal's picture
   * path, or raw bytes for the one that reads them itself.
   */
  async function download(fileId, mimeType) {
    const file = await call(token, "getFile", { file_id: fileId }, ctx.signal);
    const res = await fetch(`${FILE_API}${token}/${file.file_path}`, { signal: ctx.signal });
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new Error("empty file");
    return { data: buf.toString("base64"), mimeType };
  }

  /** Voice through an OpenAI-compatible /audio/transcriptions endpoint. */
  async function transcribe(file, name) {
    const base = transcribeUrl.replace(/\/+$/, "");
    const form = new FormData();
    form.append("model", transcribeModel);
    form.append("file", new Blob([Buffer.from(file.data, "base64")]), name);
    const res = await fetch(`${base}/audio/transcriptions`, {
      method: "POST",
      headers: transcribeKey ? { authorization: `Bearer ${transcribeKey}` } : {},
      body: form,
      signal: ctx.signal,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message || `speech-to-text failed (${res.status})`);
    return String(body.text ?? "").trim();
  }

  /**
   * Voice through a local command — the automatic whisper's run.sh, or a
   * transcribeCommand from the config. The recording goes to a temporary
   * file, {input} in the command becomes its path, and whatever the command
   * prints is the transcript.
   */
  async function transcribeLocally(command, file) {
    const dir = await mkdtemp(path.join(tmpdir(), "tg-voice-"));
    const input = path.join(dir, "voice.ogg");
    try {
      await writeFile(input, Buffer.from(file.data, "base64"));
      return (await sh(command.replaceAll("{input}", shellQuote(input)), ctx.signal, 10 * 60_000)).trim();
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** A picture or clip the agent gives, uploaded as a Telegram media message. */
  async function upload(chatId, method, field, file) {
    const buf = Buffer.from(String(file?.data ?? ""), "base64");
    if (!buf.length) throw new Error("no data");
    const name = String(file.name ?? "file").replace(/[^\w.-]+/g, "_") || "file";
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append(field, new Blob([buf], { type: file.mimeType || "application/octet-stream" }), name);
    if (file.title) form.append("caption", String(file.title).slice(0, 1024));
    const res = await fetch(`${API}${token}/${method}`, { method: "POST", body: form, signal: ctx.signal });
    const body = await res.json().catch(() => ({}));
    if (!body.ok) throw new Error(body.description || `${method} failed`);
  }

  return {
    async stop() {
      running = false;
      await loop.catch(() => {});
    },

    /**
     * Ask with buttons, which is how Telegram asks.
     *
     * Only for questions with a fixed set of answers: free text has no keyboard
     * to draw, so it returns null and the portal asks in words instead.
     */
    async prompt(target, request) {
      const options =
        request.method === "confirm" ? ["Yes", "No"] : (request.options ?? []).slice(0, 20);
      if (!options.length) return null;
      // Telegram caps callback_data at 64 bytes, so the payload is an index.
      const promptId = request.id.slice(-16);
      const chatId = String(target).replace(/^chat:/, "");

      await call(
        token,
        "sendMessage",
        {
          chat_id: chatId,
          text: request.question,
          reply_markup: {
            inline_keyboard: options.map((label, i) => [
              { text: String(label).slice(0, 60), callback_data: `${promptId}:${i}` },
            ]),
          },
        },
        ctx.signal
      );

      return new Promise((resolve) => {
        waiting.set(promptId, {
          options,
          question: request.question,
          confirm: request.method === "confirm",
          canAnswer: request.canAnswer ?? (() => true),
          resolve,
        });
        // The portal gives up on an unanswered dialog too; settling here as well
        // means the map does not grow a stale entry for every ignored question.
        const timer = setTimeout(
          () => {
            if (waiting.delete(promptId)) resolve({ cancelled: true });
          },
          5 * 60_000
        );
        if (typeof timer.unref === "function") timer.unref();
      });
    },

    /**
     * Send without being asked — how a routine reports back.
     *
     * The target is the same conversation key handed to ctx.ask, so a
     * destination is picked from conversations that already exist rather than
     * by finding a chat id somewhere.
     */
    async send(target, text, options) {
      const chatId = String(target).replace(/^chat:/, "");
      const chunks = split(text, 4000);
      for (const [i, chunk] of chunks.entries()) {
        const last = i === chunks.length - 1;
        await call(
          token,
          "sendMessage",
          {
            chat_id: chatId,
            text: chunk,
            // Buttons go on the last chunk, where the question ends.
            ...(last && options?.length
              ? {
                  reply_markup: {
                    inline_keyboard: [
                      options
                        // callback_data is capped at 64 bytes, so anything
                        // longer stays a typed reply rather than silently
                        // becoming a button that fails on tap.
                        .filter((o) => Buffer.byteLength(`say:${o.reply}`) <= 64)
                        .map((o) => ({ text: o.label, callback_data: `say:${o.reply}` })),
                    ],
                  },
                }
              : {}),
          },
          ctx.signal
        );
      }
    },
  };

  /**
   * Runs `task` once the chat's earlier messages have been put to the agent. A
   * picture takes a moment to fetch and a voice note longer to transcribe, and
   * the words that came after would otherwise get there first.
   */
  function inOrder(chatId, task) {
    const result = (preparing.get(chatId) ?? Promise.resolve()).then(task);
    const done = result.then(
      () => {},
      () => {}
    );
    preparing.set(chatId, done);
    void done.then(() => preparing.get(chatId) === done && preparing.delete(chatId));
    return result;
  }

  /**
   * What a message says to the agent, or nothing when there is nothing to put to it.
   *
   * Pictures go the same way the web page's do; a voice note goes through the
   * speech-to-text endpoint when one is configured. Either way, anything left
   * out is said to be left out rather than quietly dropped, so nobody waits for
   * an answer about it.
   */
  async function prepare(message, chatId, say) {
    let text = wordsOf(message);
    const images = [];
    const left = [];

    if (Array.isArray(message.photo) && message.photo.length) {
      // The largest size the API kept, which is the last one.
      const biggest = message.photo[message.photo.length - 1];
      if (Number(biggest.file_size) > MAX_IMAGE_BYTES) {
        left.push("a photo (over 5 MB)");
      } else {
        try {
          images.push(await download(biggest.file_id, "image/jpeg"));
        } catch (e) {
          ctx.log(`could not fetch a photo from ${chatId}: ${e.message}`);
          left.push("a photo");
        }
      }
    }

    const voice = message.voice ?? message.audio ?? message.video_note;
    if (voice) {
      const kind = message.voice ? "voice note" : message.video_note ? "video note" : "audio file";
      if (Number(voice.file_size) > MAX_AUDIO_BYTES) {
        left.push(`the ${kind} (over 20 MB)`);
      } else {
        try {
          const file = await download(voice.file_id, "audio/ogg");
          let transcript;
          if (transcribeUrl) {
            transcript = await transcribe(file, `${voice.file_id}.ogg`);
          } else if (transcribeCommand) {
            transcript = await transcribeLocally(transcribeCommand, file);
          } else {
            await ensureLocalWhisper(() =>
              say("First voice note — setting up local speech recognition, this can take a few minutes.")
            );
            transcript = await transcribeLocally(`${shellQuote(whisperScript)} {input}`, file);
          }
          if (transcript) text += `${text ? "\n\n" : ""}[${kind} transcript] ${transcript}`;
          else left.push(`the ${kind} (nothing could be recognised in it)`);
        } catch (e) {
          ctx.log(`transcription failed for ${chatId}: ${e.message}`);
          left.push(`the ${kind} (it could not be transcribed)`);
        }
      }
    }

    for (const [key, label, twin] of OTHER_CONTENT) {
      if (message[key] && !message[twin]) left.push(label);
    }

    if (left.length) await say(leftOut(left)).catch(() => {});
    return text || images.length ? { text, images } : undefined;
  }

  async function handle(message, chatId) {
    const say = async (body) => {
      // Telegram rejects anything over 4096 characters outright.
      for (const chunk of split(body, 4000)) {
        await call(token, "sendMessage", { chat_id: chatId, text: chunk }, ctx.signal);
      }
    };
    // The conversation is the chat; the sender is the person. In a group
    // those differ every message, and only the id is theirs to prove — a
    // display name is whatever they set it to this morning.
    const from = message.from ? { id: String(message.from.id), name: personName(message.from) } : null;

    const put = async () => {
      // Nothing is fetched or transcribed for somebody the portal turns away:
      // ask() is what tells them, and what tells the primary user.
      const ready = ctx.admits(from)
        ? await prepare(message, chatId, say)
        : { text: wordsOf(message) || "(a message without words)", images: [] };
      if (!ready) return;
      const { text, images } = ready;
      await call(token, "sendChatAction", { chat_id: chatId, action: "typing" }, ctx.signal);
      // The chat id is the conversation: a DM and a group have different ones,
      // so each gets its own session without any special casing. onReply
      // relays what the agent says between tool calls, and any question an
      // extension asks along the way.
      const answer = ctx.ask(text, {
        session: `chat:${chatId}`,
        title: chatTitle(message.chat),
        chatId,
        from,
        ...(images.length ? { images } : {}),
        onReply: say,
        // Pictures and clips the agent gives come back as Telegram media. One
        // that fails is thrown on, for the portal to name the file instead.
        onPicture: (picture) =>
          upload(chatId, "sendPhoto", "photo", picture).catch((e) => {
            ctx.log(`could not send the picture back to ${chatId}: ${e.message}`);
            throw e;
          }),
        onVideo: (video) =>
          upload(chatId, "sendVideo", "video", video).catch((e) => {
            ctx.log(`could not send the video back to ${chatId}: ${e.message}`);
            throw e;
          }),
      });
      // In an object, so that the chat's next message waits for this one to be
      // put to the agent and not for the answer.
      return { answer };
    };

    try {
      // A stop is for the run in progress, and waits for nothing. Only one that
      // was written: under a voice note it is the start of what that says.
      const asked = await (ctx.interrupts(message.text ?? "") ? put() : inOrder(chatId, put));
      if (!asked) return;
      const reply = await asked.answer;
      // Non-empty only when the portal was not relaying as it went.
      if (reply) await say(reply);
      return true;
    } catch (e) {
      ctx.log(`failed to answer ${chatId}: ${e.message}`);
      await say(
        transient(e)
          ? "I lost my connection for a moment and did not get that. Try again."
          : `Something went wrong: ${e.message}`
      ).catch(() => {});
      return false;
    }
  }
}

/** What somebody wrote, on its own or with what they sent. */
const wordsOf = (message) => String(message.text ?? message.caption ?? "").trim();

/** Whether a message carries anything this channel could act on at all. */
function hasContent(message) {
  return Boolean(
    wordsOf(message) ||
      message.photo?.length ||
      message.voice ||
      message.audio ||
      message.video_note ||
      OTHER_CONTENT.some(([key]) => message[key])
  );
}

/**
 * Content this channel does not take, and what to call it when saying so. With
 * some, Telegram sends a second field for older bots: the last of the three is
 * what it then really was, so that one thing is named once.
 */
const OTHER_CONTENT = [
  ["sticker", "a sticker"],
  ["animation", "an animated GIF"],
  ["video", "a video"],
  ["document", "a document", "animation"],
  ["poll", "a poll"],
  ["contact", "a contact card"],
  ["location", "a location", "venue"],
  ["venue", "a venue"],
  ["dice", "a dice roll"],
  ["game", "a game"],
];

function leftOut(left) {
  return `I can only read text and pictures here, and voice notes when speech-to-text is set up, so I left out ${left.join(", ")}.`;
}

/** Their name if they have one, their handle if not. */
function personName(user) {
  const name = [user.first_name, user.last_name].filter(Boolean).join(" ");
  return name || (user.username ? `@${user.username}` : `Telegram ${user.id}`);
}

/** Something recognisable in the session list rather than a bare number. */
function chatTitle(chat) {
  if (chat.title) return chat.title;
  const name = [chat.first_name, chat.last_name].filter(Boolean).join(" ");
  return name || (chat.username ? `@${chat.username}` : `Chat ${chat.id}`);
}

function split(text, size) {
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [text];
}
