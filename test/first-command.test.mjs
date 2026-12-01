// R CHE-510 pass 1 item 1: the first improvised command a stranger types works, or prints the one line to type. Never "unexpected error".
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, copyFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
const folder = () => { const d = mkdtempSync(join(tmpdir(), "cb-first-")); copyFileSync(resolve(here, "../examples/pairs.csv"), join(d, "t.csv")); return d; };
const EXAMPLE = /Example: npx github:grain64-labs\/clearbar run --data pairs\.csv --prompt prompt\.txt --baseline openai\/gpt-6\.1-sol --candidates auto --bill 500\/mo/;

test("`clearbar run t.csv` takes the path as --data and names the next missing flag with the example command and --example", () => {
  const r = cli(["run", "t.csv"], folder());
  assert.equal(r.status, 2);
  assert.doesNotMatch(r.stderr, /unexpected error|--data is/);
  assert.match(r.stderr, /--prompt is missing: your system prompt/);
  assert.match(r.stderr, EXAMPLE);
  assert.match(r.stderr, /run --example --baseline openai\/gpt-6\.1-sol --fake/);
});

test("every missing required flag prints the example command", () => {
  const d = folder();
  for (const [args, k] of [[["run"], "data"], [["run", "--data", "t.csv", "--prompt", "Label it."], "baseline"]]) {
    const r = cli(args, d);
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, new RegExp(`--${k} is missing`));
    assert.match(r.stderr, EXAMPLE);
  }
});

test("--prompt takes inline text when no such file exists, and the run finishes", () => {
  const d = folder();
  const r = cli(["run", "t.csv", "--prompt", "Classify the review as positive or negative. Answer with the label only.", "--baseline", "openai/gpt-6.1-sol", "--fake"], d);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /the text itself is the system prompt/);
  assert.match(r.stdout, /VERDICT:/);
  assert.ok(existsSync(join(d, "clearbar-result.json")));
});

test("a mistyped prompt file is refused in plain words, not used as the prompt and not a raw ENOENT", () => {
  const r = cli(["run", "--data", "t.csv", "--prompt", "promt.txt", "--baseline", "x", "--fake"], folder());
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--prompt promt\.txt: no such file in this folder/);
  assert.doesNotMatch(r.stderr, /ENOENT|unexpected error|\/private\/|\/tmp\//);
});

test("`clearbar t.csv` (no run) says to put run first", () => {
  const r = cli(["t.csv"], folder());
  assert.equal(r.status, 2);
  assert.match(r.stderr, /looks like your rows: put "run" first/);
  assert.match(r.stderr, /run --data t\.csv --prompt prompt\.txt/);
});
