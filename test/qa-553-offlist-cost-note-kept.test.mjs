// CHE-553 QA finding 1 (fails until fixed): an off-list baseline's note about its last listed price must not replace
// the result's own cost_note ("cost = sum of OpenRouter usage.cost over every attempt, retries included"), which says
// how the candidates' costs are counted. Both must be in the file.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");

test("off-list baseline: result JSON keeps the retries-included cost definition next to the last-listed note", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-553-"));
  const guard = { schema: "clearbar.guard.v1", price_list: { date: "2026-11-30", count: 1 }, tasks: [], verdicts: [], retired: [], models: [{ id: "openai/gpt-6-luna", name: "luna", in: 0.1, out: 0.4 }], retired_models: [{ id: "x/gone-model", name: "Gone", in: 0.44, out: 2.2, last_listed: "2026-11-22" }] };
  writeFileSync(join(dir, "guard.json"), JSON.stringify(guard));
  const L = ["billing", "shipping", "refund"];
  writeFileSync(join(dir, "log.jsonl"), Array.from({ length: 60 }, (_, i) => JSON.stringify({ model: "x/gone-model", messages: [{ role: "user", content: `Ticket ${i} about ${L[i % 3]}` }, { role: "assistant", content: L[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } })).join("\n") + "\n");
  const r = spawnSync(process.execPath, [BIN, "run", "--logs", "log.jsonl", "--candidates", "openai/gpt-6-luna", "--guard", "guard.json", "--fake"], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" }, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const all = JSON.stringify(json);
  assert.match(all, /last listed 2026-11-22/, "the last-listed note is there");
  assert.match(all, /retries included/, "the candidates' cost definition (every attempt, retries included) is still in the file");
});
