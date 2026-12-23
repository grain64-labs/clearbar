// `clearbar rescore --labels clearbar-labels.json`. Turns an agreement run (mode "agreement") into a
// labelled verdict (mode "labelled") from the buyer's decisions on the rows where answers differed. No key, no model
// call: everything it needs is in the run's clearbar-result.json (its "rescore" block).
//
// How a decision becomes a score, per row:
//   decided row:   your current model is right iff reference_right; a candidate that gave the same answer shares that;
//                  a candidate that differs is right only if the decision lists it in right[].
//   undecided row: your current model's answer is taken as right (so a candidate that differs is wrong). Allowed only
//                  on rows the leading candidate does not differ on; a required row left undecided stops the rescore. A candidate
//                  that differs on an undecided row is not scored and is listed as "not decided: agreement only".
// On rows where every model agreed, all are right or all wrong together, so they never enter the paired test's
// discordant counts: the "taken as right" assumption there does not move the non-inferiority result.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { resolve, join, basename, dirname, relative } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
/** The decisions for the bundled log (`run --logs --example`), from BANKING77's own labels. */
export const EXAMPLE_LABELS = fileURLToPath(new URL("../examples/logs-200.labels.jsonl", import.meta.url));
import { buildResult } from "../lib/report.mjs";
import { summarize, terminal, parseVolume, parseBill, DOCS_URL } from "./verdict.mjs";
import { html } from "./html.mjs";

export class RescoreError extends Error {}

/** Where the report's "Save decisions" lands: the browser's downloads folder (CLEARBAR_DOWNLOADS overrides, for tests). */
export const downloadsDir = (env = process.env) => env.CLEARBAR_DOWNLOADS || join(homedir(), "Downloads");

/** Does a decisions file belong to this run? Stamped files must carry its ran_at; older ones must name
 *  only rows of this run. */
export function labelsMatch(labels, result) {
  if (!labels || typeof labels !== "object" || !labels.decisions || typeof labels.decisions !== "object") return false;
  if (labels.run) return labels.run === result.ran_at;
  const ids = Object.keys(labels.decisions);
  const rowIds = new Set(((result.rescore && result.rescore.rows) || []).map((r) => r.id));
  return ids.length > 0 && ids.every((id) => rowIds.has(id));
}

/** the newest clearbar-labels*.json in the downloads folder that matches this run, or null.
 *  Browsers name a second save "clearbar-labels (1).json" or "clearbar-labels-1.json", so every such name counts. */
export function findDownloadedLabels(result, dir) {
  let names;
  try { names = readdirSync(dir); } catch { return null; }
  const found = names.filter((n) => /^clearbar-labels.*\.json$/i.test(n)).map((n) => {
    const file = join(dir, n);
    try { return { file, mtime: statSync(file).mtimeMs, labels: JSON.parse(readFileSync(file, "utf8")) }; } catch { return null; }
  }).filter((x) => x && labelsMatch(x.labels, result)).sort((a, b) => b.mtime - a.mtime);
  return found[0] || null;
}

const clip = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + " …" : s; };
const r6 = (x) => Math.round(x * 1e6) / 1e6;

/** What the run keeps so a rescore needs no cache and no call: the config, prices, rows (clipped) and every cell's score. */
export function rescoreBlock({ config, rows, models, prices, cell }) {
  const cells = [];
  for (const m of models) for (const row of rows) {
    const c = cell(m, row);
    if (!c) continue;
    cells.push({
      model: m, rowId: row.id, success: !!c.success, outcome: c.outcome, output: clip(c.output, 300), reason: clip(c.reason, 200),
      cost: r6(c.cost || 0), ms: c.ms || 0, logged: !!c.logged,
      attempts: (c.attempts || []).map((a) => ({ cost: r6(a.cost || 0), ...(a.cost_estimated ? { cost_estimated: true } : {}) })),
    });
  }
  const { judge, ...cfg } = config;
  return {
    config: { ...cfg, ...(judge ? { judge: { model: judge.model } } : {}) },
    prices: Object.fromEntries(models.filter((m) => prices[m]).map((m) => [m, prices[m]])),
    rows: rows.map((r) => ({ id: r.id, input: clip(r.input, 400), expected: clip(r.reference, 300) })),
    cells,
  };
}

