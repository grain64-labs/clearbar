// M10 part 7 (CHE-536): scan prints the --logs line first (ROADMAP M10 ACCEPT, CHE-532 item 1); the plan's runnable
// proof works from an empty folder (run --logs --example, rescore --example, verdict --promptfoo --example);
// --candidates takes named ids plus auto. No network, no key, no model call.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scan, runLine, logsLine } from "../src/scan.mjs";

// CHE-610 (M13.1 item 1): before the date the pinned id is the bar and the replacement a candidate: the pairs line for replacement b.
const movesTo = (line, b) => line.includes("run --data pairs.csv --prompt prompt.txt --baseline ") && line.endsWith(` --candidates ${b},auto`);

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here("./fixtures/scan-repo");
const GUARD = here("./fixtures/guard-v1.json");
const BIN = here("../bin/clearbar.mjs");
const ENV = { PATH: process.env.PATH, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: ENV });
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), "m10-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

test("logsLine: the shut-down model stays the logged baseline; the replacement plus cheaper models are candidates", () => {
  assert.equal(logsLine("openai/gpt-6.1-sol"), "npx github:grain64-labs/clearbar run --logs export.jsonl --candidates openai/gpt-6.1-sol,auto --bill 500/mo");
  assert.equal(logsLine(null), "npx github:grain64-labs/clearbar run --logs export.jsonl --candidates auto --bill 500/mo");
});

test("scan terminal: for each replacement the --logs line comes first, the pairs line second", () => {
  const r = cli(["scan", REPO, "--guard", GUARD, "--today", "2026-12-01"]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split("\n");
  for (const b of ["openai/gpt-6.1-sol", "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-terra"]) {
    const logs = lines.indexOf("  " + logsLine(b)), pairs = lines.findIndex((l, i) => i > logs && movesTo(l, b));
    assert.ok(logs > 0, "logs line for " + b);
    assert.ok(pairs > logs, "pairs line after the logs line for " + b);
    assert.ok(pairs - logs <= 2, "the two lines belong to the same replacement: " + b);
  }
  assert.match(r.stdout, /export\.jsonl: your logged calls/);
});

test("scan: an id already past its date gets no logs line (its model no longer answers), only the pairs line", () => {
  const r = cli(["scan", REPO, "--guard", GUARD, "--today", "2027-06-01"]);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("--logs export.jsonl --candidates openai/"), r.stdout);
  assert.ok(r.stdout.split("\n").includes("  " + runLine("openai/gpt-6.1-sol")));
});

test("scan: no pinned id still offers the logs line first", (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, "a.py"), "print(1)\n");
  const out = cli(["scan", dir, "--guard", GUARD]).stdout.split("\n");
  const logs = out.indexOf("  " + logsLine(null)), pairs = out.indexOf("  " + runLine("<the model you use>"));
  assert.ok(logs > 0 && pairs > logs, out.join("\n"));
});

test("scan github summary and json: logs line first, then the pairs line; json carries both", async (t) => {
  const dir = temp(t);
  const env = { GITHUB_WORKSPACE: REPO, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_OUTPUT: join(dir, "out.txt") };
  await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01" }, { out: () => {}, env });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8").split("\n");
  for (const b of ["openai/gpt-6.1-sol", "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-terra"]) {
    const logs = summary.indexOf(logsLine(b)), pairs = summary.findIndex((l) => movesTo(l, b));
    assert.ok(logs > 0 && pairs > logs, b);
  }
  const out = [];
  await scan({ _: ["scan", REPO], format: "json", guard: GUARD, today: "2026-12-01" }, { out: (s) => out.push(s), env: {} });
  const j = JSON.parse(out.join("\n"));
  for (const c of j.commands) assert.equal(c.logs, logsLine(c.baseline), c.baseline);
});

