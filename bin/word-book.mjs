#!/usr/bin/env node
const [command, ...args] = process.argv.slice(2);
const baseUrl = (process.env.WORD_BOOK_URL ?? "http://127.0.0.1:3000").replace(/\/$/, "");
const apiKey = process.env.WORD_BOOK_API_KEY;
const headers = { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) };
const usage = `Word Book CLI

word-book add <original> [translation] [language] [us-phonetic] [uk-phonetic]
word-book lookup <id>
word-book weak
word-book review
word-book export [generic-json|generic-csv|baicizhan-text]

Set WORD_BOOK_URL and WORD_BOOK_API_KEY to target a remote service.`;

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}/api/v1${path}`, { headers, ...options });
  const body = response.headers.get("content-type")?.includes("json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(typeof body === "string" ? body : body.error);
  return body;
}
function print(value) { process.stdout.write(`${typeof value === "string" ? value : JSON.stringify(value, null, 2)}\n`); }

try {
  if (command === "add") {
    const [original, translation, language, phoneticUs, phoneticUk] = args;
    if (!original) throw new Error("original is required\n\n" + usage);
    print(await request("/words", { method: "POST", body: JSON.stringify({ original, translation, language, phoneticUs, phoneticUk, source: "cli" }) }));
  } else if (command === "lookup") {
    if (!args[0]) throw new Error("word id is required\n\n" + usage);
    print(await request(`/words/${args[0]}/events`, { method: "POST", body: JSON.stringify({ type: "lookup", source: "cli" }) }));
  } else if (command === "weak") print(await request("/words?status=weak&sort=weakness"));
  else if (command === "review") print(await request("/reviews/due"));
  else if (command === "export") print(await request("/exports", { method: "POST", body: JSON.stringify({ adapter: args[0] ?? "generic-json" }) }));
  else { print(usage); process.exitCode = command ? 1 : 0; }
} catch (error) { process.stderr.write(`word-book: ${error.message}\n`); process.exitCode = 1; }