export const LABELS_SCHEMA = "clearbar.labels.v1";

/** Checks a labels file against the run; returns { decisions: Map, unknown: [] }. */
export function readLabels(labels, result) {
  if (!labels || typeof labels !== "object" || !labels.decisions || typeof labels.decisions !== "object") {
    throw new RescoreError(`the labels file has no "decisions": save it from the report's "Save decisions" button, or write { "schema": "${LABELS_SCHEMA}", "decisions": { "<row id>": { "reference_right": false, "right": ["<model id>"] } } }`);
  }
  const rowIds = new Set(result.rescore.rows.map((r) => r.id));
  const modelIds = new Set(result.models.map((m) => m.model));
  const decisions = new Map();
  const unknown = [];
  const otherModels = new Set(); // named in right[] but not run here (a decisions file from another run): skipped, named once
  for (const [id, d] of Object.entries(labels.decisions)) {
    if (!rowIds.has(id)) { unknown.push(id); continue; }
    if (!d || typeof d.reference_right !== "boolean") throw new RescoreError(`row ${id}: "reference_right" must be true or false`);
    const right = d.right == null ? [] : d.right;
    if (!Array.isArray(right)) throw new RescoreError(`row ${id}: "right" must be a list of model ids`);
    for (const m of right) if (!modelIds.has(m)) otherModels.add(String(m));
    decisions.set(id, { reference_right: d.reference_right, right: right.filter((m) => m !== result.baseline && modelIds.has(m)) });
  }
  return { decisions, unknown, otherModels: [...otherModels] };
}

/** The cells with success re-read from the decisions (see the header). Pure. */
export function relabel(cells, decisions, baseline) {
  return cells.map((c) => {
    const d = decisions.get(c.rowId);
    let success;
    if (c.model === baseline) success = d ? d.reference_right : true;
    else if (c.outcome === "invalid" || c.outcome === "error" || c.outcome === "unjudged") success = false;
    else if (d && d.right.includes(c.model)) success = true;
    else if (c.success) success = d ? d.reference_right : true; // same answer as your current model
    else success = false; // differs, and not marked right
    // on a row the buyer marked wrong, the reason says so (the scorer's "equals <logged answer>
    // failed" would name the answer they rejected as the expected one).
    let reason = c.reason;
    if (!success && d && !d.reference_right && c.outcome !== "invalid" && c.outcome !== "error" && c.outcome !== "unjudged") {
      reason = c.model === baseline || c.success ? "marked wrong by you" : "not marked right by you";
    }
    return { ...c, success, reason, outcome: success ? "pass" : c.outcome === "pass" ? "wrong" : c.outcome };
  });
}

/** a row the buyer marked wrong shows as expected the answer they ticked right, else "not '<logged>'". */
export function relabelRows(rows, cells, decisions) {
  return rows.map((r) => {
    const d = decisions.get(r.id);
    if (!d || d.reference_right) return r;
    const ticked = [...new Set(cells.filter((c) => c.rowId === r.id && d.right.includes(c.model)).map((c) => String(c.output)))];
    const expected = ticked.length ? ticked.join("  or  ") : `not "${r.expected}" (you marked the logged answer wrong)`;
    return { ...r, expected };
  });
}

