import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { openSync, closeSync, unlinkSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { canStartCheckIn, isJpegPhoto, MAX_MESSAGE_LENGTH } from "../lib/conversation.ts";
import { burstPause, pauseBeforeNextBubble, readingPause, typingPause, waitForReply } from "../lib/reply-pacing.ts";
import { imessageRpc, messageGuid, quotedMessageRow } from "./imessage-rpc.mjs";

const run = promisify(execFile);
const usage = "npm run imessage -- --to <demo recipient number or email> [--profile <imported name>] [--port <port>] [--check-in-seconds <seconds>] [--tapbacks | --native-actions] [--check]";
const handle = (value) => String(value ?? "").trim().toLowerCase();
const messageText = (value) => typeof value === "string" ? value.replaceAll("\ufffc", "").trim() : "";

async function imsg(args, signal) {
  try {
    const result = await run("imsg", args, { signal, timeout: 30_000, maxBuffer: 2 * 1024 * 1024 });
    return result.stdout;
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error.code === "ENOENT") throw new Error("Install imsg and make sure it is on PATH.");
    const details = ["chats", "history"].includes(args[0]) ? "Check Full Disk Access for your terminal."
      : "Check Messages and the terminal’s Automation permission before retrying. Delivery may be uncertain.";
    throw new Error(`imsg ${args[0]} failed. ${details}`);
  }
}

function localSession(profile) {
  let database;
  try {
    database = new DatabaseSync(".data/detachd.sqlite", { readOnly: true });
    const sessions = profile === undefined
      ? database.prepare("SELECT id FROM sessions WHERE closed = 0 LIMIT 2").all()
      : database.prepare("SELECT id FROM sessions WHERE name = ? AND closed = 0 LIMIT 2").all(profile);
    if (!sessions.length) throw new Error("Import a transcript in Detachd on this Mac first.");
    if (sessions.length > 1) throw new Error("Choose one open conversation with --profile and its exact imported name.");
    return sessions[0].id;
  } catch (error) {
    if (!database) throw new Error("Open Detachd on this Mac and import a transcript before starting the relay.");
    throw error;
  } finally {
    database?.close();
  }
}

