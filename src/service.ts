import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { formatShanghaiTime, normalize, type EventType, type WordStatus } from "./db.js";
import { defaultInformation, type WordInformation } from "./information.js";

const now = () => formatShanghaiTime();
const statuses = new Set<WordStatus>(["new", "learning", "weak", "mastered", "ignored"]);
const eventTypes = new Set<EventType>(["added", "lookup", "review", "correct", "incorrect", "mastered"]);
const weaknessWeights = { lookup: 2, incorrect: 6, correct: 2, recentLookup: 4 };

export type WordFeatureGroup = { key: string; version: number; data: Record<string, unknown> };
export type WordInput = {
  original: string; language?: string; phoneticUs?: string; phoneticUk?: string;
  audioUsUrl?: string; audioUkUrl?: string; source?: string;
  information?: WordInformation;
  featureGroups?: WordFeatureGroup[];
};
export type WordPatch = Partial<WordInput> & { status?: WordStatus };
type EventInput = { type: EventType; source?: string; occurredAt?: string; metadata?: unknown; eventId?: string };

export function createService(db: Database.Database) {
  const snapshot = (id: number) => db.prepare("SELECT * FROM words WHERE id=?").get(id) as Record<string, unknown>;
  const presentWord = (word: Record<string, unknown> | undefined) => {
    if (!word) return word;
    const featureGroups = db.prepare("SELECT group_key,group_version,data_json FROM word_feature_groups WHERE word_id=? AND deleted_at IS NULL ORDER BY group_key").all(word.id) as Array<Record<string, unknown>>;
    const information = word.information_json ? JSON.parse(String(word.information_json)) : defaultInformation(String(word.lemma));
    if (!information.lemma) information.lemma = word.lemma;
    return {
      id: word.id, syncId: word.sync_id, original: word.lemma,
      language: word.language,
      phoneticUs: word.phonetic_us, phoneticUk: word.phonetic_uk,
      audioUsUrl: word.audio_us_url, audioUkUrl: word.audio_uk_url,
      status: word.status, nextReviewAt: word.next_review_at,
      information,
      featureGroups: featureGroups.map((group) => ({ key: group.group_key, version: group.group_version, data: JSON.parse(String(group.data_json)) })),
      createdAt: word.created_at, updatedAt: word.updated_at,
      addCount: word.add_count, lookupCount: word.lookup_count,
      incorrectCount: word.incorrect_count, correctCount: word.correct_count,
    };
  };
  const wordKey = (original: string, value?: string) =>
    `${language(value)}:${normalize(original)}`;
  const language = (value?: string) => {
    const result = (value ?? "en").trim();
    if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(result)) throw new Error("language must be a BCP 47 language tag");
    return result.toLowerCase();
  };
  function logChange(entityType: "word" | "event", entityId: string, operation: "upsert" | "delete", payload: unknown) {
    db.prepare("INSERT INTO sync_changes (change_id,entity_type,entity_id,operation,payload_json,changed_at) VALUES (?,?,?,?,?,?)").run(randomUUID(), entityType, entityId, operation, JSON.stringify(payload), now());
  }
  function logWord(id: number, operation: "upsert" | "delete" = "upsert") {
    const word = get(id) as Record<string, unknown>;
    const stored = snapshot(id);
    logChange("word", String(stored.sync_id), operation, operation === "delete" ? { syncId: stored.sync_id, deletedAt: stored.deleted_at } : word);
  }
  function weakness(word: Record<string, unknown>) {
    const lastLookup = word.last_lookup;
    const recency = lastLookup && Date.parse(String(lastLookup).replace(" ", "T")) > Date.now() - 14 * 86400000 ? weaknessWeights.recentLookup : 0;
    return Number(word.lookup_count ?? 0) * weaknessWeights.lookup + Number(word.incorrect_count ?? 0) * weaknessWeights.incorrect + recency - Number(word.correct_count ?? 0) * weaknessWeights.correct;
  }
  function refreshWord(id: number) {
    const stats = db.prepare(`SELECT SUM(event_type = 'lookup') AS lookup_count, SUM(event_type = 'incorrect') AS incorrect_count,
      SUM(event_type = 'correct') AS correct_count, MAX(CASE WHEN event_type = 'lookup' THEN occurred_at END) AS last_lookup,
      MAX(occurred_at) AS last_event FROM word_events WHERE word_id = ?`).get(id) as Record<string, number | string | null>;
    const recency = stats.last_lookup && Date.parse(String(stats.last_lookup).replace(" ", "T")) > Date.now() - 14 * 86400000 ? weaknessWeights.recentLookup : 0;
    const existing = db.prepare("SELECT status FROM words WHERE id = ?").get(id) as { status: WordStatus };
    const weakness = Number(stats.lookup_count ?? 0) * weaknessWeights.lookup + Number(stats.incorrect_count ?? 0) * weaknessWeights.incorrect + recency - Number(stats.correct_count ?? 0) * weaknessWeights.correct;
    const status = existing.status === "mastered" || existing.status === "ignored" ? existing.status : weakness >= 8 ? "weak" : weakness > 0 ? "learning" : "new";
    const base = stats.last_event ? Date.parse(String(stats.last_event).replace(" ", "T")) : Date.now();
    const nextReview = status === "mastered" || status === "ignored" ? null : formatShanghaiTime(new Date(base + (weakness >= 8 ? 86400000 : 3 * 86400000)));
    db.prepare("UPDATE words SET status=?,next_review_at=?,updated_at=? WHERE id=?").run(status, nextReview, now(), id);
    logWord(id);
  }
  function get(id: number) {
    return presentWord(db.prepare(`SELECT w.*, COALESCE(SUM(e.event_type = 'added'), 0) AS add_count, COALESCE(SUM(e.event_type = 'lookup'), 0) AS lookup_count,
      COALESCE(SUM(e.event_type = 'incorrect'), 0) AS incorrect_count, COALESCE(SUM(e.event_type = 'correct'), 0) AS correct_count
      FROM words w LEFT JOIN word_events e ON e.word_id=w.id WHERE w.id=? GROUP BY w.id`).get(id) as Record<string, unknown> | undefined);
  }
  function createWord(input: WordInput, syncId: string = randomUUID()) {
    const time = now();
    const original = input.original.trim();
    const id = Number(db.prepare(`INSERT INTO words (sync_id,lemma,normalized,language,phonetic_us,phonetic_uk,audio_us_url,audio_uk_url,information_json,source,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(syncId, original, wordKey(original, input.language), language(input.language), input.phoneticUs ?? null, input.phoneticUk ?? null, input.audioUsUrl ?? null, input.audioUkUrl ?? null, JSON.stringify(input.information ?? defaultInformation(original)), input.source ?? null, time, time).lastInsertRowid);
    const groups = input.featureGroups ?? [];
    const insertGroup = db.prepare("INSERT INTO word_feature_groups (word_id,group_key,group_version,data_json,created_at,updated_at) VALUES (?,?,?,?,?,?)");
    for (const group of groups) insertGroup.run(id, group.key, group.version, JSON.stringify(group.data), time, time);
    logWord(id); return id;
  }

  return {
    create(input: WordInput, idempotencyKey?: string) {
      if (!input.original?.trim()) throw new Error("original is required");
      if (idempotencyKey) {
        const previous = db.prepare("SELECT word_id FROM idempotency_keys WHERE key=?").get(idempotencyKey) as { word_id: number } | undefined;
        if (previous) return { word: get(previous.word_id), created: false };
      }
      if (db.prepare("SELECT 1 FROM words WHERE normalized=? AND deleted_at IS NULL").get(wordKey(input.original, input.language)))
        throw new Error("word already exists");
      const id = createWord(input);
      this.event(id, { type: "added", source: input.source });
      if (idempotencyKey) db.prepare("INSERT INTO idempotency_keys (key,word_id,created_at) VALUES (?,?,?)").run(idempotencyKey, id, now());
      return { word: get(id), created: true };
    },
    event(id: number, input: EventInput) {
      if (!eventTypes.has(input.type)) throw new Error("unsupported event type");
      if (!db.prepare("SELECT 1 FROM words WHERE id=? AND deleted_at IS NULL").get(id)) throw new Error("word not found");
      const eventId = input.eventId ?? randomUUID();
      if (db.prepare("SELECT 1 FROM word_events WHERE event_id=?").get(eventId)) return get(id);
      const occurredAt = input.occurredAt ?? now();
      let occurredAtShanghai: string;
      try { occurredAtShanghai = formatShanghaiTime(occurredAt); } catch { throw new Error("occurredAt must be ISO-8601"); }
      db.prepare("INSERT INTO word_events (event_id,word_id,event_type,source,metadata_json,occurred_at) VALUES (?,?,?,?,?,?)").run(eventId, id, input.type, input.source ?? null, input.metadata === undefined ? null : JSON.stringify(input.metadata), occurredAtShanghai);
      logChange("event", eventId, "upsert", { eventId, wordSyncId: snapshot(id).sync_id, type: input.type, source: input.source ?? null, metadata: input.metadata ?? null, occurredAt: occurredAtShanghai });
      if (input.type === "mastered") { db.prepare("UPDATE words SET status='mastered',next_review_at=NULL,updated_at=? WHERE id=?").run(now(), id); logWord(id); } else refreshWord(id);
      return get(id);
    },
    list(filters: { status?: WordStatus; limit?: number; sort?: string } = {}) {
      if (filters.status && !statuses.has(filters.status)) throw new Error("unsupported status");
      const limit = Number.isInteger(filters.limit) && filters.limit! > 0 ? Math.min(filters.limit!, 1000) : 100;
      const order = "w.updated_at DESC";
      const where = filters.status ? "w.deleted_at IS NULL AND w.status=?" : "w.deleted_at IS NULL";
      const queryLimit = filters.sort === "weakness" ? -1 : limit;
      const words = (db.prepare(`SELECT w.*,COALESCE(SUM(e.event_type='added'),0) AS add_count,COALESCE(SUM(e.event_type='lookup'),0) AS lookup_count,COALESCE(SUM(e.event_type='incorrect'),0) AS incorrect_count,COALESCE(SUM(e.event_type='correct'),0) AS correct_count,MAX(CASE WHEN e.event_type='lookup' THEN e.occurred_at END) AS last_lookup FROM words w LEFT JOIN word_events e ON e.word_id=w.id WHERE ${where} GROUP BY w.id ORDER BY ${order} LIMIT ?`).all(...(filters.status ? [filters.status, queryLimit] : [queryLimit])) as Record<string, unknown>[]);
      if (filters.sort === "weakness") words.sort((left, right) => weakness(right) - weakness(left) || Number(right.lookup_count) - Number(left.lookup_count));
      return words.slice(0, limit).map(presentWord);
    },
    due(limit = 50) { return (db.prepare(`SELECT w.*,COALESCE(SUM(e.event_type='added'),0) AS add_count,COALESCE(SUM(e.event_type='lookup'),0) AS lookup_count FROM words w LEFT JOIN word_events e ON e.word_id=w.id WHERE w.deleted_at IS NULL AND w.status NOT IN ('mastered','ignored') AND w.next_review_at IS NOT NULL AND w.next_review_at<=? GROUP BY w.id ORDER BY w.next_review_at ASC LIMIT ?`).all(now(), Math.min(Math.max(limit, 1), 1000)) as Record<string, unknown>[]).map(presentWord); },
    changes(cursor = 0, limit = 500): Array<{ cursor: number; change_id: string; entity_type: string; entity_id: string; operation: string; changed_at: string; payload: unknown }> {
      const rows = db.prepare("SELECT cursor,change_id,entity_type,entity_id,operation,payload_json,changed_at FROM sync_changes WHERE cursor>? ORDER BY cursor ASC LIMIT ?").all(Math.max(cursor, 0), Math.min(Math.max(limit, 1), 1000)) as Array<Record<string, unknown>>;
      return rows.map(({ payload_json, ...row }) => ({ ...row, cursor: Number(row.cursor), payload: JSON.parse(String(payload_json)) })) as Array<{ cursor: number; change_id: string; entity_type: string; entity_id: string; operation: string; changed_at: string; payload: unknown }>;
    },
    importEvents(events: Array<EventInput & { word: WordInput & { syncId?: string } }>) {
      let accepted = 0; const words: Array<Record<string, unknown>> = [];
      const find = db.prepare("SELECT id FROM words WHERE sync_id=?");
      for (const remote of events) {
        if (!remote.eventId || !remote.word?.original) throw new Error("eventId and word.original are required");
        if (db.prepare("SELECT 1 FROM word_events WHERE event_id=?").get(remote.eventId)) continue;
        const row = remote.word.syncId ? find.get(remote.word.syncId) as { id: number } | undefined : undefined;
        const id = row?.id ?? createWord(remote.word, remote.word.syncId ?? randomUUID());
        if (row) {
          const { syncId: _syncId, ...patch } = remote.word;
          this.update(id, patch);
        }
        words.push(this.event(id, remote) as Record<string, unknown>); accepted++;
      }
      return { accepted, words };
    },
    update(id: number, patch: WordPatch) {
      if (!db.prepare("SELECT 1 FROM words WHERE id=? AND deleted_at IS NULL").get(id)) throw new Error("word not found");
      const current = snapshot(id);
      const columns: Array<[keyof WordPatch, string]> = [["original", "lemma"], ["language", "language"], ["phoneticUs", "phonetic_us"], ["phoneticUk", "phonetic_uk"], ["audioUsUrl", "audio_us_url"], ["audioUkUrl", "audio_uk_url"], ["information", "information_json"], ["source", "source"]];
      const assignments: string[] = []; const values: unknown[] = [];
      if (Object.hasOwn(patch, "original") || Object.hasOwn(patch, "language")) {
        const original = patch.original ?? String(current.lemma);
        const languageValue = patch.language ?? String(current.language);
        if (!original.trim()) throw new Error("original cannot be empty");
        if (Object.hasOwn(patch, "original")) { assignments.push("lemma=?"); values.push(original.trim()); }
        if (Object.hasOwn(patch, "language")) { assignments.push("language=?"); values.push(language(languageValue)); }
        assignments.push("normalized=?"); values.push(wordKey(original, languageValue));
      }
      for (const [key, column] of columns) if (Object.hasOwn(patch, key)) {
        if (key === "original" || key === "language") continue;
        else { assignments.push(`${column}=?`); values.push(key === "information" ? JSON.stringify(patch.information) : patch[key] ?? null); }
      }
      if (Object.hasOwn(patch, "featureGroups")) {
        db.prepare("UPDATE word_feature_groups SET deleted_at=?,updated_at=? WHERE word_id=? AND deleted_at IS NULL").run(now(), now(), id);
        const insertGroup = db.prepare("INSERT INTO word_feature_groups (word_id,group_key,group_version,data_json,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,?,NULL) ON CONFLICT(word_id,group_key) DO UPDATE SET group_version=excluded.group_version,data_json=excluded.data_json,updated_at=excluded.updated_at,deleted_at=NULL");
        for (const group of patch.featureGroups ?? []) insertGroup.run(id, group.key, group.version, JSON.stringify(group.data), now(), now());
      }
      if (patch.status !== undefined) {
        if (!statuses.has(patch.status)) throw new Error("unsupported status");
        assignments.push("status=?", "next_review_at=CASE WHEN ? IN ('mastered','ignored') THEN NULL ELSE next_review_at END");
        values.push(patch.status, patch.status);
      }
      if (!assignments.length && !Object.hasOwn(patch, "featureGroups")) throw new Error("no editable fields supplied");
      assignments.push("updated_at=?"); values.push(now(), id);
      db.prepare(`UPDATE words SET ${assignments.join(",")} WHERE id=?`).run(...values);
      logWord(id); return get(id);
    },
    importWords(words: WordInput[]) {
      words.forEach((word, index) => { if (!word.original?.trim()) throw new Error(`row ${index + 1}: original is required`); });
      return db.transaction((rows: WordInput[]) => rows.map((word) => this.create(word).word))(words);
    },
    remove(id: number) { const time = now(); const changed = db.prepare("UPDATE words SET deleted_at=?,updated_at=? WHERE id=? AND deleted_at IS NULL").run(time, time, id).changes > 0; if (changed) { db.prepare("UPDATE word_feature_groups SET deleted_at=?,updated_at=? WHERE word_id=? AND deleted_at IS NULL").run(time, time, id); logWord(id, "delete"); } return changed; },
    stats() { return db.prepare(`SELECT COUNT(*) total,SUM(status='weak') weak,SUM(status='mastered') mastered,COALESCE(SUM((SELECT COUNT(*) FROM word_events e WHERE e.word_id=words.id AND e.event_type='added')),0) additions,COALESCE(SUM((SELECT COUNT(*) FROM word_events e WHERE e.word_id=words.id AND e.event_type='lookup')),0) lookups FROM words WHERE deleted_at IS NULL`).get(); }
  };
}
