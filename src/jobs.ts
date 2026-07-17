import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { downloadAudio, saveDataAudio, type Accent } from "./media.js";
import { formatShanghaiTime } from "./db.js";

type AudioJob = { syncId: string; accent: Accent; url: string };
const now = () => formatShanghaiTime();
const retryAt = (attempt: number) =>
  formatShanghaiTime(new Date(Date.now() + 1_000 * 2 ** attempt));

export class BackgroundJobs {
  #timer?: NodeJS.Timeout;
  #running = false;
  constructor(
    private readonly raw: Database.Database,
    private readonly mediaDir: string,
  ) {}

  enqueueAudio(word: Record<string, unknown>) {
    const syncId = String(word.syncId);
    for (const [accent, url] of [
      ["us", word.audioUsUrl],
      ["uk", word.audioUkUrl],
    ] as const) {
      if (typeof url !== "string" || !url) continue;
      this.raw
        .prepare(
          "INSERT INTO background_jobs (id,type,payload_json,status,run_after,created_at,updated_at) VALUES (?,?,?,'pending',?,?,?)",
        )
        .run(
          randomUUID(),
          "audio.sync",
          JSON.stringify({ syncId, accent, url } satisfies AudioJob),
          now(),
          now(),
          now(),
        );
    }
  }

  start() {
    this.#timer = setInterval(() => void this.process(), 250);
    void this.process();
  }
  stop() {
    if (this.#timer) clearInterval(this.#timer);
  }

  async process() {
    if (this.#running) return;
    const row = this.raw
      .prepare(
        "SELECT * FROM background_jobs WHERE status='pending' AND run_after<=? ORDER BY created_at LIMIT 1",
      )
      .get(now()) as Record<string, unknown> | undefined;
    if (!row) return;
    this.#running = true;
    try {
      this.raw
        .prepare(
          "UPDATE background_jobs SET status='running',attempts=attempts+1,updated_at=? WHERE id=? AND status='pending'",
        )
        .run(now(), row.id);
      const job = JSON.parse(String(row.payload_json)) as AudioJob;
      if (job.url.startsWith("data:"))
        await saveDataAudio(this.mediaDir, job.syncId, job.accent, job.url);
      else await downloadAudio(this.mediaDir, job.syncId, job.accent, job.url);
      this.raw
        .prepare(
          "UPDATE background_jobs SET status='completed',completed_at=?,updated_at=?,last_error=NULL WHERE id=?",
        )
        .run(now(), now(), row.id);
    } catch (error) {
      const attempts = Number(row.attempts) + 1;
      const failed = attempts >= Number(row.max_attempts);
      this.raw
        .prepare(
          "UPDATE background_jobs SET status=?,run_after=?,last_error=?,updated_at=? WHERE id=?",
        )
        .run(
          failed ? "failed" : "pending",
          failed ? now() : retryAt(attempts),
          error instanceof Error ? error.message : "job failed",
          now(),
          row.id,
        );
    } finally {
      this.#running = false;
    }
  }
}
