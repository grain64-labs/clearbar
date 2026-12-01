// CHE-549 QA finding 1 (fails until fixed): a baseline priced from the guard's retired_models (last listed price) must say so
// everywhere the cost is shown: the terminal line, the saved report and the result JSON. Today they all say "today's price"
// and the header says "prices of <today>", though the baseline's price is from an older list.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");

test("off-list baseline: no 'today's price' claim for it; report and JSON name the last-listed date", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-549-"));
  const guard = { schema: "clearbar.guard.v1", price_list: { date: "2026-11-30", count: 1 }, tasks: [], verdicts: [], retired: [], models: [{ id: "openai/gpt-6-luna", name: "luna", in: 0.1, out: 0.4 }], retired_models: [{ id: "x/gone-model", name: "Gone", in: 0.44, out: 2.2, last_listed: "2026-11-22" }] };
  writeFileSync(join(dir, "guard.json"), JSON.stringify(guard));
  const L = ["billing", "shipping", "refund"];
  writeFileSync(join(dir, "log.jsonl"), Array.from({ length: 60 }, (_, i) => JSON.stringify({ model: "x/gone-model", messages: [{ role: "user", content: `Ticket ${i} about ${L[i % 3]}` }, { role: "assistant", content: L[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } })).join("\n") + "\n");
  const r = spawnSync(process.execPath, [BIN, "run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /last listed price[^\n]*\n[^\n]*at today's price/, "terminal: contradicts the note above it");
  const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  const json = readFileSync(join(dir, "clearbar-result.json"), "utf8");
  assert.match(html, /last listed 2026-11-22/, "report names the baseline's price date");
  assert.match(json, /last listed 2026-11-22|"baseline_price_date":\s*"2026-11-22"/, "result JSON names it");
});
