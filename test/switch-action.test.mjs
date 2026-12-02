// M11: the switch Action (switch/action.yml) end to end. Its real bash steps run as the runner would, on a copy of
// examples/switch-repo with a local bare "origin" and a 127.0.0.1 stand-in for the GitHub API; the verdict uses the
// fake transport (no key, no model call, no spend) and a fixed clock. The pull request's title, body and diff must
// equal the golden files exactly; a run where nothing clears writes the summary and makes no pull-request call; a 403
// from GitHub leaves the pushed branch and the patch; the canary keys appear in no log, summary, body or file.
// UPDATE_GOLDEN=1 rewrites the golden files (read them before you commit).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, cpSync, readdirSync, statSync, existsSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const ROOT = dirname(here("../package.json"));
const ACTION = join(ROOT, "switch");
const SAMPLE = join(ROOT, "examples/switch-repo");
const GOLD = here("./fixtures/switch");
const OR_KEY = "sk-or-v1-CANARY0559" + "a1b2c3d4e5f6";
const GH_TOKEN = "ghs_CANARY0559" + "tokentokentoken";

const yml = readFileSync(join(ACTION, "action.yml"), "utf8");
function steps() {
  const out = [];
  const parts = yml.split("      run: |\n").slice(1);
  for (const p of parts) {
    const lines = [];
    for (const l of p.split("\n")) { if (l.trim() && !l.startsWith("        ")) break; lines.push(l.slice(8)); }
    out.push(lines.join("\n"));
  }
  return out;
}

function sh(script, env, cwd) {
  return new Promise((res) => {
    const c = spawn("bash", ["-c", script], { env, cwd });
    let stdout = "", stderr = "";
    c.stdout.on("data", (d) => (stdout += d)); c.stderr.on("data", (d) => (stderr += d));
    c.on("close", (status) => res({ status, stdout, stderr }));
  });
}
const g = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8" });

