import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type Database from "better-sqlite3";
import { formatShanghaiTime } from "./db.js";

export const scopes = ["read", "write", "adapter", "admin"] as const;
export type Scope = (typeof scopes)[number];
type TokenRow = {
  id: string;
  scopes_json: string;
  expires_at: string;
  revoked_at: string | null;
};
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const equal = (left: string, right: string) =>
  left.length === right.length &&
  timingSafeEqual(Buffer.from(left), Buffer.from(right));

export function requiredScope(method: string, url: string): Scope | undefined {
  if (!url.startsWith("/api/") || url === "/api/v1/health") return undefined;
  if (url.startsWith("/api/v1/access-tokens")) return "admin";
  if (url.startsWith("/api/v1/adapters/")) return "adapter";
  return method === "GET" ? "read" : "write";
}

export function authorize(
  db: Database.Database,
  supplied: string | undefined,
  required: Scope,
) {
  const master = process.env.API_KEY;
  if (master && supplied && equal(master, supplied)) return true;
  if (!supplied) return false;
  const row = db
    .prepare(
      "SELECT id,scopes_json,expires_at,revoked_at FROM access_tokens WHERE token_hash=?",
    )
    .get(hash(supplied)) as TokenRow | undefined;
  if (
    !row ||
    row.revoked_at ||
    Date.parse(row.expires_at.replace(" ", "T")) <= Date.now()
  )
    return false;
  const tokenScopes = JSON.parse(row.scopes_json) as Scope[];
  return tokenScopes.includes("admin") || tokenScopes.includes(required);
}

export function createAccessToken(
  db: Database.Database,
  input: { label?: string; scopes?: Scope[]; expiresInDays?: number },
) {
  const tokenScopes: Scope[] = input.scopes?.length
    ? input.scopes
    : ["read", "write"];
  if (tokenScopes.some((scope) => !scopes.includes(scope)))
    throw new Error("unsupported token scope");
  const days = input.expiresInDays ?? 30;
  if (!Number.isInteger(days) || days < 1 || days > 365)
    throw new Error("expiresInDays must be between 1 and 365");
  const id = randomBytes(12).toString("hex");
  const token = `wb_${randomBytes(32).toString("base64url")}`;
  const createdAt = formatShanghaiTime();
  const expiresAt = formatShanghaiTime(new Date(Date.now() + days * 86400000));
  db.prepare(
    "INSERT INTO access_tokens (id,token_hash,label,scopes_json,expires_at,created_at) VALUES (?,?,?,?,?,?)",
  ).run(
    id,
    hash(token),
    input.label?.trim() || "Unnamed token",
    JSON.stringify(tokenScopes),
    expiresAt,
    createdAt,
  );
  return {
    id,
    token,
    label: input.label?.trim() || "Unnamed token",
    scopes: tokenScopes,
    expiresAt,
  };
}

export function listAccessTokens(db: Database.Database) {
  return (
    db
      .prepare(
        "SELECT id,label,scopes_json,expires_at,revoked_at,created_at FROM access_tokens ORDER BY created_at DESC",
      )
      .all() as Array<Record<string, unknown>>
  ).map((row) => ({ ...row, scopes: JSON.parse(String(row.scopes_json)) }));
}
export function revokeAccessToken(db: Database.Database, id: string) {
  return (
    db
      .prepare(
        "UPDATE access_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL",
      )
      .run(formatShanghaiTime(), id).changes > 0
  );
}
