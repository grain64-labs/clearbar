// M10 part 1: production chat logs in, the logged model as the baseline (never called again), the logged reply as the reference.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { readRecord, loadLogs, resolveModel, pickBaseline, refKind, skippedLine } from "../src/logs.mjs";
import { runCell, renderMessages } from "../lib/engine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });

const sys = { role: "system", content: "Answer with the label." };
const user = { role: "user", content: "Where is my card?" };

test("shape A: messages ending in the assistant reply; developer becomes system; text parts are joined", () => {
  const r = readRecord({ model: "gpt-x", messages: [{ role: "developer", content: [{ type: "text", text: "Be brief." }] }, user, { role: "assistant", content: [{ type: "output_text", text: "card_arrival" }] }], usage: { prompt_tokens: 20, completion_tokens: 3 } });
  assert.equal(r.reply, "card_arrival");
  assert.deepEqual(r.messages, [{ role: "system", content: "Be brief." }, user]);
  assert.deepEqual(r.usage, { prompt_tokens: 20, completion_tokens: 3 });
  assert.equal(r.model, "gpt-x");
});

test("shape B (request/response, body nested or not) and shape C (merged) read the same", () => {
  const resp = { model: "openai/gpt-x", choices: [{ message: { role: "assistant", content: "card_arrival" } }], usage: { prompt_tokens: 9, completion_tokens: 2 } };
  for (const o of [
    { request: { model: "gpt-x", messages: [sys, user] }, response: resp },
    { request: { messages: [sys, user] }, response: { status_code: 200, body: resp } },
    { model: "openai/gpt-x", messages: [sys, user], ...resp },
  ]) {
    const r = readRecord(o);
    assert.equal(r.reply, "card_arrival");
    assert.deepEqual(r.messages, [sys, user]);
    assert.equal(r.model, "openai/gpt-x");
    assert.deepEqual(r.usage, { prompt_tokens: 9, completion_tokens: 2 });
  }
});

test("rows v1 cannot replay are skipped with a reason, never guessed", () => {
  const tc = { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: "{}" } }] };
  assert.equal(readRecord({ messages: [user, tc] }).skip, "tool_call");
  assert.equal(readRecord({ messages: [user, tc, { role: "tool", tool_call_id: "c1", content: "ok" }, user, { role: "assistant", content: "x" }] }).skip, "tool_turns");
  assert.equal(readRecord({ messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "u" } }] }, { role: "assistant", content: "x" }] }).skip, "not_text");
  assert.equal(readRecord({ messages: [sys, user] }).skip, "no_reply");
  assert.equal(readRecord({ messages: [user, { role: "assistant", content: "  " }] }).skip, "empty_reply");
  assert.equal(readRecord({ request: { messages: [user] }, response: { status_code: 429, body: { error: { message: "rate" } } } }).skip, "error");
  assert.equal(readRecord({ prompt: "hi", completion: "x" }).skip, "shape");
});

test("multi-turn text conversations are replayed whole, up to the logged reply", () => {
  const msgs = [sys, user, { role: "assistant", content: "Which card?" }, { role: "user", content: "The new one." }];
  const r = readRecord({ messages: [...msgs, { role: "assistant", content: "card_arrival" }] });
  assert.deepEqual(r.messages, msgs);
  const row = { messages: r.messages };
  assert.equal(renderMessages({ task: "logs" }, row), r.messages);
});

test("the reference decides the comparison: JSON field for field, a short label normalised, longer text as free text", () => {
  assert.equal(refKind('```json\n{"a":1}\n```').kind, "json");
  assert.deepEqual(refKind('{"a":1}').value, { a: 1 });
  assert.equal(refKind("card_arrival").kind, "label");
  assert.equal(refKind("Thanks for writing. Your card ships in 3 days, and you can track it in the app under Cards.").kind, "text");
});

test("logged model names resolve to OpenRouter ids: as written, vendor-prefixed, undated", () => {
  const ids = new Set(["openai/gpt-4o-mini", "anthropic/claude-haiku-5.5"]);
  assert.equal(resolveModel("openai/gpt-4o-mini", ids), "openai/gpt-4o-mini");
  assert.equal(resolveModel("gpt-4o-mini-2024-07-18", ids), "openai/gpt-4o-mini");
  assert.equal(resolveModel("claude-haiku-5.5", ids), "anthropic/claude-haiku-5.5");
  assert.equal(resolveModel("my-finetune", ids), null);
});

test("the baseline: the one logged model, or --baseline when the log has several (the rest skipped and counted)", () => {
  const mk = (id, model) => ({ id, model, messages: [user], reference: "x", ref_model: model });
  const data = { rows: [mk("a", "openai/gpt-x"), mk("b", "openai/gpt-x"), mk("c", "gpt-y")], skipped: { tool_call: 2 }, models: { "openai/gpt-x": 2, "gpt-y": 1 } };
  const ids = new Set(["openai/gpt-x", "openai/gpt-y"]);
  const dom = pickBaseline(data, ids);
  assert.equal(dom.baseline, "openai/gpt-x");
  assert.equal(dom.note, "baseline openai/gpt-x (2 of 3 calls; --baseline to choose another)");
  assert.throws(() => pickBaseline({ ...data, models: { "openai/gpt-x": 1, "gpt-y": 1 } }, ids), /replies from 2 models \(openai\/gpt-x: 1, gpt-y: 1\)\. Add --baseline/);
  const p = pickBaseline(data, ids, "openai/gpt-y");
  assert.equal(p.baseline, "openai/gpt-y");
  assert.deepEqual(p.rows.map((r) => r.id), ["c"]);
  assert.deepEqual(p.skipped, { tool_call: 2, other_model: 2 });
  assert.equal(skippedLine(p.skipped), "skipped 4 logged calls clearbar cannot replay yet: 2 the logged reply is a tool call, 2 written by another model than the baseline.");
  assert.equal(pickBaseline({ ...data, models: { "gpt-x": 3 } }, ids).baseline, "openai/gpt-x");
  assert.throws(() => pickBaseline({ ...data, models: {} }, ids), /does not say which model wrote the replies; add --baseline/);
  assert.equal(pickBaseline(data, ids, "nope/model").error, "not_listed");
});

