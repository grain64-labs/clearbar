// `clearbar scan [path]`: the model ids pinned in a repository, each one's shutdown date and the vendor's replacement,
// then the ready `clearbar run` line. One walk over the repository, one set of id rules. It reads one public JSON
// (/guard/v1.json); no key, no model call, nothing leaves the machine.
// The GitHub Action (action.yml) runs this file with --format github.
import { readFileSync, readdirSync, statSync, appendFileSync } from "node:fs";
import { join, relative, resolve, isAbsolute } from "node:path";
import { VERSION } from "./version.mjs";
import { isGpt6, paramHits, paramAdvice, paramSources, saysSetNone, NOT_SEEN } from "./params.mjs";

import { GUARD_URL, guardRequest, loadGuard } from "./guard.mjs";
export { GUARD_URL, guardRequest, loadGuard };
export const NPX = "npx github:grain64-labs/clearbar";
const REPO = "https://github.com/grain64-labs/clearbar";

/** The ready command: the one line scan prints and the Action prints. */
export const runLine = (baseline, candidates = "auto") => `${NPX} run --data pairs.csv --prompt prompt.txt --baseline ${baseline} --candidates ${candidates}`;
/** before its shutdown date the pinned id still answers, so it is the bar and the replacement is a
 *  candidate next to the cheaper ones: one run tests the replacement against what you run today and finds anything cheaper. */
export const moveLine = (current, replacement) => runLine(current, `${replacement},auto`);
/** the line printed first. Your production log is the rows: the model you log
 *  today stays the baseline (its replies are the reference, it is not called again) and the replacement plus cheaper
 *  models are the candidates. No labelling to start. With no replacement (a current id), the candidates are auto. */
export const logsLine = (replacement) => `${NPX} run --logs export.jsonl --candidates ${replacement ? replacement + ",auto" : "auto"} --bill 500/mo`;
/** A group's logs line: the logged model must still answer on OpenRouter, so an id past its date gets none. */
export const groupLogsLine = (g) => g.live === false ? null : logsLine(g.why === "replacement" ? g.baseline : null);
/** The pairs lines of a group: one per pinned id that still answers (that id is the bar, the replacement a candidate); once
 *  every id is past its date, the replacement is the bar. */
export const groupRunLines = (g) => g.why === "replacement" && g.current && g.current.length ? g.current.map((id) => moveLine(id, g.baseline)) : [runLine(g.baseline)];
export const groupExampleLine = (g) => g.why === "replacement" && g.current && g.current.length ? exampleLine(g.current[0], `${g.baseline},auto`) : exampleLine(g.baseline);
const short = (id) => String(id).split("/").pop();
/** the stored replacement verdicts (/guard/v1.json replacement_verdicts, the same lines the deadline
 *  page lists) for one expiring row, with the page link. "no public verdict yet" when none is stored. */
export function replacementSummary(guard, r, utm = "scan") {
  const rv = guard.replacement_verdicts && r.replacementId && guard.replacement_verdicts[r.replacementId];
  if (!rv || !rv.length) return null;
  const p = (guard.deadline_pages || []).find((x) => x.date === r.exp && x.replacements.includes(r.replacementId));
  const url = p ? `${p.url}?utm_source=${utm}&utm_campaign=${p.vendor}-${p.date}` : null;
  const wins = rv.filter((t) => t.kind === "switch");
  const n = rv.length;
  const text = wins.length
    ? `vs its replacement ${short(r.replacementId)}, a cheaper model passed on ${wins.length} of ${n} public task${n === 1 ? "" : "s"} (${wins.map((t) => `${short(t.model)}, ${Math.round(t.saving_pct * 100)}% less on ${t.title.replace(/ \(.*\)$/, "")}`).join("; ")})`
    : `vs its replacement ${short(r.replacementId)}, no cheaper model passed on ${n === 1 ? "the 1 public task" : `any of ${n} public tasks`}`;
  return { text, url };
}
/** The same run, simulated on the bundled example rows: no key, no file of your own, no spend. */
export const exampleLine = (baseline, candidates = null) => `${NPX} run --example --baseline ${baseline}${candidates ? ` --candidates ${candidates}` : ""} --fake`;
export const scanLine = () => `${NPX} scan`;
/** The switch Action: the same verdict every month in the user's CI, a pull request when a cheaper model clears. */
// pinned by full commit SHA, as the README says: the workflow holds your key (and write access once you opt in).
export const ACTION_USES = "grain64-labs/clearbar/switch@<full-commit-sha>";
export const actionLine = (utm) => `Every month in CI, with a pull request that swaps the id when a cheaper model passes your rows: uses: ${ACTION_USES} (pin by full commit SHA, not by tag; one workflow file: ${REPO}?utm_source=${utm}&utm_campaign=switch#the-switch-action)`;

export class ScanError extends Error {}

