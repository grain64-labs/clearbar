// `clearbar switch`. Turns a verdict (clearbar-result.json from `clearbar run`, or clearbar-labelled.json from
// `clearbar rescore`) into the change itself: it finds where the baseline id is pinned in the repo (the scan's walk and
// token rules), swaps it for the winner, and writes the pull request body, the job summary and a patch. With --open-pr
// (the GitHub Action) it commits on a branch, pushes, and opens or updates the pull request with GITHUB_TOKEN.
// No OpenRouter key is read here; GITHUB_TOKEN goes only into the GitHub API's Authorization header.
import { effortLine } from "./effort.mjs";
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { resolve, relative, join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { listFiles, TOKEN, CONFIG, modelContext } from "./scan.mjs";
import { summarize, pairedLine, pc, usd, money, dollars, parseBill, parseVolume } from "./verdict.mjs";
import { pricesOf } from "./price-note.mjs";
import { decisionsLine } from "./agreement.mjs";
import { isGpt6, paramHits, paramAdvice, paramSources, saysSetNone, NOT_SEEN } from "./params.mjs";

export class SwitchError extends Error {}

/** the line the precheck reads to tell the merge of a Clearbar switch from a hand edit of a pinned id. */
export const switchTrailer = (from, to, html = false) => (html ? `<!-- Clearbar-Switch: ${from} -> ${to} -->` : `Clearbar-Switch: ${from} -> ${to}`);

const DOCS = "https://grain64.com/clearbar/docs/?utm_source=action&utm_campaign=switch";
const BOT = { name: "github-actions[bot]", email: "41898282+github-actions[bot]@users.noreply.github.com" };

const vendor = (id) => (id.includes("/") ? id.split("/")[0].toLowerCase() : "");
const tail = (id) => (id.includes("/") ? id.split("/").slice(1).join("/") : id);
const cell = (s, n = 120) => {
  s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  if (s.length > n) s = s.slice(0, n) + " …";
  return (s || "(empty)").replace(/\|/g, "\\|").replace(/</g, "&lt;");
};
const slug = (id) => id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** What the verdict asks for: { action: "switch"|"move"|"none", pick, why } (move = the baseline is gone, not a saving). */
export function decision(result, sum) {
  if (result.mode === "agreement") return { action: "none", why: "agreement" };
  if (sum.pick) return { action: "switch", pick: sum.pick.model };
  if (sum.gone && sum.gone.pick && sum.gone.matched) return { action: "move", pick: sum.gone.pick.model };
  if (sum.gone) return { action: "none", why: "gone" };
  return { action: "none", why: "keep" };
}

/**
 * Every place the baseline is pinned: [{ file, line, from, to } | { file, line, from, skip }].
 * A pin is swapped when the token is the baseline id itself ("openai/gpt-6.1-sol"), or its bare name ("gpt-6.1-sol")
 * when the pick has the same vendor (a bare name usually means the vendor's own API, where another vendor's id fails).
 * Any other form (a :variant, a dated slug, another vendor's bare name) is listed for a hand change, never rewritten.
 */
const WORKFLOW = /^\.github\/workflows\//;
export function findPins(root, baseline, pick, { paths = ["."], exclude = [] } = {}) {
  const skip = new Set(exclude.map((f) => resolve(root, f)));
  const files = listFiles(root, paths).filter((f) => !skip.has(resolve(f)));
  const base = baseline.toLowerCase(), bare = tail(baseline).toLowerCase();
  const sameVendor = vendor(baseline) && vendor(baseline) === vendor(pick);
  const pins = [];
  const edits = new Map();
  for (const fp of files) {
    let text;
    try { text = readFileSync(fp, "utf8"); } catch { continue; }
    if (text.length > 1_000_000) continue;
    const rel = relative(root, fp).split("\\").join("/");
    const config = CONFIG.test(fp);
    const lines = text.split("\n");
    let changed = false;
    lines.forEach((line, i) => {
      if (line.length > 2000) return;
      let out = "", last = 0;
      for (const m of line.matchAll(TOKEN)) {
        if (m.index > 0 && /[\w./@:-]/.test(line[m.index - 1])) continue;
        const tok = m[0].replace(/[.:/-]+$/, "");
        const low = tok.toLowerCase().replace(/^models\//, "");
        const isFull = low === base;
        const isBare = !low.includes("/") && low === bare && modelContext(line, m.index, config);
        const near = !isFull && !isBare && (low.startsWith(base + ":") || /^-20\d\d/.test(low.slice(base.length)) && low.startsWith(base)
          || (!low.includes("/") && low.startsWith(bare) && /^(?::|-20\d\d)/.test(low.slice(bare.length)) && modelContext(line, m.index, config)));
        if (!isFull && !isBare && !near) continue;
        const where = { file: rel, line: i + 1, from: tok };
        if (near) { pins.push({ ...where, skip: "a variant or dated form of the id; change it by hand if it should move too" }); continue; }
        if (WORKFLOW.test(rel)) { pins.push({ ...where, skip: `a workflow file: GitHub does not let a workflow's own token change files in .github/workflows, so set it to \`${isFull ? pick : tail(pick)}\` by hand when you merge` }); continue; }
        if (isBare && !sameVendor) { pins.push({ ...where, skip: `a bare name (the vendor's own API?); ${pick} is another vendor's model, so change this call by hand` }); continue; }
        const to = isFull ? pick : tail(pick);
        const prefix = /^models\//i.test(tok) ? tok.slice(0, 7) : "";
        out += line.slice(last, m.index) + prefix + to;
        last = m.index + tok.length;
        pins.push({ ...where, to });
        changed = true;
      }
      if (last) lines[i] = out + line.slice(last);
    });
    if (changed) edits.set(fp, lines.join("\n"));
  }
  return { pins, edits, files: files.length };
}

function modelRow(m, result) {
  return `| \`${m.model}\`${m.is_baseline ? " (today)" : ""} | ${m.successes}/${m.cells} | ${pc(m.pass_rate)} (${pc(m.wilson_lo)} to ${pc(m.wilson_hi)}) | ${usd(m.cost_per_success)} | ${m.attempts_per_task.toFixed(2)} | ${m.is_baseline ? "-" : m.paired ? (m.paired.non_inferior ? `yes (lost ${m.paired.b}, won ${m.paired.c})` : `not shown (lost ${m.paired.b}, won ${m.paired.c})`) : "-"} |`;
}

function modelTable(result, only = null) {
  const ms = [...result.models].filter((m) => !only || only.includes(m.model))
    .sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_success ?? 1e9) - (b.cost_per_success ?? 1e9)));
  return ["| model | passed | pass rate (95% interval) | $ per successful task | tries per task | as good as today's? |", "|---|---:|---|---:|---:|---|", ...ms.map((m) => modelRow(m, result))];
}