test("the baseline cell comes from the log: no call, cost = logged usage x today's price, not counted as spend", async () => {
  const row = { id: "r1", messages: [sys, user], input: user.content, expected: "card_arrival", reference: "card_arrival", asserts: [{ type: "equals", value: "card_arrival" }], ref_usage: { prompt_tokens: 1000, completion_tokens: 10 }, ref_ms: 321 };
  const config = { task: "logs", baseline: "b/base", candidates: ["c/cand"], system_prompt: "", temperature: 0, max_tokens: 64, retries: 2 };
  const prices = { "b/base": { prompt: 1e-6, completion: 5e-6 } };
  const transport = () => { throw new Error("the baseline must not be called"); };
  const cell = await runCell({ config, model: "b/base", row, transport, prices });
  assert.equal(cell.logged, true);
  assert.equal(cell.success, true);
  assert.equal(cell.output, "card_arrival");
  assert.equal(Math.round(cell.cost * 1e6), 1050); // 1000 x $1/M + 10 x $5/M
  assert.equal(cell.ms, 321);
  const sent = [];
  const cand = await runCell({ config, model: "c/cand", row, prices, transport: async (req) => { sent.push(req.messages); return { ok: true, status: 200, ms: 5, text: "Card_arrival.", usage: { cost: 0.00001 } }; } });
  assert.deepEqual(sent[0], [sys, user]);
  assert.equal(cand.success, true, "a normalised label match agrees");
});

test("the 200-row fixture: real logged replies import whole, and a --fake run never calls the logged model", () => {
  const d = loadLogs(LOGS);
  assert.equal(d.rows.length, 200);
  assert.deepEqual(d.skipped, {});
  assert.deepEqual(d.models, { "openai/gpt-6.1-terra": 200 });
  assert.ok(d.rows.every((r) => r.ref_kind === "label" && r.ref_usage && r.messages[0].role === "system"));

  const dir = mkdtempSync(join(tmpdir(), "cb-logs-"));
  const r = cli(["run", "--logs", LOGS, "--candidates", "openai/gpt-6-luna,deepseek/deepseek-v4.1-flash", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /200 logged conversations; baseline openai\/gpt-6\.1-terra: its logged replies are the reference, so it is not called again/);
  assert.match(r.stderr, /200 rows x 2 candidate models = 400 calls \(simulated\)/);
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(res.task, "logs");
  assert.equal(res.baseline, "openai/gpt-6.1-terra");
  assert.deepEqual(res.clearbar.logs, { rows: 200, usage_read: 200, skipped: {} });
  const base = res.models.find((m) => m.is_baseline);
  assert.equal(base.successes, 200);
  assert.equal(base.cost_estimated, false);
  const cands = res.models.filter((m) => !m.is_baseline);
  assert.ok(Math.abs(res.run_cost_usd - cands.reduce((s, m) => s + m.cost_total, 0)) < 1e-5, "run cost counts candidates only");
  // the cache holds the logged cells too: a second run calls nothing
  const again = cli(["run", "--logs", LOGS, "--candidates", "openai/gpt-6-luna,deepseek/deepseek-v4.1-flash", "--fake"], dir);
  assert.match(again.stderr, /600 of 600 answers reused/);
});

test("a log with tool calls and another model: skipped with a printed count; flags that do not fit are refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-logs-"));
  const lines = readFileSync(LOGS, "utf8").trim().split("\n").slice(0, 60);
  lines.push(JSON.stringify({ model: "openai/gpt-6.1-terra", messages: [user, { role: "assistant", content: null, tool_calls: [{ id: "1", type: "function", function: { name: "f", arguments: "{}" } }] }] }));
  lines.push(JSON.stringify({ model: "openai/gpt-6-luna", messages: [user, { role: "assistant", content: "card_arrival" }] }));
  writeFileSync(join(dir, "mixed.jsonl"), lines.join("\n") + "\n");
  const many = cli(["run", "--logs", "mixed.jsonl", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.equal(many.status, 0, many.stderr);
  assert.match(many.stderr, /baseline openai\/gpt-6\.1-terra \(60 of 61 calls; --baseline to choose another\)/);
  const r = cli(["run", "--logs", "mixed.jsonl", "--baseline", "openai/gpt-6.1-terra", "--candidates", "openai/gpt-6-luna", "--fake"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /skipped 2 logged calls clearbar cannot replay yet: 1 the logged reply is a tool call, 1 written by another model than the baseline\./);
  assert.match(r.stderr, /60 logged conversations/);
  assert.match(cli(["run", "--logs", "mixed.jsonl", "--data", "x.csv", "--fake"], dir).stderr, /--logs brings its own conversations/);
  assert.match(cli(["run", "--logs", "--fake"], dir).stderr, /--logs needs your export file/);
});
