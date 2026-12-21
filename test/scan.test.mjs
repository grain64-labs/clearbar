// `clearbar scan`: a fixture repo and a saved copy of /guard/v1.json. No network, no key, no model call.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scan, runLine, moveLine, exampleLine } from "../src/scan.mjs";
import { VERSION } from "../src/version.mjs";

// before the date the pinned id is the bar and the replacement a candidate: the pairs line for replacement b.
const movesTo = (line, b) => line.includes("run --data pairs.csv --prompt prompt.txt --baseline ") && line.endsWith(` --candidates ${b},auto`);

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const REPO = here("./fixtures/scan-repo");
const GUARD = here("./fixtures/guard-v1.jsonl");
const BIN = here("../bin/clearbar.mjs");
// node_modules and an env-named file are created when the tests run and removed after: neither is kept in the repository.
mkdirSync(join(REPO, "node_modules/x"), { recursive: true });
writeFileSync(join(REPO, "node_modules/x/ignored.js"), 'const m = "openai/gpt-5-nano";\n');
writeFileSync(join(REPO, ".env.example"), "OPENROUTER_API_KEY=\nDEFAULT_MODEL=openai/gpt-6.1-terra\n");
after(() => { rmSync(join(REPO, "node_modules"), { recursive: true, force: true }); rmSync(join(REPO, ".env.example"), { force: true }); });

