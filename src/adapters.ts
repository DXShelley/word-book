import type { WordInput } from "./service.js";

export type ExportWord = Record<string, unknown>;
export type AdapterId = "generic-json" | "generic-csv" | "baicizhan-text";

const csvValue = (value: unknown) => JSON.stringify(String(value ?? ""));
const headers = [
  "original",
  "information",
  "language",
  "phoneticUs",
  "phoneticUk",
  "audioUsUrl",
  "audioUkUrl",
  "status",
  "addCount",
  "lookupCount",
];

export function exportWords(adapter: AdapterId, words: ExportWord[]) {
  if (adapter === "generic-json")
    return { contentType: "application/json", body: { adapter, words } };
  if (adapter === "baicizhan-text")
    return {
      contentType: "text/plain; charset=utf-8",
      body: words
        .map((word) => String(word.original ?? "").trim())
        .filter(Boolean)
        .map((word) => `${word},`)
        .join("\n"),
    };
  const body = [
    headers.join(","),
    ...words.map((word) =>
      headers.map((column) => csvValue(word[column])).join(","),
    ),
  ].join("\n");
  return { contentType: "text/csv; charset=utf-8", body };
}

function parseCsv(input: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (char === '"' && quoted && input[index + 1] === '"') {
      value += '"';
      index++;
    } else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      row.push(value);
      value = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && input[index + 1] === "\n") index++;
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else value += char;
  }
  if (quoted) throw new Error("CSV contains an unclosed quoted field");
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function parseJsonColumn(value: string | undefined) {
  if (!value) return undefined;
  try { return JSON.parse(value); } catch { throw new Error("CSV contains invalid JSON field"); }
}

export function importWords(adapter: AdapterId, data: unknown): WordInput[] {
  if (adapter === "generic-json") {
    const words = Array.isArray(data)
      ? data
      : (data as { words?: unknown })?.words;
    if (!Array.isArray(words))
      throw new Error("generic-json data must contain a words array");
    return words.map((word) => {
      const item = word as Record<string, unknown>;
      return {
        original: String(item.original ?? ""),
        language: item.language ? String(item.language) : undefined,
        phoneticUs: item.phoneticUs ?? item.phonetic_us ? String(item.phoneticUs ?? item.phonetic_us) : undefined,
        phoneticUk: item.phoneticUk ?? item.phonetic_uk ? String(item.phoneticUk ?? item.phonetic_uk) : undefined,
        audioUsUrl: item.audioUsUrl ?? item.audio_us_url ? String(item.audioUsUrl ?? item.audio_us_url) : undefined,
        audioUkUrl: item.audioUkUrl ?? item.audio_uk_url ? String(item.audioUkUrl ?? item.audio_uk_url) : undefined,
        information: item.information && typeof item.information === "object" && !Array.isArray(item.information) ? item.information as never : undefined,
        source: "import:generic-json",
      };
    });
  }
  if (typeof data !== "string")
    throw new Error("CSV import data must be a string");
  const [columns, ...rows] = parseCsv(data.trim());
  return rows
    .filter((row) => row.some(Boolean))
    .map((row) => {
      const record = Object.fromEntries(
        columns.map((column, index) => [column, row[index] ?? ""]),
      );
      return {
        original: record.original,
        language: record.language || undefined,
        phoneticUs: record.phoneticUs || record.phonetic_us || undefined,
        phoneticUk: record.phoneticUk || record.phonetic_uk || undefined,
        audioUsUrl: record.audioUsUrl || record.audio_us_url || undefined,
        audioUkUrl: record.audioUkUrl || record.audio_uk_url || undefined,
        information: parseJsonColumn(record.information),
        source: `import:${adapter}`,
      };
    });
}
