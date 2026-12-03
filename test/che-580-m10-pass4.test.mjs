// CHE-580 (M10 pass 4): usage read from every Langfuse/Helicone shape and said when estimated (item 1); a row the buyer
// marked wrong never shows the rejected answer as EXPECTED (item 2); a logged baseline has no "0 / 0 ms" latency (item 3).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecord, usageOf, usageLine } from "../src/logs.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");

const msgs = [{ role: "system", content: "Route the ticket." }, { role: "user", content: "Sync fails with error 502" }];
const lf = (extra) => ({ id: "o1", type: "GENERATION", traceId: "t1", model: "gpt-5-2025-08-07", input: msgs, output: { role: "assistant", content: "bug" }, ...extra });

test("item 1: every Langfuse usage shape reads the same tokens", () => {
  const shapes = {
    usageDetails: lf({ usageDetails: { input: 48, output: 180 } }),
    usage_details: lf({ usage_details: JSON.stringify({ input: 48, output: 180 }) }),
    "v2 inputUsage/outputUsage": lf({ inputUsage: 48, outputUsage: 180, totalUsage: 228 }),
    "older usage {input, output, unit}": lf({ usage: { input: 48, output: 180, unit: "TOKENS" } }),
    "promptTokens/completionTokens": lf({ promptTokens: 48, completionTokens: 180, totalTokens: 228 }),
  };
  for (const [name, o] of Object.entries(shapes)) {
    const r = readRecord(o);
    assert.equal(r.source, "langfuse", name);
    assert.deepEqual(r.usage, { prompt_tokens: 48, completion_tokens: 180 }, name);
  }
});

test("item 1: Langfuse breakdown keys (reasoning, cached) count, and are not added twice when the total already holds them", () => {
  assert.deepEqual(usageOf({ input: 40, input_cached_tokens: 8, output: 30, output_reasoning_tokens: 150 }), { prompt_tokens: 48, completion_tokens: 180 });
  assert.deepEqual(usageOf({ input: 40, input_cached_tokens: 8, output: 30, output_reasoning_tokens: 150, total: 228 }), { prompt_tokens: 48, completion_tokens: 180 });
  assert.deepEqual(usageOf({ input: 48, output: 180, output_reasoning_tokens: 150, total: 228 }), { prompt_tokens: 48, completion_tokens: 180 });
  assert.equal(usageOf({ input: 0, output: 0 }), null, "0/0 is a placeholder, not usage");
  assert.deepEqual(usageOf({ input_tokens: 48, output_tokens: 180 }), { prompt_tokens: 48, completion_tokens: 180 });
});

test("item 1: Helicone reads its columns, else the response body's usage", () => {
  const base = { request_id: "h1", model: "gpt-5", response_status: 200, request_body: { messages: msgs }, response_body: { model: "gpt-5", choices: [{ message: { role: "assistant", content: "bug" } }], usage: { prompt_tokens: 48, completion_tokens: 180 } } };
  assert.deepEqual(readRecord({ ...base, prompt_tokens: 50, completion_tokens: 200 }).usage, { prompt_tokens: 50, completion_tokens: 200 });
  assert.deepEqual(readRecord(base).usage, { prompt_tokens: 48, completion_tokens: 180 });
  assert.deepEqual(readRecord({ ...base, prompt_tokens: null, completion_tokens: null }).usage, { prompt_tokens: 48, completion_tokens: 180 });
});

