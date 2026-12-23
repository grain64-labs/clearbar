// `clearbar run --effort`: the level reaches the candidates that list it and nobody else, every output says so,
// and calls made at one effort are not reused for another. A local stand-in plays OpenRouter.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeModels, fakeCall } from "../src/fake.mjs";
import { loadData } from "../src/importers.mjs";
import { effortPlan } from "../src/effort.mjs";
import { shareDoc } from "../src/share.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const EX = resolve(here, "../examples");
const BASE = "openai/gpt-6.1-sol", LISTS = "mistralai/mistral-small-2603", PLAIN = "openai/gpt-6-luna";
// The stand-in's list: the baseline and one candidate name "none"; the other candidate has no effort list.
const models = () => fakeModels().map((m) => (m.id === BASE || m.id === LISTS ? { ...m, reasoning: { supported_efforts: ["high", "low", "none"] } } : m));

function standIn() {
  const list = models();
  const { rows } = loadData(join(EX, "pairs.csv"), readFileSync(join(EX, "prompt.txt"), "utf8"));
  const byInput = new Map(rows.map((r) => [String(r.input), r]));
  const tries = new Map(), bodies = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (obj) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };
      if (req.method === "GET") return send({ data: list });
      const b = JSON.parse(body);
      bodies.push(b);
      const row = byInput.get(b.messages[b.messages.length - 1].content);
      const k = b.model + "|" + row.id + "|" + JSON.stringify(b.reasoning || null), attempt = tries.get(k) || 0;
      tries.set(k, attempt + 1);
      const r = fakeCall({ models: list, model: b.model, row, messages: b.messages, attempt });
      send({ choices: [{ message: { content: r.text }, finish_reason: "stop" }], usage: r.usage });
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, bodies, base: `http://127.0.0.1:${server.address().port}/api/v1` })));
}

const cli = (args, cwd, env = {}) => new Promise((ok) => {
  const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, ...env } });
  let stdout = "", stderr = "";
  p.stdout.on("data", (d) => (stdout += d));
  p.stderr.on("data", (d) => (stderr += d));
  p.on("close", (status) => ok({ status, stdout, stderr }));
});

const ARGS = ["run", "--data", join(EX, "pairs.csv"), "--prompt", join(EX, "prompt.txt"), "--baseline", BASE, "--candidates", `${LISTS},${PLAIN}`];

test("the plan: only candidates that list the level get it, never the current model", () => {
  const p = effortPlan(models(), BASE, [LISTS, PLAIN], "NONE");
  assert.deepEqual(p.extra, { [LISTS]: { body: { reasoning: { effort: "none" } } } });
  assert.deepEqual(p.effort, { level: "none", models: [LISTS], unchanged: [BASE, PLAIN] });
  assert.match(effortPlan(models(), BASE, [LISTS], "off").error, /choose one of none, minimal/);
  assert.match(effortPlan(models(), BASE, [PLAIN], "none").error, /none of the candidates lists this level/);
});

test("a level other than none raises the reply limit of the candidates that get it", async () => {
  const limit = (max) => effortPlan(models(), BASE, [LISTS, PLAIN], "low", max).extra[LISTS].max_tokens;
  assert.deepEqual([limit(undefined), limit(512), limit(8000)], [4096, 4096, 8000]);
  const { server, bodies, base } = await standIn();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-effort-"));
    const r = await cli([...ARGS, "--effort", "low"], dir, { OPENROUTER_API_KEY: "stub-not-a-real-key", CLEARBAR_OPENROUTER_BASE: base });
    assert.ok(r.status === 0 || r.status === 4, r.stderr);
    const limits = (m) => [...new Set(bodies.filter((b) => b.model === m).map((b) => b.max_tokens))];
    assert.deepEqual([limits(LISTS), limits(BASE), limits(PLAIN)], [[4096], [512], [512]]);
  } finally { server.close(); }
});