export async function relay({ to, profile, port = 3000, checkInSeconds = 60, tapbacks = false, nativeActions = false, check = false }) {
  const recipient = handle(to);
  if (!/^(?:\+[1-9]\d{6,14}|[^\s@]+@[^\s@]+\.[^\s@]+)$/.test(recipient)) {
    throw new Error("Use --to with the demo recipient’s international phone number or iMessage email.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Provide a valid port number.");
  if (!Number.isFinite(checkInSeconds) || checkInSeconds < 0 || checkInSeconds > 3600) {
    throw new Error("Use a check-in delay between 0 and 3600 seconds. Zero disables check-ins.");
  }

  const sessionId = localSession(profile);
  const stop = new AbortController();
  const { signal } = stop;
  async function request(path, body) {
    const response = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: body ? "POST" : "GET",
      headers: {
        Cookie: `detachd_session=${sessionId}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.any([signal, AbortSignal.timeout(path === "chat" ? 190_000 : 60_000)]),
    }).catch((error) => {
      if (signal.aborted) throw signal.reason;
      throw new Error(`Couldn’t reach Detachd on port ${port}. Check that it is running on this Mac.`, { cause: error });
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.session) {
      throw new Error(result?.error ?? "There is no active imported conversation on the local Detachd server.");
    }
    return result.session;
  }

  let session = await request("session");
  if (session.closed) throw new Error("This Detachd conversation has ended.");

  const chats = (await imsg(["chats", "--limit", "500", "--json"], signal)).trim().split("\n")
    .filter(Boolean).map((line) => JSON.parse(line));
  const matches = chats.filter((chat) => chat.service === "iMessage" && chat.is_group === false
    && chat.participants?.length === 1 && handle(chat.participants[0]) === recipient);
  if (matches.length !== 1 || !Number.isSafeInteger(matches[0].id)) {
    throw new Error("Expected one direct iMessage chat for this recipient. Send one message manually from the demo account and verify the address.");
  }
  const chat = matches[0];
  if (nativeActions) {
    const status = await imessageRpc("status", {}, signal);
    if (!status.bridge?.ready || !status.methods?.includes("send.rich") || !status.methods.includes("tapback")) {
      throw new Error("--native-actions requires an active imsg bridge with inline replies and Tapbacks.");
    }
  }
  console.log(`Using profile ${JSON.stringify(session.name)} in the direct iMessage chat with ${recipient}.`);
  if (check) return;

  // Prevent two local relays from answering the same incoming text at once.
  const lockPath = ".data/imessage-relay.lock";
  let lock;
  try {
    lock = openSync(lockPath, "wx", 0o600);
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("A relay is already running. If it was force-quit, remove .data/imessage-relay.lock.");
    throw error;
  }

  const queue = [];
  let timer;
  let busy = false;
  let failure;
  let watch;
  let lines;
  function shutdown(error) {
    if (signal.aborted) return;
    failure = error;
    clearTimeout(timer);
    stop.abort();
    lines?.close();
    watch?.kill();
  }
  const interrupt = () => shutdown();

  function schedule() {
    clearTimeout(timer);
    if (busy || signal.aborted) return;
    if (queue.length) {
      timer = setTimeout(() => void exchange(false), 1_250);
    } else if (checkInSeconds && canStartCheckIn(session)) {
      timer = setTimeout(() => void exchange(true), checkInSeconds * 1000);
    }
  }

  async function findNativeQuote(guid) {
    if (!guid) return;
    function asQuote(entries) {
      const original = entries.find((entry) => entry.chat_id === chat.id && messageGuid(entry.guid) === guid);
      if (!original || original.unsent_at || original.is_reaction || typeof original.is_from_me !== "boolean") return;
      const text = messageText(original.text) || (original.attachments?.length ? "[Attachment]" : "");
      if (text) return { text: text.slice(0, MAX_MESSAGE_LENGTH), author: original.is_from_me ? "assistant" : "user" };
    }

    try {
      // Use imsg to decode the specific row, including text stored in an attributed body.
      const row = quotedMessageRow(chat.id, guid);
      if (Number.isSafeInteger(row) && row > 0) {
        const result = await imessageRpc("messages.after", {
          chat_id: chat.id, since_rowid: row - 1, limit: 4, attachments: true,
        }, signal);
        const quote = asQuote(result.messages);
        if (quote) return quote;
      }
    } catch (error) {
      if (signal.aborted) throw error;
    }

    try {
      const history = await imsg(["history", "--chat-id", String(chat.id), "--limit", "150", "--json"], signal);
      const quote = asQuote(history.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line)));
      if (quote) return quote;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    console.warn("Quoted iMessage unavailable in this chat.");
  }

  async function sendNativeAction(method, params) {
    const result = await imessageRpc(method, { chat_id: chat.id, ...params }, signal, 165_000);
    if (result.ok !== true) throw new Error(`iMessage ${method} returned no confirmation. Check Messages before retrying.`);
  }

  async function sendShortcutTapback(reaction, guid) {
    if (!guid || queue.length) return;
    try {
      const raw = await imsg(["history", "--chat-id", String(chat.id), "--limit", "1", "--json"], signal);
      if (!raw.trim() || queue.length) return;
      const latest = JSON.parse(raw.trim());
      if (messageGuid(latest.guid) !== guid || latest.is_from_me !== false) return;
      await imsg(["react", "--chat-id", String(chat.id), "--reaction", reaction], signal);
    } catch {
      if (!signal.aborted) console.warn("Tapback could not be confirmed. Check Messages and the terminal’s Accessibility permission.");
    }
  }

  async function exchange(initiated) {
    busy = true;
    try {
      const batch = [];
      const quoteGuid = queue[0]?.quoteGuid;
      let length = 0;
      while (!initiated && queue.length && batch.length < 5 && queue[0].quoteGuid === quoteGuid
          && length + queue[0].text.length <= MAX_MESSAGE_LENGTH) {
        const message = queue.shift();
        batch.push(message);
        length += message.text.length + 1;
      }
      const messages = batch.map(({ text }) => text);
      const nativeQuote = initiated ? undefined : await findNativeQuote(quoteGuid);
      const latestGuid = batch.at(-1)?.guid;
      const replyGuid = nativeActions ? latestGuid : undefined;

      const id = randomUUID();
      const sentAt = Date.now();
      session = await request("chat", initiated ? { id, initiated: true, afterTurns: session.turns.length }
        : { id, message: messages[0], nativeQuote, tapbacks: tapbacks || nativeActions, ...(messages.length > 1 && { messages }) });
      const turn = session.turns.find((entry) => entry.id === id);
      if (!turn) throw new Error("Detachd did not return a reply for this exchange.");
      const reaction = turn.replyReaction === "love" || turn.replyReaction === "like" ? turn.replyReaction : undefined;
      if (reaction && tapbacks && !nativeActions) await sendShortcutTapback(reaction, latestGuid);

      const bubbles = Array.isArray(turn.reply) ? turn.reply : [turn.reply];
      const burst = turn.replyDelivery === "burst";
      const elapsed = Date.now() - sentAt;
      const firstPause = (initiated ? 0 : readingPause(turn.message)) + typingPause(burst ? bubbles.join(" ") : bubbles[0]);
      const target = ["send", "--chat-id", String(chat.id), "--service", "imessage"];
      if (turn.replyPhoto) {
        if (!isJpegPhoto(turn.replyPhoto)) throw new Error("Detachd returned an unusable image attachment.");
        const folder = await mkdtemp(join(tmpdir(), "detachd-photo-"));
        try {
          const file = join(await realpath(folder), "generated-image.jpg");
          await writeFile(file, Buffer.from(turn.replyPhoto.split(",")[1], "base64"), { mode: 0o600 });
          if (replyGuid) await sendNativeAction("send.rich", { reply_to: replyGuid, file });
          else await imsg([...target, "--file", file], signal);
        } finally {
          await rm(folder, { recursive: true, force: true });
        }
      }
      for (const [index, bubble] of bubbles.entries()) {
        await waitForReply(index === 0 ? (turn.replyPhoto ? burstPause() : Math.max(300, firstPause - elapsed))
          : burst ? burstPause() : pauseBeforeNextBubble() + typingPause(bubble), signal);
        if (replyGuid) await sendNativeAction("send.rich", { reply_to: replyGuid, text: bubble });
        else await imsg([...target, `--text=${bubble}`], signal);
      }
      if (reaction && replyGuid) {
        try {
          await sendNativeAction("tapback", { message_guid: replyGuid, reaction });
        } catch (error) {
          if (error.disposition !== "not_started") throw error;
          console.warn("The Messages bridge could not attach the Tapback.");
        }
      }
      console.log(initiated ? `Sent a check-in (${bubbles.length} texts).` : `Sent ${bubbles.length} ${bubbles.length === 1 ? "text" : "texts"}.`);
      if (session.closed) {
        console.log("Conversation ended.");
        shutdown();
      }
    } catch (error) {
      shutdown(error);
    } finally {
      busy = false;
      schedule();
    }
  }

  try {
    process.once("SIGINT", interrupt);
    process.once("SIGTERM", interrupt);
    watch = spawn("imsg", ["watch", "--chat-id", String(chat.id), "--json"], { stdio: ["ignore", "pipe", "inherit"] });
    lines = createInterface({ input: watch.stdout });
    lines.on("line", (line) => {
      try {
        const message = JSON.parse(line);
        if (message.chat_id !== chat.id || message.is_group !== false || message.is_from_me !== false
            || handle(message.sender) !== recipient || message.type || message.is_reaction || message.poll) return;
        const body = messageText(message.text);
        if (!body) return;
        if (body.length > MAX_MESSAGE_LENGTH) {
          console.log("Skipped a text longer than 4,000 characters.");
          return;
        }
        queue.push({
          text: body,
          guid: messageGuid(message.guid),
          quoteGuid: messageGuid(message.reply_to_guid) ?? messageGuid(message.thread_originator_guid),
        });
        schedule();
      } catch (error) {
        shutdown(error);
      }
    });
    await new Promise((resolve) => {
      watch.once("spawn", () => {
        console.log("Relay running. Send a new text from the demo iPhone. Press Ctrl+C to stop.");
        schedule();
      });
      watch.once("error", (error) => { shutdown(error); resolve(); });
      watch.once("close", (code) => {
        shutdown(new Error(`imsg watch exited (${code ?? "signal"}). Check Messages and Full Disk Access.`));
        resolve();
      });
    });
    if (failure) throw failure;
  } finally {
    shutdown();
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
    closeSync(lock);
    unlinkSync(lockPath);
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      to: { type: "string" }, profile: { type: "string" }, port: { type: "string" },
      "check-in-seconds": { type: "string" }, tapbacks: { type: "boolean" }, "native-actions": { type: "boolean" },
      check: { type: "boolean" }, help: { type: "boolean" },
    },
  });
  if (values.help) return console.log(usage);
  if (process.platform !== "darwin") throw new Error("The iMessage relay runs on a Mac with Messages signed in.");
  await relay({
    to: values.to, profile: values.profile, tapbacks: values.tapbacks, nativeActions: values["native-actions"], check: values.check,
    port: values.port === undefined ? undefined : Number(values.port),
    checkInSeconds: values["check-in-seconds"] === undefined ? undefined : Number(values["check-in-seconds"]),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
