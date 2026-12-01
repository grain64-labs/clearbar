// M9 pass 3 item 1: one candidate rule. A list shaped like the one the Critic saw on 2026-12-01: `auto` must pick
// cheap current text models and the published winners, and never a re-listed vision model or a domain variant.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pickCandidates, pool, generalTextId } from "../src/candidates.mjs";

const day = (s) => Date.parse(s) / 1000;
const M = (id, inPerM, outPerM, created, input = ["text"]) => ({
  id, created: day(created), context_length: 128000,
  architecture: { input_modalities: input, output_modalities: ["text"] },
  pricing: { prompt: String(inPerM / 1e6), completion: String(outPerM / 1e6) },
});
const LIST = [
  M("openai/gpt-6.1-sol", 2, 10, "2026-09-29"),
  M("openai/gpt-6.1-terra", 1, 5, "2026-09-29"),
  M("openai/gpt-6-luna", 0.1, 0.5, "2026-09-24", ["text", "image"]),
  M("anthropic/claude-haiku-5.5", 0.1, 0.5, "2026-10-10", ["text", "image"]),
  M("mistralai/mistral-small-2603", 0.15, 0.6, "2026-03-17"),
  M("z-ai/glm-5.3-flash", 0.036, 0.08, "2026-08-29"),
  M("deepseek/deepseek-v4.1-flash", 0.1, 0.42, "2026-09-09"),
  M("deepseek/deepseek-v4.1-flash-1017", 0.03, 0.17, "2026-10-17"),
  M("qwen/qwen4-max", 0.6, 2.4, "2026-11-20"),
  // what the old newest-first rule picked, and must not now
  M("mistralai/pixtral-large-2502", 2, 6, "2026-11-25", ["text", "image"]),
  M("z-ai/glm-5.3-flashx-legal", 0.3, 1.5, "2026-11-28"),
  M("inclusionai/lingsante-3.1-air-vl", 0.1, 0.4, "2026-11-29", ["text", "image"]),
  M("qwen/qwen3-vl-30b-a3b-instruct", 0.13, 0.52, "2026-10-01", ["text", "image"]),
  M("qwen/qwen3-coder-next", 0.12, 0.8, "2026-10-01"),
  M("mistralai/mistral-nemo", 0.02, 0.04, "2024-07-19"),
  M("openai/gpt-6-luna:batch", 0.05, 0.25, "2026-09-24"),
];
const WIN = { "openai/gpt-6-luna": 2, "anthropic/claude-haiku-5.5": 1, "mistralai/mistral-small-2603": 1, "openai/gpt-6.1-terra": 1 };

test("auto: published winners first, the cheapest current text models across tiers, cheapest first, a reason each", () => {
  const got = pickCandidates(LIST, "openai/gpt-6.1-sol", { winners: WIN });
  const ids = got.map((c) => c.id);
  assert.equal(ids.length, 6);
  for (const w of Object.keys(WIN)) assert.ok(ids.includes(w), w + " (a published winner cheaper than the baseline) is always tried");
  assert.ok(ids.includes("z-ai/glm-5.3-flash"), "the cheapest current text model is tried");
  assert.equal(ids[0], "z-ai/glm-5.3-flash", "cheapest first");
  for (const bad of ["mistralai/pixtral-large-2502", "z-ai/glm-5.3-flashx-legal", "inclusionai/lingsante-3.1-air-vl", "qwen/qwen3-vl-30b-a3b-instruct", "qwen/qwen3-coder-next", "mistralai/mistral-nemo", "openai/gpt-6-luna:batch", "deepseek/deepseek-v4.1-flash-1017"])
    assert.ok(!ids.includes(bad), bad + " is not picked");
  assert.equal(got.find((c) => c.id === "openai/gpt-6-luna").reason, "won 2 public verdicts");
  assert.equal(got.find((c) => c.id === "z-ai/glm-5.3-flash").reason, "cheapest current Z.ai text model");
  for (const c of got) assert.ok(c.reason && c.reason.length < 60, c.id);
});

test("auto: the pool skips vision-first, domain, code, snapshot, older-generation and anything not cheaper", () => {
  const ids = pool(LIST, "openai/gpt-6.1-sol").map((m) => m.id).sort();
  assert.deepEqual(ids, ["anthropic/claude-haiku-5.5", "deepseek/deepseek-v4.1-flash", "mistralai/mistral-small-2603", "openai/gpt-6-luna", "openai/gpt-6.1-terra", "qwen/qwen4-max", "z-ai/glm-5.3-flash"]);
  assert.deepEqual(pool(LIST, "openai/gpt-6-luna").map((m) => m.id).sort(), ["deepseek/deepseek-v4.1-flash", "z-ai/glm-5.3-flash"]);
});

test("auto: with no winner in reach, tiers spread the picks over providers", () => {
  const got = pickCandidates(LIST, "openai/gpt-6.1-terra", { winners: {}, max: 3 }).map((c) => c.id);
  assert.equal(got.length, 3);
  assert.equal(new Set(got.map((id) => id.split("/")[0])).size, 3);
  assert.ok(got.includes("z-ai/glm-5.3-flash"));
});

test("generalTextId: the id-only filter the newcomer lists use", () => {
  for (const id of ["inclusionai/lingsante-3.1-air-vl", "z-ai/glm-5.3-flashx-legal", "mistralai/pixtral-large-2502", "qwen/qwen3-coder-next", "openai/gpt-6-luna:free", "qwen/qwen3.8-omni-flash"]) assert.equal(generalTextId(id), false, id);
  for (const id of ["qwen/qwen4-max", "z-ai/glm-5.3-flash", "openai/gpt-6-luna"]) assert.equal(generalTextId(id), true, id);
});
