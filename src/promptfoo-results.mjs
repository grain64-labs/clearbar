// M10 part 6: `clearbar verdict --promptfoo results.json --baseline <provider id>`. The paired verdict and cost per
// success on evals the buyer already ran in promptfoo: no key, no model call. Their own asserts decided pass/fail.
//
// Read (from promptfoo's source, src/types/index.ts + src/types/results.ts, 2026-12-01):
//   the file `promptfoo eval -o results.json` writes: OutputFile { evalId, results: EvaluateSummaryV3 | V2, config, ... },
//   where results.results is EvaluateResult[]; a .jsonl output (one EvaluateResult per line) and a bare list read too.
//   Per EvaluateResult: provider { id, label }, promptIdx, testIdx, success, failureReason (0 none, 1 an assert failed,
//   2 an error), latencyMs, cost, vars, testCase, response.output, repeatIndex.
//   TODO (not verified in the source read): the inner shape of response (ProviderResponse); only response.output is
//   read, for display. Cost comes from the result's own `cost`; a provider with no cost on any row is refused, not
//   guessed.
// Rows pair by (promptIdx, testIdx). Only tests every compared provider ran enter the verdict; the rest are counted.
// promptfoo's own retries are not in the file, so tries per task is 1 and cost per success is promptfoo's cost.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, basename, extname } from "node:path";
import { fileURLToPath } from "node:url";
/** A bundled results file in promptfoo's OutputFile shape, built from a SIMULATED run of examples/pairs.csv (SOURCE.md). */
export const EXAMPLE_RESULTS = fileURLToPath(new URL("../examples/promptfoo-results.json", import.meta.url));
import { buildResult } from "../lib/report.mjs";
import { summarize, terminal, parseVolume, parseBill } from "./verdict.mjs";
import { html } from "./html.mjs";

export class PromptfooError extends Error {}

const clip = (s, n) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + " …" : s; };
const text = (v) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));
const providerOf = (e) => (e.provider && typeof e.provider === "object" ? e.provider.id || e.provider.label : typeof e.provider === "string" ? e.provider : null);

/** The EvaluateResult list from the file's text. */
export function readResults(raw, name = "results.json") {
  const ext = extname(name).toLowerCase();
  if (ext === ".jsonl") {
    return raw.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch { throw new PromptfooError(`--promptfoo ${name} line ${i + 1}: not valid JSON`); }
    });
  }
  let doc;
  try { doc = JSON.parse(raw); } catch (e) { throw new PromptfooError(`--promptfoo ${name}: not valid JSON (${e.message})`); }
  if (Array.isArray(doc)) return doc;
  if (doc && doc.results && Array.isArray(doc.results.results)) return doc.results.results;
  if (doc && Array.isArray(doc.results)) return doc.results;
  if (doc && (doc.tests || doc.prompts || doc.providers)) throw new PromptfooError(`--promptfoo ${name}: this looks like a promptfoo config or tests file, not eval output. Run promptfoo eval -o results.json and pass that file (or give this one to clearbar run --data).`);
  throw new PromptfooError(`--promptfoo ${name}: no eval results found (expected the file promptfoo eval -o results.json writes, with results.results)`);
}

