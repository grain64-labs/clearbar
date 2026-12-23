// `switch` rewrote the clearbar-result.json it had just read (the walk is over the repo, and the result is
// in it). Drives the real command: run, switch, switch again, with the result under its own and another name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = fileURLToPath(new URL("../bin/clearbar.mjs", import.meta.url));
const example = (f) => fileURLToPath(new URL(`../examples/${f}`, import.meta.url));

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "switch-own-"));
  copyFileSync(example("pairs.csv"), join(dir, "data.csv"));
  // a prompt kept as .yaml is walked like any config: it is the run's input, so its text stays
  writeFileSync(join(dir, "prompt.yaml"), readFileSync(example("prompt.txt"), "utf8") + "\nwritten for: gpt-6.1-sol\n");
  writeFileSync(join(dir, "app.py"), 'MODEL = "gpt-6.1-sol"\n');
  return dir;
}
const cli = (dir, ...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, CLEARBAR_FAKE_OFFLINE: "1" } });
const read = (dir, f) => readFileSync(join(dir, f), "utf8");

for (const [name, json] of [["the default name", "clearbar-result.json"], ["a --json name", "verdict.json"]]) {
  test(`switch leaves the result, its saved copies and the run's inputs as they were (${name})`, () => {
    const dir = repo();
    const run = cli(dir, "run", "--data", "data.csv", "--prompt", "prompt.yaml", "--baseline", "openai/gpt-6.1-sol", "--candidates", "openai/gpt-6.1-terra", "--json", json, "--fake");
    assert.equal(run.status, 0, run.stderr);
    writeFileSync(join(dir, "kept-copy.json"), read(dir, json)); // a saved copy under any name
    const before = Object.fromEntries([json, "kept-copy.json", "prompt.yaml"].map((f) => [f, read(dir, f)]));
    const resultArg = ["--result", json];

    const first = cli(dir, "switch", ...resultArg);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(read(dir, "app.py"), 'MODEL = "gpt-6.1-terra"\n');
    for (const [f, text] of Object.entries(before)) assert.equal(read(dir, f), text, `${f} was edited`);
    assert.doesNotMatch(read(dir, "pr-body.md"), /verdict\.json:\d|kept-copy|clearbar-result\.json:\d|prompt\.yaml:\d/);

    const second = cli(dir, "switch", ...resultArg);
    assert.equal(second.status, 0, second.stderr);
    assert.doesNotMatch(second.stdout, /terra to openai\/gpt-6.1-terra/);
    for (const [f, text] of Object.entries(before)) assert.equal(read(dir, f), text, `${f} was edited by the second switch`);
  });
}

test("scan does not report the ids inside Clearbar's own result as the app's", () => {
  const dir = repo();
  const text = '{"model":"openai/gpt-4o-mini","clearbar":{"cli":"clearbar"}}\n';
  writeFileSync(join(dir, "clearbar-result.json"), text);
  writeFileSync(join(dir, "settings.json"), '{"model":"openai/gpt-4o-mini"}\n'); // the control: an app file with the same id
  const s = cli(dir, "scan");
  assert.match(s.stdout, /settings\.json/, s.stdout + s.stderr);
  assert.doesNotMatch(s.stdout, /clearbar-result\.json/);
});
