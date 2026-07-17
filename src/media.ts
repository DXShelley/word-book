import { createWriteStream, existsSync, promises as fs } from "node:fs";
import { dirname, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable, Transform } from "node:stream";

const maxAudioBytes = 20 * 1024 * 1024;
const suffixes: Record<string, string> = {
  "audio/mpeg": ".mp3",
  "audio/mp3": ".mp3",
  "audio/ogg": ".ogg",
  "audio/opus": ".opus",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/mp4": ".m4a",
  "audio/aac": ".aac",
  "audio/webm": ".webm",
};
export type Accent = "us" | "uk";

export function mediaPath(databasePath?: string) {
  return (
    process.env.MEDIA_PATH ??
    (databasePath && databasePath !== ":memory:"
      ? join(dirname(databasePath), "media")
      : "data/media")
  );
}

async function replaceAudioFile(
  mediaDir: string,
  syncId: string,
  accent: Accent,
  suffix: string,
  write: (temporary: string) => Promise<void>,
) {
  await fs.mkdir(mediaDir, { recursive: true });
  const destination = join(mediaDir, `${syncId}-${accent}${suffix}`);
  const temporary = `${destination}.${process.pid}.part`;
  try {
    await write(temporary);
    const names = await fs.readdir(mediaDir);
    await Promise.all(
      names
        .filter(
          (name) =>
            name.startsWith(`${syncId}-${accent}.`) &&
            name !== `${syncId}-${accent}${suffix}` &&
            !name.endsWith(".part"),
        )
        .map((name) => fs.unlink(join(mediaDir, name))),
    );
    await fs.rename(temporary, destination);
  } catch (error) {
    await fs.unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export async function downloadAudio(
  mediaDir: string,
  syncId: string,
  accent: Accent,
  url: string,
) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`${accent} audio URL is invalid`);
  }
  if (!/^https?:$/.test(parsed.protocol))
    throw new Error(`${accent} audio URL must use http or https`);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(parsed, {
      signal: controller.signal,
      redirect: "follow",
    });
    if (!response.ok || !response.body)
      throw new Error(`${accent} audio download failed (${response.status})`);
    if (Number(response.headers.get("content-length") ?? 0) > maxAudioBytes)
      throw new Error(`${accent} audio exceeds 20 MB`);
    const contentType = response.headers
      .get("content-type")
      ?.split(";", 1)[0]
      .trim()
      .toLowerCase();
    const fromUrl = extname(new URL(response.url).pathname).toLowerCase();
    const suffix =
      (contentType && suffixes[contentType]) ||
      ([".mp3", ".ogg", ".opus", ".wav", ".m4a", ".aac", ".webm"].includes(
        fromUrl,
      )
        ? fromUrl
        : ".mp3");
    let size = 0;
    const limit = new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        callback(
          size > maxAudioBytes
            ? new Error(`${accent} audio exceeds 20 MB`)
            : null,
          chunk,
        );
      },
    });
    await replaceAudioFile(mediaDir, syncId, accent, suffix, (temporary) =>
      pipeline(
        Readable.fromWeb(
          response.body as unknown as import("node:stream/web").ReadableStream,
        ),
        limit,
        createWriteStream(temporary),
      ),
    );
  } finally {
    clearTimeout(timeout);
  }
}

export async function saveDataAudio(
  mediaDir: string,
  syncId: string,
  accent: Accent,
  value: string,
) {
  const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/i.exec(value);
  if (!match) throw new Error(`${accent} audio data is invalid`);
  const contentType = match[1].toLowerCase();
  const suffix = suffixes[contentType];
  if (!suffix)
    throw new Error(`${accent} audio data must have an audio media type`);
  let data: Buffer;
  try {
    if (match[2]) {
      const encoded = match[3].replace(/\s/g, "");
      if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0)
        throw new Error("invalid base64");
      data = Buffer.from(encoded, "base64");
    } else data = Buffer.from(decodeURIComponent(match[3]), "utf8");
  } catch {
    throw new Error(`${accent} audio data is invalid`);
  }
  if (data.length > maxAudioBytes)
    throw new Error(`${accent} audio exceeds 20 MB`);
  await replaceAudioFile(mediaDir, syncId, accent, suffix, (temporary) =>
    fs.writeFile(temporary, data),
  );
}

export async function localAudioFile(
  mediaDir: string,
  syncId: string,
  accent: Accent,
) {
  if (!/^[0-9a-f-]{36}$/i.test(syncId) || !existsSync(mediaDir))
    return undefined;
  const name = (await fs.readdir(mediaDir)).find((item) =>
    item.startsWith(`${syncId}-${accent}.`),
  );
  return name ? join(mediaDir, name) : undefined;
}
