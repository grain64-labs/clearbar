// under 52 rows the result must not promise a verdict with fewer rows ("6 more rows would settle it")
// while the same output says the test needs 52 or more. One rule in the engine: no match call, and no settle note, below 52.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { settleNote, minRowsToMatch, pairedNonInferiority } from "../lib/stats.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const EX = resolve(here, "../examples");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };

test("settleNote never asks for fewer rows than minRowsToMatch()", () => {
  const min = minRowsToMatch();
  for (const [b, c, n] of [[0, 0, 12], [0, 1, 12], [0, 3, 12], [1, 2, 20], [0, 0, 40]]) {
    const s = settleNote({ b, c, n });
    assert.ok(s.rows == null || s.rows >= min, `${b},${c},${n}: ${s.text}`);
    assert.ok(s.text, "a 12-to-40-row result is never 'settled'");
  }
  // At 52 rows and over, the note is unchanged: identical answers on 60 rows settle.
  assert.deepEqual(settleNote({ b: 0, c: 0, n: 60 }), { rows: 60, text: null });
});

test("a 12-row run in the CLI: no 'switch', no promise under 52 rows, in the text and the HTML report", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-u52-"));
  const rows = readFileSync(join(EX, "pairs.csv"), "utf8").trim().split("\n");
  writeFileSync(join(dir, "pairs.csv"), rows.slice(0, 13).join("\n") + "\n");
  const r = spawnSync(process.execPath, [BIN, "run", "--data", "pairs.csv", "--prompt", join(EX, "prompt.txt"), "--baseline", "openai/gpt-6.1-sol", "--candidates", "auto", "--bill", "300/mo", "--fake"], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 4, r.stderr); // keep verdict: the CI exit code
  const out = r.stdout + r.stderr;
  assert.match(out, /the test needs 52 or more/);
  assert.doesNotMatch(out, /VERDICT: switch/);
  for (const m of out.matchAll(/\((\d+) more\) would settle it/g)) assert.ok(12 + Number(m[1]) >= 52, m[0]);
  const html = join(dir, "clearbar-report.html");
  assert.ok(existsSync(html));
  for (const m of readFileSync(html, "utf8").matchAll(/\((\d+) more\) would settle it/g)) assert.ok(12 + Number(m[1]) >= 52, m[0]);
});

test("the raw paired test passes 12 rows a candidate won, but the report does not call it a match or a switch", async () => {
  assert.equal(pairedNonInferiority({ b: 0, c: 3, n: 12 }).nonInferior, true);
  const { buildResult } = await import("../lib/report.mjs");
  const rows = Array.from({ length: 12 }, (_, k) => ({ id: "r" + k, input: "t" + k, expected: "a" }));
  const cell = (model, rowId, success, cost) => ({ model, rowId, success, outcome: success ? "pass" : "fail", cost, ms: 100, attempts: [{ cost }] });
  const cells = rows.flatMap((r, k) => [cell("base/x", r.id, k >= 3, 0.01), cell("cheap/y", r.id, true, 0.001)]);
  const res = buildResult({ config: { baseline: "base/x", threshold: 0.7, task: { type: "classification" } }, rows, cells, prices: {}, snapshotAt: null, spent: 0, capped: false, ranAt: "2026-12-01", models: ["base/x", "cheap/y"] });
  const y = res.models.find((m) => m.model === "cheap/y");
  assert.equal(y.paired.non_inferior, false);
  assert.notEqual(res.verdict.kind, "switch");
  assert.match(y.paired.note, /about 52 rows \(40 more\)/);
});
