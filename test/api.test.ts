import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDb } from "../src/db.js";
import { buildApp } from "../src/server.js";

async function waitFor(check: () => Promise<void>, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    try { await check(); return; } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}

function information(lemma: string, definitions: unknown[] = []) {
  return { lemma, entryType: "word", variants: [], definitions, forms: [], collocations: [], idioms: [], phrasalVerbs: [], relations: [], etymology: null, frequencyProfiles: [], provenance: [] };
}

test("stores dictionary-ready word fields", () => {
  const db = openDb(":memory:");
  const columns = (db.prepare("PRAGMA table_info(words)").all() as Array<{ name: string }>).map(({ name }) => name);
  assert.deepEqual(columns, ["id", "sync_id", "lemma", "normalized", "language", "phonetic_us", "phonetic_uk", "audio_us_url", "audio_uk_url", "source", "status", "next_review_at", "deleted_at", "created_at", "updated_at", "information_json"]);
  db.close();
});

test("downloads pushed US and UK audio into the local media directory", async (t) => {
  const mediaDir = await mkdtemp(join(tmpdir(), "word-book-media-"));
  const source = createServer((request, response) => {
    response.writeHead(200, { "content-type": request.url === "/us.mp3" ? "audio/mpeg" : "audio/ogg" });
    response.end(request.url === "/us.mp3" ? "us-audio" : "uk-audio");
  });
  await new Promise<void>((resolve) => source.listen(0, "127.0.0.1", resolve));
  const address = source.address(); const port = typeof address === "object" && address ? address.port : 0;
  const previous = process.env.MEDIA_PATH; process.env.MEDIA_PATH = mediaDir;
  const app = buildApp(":memory:");
  t.after(async () => { await app.close(); await new Promise<void>((resolve, reject) => source.close((error) => error ? reject(error) : resolve())); await rm(mediaDir, { recursive: true, force: true }); if (previous === undefined) delete process.env.MEDIA_PATH; else process.env.MEDIA_PATH = previous; });
  const created = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "audio", audioUsUrl: `http://127.0.0.1:${port}/us.mp3`, audioUkUrl: `http://127.0.0.1:${port}/uk.ogg` } });
  assert.equal(created.statusCode, 201, created.body);
  const word = created.json();
  await waitFor(async () => assert.equal((await readFile(join(mediaDir, `${word.syncId}-us.mp3`))).toString(), "us-audio"));
  await waitFor(async () => assert.equal((await readFile(join(mediaDir, `${word.syncId}-uk.ogg`))).toString(), "uk-audio"));
  const localAudio = await app.inject(`/media/${word.syncId}/us`);
  assert.equal(localAudio.statusCode, 200); assert.equal(localAudio.headers["content-type"], "audio/mpeg"); assert.equal(localAudio.body, "us-audio");
  const inline = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "inline-audio", audioUsUrl: "data:audio/mpeg;base64,aW5saW5lLXVz", audioUkUrl: "data:audio/wav,inline-uk" } });
  assert.equal(inline.statusCode, 201, inline.body);
  const inlineWord = inline.json();
  await waitFor(async () => assert.equal((await readFile(join(mediaDir, `${inlineWord.syncId}-us.mp3`))).toString(), "inline-us"));
  await waitFor(async () => assert.equal((await readFile(join(mediaDir, `${inlineWord.syncId}-uk.wav`))).toString(), "inline-uk"));
});

test("can create, track, classify, export and master a word", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const created = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "Abandon", phoneticUs: "/əˈbændən/", phoneticUk: "/əˈbændən/" } });
  assert.equal(created.statusCode, 201); const word = created.json(); assert.equal(word.phoneticUs, "/əˈbændən/");
  assert.equal(word.original, "Abandon"); assert.equal(word.language, "en"); assert.equal(word.definition, undefined);
  assert.match(word.createdAt, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\+08:00$/);
  for (let i = 0; i < 3; i++) await app.inject({ method: "POST", url: `/api/v1/words/${word.id}/events`, payload: { type: "lookup" } });
  await app.inject({ method: "POST", url: `/api/v1/words/${word.id}/events`, payload: { type: "incorrect" } });
  const weak = await app.inject("/api/v1/words?status=weak&sort=weakness"); assert.equal(weak.json()[0].original, "Abandon");
  const exported = await app.inject({ method: "POST", url: "/api/v1/exports", payload: { adapter: "generic-csv" } }); assert.match(exported.body, /phoneticUs/);
  const json = await app.inject({ method: "POST", url: "/api/v1/exports", payload: { adapter: "generic-json" } }); assert.equal(json.json().words[0].original, "Abandon");
  const mastered = await app.inject({ method: "PATCH", url: `/api/v1/words/${word.id}`, payload: { status: "mastered" } }); assert.equal(mastered.json().status, "mastered");
});

