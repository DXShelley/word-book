import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const words = sqliteTable("words", {
  id: integer("id").primaryKey(),
  syncId: text("sync_id").unique(),
  lemma: text("lemma").notNull(),
  normalized: text("normalized").notNull().unique(),
  language: text("language").notNull().default("en"),
  phoneticUs: text("phonetic_us"),
  phoneticUk: text("phonetic_uk"),
  audioUsUrl: text("audio_us_url"),
  audioUkUrl: text("audio_uk_url"),
  informationJson: text("information_json").notNull(),
  source: text("source"),
  status: text("status").notNull().default("new"),
  nextReviewAt: text("next_review_at"),
  deletedAt: text("deleted_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const wordEvents = sqliteTable("word_events", {
  id: integer("id").primaryKey(),
  eventId: text("event_id").unique(),
  wordId: integer("word_id").notNull(),
  eventType: text("event_type").notNull(),
  source: text("source"),
  metadataJson: text("metadata_json"),
  occurredAt: text("occurred_at").notNull(),
});

export const wordFeatureGroups = sqliteTable("word_feature_groups", {
  id: integer("id").primaryKey(),
  wordId: integer("word_id").notNull(),
  groupKey: text("group_key").notNull(),
  groupVersion: integer("group_version").notNull().default(1),
  dataJson: text("data_json").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  deletedAt: text("deleted_at"),
});

export const backgroundJobs = sqliteTable("background_jobs", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  payloadJson: text("payload_json").notNull(),
  status: text("status").notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(3),
  runAfter: text("run_after").notNull(),
  lastError: text("last_error"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
  completedAt: text("completed_at"),
});
