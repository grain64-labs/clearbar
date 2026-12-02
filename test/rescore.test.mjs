// M10 part 4: decisions on the rows where answers differed turn an agreement run into a labelled verdict.
// "Not worse" (a paired non-inferiority result, a switch) appears only once every required row has a decision.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { relabel, labelledResult } from "../src/rescore.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");
const LABELS = resolve(here, "../examples/logs-200.labels.json");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });

const cellOf = (model, rowId, success, extra = {}) => ({ model, rowId, success, outcome: success ? "pass" : "wrong", output: success ? "ref" : "other", reason: "", cost: 0.001, ms: 10, logged: model === "base", attempts: [{ cost: 0.001 }], ...extra });

test("relabel: decided rows follow the decision, undecided rows take your model as right", () => {
  const cells = [cellOf("base", "1", true), cellOf("cand", "1", false), cellOf("other", "1", true), cellOf("base", "2", true), cellOf("cand", "2", false), cellOf("cand", "3", false, { outcome: "invalid" })];
  const decisions = new Map([["1", { reference_right: false, right: ["cand"] }]]);
  const out = Object.fromEntries(relabel(cells, decisions, "base").map((c) => [`${c.model}:${c.rowId}`, c.success]));
  assert.deepEqual(out, {
    "base:1": false, // flipped: your model was wrong
    "cand:1": true, // its different answer marked right
    "other:1": false, // gave your model's (wrong) answer
    "base:2": true, // undecided: taken as right
    "cand:2": false, // differs on an undecided row
    "cand:3": false, // an unusable reply is never right
  });
});

// 60 rows, one candidate that differs from the logged model on rows 1-4.
function agreementFixture() {
  const rows = Array.from({ length: 60 }, (_, i) => ({ id: String(i + 1), input: "q" + (i + 1), expected: "ref" }));
  const cells = rows.flatMap((r) => [cellOf("base", r.id, true), cellOf("cand", r.id, Number(r.id) > 4)]);
  const config = { slug: "t", title: "t", task: "logs", dataset: { file: "t.jsonl", name: "t.jsonl" }, system_prompt: "", baseline: "base", candidates: ["cand"], threshold: 0.9, margin: 0.05, retries: 2, temperature: 0, max_tokens: 512, spend_cap_usd: 2 };
  return {
    mode: "agreement", baseline: "base", ran_at: "2026-12-01T00:00:00Z", price_snapshot_at: "2026-12-01", run_cost_usd: 0.06, capped: false,
    models: [{ model: "base", is_baseline: true }, { model: "cand", is_baseline: false }],
    disagreements: ["1", "2", "3", "4"].map((row) => ({ row, required: true, answers: [{ model: "cand", agrees: false }] })),
    rescore: { config, prices: { base: { prompt: 1e-6, completion: 5e-6 }, cand: { prompt: 1e-7, completion: 5e-7 } }, rows, cells },
  };
}
const paired = (r) => r.result.models.find((m) => m.model === "cand").paired;

test("labelledResult: flips move the paired result as expected; undecided required rows give no verdict", () => {
  const ag = agreementFixture();
  const keepAll = Object.fromEntries(["1", "2", "3", "4"].map((id) => [id, { reference_right: true }]));
  const kept = labelledResult(ag, { decisions: keepAll });
  assert.equal(kept.result.mode, "labelled");
  assert.deepEqual([paired(kept).b, paired(kept).c, paired(kept).n], [4, 0, 60], "kept: the candidate lost the 4 rows");
  assert.equal(kept.result.verdict.kind, "keep");

  const flipAll = Object.fromEntries(["1", "2", "3", "4"].map((id) => [id, { reference_right: false, right: ["cand"] }]));
  const flipped = labelledResult(ag, { decisions: flipAll });
  assert.deepEqual([paired(flipped).b, paired(flipped).c], [0, 4], "flipped with the candidate right: it won the 4 rows");
  assert.equal(paired(flipped).non_inferior, true);
  assert.equal(flipped.result.verdict.kind, "switch");
  assert.equal(flipped.result.verdict.model, "cand");
  assert.equal(flipped.flips, 4);

  // flipped but nobody right: both wrong, the rows leave the discordant count
  const bothWrong = labelledResult(ag, { decisions: Object.fromEntries(["1", "2", "3", "4"].map((id) => [id, { reference_right: false }])) });
  assert.deepEqual([paired(bothWrong).b, paired(bothWrong).c], [0, 0]);

  const partial = labelledResult(ag, { decisions: { 1: { reference_right: false, right: ["cand"] } } });
  assert.deepEqual(partial.missing, ["2", "3", "4"]);
  assert.equal(partial.result, undefined, "no verdict while a required row is undecided");

  assert.throws(() => labelledResult(ag, { decisions: { 1: { reference_right: "no" } } }), /reference_right/);
  // A model the run did not try is skipped and named (CHE-538), not a hard stop; the row's decision still counts.
  const ghost = labelledResult(ag, { decisions: { 1: { reference_right: false, right: ["ghost", "cand"] } } });
  assert.deepEqual(ghost.otherModels, ["ghost"]);
  assert.deepEqual(ghost.missing, ["2", "3", "4"]);
  assert.throws(() => labelledResult({ mode: "labelled" }, { decisions: {} }), /not from a log run/);
});