test("item 1: the run says how many rows had usage, and that an estimate is a floor", () => {
  assert.equal(usageLine([{ ref_usage: {} }, { ref_usage: {} }]), "usage read from the log on 2 of 2 rows.");
  assert.equal(usageLine([{ ref_usage: {} }, { ref_usage: null }]), "usage read from the log on 1 of 2 rows; 1 row estimated from text length: reasoning tokens are not visible, so your current model's cost is a floor.");
  const root = mkdtempSync(join(tmpdir(), "cb-580-"));
  const file = join(root, "lf.jsonl");
  const lines = [];
  for (let i = 0; i < 60; i++) lines.push(JSON.stringify(lf({ id: "o" + i, model: "openai/gpt-6.1-terra", input: [msgs[0], { role: "user", content: "ticket " + i }], output: "bug", ...(i < 40 ? { inputUsage: 48, outputUsage: 180 } : {}) })));
  writeFileSync(file, lines.join("\n") + "\n");
  const r = spawnSync(process.execPath, [BIN, "run", "--logs", file, "--candidates", "auto", "--fake"], { cwd: root, env: { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1" }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /usage read from the log on 40 of 60 rows; 20 rows estimated from text length: reasoning tokens are not visible, so your current model's cost is a floor\./);
  assert.doesNotMatch(r.stderr, /where the log has no usage/);
  assert.match(r.stderr, /its cost is the logged token usage at today's price\)\./); // no stray brace (v25 printed "price})")
  const result = JSON.parse(readFileSync(join(root, "clearbar-result.json"), "utf8"));
  assert.equal(result.clearbar.logs.usage_read, 40);
  assert.match(readFileSync(join(root, "clearbar-report.html"), "utf8"), /Baseline cost: Usage read from the log on 40 of 60 rows; 20 rows estimated/);
});

function labelled({ noLatency = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "cb-580-"));
  let logs = LOGS;
  if (noLatency) {
    logs = join(root, "no-latency.jsonl");
    writeFileSync(logs, readFileSync(LOGS, "utf8").split("\n").filter(Boolean).map((l) => { const o = JSON.parse(l); delete o.latency_ms; return JSON.stringify(o); }).join("\n") + "\n");
  }
  const dir = join(root, "run"), dl = join(root, "Downloads");
  mkdirSync(dir); mkdirSync(dl);
  const env = { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_DOWNLOADS: dl };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
  const r = cli("run", "--logs", logs, "--candidates", "auto", "--fake");
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const lead = result.decisions_lead || result.verdict.model;
  const req = result.disagreements.filter((d) => d.required);
  // first required row: the logged answer is wrong and nothing is ticked; the others: the lead is right
  const decisions = Object.fromEntries(req.map((d, i) => [d.row, { reference_right: false, right: i === 0 ? [] : [lead] }]));
  writeFileSync(join(dir, "clearbar-labels.json"), JSON.stringify({ schema: "clearbar.labels.v1", run: result.ran_at, decisions }));
  const s = cli("rescore", "--labels", "clearbar-labels.json");
  assert.equal(s.status, 0, s.stderr);
  const out = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  return { dir, result, lead, req, out, html: readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8"), stdout: s.stdout };
}

test("item 2: a flipped row shows what was expected, never the answer the buyer rejected", () => {
  const { result, lead, req, out, html } = labelled();
  const none = req[0], ticked = req[1];
  const base = out.failures[result.baseline];
  const f0 = base.find((f) => f.row === none.row);
  assert.ok(f0, "the baseline fails the row marked wrong");
  const logged = result.rescore.rows.find((r) => r.id === none.row).expected;
  assert.equal(f0.expected, `not "${logged}" (you marked the logged answer wrong)`);
  assert.equal(f0.reason, "marked wrong by you");
  assert.doesNotMatch(f0.reason, /equals .* failed/);
  if (ticked) {
    const f1 = base.find((f) => f.row === ticked.row);
    const leadAnswer = ticked.answers.find((a) => a.model === lead);
    assert.ok(f1 && leadAnswer);
    assert.equal(f1.expected, String(result.rescore.cells.find((c) => c.rowId === ticked.row && c.model === lead).output));
    assert.notEqual(f1.expected, result.rescore.rows.find((r) => r.id === ticked.row).expected);
  }
  assert.match(html, /you marked the logged answer wrong/);
  assert.match(html, /marked wrong by you/);
});

test("item 3: the logged baseline's latency reads 'logged, not measured', in the report and the JSON", () => {
  const { result, out, html, stdout } = labelled({ noLatency: true });
  const b = out.models.find((m) => m.model === result.baseline);
  assert.equal(b.latency_p50_ms, null);
  assert.equal(b.latency_p95_ms, null);
  assert.equal(b.latency_source, "not_measured");
  assert.match(html, /\(baseline\)[\s\S]*?logged, not measured/);
  assert.doesNotMatch(html, />0 \/ 0 ms</);
  for (const m of out.models.filter((m) => !m.is_baseline)) assert.ok(m.latency_p50_ms > 0, m.model);
  assert.doesNotMatch(stdout, /0 \/ 0 ms/);
});

test("item 3: a latency the log carries is shown as the log's", () => {
  const { result, out, html } = labelled();
  const b = out.models.find((m) => m.model === result.baseline);
  assert.ok(b.latency_p50_ms > 0);
  assert.equal(b.latency_source, "logged");
  assert.match(html, /\(baseline\)[\s\S]*?ms<br><span class="meta">from the log<\/span>/);
});

// Item 5: the README's Action snippets pin this release's own tag, the same VERSION the CLI and the site use.
import { readFileSync as readPin } from "node:fs";
import { VERSION as PIN } from "../src/version.mjs";
test("README pins every grain64-labs/clearbar Action to this release's tag (CHE-580 item 5)", () => {
  const readme = readPin(new URL("../README.md", import.meta.url), "utf8");
  const pins = [...readme.matchAll(/grain64-labs\/clearbar(?:\/switch)?@(v\d+)/g)].map((m) => m[1]);
  assert.ok(pins.length >= 2, "README shows both Action snippets");
  assert.deepEqual([...new Set(pins)], [PIN]);
});