/** agreement result + labels -> the labelled result (mode "labelled"), or { missing } when a required row is undecided. */
export function labelledResult(result, labels) {
  if (!result || result.mode !== "agreement" || !result.rescore) {
    throw new RescoreError("that result file is not from a log run (clearbar run --logs ...): rescore needs the clearbar-result.json such a run writes");
  }
  const { decisions, unknown, otherModels } = readLabels(labels, result);
  const missing = result.disagreements.filter((d) => d.required && !decisions.has(d.row)).map((d) => d.row);
  if (missing.length) return { missing, unknown, otherModels };
  const { config, prices, rows, cells } = result.rescore;
  // score each candidate whose differing rows are all decided; the rest stay agreement only.
  const undecidedFor = (m) => result.disagreements.filter((d) => !decisions.has(d.row) && d.answers.some((a) => a.model === m && !a.agrees)).length;
  const notDecided = config.candidates.map((m) => ({ model: m, undecided: undecidedFor(m) })).filter((x) => x.undecided > 0);
  const scored = config.candidates.filter((m) => !notDecided.some((x) => x.model === m));
  const models = [config.baseline, ...scored];
  const relabelled = relabel(cells, decisions, config.baseline);
  const built = buildResult({
    config: { ...config, candidates: scored }, rows: relabelRows(rows, cells, decisions), cells: relabelled, prices, snapshotAt: result.price_snapshot_at, spent: 0, capped: result.capped, ranAt: result.ran_at, models,
  });
  const flips = [...decisions.values()].filter((d) => !d.reference_right).length;
  const optionalUndecided = result.disagreements.filter((d) => !d.required && !decisions.has(d.row)).length;
  const labelled = {
    ...built,
    run_cost_usd: result.run_cost_usd,
    ...(result.baseline_price_source ? { baseline_price_source: result.baseline_price_source, baseline_price_date: result.baseline_price_date, baseline_price_note: result.baseline_price_note } : {}),
    ...(result.judge ? { judge: result.judge } : {}),
    ...(result.effort ? { effort: result.effort } : {}),
    mode: "labelled",
    mode_line: `${decisions.size} decision${decisions.size === 1 ? "" : "s"}; your current model wrong on ${flips}`,
    mode_note: `Scored from your decisions on ${decisions.size} row${decisions.size === 1 ? "" : "s"} where answers differed (your current model was wrong on ${flips}). Rows with no decision take your current model's answer as right (how: ${DOCS_URL}#rescore).`,
    not_scored_line: notDecided.length ? `Not scored, rows undecided: ${notDecided.map((x) => `${x.model} ${x.undecided}`).join(", ")}` : null,
    labels: { decided: decisions.size, flipped: flips, optional_undecided: optionalUndecided, unknown_rows: unknown.length },
    not_decided: notDecided,
  };
  return { result: labelled, unknown, otherModels, flips };
}

