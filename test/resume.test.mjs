// The cache: finished calls are kept, a stopped run resumes without paying twice, a re-run makes no new call.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runResumable, loadCheckpoint } from "../lib/resume.mjs";

const cfg = { slug: "t", title: "T", task: "classification", labels: ["x", "y"], system_prompt: "s", baseline: "base", candidates: ["cheap"], threshold: 0.5, margin: 0.05, retries: 2, temperature: 0, max_tokens: 10, dataset: { name: "d" } };
const rows = Array.from({ length: 30 }, (_, i) => ({ id: "r" + i, input: "in" + i, expected: "x" }));
const noSleep = () => Promise.resolve();
const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "clearbar-resume-")), "cells.jsonl");
// each call costs $0.01; rows from r20 on answer garbage first (one retry), so they cost twice what the probe rows suggest
function stub() {
  const seen = new Map(); let calls = 0;
  const transport = async ({ messages }) => {
    calls++;
    const text = messages[1].content; const id = Number(/in(\d+)/.exec(text)[1]);
    const n = (seen.get(text) || 0) + 1; seen.set(text, n);
    return { ok: true, status: 200, ms: 5, text: id >= 20 && n % 2 === 1 ? "garbage" : "x", usage: { cost: 0.01 } };
  };
  return { transport, calls: () => calls };
}
const base = { config: cfg, rows, prices: {}, sleep: noSleep, concurrency: 1 };

test("an estimate over the cap stops after the probe, keeps the probe cells and spends nothing more", async () => {
  const cp = tmp(), s = stub();
  const r = await runResumable({ ...base, transport: s.transport, checkpoint: cp, cap: 0.5 });
  assert.equal(r.status, "estimate_exceeds_cap");
  assert.equal(r.estimate_usd, 0.6); // 20 probe rows x 2 models x $0.01 = $0.40 -> $0.02 a row x 30 rows
  assert.equal(s.calls(), 40);
  assert.equal(loadCheckpoint(cp).size, 40);
});

test("a capped run resumes to a complete result without paying for a finished cell twice, and a re-run makes no call", async () => {
  const cp = tmp(), s = stub();
  const first = await runResumable({ ...base, transport: s.transport, checkpoint: cp, cap: 0.65 });
  assert.equal(first.status, "capped");
  const kept = loadCheckpoint(cp).size;
  assert.ok(kept > 40 && kept < 60, "kept " + kept);
  const before = s.calls();
  const second = await runResumable({ ...base, transport: s.transport, checkpoint: cp, cap: 2 });
  assert.equal(second.status, "complete");
  assert.equal(second.resumedCells, kept);
  assert.equal(loadCheckpoint(cp).size, 60);
  assert.ok(s.calls() - before <= (60 - kept) * 2);
  const after = s.calls();
  const third = await runResumable({ ...base, transport: s.transport, checkpoint: cp, cap: 2 });
  assert.equal(third.status, "complete");
  assert.equal(s.calls(), after, "a re-run of a finished run calls no model");
  assert.equal(third.result.run_cost_usd, second.result.run_cost_usd);
});

test("a torn last line in the cache is ignored, not fatal", () => {
  const cp = tmp(); fs.writeFileSync(cp, '{"key":"a","cell":{"cost":1}}\n{"key":"b","ce');
  assert.equal(loadCheckpoint(cp).size, 1);
});
