import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { REPLY_LIMIT } from "./conversation";
import type { Conversation, ImportedMessage, Turn } from "./conversation";
import { estimateImportedTimes } from "./transcript-time";

export type Session = Conversation & { profile: string };

let database: DatabaseSync | undefined;

function db() {
  if (database) return database;

  const directory = join(process.cwd(), ".data");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const connection = new DatabaseSync(join(directory, "detachd.sqlite"));
  connection.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA secure_delete = ON;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      profile TEXT NOT NULL,
      turns TEXT NOT NULL DEFAULT '[]',
      imported_messages TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      closed INTEGER NOT NULL DEFAULT 0
    );
  `);
  connection.exec("BEGIN IMMEDIATE");
  try {
    const columns = connection.prepare("PRAGMA table_info(sessions)").all();
    if (!columns.some((column) => column.name === "imported_messages")) {
      connection.exec("ALTER TABLE sessions ADD COLUMN imported_messages TEXT NOT NULL DEFAULT '[]'");
    }
    if (!columns.some((column) => column.name === "created_at")) {
      connection.exec("ALTER TABLE sessions ADD COLUMN created_at TEXT");
      connection.prepare("UPDATE sessions SET created_at = ? WHERE created_at IS NULL").run(new Date().toISOString());
    }
    connection.exec("COMMIT");
  } catch (error) {
    connection.exec("ROLLBACK");
    connection.close();
    throw error;
  }
  database = connection;
  return database;
}

export function readSession(id: string): Session | null {
  const row = db().prepare("SELECT name, profile, turns, imported_messages, created_at, closed FROM sessions WHERE id = ?").get(id);
  if (!row) return null;
  const turns = JSON.parse(row.turns as string) as Turn[];
  const history = JSON.parse(row.imported_messages as string) as ImportedMessage[];
  const firstTurn = Date.parse(turns[0]?.sentAt ?? turns[0]?.repliedAt ?? "");
  const createdAt = Date.parse(row.created_at as string);
  const reference = Math.min(Number.isFinite(firstTurn) ? firstTurn : Infinity, Number.isFinite(createdAt) ? createdAt : Date.now());
  return {
    name: row.name as string,
    profile: row.profile as string,
    turns,
    importedMessages: estimateImportedTimes(history, reference),
    closed: Boolean(row.closed) || turns.length >= REPLY_LIMIT,
  };
}

export function createSession(id: string, name: string, profile: string, history: ImportedMessage[]) {
  db().prepare("INSERT INTO sessions (id, name, profile, imported_messages, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, name, profile, JSON.stringify(history), new Date().toISOString());
}

export function addImportedMessages(id: string, history: ImportedMessage[], profile: string) {
  const result = db().prepare(`
    UPDATE sessions SET imported_messages = ?, profile = ?
    WHERE id = ? AND json_array_length(imported_messages) = 0
  `).run(JSON.stringify(history), profile, id);
  return result.changes === 1;
}

export function saveTurn(id: string, turns: Turn[], turn: Turn, closed: boolean) {
  const result = db().prepare(`
    UPDATE sessions SET turns = ?, closed = ?
    WHERE id = ? AND closed = 0 AND json_array_length(turns) = ?
  `).run(JSON.stringify([...turns, turn]), Number(closed), id, turns.length);
  return result.changes === 1;
}

export function closeSession(id: string) {
  db().prepare("UPDATE sessions SET closed = 1 WHERE id = ?").run(id);
}

export function deleteSession(id: string) {
  db().prepare("DELETE FROM sessions WHERE id = ?").run(id);
}