test("CLI: rescore refuses until every required row is decided, then gives a labelled verdict with no model call", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-rescore-"));
  const r = cli(["run", "--logs", LOGS, "--candidates", "auto", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  const report = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.match(report, /Save decisions/);
  assert.match(report, /decision needed/);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.ok(json.rescore && json.rescore.cells.length === 200 * json.models.length, "every cell kept for the rescore");

  const missingLabels = cli(["rescore"], dir);
  assert.equal(missingLabels.status, 2);
  assert.match(missingLabels.stderr, /--labels is missing/);

  // decide only one required row: refused, and nothing says "not worse" or names a switch
  const req = json.disagreements.filter((d) => d.required);
  assert.ok(req.length > 1);
  writeFileSync(join(dir, "partial.json"), JSON.stringify({ decisions: { [req[0].row]: { reference_right: true } } }));
  const partial = cli(["rescore", "--labels", "partial.json"], dir);
  assert.equal(partial.status, 2);
  assert.match(partial.stderr, new RegExp(`${req.length - 1} rows where ${json.decisions_lead.replace(/[./]/g, "\\$&")} differs have no decision yet`));
  assert.doesNotMatch(partial.stdout + partial.stderr, /not worse|switch to|as good as/i);
  assert.doesNotMatch(partial.stdout + partial.stderr, /VERDICT:/);
  assert.equal(existsSync(join(dir, "clearbar-labelled.json")), false);

  // the bundled decisions (from the BANKING77 truth) cover every row: a labelled verdict
  const full = cli(["rescore", "--labels", LABELS], dir);
  assert.equal(full.status, 0, full.stderr);
  assert.match(full.stdout, /^MODE: labelled \(\d+ decisions?; your current model wrong on \d+\)\n/);
  assert.match(full.stdout, /VERDICT: /);
  const out = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  assert.equal(out.mode, "labelled");
  assert.ok(out.models.filter((m) => !m.is_baseline).every((m) => m.paired && typeof m.paired.non_inferior === "boolean"));
  assert.equal(out.labels.decided, Object.keys(JSON.parse(readFileSync(LABELS, "utf8")).decisions).length);
  assert.match(readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8"), /Mode: labelled\./);
});

// M10 pass 1 item 2 (CHE-544): only the lead's differing rows are required. Deciding just those gives a verdict for the
// lead; every candidate with an undecided differing row is listed as "not decided: agreement only" and not scored.
test("CLI: rescore with only the lead's rows decided scores the lead and lists the others as agreement only", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-rescore-partial-"));
  const r = cli(["run", "--logs", LOGS, "--candidates", "auto", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const lead = json.decisions_lead;
  assert.equal(lead, json.verdict.model);
  const req = json.disagreements.filter((d) => d.required);
  // required = exactly the rows where the lead differs
  assert.deepEqual(req.map((d) => d.row), json.disagreements.filter((d) => d.answers.some((a) => a.model === lead && !a.agrees)).map((d) => d.row));
  assert.ok(json.decisions_optional > 0, "the fixture has rows only other candidates differ on");
  assert.match(r.stdout, new RegExp(`${req.length} decisions? settles? ${lead.replace(/[./]/g, "\\$&")}\\. ${json.decisions_optional} more would also score the others`));
  assert.match(readFileSync(join(dir, "clearbar-report.html"), "utf8"), new RegExp(`${req.length} decisions? settles? ${lead.replace(/[./]/g, "\\$&")}`));
  // take the bundled truth, but only for the lead's rows
  const truth = JSON.parse(readFileSync(LABELS, "utf8")).decisions;
  const only = Object.fromEntries(req.map((d) => [d.row, truth[d.row] || { reference_right: true }]));
  writeFileSync(join(dir, "lead-only.json"), JSON.stringify({ decisions: only }));
  const p = cli(["rescore", "--labels", "lead-only.json"], dir);
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stdout, /^MODE: labelled \(\d+ decisions?; your current model wrong on \d+\)\n/);
  assert.match(p.stdout, /Not scored, rows undecided: /);
  const out = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  const scored = out.models.filter((m) => !m.is_baseline).map((m) => m.model);
  assert.ok(scored.includes(lead), "the lead is scored");
  assert.ok(out.not_decided.length > 0 && out.not_decided.every((x) => x.undecided > 0 && !scored.includes(x.model)), "the undecided ones are listed, not scored");
  for (const x of out.not_decided) assert.ok(p.stdout.includes(x.model));
});
