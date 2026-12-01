// M10 part 3: free-text logged replies are graded by a same-answer judge only after it passes a check that needs no
// labels (reply vs itself must PASS, reply vs another row's reply must FAIL); otherwise they are "not judged".
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareTextRows } from "../src/logs-judge.mjs";
import { sameCheckItems } from "../lib/judge.mjs";
import { runCell } from "../lib/engine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });

const REPLIES = [
  "Your card was sent on Monday and should arrive within 3 to 5 working days. If it has not come by Friday, reply here and we will send a new one.",
  "You can change your PIN at any of our cash machines: insert the card, choose PIN services and follow the steps on screen.",
  "Top-ups by bank transfer take up to one working day. A card top-up is instant, but a 1% fee applies above 300 euros a month.",
  "We cannot reverse a payment you approved. Please contact the merchant first; if they do not answer within 14 days, open a dispute in the app.",
  "Your account is limited while we check your identity. Upload a photo of your passport or ID card in the app and we will reply within 24 hours.",
  "Exchange rates follow the market on weekdays. At weekends we add 0.5% to cover price moves while markets are closed.",
];
const textRows = REPLIES.map((reply, i) => ({ id: "t" + i, input: "question " + i, messages: [{ role: "user", content: "question " + i }], reference: reply, expected: reply, ref_kind: "text", asserts: [{ type: "equals", value: reply }] }));
const labelRow = { id: "l1", input: "q", messages: [{ role: "user", content: "q" }], reference: "card_arrival", ref_kind: "label", asserts: [{ type: "equals", value: "card_arrival" }] };

const judgeTransport = (decide) => {
  const calls = [];
  const t = async ({ messages }) => {
    const m = /\n\nReference reply:\n([\s\S]*)\n\nCandidate reply:\n([\s\S]*)$/.exec(messages[1].content);
    calls.push(m);
    return { ok: true, status: 200, ms: 1, text: decide(m[1], m[2]), usage: { cost: 0.0001 } };
  };
  t.calls = calls;
  return t;
};
const honest = (a, b) => (a.trim() === b.trim() ? "PASS" : "FAIL");

test("the check pairs each reply with itself (must PASS) and with another row's different reply (must FAIL)", () => {
  const items = sameCheckItems(textRows);
  assert.equal(items.filter((i) => i.same).length, 6);
  assert.equal(items.filter((i) => !i.same).length, 6);
  for (const i of items) assert.equal(i.same, i.answer === i.row.reference);
});

test("a judge that tells same from different passes the check; the free-text rows stay and are graded by it", async () => {
  const t = judgeTransport(honest);
  const r = await prepareTextRows({ rows: [labelRow, ...textRows], judgeModel: "j/model", transport: t });
  assert.equal(r.not_judged, 0);
  assert.equal(r.rows.length, 7);
  assert.equal(r.judge.model, "j/model");
  assert.equal(r.calibration.calibrated, true);
  assert.equal(r.calibration.agree, 12);
  assert.match(r.line, /6 free-text rows graded by j\/model .*passed the check first: 12 of 12 checks right/);

  // a cached check costs nothing the second time
  const cache = new Map();
  await prepareTextRows({ rows: textRows, judgeModel: "j/model", transport: t, cache });
  const before = t.calls.length;
  const again = await prepareTextRows({ rows: textRows, judgeModel: "j/model", transport: t, cache });
  assert.equal(t.calls.length, before);
  assert.deepEqual(again.calibration.fresh, []);

  // the engine then sends each candidate reply to the judge with the logged reply as the reference
  const config = { task: "logs", baseline: "b", retries: 2, temperature: 0, max_tokens: 64, system_prompt: "", judge: r.judge };
  const reworded = "Your card left us on Monday; expect it in 3-5 working days, and if it is not there by Friday reply and we send another.";
  const jt = judgeTransport((ref, ans) => (ans.includes("3-5 working days") || ref.trim() === ans.trim() ? "PASS" : "FAIL"));
  const both = async (req) => (req.messages[0].content.startsWith("You compare") ? jt(req) : { ok: true, status: 200, ms: 1, text: reworded, usage: { cost: 0.00002 } });
  const cell = await runCell({ config, model: "c/x", row: textRows[0], transport: both, prices: {} });
  assert.equal(cell.success, true);
  assert.equal(cell.judge_calls, 1);
  assert.equal(jt.calls[0][1], REPLIES[0]);
  assert.equal(jt.calls[0][2], reworded);
});

test("a judge that says PASS to everything fails the check: the free-text rows are not judged and left out", async () => {
  const r = await prepareTextRows({ rows: [labelRow, ...textRows], judgeModel: "j/yes", transport: judgeTransport(() => "PASS") });
  assert.equal(r.judge, null);
  assert.equal(r.not_judged, 6);
  assert.deepEqual(r.rows.map((x) => x.id), ["l1"]);
  assert.equal(r.calibration.calibrated, false);
  assert.match(r.line, /^6 free-text rows not judged \(the judge j\/yes failed the check: 6 of 12 checks right: said "same" on 100% of mismatched pairs/);
});

test("a judge with no usable reply, or too few free-text rows: not judged, never a guess", async () => {
  const mute = await prepareTextRows({ rows: textRows, judgeModel: "j/mute", transport: judgeTransport(() => "maybe") });
  assert.equal(mute.not_judged, 6);
  const few = judgeTransport(honest);
  const small = await prepareTextRows({ rows: [labelRow, ...textRows.slice(0, 3)], judgeModel: "j/model", transport: few });
  assert.equal(small.not_judged, 3);
  assert.equal(few.calls.length, 0, "no judge call is spent when there are too few rows to check");
  assert.match(small.line, /fewer than 4 free-text rows/);
  // a row with no judge is "unjudged" in the engine, not a pass or a fail
  const cell = await runCell({ config: { task: "logs", baseline: "b", retries: 0, temperature: 0, max_tokens: 64, system_prompt: "" }, model: "c/x", row: textRows[0], transport: async () => ({ ok: true, status: 200, ms: 1, text: "anything", usage: { cost: 0 } }), prices: {} });
  assert.equal(cell.outcome, "unjudged");
});

test("CLI: a free-text log under --fake runs the check, grades the rows and says so; --judge must be on the list", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-logs-text-"));
  const lines = REPLIES.map((reply, i) => JSON.stringify({ model: "openai/gpt-6.1-terra", messages: [{ role: "system", content: "You are a bank's support assistant." }, { role: "user", content: "question " + i }, { role: "assistant", content: reply }], usage: { prompt_tokens: 40, completion_tokens: 40 } }));
  writeFileSync(join(dir, "text.jsonl"), lines.join("\n") + "\n");
  const r = cli(["run", "--logs", "text.jsonl", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /6 free-text rows graded by openai\/gpt-6\.1-terra \("same answer as the logged reply\?"\); it passed the check first: 12 of 12 checks right/);
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(res.mode, "agreement");
  assert.equal(res.judge.model, "openai/gpt-6.1-terra");
  assert.equal(res.judge.calibrated, true);
  const luna = res.models.find((m) => m.model === "openai/gpt-6-luna");
  assert.equal(luna.cells, 6);
  const again = cli(["run", "--logs", "text.jsonl", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.match(again.stderr, /12 of 12 answers reused/);

  const bad = cli(["run", "--logs", "text.jsonl", "--candidates", "openai/gpt-6-luna", "--judge", "nope/nope", "--fake"], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--judge nope\/nope/);
});
