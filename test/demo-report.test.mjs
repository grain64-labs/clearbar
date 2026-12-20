// `clearbar demo --report` (and --dataset sentiment) writes the HTML report. The stored demo results carry no failed_rows key.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME };

for (const args of [["demo", "--report"], ["demo", "--dataset", "sentiment", "--report"]]) {
  test(`clearbar ${args.join(" ")} exits 0 and writes clearbar-demo-report.html`, () => {
    const d = mkdtempSync(join(tmpdir(), "cb-demo-report-"));
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: d, env, encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /unexpected error/);
    const f = join(d, "clearbar-demo-report.html");
    assert.ok(existsSync(f));
    const h = readFileSync(f, "utf8");
    assert.match(h, /<h2>Failures<\/h2>/);
    assert.match(h, /failed row/);
  });
}

// each model's failed-row count in the HTML equals cells - successes from the stored result
// (the banking77 demo stores only the first 12 failures per model).
for (const [args, file] of [[["demo", "--report"], "banking77-intent.jsonl"], [["demo", "--dataset", "sentiment", "--report"], "amazon-sentiment.jsonl"]]) {
  test(`clearbar ${args.join(" ")}: failed-row count per model is cells - successes`, () => {
    const stored = JSON.parse(readFileSync(resolve(here, "../demo", file), "utf8"));
    const d = mkdtempSync(join(tmpdir(), "cb-demo-count-"));
    const r = spawnSync(process.execPath, [BIN, ...args], { cwd: d, env, encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, 0, r.stderr);
    const h = readFileSync(join(d, "clearbar-demo-report.html"), "utf8");
    for (const m of stored.models) {
      const n = m.cells - m.successes;
      const want = n === 0 ? `<code>${m.model}</code>: no failed rows` : `<code>${m.model}</code>: ${n} failed row${n === 1 ? "" : "s"}`;
      assert.ok(h.includes(want), `${m.model}: expected "${want}"`);
      const shown = (stored.failures?.[m.model] || []).length;
      if (n > shown) assert.ok(h.includes(`Showing ${shown} of ${n}.`), `${m.model}: expected Showing ${shown} of ${n}`);
    }
  });
}