test("a keyed run sends the effort, says so in every output, and keeps its calls apart", async () => {
  const { server, bodies, base } = await standIn();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-effort-"));
    const env = { OPENROUTER_API_KEY: "stub-not-a-real-key", CLEARBAR_OPENROUTER_BASE: base };
    const r = await cli([...ARGS, "--effort", "none"], dir, env);
    assert.ok(r.status === 0 || r.status === 4, r.stderr);
    const sent = (m) => bodies.filter((b) => b.model === m);
    assert.ok(sent(LISTS).length >= 100 && sent(LISTS).every((b) => b.reasoning && b.reasoning.effort === "none"));
    assert.ok(sent(BASE).length >= 100 && sent(BASE).every((b) => !("reasoning" in b)), "the current model is left as it is");
    assert.ok(sent(PLAIN).length >= 100 && sent(PLAIN).every((b) => !("reasoning" in b)));
    const line = `Reasoning effort none was requested for ${LISTS}. Run without it, at their own default: ${BASE}, ${PLAIN}.`;
    assert.ok(r.stdout.includes(line), r.stdout);
    assert.ok(readFileSync(join(dir, "clearbar-report.html"), "utf8").includes(line));
    const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
    assert.deepEqual(json.effort, { level: "none", models: [LISTS], unchanged: [BASE, PLAIN] });
    assert.equal(shareDoc(json).headline.at(-1), line);

    // the same folder without --effort: only the model that had it is called again
    bodies.length = 0;
    const again = await cli(ARGS, dir, env);
    assert.ok(again.status === 0 || again.status === 4, again.stderr);
    assert.deepEqual([...new Set(bodies.map((b) => b.model))], [LISTS]);
    assert.ok(bodies.every((b) => !("reasoning" in b)));
    assert.doesNotMatch(again.stdout, /Reasoning effort/);
  } finally { server.close(); }
});

test("a --logs run states the effort, and so does its rescore", async () => {
  const { server, base } = await standIn();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-effort-logs-"));
    const env = { CLEARBAR_OPENROUTER_BASE: base };
    const r = await cli(["run", "--logs", join(EX, "logs-200.jsonl"), "--candidates", `${LISTS},${PLAIN}`, "--effort", "low", "--fake"], dir, env);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Reasoning effort low was requested for mistralai\/mistral-small-2603/);
    assert.match(readFileSync(join(dir, "clearbar-report.html"), "utf8"), /Reasoning effort low was requested/);
    const json = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
    const labels = { schema: "clearbar.labels.v1", ran_at: json.ran_at, decisions: Object.fromEntries(json.disagreements.map((d) => [d.row, { reference_right: true }])) };
    writeFileSync(join(dir, "clearbar-labels.json"), JSON.stringify(labels));
    const s = await cli(["rescore", "--labels", "clearbar-labels.json"], dir);
    assert.match(s.stdout, /Reasoning effort low was requested/, s.stderr);
  } finally { server.close(); }
});

test("a level nobody lists, a typo and a bare --effort stop before any call", async () => {
  const { server, bodies, base } = await standIn();
  try {
    const dir = mkdtempSync(join(tmpdir(), "cb-effort-no-"));
    const env = { OPENROUTER_API_KEY: "stub-not-a-real-key", CLEARBAR_OPENROUTER_BASE: base };
    for (const [args, re] of [[["--effort", "xhigh"], /none of the candidates lists/], [["--effort", "off"], /choose one of/], [["--effort"], /needs a level/]]) {
      const r = await cli([...ARGS, ...args], dir, env);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, re);
    }
    assert.equal(bodies.length, 0);
  } finally { server.close(); }
});

test("the Action passes its effort input to the run", () => {
  const yml = readFileSync(resolve(here, "../switch/action.yml"), "utf8");
  assert.match(yml, /\n {2}effort:\n/);
  assert.match(yml, /CB_EFFORT: \$\{\{ inputs\.effort \}\}/);
  assert.match(yml, /args\+=\(--effort "\$CB_EFFORT"\)/);
});
