// M10 part 5: Langfuse observations and Helicone exports read as the same logged rows; what cannot be read is counted.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { loadLogs, readRecord } from "../src/logs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ex = (f) => resolve(here, "../examples", f);
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };

const base = loadLogs(ex("logs-200.jsonl")).rows.slice(0, 60);
const same = (rows) => rows.map((r) => [r.messages, r.reference, r.ref_usage]);

test("a Langfuse observations export reads as the same 60 rows; span, error, tool call and string input are counted", () => {
  const d = loadLogs(ex("langfuse-observations.jsonl"));
  assert.equal(d.format, "langfuse-observations");
  assert.deepEqual(same(d.rows), same(base));
  assert.deepEqual(d.models, { "gpt-6.1-terra": 60 });
  assert.deepEqual(d.skipped, { not_generation: 1, error: 1, tool_call: 1, string_input: 1 });
});

test("a Helicone export (--include-body) reads as the same 60 rows; an error and a body-less row are counted", () => {
  const d = loadLogs(ex("helicone-export.jsonl"));
  assert.equal(d.format, "helicone-requests");
  assert.deepEqual(same(d.rows), same(base));
  assert.deepEqual(d.skipped, { error: 1, no_body: 1 });
  assert.equal(d.rows[0].ref_ms >= 600, true);
});

test("Langfuse camelCase (API v2) and object input/output read too; output as plain string is the reply", () => {
  const msgs = [{ role: "user", content: "Where is my card?" }];
  const r = readRecord({ id: "o1", traceId: "t1", type: "GENERATION", model: "gpt-x", input: { messages: msgs }, output: "card_arrival", usageDetails: { input: 7, output: 2 } });
  assert.equal(r.reply, "card_arrival");
  assert.deepEqual(r.messages, msgs);
  assert.deepEqual(r.usage, { prompt_tokens: 7, completion_tokens: 2 });
  assert.equal(r.model, "gpt-x");
  const c = readRecord({ id: "o2", trace_id: "t1", type: "GENERATION", input: JSON.stringify(msgs), output: JSON.stringify({ choices: [{ message: { role: "assistant", content: "x" } }] }) });
  assert.equal(c.reply, "x");
  assert.equal(readRecord({ id: "o3", trace_id: "t", type: "GENERATION", input: JSON.stringify(msgs), output: JSON.stringify({ foo: 1 }) }).skip, "shape");
});

test("Helicone bodies in an unknown shape are refused as shape, not guessed", () => {
  assert.equal(readRecord({ request_id: "r", response_status: 200, request_body: { prompt: "hi" }, response_body: { text: "x" } }).skip, "shape");
});

test("CSV, Parquet and gzip exports are refused with the line to re-export", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-src-"));
  for (const [f, re] of [["h.csv", /--format jsonl --include-body/], ["o.parquet", /JSONL/], ["o.jsonl.gz", /unzip it first/]]) {
    writeFileSync(join(dir, f), "x");
    assert.throws(() => loadLogs(join(dir, f)), re);
  }
});

test("run --logs on the Helicone export gives an agreement result with nothing labelled", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-src-"));
  const r = spawnSync(process.execPath, [BIN, "run", "--logs", ex("helicone-export.jsonl"), "--candidates", "auto", "--fake"], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /MODE: agreement/);
  assert.match(r.stdout + r.stderr, /1 Helicone rows exported without bodies/);
  assert.doesNotMatch(r.stdout, /not worse/i);
});
