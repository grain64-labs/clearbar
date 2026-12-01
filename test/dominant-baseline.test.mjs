// M10 pass 1 item 5 (CHE-544): a log with one dominant model picks it as the baseline; the announced call count
// matches the progress count; the labelled table says "not shown to match".
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
const LABELS = ["billing", "shipping", "refund", "account", "other"];

function log(dir, counts) {
  const lines = [];
  for (const [model, n] of counts) for (let i = 0; i < n; i++) {
    const label = LABELS[i % 5];
    lines.push(JSON.stringify({ model, messages: [{ role: "system", content: "Answer with one label: billing, shipping, refund, account, other." }, { role: "user", content: `Ticket ${model} ${i}: about my ${label}` }, { role: "assistant", content: label }], usage: { prompt_tokens: 30, completion_tokens: 2 } }));
  }
  writeFileSync(join(dir, "log.jsonl"), lines.join("\n") + "\n");
}

test("one model behind most calls: it is the baseline, the others are skipped and counted", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-dom-"));
  log(dir, [["openai/gpt-6.1-terra", 60], ["openai/gpt-6-luna", 1]]);
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "anthropic/claude-haiku-5.5", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stderr.includes("baseline openai/gpt-6.1-terra (60 of 61 calls; --baseline to choose another)"), r.stderr);
  assert.match(r.stderr, /skipped 1 logged call/);
  const announced = /= (\d+) calls/.exec(r.stderr);
  assert.equal(announced[1], "60");
  for (const m of r.stderr.matchAll(/(\d+)\/(\d+) answers done/g)) assert.equal(m[2], "60", r.stderr);
  assert.match(r.stderr, /60\/60 answers done/);
});

test("a close split still asks for --baseline", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-split-"));
  log(dir, [["openai/gpt-6.1-terra", 30], ["openai/gpt-6-luna", 30]]);
  const r = cli(["run", "--logs", "log.jsonl", "--candidates", "anthropic/claude-haiku-5.5", "--fake"], dir);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Add --baseline/);
});

test("labelled table: a candidate not shown within the margin reads 'not shown to match'", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-demo-"));
  const r = cli(["demo"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not shown to match \(lost \d+, won \d+\)/);
  assert.doesNotMatch(r.stdout, /not shown \(lost/);
});