// ---- 1. The walk ----
const EXTS = [".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".json", ".yaml", ".yml", ".toml"];
const SKIP_DIRS = new Set([".git", "node_modules", "vendor", "dist", "build", ".venv", "venv", "__pycache__", ".next", ".tox", "site-packages", "target", "coverage", ".clearbar"]);
const SKIP_FILES = new Set(["package-lock.json", "pnpm-lock.yaml", "yarn.lock", "poetry.lock", "uv.lock", "composer.lock", "Cargo.lock", "npm-shrinkwrap.json", "tsconfig.json"]);
const MAX_BYTES = 1_000_000;

// What Clearbar writes (results with their failed rows, decisions) is never the app's code: a walk that read it
// would report its ids, and `switch` would rewrite a verdict the buyer paid for. Known names, or the file's own mark
// for one saved under another name (--json). A file named as a target is still read.
const OWN_NAME = /^clearbar-(?:result|labelled|labels.*)\.json$/i;
const OWN_MARK = /"schema":\s*"clearbar\.|"cli":\s*"clearbar"/;
function ownOutput(path, name) {
  if (OWN_NAME.test(name)) return true;
  if (!name.toLowerCase().endsWith(".json")) return false;
  try { return statSync(path).size <= 20 * MAX_BYTES && OWN_MARK.test(readFileSync(path, "utf8")); } catch { return false; }
}

export function listFiles(root, targets = ["."]) {
  const files = [];
  const walk = (dir) => {
    let ents;
    try { ents = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    ents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of ents) if (e.isFile()) {
      const low = e.name.toLowerCase();
      if (SKIP_FILES.has(e.name) || low.endsWith(".min.js") || ownOutput(join(dir, e.name), e.name)) continue;
      if (EXTS.some((x) => low.endsWith(x)) || (low.startsWith(".env") && (low.endsWith(".example") || low.endsWith(".sample")))) files.push(join(dir, e.name));
    }
    for (const e of ents) if (e.isDirectory() && !SKIP_DIRS.has(e.name) && !(e.name.startsWith(".") && e.name !== ".github")) walk(join(dir, e.name));
  };
  for (const t of targets) {
    const p = isAbsolute(t) ? t : join(root, t);
    let st;
    try { st = statSync(p); } catch { throw new ScanError(`${t}: no such file or folder`); }
    if (st.isFile()) files.push(p); else walk(p);
  }
  return files;
}

// ---- 2. What counts as a model id ----
const PROVIDERS = /^(?:openai|anthropic|google|meta-llama|mistralai|deepseek|x-ai|qwen|cohere|amazon|microsoft|nvidia|perplexity|moonshotai|z-ai|minimax|ai21|nousresearch|inclusionai|thinkingmachines)$/;
const BARE = /^(?:gpt|o\d|chatgpt|claude|gemini|gemma|llama|mistral|mixtral|ministral|codestral|deepseek|qwen|command|grok|glm|kimi|phi|nova|sonar)[a-z0-9._:-]*$/;
export const TOKEN = /[A-Za-z0-9][A-Za-z0-9._:/-]*/g;
const VARIANT = /:(free|extended|online|nitro|floor|thinking|exacto|batch|beta)$/;
const DATESUF = /-(?:20\d{2}-\d{2}-\d{2}|20\d{6}|\d{4})$/;
const FILE_EXT = /\.(?:json|py|ts|tsx|js|jsx|mjs|md|ya?ml|toml|txt|csv|png|svg|html)$/i;
const norm = (s) => s.toLowerCase().replace(/\./g, "-");

/** A resolver over the guard data: token -> { kind: "known", id } | { kind: "unknown", id } | null (not an id). */
export function makeResolver(guard) {
  const index = new Map(), tails = new Map();
  // Exact ids first, then dated canonical slugs, so a variant's slug never shadows its base model.
  for (const m of guard.models) {
    const k = norm(m.id.replace(/^~+/, ""));
    if (!index.has(k)) index.set(k, m.id);
    const t = norm(m.id.split("/").slice(1).join("/") || m.id);
    if (!tails.has(t)) tails.set(t, new Set());
    tails.get(t).add(m.id);
  }
  for (const m of guard.models) if (m.c) {
    if (!index.has(norm(m.c))) index.set(norm(m.c), m.id);
    const t = norm(m.c.split("/").slice(1).join("/") || m.c);
    if (!tails.has(t)) tails.set(t, new Set([m.id]));
  }
  return (tok) => {
    let t = tok.replace(/[.:/-]+$/, "");
    if (t.startsWith("models/")) t = t.slice(7);
    if ((t.length < 3 && !/^o\d$/i.test(t)) || FILE_EXT.test(t)) return null; // bare "o3"/"o1" are real pins
    if (t.includes("/")) {
      if (!PROVIDERS.test(t.split("/")[0].toLowerCase())) return null;
    } else if (!BARE.test(t.toLowerCase()) || !/[-.\d]/.test(t) || !/\d/.test(t)) return null;
    for (const form of [t, t.replace(VARIANT, ""), t.replace(VARIANT, "").replace(DATESUF, "")]) {
      const n = norm(form);
      if (index.has(n)) return { kind: "known", id: index.get(n) };
      if (!form.includes("/") && tails.has(n) && tails.get(n).size === 1) return { kind: "known", id: [...tails.get(n)][0] };
    }
    return { kind: "unknown", id: t };
  };
}

/** a resolver with no guard data (the switch Action's pre-check is offline): only vendor slugs
 *  ("openai/gpt-6.1-sol", any :variant kept) count, since only those are OpenRouter ids. */
export function slugResolver() {
  return (tok) => {
    let t = tok.replace(/[.:/-]+$/, "");
    if (!t.includes("/") || FILE_EXT.test(t)) return null;
    const [v, ...rest] = t.split("/");
    if (!PROVIDERS.test(v.toLowerCase()) || rest.length !== 1 || !/\d/.test(rest[0])) return null;
    return { kind: "unknown", id: t.toLowerCase() };
  };
}

// A vendor-less id (o3, gpt-5, claude-3-5-haiku) is a pin only in model context: inside a quoted string, or in a config
// file (.env, yaml, toml, json) after `=` or `:` or as a yaml list item. `const o3 = 1` is a code identifier, not a pin.
// A vendor slug (openai/o3) counts wherever it stands.
export const CONFIG = /(?:\.ya?ml|\.toml|\.json)$|(?:^|[\\/])\.env[^\\/]*$/i;
export function modelContext(line, index, config) {
  const before = line.slice(0, index);
  if (/["'`]$/.test(before)) return true;
  return config && (/[=:]\s*$/.test(before) || /^\s*-\s+$/.test(before));
}

/** Every id found, with where: Map key -> { kind, id, where: ["file:line", ...] }. */
export function findIds(root, files, resolveTok) {
  const found = new Map();
  for (const fp of files) {
    let text;
    try { if (statSync(fp).size > MAX_BYTES) continue; text = readFileSync(fp, "utf8"); } catch { continue; }
    const rel = relative(root, fp) || fp;
    const config = CONFIG.test(fp);
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      if (line.length > 2000) return;
      for (const m of line.matchAll(TOKEN)) {
        if (m.index > 0 && /[\w./@:-]/.test(line[m.index - 1])) continue;
        const r = resolveTok(m[0]);
        if (!r) continue;
        if (!m[0].includes("/") && !modelContext(line, m.index, config)) continue;
        const key = r.kind === "known" ? r.id : "?" + r.id;
        if (!found.has(key)) found.set(key, { kind: r.kind, id: r.id, where: [] });
        const loc = `${rel.split("\\").join("/")}:${i + 1}`;
        const e = found.get(key);
        if (!e.where.includes(loc)) e.where.push(loc);
      }
    });
  }
  return found;
}

// ---- 3. Judge each id against the guard data ----
const dayMs = (s) => Date.parse(s + "T00:00:00Z");
export const daysBetween = (from, to) => Math.round((dayMs(to) - dayMs(from)) / 864e5);
export const usd = (x) => (x == null ? "n/a" : x < 0.01 ? "$" + x.toFixed(6).replace(/0+$/, "").replace(/\.$/, "") : "$" + x.toFixed(4));
const g6 = (x) => String(Number(x));

/**
 * rows: one per id, sorted by id. status: "expiring" (has a shutdown date, past or future), "retired" (the guard's
 * retired list), "listed", "unlisted". groups: one per distinct baseline the buyer should test against, in the order
 * of the earliest date, each with the ids it covers and the ready line.
 */
export function judge(guard, found, { today, task = "" }) {
  const models = new Map(guard.models.map((m) => [m.id, m]));
  const retired = new Set(guard.retired || []);
  const byModel = new Map();
  for (const v of guard.verdicts) for (const r of v.models) {
    if (!byModel.has(r.model)) byModel.set(r.model, []);
    byModel.get(r.model).push([v, r]);
  }
  let shown = guard.verdicts.filter((v) => !task || v.task === task);
  let taskWarning = null;
  if (task && !shown.length) { taskWarning = `task '${task}' has no published verdict; showing all. Families: ${guard.tasks.join(", ")}`; shown = guard.verdicts; }
  const rows = [];
  for (const key of [...found.keys()].sort()) {
    const e = found.get(key);
    const row = { id: e.id, where: e.where, status: "listed", exp: null, days: null, replacement: null, replacementId: null, sourceUrl: null, noReplacement: null, dateBy: null, pointsTo: null, noVendorPage: false, noVendorShutdown: false, dateNote: null, price: null, replacementPrice: null, beaten: null, verdict: null };
    if (e.kind === "unknown") {
      row.status = retired.has(e.id) ? "retired" : "unlisted";
      rows.push(row);
      continue;
    }
    const m = models.get(e.id);
    row.price = { in: m.in, out: m.out };
    if (m.exp) {
      row.status = "expiring"; row.exp = m.exp; row.days = daysBetween(today, m.exp);
      row.sourceUrl = m.source_url || null;
      if (m.no_replacement) {
        row.noReplacement = m.note || "the vendor's page names no replacement model";
        row.dateBy = m.date_by || "openrouter"; row.pointsTo = m.points_to || null; row.noVendorPage = !!m.no_vendor_page; row.noVendorShutdown = !!m.no_vendor_shutdown;
      } else if (m.note) row.dateNote = m.note;
      if (m.source_url && m.replacement) {
        row.replacement = m.replacement; row.replacementId = m.replacement_id || null;
        const rm = row.replacementId && models.get(row.replacementId);
        if (rm) row.replacementPrice = { in: rm.in, out: rm.out };
      }
    } else if (retired.has(e.id)) row.status = "retired";
    const hits = (byModel.get(e.id) || []).filter(([v]) => shown.includes(v));
    let best = null;
    for (const [v, r] of hits) {
      const c = v.cheapest;
      if (c && r.status === "cleared" && r.cost_per_success && c.cost_per_success < r.cost_per_success && c.model !== e.id) {
        const gain = 1 - c.cost_per_success / r.cost_per_success;
        if (!best || gain > best.gain) best = { gain, v, r };
      }
    }
    if (best) row.beaten = best; else if (hits.length) row.verdict = { v: hits[0][0], r: hits[0][1] };
    rows.push(row);
  }
  // The baseline to test against: the vendor's replacement for an expiring id; otherwise the id itself while it is listed.
  const groups = new Map();
  const add = (baseline, row, why) => {
    if (!groups.has(baseline)) groups.set(baseline, { baseline, ids: [], why, exp: row.exp, live: false });
    const g = groups.get(baseline);
    g.ids.push(row.id);
    if (!(row.days < 0)) { g.live = true; if (why === "replacement" && row.days > 0) { const id = row.id.replace(/:batch$/, ""); g.current ??= []; if (!g.current.includes(id)) g.current.push(id); } }
    if (row.exp && (!g.exp || row.exp < g.exp)) g.exp = row.exp;
  };
  for (const r of rows) if (r.status === "expiring" && r.replacementId && models.has(r.replacementId)) add(r.replacementId, r, "replacement");
  const blend = (r) => 3 * r.price.in + r.price.out;
  if (!groups.size) for (const r of rows.filter((x) => x.status === "listed").sort((a, b) => blend(b) - blend(a) || a.id.localeCompare(b.id))) add(r.id, r, "current");
  // Expiring ids whose replacement is not on file (or not on the list): the buyer names the model they will move to.
  const orphans = rows.filter((r) => r.status === "expiring" && !(r.replacementId && models.has(r.replacementId))).map((r) => r.id);
  const ordered = [...groups.values()];
  if (ordered[0] && ordered[0].why === "replacement") ordered.sort((a, b) => String(a.exp).localeCompare(String(b.exp)) || a.baseline.localeCompare(b.baseline));
  const count = (s) => rows.filter((r) => r.status === s).length;
  return {
    rows, groups: ordered, orphans, shown, taskWarning,
    counts: { pinned: rows.length, retired: count("expiring") + count("retired"), unlisted: count("unlisted"), beaten: rows.filter((r) => r.beaten).length },
  };
}

const atDefaultEffort = (j) => (j.alsoChange || []).some((m) => saysSetNone(m.lines, m.to));

/** For the retiring ids whose replacement is a gpt-6 model: the lines, in the files that pin them, that pass a
 *  setting the new model treats differently. One entry per target: { to, ids, lines }. */
export function alsoChange(root, rows) {
  const moves = new Map();
  for (const r of rows) {
    if (r.status !== "expiring" || !r.replacement || !isGpt6(r.replacement)) continue;
    if (!moves.has(r.replacement)) moves.set(r.replacement, { to: r.replacement, ids: [], files: [] });
    const m = moves.get(r.replacement);
    m.ids.push(r.id);
    m.files.push(...r.where.map((w) => w.slice(0, w.lastIndexOf(":"))));
  }
  return [...moves.values()].map(({ to, ids, files }) => ({ to, ids, lines: paramHits(root, files) }));
}

const NOT_ENOUGH = "Changing the model name is not enough";
const noneFound = (ids) => `No tools, stop, temperature, top_p or logprobs found in the files that pin ${ids}. ${NOT_SEEN}`;

// ---- 4. Output ----
// A date only OpenRouter's list gives (a no_replacement row the vendor's page does not date) is printed as OpenRouter's, never as the vendor's shutdown.
const orDate = (r) => r.noReplacement && r.dateBy !== "vendor";
const orWhy = (r) => r.noVendorShutdown ? "the vendor's page shows no shutdown" : "not confirmed by the vendor";
const when = (r) => orDate(r)
  ? (r.days < 0 ? `OpenRouter listed ${r.exp}, now past; ${orWhy(r)}` : r.days === 0 ? `OpenRouter lists today (${r.exp}); ${orWhy(r)}` : `OpenRouter lists ${r.exp} (${r.days} day${r.days === 1 ? "" : "s"}); ${orWhy(r)}`)
  : (r.days < 0 ? `retired on ${r.exp}` : r.days === 0 ? `shuts down today (${r.exp})` : `shuts down ${r.exp} (${r.days} day${r.days === 1 ? "" : "s"})`) + (r.dateNote ? " (the vendor's page; see the note)" : "");
// 'the vendor names no replacement' only where the vendor's page was read and says nothing more; a page that points somewhere, or no page, is printed as a note.
const namesNone = (r) => r.noReplacement && !r.pointsTo && !r.noVendorPage;
const at = (where) => where.slice(0, 3).join(", ") + (where.length > 3 ? ` +${where.length - 3} more` : "");
const priceTxt = (p) => `$${g6(p.in)} / $${g6(p.out)} per Mtok in/out`;

const VENDOR = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", mistral: "Mistral" };
const waveUrl = (p) => `${p.url}?utm_source=scan&utm_campaign=${p.vendor}-${p.date}`;
/** the shutdown dates with a page in the guard data (deadline_pages). The page of each date the repo pins, then the next
 *  dates it does not pin, at most two, so a clean repo still learns what is coming. */
export function waveLines(guard, rows, today) {
  const pages = (guard.deadline_pages || []).filter((p) => p.date >= today);
  const pinned = new Set(rows.filter((r) => r.status === "expiring").map((r) => r.exp));
  const L = [];
  for (const p of pages.filter((p) => pinned.has(p.date))) L.push(`The ${p.date} page (every retiring id, the vendor's page, the grep line): ${waveUrl(p)}`);
  const next = pages.filter((p) => !pinned.has(p.date)).slice(0, 2);
  if (next.length) L.push(`Next shutdowns you do not pin:`, ...next.map((p) => `  ${p.date}  ${VENDOR[p.vendor] || p.vendor} ${p.ids.join(", ")} -> ${p.replacements.join(", ")}  ${waveUrl(p)}`));
  return L;
}

/** The terminal text. */
export function textReport(j, { guard, files, today }) {
  const L = [];
  const listDate = guard.price_list.date;
  if (!j.rows.length) {
    L.push(`No pinned model ids found in ${files} scanned file${files === 1 ? "" : "s"}. Guard data of ${listDate}.`);
    L.push("", `Is a cheaper model good enough for your task? From your production logs (no labels needed):`, `  ${logsLine(null)}`, `or on rows you wrote (input,expected):`, `  ${runLine("<the model you use>")}`);
    const w = waveLines(guard, [], today);
    if (w.length) L.push("", ...w);
    L.push("", `Shutdown dates and how the scan works: https://grain64.com/clearbar/guard/?utm_source=scan`);
    return L.join("\n");
  }
  const exp = j.rows.filter((r) => r.status === "expiring").sort((a, b) => a.exp.localeCompare(b.exp) || a.id.localeCompare(b.id));
  const ret = j.rows.filter((r) => r.status === "retired");
  const listed = j.rows.filter((r) => r.status === "listed");
  const unl = j.rows.filter((r) => r.status === "unlisted");
  L.push(`${j.rows.length} pinned model id${j.rows.length === 1 ? "" : "s"} in ${files} scanned file${files === 1 ? "" : "s"} · guard data of ${listDate} · today ${today}`);
  if (exp.length) {
    L.push("", `With a shutdown date (${exp.length}):`);
    for (const r of exp) {
      L.push(`  ${r.id}  ${when(r)}  at ${at(r.where)}`);
      if (r.replacement) L.push(`      vendor replacement: ${r.replacement}${r.replacementId && r.replacementId.split("/")[1] !== r.replacement ? ` (OpenRouter id ${r.replacementId})` : ""}${r.replacementPrice ? `, list price ${priceTxt(r.replacementPrice)} (was $${g6(r.price.in)} / $${g6(r.price.out)})` : ""}`);
      else if (namesNone(r)) L.push(`      vendor replacement: no other model named. ${r.noReplacement}`);
      else if (r.noReplacement) L.push(`      note: ${r.noReplacement}`);
      else L.push(`      vendor replacement: not on file; check the vendor's page`);
      const rs = r.replacementId && !r.beaten && !r.verdict ? replacementSummary(guard, r) : null;
      if (rs) L.push(`      ${rs.text}${rs.url ? `: ${rs.url}` : ""}`);
      else if (r.replacementId && !r.beaten && !r.verdict) L.push(`      vs its replacement: no public verdict yet`);
      if (r.dateNote) L.push(`      note: ${r.dateNote}`);
      if (r.sourceUrl) L.push(`      ${r.noVendorPage ? "OpenRouter's page" : "vendor page"}: ${r.sourceUrl}`);
      else L.push(`      date not confirmed on a vendor page`);
    }
  }
  for (const m of j.alsoChange || []) {
    if (!m.lines.length) { L.push("", noneFound(m.ids.join(", "))); continue; }
    L.push("", `${NOT_ENOUGH} (${m.ids.join(", ")} -> ${m.to}):`);
    for (const a of paramAdvice(m.lines, m.to)) L.push(`  - ${a}`);
    for (const u of paramSources(m.to)) L.push(`    ${u}`);
    L.push(`  ${NOT_SEEN}`);
  }
  if (ret.length) {
    L.push("", `Retired, no longer on the price list (${ret.length}):`);
    for (const r of ret) L.push(`  ${r.id}  at ${at(r.where)}`);
  }
  if (listed.length) L.push("", `Listed, no shutdown date (${listed.length}): ${listed.map((r) => r.id).join(", ")}`);
  if (unl.length) {
    L.push("", `Not on the ${listDate} price list: renamed, misspelt or private (${unl.length}):`);
    for (const r of unl) L.push(`  ${r.id}  at ${at(r.where)}`);
  }
  if (j.groups.length) {
    const moving = j.groups[0].why === "replacement";
    L.push("", moving
      ? `Before you move: is a cheaper model good enough for your task? Test the replacement against cheaper models on your own rows (key from OPENROUTER_API_KEY, a few cents to a dollar):`
      : `Is a cheaper model good enough for your task? Test against cheaper models on your own rows (key from OPENROUTER_API_KEY, a few cents to a dollar):`);
    if (atDefaultEffort(j)) L.push(`These commands run gpt-6-luna at its default reasoning effort, medium. To test "none", add --effort none.`);
    const shownGroups = moving ? j.groups : j.groups.slice(0, 3);
    for (const g of shownGroups) {
      L.push("", moving ? `  ${g.ids.join(", ")} -> ${g.baseline}` : `  ${g.baseline}`);
      const ll = groupLogsLine(g);
      if (ll) L.push(`  from your production logs (no labels needed; your logged model stays the baseline):`, `  ${ll}`);
      if (ll && !(g.current && g.current.length)) L.push(`  or from rows you wrote (input,expected):`);
      if (g.current && g.current.length) L.push(`  or from rows you wrote (input,expected). Test ${short(g.baseline)} against what you run today, while it still answers:`);
      for (const line of groupRunLines(g)) L.push(`  ${line}`);
    }
    if (shownGroups.length < j.groups.length) L.push("", `  The same line for the other ${j.groups.length - shownGroups.length}: ${j.groups.slice(3).map((g) => g.baseline).join(", ")}`);
    if (j.orphans.length) L.push("", `  ${j.orphans.join(", ")}: no vendor replacement on the price list; put the model you will move to after --baseline.`);
    L.push("", `export.jsonl: your logged calls (OpenAI chat logs, a Langfuse or Helicone export). pairs.csv: input,expected columns, 50 to 300 of your real rows. prompt.txt: your system prompt.`);
    L.push(`No rows yet? Try it simulated on bundled example rows (no key, no spend):`, `  ${groupExampleLine(j.groups[0])}`);
  } else if (j.orphans.length || ret.length) {
    L.push("", `Pick the model you will move to and test cheaper ones on your own rows:`, `  ${runLine("<the model you will move to>")}`);
  }
  if (j.groups.length) L.push("", actionLine("scan"));
  const w = waveLines(guard, j.rows, today);
  if (w.length) L.push("", ...w);
  L.push("", `Guide: ${REPO}?utm_source=scan&utm_campaign=scan · all dates: https://grain64.com/clearbar/guard/?utm_source=scan`);
  return L.join("\n");
}

/** The GitHub job summary (markdown), the Action's output. Links carry utm_source=action. */
export function githubReport(j, { guard, files, today, dataUrl }) {
  const UTM = "?utm_source=action";
  const link = (v) => v.url + UTM;
  const listDate = guard.price_list.date;
  const L = ["## clearbar scan"];
  if (!j.rows.length) L.push(`No pinned model ids found in ${files} scanned file${files !== 1 ? "s" : ""}. Price list of ${listDate}.`);
  else {
    const c = j.counts;
    L.push(`${c.pinned} pinned model id${c.pinned !== 1 ? "s" : ""} in ${files} scanned file${files !== 1 ? "s" : ""} · data of ${listDate} · ${c.retired} retired or expiring · ${c.unlisted} not on the price list · ${c.beaten} beaten on cost by a model that passed a public verdict`);
    L.push("", "| Model | Found at | Status | List price | Against the public verdicts |", "|---|---|---|---|---|");
    for (const r of j.rows) {
      const where = r.where.slice(0, 3).map((w) => "`" + w + "`").join(", ") + (r.where.length > 3 ? ` +${r.where.length - 3} more` : "");
      if (r.status === "unlisted") { L.push(`| \`${r.id}\` | ${where} | not on the ${listDate} price list |  | retired, renamed or misspelt: check the id at https://openrouter.ai/models |`); continue; }
      if (r.status === "retired" && !r.price) { L.push(`| \`${r.id}\` | ${where} | **retired** |  | a published verdict ranked it once; the ${listDate} price list no longer carries it |`); continue; }
      let status = "listed";
      if (r.status === "expiring") {
        status = orDate(r) ? `**${when(r)}**` : r.days < 0 ? `**retired on ${r.exp}**` : r.days === 0 ? `**shuts down today (${r.exp})**` : `**expires ${r.exp} (${r.days} day${r.days !== 1 ? "s" : ""})**`;
        if (!r.sourceUrl) status += " · date not confirmed on a vendor page; check the vendor's page";
        else if (r.noReplacement && !r.replacement) status += ` · ${namesNone(r) ? "vendor names no replacement: " : "note: "}${r.noReplacement} · [${r.noVendorPage ? "OpenRouter's page" : "vendor page"}](${r.sourceUrl})`;
        else status += (r.replacement ? ` · vendor replacement: \`${r.replacement}\`${r.replacementPrice ? ` ($${g6(r.replacementPrice.in)} / $${g6(r.replacementPrice.out)} per Mtok in/out)` : ""}` : "") + ` · [vendor page](${r.sourceUrl})`;
        if (r.dateNote) status += ` · note: ${r.dateNote}`;
      } else if (r.status === "retired") status = "retired";
      let ev;
      if (r.beaten) {
        const { gain, v, r: vr } = r.beaten;
        ev = `passed ${v.title} at ${usd(vr.cost_per_success)} per success; **${v.cheapest.model}** passed at ${usd(v.cheapest.cost_per_success)} (${Math.round(gain * 100)}% less) · [verdict](${link(v)})`;
      } else if (r.verdict) {
        const { v, r: vr } = r.verdict;
        ev = `on ${v.title}: ${vr.status}, ${usd(vr.cost_per_success)} per success; cheapest passing is ${v.cheapest ? v.cheapest.model : "the baseline"} · [verdict](${link(v)})`;
      } else {
        // One command per id: an id moving to a replacement points at that replacement's line below; a retiring id with
        // no replacement on file never becomes a baseline (it will stop answering).
        const g = j.groups.find((x) => x.ids.includes(r.id) && x.baseline !== r.id);
        const base = r.status === "expiring" ? null : r.id;
        const rs = g && r.status === "expiring" ? replacementSummary(guard, r, "action") : null;
        ev = rs ? `${rs.text}${rs.url ? ` · [the ${r.exp} page](${rs.url})` : ""}. Test it on your own rows: the command under *Before you move* below`
          : g ? `no public verdict yet. Test \`${g.baseline}\` against cheaper models on your own rows: the command under *Before you move* below`
          : base ? `no public verdict yet. Is a cheaper model good enough for *your* task? [\`${runLine(base)}\`](${REPO}?utm_source=action&utm_campaign=guard)`
          : `no public verdict yet. Put the model you will move to after \`--baseline\` in \`${runLine("<model>")}\``;
      }
      L.push(`| \`${r.id}\` | ${where} | ${status} | ${priceTxt(r.price)} | ${ev} |`);
    }
  }
  for (const m of j.alsoChange || []) {
    const ids = m.ids.map((i) => "`" + i + "`").join(", ");
    if (!m.lines.length) { L.push("", noneFound(ids)); continue; }
    L.push("", `### ${NOT_ENOUGH}: ${ids} → \`${m.to}\``, "");
    for (const a of paramAdvice(m.lines, m.to, { md: true })) L.push(`- ${a}`);
    const src = paramSources(m.to);
    if (src.length) L.push("", `OpenAI's pages: ${src.map((u, i) => `[${["model page", "API reference", "migration guide"][i]}](${u})`).join(", ")}. ${NOT_SEEN}`);
    else L.push("", NOT_SEEN);
  }
  if (j.groups.length) {
    L.push("", j.groups[0].why === "replacement" ? "### Before you move: is a cheaper model good enough for your task?" : "### Is a cheaper model good enough for your task?", "");
    L.push(`Run it on your own rows with your own key (\`OPENROUTER_API_KEY\`), on your machine. [How](${REPO}?utm_source=action&utm_campaign=guard)`, "");
    if (atDefaultEffort(j)) L.push(`These commands run gpt-6-luna at its default reasoning effort, medium. To test "none", add --effort none.`, "");
    for (const g of j.groups) {
      L.push(`${g.ids.map((i) => "`" + i + "`").join(", ")} → \`${g.baseline}\``, "");
      const ll = groupLogsLine(g);
      const cur = g.current && g.current.length;
      if (ll) L.push("From your production logs (OpenAI chat logs, a Langfuse or Helicone export; no labels needed, your logged model stays the baseline):", "", "```", ll, "```", "");
      L.push(cur ? `${ll ? "Or from" : "From"} rows you wrote (input,expected). Test \`${short(g.baseline)}\` against what you run today, while it still answers:` : `${ll ? "Or from" : "From"} rows you wrote (input,expected):`, "");
      L.push("```", ...groupRunLines(g), "```", "");
    }
    L.push(`No rows yet? \`${groupExampleLine(j.groups[0])}\` runs it simulated on bundled example rows (no key, no spend).`);
    L.push("", `**Every month, as a pull request:** add \`uses: ${ACTION_USES}\` to a workflow (pin by full commit SHA, not by tag: replace \`<full-commit-sha>\`); it runs this verdict on your rows with your key and opens a pull request that swaps the id when a cheaper model passes. [The workflow file](${REPO}?utm_source=action&utm_campaign=switch#the-switch-action)`);
  }
  L.push("", "### Cheapest model that passed, per public verdict", "", "| Task | Verdict | Cheapest passing | Cost per successful task | vs baseline |", "|---|---|---|---|---|");
  for (const v of j.shown) {
    const c = v.cheapest;
    if (c) L.push(`| ${v.task} | [${v.title}](${link(v)}) | \`${c.model}\` | ${usd(c.cost_per_success)} | ${c.saving_pct ? `${Math.round(c.saving_pct * 100)}% cheaper than \`${v.baseline}\`` : "baseline"} |`);
    else L.push(`| ${v.task} | [${v.title}](${link(v)}) | the baseline | | |`);
  }
  L.push("");
  const age = daysBetween(listDate, today);
  if (age > 7) L.push(`> Data of ${listDate} is ${age} days old: the guard's price list is refreshed weekly, so a newer copy may be pending at ${dataUrl}.`, "");
  L.push(`Verdicts priced ${guard.verdicts_priced_at} on public datasets, retries and failed attempts counted. Re-run one on your own examples: https://grain64.com/clearbar/${UTM}`);
  return L.join("\n") + "\n";
}

/** The JSON a script can read. */
export function jsonReport(j, { guard, files, today }) {
  return JSON.stringify({
    schema: "clearbar.scan.v1", today, guard_data: guard.price_list.date, files, counts: j.counts,
    ids: j.rows.map((r) => ({ id: r.id, status: r.status, shutdown: r.exp, days_left: r.days, replacement: r.replacement, replacement_id: r.replacementId, ...(namesNone(r) ? { vendor_names_no_replacement: true } : {}), ...(r.pointsTo ? { vendor_points_to: r.pointsTo } : {}), ...(r.noVendorPage ? { no_vendor_page: true } : {}), ...(orDate(r) ? { date_by: "openrouter" } : {}), ...(r.noReplacement || r.dateNote ? { note: r.noReplacement || r.dateNote } : {}), source_url: r.sourceUrl, where: r.where })),
    commands: j.groups.map((g) => ({ ids: g.ids, baseline: g.baseline, logs: groupLogsLine(g), run: groupRunLines(g)[0], runs: groupRunLines(g), try: groupExampleLine(g) })),
    ...(j.alsoChange && j.alsoChange.length ? { also_change: j.alsoChange.map((m) => ({ to: m.to, ids: m.ids, lines: m.lines, advice: paramAdvice(m.lines, m.to), sources: paramSources(m.to), note: NOT_SEEN })) } : {}),
  }, null, 2);
}

// ---- 5. The command ----
/** --fail-within: a whole number of days, 0 or more; empty (the Action's default) means off. */
export function failWithin(v) {
  if (v == null || v === "" || v === false) return null;
  if (v === true || !/^\d{1,4}$/.test(String(v).trim())) throw new ScanError(`--fail-within ${v === true ? "" : v}: give a number of days, e.g. --fail-within 30`.replace("within :", "within:"));
  return Number(String(v).trim());
}

const todayUtc = () => new Date().toISOString().slice(0, 10);

/**
 * args: { _: ["scan", path?], guard, today, format, task, "fail-on-retired", "fail-on-unlisted" }.
 * Returns the exit code (1 only when a fail-on flag is set and met).
 */
export async function scan(args, { out = (s) => process.stdout.write(s + "\n"), err = (s) => process.stderr.write(s + "\n"), cwd = process.cwd(), env = {}, fetchImpl } = {}) {
  const format = args.format && args.format !== true ? String(args.format) : "text";
  if (!["text", "github", "json"].includes(format)) throw new ScanError(`--format ${args.format}: choose text, github or json`);
  const today = args.today && args.today !== true ? String(args.today) : todayUtc();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || Number.isNaN(dayMs(today))) throw new ScanError(`--today ${args.today}: give a date as YYYY-MM-DD`);
  const src = args.guard && args.guard !== true ? String(args.guard) : GUARD_URL;
  // Locations print relative to the folder scanned (one folder given) or to the working folder (the Action: the runner workspace).
  let root = resolve(cwd, format === "github" && env.GITHUB_WORKSPACE ? env.GITHUB_WORKSPACE : ".");
  let targets = args._.length > 1 ? args._.slice(1).map(String) : ["."];
  if (targets.length === 1) {
    const p = resolve(root, targets[0]);
    let dir = false;
    try { dir = statSync(p).isDirectory(); } catch { throw new ScanError(`${targets[0]}: no such file or folder`); }
    if (dir && format !== "github") { root = p; targets = ["."]; } // the Action keeps paths repo-relative (annotations)
  }
  const files = listFiles(root, targets);
  let guard;
  const within = failWithin(args["fail-within"]);
  try { guard = await loadGuard(/^https?:\/\/|^file:/.test(src) ? src : resolve(cwd, src), { fetchImpl, via: format === "github" ? "action" : "scan", agent: "scan" }); }
  catch (e) {
    const msg = `could not read the guard data at ${src}: ${e.message}. Nothing was checked.`;
    if (format === "github") { out(`::warning::clearbar scan ${msg}`); writeOutputs(env, { pinned: 0, retired: 0, unlisted: 0, beaten: 0 }); return 0; }
    throw new ScanError(msg + " Check your connection, or pass --guard <saved copy of " + GUARD_URL + ">.");
  }
  const found = findIds(root, files, makeResolver(guard));
  const task = args.task && args.task !== true ? String(args.task).trim().toLowerCase() : "";
  const j = judge(guard, found, { today, task });
  j.alsoChange = alsoChange(root, j.rows);
  const ctx = { guard, files: files.length, today, dataUrl: src };
  if (format === "json") out(jsonReport(j, ctx));
  else if (format === "text") out(textReport(j, ctx));
  else {
    if (j.taskWarning) out(`::warning::${j.taskWarning}`);
    const text = githubReport(j, ctx);
    out(text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text);
    writeOutputs(env, j.counts);
    for (const r of j.rows) if (r.status !== "listed") {
      const w = r.where[0], k = w.lastIndexOf(":");
      out(`::warning file=${w.slice(0, k)},line=${w.slice(k + 1)}::${r.id} is retired, expiring or not on the price list of ${guard.price_list.date}`);
    }
  }
  const flag = (k) => args[k] === true || String(args[k] || "").toLowerCase() === "true";
  // --fail-within <days> fails the build while any found id shuts down within that many days (or already has).
  if (within != null) {
    const soon = j.rows.filter((r) => r.status === "expiring" && r.days <= within).sort((a, b) => a.days - b.days || a.id.localeCompare(b.id));
    if (soon.length) {
      const line = `--fail-within ${within}: ${soon.map((r) => `${r.id} ${when(r)}`).join(", ")}. Exit 1.`;
      if (format === "github") out(`::error::clearbar scan ${line}`); else err(line);
      return 1;
    }
  }
  return (flag("fail-on-retired") && j.counts.retired) || (flag("fail-on-unlisted") && j.counts.unlisted) ? 1 : 0;
}

function writeOutputs(env, counts) {
  if (!env.GITHUB_OUTPUT) return;
  appendFileSync(env.GITHUB_OUTPUT, Object.entries(counts).map(([k, v]) => `${k}=${v}\n`).join(""));
}
