// CHE-538 item 1: the documented "try it" pair, `run --logs --example --fake` then `rescore --example`, works from an
// empty folder even when the live OpenRouter list differs from the models the bundled decisions name.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXAMPLE_LOGS_CANDIDATES } from "../src/run.mjs";

const BIN = fileURLToPath(new URL("../bin/clearbar.mjs", import.meta.url));
const model = (id, p, c) => ({ id, name: id, created: 1790000000, context_length: 128000, architecture: { input_modalities: ["text"], output_modalities: ["text"] }, pricing: { prompt: String(p / 1e6), completion: String(c / 1e6) } });
// Today's list moved: two cheaper models the bundled decisions never saw, and two of the example's set gone.
const LIST = [
  model("openai/gpt-6.1-terra", 1.25, 5),
  model("deepseek/deepseek-v4.1-flash", 0.1, 0.3),
  model("anthropic/claude-haiku-5.5", 0.8, 4),
  model("openai/gpt-6-luna", 0.15, 0.6),
  model("mistralai/mistral-small-2603", 0.1, 0.3),
  model("z-ai/glm-5.3-flash", 0.05, 0.2),
  model("qwen/qwen3.5-plus", 0.3, 1.2),
];

function startList() {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/api/v1/models") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ data: LIST })); }
    res.writeHead(500); res.end("{}");
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, base: `http://127.0.0.1:${server.address().port}/api/v1` })));
}
function cli(args, cwd, env) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, ...env } });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (status) => ok({ status, stdout, stderr }));
  });
}
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), "cb-pair-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test("run --logs --example --fake then rescore --example, live list differs: fixed set, labelled verdict", async (t) => {
  const { server, base } = await startList();
  t.after(() => server.close());
  const dir = temp(t);
  const env = { CLEARBAR_OPENROUTER_BASE: base };
  const a = await cli(["run", "--logs", "--example", "--fake"], dir, env);
  assert.equal(a.status, 0, a.stderr);
  assert.match(a.stderr, /the example's fixed 6 candidates at their stored prices/);
  for (const m of EXAMPLE_LOGS_CANDIDATES) assert.ok(a.stderr.includes(m), "runs " + m);
  assert.ok(!a.stderr.includes("glm-5.3-flash") && !a.stderr.includes("qwen3.5-plus"), "today's auto pick is not used");
  assert.match(a.stdout, /prices of 2026-\d\d-\d\d/, "the stored price date, not null");
  assert.match(a.stdout, /AGREEMENT/);
  const b = await cli(["rescore", "--example"], dir, env);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stdout, /MODE: labelled/);
  assert.ok(!/skipped:/.test(b.stderr), "every decision names a model of the run");
});

test("rescore --example in an empty folder says to run the example first", async (t) => {
  const dir = temp(t);
  const r = await cli(["rescore", "--example"], dir, { CLEARBAR_FAKE_OFFLINE: "1" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /run first {2}clearbar run --logs --example --fake/);
});

test("a named --candidates on the example keeps the live list, and rescore skips decisions for models it did not run", async (t) => {
  const { server, base } = await startList();
  t.after(() => server.close());
  const dir = temp(t);
  const env = { CLEARBAR_OPENROUTER_BASE: base };
  const a = await cli(["run", "--logs", "--example", "--fake", "--candidates", "deepseek/deepseek-v4.1-flash,openai/gpt-6-luna"], dir, env);
  assert.equal(a.status, 0, a.stderr);
  assert.ok(!a.stderr.includes("fixed 6 candidates"));
  const b = await cli(["rescore", "--example"], dir, env);
  assert.equal(b.status, 0, b.stderr);
  assert.match(b.stderr, /models this run did not try, skipped: .*meta-llama\/llama-4-maverick/);
  assert.match(b.stdout, /MODE: labelled/);
});