function mockGitHub(mode = "ok") {
  const calls = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.setHeader("Content-Type", "application/json");
      if (req.method === "GET") return res.end("[]");
      if (mode === "forbidden") { res.statusCode = 403; return res.end(JSON.stringify({ message: "GitHub Actions is not permitted to create or approve pull requests." })); }
      res.statusCode = 201;
      res.end(JSON.stringify({ number: 7, html_url: "https://github.com/sample-org/reviews-app/pull/7" }));
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

/** A fresh clone of the sample repo with a bare origin; runs the Action's steps; returns everything it left behind. */
async function runAction(inputs, { mode = "ok", seedFiles = {} } = {}) {
  const t = mkdtempSync(join(tmpdir(), "cb-switch-"));
  const origin = join(t, "origin.git"), seed = join(t, "seed"), ws = join(t, "ws"), temp = join(t, "runner-temp");
  cpSync(SAMPLE, seed, { recursive: true });
  for (const [p, body] of Object.entries(seedFiles)) { mkdirSync(dirname(join(seed, p)), { recursive: true }); writeFileSync(join(seed, p), body); }
  g(t, "init", "-q", "--bare", "-b", "main", origin);
  g(seed, "init", "-q", "-b", "main");
  g(seed, "-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
  g(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "sample");
  g(seed, "push", "-q", origin, "main");
  g(t, "clone", "-q", origin, ws);
  const api = await mockGitHub(mode);
  const files = { out: join(t, "out.txt"), summary: join(t, "summary.md") };
  writeFileSync(files.out, ""); writeFileSync(files.summary, "");
  const base = {
    PATH: process.env.PATH, HOME: t, GITHUB_ACTION_PATH: ACTION, GITHUB_WORKSPACE: ws, RUNNER_TEMP: temp,
    GITHUB_OUTPUT: files.out, GITHUB_STEP_SUMMARY: files.summary, GITHUB_REPOSITORY: "sample-org/reviews-app",
    GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: "1234567890", GITHUB_API_URL: api.url,
    CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_FAKE_NOW: "2026-12-01T06:00:00.000Z", GIT_CONFIG_NOSYSTEM: "1",
  };
  const inp = { data: "", prompt: "", logs: "", labels: "", baseline: "", candidates: "auto", bar: "0.9", margin: "0.05", bill: "", volume: "", "max-spend": "2", paths: ".", "open-pr": "true", fake: "true", "openrouter-api-key": OR_KEY, "github-token": GH_TOKEN, ...inputs };
  const [s1, s2] = steps();
  const r1 = await sh(s1, { ...base, CB_DATA: inp.data, CB_PROMPT: inp.prompt, CB_LOGS: inp.logs, CB_LABELS: inp.labels, CB_BASELINE: inp.baseline, CB_CANDIDATES: inp.candidates, CB_BAR: inp.bar, CB_MARGIN: inp.margin, CB_BILL: inp.bill, CB_VOLUME: inp.volume, CB_MAX_SPEND: inp["max-spend"], CB_FAKE: inp.fake, CB_KEY: inp["openrouter-api-key"] }, ws);
  const o1 = Object.fromEntries(readFileSync(files.out, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const r2 = r1.status === 0
    ? await sh(s2, { ...base, OPENROUTER_API_KEY: OR_KEY, CB_DIR: o1.dir, CB_RESULT: o1.result, CB_PATHS: inp.paths, CB_OPEN_PR: inp["open-pr"], CB_BILL: inp.bill, CB_VOLUME: inp.volume, CB_DATA: inp.data, CB_PROMPT: inp.prompt, CB_LOGS: inp.logs, CB_LABELS: inp.labels, GITHUB_TOKEN: inp["github-token"] }, ws)
    : { status: null, stdout: "", stderr: "" };
  api.server.close();
  const outputs = Object.fromEntries(readFileSync(files.out, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return { t, ws, origin, dir: o1.dir, r1, r2, calls: api.calls, outputs, summary: readFileSync(files.summary, "utf8") };
}

function gold(name, actual) {
  const f = join(GOLD, name);
  if (process.env.UPDATE_GOLDEN === "1" || !existsSync(f)) writeFileSync(f, actual);
  assert.equal(actual, readFileSync(f, "utf8"), `${name} differs from the golden file`);
}

function everyFile(dir, acc = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) everyFile(p, acc); else acc.push(p);
  }
  return acc;
}

const DATA = { data: "evals/reviews.csv", prompt: "evals/prompt.txt", baseline: "openai/gpt-6.1-sol", bill: "500/mo" };

test("a candidate clears: the Action opens the pull request with this exact body and diff, from a pushed branch", async () => {
  const a = await runAction(DATA);
  assert.equal(a.r1.status, 0, a.r1.stderr);
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.outputs.verdict, "switch");
  const pick = a.outputs.pick;
  assert.ok(pick && pick !== "openai/gpt-6.1-sol");
  assert.equal(a.outputs["pull-request"], "https://github.com/sample-org/reviews-app/pull/7");
  const post = a.calls.find((c) => c.method === "POST");
  assert.ok(post, "a pull request was requested");
  assert.equal(post.url, "/repos/sample-org/reviews-app/pulls");
  assert.equal(post.auth, `Bearer ${GH_TOKEN}`, "the token goes in the Authorization header");
  assert.equal(post.body.base, "main");
  assert.equal(post.body.head, `clearbar/switch-gpt-6-1-sol-to-${pick.split("/")[1].replace(/[^a-z0-9]+/g, "-")}`);
  gold("pr-title.txt", post.body.title + "\n");
  gold("pr-body.md", post.body.body);
  // The branch on origin holds exactly the swap; the working tree is left as the checkout made it.
  const diff = g(a.ws, "diff", "--no-color", "main", `origin/${post.body.head}`);
  g(a.ws, "fetch", "-q", "origin");
  const pushed = g(a.ws, "diff", "--no-color", "origin/main", `origin/${post.body.head}`).stdout;
  gold("pr.diff", pushed);
  assert.equal(readFileSync(join(a.dir, "clearbar-switch.patch"), "utf8"), pushed, "the patch in the artifact is the same change");
  assert.equal(g(a.ws, "status", "--porcelain").stdout, "", "the checkout is clean afterwards");
  assert.ok(diff);
  assert.doesNotMatch(pushed, /\.github\/workflows\//, "GitHub refuses a push that changes workflow files with the workflow's own token, so the branch never touches them");
  assert.match(post.body.body, /\.github\/workflows\/clearbar\.yml:23\b.*by hand when you merge/, "the workflow's own baseline is named for a hand change");
  assert.match(post.body.body, /batch_backfill|gpt-6\.1-sol:nitro/, "the :nitro variant is listed for a hand change");
  assert.doesNotMatch(pushed, /\+.*gpt-6\.1-sol:nitro/, "the variant is not rewritten");
  assert.match(a.summary, /Pull request: https:\/\/github\.com\/sample-org\/reviews-app\/pull\/7/);
});

test("nothing clears: a job summary, no pull request, no branch, no change", async () => {
  const a = await runAction({ ...DATA, baseline: "deepseek/deepseek-v4.1-flash", candidates: "openai/gpt-6-luna" });
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.outputs.verdict, "keep");
  assert.equal(a.outputs["pull-request"], "");
  assert.equal(a.calls.length, 0, "no GitHub API call at all");
  assert.equal(g(a.ws, "ls-remote", "--heads", "origin").stdout.trim().split("\n").length, 1, "only main on origin");
  assert.equal(g(a.ws, "status", "--porcelain").stdout, "");
  gold("summary-keep.md", a.summary);
});

test("GitHub refuses the pull request (the default setting): the branch is pushed and the summary gives the setting, the one-click link and the patch", async () => {
  const a = await runAction(DATA, { mode: "forbidden" });
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.outputs["pull-request"], "");
  assert.match(a.summary, /GitHub did not let the workflow open the pull request/);
  assert.match(a.summary, /Allow GitHub Actions to create and approve pull requests/);
  assert.match(a.summary, /https:\/\/github\.com\/sample-org\/reviews-app\/compare\/main\.\.\.clearbar\/switch-gpt-6-1-sol-to-/);
  assert.ok(existsSync(join(a.dir, "clearbar-switch.patch")) && existsSync(join(a.dir, "pr-body.md")));
  assert.match(g(a.ws, "ls-remote", "--heads", "origin").stdout, /clearbar\/switch-/);
});

test("open-pr false: summary and patch, nothing pushed, the swap left in the working tree for your own step", async () => {
  const a = await runAction({ ...DATA, "open-pr": "false" });
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.calls.length, 0);
  assert.ok(readFileSync(join(a.dir, "clearbar-switch.patch"), "utf8").includes("+MODEL = "));
  assert.equal(g(a.ws, "ls-remote", "--heads", "origin").stdout.trim().split("\n").length, 1);
  assert.equal(g(a.ws, "status", "--porcelain").stdout.trim(), "M app/classify.py\n M config/llm.yaml", "the swap stays in the working tree; workflow files are never touched");
});

test("canary: neither the OpenRouter key nor the GitHub token appears in any log, summary, PR body, artifact file or commit", async () => {
  for (const a of [await runAction(DATA), await runAction(DATA, { mode: "forbidden" })]) {
    const texts = [a.r1.stdout, a.r1.stderr, a.r2.stdout, a.r2.stderr, a.summary, readFileSync(join(a.t, "out.txt"), "utf8"), ...a.calls.map((c) => JSON.stringify(c.body || ""))];
    for (const f of everyFile(a.t)) if (!f.includes(`${join("origin.git", "objects")}`) && !f.includes(join(".git", "objects"))) texts.push(readFileSync(f, "latin1"));
    texts.push(g(a.ws, "log", "--all", "-p").stdout);
    for (const s of texts) {
      assert.ok(!s.includes(OR_KEY), "OpenRouter key leaked");
      assert.ok(!s.includes(GH_TOKEN), "GitHub token leaked");
    }
  }
});

test("action.yml: the verdict runs outside the repository, the key reaches only the verdict step, the report is an artifact", () => {
  const [s1, s2] = steps();
  assert.match(s1, /cd "\$out"/);
  assert.match(s2, /unset OPENROUTER_API_KEY/);
  assert.doesNotMatch(s2, /CB_KEY|openrouter-api-key/);
  assert.match(yml, /uses: actions\/upload-artifact@v4/);
  assert.match(yml, /name: clearbar-verdict/);
  for (const k of ["data:", "prompt:", "logs:", "labels:", "baseline:", "candidates:", "bar:", "bill:", "max-spend:", "open-pr:", "fake:", "openrouter-api-key:", "github-token:"]) assert.ok(yml.includes("  " + k), k);
});

// Log mode (M10 rule): without decisions a log run gives agreement only and never opens a pull request; with the
// committed decisions file the labelled verdict drives the same switch.
const LABELS = ["billing", "shipping", "refund"];
const LOG = Array.from({ length: 120 }, (_, i) => JSON.stringify({ model: "openai/gpt-6.1-sol", messages: [{ role: "user", content: `Ticket ${i} about ${LABELS[i % 3]}` }, { role: "assistant", content: LABELS[i % 3] }], usage: { prompt_tokens: 30, completion_tokens: 2 } })).join("\n") + "\n";
const LOGS = { logs: "logs/calls.jsonl", candidates: "openai/gpt-6-luna", bill: "500/mo" };

test("logs without decisions: agreement only, the summary says how to decide the rows, no pull request, no change", async () => {
  const a = await runAction(LOGS, { seedFiles: { "logs/calls.jsonl": LOG } });
  assert.equal(a.r1.status, 0, a.r1.stderr);
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.outputs.verdict, "agreement");
  assert.equal(a.calls.length, 0);
  assert.match(a.summary, /Agreement only, no pull request/);
  assert.match(a.summary, /commit the `clearbar-labels\.json` it downloads, and set `labels:`/);
  assert.equal(g(a.ws, "status", "--porcelain").stdout, "");
  assert.equal(g(a.ws, "ls-remote", "--heads", "origin").stdout.trim().split("\n").length, 1);
});