/** EvaluateResult[] -> { providers: Map(id -> Map(rowId -> cell)), rows: Map(rowId -> row), skipped }. */
export function collect(list) {
  const providers = new Map();
  const rows = new Map();
  const skipped = { repeat: 0, no_provider: 0, duplicate: 0 };
  const multiPrompt = new Set(list.map((e) => e && e.promptIdx)).size > 1;
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    if (Number(e.repeatIndex) > 0) { skipped.repeat++; continue; }
    const p = providerOf(e);
    if (!p || !Number.isInteger(e.testIdx)) { skipped.no_provider++; continue; }
    const id = multiPrompt ? `p${e.promptIdx}-t${e.testIdx}` : `t${e.testIdx}`;
    if (!providers.has(p)) providers.set(p, new Map());
    const cells = providers.get(p);
    if (cells.has(id)) { skipped.duplicate++; continue; }
    const cost = Number.isFinite(Number(e.cost)) && e.cost != null ? Number(e.cost) : null;
    const success = e.success === true;
    const output = text(e.response && e.response.output);
    const reason = e.error ? text(e.error) : e.gradingResult && e.gradingResult.reason ? text(e.gradingResult.reason) : "";
    cells.set(id, {
      model: p, rowId: id, success, outcome: success ? "pass" : e.failureReason === 2 ? "error" : "wrong",
      output: clip(output, 300), reason: clip(reason, 200), cost: cost ?? 0, cost_known: cost != null,
      ms: Number(e.latencyMs) || 0, attempts: [{ cost: cost ?? 0 }],
    });
    if (!rows.has(id)) {
      const vars = e.vars || (e.testCase && e.testCase.vars) || {};
      const input = typeof vars.input === "string" ? vars.input : Object.keys(vars).length ? JSON.stringify(vars) : text(e.prompt && e.prompt.raw);
      const asserts = (e.testCase && Array.isArray(e.testCase.assert)) ? e.testCase.assert : [];
      const expected = asserts.length ? asserts.map((a) => `${a.type}${a.value != null ? " " + text(a.value) : ""}`).join("; ") : "(your promptfoo asserts)";
      rows.set(id, { id, input: clip(input, 400), expected: clip(expected, 300) });
    }
  }
  return { providers, rows, skipped };
}

/** The verdict result from promptfoo results, or throws with the line to type. */
export function promptfooResult(list, { baseline, candidates = null, bar = 0.9, margin = 0.05, title = "promptfoo results", file = "results.json", ranAt } = {}) {
  const { providers, rows, skipped } = collect(list);
  const ids = [...providers.keys()];
  if (ids.length < 2) throw new PromptfooError(`--promptfoo: the results hold ${ids.length} provider${ids.length === 1 ? "" : "s"} (${ids.join(", ") || "none"}); a verdict compares your current model with at least one other, so run promptfoo eval with two or more providers`);
  if (!baseline) throw new PromptfooError(`--baseline is missing: which of these is your current model? ${ids.join(", ")}\n  Example: clearbar verdict --promptfoo ${file} --baseline ${ids[0]}`);
  if (!providers.has(baseline)) throw new PromptfooError(`--baseline ${baseline} is not in the results; the providers are ${ids.join(", ")}`);
  let cands = candidates ? candidates.filter((c) => c !== baseline) : ids.filter((p) => p !== baseline);
  for (const c of cands) if (!providers.has(c)) throw new PromptfooError(`--candidates: ${c} is not in the results; the providers are ${ids.join(", ")}`);
  const noCost = (p) => ![...providers.get(p).values()].some((c) => c.cost_known);
  if (noCost(baseline)) throw new PromptfooError(`promptfoo wrote no cost for ${baseline}, so cost per success cannot be compared. Use a provider promptfoo prices (it writes "cost" per result), or run the rows through clearbar run.`);
  const dropped = cands.filter(noCost);
  cands = cands.filter((c) => !noCost(c));
  if (!cands.length) throw new PromptfooError(`promptfoo wrote no cost for any candidate (${dropped.join(", ")}), so cost per success cannot be compared`);
  const models = [baseline, ...cands];
  const complete = [...rows.keys()].filter((id) => models.every((m) => providers.get(m).has(id)));
  if (!complete.length) throw new PromptfooError("--promptfoo: no test was run by every compared provider");
  const keep = new Set(complete);
  const cells = models.flatMap((m) => [...providers.get(m).values()].filter((c) => keep.has(c.rowId)));
  const config = {
    slug: "your-data", title, task: "promptfoo",
    dataset: { file: basename(file), name: basename(file), format: "promptfoo-results" },
    system_prompt: "", baseline, candidates: cands, threshold: bar, margin, retries: 0, temperature: null,
  };
  const result = buildResult({ config, rows: complete.map((id) => rows.get(id)), cells, prices: {}, snapshotAt: null, spent: 0, capped: false, ranAt: ranAt || new Date().toISOString(), models });
  result.run_cost_usd = 0;
  const partial = rows.size - complete.length;
  return { result, skipped: { ...skipped, partial }, dropped, tests: rows.size };
}