test("the runnable proof from an empty folder: run --logs --example, rescore --example, verdict --promptfoo --example", (t) => {
  const cwd = temp(t);
  const run = cli(["run", "--logs", "--example", "--candidates", "auto", "--fake"], cwd);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /--logs --example: 200 bundled chat-log calls/);
  assert.match(run.stdout, /MODE: agreement/);
  assert.match(run.stdout, /Agrees with your current model on \d+ of 200 rows \(paired, 95% lower bound [\d.]+%\); here are the \d+ rows? where they differ\./);
  assert.ok(!/not worse/i.test(run.stdout));
  const rescore = cli(["rescore", "--example"], cwd);
  assert.equal(rescore.status, 0, rescore.stderr);
  assert.match(rescore.stdout, /MODE: labelled/);
  assert.match(rescore.stdout, /SIMULATED RUN/);
  assert.match(rescore.stdout, /^VERDICT: /m);
  assert.equal(JSON.parse(readFileSync(join(cwd, "clearbar-labelled.json"), "utf8")).clearbar.labels_file, "examples/logs-200.labels.json");
  const pf = cli(["verdict", "--promptfoo", "--example"], cwd);
  assert.equal(pf.status, 0, pf.stderr);
  assert.match(pf.stderr, /SIMULATED run of the 100 example rows/);
  assert.match(pf.stdout, /SIMULATED RUN/);
  assert.match(pf.stdout, /^VERDICT: switch to openrouter:deepseek\/deepseek-v4\.1-flash\./m);
  assert.equal(JSON.parse(readFileSync(join(cwd, "clearbar-result.json"), "utf8")).clearbar.simulated, true);
  assert.ok(existsSync(join(cwd, "clearbar-report.html")));
});

test("--example refuses a file of your own next to it; --logs with no file points at --example", (t) => {
  const cwd = temp(t);
  assert.match(cli(["rescore", "--example", "--labels", "x.json"], cwd).stderr, /--example brings its own decisions/);
  assert.match(cli(["verdict", "--promptfoo", "r.json", "--example"], cwd).stderr, /--example brings its own results file/);
  const bare = cli(["run", "--logs", "--fake"], cwd);
  assert.equal(bare.status, 2);
  assert.match(bare.stderr, /clearbar run --logs --example --fake/);
});

test("--candidates <id>,auto: the named model first, then the auto picks, no repeat", (t) => {
  const cwd = temp(t);
  const r = cli(["run", "--logs", "--example", "--candidates", "openai/gpt-6.1-sol,auto", "--fake"], cwd);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /candidates you named: openai\/gpt-6\.1-sol/);
  const json = JSON.parse(readFileSync(join(cwd, "clearbar-result.json"), "utf8"));
  const cands = json.models.map((m) => m.model || m.id).filter((m) => m !== json.baseline);
  assert.equal(cands[0], "openai/gpt-6.1-sol");
  assert.equal(new Set(cands).size, cands.length);
  assert.ok(cands.length > 1);
});

// CHE-539 item 2: a log under the rows a match needs says so in terminal, report and JSON, and headlines no saving.
for (const n of [1, 49]) {
  test(`run --logs with ${n} row${n === 1 ? "" : "s"}: TOO FEW ROWS in terminal, report and JSON; no "% less"`, (t) => {
    const dir = temp(t);
    const lines = readFileSync(here("../examples/logs-200.jsonl"), "utf8").split("\n").filter(Boolean).slice(0, n);
    writeFileSync(join(dir, "export.jsonl"), lines.join("\n") + "\n");
    const r = cli(["run", "--logs", "export.jsonl", "--fake"], dir);
    assert.equal(r.status, 0, r.stderr);
    const line = `TOO FEW ROWS: ${n} logged row${n === 1 ? "" : "s"}.`;
    const out = r.stdout.split("\n");
    const at = out.findIndex((l) => l.startsWith(line));
    assert.ok(at > 0, r.stdout);
    assert.ok(out[at + 1].startsWith("AGREEMENT:"), "the line sits right above the headline");
    assert.ok(!/% less\)/.test(r.stdout), "no saving headlined");
    const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
    assert.ok(json.verdict.too_few_rows.startsWith(line));
    const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
    assert.ok(html.includes(line) && !/% less\)/.test(html));
  });
}

test("run --logs --example (200 rows): no TOO FEW ROWS line, the saving is shown", (t) => {
  const dir = temp(t);
  const r = cli(["run", "--logs", "--example", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(!r.stdout.includes("TOO FEW ROWS"));
  assert.match(r.stdout, /% less\)/);
});
