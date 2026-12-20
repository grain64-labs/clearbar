// --fake reads the public OpenRouter model list (no key), so the ids the site hands out run simulated,
// labelled with the date the prices were read. Offline it names its limit in one exact line.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const EX = resolve(here, "../examples");
const model = (id, p, c, created) => ({ id, name: id, created, context_length: 128000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: String(p / 1e6), completion: String(c / 1e6) } });
// A stand-in for the public list: ids from the site's commands that the demo verdicts do not hold.
const LIST = [
  model("openai/gpt-6.1-sol-pro", 30, 120, 1790000000),
  model("openai/gpt-6.1-sol", 2.5, 10, 1780000000),
  model("qwen/qwen4-max", 1.2, 6, 1795000000),
  model("google/gemini-3.5-flash-lite", 0.1, 0.4, 1785000000),
];

function startList() {
  let auth = null;
  const server = createServer((req, res) => {
    auth = req.headers.authorization || auth;
    if (req.method === "GET" && req.url === "/api/v1/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: LIST })); }
    res.writeHead(500); res.end("{}"); // --fake must make no chat call
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, auth: () => auth, base: `http://127.0.0.1:${server.address().port}/api/v1` })));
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
const ARGS = (baseline, cands) => ["run", "--data", join(EX, "pairs.csv"), "--prompt", join(EX, "prompt.txt"), "--baseline", baseline, "--candidates", cands, "--bar", "0.7", "--fake"];

test("--fake simulates ids from the public list (the guard and newcomer commands), priced today, with no key", async () => {
  const { server, auth, base } = await startList();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-fl-"));
    const r = await runCli(ARGS("openai/gpt-6.1-sol-pro", "qwen/qwen4-max,google/gemini-3.5-flash-lite"), dir, { CLEARBAR_OPENROUTER_BASE: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SIMULATED RUN/);
    assert.equal(auth(), null, "the list GET sends no key");
    const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
    assert.deepEqual(res.models.map((m) => m.model).sort(), ["google/gemini-3.5-flash-lite", "openai/gpt-6.1-sol-pro", "qwen/qwen4-max"]);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal(res.price_snapshot_at.slice(0, 10), today);
    assert.match(r.stdout, new RegExp(`prices of ${today}`));
  } finally { server.close(); }
});

test("--fake offline: the demo's 10 models at their stored date, and one exact line for any other id", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-fo-"));
  const bad = await runCli(ARGS("openai/gpt-6.1-sol-pro", "auto"), dir, { CLEARBAR_FAKE_OFFLINE: "1" });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--fake knows only the demo's 10 models; with a key this id runs/);
  const ok = await runCli(ARGS("openai/gpt-6.1-sol", "mistralai/mistral-small-2603"), dir, { CLEARBAR_FAKE_OFFLINE: "1" });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /prices of 2026-11-05/);
});
