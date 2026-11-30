// The key: a canary value goes in through OPENROUTER_API_KEY, the CLI talks to a local stand-in for
// OpenRouter, and the test checks the key reached the Authorization header and nowhere else:
// no file the run wrote, no line of stdout or stderr, no report.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeModels, fakeCall } from "../src/fake.mjs";
import { loadData } from "../src/importers.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const EX = resolve(here, "../examples");
const CANARY = "sk-or-v1-CANARY-" + "7f3a9c" + "e2b14d5068aa91";

function startServer({ deny = false } = {}) {
  const models = fakeModels();
  const { rows } = loadData(join(EX, "pairs.csv"), readFileSync(join(EX, "prompt.txt"), "utf8"));
  const byInput = new Map(rows.map((r) => [String(r.input), r]));
  const tries = new Map();
  const seen = { auth: [], chats: 0 };
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (code, obj) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.method === "GET" && req.url === "/api/v1/models") return send(200, { data: models });
      if (req.method === "POST" && req.url === "/api/v1/chat/completions") {
        seen.chats++;
        seen.auth.push(req.headers.authorization);
        // a provider that echoes the key back in its error must not leak it through the CLI
        if (deny) return send(401, { error: { message: "Invalid key " + CANARY } });
        const { model, messages } = JSON.parse(body);
        const row = byInput.get(messages[messages.length - 1].content);
        const k = model + "|" + row.id;
        const attempt = tries.get(k) || 0;
        tries.set(k, attempt + 1);
        const r = fakeCall({ models, model, row, messages, attempt });
        return send(200, { choices: [{ message: { content: r.text }, finish_reason: "stop" }], usage: r.usage });
      }
      send(404, { error: { message: "not found" } });
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, seen, base: `http://127.0.0.1:${server.address().port}/api/v1` })));
}

function runCli(args, cwd, env) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, ...env } });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (status) => ok({ status, stdout, stderr }));
  });
}

function filesUnder(dir) {
  const out = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...filesUnder(p));
    else out.push(p);
  }
  return out;
}

const ARGS = ["run", "--data", join(EX, "pairs.csv"), "--prompt", join(EX, "prompt.txt"), "--baseline", "openai/gpt-6.1-sol", "--candidates", "mistralai/mistral-small-2603", "--volume", "10000/mo"];

test("canary key: in the Authorization header of every call, in no file, stdout, stderr or report", async () => {
  const { server, seen, base } = await startServer();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-canary-"));
    const r = await runCli(ARGS, dir, { OPENROUTER_API_KEY: CANARY, CLEARBAR_OPENROUTER_BASE: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /VERDICT: /);
    assert.ok(seen.chats >= 200, `expected at least 200 calls, saw ${seen.chats}`);
    assert.ok(seen.auth.every((a) => a === "Bearer " + CANARY), "every call carries the key");
    assert.ok(!r.stdout.includes(CANARY) && !r.stderr.includes(CANARY), "the key is printed nowhere");
    const files = filesUnder(dir);
    assert.ok(files.some((f) => f.endsWith("clearbar-report.html")) && files.some((f) => f.endsWith("cells.jsonl")));
    for (const f of files) assert.ok(!readFileSync(f, "utf8").includes(CANARY), `the key is in ${f}`);
  } finally {
    server.close();
  }
});

test("canary key: an error body that echoes the key does not leak it", async () => {
  const { server, base } = await startServer({ deny: true });
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-canary401-"));
    const r = await runCli(ARGS, dir, { OPENROUTER_API_KEY: CANARY, CLEARBAR_OPENROUTER_BASE: base });
    assert.notEqual(r.status, 0);
    assert.ok(!r.stdout.includes(CANARY) && !r.stderr.includes(CANARY), "the key is printed nowhere");
    for (const f of filesUnder(dir)) assert.ok(!readFileSync(f, "utf8").includes(CANARY), `the key is in ${f}`);
  } finally {
    server.close();
  }
});

test("the base override only points at this machine", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-base-"));
  const r = await runCli(ARGS, dir, { OPENROUTER_API_KEY: CANARY, CLEARBAR_OPENROUTER_BASE: "https://example.com/api/v1" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /may only point at 127\.0\.0\.1 or localhost/);
  assert.ok(!r.stderr.includes(CANARY));
});