export function rescore(args, { out = (s) => process.stdout.write(s + "\n"), err = (s) => process.stderr.write(s + "\n"), cwd = process.cwd(), env = process.env } = {}) {
  if (args.example) {
    if (args.labels && args.labels !== true) throw new RescoreError("--example brings its own decisions: drop --labels, or drop --example");
    args = { ...args, labels: EXAMPLE_LABELS };
    err("--example: the bundled decisions for the bundled log (run --logs --example), taken from the dataset's own labels. Yours: the report's Save decisions button writes clearbar-labels.json");
  }
  const noLabels = !args.labels || args.labels === true;
  const read = (flag, file) => {
    let text;
    try { text = readFileSync(resolve(cwd, file), "utf8"); } catch {
      const first = args.example && flag === "--result" ? ". rescore --example scores the run of the bundled log: run first  clearbar run --logs --example --fake" : flag === "--result" ? ": run  clearbar run --logs export.jsonl  here first (or point --result at its clearbar-result.json)" : "";
      throw new RescoreError(`${flag} ${file}: no such file here${first}`);
    }
    try { return JSON.parse(text); } catch { throw new RescoreError(`${flag} ${file}: not valid JSON`); }
  };
  const resultFile = args.result && args.result !== true ? String(args.result) : "clearbar-result.json";
  const result = read("--result", resultFile);
  // when the leading candidate differs on no row there is nothing to decide, so the run's command has no
  // --labels: use a saved decisions file if there is one (optional rows), else score with none.
  if (noLabels && !(result && result.mode === "agreement" && result.decisions_needed === 0)) throw new RescoreError("--labels is missing: the decisions file the report's \"Save decisions\" button downloads.\n  Example: clearbar rescore --labels clearbar-labels.json");
  const labelsArg = noLabels ? "clearbar-labels.json" : String(args.labels);
  let labels, labelsFile = labelsArg;
  if (noLabels && !existsSync(resolve(cwd, labelsArg)) && !findDownloadedLabels(result, downloadsDir(env))) {
    labels = { schema: LABELS_SCHEMA, decisions: {} }; labelsFile = null;
    err("no row needs a decision (the leading candidate gave your current model's answer on every row), so none is used");
  } else if (!args.example &&!existsSync(resolve(cwd, labelsArg)) && basename(labelsArg) === labelsArg) {
    const dir = downloadsDir(env);
    const hit = findDownloadedLabels(result, dir);
    if (!hit) throw new RescoreError(`--labels ${labelsArg}: no such file here, and no clearbar-labels*.json for this run in ${dir} (where your browser saves the report's "Save decisions" file). Move it here, or give its path: clearbar rescore --labels <path to the file>`);
    err(`--labels: ${labelsArg} is not in this folder; using ${hit.file} (the newest decisions file for this run in your downloads folder)`);
    labels = hit.labels; labelsFile = hit.file;
  } else labels = read("--labels", labelsArg);
  let volume, bill;
  try { volume = parseVolume(args.volume); bill = parseBill(args.bill === true ? null : args.bill); } catch (e) { throw new RescoreError(e.message); }
  // a bill or volume given to `run --logs` carries over, so the verdict says dollars a month.
  const kept = (result && result.clearbar) || {};
  if (bill == null && volume == null && (kept.bill_per_month || kept.volume_per_month)) { bill = kept.bill_per_month || null; volume = kept.volume_per_month || null; }
  const r = labelledResult(result, labels);
  if (r.otherModels.length) err(`note: the decisions name ${r.otherModels.length === 1 ? "a model" : "models"} this run did not try, skipped: ${r.otherModels.join(", ")}`);
  if (r.unknown.length) err(`note: ${r.unknown.length} decision${r.unknown.length === 1 ? " is" : "s are"} for rows not in this run, ignored (${r.unknown.slice(0, 5).join(", ")}${r.unknown.length > 5 ? ", …" : ""})`);
  if (r.missing) {
    throw new RescoreError(`${r.missing.length} row${r.missing.length === 1 ? "" : "s"} where ${result.decisions_lead || "the leading candidate"} differs ${r.missing.length === 1 ? "has" : "have"} no decision yet (${r.missing.slice(0, 8).join(", ")}${r.missing.length > 8 ? ", …" : ""}). No verdict until every one is decided: open the report, decide them, save, and run this again.`);
  }
  const labelled = r.result;
  const sum = summarize(labelled, { volume, bill });
  const simulated = !!(result.clearbar && result.clearbar.simulated);
  const files = { html: String(args.report && args.report !== true ? args.report : "clearbar-labelled-report.html"), json: String(args.json && args.json !== true ? args.json : "clearbar-labelled.json") };
  // the run's input files, re-based on where this result is written, so `switch` leaves them as they are.
  const inputs = (result.clearbar?.inputs || []).map((p) => relative(dirname(resolve(cwd, files.json)), resolve(dirname(resolve(cwd, resultFile)), p)));
  const json = { ...labelled, clearbar: { cli: "clearbar", simulated, inputs, from: resultFile, labels_file: args.example ? "examples/logs-200.labels.jsonl" : labelsFile, volume_per_month: volume, monthly: sum.monthly, bill: sum.bill, unsettled: sum.unsettled, ...(sum.gone ? { baseline_gone: { model: sum.gone.model, cheapest_passing: sum.gone.pick ? sum.gone.pick.model : null, shown_as_good: sum.gone.matched } } : {}) } };
  writeFileSync(resolve(cwd, files.json), JSON.stringify(json, null, 2) + "\n");
  writeFileSync(resolve(cwd, files.html), html(labelled, sum, { simulated, billHint: true, shareFile: files.json, modeNote: labelled.mode_note + (labelled.not_scored_line ? ` ${labelled.not_scored_line}.` : "") }));
  out(`MODE: labelled (${labelled.mode_line})\n`);
  const text = terminal(labelled, sum, { simulated, files, billHint: true });
  // the not-scored line sits right after the verdict block, before the file names
  const at = text.lastIndexOf("\nReport: ");
  out(labelled.not_scored_line && at >= 0 ? `${text.slice(0, at)}\n${labelled.not_scored_line}\n${text.slice(at)}` : text + (labelled.not_scored_line ? `\n${labelled.not_scored_line}` : ""));
  return { result: json };
}

