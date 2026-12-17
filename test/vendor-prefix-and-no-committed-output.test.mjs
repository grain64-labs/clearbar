// Regression tests: an unlisted logged id with a vendor prefix is not suggested twice-prefixed, and the tree holds no committed run output.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { pickBaseline } from "../src/logs.mjs";

const here = dirname(fileURLToPath(import.meta.url));

// Finding 2: the line that says how to fix an unlisted logged model never doubles the vendor prefix.
test("pickBaseline: an unlisted logged id that already has a vendor prefix is not suggested as openai/openai/...", () => {
  const data = { models: { "openai/gpt-4-0314": 60 }, rows: [{ id: "1", model: "openai/gpt-4-0314" }], skipped: {} };
  assert.throws(() => pickBaseline(data, new Set(["openai/gpt-6-luna"]), undefined), (e) => !/openai\/openai\//.test(e.message));
});

// Finding 3: the report/result of a bundled-example run is never committed inside the package folder.
test("clearbar/ holds no committed run output (clearbar-report.html, clearbar-result.json)", () => {
  const r = spawnSync("git", ["ls-files", "--", "clearbar-report.html", "clearbar-result.json", "clearbar-labelled.json", "clearbar-labelled-report.html"], { cwd: resolve(here, ".."), encoding: "utf8" });
  assert.equal(r.stdout.trim(), "", "run output is tracked: " + r.stdout);
});