function failuresBlock(result, model, max = 5) {
  const total = (result.failed_rows?.[model] || []).length;
  if (!total) return [`\`${model}\` failed no row.`];
  const list = (result.failures[model] || []).slice(0, max);
  const L = [`<details><summary><code>${model}</code> failed ${total} of ${result.dataset.rows} rows (first ${list.length} below; all in the report)</summary>`, "", "| row | expected | got | why |", "|---|---|---|---|"];
  for (const f of list) L.push(`| ${cell(f.row, 40)} | ${cell(f.expected, 80)} | ${cell(f.got, 80)} | ${cell(plainWhy(f), 80)} |`);
  if (total > list.length) L.push("", `All failed row ids: ${(result.failed_rows?.[model] || []).join(", ")}`);
  L.push("", "</details>");
  return L;
}

/** a failed row's reason as a reviewer reads it, never the engine's check label ("equals x failed"). */
const quote = (s) => `"${s}"`;
export function plainWhy(f) {
  const tries = f.attempts > 1 ? ` (after ${f.attempts} tries)` : "";
  const m = /^(not-)?(equals|contains|icontains) ([\s\S]*) failed$/.exec(f.reason || "");
  let why;
  if (m) {
    const v = quote(m[3]), any = m[2] === "icontains" ? " (any case)" : "";
    if (m[1]) why = m[2] === "equals" ? `answered exactly ${v}, which this row rules out` : `contains ${v}${any}, which this row rules out`;
    else why = m[2] === "equals" ? `answered something other than ${v}` : `does not contain ${v}${any}`;
  } else if (f.outcome === "wrong") why = f.reason || `answered something other than ${quote(f.expected)}`;
  else if (f.outcome === "invalid") why = `unusable answer${f.reason ? `: ${f.reason}` : ""}`;
  else why = `${f.outcome}${f.reason ? `: ${f.reason}` : ""}`;
  return why + tries;
}