test("logs with the committed decisions: the labelled verdict opens the pull request that swaps the id", async () => {
  const first = await runAction(LOGS, { seedFiles: { "logs/calls.jsonl": LOG } });
  const result = JSON.parse(readFileSync(join(first.dir, "clearbar-result.json"), "utf8"));
  // The candidate's answer is right on every row where it differs from the logged one.
  const decisions = Object.fromEntries((result.disagreements || []).map((d) => [d.row, { reference_right: false, right: ["openai/gpt-6-luna"] }]));
  assert.ok(Object.keys(decisions).length > 0, "the fake run leaves rows to decide");
  const labels = JSON.stringify({ schema: "clearbar.labels.v1", decisions });
  const a = await runAction({ ...LOGS, labels: "evals/clearbar-labels.json" }, { seedFiles: { "logs/calls.jsonl": LOG, "evals/clearbar-labels.json": labels } });
  assert.equal(a.r1.status, 0, a.r1.stderr);
  assert.equal(a.r2.status, 0, a.r2.stderr);
  assert.equal(a.outputs.result, "clearbar-labelled.json");
  assert.equal(a.outputs.verdict, "switch", a.summary);
  const post = a.calls.find((c) => c.method === "POST");
  assert.ok(post, "a pull request is opened");
  assert.match(post.body.title, /^Switch openai\/gpt-6\.1-sol to openai\/gpt-6-luna/);
  const pushed = g(a.ws, "diff", "origin/main", "origin/" + post.body.head).stdout;
  assert.match(pushed, /\+MODEL = "openai\/gpt-6-luna"/);
  assert.doesNotMatch(pushed, /logs\/calls\.jsonl|clearbar-labels\.json/, "the log and the decisions file are never rewritten");
});