test("records original text and non-English language tags", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const created = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "bonjour", language: "fr" } });
  assert.equal(created.statusCode, 201);
  assert.deepEqual({ original: created.json().original, language: created.json().language }, { original: "bonjour", language: "fr" });
  assert.equal(created.json().sync_id, undefined);
  assert.equal(created.json().phonetic_us, undefined);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "bonjour", language: "en" } })).statusCode, 201);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "hola", language: "not a tag" } })).statusCode, 400);
});

test("stores structured dictionary details and allows them to be edited", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const definitions = [{ id: "verb", order: 1, partOfSpeech: "verb", senses: [{ id: "retain-v-1", order: 1, definition: "to keep possession of something", gloss: null, translations: [{ locale: "zh-CN", text: "保留", sourceRef: "oxford", quality: "verified" }], grammar: { countability: [], transitivity: ["transitive"], patterns: ["retain something"], constraints: [] }, classifications: { levels: ["B2"], domains: [], usage: [], regions: [] }, examples: [{ id: "retain-v-1-ex-1", text: "She retained control.", translations: [{ locale: "zh-CN", text: "她保留了控制权。", sourceRef: "oxford", quality: "verified" }], sourceRefs: ["oxford"] }], usageNotes: [], crossReferences: [], sourceRefs: ["oxford"] }] }];
  const payload = { original: "retain", information: { ...information("retain", definitions), forms: [{ form: "retained", kind: "past-tense", labels: [], sourceRefs: ["oxford"] }], collocations: [{ id: "retain-c-1", senseId: "retain-v-1", text: "retain control", pattern: "verb + noun", category: "verb-object", examples: ["She retained control."], sourceRefs: ["oxford"] }], relations: [{ senseId: "retain-v-1", relation: "synonym", target: "keep", partOfSpeech: "verb", note: "近义词", sourceRefs: ["oxford"] }], frequencyProfiles: [{ metric: "frequency-per-million", corpus: "COCA", value: 35, rank: 3456, band: null, sourceRef: "coca" }], provenance: [{ id: "oxford", publisher: "Oxford", edition: "OALD", url: "https://example.com", retrievedAt: "2026-07-17", license: "reference" }, { id: "coca", publisher: "COCA", edition: "current", url: "https://example.com/coca", retrievedAt: "2026-07-17", license: "reference" }] } };
  const created = await app.inject({ method: "POST", url: "/api/v1/words", payload });
  assert.equal(created.statusCode, 201, created.body);
  assert.deepEqual(created.json().information.definitions, definitions);
  assert.equal(created.json().information.frequencyProfiles[0].rank, 3456);
  const updatedInformation = structuredClone(payload.information); updatedInformation.frequencyProfiles[0].rank = 123;
  const updated = await app.inject({ method: "PATCH", url: `/api/v1/words/${created.json().id}`, payload: { information: updatedInformation } });
  assert.equal(updated.json().information.frequencyProfiles[0].rank, 123);
});