export function verdictCommand(args, { out = (s) => process.stdout.write(s + "\n"), err = (s) => process.stderr.write(s + "\n"), cwd = process.cwd() } = {}) {
  const example = !!args.example;
  if (example) {
    if (args.promptfoo && args.promptfoo !== true) throw new PromptfooError("--example brings its own results file: drop the file after --promptfoo, or drop --example");
    args = { ...args, promptfoo: EXAMPLE_RESULTS, baseline: args.baseline && args.baseline !== true ? args.baseline : "openrouter:openai/gpt-6.1-sol" };
    err("--example: a bundled results file in promptfoo's format, built from a SIMULATED run of the 100 example rows (not written by promptfoo, no real model answered). Yours: promptfoo eval -o results.json");
  }
  if (!args.promptfoo || args.promptfoo === true) throw new PromptfooError("--promptfoo is missing: the file promptfoo eval -o results.json writes.\n  Example: clearbar verdict --promptfoo results.json --baseline openrouter:openai/gpt-6.1-terra");
  const file = String(args.promptfoo);
  let raw;
  try { raw = readFileSync(resolve(cwd, file), "utf8"); } catch { throw new PromptfooError(`--promptfoo ${file}: no such file here`); }
  const num = (v, d, name) => { if (v == null || v === true) return d; const n = Number(v); if (!(n > 0 && n < 1)) throw new PromptfooError(`--${name} must be between 0 and 1, e.g. 0.9`); return n; };
  let volume, bill;
  try { volume = parseVolume(args.volume === true ? null : args.volume); bill = parseBill(args.bill === true ? null : args.bill); } catch (e) { throw new PromptfooError(e.message); }
  const list = readResults(raw, file);
  const r = promptfooResult(list, {
    baseline: args.baseline && args.baseline !== true ? String(args.baseline) : null,
    candidates: args.candidates && args.candidates !== true ? String(args.candidates).split(",").map((s) => s.trim()).filter(Boolean) : null,
    bar: num(args.bar, 0.9, "bar"), margin: num(args.margin, 0.05, "margin"),
    title: String(args.title && args.title !== true ? args.title : basename(file)), file,
  });
  const n = r.result.dataset.rows;
  err(`promptfoo results: ${r.tests} test${r.tests === 1 ? "" : "s"} x ${r.result.models.length} providers; scored by your own promptfoo asserts. No key, no model call.`);
  const sk = [];
  if (r.skipped.partial) sk.push(`${r.skipped.partial} test${r.skipped.partial === 1 ? "" : "s"} not run by every compared provider`);
  if (r.skipped.repeat) sk.push(`${r.skipped.repeat} repeat result${r.skipped.repeat === 1 ? "" : "s"} (the first of each is used)`);
  if (r.skipped.duplicate) sk.push(`${r.skipped.duplicate} duplicate result${r.skipped.duplicate === 1 ? "" : "s"}`);
  if (r.skipped.no_provider) sk.push(`${r.skipped.no_provider} result${r.skipped.no_provider === 1 ? "" : "s"} with no provider or test index`);
  if (sk.length) err(`left out: ${sk.join(", ")}; the verdict uses the ${n} tests every compared provider ran.`);
  if (r.dropped.length) err(`left out (promptfoo wrote no cost for them): ${r.dropped.join(", ")}`);
  const result = r.result;
  const sum = summarize(result, { volume, bill });
  const files = { html: String(args.report && args.report !== true ? args.report : "clearbar-report.html"), json: String(args.json && args.json !== true ? args.json : "clearbar-result.json") };
  const note = `From promptfoo results (${basename(file)}): pass and fail are your own promptfoo asserts; cost is the cost promptfoo wrote per result. promptfoo's retries are not in the file, so tries per task show as 1.`;
  const json = { ...result, mode: "promptfoo", mode_note: note, clearbar: { cli: "clearbar", simulated: example, from: basename(file), data_format: "promptfoo-results", volume_per_month: volume, monthly: sum.monthly, bill: sum.bill, unsettled: sum.unsettled, left_out: r.skipped, no_cost: r.dropped } };
  writeFileSync(resolve(cwd, files.json), JSON.stringify(json, null, 2) + "\n");
  writeFileSync(resolve(cwd, files.html), html(result, sum, { modeNote: note, simulated: example }));
  out(terminal(result, sum, { files, simulated: example }));
  return { result: json };
}