const cli = (args, env = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
const SCAN = ["scan", REPO, "--guard", GUARD, "--today", "2026-12-01"];

test("the ready line is the exact command", () => {
  assert.equal(runLine("openai/gpt-6.1-sol"), "npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline openai/gpt-6.1-sol --candidates auto");
  assert.equal(exampleLine("openai/gpt-6.1-sol"), "npx github:grain64-labs/clearbar run --example --baseline openai/gpt-6.1-sol --fake");
});

test("scan: finds the pinned ids (slug, bare, dated, :batch), with file and line, skips markdown and node_modules", () => {
  const r = cli([...SCAN, "--format", "json"]);
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  const ids = Object.fromEntries(j.ids.map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(ids).sort(), ["claude-3-5-haiku-typo-9", "openai/gpt-5-mini", "openai/gpt-5-mini:batch", "openai/gpt-5-pro", "openai/gpt-6.1-terra", "openai/o3"]);
  assert.deepEqual(ids["openai/gpt-5-pro"].where, ["src/agent.py:2"]);
  assert.deepEqual(ids["openai/gpt-5-mini"].where, ["src/agent.py:3"]); // pinned bare: "gpt-5-mini"
  assert.deepEqual(ids["openai/o3"].where, ["src/agent.py:4"]); // pinned dated: "o3-2025-04-16"
  assert.deepEqual(ids["openai/gpt-6.1-terra"].where, [".env.example:2", "config/models.yaml:3"]);
  assert.ok(!r.stdout.includes("gpt-5-nano"), "markdown and node_modules are not scanned");
  assert.deepEqual(j.counts, { pinned: 6, retired: 4, unlisted: 1, beaten: 1 });
});

test("scan: each id's shutdown date, days left and the vendor's replacement come from the guard JSON", () => {
  const j = JSON.parse(cli([...SCAN, "--format", "json"]).stdout);
  const pro = j.ids.find((x) => x.id === "openai/gpt-5-pro");
  assert.deepEqual([pro.status, pro.shutdown, pro.days_left, pro.replacement, pro.replacement_id, pro.source_url],
    ["expiring", "2026-12-11", 10, "gpt-6.1-sol (reasoning.mode: pro, Responses API)", "openai/gpt-6.1-sol-pro", "https://developers.openai.com/api/docs/deprecations"]);
  assert.equal(j.ids.find((x) => x.id === "openai/gpt-6.1-terra").status, "listed");
  assert.equal(j.ids.find((x) => x.id === "claude-3-5-haiku-typo-9").status, "unlisted");
  // One command per distinct replacement, earliest date first.
  assert.deepEqual(j.commands.map((c) => [c.baseline, c.ids]), [
    ["openai/gpt-6.1-sol", ["openai/o3"]],
    ["openai/gpt-6.1-sol-pro", ["openai/gpt-5-pro"]],
    ["openai/gpt-6.1-terra", ["openai/gpt-5-mini", "openai/gpt-5-mini:batch"]],
  ]);
});

test("scan: the terminal prints the dates, the replacements and the exact ready commands", () => {
  const r = cli(SCAN);
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout;
  assert.match(out, /^6 pinned model ids in 3 scanned files · guard data of 2026-11-30 · today 2026-12-01$/m);
  assert.match(out, /^ {2}openai\/gpt-5-pro {2}shuts down 2026-12-11 \(10 days\) {2}at src\/agent\.py:2$/m);
  assert.match(out, /^ {6}vendor replacement: gpt-6\.1-terra, list price \$1 \/ \$5 per Mtok in\/out \(was \$0\.25 \/ \$2\)$/m);
  assert.match(out, /^ {6}vendor page: https:\/\/developers\.openai\.com\/api\/docs\/deprecations$/m);
  for (const b of ["openai/gpt-6.1-sol", "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-terra"]) assert.ok(out.split("\n").some((l) => l.startsWith("  npx ") && movesTo(l, b)), b);
  assert.ok(out.split("\n").includes("  openai/gpt-5-mini, openai/gpt-5-mini:batch -> openai/gpt-6.1-terra"));
  assert.ok(out.split("\n").some((l) => /^  npx github:grain64-labs\/clearbar run --example --baseline openai\/o3 --candidates openai\/gpt-6\.1-sol,auto --fake$/.test(l)), out);
  assert.match(out, /claude-3-5-haiku-typo-9 {2}at config\/models\.yaml:4/);
  assert.match(out, /utm_source=scan/);
  assert.ok(!/utm_source=action/.test(out));
});

test("scan: a retired date reads 'retired on', and a repo with only listed ids gets lines for its own ids", () => {
  const late = cli(["scan", REPO, "--guard", GUARD, "--today", "2026-12-20"]).stdout;
  assert.match(late, /openai\/gpt-5-pro {2}retired on 2026-12-11/);
  const dir = mkdtempSync(join(tmpdir(), "scan-listed-"));
  writeFileSync(join(dir, "app.ts"), 'const model = "openai/gpt-6.1-sol";\n');
  const r = cli(["scan", dir, "--guard", GUARD, "--today", "2026-12-01"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Listed, no shutdown date \(1\): openai\/gpt-6\.1-sol/);
  assert.ok(r.stdout.split("\n").includes("  " + runLine("openai/gpt-6.1-sol")));
  const empty = mkdtempSync(join(tmpdir(), "scan-empty-"));
  writeFileSync(join(empty, "a.py"), "print(1)\n");
  assert.match(cli(["scan", empty, "--guard", GUARD]).stdout, /No pinned model ids found in 1 scanned file\./);
});

test("scan: no guard data is a clear error in the terminal and a warning (exit 0) in the Action", async () => {
  const r = cli(["scan", REPO, "--guard", join(tmpdir(), "no-such-guard.json")]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /could not read the guard data .* Nothing was checked/);
  const lines = [];
  const code = await scan({ _: ["scan"], format: "github", guard: join(tmpdir(), "no-such-guard.json") }, { out: (s) => lines.push(s), env: { GITHUB_WORKSPACE: REPO } });
  assert.equal(code, 0);
  assert.match(lines[0], /^::warning::clearbar scan could not read/);
});

test("scan: the github format writes the job summary with the same ready line (utm_source=action), the outputs and the fail flags", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scan-gh-"));
  const env = { GITHUB_WORKSPACE: REPO, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_OUTPUT: join(dir, "out.txt") };
  const lines = [];
  const code = await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01" }, { out: (s) => lines.push(s), env });
  assert.equal(code, 0);
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
  assert.match(summary, /^## clearbar scan$/m);
  assert.match(summary, /`openai\/gpt-5-pro` \| `src\/agent\.py:2` \| \*\*expires 2026-12-11 \(10 days\)\*\* · vendor replacement: `gpt-6\.1-sol \(reasoning\.mode: pro, Responses API\)` \(\$2 \/ \$10 per Mtok in\/out\) · \[vendor page\]/);
  for (const b of ["openai/gpt-6.1-sol", "openai/gpt-6.1-sol-pro", "openai/gpt-6.1-terra"]) assert.ok(summary.split("\n").some((l) => movesTo(l, b)), b);
  assert.match(summary, /utm_source=action/);
  assert.ok(!summary.includes("utm_source=scan"));
  assert.equal(readFileSync(env.GITHUB_OUTPUT, "utf8"), "pinned=6\nretired=4\nunlisted=1\nbeaten=1\n");
  assert.ok(lines.some((l) => l === "::warning file=src/agent.py,line=2::openai/gpt-5-pro is retired, expiring or not on the price list of 2026-11-30"));
  assert.equal(await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01", "fail-on-retired": "true" }, { out: () => {}, env: { GITHUB_WORKSPACE: REPO } }), 1);
  assert.equal(await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01", "fail-on-retired": "false" }, { out: () => {}, env: { GITHUB_WORKSPACE: REPO } }), 0);
  assert.equal(await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01", "fail-on-unlisted": "true" }, { out: () => {}, env: { GITHUB_WORKSPACE: REPO } }), 1);
});

test("run --example: the bundled rows run simulated with no file of your own", () => {
  const cwd = mkdtempSync(join(tmpdir(), "scan-example-"));
  const r = spawnSync(process.execPath, [BIN, "run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, CLEARBAR_FAKE_OFFLINE: "1" } });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--example: 100 bundled product reviews/);
  assert.match(r.stdout, /VERDICT/);
  const bad = spawnSync(process.execPath, [BIN, "run", "--example", "--data", "x.csv", "--baseline", "openai/gpt-6.1-sol", "--fake"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, CLEARBAR_FAKE_OFFLINE: "1" } });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--example brings its own rows/);
});

test("scan: a bare two-character id like \"o3\" is found (a grep of the repo finds it too)", async () => {
  const { mkdtempSync, writeFileSync, readFileSync: rf } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { listFiles, findIds, makeResolver } = await import("../src/scan.mjs");
  const dir = mkdtempSync(join(tmpdir(), "scan-o3-"));
  writeFileSync(join(dir, "a.py"), 'A = "o3"\nB = "go3"\nC = "o3x"\n');
  const guard = JSON.parse(rf(new URL("./fixtures/guard-v1.jsonl", import.meta.url), "utf8"));
  const found = findIds(dir, listFiles(dir), makeResolver(guard));
  const keys = [...(found.keys ? found.keys() : Object.keys(found))];
  assert.ok(keys.some((k) => /(^|\/)o3$/.test(k)), "o3 found: " + keys.join(","));
});

test("scan: a bare vendor-less id counts only in model context, never as a code identifier", async () => {
  const { listFiles, findIds, makeResolver } = await import("../src/scan.mjs");
  const guard = JSON.parse(readFileSync(GUARD, "utf8"));
  const ids = (files) => {
    const dir = mkdtempSync(join(tmpdir(), "scan-ctx-"));
    for (const [n, t] of Object.entries(files)) writeFileSync(join(dir, n), t);
    return Object.fromEntries([...findIds(dir, listFiles(dir), makeResolver(guard)).values()].map((e) => [e.id, e.where]));
  };
  // Code identifiers and paths: not pins.
  assert.deepEqual(ids({ "a.js": 'const o3 = 1;\nconst p = [o3, 2];\nimport x from "./o3.js";\nlet gpt5 = o3 + 1;\n' }), {});
  assert.equal(await scan({ _: ["scan", "."], guard: GUARD, today: "2026-12-01", "fail-on-retired": true }, { out: () => {}, cwd: mkdtempSync(join(tmpdir(), "scan-ctx-")) }), 0);
  // Quoted strings, and env / yaml / toml after = or :, are pins.
  assert.deepEqual(ids({ "a.js": 'const m = "o3";\nconst n = `gpt-5`;\n' }), { "openai/o3": ["a.js:1"], "openai/gpt-5": ["a.js:2"] });
  assert.deepEqual(ids({ ".env.example": "MODEL=o3\n" }), { "openai/o3": [".env.example:1"] });
  assert.deepEqual(ids({ "c.yaml": "model: o3\nlist:\n  - gpt-5\n" }), { "openai/o3": ["c.yaml:1"], "openai/gpt-5": ["c.yaml:3"] });
  assert.deepEqual(ids({ "c.toml": "model = o3\n" }), { "openai/o3": ["c.toml:1"] });
  // A vendor slug counts wherever it stands.
  assert.deepEqual(ids({ "a.py": "# moved off openai/o3 last week\n" }), { "openai/o3": ["a.py:1"] });
});

test("scan --format github: an id with a vendor replacement shows only the replacement's command", async () => {
  const dir = mkdtempSync(join(tmpdir(), "scan-gh5-"));
  writeFileSync(join(dir, "app.py"), 'MODEL = "openai/gpt-5"\n');
  const env = { GITHUB_WORKSPACE: dir, GITHUB_STEP_SUMMARY: join(dir, "summary.md") };
  await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01" }, { out: () => {}, env });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
  assert.match(summary, /^## clearbar scan$/m);
  // before 2026-12-11 the retiring id still answers, so it is the bar and the replacement a candidate.
  assert.ok(summary.split("\n").includes(moveLine("openai/gpt-5", "openai/gpt-6.1-sol")));
  assert.ok(!summary.split("\n").includes(runLine("openai/gpt-6.1-sol")), "the replacement is not the bar before the date");
  assert.match(summary.split("\n").find((l) => l.startsWith("| `openai/gpt-5`")), /Test `openai\/gpt-6\.1-sol` against cheaper models on your own rows: the command under \*Before you move\* below/);
});

test("scan --format github: one scanned file reads singular, with and without ids", async () => {
  for (const [body, re] of [['MODEL = "openai/gpt-5"\n', /1 pinned model id in 1 scanned file /], ["x = 1\n", /No pinned model ids found in 1 scanned file\./]]) {
    const dir = mkdtempSync(join(tmpdir(), "scan-gh1-"));
    writeFileSync(join(dir, "a.py"), body);
    const env = { GITHUB_WORKSPACE: dir, GITHUB_STEP_SUMMARY: join(dir, "summary.md") };
    await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01" }, { out: () => {}, env });
    const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
    assert.match(summary, re);
    assert.ok(!summary.includes("1 scanned files"));
  }
});

test("scan points to the switch Action in the terminal and the job summary", async () => {
  const r = cli(SCAN);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`uses: grain64-labs/clearbar/switch@<full-commit-sha> (pin by full commit SHA, not by tag; one workflow file: https://github.com/grain64-labs/clearbar?utm_source=scan&utm_campaign=switch#the-switch-action)`), r.stdout);
  const dir = mkdtempSync(join(tmpdir(), "scan-gh-"));
  const env = { GITHUB_WORKSPACE: REPO, GITHUB_STEP_SUMMARY: join(dir, "summary.md"), GITHUB_OUTPUT: join(dir, "out.txt") };
  await scan({ _: ["scan"], format: "github", guard: GUARD, today: "2026-12-01" }, { out: () => {}, env });
  const summary = readFileSync(env.GITHUB_STEP_SUMMARY, "utf8");
  assert.ok(summary.includes("**Every month, as a pull request:** add `uses: grain64-labs/clearbar/switch@<full-commit-sha>` to a workflow (pin by full commit SHA, not by tag"), summary);
  assert.match(summary, /utm_source=action&utm_campaign=switch#the-switch-action/);
});

test("scan: a dated row whose vendor page names no replacement prints 'no other model named' with the note, never 'none named'; one whose page points somewhere prints the note only", () => {
  const g = JSON.parse(readFileSync(GUARD, "utf8"));
  const note = "Microsoft lists Phi-4 for retirement on 2027-01-17 and names the same model on Foundry Managed Compute as its replacement, a hosting change, not another model. The 2026-12-31 date is OpenRouter's.";
  g.models.push({ id: "microsoft/phi-4", name: "Phi 4", exp: "2026-12-31", no_replacement: true, date_by: "openrouter", points_to: "the same model on Foundry Managed Compute", source_url: "https://learn.microsoft.com/en-us/azure/ai-foundry/concepts/model-lifecycle-retirement", note, price: { in: 0.000000065, out: 0.00000014 } });
  const dir = mkdtempSync(join(tmpdir(), "scan-nr-"));
  try {
    writeFileSync(join(dir, "app.py"), 'MODEL = "microsoft/phi-4"\n');
    const guardFile = join(dir, "guard.json");
    writeFileSync(guardFile, JSON.stringify(g));
    const out = cli(["scan", dir, "--guard", guardFile, "--today", "2026-12-01"]).stdout;
    assert.match(out, /^ {2}microsoft\/phi-4 {2}OpenRouter lists 2026-12-31 \(30 days\); not confirmed by the vendor/m);
    assert.ok(!/shuts down 2026-12-31/.test(out));
    const js = JSON.parse(cli(["scan", dir, "--guard", guardFile, "--today", "2026-12-01", "--format", "json"]).stdout);
    const row = js.ids.find((x) => x.id === "microsoft/phi-4");
    assert.ok(!("vendor_names_no_replacement" in row)); assert.equal(row.vendor_points_to, "the same model on Foundry Managed Compute"); assert.equal(row.date_by, "openrouter");
    assert.match(out, /^ {6}note: Microsoft lists Phi-4 for retirement on 2027-01-17 and names the same model on Foundry Managed Compute as its replacement/m);
    assert.ok(!out.includes("none named"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("scan: inclusionai ids are pinned ids too (two of them carry a shutdown date)", () => {
  const dir = mkdtempSync(join(tmpdir(), "scan-ia-"));
  try {
    writeFileSync(join(dir, "app.py"), 'MODEL = "inclusionai/ling-3.0-flash-vl"\n');
    const g = JSON.parse(readFileSync(GUARD, "utf8"));
    g.models.push({ id: "inclusionai/ling-3.0-flash-vl", name: "Ling 3.0 Flash VL", exp: "2026-12-15", no_replacement: true, date_by: "openrouter", no_vendor_page: true, source_url: "https://openrouter.ai/inclusionai/ling-3.0-flash-vl", note: "No vendor deprecation page found; OpenRouter's model page gives the date and names no replacement. The 2026-12-15 date is OpenRouter's.", price: { in: 0.00000006, out: 0.00000018 } });
    const gf = join(dir, "guard.json"); writeFileSync(gf, JSON.stringify(g));
    const out = cli(["scan", dir, "--guard", gf, "--today", "2026-12-01"]).stdout;
    assert.match(out, /^ {2}inclusionai\/ling-3\.0-flash-vl {2}OpenRouter lists 2026-12-15 \(14 days\); not confirmed by the vendor/m);
    assert.match(out, /OpenRouter's page: https:\/\/openrouter\.ai\/inclusionai\/ling-3\.0-flash-vl/);
    assert.match(out, /^ {6}note: No vendor deprecation page found; OpenRouter's model page gives the date and names no replacement\./m);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
