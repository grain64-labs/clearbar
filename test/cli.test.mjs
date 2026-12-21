// End-to-end: the CLI as a buyer runs it, in a fresh folder, as a child process.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { fakeModels, fakeCall } from "../src/fake.mjs";
import { loadData } from "../src/importers.mjs";
import { checkAsserts } from "../lib/score.mjs";
import { renderMessages } from "../lib/engine.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const EX = resolve(here, "../examples");
// The tests run --fake offline (the demo's 10 models); the live-list path is tested against a local stand-in below.
const cleanEnv = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd, extra = {}) => spawnSync(process.execPath, [BIN, ...args], { cwd, env: { ...cleanEnv, ...extra }, encoding: "utf8", timeout: 60000 });

test("demo defaults to BANKING77: the cheapest fail the paired test, GPT-6.1 Terra passes, saving stated on a $500 bill", () => {
  const t0 = Date.now();
  const r = cli(["demo"], mkdtempSync(join(tmpdir(), "cb-demo-")));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Date.now() - t0 < 30000);
  assert.match(r.stdout, /150 rows of BANKING77/);
  assert.match(r.stdout, /mistralai\/mistral-small-2603 +102\/150 .*not shown to match \(lost 31, won 4\)/);
  assert.match(r.stdout, /VERDICT: switch to openai\/gpt-6\.1-terra\./);
  assert.match(r.stdout, /lost 3, won 0/);
  assert.match(r.stdout, /\$0\.000727 vs \$0\.001272 \(42\.9% less\)/);
  assert.match(r.stdout, /On a \$500\/month bill for this task: you would pay \$285\.77, saving \$214\.23 a month\./);
  assert.match(r.stdout, /demo --dataset sentiment/);
});

test("demo --bill and --volume restate the saving; an unknown --dataset is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-demo-"));
  const r = cli(["demo", "--bill", "$2k/mo", "--volume", "10000/mo"], dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /On a \$2,000\/month bill for this task: you would pay \$1,143\.08, saving \$856\.92 a month\./);
  assert.match(r.stdout, /At 10,000 tasks a month: \$12\.72 -> \$7\.27, saving \$5\.45 a month\./);
  const bad = cli(["demo", "--dataset", "nope"], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /choose one of banking77, sentiment/);
});

test("demo --dataset sentiment prints the stored Amazon verdict in well under 30 s with no key", () => {
  const t0 = Date.now();
  const r = cli(["demo", "--dataset", "sentiment"], mkdtempSync(join(tmpdir(), "cb-demo-")));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(Date.now() - t0 < 30000);
  assert.match(r.stdout, /VERDICT: switch to mistralai\/mistral-small-2603\./);
  assert.match(r.stdout, /Paired test: not worse than the baseline by more than 5 points/);
  assert.match(r.stdout, /95% interval 95\.3% to 98\.9%/);
  assert.match(r.stdout, /\$0\.000019 vs \$0\.000319 \(94\.0% less\)/);
  assert.match(r.stdout, /verdict by Clearbar/);
});

const RUN = ["run", "--data", join(EX, "pairs.csv"), "--prompt", join(EX, "prompt.txt"), "--baseline", "openai/gpt-6.1-sol", "--candidates", "auto", "--bar", "0.9", "--volume", "50000/mo", "--fake"];

/** The fixture's own cost for one (model, row): replay the simulated calls the engine would make. */
function expectedCell(models, model, row, system_prompt) {
  const messages = renderMessages({ task: "match", system_prompt }, row);
  let cost = 0, success = false;
  for (let attempt = 0; attempt <= 2; attempt++) {
    const res = fakeCall({ models, model, row, messages, attempt });
    cost += res.usage.cost;
    const a = checkAsserts(res.text, row);
    if (a.valid) { success = a.pass; break; }
  }
  return { cost, success };
}

test("100-row CSV, simulated: verdict, report, result; cost to the micro-dollar; a re-run pays nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-run-"));
  const r = cli(RUN, dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /SIMULATED RUN/);
  assert.match(r.stdout, /VERDICT: /);
  assert.match(r.stdout, /At 50,000 tasks a month: /);
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  const page = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.match(page, /verdict by <a href="https:\/\/grain64\.com\/clearbar\/docs\/\?utm_source=report">Clearbar<\/a>/);
  assert.match(page, /Simulated run/);
  assert.ok(!/<script|src="http|href="http[^"]*\.css/.test(page), "the report must be self-contained");
  assert.equal(res.models.length, 7);
  assert.equal(res.dataset.rows, 100);

  const models = fakeModels();
  const { rows, system_prompt } = loadData(join(EX, "pairs.csv"), readFileSync(join(EX, "prompt.txt"), "utf8"));
  let total = 0;
  for (const m of res.models) {
    let cost = 0, wins = 0;
    for (const row of rows) { const e = expectedCell(models, m.model, row, system_prompt); cost += e.cost; wins += e.success ? 1 : 0; }
    total += cost;
    assert.equal(m.successes, wins, m.model);
    assert.ok(Math.abs(m.cost_total - cost) <= 1e-6, `${m.model}: ${m.cost_total} vs ${cost}`);
    assert.ok(Math.abs(m.cost_per_success - cost / wins) <= 1e-6, m.model);
  }
  assert.ok(Math.abs(res.run_cost_usd - total) <= 1e-6);
  // pinned from the first run of this fixture: a change here means the maths or the fixture moved
  assert.equal(res.verdict.model, "deepseek/deepseek-v4.1-flash");
  assert.equal(res.run_cost_usd, 0.061147);

  const again = cli(RUN, dir);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /700 of 700 calls reused from \.clearbar\//);
  assert.ok(!/paid for earlier/.test(again.stderr), "a simulated run paid for nothing");
  const res2 = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(res2.run_cost_usd, res.run_cost_usd);
  assert.equal(res2.verdict.model, res.verdict.model);
});

test("promptfoo tests file with is-json and contains asserts runs", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-pf-"));
  const r = cli(["run", "--data", join(EX, "promptfooconfig.yaml"), "--prompt", join(EX, "prompt-json.txt"), "--baseline", "openai/gpt-6.1-sol", "--candidates", "mistralai/mistral-small-2603", "--fake"], dir);
  assert.equal(r.status, 4, r.stderr); // 12 rows: no candidate can be shown as good, so keep (exit 4)
  const res = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  assert.equal(res.dataset.rows, 12);
  // under 52 rows the CLI says no switch verdict is possible before it spends anything.
  assert.match(r.stderr, /With 12 rows no cheaper model can be shown to match \(the test needs 52 or more, even with identical answers\): this run shows pass rates and cost only\./);
  assert.equal(res.clearbar.data_format, "promptfoo");
  assert.ok(res.clearbar.unsettled.length >= 0);
});

test("clear errors: no key, unknown model, bad volume", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-err-"));
  const noKey = cli(RUN.filter((a) => a !== "--fake"), dir);
  assert.equal(noKey.status, 2);
  assert.match(noKey.stderr, /OPENROUTER_API_KEY is not set/);
  const bad = cli([...RUN.slice(0, 5), "--baseline", "openai/gpt-nope", "--fake"], dir);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--baseline openai\/gpt-nope: --fake knows only the demo's 10 models; with a key this id runs/);
  const vol = cli([...RUN.slice(0, -3), "--volume", "lots", "--fake"], dir);
  assert.equal(vol.status, 2);
  assert.match(vol.stderr, /--volume lots/);
  assert.ok(!existsSync(join(dir, "clearbar-result.json")));
});
