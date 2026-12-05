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
async function runAction(inputs, { mode = "ok", seedFiles = {}, ws: reuse = null, event = null } = {}) {
  const t = reuse ? reuse.t : mkdtempSync(join(tmpdir(), "cb-switch-"));
  const origin = join(t, "origin.git"), seed = join(t, "seed"), ws = join(t, "ws"), temp = join(t, "runner-temp");
  if (!reuse) {
    cpSync(SAMPLE, seed, { recursive: true });
    for (const [p, body] of Object.entries(seedFiles)) { mkdirSync(dirname(join(seed, p)), { recursive: true }); writeFileSync(join(seed, p), body); }
    g(t, "init", "-q", "--bare", "-b", "main", origin);
    g(seed, "init", "-q", "-b", "main");
    g(seed, "-c", "user.name=t", "-c", "user.email=t@t", "add", "-A");
    g(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "sample");
    g(seed, "push", "-q", origin, "main");
    g(t, "clone", "-q", origin, ws);
  }
  const api = await mockGitHub(mode);
  const files = { out: join(t, "out.txt"), summary: join(t, "summary.md") };
  writeFileSync(files.out, ""); writeFileSync(files.summary, "");
  const base = {
    PATH: process.env.PATH, HOME: t, GITHUB_ACTION_PATH: ACTION, GITHUB_WORKSPACE: ws, RUNNER_TEMP: temp,
    GITHUB_OUTPUT: files.out, GITHUB_STEP_SUMMARY: files.summary, GITHUB_REPOSITORY: "sample-org/reviews-app",
    GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: "1234567890", GITHUB_API_URL: api.url,
    GITHUB_WORKFLOW_REF: "sample-org/reviews-app/.github/workflows/clearbar.yml@refs/heads/main",
    CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_FAKE_NOW: "2026-12-01T06:00:00.000Z", GIT_CONFIG_NOSYSTEM: "1",
  };
  if (event) {
    const ev = join(t, "event.json");
    writeFileSync(ev, JSON.stringify(event.payload));
    Object.assign(base, { GITHUB_EVENT_NAME: event.name, GITHUB_EVENT_PATH: ev, GITHUB_SHA: event.payload.after });
  }
  const inp = { data: "", prompt: "", logs: "", labels: "", baseline: "", candidates: "auto", bar: "0.9", margin: "0.05", bill: "", volume: "", "max-spend": "2", paths: ".", "open-pr": "true", fake: "true", "openrouter-api-key": OR_KEY, "github-token": GH_TOKEN, ...inputs };
  const [s0, s1, s2] = steps();
  // The run counts as one with a model call when the verdict step runs at all (fake or real: the same calls).
  const r0 = await sh(s0, { ...base, OPENROUTER_API_KEY: OR_KEY, CB_BASELINE: inp.baseline, CB_PATHS: inp.paths, CB_DATA: inp.data, CB_PROMPT: inp.prompt, CB_LOGS: inp.logs, CB_LABELS: inp.labels }, ws);
  const o0 = Object.fromEntries(readFileSync(files.out, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  if (r0.status !== 0 || o0.go !== "true") {
    api.server.close();
    return { t, ws, origin, r0, r1: null, r2: null, calls: api.calls, outputs: o0, summary: readFileSync(files.summary, "utf8"), verdictRan: false };
  }
  const r1 = await sh(s1, { ...base, CB_DATA: inp.data, CB_PROMPT: inp.prompt, CB_LOGS: inp.logs, CB_LABELS: inp.labels, CB_BASELINE: o0.baseline, CB_CANDIDATES: inp.candidates, CB_BAR: inp.bar, CB_MARGIN: inp.margin, CB_BILL: inp.bill, CB_VOLUME: inp.volume, CB_MAX_SPEND: inp["max-spend"], CB_FAKE: inp.fake, CB_KEY: inp["openrouter-api-key"] }, ws);
  const o1 = Object.fromEntries(readFileSync(files.out, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const r2 = r1.status === 0 && o1.result
    ? await sh(s2, { ...base, OPENROUTER_API_KEY: OR_KEY, CB_DIR: o1.dir, CB_RESULT: o1.result, CB_PATHS: inp.paths, CB_OPEN_PR: inp["open-pr"], CB_BILL: inp.bill, CB_VOLUME: inp.volume, CB_DATA: inp.data, CB_PROMPT: inp.prompt, CB_LOGS: inp.logs, CB_LABELS: inp.labels, CB_BASELINE_INPUT: inp.baseline, GITHUB_TOKEN: inp["github-token"] }, ws)
    : { status: null, stdout: "", stderr: "" };
  api.server.close();
  const outputs = Object.fromEntries(readFileSync(files.out, "utf8").trim().split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  return { t, ws, origin, dir: o1.dir, r0, r1, r2, calls: api.calls, outputs, summary: readFileSync(files.summary, "utf8"), verdictRan: true };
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

const DATA = { data: "evals/reviews.csv", prompt: "evals/prompt.txt", baseline: "openai/gpt-6.1-sol", volume: "1.5m/mo" };

test("a candidate clears: the Action opens the pull request with this exact body and diff, from a pushed branch", async () => {
  // The sample workflow's own inputs: no baseline: line (CHE-616: GITHUB_WORKFLOW_REF is set, as GitHub always does).
  const a = await runAction({ ...DATA, baseline: "" });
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
  // CHE-612: the sample workflow has no baseline: line, so there is nothing to edit by hand after the merge.
  assert.match(post.body.body.split("### What this pull request changes\n\n")[1].split("\n")[0], /^- `app\/classify\.py:5`/);
  assert.doesNotMatch(post.body.body, /After you merge, set `baseline:/);
  assert.match(post.body.body, /batch_backfill|gpt-6\.1-sol:nitro/, "the :nitro variant is listed for a hand change");
  assert.doesNotMatch(pushed, /\+.*gpt-6\.1-sol:nitro/, "the variant is not rewritten");
  assert.match(a.summary, /Pull request: https:\/\/github\.com\/sample-org\/reviews-app\/pull\/7/);
});

test("nothing clears: a job summary, no pull request, no branch, no change", async () => {
  const a = await runAction({ ...DATA, baseline: "deepseek/deepseek-v4.1-flash", candidates: "openai/gpt-6-luna" }, { seedFiles: { "config/cheap.yaml": "model: deepseek/deepseek-v4.1-flash\n" } });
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
  const [s0, s1, s2] = steps();
  assert.match(s0, /unset OPENROUTER_API_KEY/);
  assert.doesNotMatch(s0, /CB_KEY|openrouter-api-key/);
  assert.match(yml, /- id: verdict\n      if: steps\.precheck\.outputs\.go == 'true'/);
  assert.match(yml, /- id: switch\n      if: steps\.precheck\.outputs\.go == 'true' && steps\.verdict\.outputs\.result != ''/);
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

// ---- CHE-602 (Critique M11 pass 1) ----
const sha = (ws, ref = "HEAD") => g(ws, "rev-parse", ref).stdout.trim();
function commitPush(ws, msg) {
  g(ws, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", msg);
  g(ws, "push", "-q", "origin", "main");
}

// A workflow that sets baseline: (the sample leaves it out since CHE-612): the buyer whose code pins several ids.
const WF = ".github/workflows/clearbar.yml";
const PINNED_WF = readFileSync(join(SAMPLE, WF), "utf8").replace(/( *)prompt: evals\/prompt\.txt\n/, "$&$1baseline: openai/gpt-6.1-sol\n");
const PINNED_LINE = PINNED_WF.split("\n").findIndex((l) => /^\s*baseline: /.test(l)) + 1;

test("item 1: switch, merge, run again: the second run makes no model call, exits 0 and names the line to change", async () => {
  assert.ok(PINNED_LINE > 0);
  const first = await runAction(DATA, { seedFiles: { [WF]: PINNED_WF } });
  const post = first.calls.find((c) => c.method === "POST");
  const pick = first.outputs.pick;
  g(first.ws, "fetch", "-q", "origin");
  const before = sha(first.ws);
  g(first.ws, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-edit", `origin/${post.body.head}`);
  g(first.ws, "push", "-q", "origin", "main");
  const merged = await runAction(DATA, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  assert.equal(merged.r0.status, 0, merged.r0.stderr);
  assert.equal(merged.verdictRan, false, "no verdict step, so no model call and no spend");
  assert.equal(merged.outputs.go, "false");
  assert.equal(merged.outputs.verdict, "skipped");
  assert.equal(merged.calls.length, 0);
  assert.match(merged.summary, new RegExp(`Already switched to \`${pick.replace(/[./]/g, "\\$&")}\``));
  assert.match(merged.summary, /pinned in `app\/classify\.py:5`, `config\/llm\.yaml:3`/);
  assert.match(merged.summary, new RegExp(`Set \`baseline: ${pick.replace(/[./]/g, "\\$&")}\` in \`\\.github/workflows/clearbar\\.yml\` \\(line ${PINNED_LINE}\\)`));
  // CHE-612 item 2: the skip is also an annotation on the run page, not only a line in a summary nobody opens.
  assert.match(merged.r0.stdout, new RegExp(`^::warning file=\\.github/workflows/clearbar\\.yml,line=${PINNED_LINE},title=Clearbar re-check skipped::clearbar: openai/gpt-6\\.1-sol is no longer pinned`, "m"));
  assert.match(merged.summary, /No model was called and nothing was spent/);
  assert.doesNotMatch(merged.summary, /environment variable or a secret/);
  // Once the workflow names the new id, the monthly re-check runs again from it.
  // (Here the pick is already the cheapest current model: nothing to test is a green Keep, not a red job.)
  const again = await runAction({ ...DATA, baseline: pick }, { ws: first });
  assert.equal(again.verdictRan, true);
  assert.equal(again.r1.status, 0, again.r1.stderr);
  assert.equal(again.outputs.verdict, "keep");
  assert.equal(again.calls.length, 0);
  assert.match(again.summary, /\*\*Keep `[^`]+`\.\*\* No current model on the OpenRouter list is cheaper, so there was nothing to test: no model was called and nothing was spent\./);
});

test("item 1: with data and no baseline, the baseline is the one OpenRouter id the code pins", async () => {
  const a = await runAction({ ...DATA, baseline: "" });
  assert.equal(a.r0.status, 0, a.r0.stderr);
  assert.equal(a.outputs.baseline, "openai/gpt-6.1-sol", "the :nitro variant folds into the same id");
  assert.equal(a.outputs.verdict, "switch", a.summary);
});

test("item 2: a push that changes no model id and not the rows makes no model call; one that does, runs", async () => {
  const first = await runAction(DATA, { "open-pr": "false" });
  g(first.ws, "checkout", "-q", "--", ".");
  const push = async (edit) => {
    const before = sha(first.ws);
    edit();
    commitPush(first.ws, "change");
    return runAction(DATA, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  };
  const py = join(first.ws, "app/classify.py");
  const code = await push(() => writeFileSync(py, readFileSync(py, "utf8").replace("temperature=0", "temperature=0, timeout=30")));
  assert.equal(code.verdictRan, false);
  assert.equal(code.outputs.verdict, "skipped");
  assert.equal(code.calls.length, 0);
  assert.match(code.summary, /this push changed no model id and not your rows\*\* \(1 file: `app\/classify\.py`\)\. No model was called and nothing was spent\./);
  const csv = join(first.ws, "evals/reviews.csv");
  const rows = await push(() => writeFileSync(csv, readFileSync(csv, "utf8") + "\n"));
  assert.equal(rows.verdictRan, true, "the rows changed");
  g(first.ws, "checkout", "-q", "--", ".");
  const yaml = join(first.ws, "config/llm.yaml");
  const id = await push(() => writeFileSync(yaml, readFileSync(yaml, "utf8").replace("openai/gpt-6.1-sol:nitro", "openai/gpt-6.1-sol")));
  assert.equal(id.verdictRan, true, "a model id changed");
  // A first push (no parent to compare with) always runs.
  const fresh = await runAction(DATA, { event: { name: "push", payload: { before: "0".repeat(40), after: "x" } } });
  assert.equal(fresh.verdictRan, true);
});

test("item 5: each summary kind's text: plain reasons, 'Do not merge' only on a pull request, agreement's report line", async () => {
  const { plainWhy } = await import("../src/switch.mjs");
  assert.equal(plainWhy({ outcome: "wrong", reason: "equals positive failed", expected: "positive" }), 'answered something other than "positive"');
  assert.equal(plainWhy({ outcome: "wrong", reason: "icontains refund failed" }), 'does not contain "refund" (any case)');
  assert.equal(plainWhy({ outcome: "wrong", reason: "not-contains sorry failed" }), 'contains "sorry", which this row rules out');
  assert.equal(plainWhy({ outcome: "invalid", reason: "empty output", attempts: 3 }), "unusable answer: empty output (after 3 tries)");
  const pr = await runAction(DATA);
  const post = pr.calls.find((c) => c.method === "POST");
  assert.match(post.body.body, /Do not merge this one\./);
  assert.doesNotMatch(post.body.body + pr.summary, /equals \S+ failed/);
  const keep = await runAction({ ...DATA, baseline: "deepseek/deepseek-v4.1-flash", candidates: "openai/gpt-6-luna" }, { seedFiles: { "config/cheap.yaml": "model: deepseek/deepseek-v4.1-flash\n" } });
  assert.match(keep.summary, /^\*\*Keep `deepseek/m);
  assert.doesNotMatch(keep.summary, /Do not merge/);
  const agr = await runAction(LOGS, { seedFiles: { "logs/calls.jsonl": LOG } });
  assert.doesNotMatch(agr.summary, /Do not merge/);
  assert.match(agr.summary, /The full report \(every row where a model differs, every model\)/);
  assert.doesNotMatch(agr.summary, /every failed row|mark each row/);
});

test("item 3: the agreement summary gives the CLI's count of decisions, not every differing row", async () => {
  const { summaryText } = await import("../src/switch.mjs");
  const r = { mode: "agreement", baseline: "openai/gpt-6.1-sol", decisions_lead: "openai/gpt-6-luna", decisions_needed: 10, decisions_optional: 55,
    disagreements: Array.from({ length: 65 }), models: [], dataset: { rows: 200, file: "logs-200.jsonl" }, threshold: 0.9, retries: 2, run_cost_usd: 0 };
  const s = summaryText(r, { unsettled: [] }, { action: "none", why: "agreement" }, []);
  assert.match(s, /10 decisions settle openai\/gpt-6-luna\. 55 more would also score the others \(optional\)\./);
  assert.match(s, /mark the rows labelled \*decision needed\* \(listed first: the 10 that settle openai\/gpt-6-luna\)/);
  assert.doesNotMatch(s, /65 rows/);
});

// ---- CHE-612 (Critique M11 pass 2) ----
test("CHE-612 item 2: the sample (no baseline:) switches, is merged, and the next run tests from the new id, exit 0", async () => {
  assert.doesNotMatch(readFileSync(join(SAMPLE, WF), "utf8"), /^\s*baseline:/m, "the sample workflow leaves baseline: out");
  const NOBASE = { ...DATA, baseline: "" };
  const first = await runAction(NOBASE);
  assert.equal(first.outputs.baseline, "openai/gpt-6.1-sol");
  assert.equal(first.outputs.verdict, "switch", first.summary);
  const post = first.calls.find((c) => c.method === "POST");
  assert.doesNotMatch(post.body.body, /set `baseline:/, "nothing to edit by hand after the merge");
  const pick = first.outputs.pick;
  g(first.ws, "fetch", "-q", "origin");
  const before = sha(first.ws);
  g(first.ws, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-edit", `origin/${post.body.head}`);
  g(first.ws, "push", "-q", "origin", "main");
  assert.match(readFileSync(join(first.ws, "config/llm.yaml"), "utf8"), /openai\/gpt-6\.1-sol:nitro/, "the variant stays behind");
  // CHE-618: the merge push itself is skipped (no paid run, no second PR); the scheduled run tests from the new id.
  const after = await runAction(NOBASE, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  assert.equal(after.r0.status, 0, after.r0.stdout + after.r0.stderr);
  assert.equal(after.outputs.go, "false");
  assert.equal(after.verdictRan, false);
  // The scheduled run a month later tests from the merged id, with no push range to read.
  const monthly = await runAction(NOBASE, { ws: first, event: { name: "schedule", payload: {} } });
  assert.equal(monthly.r0.status, 0, monthly.r0.stderr);
  assert.equal(monthly.outputs.go, "true");
  assert.equal(monthly.outputs.baseline, pick, "the next run tests from the merged id");
  assert.match(monthly.r0.stdout, /Variants or dated forms of other ids are not counted: config\/llm\.yaml:6/);
  assert.equal(monthly.verdictRan, true);
  assert.equal(monthly.r1.status, 0, monthly.r1.stderr);
});

test("CHE-612 item 2: the default-baseline count and the 'Already switched' check read a variant the same way", async () => {
  const { pinnedIds, baseId } = await import("../src/precheck.mjs");
  assert.equal(baseId("openai/gpt-6.1-sol:nitro"), "openai/gpt-6.1-sol");
  assert.equal(baseId("openai/gpt-4o-2024-08-06"), "openai/gpt-4o");
  assert.equal(baseId("anthropic/claude-haiku-5.5"), "anthropic/claude-haiku-5.5");
  const t = mkdtempSync(join(tmpdir(), "cb-pins-"));
  mkdirSync(join(t, "config"));
  writeFileSync(join(t, "config/llm.yaml"), "a:\n  model: anthropic/claude-haiku-5.5\nb:\n  model: openai/gpt-6.1-sol:nitro\n");
  const ids = pinnedIds(t, ["."], []);
  const sol = ids.find((x) => x.id === "openai/gpt-6.1-sol");
  assert.deepEqual(sol.exact, []);
  assert.deepEqual(sol.variants, ["config/llm.yaml:4"]);
  assert.deepEqual(ids.find((x) => x.id === "anthropic/claude-haiku-5.5").exact, ["config/llm.yaml:2"]);
});

test("CHE-612 item 1: the sample workflow is a complete file (name, on with three triggers, permissions, jobs) and the README shows it verbatim", async () => {
  const { parseYaml } = await import("../src/yaml.mjs");
  const { workflowSample } = await import("../src/workflow-sample.mjs");
  const { VERSION } = await import("../src/version.mjs");
  const text = workflowSample();
  const y = parseYaml(text);
  assert.equal(y.name, "clearbar");
  assert.ok(y.on && typeof y.on === "object", "a non-empty on:");
  assert.deepEqual(Object.keys(y.on).sort(), ["push", "schedule", "workflow_dispatch"]);
  assert.equal(y.on.schedule[0].cron, "0 6 1 * *");
  assert.deepEqual(y.permissions, { contents: "write", "pull-requests": "write" });
  assert.equal(y.jobs.verdict.steps[1].uses, `grain64-labs/clearbar/switch@${VERSION}`);
  assert.equal(readFileSync(join(SAMPLE, WF), "utf8"), text, "the sample repo pins the release tag");
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  assert.ok(readme.includes("```yaml\n" + text + "```"), "the README's workflow block is the sample file, word for word");
});

// ---- CHE-616 (Critic on v32): GitHub always sets GITHUB_WORKFLOW_REF ----
test("CHE-616: the PR names the workflow's baseline: line to edit only when the workflow sets baseline", async () => {
  const unset = await runAction({ ...DATA, baseline: "" });
  assert.equal(unset.outputs.verdict, "switch", unset.summary);
  const body0 = unset.calls.find((c) => c.method === "POST").body.body;
  assert.doesNotMatch(body0, /After you merge, set `baseline:/, "no baseline: line, nothing to edit by hand");
  assert.doesNotMatch(body0, /\.github\/workflows\/clearbar\.yml/);
  const set = await runAction(DATA);
  assert.equal(set.outputs.verdict, "switch", set.summary);
  const body1 = set.calls.find((c) => c.method === "POST").body.body;
  assert.match(body1.split("### What this pull request changes\n\n")[1].split("\n")[0], new RegExp(`^- \\*\\*After you merge, set \`baseline: ${set.outputs.pick.replace(/[.]/g, "\\.")}\` in \`\\.github/workflows/clearbar\\.yml\` by hand\\.`));
});

// ---- CHE-618 (Critique M11 pass 3) ----
const NOBASE = { ...DATA, baseline: "" };
const esc = (x) => x.replace(/[./]/g, "\\$&");
async function switchedAndMerged(inputs = NOBASE, how = "merge") {
  const first = await runAction(inputs);
  assert.equal(first.outputs.verdict, "switch", first.summary);
  const post = first.calls.find((c) => c.method === "POST");
  g(first.ws, "fetch", "-q", "origin");
  const before = sha(first.ws);
  const id = (...a) => g(first.ws, "-c", "user.name=t", "-c", "user.email=t@t", ...a);
  if (how === "merge") id("merge", "-q", "--no-ff", "--no-edit", `origin/${post.body.head}`);
  else if (how === "squash") {
    // A squash merge that uses the pull request's title and text as the commit message (a GitHub setting).
    id("merge", "-q", "--squash", `origin/${post.body.head}`);
    id("commit", "-q", "-m", post.body.title, "-m", post.body.body);
  } else {
    // CHE-622: squash default message "Pull request title": the title line and the PR number only, no trailer.
    id("merge", "-q", "--squash", `origin/${post.body.head}`);
    id("commit", "-q", "-m", `${how === "title-edited" ? "Cheaper model for reviews" : post.body.title} (#12)`);
  }
  g(first.ws, "push", "-q", "origin", "main");
  return { first, post, before, pick: first.outputs.pick };
}

test("CHE-618 item 1: the push that merges the Clearbar PR makes no model call and opens no second PR; the schedule tests the new id", async () => {
  for (const how of ["merge", "squash"]) {
    const { first, post, before, pick } = await switchedAndMerged(NOBASE, how);
    if (how === "merge") assert.match(g(first.ws, "log", "-1", "--format=%B", `origin/${post.body.head}`).stdout, new RegExp(`^Clearbar-Switch: openai/gpt-6\\.1-sol -> ${esc(pick)}$`, "m"), "the switch commit carries the trailer");
    assert.match(post.body.body, new RegExp(`<!-- Clearbar-Switch: openai/gpt-6\\.1-sol -> ${esc(pick)} -->\\n$`));
    assert.match(post.body.body, /Merging it starts no new run/);
    const merged = await runAction(NOBASE, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
    assert.equal(merged.r0.status, 0, merged.r0.stderr);
    assert.equal(merged.outputs.go, "false", how);
    assert.equal(merged.outputs.verdict, "skipped");
    assert.equal(merged.verdictRan, false, "no verdict step: 0 calls, nothing spent");
    assert.equal(merged.calls.length, 0, "no GitHub call, so no second pull request");
    assert.match(merged.summary, new RegExp(`Nothing to re-check: this push is the Clearbar switch you merged\\*\\* \\(\`openai/gpt-6\\.1-sol\` → \`${esc(pick)}\`\\)\\. No model was called and nothing was spent\\.`));
    assert.match(merged.summary, new RegExp(`The next run tests from \`${esc(pick)}\`: on its schedule, or now from the Actions tab`));
    // A manual run (workflow_dispatch) tests from the new id at once.
    const manual = await runAction(NOBASE, { ws: first, event: { name: "workflow_dispatch", payload: {} } });
    assert.equal(manual.outputs.go, "true");
    assert.equal(manual.outputs.baseline, pick);
  }
});

test("CHE-618 item 1: the push event's commit messages are enough (a depth-1 checkout has no history)", async () => {
  const { switchTrailers, onlySwitch } = await import("../src/precheck.mjs");
  const t = mkdtempSync(join(tmpdir(), "cb-trailer-"));
  const ev = { commits: [{ message: "Switch a to b\n\nOpened by the Clearbar Action.\n\nClearbar-Switch: openai/gpt-6.1-sol -> anthropic/claude-haiku-5.5" }, { message: "Merge pull request #7" }] };
  const tr = switchTrailers(t, ev, "a".repeat(40), "b".repeat(40));
  assert.deepEqual(tr, [{ from: "openai/gpt-6.1-sol", to: "anthropic/claude-haiku-5.5" }]);
  const p = { relevant: true, rowsHit: false, trailers: tr, ids: ["openai/gpt-6.1-sol", "anthropic/claude-haiku-5.5"] };
  assert.equal(onlySwitch(p), true);
  assert.equal(onlySwitch({ ...p, rowsHit: true }), false, "the rows changed too: run");
  assert.equal(onlySwitch({ ...p, ids: [...p.ids, "mistralai/ministral-3b-2512"] }), false, "another id changed by hand in the same push: run");
  assert.equal(onlySwitch({ ...p, trailers: [] }), false, "no trailer: a hand edit, run");
});

test("CHE-618 item 1: a hand edit of a pinned id still runs the verdict", async () => {
  const first = await runAction(NOBASE, { event: { name: "schedule", payload: {} } });
  const before = sha(first.ws);
  const f = join(first.ws, "app/classify.py");
  writeFileSync(f, readFileSync(f, "utf8").replace("openai/gpt-6.1-sol", "openai/gpt-6-luna"));
  const c = join(first.ws, "config/llm.yaml");
  writeFileSync(c, readFileSync(c, "utf8").replace("model: openai/gpt-6.1-sol\n", "model: openai/gpt-6-luna\n"));
  commitPush(first.ws, "use luna");
  const hand = await runAction(NOBASE, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  assert.equal(hand.outputs.go, "true", hand.summary);
  assert.equal(hand.outputs.baseline, "openai/gpt-6-luna");
  assert.equal(hand.verdictRan, true);
});

test("CHE-618 item 1: with baseline: set, the merge push still names the line to change (Already switched)", async () => {
  const PIN = { ...DATA };
  const first = await runAction(PIN, { seedFiles: { [WF]: PINNED_WF } });
  const post = first.calls.find((c) => c.method === "POST");
  g(first.ws, "fetch", "-q", "origin");
  const before = sha(first.ws);
  g(first.ws, "-c", "user.name=t", "-c", "user.email=t@t", "merge", "-q", "--no-ff", "--no-edit", `origin/${post.body.head}`);
  g(first.ws, "push", "-q", "origin", "main");
  const merged = await runAction(PIN, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  assert.equal(merged.verdictRan, false);
  assert.match(merged.summary, /Already switched to/);
  assert.match(merged.r0.stdout, /::warning file=\.github\/workflows\/clearbar\.yml/);
});

test("CHE-618 item 2: the sample's saving stays true in the month after a merge (volume, not bill)", async () => {
  const sample = readFileSync(join(SAMPLE, WF), "utf8");
  assert.doesNotMatch(sample, /^\s*bill:/m, "the sample uses volume:, which does not change with the model");
  assert.match(sample, /^\s*volume: 1\.5m\/mo/m);
  for (const f of [join(ROOT, "README.md")]) assert.doesNotMatch(readFileSync(f, "utf8").split("## The switch Action")[1] || "", /^\s*bill: 500\/mo/m);
  const { first, pick } = await switchedAndMerged({ ...NOBASE, candidates: "anthropic/claude-haiku-5.5" });
  // The month after: the new model is the baseline; force a cheaper candidate so a second verdict is due.
  const second = await runAction({ ...NOBASE, candidates: "auto" }, { ws: first, event: { name: "schedule", payload: {} } });
  assert.equal(second.outputs.baseline, pick);
  const res = JSON.parse(readFileSync(join(second.dir, "clearbar-result.json"), "utf8"));
  const base = res.models.find((m) => m.is_baseline);
  if (second.outputs.verdict === "switch") {
    const p = res.models.find((m) => m.model === second.outputs.pick);
    const r2 = (x) => Math.round(x * 100) / 100;
    const body = second.calls.find((c) => c.method === "POST").body.body;
    const m = /\*\*At 1,500,000 tasks a month:\*\* \$([\d,.]+) becomes \$([\d,.]+), saving \*\*\$([\d,.]+) a month\*\*/.exec(body);
    assert.ok(m, body.slice(0, 900));
    const num = (x) => Number(x.replace(/,/g, ""));
    assert.equal(num(m[1]), r2(base.cost_per_success * 1.5e6), "the bill is the new baseline's, at the current cost");
    assert.ok(Math.abs(num(m[3]) - r2(base.cost_per_success * 1.5e6 * (1 - p.cost_per_success / base.cost_per_success))) <= 0.01, "saving = bill x (1 - new/old)");
  } else assert.fail(`expected a second switch verdict to check, got ${second.outputs.verdict}`);
});

test("CHE-618 item 2: with bill:, the PR says the bill after the merge and how to keep the next saving true", async () => {
  const a = await runAction({ ...NOBASE, volume: "", bill: "500/mo" });
  const body = a.calls.find((c) => c.method === "POST").body.body;
  const m = /\*\*On a \$500\/month bill for this task:\*\* \$([\d.]+) a month/.exec(body);
  assert.ok(m);
  assert.match(body, new RegExp(`After you merge, this task's bill is about \\$${m[1].replace(".", "\\.")} a month, so the workflow's \`bill:\` no longer fits: set \`volume:\``));
});

// ---- CHE-622: the squash setting "Pull request title" drops the Clearbar-Switch: line ----
test("CHE-622: a title-only squash merge of the Clearbar PR still skips green with 0 calls", async () => {
  const { first, before, pick } = await switchedAndMerged(NOBASE, "title");
  const msg = g(first.ws, "log", "-1", "--format=%B").stdout;
  assert.doesNotMatch(msg, /Clearbar-Switch/, "the fixture's commit has no trailer");
  assert.match(msg, /^Switch openai\/gpt-6\.1-sol to .+ less per successful task \(#12\)\n*$/);
  const merged = await runAction(NOBASE, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws), head_commit: { message: msg } } } });
  assert.equal(merged.r0.status, 0, merged.r0.stderr);
  assert.equal(merged.outputs.go, "false", merged.summary);
  assert.equal(merged.verdictRan, false, "0 calls, nothing spent");
  assert.equal(merged.calls.length, 0, "no second pull request");
  assert.match(merged.summary, new RegExp(`this push is the Clearbar switch you merged\\*\\* \\(\`openai/gpt-6\\.1-sol\` → \`${esc(pick)}\`\\)`));
});

test("CHE-622: a title-only squash with the title edited runs, and the summary names the squash setting", async () => {
  const { first, before } = await switchedAndMerged(NOBASE, "title-edited");
  const merged = await runAction(NOBASE, { ws: first, event: { name: "push", payload: { before, after: sha(first.ws) } } });
  assert.equal(merged.outputs.go, "true", "cannot tell it from a hand edit: the run goes ahead");
  assert.equal(merged.verdictRan, true);
  assert.match(merged.summary, /squash merge keeps only the pull request title/);
  assert.match(merged.summary, /Settings > General > Pull Requests, set the squash merge default message to "Pull request title and description"/);
  assert.match(merged.r0.stdout, /::notice title=Clearbar: squash merge dropped the Clearbar-Switch line::/);
});

test("CHE-622: the title stands in for the trailer only when no trailer is there, and a hand edit gets no squash note", async () => {
  const { switchTrailers, onlySwitch, squashDropped } = await import("../src/precheck.mjs");
  const t = mkdtempSync(join(tmpdir(), "cb-title-"));
  const A = "a".repeat(40), B = "b".repeat(40);
  const tr = switchTrailers(t, { head_commit: { message: "Switch openai/gpt-6.1-sol to anthropic/claude-haiku-5.5: 41.2% less per successful task (#12)" } }, A, B);
  assert.deepEqual(tr, [{ from: "openai/gpt-6.1-sol", to: "anthropic/claude-haiku-5.5" }]);
  const mv = switchTrailers(t, { head_commit: { message: "Move off openai/gpt-4o-old (no longer on OpenRouter) to openai/gpt-6-luna (#3)" } }, A, B);
  assert.deepEqual(mv, [{ from: "openai/gpt-4o-old", to: "openai/gpt-6-luna" }]);
  assert.deepEqual(switchTrailers(t, { head_commit: { message: "Switch to a cheaper model (#4)" } }, A, B), [], "a free-form title is not Clearbar's");
  const p = { relevant: true, rowsHit: false, trailers: tr, ids: ["openai/gpt-6.1-sol", "anthropic/claude-haiku-5.5"] };
  assert.equal(onlySwitch(p), true);
  assert.equal(onlySwitch({ ...p, ids: [...p.ids, "mistralai/ministral-3b-2512"] }), false, "a third id: run");
  const none = { ...p, trailers: [] };
  assert.equal(squashDropped(none, { head_commit: { message: "Cheaper model (#12)" } }), true);
  assert.equal(squashDropped(none, { head_commit: { message: "use luna" } }), false, "a direct push: no note");
  assert.equal(squashDropped({ ...none, rowsHit: true }, { head_commit: { message: "x (#1)" } }), false, "rows changed: no note");
  assert.equal(squashDropped({ ...none, ids: ["openai/gpt-6-luna"] }, { head_commit: { message: "x (#1)" } }), false, "one id: no note");
});
