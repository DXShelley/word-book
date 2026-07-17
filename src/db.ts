import Database from "better-sqlite3";
import {
  drizzle,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export type EventType =
  | "added"
  | "lookup"
  | "review"
  | "correct"
  | "incorrect"
  | "mastered";
export type WordStatus = "new" | "learning" | "weak" | "mastered" | "ignored";

export const formatShanghaiTime = (value: Date | string = new Date()) => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("date must be ISO-8601");
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")} ${part("hour")}:${part("minute")}:${part("second")}+08:00`;
};

export type AppDatabase = {
  raw: Database.Database;
  orm: BetterSQLite3Database<typeof schema>;
};

function migrate(db: Database.Database) {
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)",
  );
  const directory = join(
    fileURLToPath(new URL("..", import.meta.url)),
    "migrations",
  );
  for (const name of readdirSync(directory)
    .filter((file) => file.endsWith(".sql"))
    .sort()) {
    if (db.prepare("SELECT 1 FROM schema_migrations WHERE name=?").get(name))
      continue;
    db.transaction(() => {
      db.exec(readFileSync(join(directory, name), "utf8"));
      db.prepare(
        "INSERT INTO schema_migrations (name,applied_at) VALUES (?,?)",
      ).run(name, formatShanghaiTime());
    })();
  }
}

export function openDatabase(
  path = process.env.DATABASE_PATH ?? "data/word-book.db",
): AppDatabase {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const raw = new Database(path);
  raw.pragma("foreign_keys = ON");
  migrate(raw);
  return { raw, orm: drizzle(raw, { schema }) };
}

// Compatibility for consumers that need the low-level SQLite driver.
export function openDb(path?: string) {
  return openDatabase(path).raw;
}

export const normalize = (word: string) =>
  word.trim().toLowerCase().replace(/\s+/g, " ");