function moneyLines(sum, d = null) {
  const L = [];
  if (sum.bill) L.push(`**On a ${dollars(sum.bill.bill_usd)}/month bill for this task:** ${money(sum.bill.pick_usd)} a month, saving **${money(sum.bill.saving_usd)} a month**.`);
  // a bill is the bill of today's model; after the merge it is the new model's, and the
  // workflow's `bill:` would overstate every later saving. volume (tasks a month) does not change with the model.
  if (sum.bill && d && d.pick && !sum.monthly) L.push(`After you merge, this task's bill is about ${money(sum.bill.pick_usd)} a month, so the workflow's \`bill:\` no longer fits: set \`volume:\` (tasks a month) in its place, which stays true after a switch, or set \`bill:\` to the new figure.`);
  if (sum.monthly && sum.monthly.pick_usd != null) L.push(`**At ${sum.monthly.volume.toLocaleString("en-US")} tasks a month:** ${money(sum.monthly.baseline_usd)} becomes ${money(sum.monthly.pick_usd)}, saving **${money(sum.monthly.saving_usd)} a month**.`);
  if (!L.length) L.push("Add `volume: 50k/mo` (how many times a month this task runs) to the workflow to see the saving in dollars.");
  return L;
}

function runLink(env) {
  return env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null;
}

function meta(result, simulated, env, kind = "pr") {
  const L = [];
  L.push(`Rows: \`${result.dataset.file || result.dataset.name}\`, ${result.dataset.rows} rows · bar ${pc(result.threshold)} · tolerance ${Math.round((result.margin ?? 0.05) * 1000) / 10} points · retries ${result.retries} · ${result.price_snapshot_at ? pricesOf(result) : "costs as the file wrote them"} · run cost ${usd(result.run_cost_usd)}`);
  if (result.mode === "labelled" && result.mode_note) L.push("", `Scored from your decisions: ${result.mode_note}`);
  if (result.effort) L.push("", effortLine(result.effort, { md: true }));
  const link = runLink(env);
  // an agreement run has no failed rows; "Do not merge" only where there is something to merge.
  const what = kind === "agreement" ? "every row where a model differs, every model" : "every failed row, every model";
  L.push("", `The full report (${what}) is the \`clearbar-verdict\` artifact of ${link ? `[this run](${link})` : "this run"}.`);
  if (simulated) L.push("", `> **Simulated run (\`fake: true\`).** No model was called and nothing was spent: the numbers show the method, not a real model.${kind === "pr" ? " Do not merge this one." : ""}`);
  return L;
}

/** A move onto a gpt-6 model from another family changes more than the name. null when that is not this move;
 *  else { lines } = the settings found in the files that pin the baseline. */
export function moveCheck(repo, baseline, pick, pins) {
  if (!pick || !isGpt6(pick) || isGpt6(baseline)) return null;
  return { lines: paramHits(repo, pins.map((x) => x.file).filter((f) => !WORKFLOW.test(f))) };
}
const UNSAFE = "Not safe to merge as it is";
/** The effort level the picked model was measured at, when the run set one for it. */
const effortOf = (result, pick) => (result.effort && result.effort.models.includes(pick) ? result.effort.level : null);

