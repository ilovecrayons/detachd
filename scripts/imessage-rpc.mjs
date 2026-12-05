import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";

export function messageGuid(value) {
  if (typeof value !== "string") return undefined;
  return /^(?:p:\d+\/)?([\w-]{1,128})$/.exec(value)?.[1];
}

export function quotedMessageRow(chatId, guid) {
  const database = new DatabaseSync(join(homedir(), "Library", "Messages", "chat.db"), { readOnly: true });
  try {
    return database.prepare(`
      SELECT message.ROWID AS id
      FROM chat_message_join
      JOIN message ON message.ROWID = chat_message_join.message_id
      WHERE chat_message_join.chat_id = ? AND message.guid = ?
    `).get(chatId, guid)?.id;
  } finally {
    database.close();
  }
}

export function imessageRpc(method, params, signal, timeout = 20_000) {
  return new Promise((resolve, reject) => {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(timeout)]);
    const child = spawn("imsg", ["rpc"], { signal: deadline, stdio: ["pipe", "pipe", "ignore"] });
    const lines = createInterface({ input: child.stdout });
    let response;

    lines.on("line", (line) => {
      try {
        const packet = JSON.parse(line);
        if (packet.jsonrpc === "2.0" && packet.id === 1) response = packet;
      } catch {
        reject(new Error(`iMessage returned invalid data for ${method}.`));
      }
    });
    child.once("error", (error) => reject(new Error(`iMessage ${method} did not complete.`, { cause: error })));
    child.stdin.on("error", (error) => reject(new Error(`Could not submit iMessage ${method}.`, { cause: error })));
    child.once("close", (code) => {
      if (response?.error) {
        const error = new Error(`iMessage ${method} failed. Check the Mac’s Messages bridge before retrying.`);
        error.disposition = response.error.data?.disposition;
        reject(error);
      } else if (code === 0 && response?.result) {
        resolve(response.result);
      } else {
        reject(new Error(`iMessage ${method} returned no confirmation. Check Messages before retrying.`));
      }
    });
    child.stdin.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })}\n`);
  });
}
