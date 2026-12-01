// M10 part 2: before any row has a decision, a log run claims agreement only. Its terminal, report and JSON carry
// mode "agreement" and never say a candidate is not worse, never name a switch, never price a saving on the bill.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { agreementResult, agreementLine } from "../src/agreement.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });

const FORBIDDEN = [/not worse/i, /switch to/i, /as good as/i, /\bnon[- ]inferior\b/i, /saving \$/i, /a month/i];

test("log mode, no decisions: terminal, report and JSON say agreement and never 'not worse' or a switch", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-agree-"));
  const r = cli(["run", "--logs", LOGS, "--candidates", "auto", "--bill", "500/mo", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  const report = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  const raw = readFileSync(join(dir, "clearbar-result.json"), "utf8");
  const json = JSON.parse(raw);

  assert.match(r.stdout, /MODE: agreement\./);
  assert.match(report, /Mode: agreement\./);
  assert.equal(json.mode, "agreement");
  assert.equal(json.verdict.kind, "agreement");

  for (const [name, text] of [["terminal", r.stdout], ["report", report], ["json", raw]]) {
    for (const re of FORBIDDEN) assert.doesNotMatch(text, re, `${name} must not match ${re}`);
  }
  assert.ok(json.models.every((m) => m.paired === null), "no paired non-inferiority result before decisions");
  assert.deepEqual(json.payback, []);
  assert.equal(json.clearbar.bill, undefined, "no bill saving in agreement mode");

  // the line, in all three outputs
  const line = agreementLine(json.models.find((m) => m.model === json.verdict.model).agreement);
  assert.equal(json.verdict.line, line);
  assert.match(line, /^Agrees with your current model on \d+ of 200 rows \(paired, 95% lower bound \d+\.\d%\); (here are the \d+ rows where they differ|here is the 1 row where they differ|they differ on none)\.$/);
  assert.ok(r.stdout.includes(line));
  assert.ok(report.includes(line));
  assert.match(r.stdout, new RegExp(`This is not a switch verdict yet\\. (\\d+ decisions? settles? ${json.verdict.model.replace(/[./]/g, "\\$&")}\\.|\\S+ differs on no row)`));
  assert.equal(json.decisions_lead, json.verdict.model, "the decisions settle the lead");
  assert.match(r.stdout, /clearbar rescore --labels clearbar-labels\.json/);

  // one disagreement entry per row, all candidates side by side; the count matches decisions_needed
  assert.equal(json.disagreements.length, json.decisions_needed + json.decisions_optional);
  assert.equal(new Set(json.disagreements.map((d) => d.row)).size, json.disagreements.length);
  const cands = json.models.filter((m) => !m.is_baseline);
  for (const d of json.disagreements) {
    assert.equal(d.answers.length, cands.length);
    assert.ok(d.answers.some((a) => !a.agrees));
    assert.ok(d.reference && d.input);
  }
  const union = new Set(cands.flatMap((m) => json.failed_rows[m.model] || []));
  assert.equal(json.disagreements.length, union.size);
});

test("agreementResult: the lead is the cheapest candidate at the bar; under the bar, the closest; a row differs once", () => {
  const rows = [1, 2, 3, 4].map((i) => ({ id: String(i), input: "q" + i, reference: "a", messages: [{ role: "user", content: "q" + i }] }));
  const ok = { a: [1, 1, 1, 1], b: [1, 1, 1, 0], c: [0, 1, 0, 1] };
  const m = (model, cost, s) => ({ model, is_baseline: false, cells: 4, successes: s, pass_rate: s / 4, wilson_lo: 0.1, wilson_hi: 0.9, cost_total: cost, attempts_per_task: 1 });
  const result = {
    baseline: "base", threshold: 0.75,
    models: [{ model: "base", is_baseline: true, cells: 4, successes: 4, cost_total: 0.04 }, m("a", 0.03, 4), m("b", 0.01, 3), m("c", 0.001, 2)],
    failed_rows: { a: [], b: ["4"], c: ["1", "3"] },
  };
  const cell = (model, row) => (model in ok ? { success: !!ok[model][Number(row.id) - 1], outcome: "wrong", output: "x" } : null);
  const a = agreementResult(result, { rows, cell });
  assert.equal(a.verdict.model, "b", "b is the cheapest at the 75% bar; c is cheaper but under it");
  assert.equal(a.verdict.meets_bar, true);
  assert.deepEqual(a.disagreements.map((d) => d.row), ["1", "3", "4"]);
  // M10 part 4: only rows where a candidate in the running (a, b: at the bar) differs need a decision; c is under it
  assert.deepEqual(a.disagreements.filter((d) => d.required).map((d) => d.row), ["4"]);
  assert.equal(a.decisions_needed, 1);
  assert.equal(a.decisions_optional, 2);

  const under = agreementResult({ ...result, threshold: 1.01 }, { rows, cell });
  assert.equal(under.verdict.model, "a", "nobody meets the bar: the most agreeing candidate");
  assert.equal(under.verdict.meets_bar, false);
});