test("deleting a word removes all of its feature groups from the active model", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const created = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "retain", featureGroups: [{ key: "review-plan", version: 1, data: { intervalDays: 3 } }] } });
  assert.deepEqual(created.json().featureGroups, [{ key: "review-plan", version: 1, data: { intervalDays: 3 } }]);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/v1/words/${created.json().id}` })).statusCode, 204);
  assert.equal((await app.inject("/api/v1/words")).json().length, 0);
  assert.equal((await app.inject({ method: "POST", url: `/api/v1/words/${created.json().id}/events`, payload: { type: "lookup" } })).statusCode, 404);
});

test("creates idempotently only with an Idempotency-Key and rejects duplicates", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const headers = { "idempotency-key": "capture-1" };
  const first = await app.inject({ method: "POST", url: "/api/v1/words", headers, payload: { original: "Retain" } });
  const retry = await app.inject({ method: "POST", url: "/api/v1/words", headers, payload: { original: "Retain" } });
  const duplicate = await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "retain" } });
  assert.equal(first.statusCode, 201); assert.equal(retry.statusCode, 200); assert.equal(duplicate.statusCode, 409);
  assert.equal(retry.json().id, first.json().id);
  assert.equal(retry.json().addCount, 1);
  assert.equal((await app.inject("/api/v1/words")).json().length, 1);
  assert.equal((await app.inject("/api/v1/stats")).json().additions, 1);
});

test("rejects malformed requests", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", payload: {} })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "typed", definitions: { text: "no" } } })).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "unknown", source: "nope" } })).statusCode, 400);
  assert.equal((await app.inject({ method: "GET", url: "/api/v1/words?status=nope" })).statusCode, 400);
});

test("provides a cursor-based sync feed and records events separately", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const created = (await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "retain" } })).json();
  const sync = await app.inject("/api/v1/sync?cursor=0");
  assert.equal(sync.json().changes.some((change: { entity_type: string }) => change.entity_type === "word"), true);
  const event = await app.inject({ method: "POST", url: `/api/v1/words/${created.id}/events`, payload: { type: "lookup", occurredAt: "2000-01-01T00:00:00.000Z" } });
  assert.equal(event.statusCode, 200);
  assert.equal(event.json().lookupCount, 1);
});

test("mastering and deletion emit the expected sync state", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const word = (await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "obsolete" } })).json();
  await app.inject({ method: "PATCH", url: `/api/v1/words/${word.id}`, payload: { status: "mastered" } });
  assert.equal((await app.inject("/api/v1/reviews/due")).json().length, 0);
  await app.inject({ method: "DELETE", url: `/api/v1/words/${word.id}` });
  const changes = (await app.inject("/api/v1/sync?cursor=0")).json().changes;
  assert.equal(changes.some((change: { operation: string; entity_type: string }) => change.entity_type === "word" && change.operation === "delete"), true);
});

test("imports multiple CSV records and deduplicates offline events", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const imported = await app.inject({ method: "POST", url: "/api/v1/imports", payload: { adapter: "generic-csv", data: "original,language\nretain,en\nresilient,en" } });
  assert.equal(imported.json().imported, 2);
  const word = imported.json().words[0];
  const event = { eventId: "8992de4a-20b1-4514-8fbe-32c83db624c1", type: "lookup", word: { original: "retain", syncId: word.syncId } };
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/sync/events", payload: { events: [event, event] } })).json().accepted, 1);
  assert.equal((await app.inject("/api/v1/words")).json()[0].lookupCount, 1);
});

test("imports multiple JSON records atomically", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const imported = await app.inject({ method: "POST", url: "/api/v1/imports", payload: { adapter: "generic-json", data: [{ original: "retain" }, { original: "resilient" }] } });
  assert.equal(imported.statusCode, 201);
  assert.equal(imported.json().imported, 2);
  assert.equal((await app.inject("/api/v1/words")).json().length, 2);
});

test("edits word details and rolls back an invalid bulk import", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  const created = (await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "retain" } })).json();
  const edited = await app.inject({ method: "PATCH", url: `/api/v1/words/${created.id}`, payload: { phoneticUs: "/rɪˈteɪn/" } });
  assert.equal(edited.json().phoneticUs, "/rɪˈteɪn/");
  const failed = await app.inject({ method: "POST", url: "/api/v1/imports", payload: { adapter: "generic-csv", data: "original,language\nvalid,en\ninvalid,not a tag" } });
  assert.equal(failed.statusCode, 400);
  assert.equal((await app.inject("/api/v1/words")).json().length, 1);
});

test("exports newline-delimited comma-suffixed text", async (t) => {
  const app = buildApp(":memory:"); t.after(() => app.close());
  await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "retain" } });
  await app.inject({ method: "POST", url: "/api/v1/words", payload: { original: "resilient" } });
  const exported = await app.inject({ method: "POST", url: "/api/v1/exports", payload: { adapter: "baicizhan-text" } });
  assert.equal(exported.headers["content-type"], "text/plain; charset=utf-8");
  assert.deepEqual(exported.body.split("\n").sort(), ["resilient,", "retain,"]);
});

test("protects API writes when API_KEY is configured", { concurrency: false }, async (t) => {
  const previous = process.env.API_KEY; process.env.API_KEY = "test-key";
  const app = buildApp(":memory:"); t.after(() => { app.close(); if (previous === undefined) delete process.env.API_KEY; else process.env.API_KEY = previous; });
  assert.equal((await app.inject("/api/v1/health")).statusCode, 200);
  assert.equal((await app.inject("/api/v1/words")).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", headers: { authorization: "Bearer test-key" }, payload: { original: "secure" } })).statusCode, 201);
  const token = (await app.inject({ method: "POST", url: "/api/v1/access-tokens", headers: { authorization: "Bearer test-key" }, payload: { label: "writer", scopes: ["write"], expiresInDays: 1 } })).json();
  assert.match(token.token, /^wb_/);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", headers: { authorization: `Bearer ${token.token}` }, payload: { original: "scoped" } })).statusCode, 201);
  assert.equal((await app.inject({ method: "GET", url: "/api/v1/words", headers: { authorization: `Bearer ${token.token}` } })).statusCode, 401);
  assert.equal((await app.inject({ method: "DELETE", url: `/api/v1/access-tokens/${token.id}`, headers: { authorization: "Bearer test-key" } })).statusCode, 204);
  assert.equal((await app.inject({ method: "POST", url: "/api/v1/words", headers: { authorization: `Bearer ${token.token}` }, payload: { original: "revoked" } })).statusCode, 401);
});