/** What the model id swap leaves to the reader, at the top of the PR and the job summary. */
function checkBlock(check, pick, level) {
  // the swap changes the id only: results measured at a set effort need the app to set it too.
  const set = level ? [`The figures here were measured with reasoning effort "${level}". This pull request changes only the model name: set \`reasoning_effort: "${level}"\` where you call \`${pick}\`, or these results do not apply.`, ""] : [];
  const clean = check && !check.lines.length ? [`No \`tools\`, \`stop\`, \`temperature\`, \`top_p\` or \`logprobs\` found in the files that pin the old id. ${NOT_SEEN}`, ""] : [];
  if (!check || !check.lines.length) return [...(level ? [`### ${UNSAFE}`, "", ...set] : []), ...clean];
  const L = [`### ${UNSAFE}`, "", `This changes only the model name. These lines also need a look before \`${pick}\` can take over:`, ""];
  for (const a of paramAdvice(check.lines, pick, { md: true })) L.push(`- ${a}`);
  if (level) L.push("", set[0]);
  else if (saysSetNone(check.lines, pick)) L.push("", "The figures here were measured at the default effort, medium. To measure `none`, set the Action's `effort` input to `none`.");
  const src = paramSources(pick);
  L.push("", `${src.length ? `OpenAI's pages: ${src.map((u, i) => `[${["model page", "API reference", "migration guide"][i]}](${u})`).join(", ")}. These are OpenAI's limits for its own API; calls through another provider were not checked. ` : ""}${NOT_SEEN}`, "");
  return L;
}

/** The pull request: { title, body }. */
export function prText(result, sum, d, pins, { simulated = false, env = {}, baselineSet = false, check = null } = {}) {
  const b = sum.base, p = result.models.find((m) => m.model === d.pick);
  const L = [];
  const title = d.action === "move" ? `Move off ${result.baseline} (no longer on OpenRouter) to ${d.pick}` : `Switch ${result.baseline} to ${d.pick}: ${pc(result.verdict.saving_pct)} less per successful task`;
  L.push(...checkBlock(check, d.pick, effortOf(result, d.pick)));
  if (d.action === "move") {
    L.push(`**\`${result.baseline}\` is no longer on the OpenRouter list.** \`${d.pick}\` is the cheapest candidate that passed your rows at the bar and is shown to be as good. Its cost per successful task, retries counted, is ${usd(p.cost_per_success)} (\`${result.baseline}\` was ${usd(b.cost_per_success)} at its last listed price, no longer on offer).`);
  } else {
    L.push(`**\`${d.pick}\` passed your rows as well as \`${result.baseline}\` and costs ${pc(result.verdict.saving_pct)} less per successful task**, retries counted (${usd(p.cost_per_success)} vs ${usd(b.cost_per_success)}).`);
  }
  L.push("", `**Paired test:** ${pairedLine(p, result)}.`, "");
  L.push(`**Pass rate:** ${pc(p.pass_rate)}, 95% interval ${pc(p.wilson_lo)} to ${pc(p.wilson_hi)} (your bar ${pc(result.threshold)}; \`${result.baseline}\` ${pc(b.pass_rate)}).${p.wilson_lo < result.threshold ? " The interval reaches below your bar: more rows would make the call firm." : ""}`, "");
  if (d.action === "switch") L.push(...moneyLines(sum, d), "");
  L.push("### What this pull request changes", "");
  // the workflow's own `baseline:` cannot be changed by the Action; its first line says to move it.
  const wf = pins.find((x) => x.skip && WORKFLOW.test(x.file) && x.from.toLowerCase() === result.baseline.toLowerCase());
  // GitHub always sets GITHUB_WORKFLOW_REF, so name the running workflow only when its `baseline` input was set.
  const wfRef = baselineSet ? /\/(\.github\/workflows\/[^@]+)@/.exec(env.GITHUB_WORKFLOW_REF || "") : null;
  const wfAt = wf ? `${wf.file}:${wf.line}` : wfRef ? wfRef[1] : null;
  if (wfAt) L.push(`- **After you merge, set \`baseline: ${d.pick}\` in \`${wfAt}\` by hand.** GitHub does not let a workflow's own token change workflow files, and the next run must test from the model you use then.`);
  const done = pins.filter((x) => x.to), left = pins.filter((x) => x.skip && x !== wf);
  for (const x of done) L.push(`- \`${x.file}:${x.line}\`: \`${x.from}\` → \`${x.to}\``);
  if (left.length) { L.push("", "Found but not changed (check by hand):"); for (const x of left) L.push(`- \`${x.file}:${x.line}\`: \`${x.from}\`: ${x.skip}`); }
  L.push("", `### Where \`${d.pick}\` failed`, "", ...failuresBlock(result, d.pick), "");
  L.push("### Every model tried", "", ...modelTable(result), "");
  for (const u of sum.unsettled.slice(0, 3)) L.push(`Not settled: ${u.text}`, "");
  L.push(...meta(result, simulated, env), "");
  L.push("---", `Opened by the [Clearbar](${DOCS}) Action in your own workflow, with your own OpenRouter key. Merging it starts no new run: the next one, on its schedule, tests from \`${d.pick}\`. Review the failed rows above before you merge.`);
  // the push that merges this is recognised by this line (kept by a squash that uses the PR text).
  L.push("", switchTrailer(result.baseline, d.pick, true));
  return { title: (check && check.lines.length) || effortOf(result, d.pick) ? `${UNSAFE}: ${title}` : title, body: L.join("\n") + "\n" };
}

