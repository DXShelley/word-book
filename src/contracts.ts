import type { WordInput, WordPatch } from "./service.js";
import { parseInformation } from "./information.js";

const wordFields = new Set([
  "original", "language", "phoneticUs", "phoneticUk",
  "audioUsUrl", "audioUkUrl", "information", "featureGroups",
]);
const patchFields = new Set([...wordFields, "status"]);
const limits: Record<string, number> = {
  original: 200, language: 35, phoneticUs: 200,
  phoneticUk: 200, audioUsUrl: 2_048, audioUkUrl: 2_048,
};

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error(`${label} must be a JSON object`);
  return value as Record<string, unknown>;
}

const stringFields = ["language", "phoneticUs", "phoneticUk"] as const;

function fixedObject(value: unknown, key: string, fields: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${key} must be an object`);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((field) => !fields.includes(field)) || fields.some((field) => !(field in record))) throw new Error(`${key} must contain exactly: ${fields.join(", ")}`);
  return record;
}

function featureGroups(value: unknown, nullable = false) {
  if (value === null && nullable) return null;
  if (!Array.isArray(value)) throw new Error("featureGroups must be an array");
  const keys = new Set<string>();
  const result = value.map((item, index) => {
    const group = fixedObject(item, `featureGroups[${index}]`, ["key", "version", "data"]);
    const key = string(group.key, "featureGroups.key") as string;
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(key) || keys.has(key)) throw new Error("featureGroups keys must be unique kebab-case identifiers");
    keys.add(key);
    if (!Number.isInteger(group.version) || typeof group.version !== "number" || group.version < 1) throw new Error("featureGroups.version must be a positive integer");
    if (!group.data || typeof group.data !== "object" || Array.isArray(group.data)) throw new Error("featureGroups.data must be an object");
    return { key, version: group.version, data: group.data as Record<string, unknown> };
  });
  if (JSON.stringify(result).length > 20_000) throw new Error("featureGroups is too long");
  return result;
}

function rejectUnknown(value: Record<string, unknown>, fields: Set<string>) {
  for (const key of Object.keys(value)) if (!fields.has(key))
    throw new Error(`unknown field: ${key}`);
}

function string(value: unknown, key: string, nullable = false) {
  if (value === null && nullable) return null;
  if (typeof value !== "string") throw new Error(`${key} must be a string`);
  const result = value.trim();
  if (!result) throw new Error(`${key} cannot be empty`);
  if (result.length > limits[key]) throw new Error(`${key} is too long`);
  return result;
}

function audioUrl(value: unknown, key: string) {
  const result = string(value, key) as string;
  let url: URL;
  try { url = new URL(result); } catch { throw new Error(`${key} must be a valid URL`); }
  if (!/^https?:$/.test(url.protocol) && !/^data:audio\//i.test(result))
    throw new Error(`${key} must be an HTTP(S) URL or data:audio URI`);
  return url.toString();
}

export function parseWordCreate(body: unknown): WordInput {
  const value = object(body, "request body");
  rejectUnknown(value, wordFields);
  const original = string(value.original, "original") as string;
  const input: WordInput = { original };
  for (const key of stringFields)
    if (key in value) input[key] = string(value[key], key) as string;
  for (const key of ["audioUsUrl", "audioUkUrl"] as const)
    if (key in value) input[key] = audioUrl(value[key], key);
  if ("information" in value) { input.information = parseInformation(value.information, original); if (input.information.lemma !== original) throw new Error("information.lemma must match original"); }
  if ("featureGroups" in value) input.featureGroups = featureGroups(value.featureGroups) as never;
  return input;
}

export function parseWordPatch(body: unknown): WordPatch {
  const value = object(body, "request body");
  rejectUnknown(value, patchFields);
  const patch: WordPatch = {};
  for (const key of ["original", ...stringFields] as const)
    if (key in value) patch[key] = string(value[key], key, !["original", "language"].includes(key)) as never;
  for (const key of ["audioUsUrl", "audioUkUrl"] as const)
    if (key in value) patch[key] = (value[key] === null ? null : audioUrl(value[key], key)) as never;
  if ("information" in value) { if (value.information === null) throw new Error("information cannot be null"); patch.information = parseInformation(value.information, "updated-word"); }
  if ("featureGroups" in value) patch.featureGroups = featureGroups(value.featureGroups, true) as never;
  if ("status" in value) {
    if (typeof value.status !== "string") throw new Error("status must be a string");
    patch.status = value.status as WordPatch["status"];
  }
  if (!Object.keys(patch).length) throw new Error("no editable fields supplied");
  return patch;
}
