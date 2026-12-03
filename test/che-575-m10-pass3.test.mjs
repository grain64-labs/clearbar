// CHE-575 (M10 pass 3): the logs path says the saving in dollars a month (item 2) and keeps one cost unit, dollars per
// 1,000 tasks, from the agreement run to the rescore, with 3 significant digits (item 3).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { usd } from "../src/verdict.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");

function setup(...extra) {
  const root = mkdtempSync(join(tmpdir(), "cb-575-"));
  const dir = join(root, "run"), dl = join(root, "Downloads");
  mkdirSync(dir); mkdirSync(dl);
  const env = { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_DOWNLOADS: dl };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
  const r = cli("run", "--logs", LOGS, "--candidates", "auto", "--fake", ...extra);
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  // the buyer says the lead was right wherever it differs: a switch verdict
  const lead = result.decisions_lead || result.verdict.model;
  const decisions = Object.fromEntries(result.disagreements.filter((d) => d.required).map((d) => [d.row, { reference_right: false, right: [lead] }]));
  writeFileSync(join(dir, "clearbar-labels.json"), JSON.stringify({ schema: "clearbar.labels.v1", run: result.ran_at, decisions }));
  return { dir, cli, result, stdout: r.stdout, lead };
}

test("item 2: run --logs prints the rescore command with --bill, the report says it, rescore without a bill ends with the hint", () => {
  const { dir, cli, stdout } = setup();
  assert.match(stdout, /clearbar rescore --labels clearbar-labels\.json --bill <this task's monthly bill>\/mo/);
  const report = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.equal((report.match(/clearbar rescore --labels clearbar-labels\.json --bill &lt;this task&#39;s monthly bill&gt;\/mo/g) || []).length, 2);
  const r = cli("rescore", "--labels", "clearbar-labels.json");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /VERDICT: switch to /);
  assert.match(r.stdout, /\n  Add --bill 500\/mo \(what this task costs you a month\) to see the saving in dollars\.\n/);
  assert.match(readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8"), /Add --bill 500\/mo/);
  const b = cli("rescore", "--labels", "clearbar-labels.json", "--bill", "2000/mo");
  assert.match(b.stdout, /On a \$2,000\/month bill for this task: you would pay \$[\d,.]+, saving \$[\d,.]+ a month\./);
  assert.doesNotMatch(b.stdout, /Add --bill/);
});

test("item 2: a bill given to run --logs is written into the rescore command and carried over", () => {
  const { cli, stdout } = setup("--bill", "2000/mo");
  assert.match(stdout, /clearbar rescore --labels clearbar-labels\.json --bill 2000\/mo/);
  const r = cli("rescore", "--labels", "clearbar-labels.json");
  assert.match(r.stdout, /On a \$2,000\/month bill for this task: you would pay/);
});

test("item 3: one unit on the logs path, dollars per 1,000, with 3 significant digits", () => {
  const { dir, cli, result, lead, stdout } = setup();
  assert.match(stdout, /\$\/1k tasks/);
  const r = cli("rescore", "--labels", "clearbar-labels.json");
  assert.match(r.stdout, /\$\/1k success/);
  assert.doesNotMatch(r.stdout, /\$\/success|per successful task/);
  assert.match(r.stdout, /Cost per 1,000 successful tasks, retries counted: \$\S+ vs \$\S+ \(/);
  const labelled = JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8"));
  const pick = labelled.models.find((m) => m.model === lead);
  // same scale as the agreement step: per-1k-success within a few % of per-1k-tasks for the same model
  const agreed = result.models.find((m) => m.model === lead);
  assert.ok(Math.abs(pick.cost_per_success * 1000 / agreed.cost_per_1k_tasks - 1) < 0.2);
  assert.ok(r.stdout.includes(usd((pick.cost_total / pick.successes) * 1000)));
  // 3 significant digits: no figure rounded down from a 6-decimal per-success value (e.g. $0.0270 from $0.000027)
  for (const m of labelled.models) assert.equal(usd((m.cost_total / m.successes) * 1000).replace(/^\$0\.0*/, "").replace(/0+$/, "").length >= 2, true);
  const html = readFileSync(join(dir, "clearbar-labelled-report.html"), "utf8");
  assert.match(html, /<th>\$ per 1,000 successes<\/th>/);
  assert.match(html, /Cost per 1,000 successful tasks<\/b>/);
});

test("item 3: usd keeps 3 significant digits on tiny amounts, and pairs-run amounts are unchanged", () => {
  assert.equal(usd(0.0000072541), "$0.00000725");
  assert.equal(usd(0.000103), "$0.000103");
  assert.equal(usd(0.000727), "$0.000727");
  assert.equal(usd(0.001272), "$0.001272");
  assert.equal(usd(0.1024), "$0.1024");
  assert.equal(usd(0), "$0.000000");
});