/** The job summary when no pull request is due (or as the first part when one is). */
export function summaryText(result, sum, d, pins, { simulated = false, env = {}, pr = null, check = null } = {}) {
  const L = ["## Clearbar: is a cheaper model safe to switch to?", ""];
  if (d.action === "none" && d.why === "agreement") {
    const lead = result.decisions_lead || "the leading candidate";
    // the CLI's count ("10 decisions settle X; 55 more ... (optional)"), not every differing row.
    const settle = decisionsLine(result);
    L.push(`**Agreement only, no pull request.** From logs, a candidate is called as good only after you decide the rows where its answer differs from \`${result.baseline}\`'s.${settle ? " " + settle : ""}`, "");
    L.push(`Decide them once: download the \`clearbar-verdict\` artifact, open \`clearbar-report.html\`, mark the rows labelled *decision needed* (listed first${result.decisions_needed ? `: the ${result.decisions_needed} that settle ${lead}` : ""}), press **Save decisions**, commit the \`clearbar-labels.json\` it downloads, and set \`labels:\` in this workflow to its path. The next run then gives the verdict and, when a candidate clears, the pull request.`, "");
    L.push("| model | same answer as today's | 95% lower bound | rows that differ | $ per 1,000 tasks |", "|---|---:|---:|---:|---:|");
    for (const m of result.models.filter((x) => !x.is_baseline && x.agreement)) L.push(`| \`${m.model}\` | ${m.agreement.agree}/${m.agreement.rows} | ${pc(m.agreement.lower_bound)} | ${m.agreement.differ} | ${m.cost_per_1k_tasks != null ? usd(m.cost_per_1k_tasks) : "-"} |`);
    L.push("");
  } else if (d.action === "none") {
    if (d.why === "gone") L.push(`**\`${result.baseline}\` is no longer on the OpenRouter list, and no candidate is shown to be as good at your bar.** No pull request. ${sum.gone.pick ? `Cheapest candidate at the bar: \`${sum.gone.pick.model}\` (not shown to be as good; see its failed rows in the report).` : "No candidate reached the bar: name others with `candidates:`."}`, "");
    else L.push(`**Keep \`${result.baseline}\`.** No cheaper candidate is shown to be as good on these rows at your bar, so no pull request. It runs again on its schedule; prices and models move monthly.`, "");
    L.push(...modelTable(result), "");
    for (const u of sum.unsettled.slice(0, 3)) L.push(`Not settled: ${u.text}`, "");
  } else {
    L.push(`**${d.action === "move" ? `Move off \`${result.baseline}\` (no longer on OpenRouter) to \`${d.pick}\`` : `Switch \`${result.baseline}\` to \`${d.pick}\`: ${pc(result.verdict.saving_pct)} less per successful task, shown as good on your rows`}.**`, "");
    L.push(...checkBlock(check, d.pick, effortOf(result, d.pick)));
    if (d.action === "switch") L.push(...moneyLines(sum), "");
    if (pr && pr.url) L.push(`Pull request: ${pr.url}${pr.updated ? " (updated)" : ""}`, "");
    else if (pr && pr.fallback) L.push(...pr.fallback, "");
    else if (!pins.some((x) => x.to)) L.push(`\`${result.baseline}\` is not pinned in the files scanned (${pins.length ? "only forms changed by hand were found" : "no match"}), so there is nothing to swap: change it where you set it (an environment variable or a secret?).`, "");
    L.push(...modelTable(result), "");
  }
  L.push(...meta(result, simulated, env, d.action === "none" ? (d.why === "agreement" ? "agreement" : "keep") : pr && pr.url ? "pr" : "summary"));
  return L.join("\n") + "\n";
}

