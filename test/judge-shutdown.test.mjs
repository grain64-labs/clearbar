// M10 pass 1 item 3 (CHE-544): when the logged model has a shutdown date in the guard data, the default free-text
// judge is the vendor replacement, so a run after the date still grades its free-text rows.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultJudge } from "../src/logs-judge.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });

const BASE = "openai/gpt-6.1-terra", REPL = "openai/gpt-6.1-sol";
const guard = (date) => ({ schema: "clearbar.guard.v1", models: [{ id: BASE, name: "Terra", exp: date, shutdown: date, replacement: "gpt-6.1-sol", replacement_id: REPL }], verdicts: [], tasks: [], price_list: { date: "2026-11-30" } });

test("defaultJudge: a shutdown date with a listed replacement moves the judge; otherwise the logged model judges", () => {
  const ids = new Set([BASE, REPL]);
  assert.deepEqual(defaultJudge(BASE, guard("2026-01-01"), ids), { model: REPL, why: `${BASE} shuts down 2026-01-01` });
  assert.deepEqual(defaultJudge(BASE, null, ids), { model: BASE, why: null });
  assert.deepEqual(defaultJudge(BASE, { models: [{ id: BASE }] }, ids), { model: BASE, why: null }, "no date: unchanged");
  assert.deepEqual(defaultJudge(BASE, guard("2026-01-01"), new Set([BASE])), { model: BASE, why: null }, "replacement not on the list: unchanged");
});

function textLog(dir, n = 60) {
  const lines = [];
  for (let i = 0; i < n; i++) {
    const reply = `Thanks for writing about order ${1000 + i}. It left our warehouse on day ${i % 7 + 1} and should reach you within ${3 + (i % 4)} working days; you can track it in the app under Orders.`;
    lines.push(JSON.stringify({ model: BASE, messages: [{ role: "system", content: "Reply to the customer in two sentences." }, { role: "user", content: `Where is my order ${1000 + i}?` }, { role: "assistant", content: reply }], usage: { prompt_tokens: 30, completion_tokens: 40 } }));
  }
  writeFileSync(join(dir, "log.jsonl"), lines.join("\n") + "\n");
}

test("CLI: free-text log whose model shut down (past date in a saved guard file): the replacement judges, and the run says why", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-judge-shut-"));
  textLog(dir);
  writeFileSync(join(dir, "guard.json"), JSON.stringify(guard("2026-01-01")));
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes(`judge: ${REPL} (${BASE} shuts down 2026-01-01)`), r.stderr);
  assert.doesNotMatch(r.stderr, new RegExp(`graded by ${BASE.replace(/[./]/g, "\\$&")}`));
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  if (json.judge) assert.equal(json.judge.model, REPL);
});

test("CLI: same log, no shutdown date known: the logged model stays the judge", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-judge-live-"));
  textLog(dir);
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /^judge: /m);
  assert.ok(existsSync(join(dir, "clearbar-result.json")));
});

// Found by the Builder (CHE-544): after the shutdown the logged model leaves the OpenRouter list; log mode never calls
// it, so the guard data's last price is enough and the run goes on.
const GONE = "openai/gpt-5";
const goneGuard = { schema: "clearbar.guard.v1", models: [{ id: GONE, name: "GPT-5", in: 1.25, out: 10, exp: "2026-01-01", shutdown: "2026-01-01", replacement: "gpt-6.1-sol", replacement_id: REPL }], verdicts: [], tasks: [], price_list: { date: "2026-11-30" } };

test("CLI: labelled log from a model no longer on the list: priced from the guard data, not refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-gone-"));
  const L = ["billing", "shipping", "refund"];
  const lines = Array.from({ length: 60 }, (_, i) => JSON.stringify({ model: "gpt-5-2025-08-07", messages: [{ role: "system", content: "One label: billing, shipping, refund." }, { role: "user", content: `Ticket ${i} about ${L[i % 3]}` }, { role: "assistant", content: L[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } }));
  writeFileSync(join(dir, "log.jsonl"), lines.join("\n") + "\n");
  writeFileSync(join(dir, "guard.json"), JSON.stringify(goneGuard));
  const refused = cli(["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.notEqual(refused.status, 0, "no guard data: still names --baseline");
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /openai\/gpt-5 is no longer on the OpenRouter list \(shutdown 2026-01-01\)\. It is not called/);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(json.baseline, GONE);
  assert.ok(JSON.stringify(json).includes("openai/gpt-6-luna"));
  const named = cli(["run", "--logs", "log.jsonl", "--candidates", GONE, "--guard", "guard.json", "--fake"], dir);
  assert.notEqual(named.status, 0, "a model off the list is never a candidate");
});

test("CLI: free-text log from a model no longer on the list: the replacement judges", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-gone-text-"));
  const lines = [];
  for (let i = 0; i < 60; i++) lines.push(JSON.stringify({ model: GONE, messages: [{ role: "user", content: `Where is my order ${1000 + i}?` }, { role: "assistant", content: `Order ${1000 + i} left our warehouse on day ${i % 7 + 1} and should reach you within ${3 + (i % 4)} working days.` }], usage: { prompt_tokens: 20, completion_tokens: 30 } }));
  writeFileSync(join(dir, "log.jsonl"), lines.join("\n") + "\n");
  writeFileSync(join(dir, "guard.json"), JSON.stringify(goneGuard));
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes(`judge: ${REPL} (${GONE} shuts down 2026-01-01)`), r.stderr);
});
