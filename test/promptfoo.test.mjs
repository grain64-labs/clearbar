// M10 part 6: clearbar verdict --promptfoo reads `promptfoo eval -o results.json` and gives the same verdict as the
// same rows run through CSV. No key, no model call.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promptfooResult, readResults } from "../src/promptfoo-results.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const PF = resolve(here, "../examples/promptfoo-results.json");
const CSV_VERDICT = JSON.parse(readFileSync(resolve(here, "../examples/promptfoo-results.csv-verdict.json"), "utf8"));
const env = { PATH: process.env.PATH, HOME: process.env.HOME }; // no key on purpose
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
const P = (m) => "openrouter:" + m;

test("verdict --promptfoo gives the same verdict and paired counts as the CSV run of the same rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "pf-"));
  const r = cli(["verdict", "--promptfoo", PF, "--baseline", P(CSV_VERDICT.baseline)], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /No key, no model call/);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(json.mode, "promptfoo");
  assert.equal(json.verdict.kind, CSV_VERDICT.verdict.kind);
  assert.equal(json.verdict.model, P(CSV_VERDICT.verdict.model));
  for (const [m, p] of Object.entries(CSV_VERDICT.paired)) {
    const got = json.models.find((x) => x.model === P(m));
    assert.ok(got && got.paired, m);
    assert.deepEqual({ b: got.paired.b, c: got.paired.c, n: got.paired.n }, p, m);
  }
  assert.doesNotMatch(r.stdout, /prices of null/);
  assert.match(readFileSync(join(dir, "clearbar-report.html"), "utf8"), /From promptfoo results/);
});

test("missing --baseline lists the providers; an unknown one is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "pf-"));
  let r = cli(["verdict", "--promptfoo", PF], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--baseline is missing: which of these is your current model\? openrouter:/);
  r = cli(["verdict", "--promptfoo", PF, "--baseline", "openrouter:nope/x"], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /is not in the results/);
});

test("a promptfoo config file is refused with what to pass instead", () => {
  const dir = mkdtempSync(join(tmpdir(), "pf-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify({ prompts: ["x"], providers: ["a"], tests: [] }));
  const r = cli(["verdict", "--promptfoo", "cfg.json", "--baseline", "a"], dir);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /config or tests file, not eval output/);
});

const ev = (provider, testIdx, success, cost = 0.001, extra = {}) => ({ provider: { id: provider }, promptIdx: 0, testIdx, success, failureReason: success ? 0 : 1, cost, response: { output: "x" }, vars: { input: "q" + testIdx }, ...extra });

test("a baseline with no cost is refused; candidates with no cost are left out and listed", () => {
  const list = [ev("a", 0, true, undefined), ev("b", 0, true)];
  for (const e of list) if (e.provider.id === "a") delete e.cost;
  assert.throws(() => promptfooResult(list, { baseline: "a" }), /no cost for a/);
  const list2 = [ev("a", 0, true), ev("b", 0, true), ev("c", 0, true)];
  delete list2[2].cost;
  const r = promptfooResult(list2, { baseline: "a" });
  assert.deepEqual(r.dropped, ["c"]);
  assert.deepEqual(r.result.models.map((m) => m.model), ["a", "b"]);
});

test("tests not run by every compared provider, repeats and errors are counted, not guessed", () => {
  const list = [ev("a", 0, true), ev("b", 0, true), ev("a", 1, true), ev("a", 0, true, 0.001, { repeatIndex: 1 }), ev("a", 2, false, 0.001, { failureReason: 2 }), ev("b", 2, true)];
  const r = promptfooResult(list, { baseline: "a" });
  assert.equal(r.skipped.partial, 1);
  assert.equal(r.skipped.repeat, 1);
  assert.equal(r.result.dataset.rows, 2);
  assert.ok(readResults(JSON.stringify({ results: { results: list } })).length === list.length);
});