const git = (cwd, args, env) => {
  const r = spawnSync("git", ["-c", `user.name=${BOT.name}`, "-c", `user.email=${BOT.email}`, ...args], { cwd, encoding: "utf8", env });
  return { ok: r.status === 0, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
};

async function gh(env, method, path, body, fetchImpl) {
  const api = (env.GITHUB_API_URL || "https://api.github.com").replace(/\/$/, "");
  const res = await fetchImpl(api + path, {
    method,
    headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "clearbar-action", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  return { status: res.status, json };
}

/** Commit on a branch, push, open (or update) the pull request. Returns { url, updated } or { fallback: [lines] }. */
export async function openPr({ repo, edits, title, body, base, env, fetchImpl = fetch, branch, trailer = null }) {
  const genv = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  delete genv.OPENROUTER_API_KEY;
  const start = base || git(repo, ["rev-parse", "--abbrev-ref", "HEAD"], genv).out;
  const server = env.GITHUB_SERVER_URL || "https://github.com";
  const compare = env.GITHUB_REPOSITORY ? `${server}/${env.GITHUB_REPOSITORY}/compare/${start}...${branch}?expand=1` : null;
  const patchNote = "The change is also in `clearbar-switch.patch` in the `clearbar-verdict` artifact: `git apply clearbar-switch.patch`.";
  let step = git(repo, ["checkout", "-B", branch], genv);
  if (step.ok) step = git(repo, ["add", "--", ...[...edits.keys()].map((f) => relative(repo, f))], genv);
  if (step.ok) step = git(repo, ["commit", "-m", title, "-m", "Opened by the Clearbar Action from a paired verdict on your rows. The pull request has the numbers and the failed rows.", ...(trailer ? ["-m", trailer] : [])], genv);
  if (!step.ok) return { fallback: [`**The pull request could not be prepared** (git: ${step.err.split("\n")[0]}).`, patchNote] };
  const push = git(repo, ["push", "--force", "origin", `HEAD:refs/heads/${branch}`], genv);
  git(repo, ["checkout", "-", "--quiet"], genv);
  if (!push.ok) {
    return { fallback: [
      "**The branch could not be pushed.** The workflow's token is read-only. Add this to the workflow, at the top level or on the job:",
      "", "```yaml", "permissions:", "  contents: write", "  pull-requests: write", "```", "", patchNote,
    ] };
  }
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY) return { fallback: [`Branch \`${branch}\` pushed. No GITHUB_TOKEN here, so no pull request was opened${compare ? `: [open it](${compare})` : ""}.`, patchNote] };
  const owner = env.GITHUB_REPOSITORY.split("/")[0];
  const open = await gh(env, "GET", `/repos/${env.GITHUB_REPOSITORY}/pulls?state=open&head=${encodeURIComponent(`${owner}:${branch}`)}`, null, fetchImpl);
  if (open.status === 200 && Array.isArray(open.json) && open.json.length) {
    const n = open.json[0].number;
    const upd = await gh(env, "PATCH", `/repos/${env.GITHUB_REPOSITORY}/pulls/${n}`, { title, body }, fetchImpl);
    if (upd.status === 200) return { url: upd.json.html_url, updated: true };
  }
  const made = await gh(env, "POST", `/repos/${env.GITHUB_REPOSITORY}/pulls`, { title, head: branch, base: start, body, maintainer_can_modify: true }, fetchImpl);
  if (made.status === 201) return { url: made.json.html_url, updated: false };
  const msg = made.json && made.json.message ? String(made.json.message) : `HTTP ${made.status}`;
  const lines = [`**Branch \`${branch}\` is pushed, but GitHub did not let the workflow open the pull request** (${msg.slice(0, 160)}).`];
  if (made.status === 403) lines.push("", "Most repositories turn this off by default. Tick **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests** once, and the next run opens it.");
  if (compare) lines.push("", `Or open it now in one click: [${start}...${branch}](${compare}). The text for it is \`pr-body.md\` in the \`clearbar-verdict\` artifact.`);
  lines.push("", patchNote);
  return { fallback: lines };
}

/** args: { result, repo, labels?, out, paths, exclude, "open-pr", base, bill, volume }. Returns the decision. */
export async function switchCommand(args, { env = {}, cwd = process.cwd(), out = (s) => process.stdout.write(s + "\n"), err = (s) => process.stderr.write(s + "\n"), fetchImpl = fetch } = {}) {
  const resultFile = resolve(cwd, args.result && args.result !== true ? String(args.result) : "clearbar-result.json");
  let result;
  try { result = JSON.parse(readFileSync(resultFile, "utf8")); } catch (e) { throw new SwitchError(`--result ${args.result || "clearbar-result.json"}: ${e.code === "ENOENT" ? "no such file; run clearbar run first" : "not valid JSON"}`); }
  if (!result.models || !result.verdict && result.mode !== "agreement") throw new SwitchError("that file is not a clearbar result (clearbar-result.json or clearbar-labelled.json)");
  const repo = resolve(cwd, args.repo && args.repo !== true ? String(args.repo) : ".");
  const outDir = resolve(cwd, args.out && args.out !== true ? String(args.out) : ".");
  mkdirSync(outDir, { recursive: true });
  let volume, bill;
  try { volume = parseVolume(args.volume && args.volume !== true ? args.volume : null); bill = parseBill(args.bill && args.bill !== true ? args.bill : null); } catch (e) { throw new SwitchError(e.message); }
  const simulated = !!(result.clearbar && result.clearbar.simulated);
  const sum = result.mode === "agreement" ? { unsettled: [] } : summarize(result, { volume, bill });
  const d = decision(result, sum);
  const list = (v) => (v && v !== true ? String(v).split(/[\s,]+/).filter(Boolean) : []);
  let pins = [], edits = new Map(), pr = null, text = null, check = null;
  if (d.action !== "none") {
    // The result file and the run's own rows, prompt and log are what the verdict was measured from: never edited.
    const ran = (result.clearbar?.inputs || [result.dataset?.file]).filter(Boolean).map((p) => resolve(dirname(resultFile), p));
    ({ pins, edits } = findPins(repo, result.baseline, d.pick, { paths: list(args.paths).length ? list(args.paths) : ["."], exclude: [...list(args.exclude), resultFile, ...ran] }));
    for (const [f, t] of edits) writeFileSync(f, t);
    check = moveCheck(repo, result.baseline, d.pick, pins);
    if (edits.size) {
      const diff = spawnSync("git", ["diff", "--no-color", "--", ...[...edits.keys()].map((f) => relative(repo, f))], { cwd: repo, encoding: "utf8" });
      writeFileSync(join(outDir, "clearbar-switch.patch"), diff.status === 0 ? diff.stdout : "");
      text = prText(result, sum, d, pins, { simulated, env, baselineSet: !!(args["workflow-baseline"] && args["workflow-baseline"] !== true), check });
      writeFileSync(join(outDir, "pr-body.md"), `# ${text.title}\n\n${text.body}`);
      if (args["open-pr"] === true || String(args["open-pr"]).toLowerCase() === "true") {
        const branch = `clearbar/switch-${slug(tail(result.baseline))}-to-${slug(tail(d.pick))}`;
        pr = await openPr({ repo, edits, title: text.title, body: text.body, base: args.base && args.base !== true ? String(args.base) : null, env, fetchImpl, branch, trailer: switchTrailer(result.baseline, d.pick) });
        // The working tree goes back to how the checkout left it; the change lives on the branch (and in the patch).
        spawnSync("git", ["checkout", "--", ...[...edits.keys()].map((f) => relative(repo, f))], { cwd: repo });
      }
    }
  }
  const summary = summaryText(result, sum, d, pins, { simulated, env, pr, check });
  writeFileSync(join(outDir, "summary.md"), summary);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `verdict=${d.action === "none" ? (d.why === "agreement" ? "agreement" : "keep") : d.action}\npick=${d.pick || ""}\npull-request=${pr && pr.url ? pr.url : ""}\nchanged=${pins.filter((x) => x.to).length}\n`);
  out(summary);
  if (pr && pr.fallback) err("clearbar switch: no pull request opened; the job summary says why and what to do.");
  return { decision: d, pins, pr, text };
}
