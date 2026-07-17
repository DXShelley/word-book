import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openDatabase } from "./db.js";
import { createService } from "./service.js";
import { exportWords, importWords, type AdapterId } from "./adapters.js";
import {
  authorize,
  createAccessToken,
  listAccessTokens,
  requiredScope,
  revokeAccessToken,
  type Scope,
} from "./auth.js";
import { localAudioFile, mediaPath } from "./media.js";
import { BackgroundJobs } from "./jobs.js";
import { parseWordCreate, parseWordPatch } from "./contracts.js";

export function buildApp(databasePath?: string) {
  const app = Fastify({ logger: false });
  const database = openDatabase(databasePath);
  const db = database.raw;
  const service = createService(db);
  const mediaDir = mediaPath(databasePath ?? process.env.DATABASE_PATH);
  const jobs = new BackgroundJobs(db, mediaDir);
  jobs.start();
  app.addHook("onClose", () => {
    jobs.stop();
    db.close();
  });
  const syncAudio = (word: Record<string, unknown> | undefined) => {
    if (word) jobs.enqueueAudio(word);
  };
  const id = (value: string) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed)) throw new Error("invalid word id");
    return parsed;
  };
  const fail = (
    reply: { code: (status: number) => { send: (body: unknown) => unknown } },
    error: unknown,
  ) =>
    reply
      .code(String(error).includes("not found") ? 404 : String(error).includes("already exists") ? 409 : 400)
      .send({ error: error instanceof Error ? error.message : "bad request" });
  app.addHook("onRequest", async (request, reply) => {
    const origin = process.env.CORS_ORIGIN;
    if (origin)
      reply
        .header("access-control-allow-origin", origin)
        .header(
          "access-control-allow-headers",
          "authorization, content-type, x-api-key",
        )
        .header(
          "access-control-allow-methods",
          "GET,POST,PATCH,DELETE,OPTIONS",
        );
    if (request.method === "OPTIONS") return reply.code(204).send();
    const scope = requiredScope(request.method, request.url);
    if (scope && process.env.API_KEY) {
      const apiKeyHeader = request.headers["x-api-key"];
      const supplied =
        (Array.isArray(apiKeyHeader) ? apiKeyHeader[0] : apiKeyHeader) ??
        request.headers.authorization?.replace(/^Bearer\s+/i, "");
      if (!authorize(db, supplied, scope))
        return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.get("/api/v1/health", async () => ({ ok: true }));
  app.get("/api/v1/access-tokens", async () => listAccessTokens(db));
  app.post("/api/v1/access-tokens", async (request, reply) => {
    try {
      return reply.code(201).send(
        createAccessToken(
          db,
          request.body as {
            label?: string;
            scopes?: Scope[];
            expiresInDays?: number;
          },
        ),
      );
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.delete("/api/v1/access-tokens/:id", async (request, reply) =>
    revokeAccessToken(db, (request.params as { id: string }).id)
      ? reply.code(204).send()
      : reply.code(404).send({ error: "token not found" }),
  );
  app.get("/api/v1/stats", async () => service.stats());
  app.get("/api/v1/reviews/due", async (request) =>
    service.due(Number((request.query as { limit?: string }).limit ?? 50)),
  );
  app.get("/api/v1/sync", async (request) => {
    const query = request.query as { cursor?: string; limit?: string };
    const changes = service.changes(
      Number(query.cursor ?? 0),
      Number(query.limit ?? 500),
    );
    return {
      cursor: changes.length
        ? changes[changes.length - 1].cursor
        : Number(query.cursor ?? 0),
      changes,
    };
  });
  app.post("/api/v1/sync/events", async (request, reply) => {
    try {
      const body = request.body as { events?: never[] };
      const result = service.importEvents(body.events ?? []);
      result.words.forEach(syncAudio);
      return { accepted: result.accepted };
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get("/api/v1/words", async (request, reply) => {
    try {
      const q = request.query as {
        status?: never;
        limit?: string;
        sort?: string;
      };
      return service.list({
        status: q.status,
        limit: q.limit ? Number(q.limit) : undefined,
        sort: q.sort,
      });
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post("/api/v1/words", async (request, reply) => {
    try {
      const key = request.headers["idempotency-key"];
      if (Array.isArray(key) || (key !== undefined && (!/^[A-Za-z0-9_-]{1,128}$/.test(key)))) throw new Error("Idempotency-Key is invalid");
      const result = service.create(parseWordCreate(request.body), key);
      const word = result.word as Record<string, unknown>;
      if (result.created) syncAudio(word);
      return reply.code(result.created ? 201 : 200).send(word);
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post("/api/v1/words/:id/events", async (request, reply) => {
    try {
      return service.event(
        id((request.params as { id: string }).id),
        request.body as never,
      );
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.patch("/api/v1/words/:id", async (request, reply) => {
    try {
      const word = service.update(
        id((request.params as { id: string }).id),
        parseWordPatch(request.body),
      ) as Record<string, unknown>;
      syncAudio(word);
      return word;
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.delete("/api/v1/words/:id", async (request, reply) => {
    try {
      if (!service.remove(id((request.params as { id: string }).id)))
        return reply.code(404).send({ error: "word not found" });
      return reply.code(204).send();
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.post("/api/v1/exports", async (request, reply) => {
    const body = request.body as {
      adapter?: AdapterId;
      filters?: { status?: never };
    };
    if (
      !["generic-json", "generic-csv", "baicizhan-text"].includes(
        body.adapter ?? "",
      )
    )
      return reply.code(400).send({ error: "unsupported adapter" });
    const result = exportWords(
      body.adapter!,
      service.list({
        status: body.filters?.status,
        limit: 10000,
        sort: "weakness",
      }) as Record<string, unknown>[],
    );
    if (body.adapter === "generic-json") return result.body;
    return reply
      .header("content-type", result.contentType)
      .header(
        "content-disposition",
        `attachment; filename=${body.adapter}-word-book.${body.adapter === "baicizhan-text" ? "txt" : "csv"}`,
      )
      .send(result.body);
  });
  app.post("/api/v1/imports", async (request, reply) => {
    try {
      const body = request.body as { adapter?: AdapterId; data?: unknown };
      if (!["generic-json", "generic-csv"].includes(body.adapter ?? ""))
        throw new Error("unsupported adapter");
      const imported = importWords(body.adapter!, body.data).map((word) => {
        const { source, ...payload } = word;
        return { ...parseWordCreate(Object.fromEntries(Object.entries(payload).filter(([, value]) => value !== undefined))), source };
      });
      const results = service.importWords(imported);
      (results as Array<Record<string, unknown>>).forEach(syncAudio);
      return reply.code(201).send({ imported: results.length, words: results });
    } catch (e) {
      return fail(reply, e);
    }
  });
  app.get("/media/:syncId/:accent", async (request, reply) => {
    const { syncId, accent } = request.params as {
      syncId: string;
      accent: string;
    };
    if (accent !== "us" && accent !== "uk")
      return reply.code(404).send({ error: "media not found" });
    const file = await localAudioFile(mediaDir, syncId, accent);
    if (!file) return reply.code(404).send({ error: "media not found" });
    const types: Record<string, string> = {
      ".mp3": "audio/mpeg",
      ".ogg": "audio/ogg",
      ".opus": "audio/opus",
      ".wav": "audio/wav",
      ".m4a": "audio/mp4",
      ".aac": "audio/aac",
      ".webm": "audio/webm",
    };
    return reply
      .type(
        types[file.slice(file.lastIndexOf("."))] ?? "application/octet-stream",
      )
      .send(createReadStream(file));
  });
  app.register(fastifyStatic, {
    root: join(fileURLToPath(new URL("..", import.meta.url)), "public"),
    prefix: "/",
  });
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  buildApp().listen({
    port: Number(process.env.PORT ?? 3000),
    host: process.env.HOST ?? "127.0.0.1",
  });
