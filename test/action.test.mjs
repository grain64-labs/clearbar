// The GitHub Action (action.yml): runs its real `run:` block under bash, as the runner would, against the fixture repo and a
// saved copy of the guard JSON. No network, no key, no model call.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runLine } from "../src/scan.mjs";

// before the date the pinned id is the bar and the replacement a candidate: the pairs line for replacement b.
const movesTo = (line, b) => line.includes("run --data pairs.csv --prompt prompt.txt --baseline ") && line.endsWith(` --candidates ${b},auto`);

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ACTION_DIR = dirname(here("../package.json"));
const yml = readFileSync(join(ACTION_DIR, "action.yml"), "utf8");
const REPO = here("./fixtures/scan-repo");
const GUARD = here("./fixtures/guard-v1.json");
mkdirSync(join(REPO, "node_modules/x"), { recursive: true });
writeFileSync(join(REPO, "node_modules/x/ignored.js"), 'const m = "openai/gpt-5-nano";\n');
after(() => rmSync(join(REPO, "node_modules"), { recursive: true, force: true }));

function script() {
  const start = yml.indexOf("      run: |\n");
  assert.ok(start > 0, "run block not found");
  return yml.slice(start + "      run: |\n".length).split("\n").map((l) => l.replace(/^ {8}/, "")).join("\n");
}

function run(inputs = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cb-action-"));
  const env = {
    PATH: process.env.PATH, GITHUB_ACTION_PATH: ACTION_DIR, GITHUB_WORKSPACE: REPO,
    GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_OUTPUT: join(dir, "out.txt"),
    SCAN_PATHS: ".", SCAN_TASK: "", SCAN_FAIL_RETIRED: "false", SCAN_FAIL_UNLISTED: "false", SCAN_DATA_URL: GUARD, SCAN_TODAY: "2026-12-01", ...inputs,
  };
  writeFileSync(env.GITHUB_STEP_SUMMARY, ""); writeFileSync(env.GITHUB_OUTPUT, "");
  const r = spawnSync("bash", ["-e", "-c", script()], { encoding: "utf8", env });
  const outputs = Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("=")));
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, summary: readFileSync(env.GITHUB_STEP_SUMMARY, "utf8"), outputs };
}

test("action.yml: a composite action with model-price-guard's inputs and outputs, and no key", () => {
  assert.match(yml, /using: composite/);
  for (const k of ["paths:", "task:", "fail-on-retired:", "fail-on-unlisted:", "fail-within:", "data-url:", "pinned:", "retired:", "unlisted:", "beaten:"]) assert.ok(yml.includes("  " + k), k);
  assert.ok(!/OPENROUTER_API_KEY|api[_-]?key|secrets\.|Authorization/i.test(yml), "the action never takes a key");
  assert.match(yml, /bin\/clearbar\.mjs" scan/);
});

test("the Action prints the same ready line as clearbar scan, with utm_source=action links", () => {
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  for (const b of ["openai/gpt-6.1-sol", "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-terra"]) assert.ok(r.summary.split("\n").some((l) => movesTo(l, b)), b);
  assert.match(r.summary, /### Before you move: is a cheaper model good enough for your task\?/);
  assert.match(r.summary, /utm_source=action/);
  assert.ok(!r.summary.includes("gpt-5-nano"), "node_modules and markdown are skipped");
  assert.deepEqual(r.outputs, { pinned: "6", retired: "4", unlisted: "1", beaten: "1" });
  assert.match(r.stdout, /::warning file=src\/agent\.py,line=2::openai\/gpt-5-pro/);
});

test("the Action with a fixed future date: the same scan reads the fixture's dates as past, whatever day the suite runs", () => {
  const r = run({ SCAN_TODAY: "2027-06-01" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.summary, /retired on 2026-12-11/);
  assert.ok(!r.summary.split("\n").some((l) => movesTo(l, "openai/gpt-6.1-sol")), "after the shutdown the pairs line has no pinned bar");
  assert.equal(run({ SCAN_TODAY: "2027-06-01", SCAN_FAIL_RETIRED: "true" }).status, 1);
});

test("the Action: paths narrow the scan and keep repo-relative locations; fail flags set the exit code", () => {
  const r = run({ SCAN_PATHS: "src" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.summary, /`src\/agent\.py:2`/);
  assert.equal(r.outputs.pinned, "3");
  assert.equal(run({ SCAN_FAIL_RETIRED: "true" }).status, 1);
  assert.equal(run({ SCAN_FAIL_UNLISTED: "true" }).status, 1);
  // fail-within (empty = off); the fixture's gpt-5 shuts down 2026-12-11, so a 9999-day window always holds it.
  const fw = run({ SCAN_FAIL_WITHIN: "9999" });
  assert.equal(fw.status, 1);
  assert.match(fw.stdout, /::error::clearbar scan --fail-within 9999: /);
  assert.equal(run({ SCAN_FAIL_WITHIN: "" }).status, 0);
  assert.equal(run({ SCAN_PATHS: "config", SCAN_FAIL_UNLISTED: "false", SCAN_FAIL_RETIRED: "false" }).status, 0);
});

test("the Action: unreadable data is a warning and exit 0, never a broken build", () => {
  const r = run({ SCAN_DATA_URL: join(tmpdir(), "missing-guard.json"), SCAN_FAIL_RETIRED: "true" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^::warning::clearbar scan could not read/m);
  assert.equal(r.outputs.pinned, "0");
});
