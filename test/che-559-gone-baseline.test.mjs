// CHE-559 part 0 (open finding from CHE-552/555): a labelled verdict must never say "keep <model>" for a baseline that
// has left the OpenRouter list. It says the model is gone and names the cheapest candidate that passes instead.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { summarize, terminal } from "../src/verdict.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (dir, ...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: dir, env, encoding: "utf8", timeout: 60000 });

test("off-list baseline that is cheaper than every candidate: the labelled verdict names the gone model and the cheapest passing candidate, never keep", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-559-"));
  // The gone model's last listed price is tiny, so no candidate is cheaper: before the fix this printed "VERDICT: keep x/gone-model".
  const guard = { schema: "clearbar.guard.v1", price_list: { date: "2026-11-30", count: 2 }, tasks: [], verdicts: [], retired: [], models: [{ id: "openai/gpt-6-luna", name: "luna", in: 0.1, out: 0.4 }], retired_models: [{ id: "x/gone-model", name: "Gone", in: 0.0001, out: 0.0001, last_listed: "2026-11-22" }] };
  writeFileSync(join(dir, "guard.json"), JSON.stringify(guard));
  const L = ["billing", "shipping", "refund"];
  writeFileSync(join(dir, "log.jsonl"), Array.from({ length: 120 }, (_, i) => JSON.stringify({ model: "x/gone-model", messages: [{ role: "user", content: `Ticket ${i} about ${L[i % 3]}` }, { role: "assistant", content: L[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } })).join("\n") + "\n");
  let r = cli(dir, "run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake");
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const decisions = Object.fromEntries(result.disagreements.map((d) => [d.row, { reference_right: true, right: [] }]));
  writeFileSync(join(dir, "labels.json"), JSON.stringify({ schema: "clearbar.labels.v1", decisions }));
  r = cli(dir, "rescore", "--labels", "labels.json");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /VERDICT: keep/);
  assert.match(r.stdout, /VERDICT: x\/gone-model is no longer on the OpenRouter list, so keeping it is not an option\./);
  assert.match(r.stdout, /Cheapest candidate that passes: openai\/gpt-6-luna/);
  assert.match(r.stdout, /last listed price \(2026-11-22\), which is no longer on offer/);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  assert.equal(json.clearbar.baseline_gone.model, "x/gone-model");
  assert.equal(json.clearbar.baseline_gone.cheapest_passing, "openai/gpt-6-luna");
  const page = readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8");
  assert.doesNotMatch(page, /<h2>Keep/);
  assert.match(page, /is no longer on the OpenRouter list<\/h2>/);
});

const m = (model, o) => ({ model, is_baseline: false, successes: 90, cells: 100, pass_rate: 0.9, wilson_lo: 0.83, wilson_hi: 0.94, cost_per_success: 0.001, attempts_per_task: 1, paired: { n: 100, b: 3, c: 1, p: 0.3, margin: 0.05, non_inferior: false }, ...o });
const base = (o = {}) => ({ title: "t", dataset: { rows: 100 }, threshold: 0.9, margin: 0.05, retries: 2, baseline: "x/gone", price_snapshot_at: "2026-12-01", ran_at: "2026-12-01", run_cost_usd: 0, verdict: { kind: "keep" }, models: [m("x/gone", { is_baseline: true, paired: null, cost_per_success: 0.0001 })], ...o });

test("gone baseline: a passing candidate not shown as good is named with that caveat; none at the bar says so", () => {
  const r1 = base(); r1.baseline_price_source = "last_listed"; r1.models.push(m("a/cheap", { cost_per_success: 0.002 }), m("a/dear", { cost_per_success: 0.004, paired: { n: 100, b: 1, c: 1, p: 0.01, margin: 0.05, non_inferior: true } }));
  let t = terminal(r1, summarize(r1));
  assert.match(t, /Cheapest candidate that passes: a\/dear/, "the one shown as good comes first");
  r1.models[2].paired.non_inferior = false;
  t = terminal(r1, summarize(r1));
  assert.match(t, /Cheapest candidate that passes: a\/cheap/);
  assert.match(t, /It is not shown to be as good as x\/gone/);
  const r2 = base(); r2.baseline_price_source = "last_listed"; r2.models.push(m("a/weak", { pass_rate: 0.5 }));
  t = terminal(r2, summarize(r2));
  assert.match(t, /No candidate reached your bar of 90\.0%/);
  const r3 = base(); // listed baseline: keep stays keep
  assert.match(terminal(r3, summarize(r3)), /VERDICT: keep x\/gone\./);
});
