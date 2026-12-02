// CHE-552: rescore carries the off-list baseline's last-listed date; a listed baseline keeps "today's price" and no new fields.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const L = ["billing", "shipping", "refund"];
function setup(model) {
  const dir = mkdtempSync(join(tmpdir(), "cb-552-"));
  const guard = { schema: "clearbar.guard.v1", price_list: { date: "2026-11-30", count: 1 }, tasks: [], verdicts: [], retired: [], models: [{ id: "openai/gpt-6-luna", name: "luna", in: 0.1, out: 0.4 }], retired_models: [{ id: "x/gone-model", name: "Gone", in: 0.44, out: 2.2, last_listed: "2026-11-22" }] };
  writeFileSync(join(dir, "guard.json"), JSON.stringify(guard));
  writeFileSync(join(dir, "log.jsonl"), Array.from({ length: 60 }, (_, i) => JSON.stringify({ model, messages: [{ role: "user", content: `Ticket ${i} about ${L[i % 3]}` }, { role: "assistant", content: L[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } })).join("\n") + "\n");
  return dir;
}
const run = (dir, args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
const labelsFor = (dir) => {
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const decisions = Object.fromEntries(res.disagreements.map((d) => [d.row, { reference_right: true, right: [] }]));
  writeFileSync(join(dir, "labels.json"), JSON.stringify({ schema: "clearbar.labels.v1", decisions }));
  return res;
};

test("rescore of an off-list baseline run names the last-listed date (terminal, report, JSON)", () => {
  const dir = setup("x/gone-model");
  const r = run(dir, ["run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"]);
  assert.equal(r.status, 0, r.stderr);
  const res = labelsFor(dir);
  assert.equal(res.baseline_price_date, "2026-11-22");
  assert.match(res.baseline_price_note, /last listed price/);
  assert.match(res.cost_note, /retries included/);
  const s = run(dir, ["rescore", "--labels", "labels.json"]);
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stdout + s.stderr, /prices of [\d-]+ \(your current model x\/gone-model: last listed 2026-11-22/);
  assert.match(readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8"), /last listed 2026-11-22/);
  const lab = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  assert.equal(lab.baseline_price_date, "2026-11-22");
  assert.match(lab.baseline_price_note, /last listed 2026-11-22/);
  assert.match(lab.cost_note, /retries included/);
});

test("a listed baseline: unchanged wording, no baseline_price fields", () => {
  const dir = setup("openai/gpt-6-luna");
  const r = run(dir, ["run", "--logs", "log.jsonl", "--candidates", "auto", "--guard", "guard.json", "--fake"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /logged token usage at today's price/);
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(res.baseline_price_date, undefined);
  const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.doesNotMatch(html, /last listed/);
  assert.match(html, /logged token usage at today's price/);
});
