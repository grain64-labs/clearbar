// `clearbar run`: rows + prompt + baseline -> a paired switch verdict, on the buyer's machine with their key.
import { writeFileSync, mkdirSync, readFileSync, statSync, existsSync, appendFileSync } from "node:fs";
import { resolve, basename, join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runResumable, loadCheckpoint } from "../lib/resume.mjs";
import { cellKey } from "../lib/engine.mjs";
import { minRowsToMatch, tooFewRowsLine } from "../lib/stats.mjs";
import { makeOpenRouterTransport, fetchModels, OPENROUTER_BASE } from "../lib/openrouter.mjs";
import { loadData, InputError } from "./importers.mjs";
import { loadLogs, pickBaseline, skippedLine, resolveModel, usageLine } from "./logs.mjs";
import { pickCandidates, suggest, shortName } from "./candidates.mjs";
import { makeFakeTransport, fakeModels, fakePriceDate, withDemoRates, FAKE_OFFLINE_ERROR } from "./fake.mjs";
import { summarize, terminal, parseVolume, parseBill } from "./verdict.mjs";
import { html } from "./html.mjs";
import { agreementResult, agreementTerminal } from "./agreement.mjs";
import { agreementHtml } from "./agreement-html.mjs";
import { prepareTextRows, defaultJudge, offListModel } from "./logs-judge.mjs";
import { offListPriceFields, baselinePriceWords } from "./price-note.mjs";
import { loadGuard, GUARD_URL } from "./guard.mjs";
import { rescoreBlock } from "./rescore.mjs";
import { parseOut, writeOut } from "./out.mjs";
import { effortPlan, effortLine } from "./effort.mjs";

export class UsageError extends Error {}
/** the baseline is already the cheapest current model (exit 3): nothing to test, which a CI wrapper can report as Keep. */
export class NothingCheaperError extends UsageError {}
/** the exit code when a pairs run ends on "keep": no candidate is both at the bar and shown to be as good as the baseline. */
export const EXIT_KEEP = 4;

const num = (v, name, lo, hi) => {
  const x = Number(v);
  if (!Number.isFinite(x) || x < lo || x > hi) throw new UsageError(`--${name} ${v}: give a number from ${lo} to ${hi}`);
  return x;
};

/** Only a local stand-in may replace OpenRouter; anything else is refused. */
export function openRouterBase(override) {
  if (!override) return OPENROUTER_BASE;
  if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(override)) throw new UsageError("CLEARBAR_OPENROUTER_BASE may only point at 127.0.0.1 or localhost (tests)");
  return override.replace(/\/$/, "");
}

// --example: the bundled rows (100 product reviews, sentiment) and their prompt, so a first run needs no file of your own.
export const EXAMPLE = { data: new URL("../examples/pairs.csv", import.meta.url), prompt: new URL("../examples/prompt.txt", import.meta.url), logs: new URL("../examples/logs-200.jsonl", import.meta.url) };
/** The candidates `run --logs --example` runs when none are named: the models examples/logs-200.labels.jsonl decides on. */
export const EXAMPLE_LOGS_CANDIDATES = ["deepseek/deepseek-v4.1-flash", "anthropic/claude-haiku-5.5", "openai/gpt-6-luna", "mistralai/mistral-small-2603", "meta-llama/llama-4-maverick", "mistralai/mistral-large-4-0"];

export const EXAMPLE_COMMAND = "npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline openai/gpt-6.1-sol --candidates auto --bill 500/mo";
const WHAT = {
  data: "your rows: a .csv or .jsonl with input and expected columns (or a promptfoo tests file)",
  prompt: "your system prompt: a file such as prompt.txt, or the text itself in quotes",
  baseline: "the OpenRouter model id you use today, e.g. openai/gpt-6.1-sol",
};
export const missingLine = (k) => `--${k} is missing: ${WHAT[k]}.\n  Example: ${EXAMPLE_COMMAND}\n  No rows yet? Try it on the bundled ones: npx github:grain64-labs/clearbar run --example --baseline openai/gpt-6.1-sol --fake`;

/** --prompt is a file path, or the prompt text itself when no such file exists. A path-looking word that is not there is refused (a typo, not a prompt). */
export function readPrompt(value, cwd, err = () => {}) {
  const file = resolve(cwd, value);
  let st = null;
  try { st = statSync(file); } catch { st = null; }
  if (st && st.isFile()) return readFileSync(file, "utf8");
  if (st) throw new UsageError(`--prompt ${value}: that is a folder; give a file such as prompt.txt, or the prompt text in quotes`);
  if (!/\s/.test(value.trim()) && (/[\\/]/.test(value) || /\.[A-Za-z0-9]{1,8}$/.test(value))) throw new UsageError(`--prompt ${value}: no such file in this folder. Give a file such as prompt.txt, or the prompt text itself in quotes: --prompt "Classify the ticket as billing, bug or other. Answer with the label only."`);
  if (!value.trim()) throw new UsageError(missingLine("prompt"));
  if (value.trim().length < 20 && !/\s/.test(value.trim())) err(`--prompt ${value}: that is only ${value.trim().length} characters and not a file here, so it is probably a mistyped file name. If you meant a file, check the name (ls) and run again with --prompt prompt.txt; otherwise give the prompt text in quotes.`);
  err(`--prompt: no file named that here, so the text itself is the system prompt (${value.trim().length} characters).`);
  return value;
}

export async function run(args, { env, out = (s) => process.stdout.write(s + "\n"), err = (s) => process.stderr.write(s + "\n"), cwd = process.cwd(), now } = {}) {
  // `run --logs --example` is the bundled 200-call chat log, so the proof works from npx in an empty folder.
  // With no --candidates it runs the fixed EXAMPLE_LOGS_CANDIDATES (not today's auto pick), so `rescore --example`'s
  // bundled decisions name the same models whatever the live list says.
  let exampleLogs = false;
  if (args.example && args.logs === true) {
    if ((args.data && args.data !== true) || (args.prompt && args.prompt !== true)) throw new UsageError("--logs brings its own conversations and prompts: drop --data and --prompt");
    exampleLogs = args.candidates == null || args.candidates === true;
    args = { ...args, example: false, logs: fileURLToPath(EXAMPLE.logs), title: args.title || "Example log: 200 bank customer messages" };
    err("--logs --example: 200 bundled chat-log calls (bank customer messages, the logged model's real replies). Your own: --logs export.jsonl");
  }
  if (args.example) {
    if ((args.data && args.data !== true) || (args.prompt && args.prompt !== true)) throw new UsageError("--example brings its own rows and prompt: drop --data and --prompt, or drop --example");
    args = { ...args, data: fileURLToPath(EXAMPLE.data), prompt: fileURLToPath(EXAMPLE.prompt), title: args.title || "Example rows: product-review sentiment" };
    err("--example: 100 bundled product reviews (positive or negative) and their prompt. Your own rows: --data pairs.csv --prompt prompt.txt");
  }
  // the first improvised command works or says the one line to type. `clearbar run t.csv` takes the
  // path as --data (a second bare word as --prompt); a missing flag names itself and prints the example command.
  // --logs export.jsonl replaces --data, --prompt and (when the log names it) --baseline.
  if (args.logs === true) throw new UsageError("--logs needs your export file: clearbar run --logs export.jsonl --candidates auto --bill 500/mo\n  No export yet? Try the bundled one: clearbar run --logs --example --fake");
  const logMode = !!args.logs;
  if (logMode && ((args.data && args.data !== true) || (args.prompt && args.prompt !== true) || args.example)) throw new UsageError("--logs brings its own conversations and prompts: drop --data, --prompt and --example");
  const bare = logMode ? [] : (args._ || []).slice(1);
  if ((!args.data || args.data === true) && bare.length) args = { ...args, data: bare.shift() };
  if ((!args.prompt || args.prompt === true) && bare.length) args = { ...args, prompt: bare.shift() };
  if (!logMode) for (const k of ["data", "prompt", "baseline"]) if (!args[k] || args[k] === true) throw new UsageError(missingLine(k));
  if (args.baseline === true) throw new UsageError(missingLine("baseline"));
  const simulated = !!args.fake;
  // A simulated run may fix its clock (a golden test): CLEARBAR_FAKE_NOW, never honoured with a key.
  if (simulated && env.CLEARBAR_FAKE_NOW && !now) { const t = new Date(env.CLEARBAR_FAKE_NOW); if (!Number.isNaN(t.getTime())) now = () => t; }
  const bar = num(args.bar ?? 0.9, "bar", 0, 1);
  const margin = num(args.margin ?? 0.05, "margin", 0.001, 0.5);
  const cap = num(args["max-spend"] ?? 2, "max-spend", 0, 10000);
  const maxTokens = Math.round(num(args["max-tokens"] ?? 512, "max-tokens", 1, 100000));
  const concurrency = Math.round(num(args.concurrency ?? 6, "concurrency", 1, 32));
  const outFormats = parseOut(args.out);
  if (outFormats.error) throw new UsageError(outFormats.error);
  if (outFormats.length && args.logs) throw new UsageError("--out csv|jsonl|junit writes a verdict, and a --logs run has none until you decide the rows that differ (clearbar rescore). Its clearbar-result.json holds the agreement table.");
  let volume;
  try { volume = parseVolume(args.volume); } catch (e) { throw new UsageError(e.message); }
  let bill;
  try { bill = parseBill(args.bill === true ? null : args.bill); } catch (e) { throw new UsageError(e.message); }
  let data = logMode ? loadLogs(resolve(cwd, String(args.logs))) : loadData(resolve(cwd, String(args.data)), readPrompt(String(args.prompt), cwd, err));
  if (!logMode && data.rows.length < minRowsToMatch(margin)) err(`note: ${tooFewRowsLine(data.rows.length, margin)} Add rows (${minRowsToMatch(margin)} or more; 100 is a good start) to get a switch verdict.`);

  // The key: the environment only. It goes into the Authorization header and nowhere else.
  const key = simulated ? null : env.OPENROUTER_API_KEY;
  if (!simulated && !key) throw new UsageError("OPENROUTER_API_KEY is not set. Run: export OPENROUTER_API_KEY=sk-or-...  (or add --fake for a simulated run with no key)");
  const base = openRouterBase(env.CLEARBAR_OPENROUTER_BASE);

  // --fake reads the public list too (no key needed), so every id the site hands out can be simulated at today's
  // prices. With no network (or CLEARBAR_FAKE_OFFLINE=1, the tests) it falls back to the demo's 10 models.
  let models, offline = false, listedAt = null;
  if (simulated) {
    if (env.CLEARBAR_FAKE_OFFLINE === "1") offline = true;
    else if (exampleLogs) {
      // The simulated example is a fixed demo: stored list and prices, so its numbers and rescore --example never drift.
      models = fakeModels(); listedAt = fakePriceDate();
      err(`--logs --example --fake: the example's fixed ${EXAMPLE_LOGS_CANDIDATES.length} candidates at their stored prices of ${fakePriceDate().slice(0, 10)}, so rescore --example's bundled decisions match them. On your own log, --candidates auto picks from today's list.`);
    } else {
      try { models = withDemoRates(await fetchModels(base)); listedAt = new Date().toISOString(); } catch { offline = true; }
    }
    if (offline) { models = fakeModels(); err(`--fake: the OpenRouter list could not be read; simulating the demo's ${models.length} models at their stored prices of ${fakePriceDate().slice(0, 10)}`); }
  } else {
    try { models = await fetchModels(base); } catch (e) { throw new UsageError("could not read the OpenRouter model list: " + e.message); }
  }
  const ids = new Set(models.map((m) => m.id));
  const notListed = (flag, id) => offline
    ? new UsageError(`${flag} ${id}: ${FAKE_OFFLINE_ERROR(models.length)}`)
    : new UsageError(`${flag} ${id} is not on the OpenRouter list.${suggest(models, id).length ? " Did you mean: " + suggest(models, id).join(", ") + "?" : ""}`);
  // Shutdown dates and last prices (guard data), read at most once: --guard file, else the live file; none offline.
  let guard = null, guardErr = null, guardRead = false;
  const guardSrc = args.guard && args.guard !== true ? resolve(cwd, String(args.guard)) : env.CLEARBAR_FAKE_OFFLINE === "1" ? null : GUARD_URL;
  const getGuard = async () => {
    if (!guardRead && guardSrc) { guardRead = true; try { guard = await loadGuard(guardSrc, { via: "run" }); } catch (e) { guardErr = e.message; } }
    return guard;
  };
  const callable = new Set(ids);
  let baseline;
  let offList = null;
  if (logMode) {
    // A logged model that has left the list is never called here; its last listed price from the guard data prices it.
    const named = Object.entries(data.models).sort((a, b) => b[1] - a[1]);
    const want = args.baseline && args.baseline !== true ? String(args.baseline) : named.length ? named[0][0] : null;
    if (want && !resolveModel(want, ids) && (await getGuard())) {
      const m = offListModel(want, guard, resolveModel);
      if (m) {
        models.push(m); ids.add(m.id); offList = m;
        err(`note: ${m.id} is no longer on the OpenRouter list${m.shutdown ? ` (shutdown ${m.shutdown})` : ""}. It is not called; its logged usage is priced at its last listed price ($${m.in} in / $${m.out} out per million tokens, ${m.last_listed ? `last listed ${m.last_listed}` : `guard data of ${(guard.price_list && guard.price_list.date) || "unknown date"}`}).`);
      }
    }
    const picked = pickBaseline(data, ids, args.baseline);
    if (picked.error) throw notListed("--baseline", picked.baseline);
    baseline = picked.baseline;
    if (!offList || offList.id !== baseline) offList = null;
    if (picked.note) err(picked.note);
    data = { ...data, rows: picked.rows, skipped: picked.skipped };
    const sk = skippedLine(picked.skipped);
    if (sk) err(sk);
    err(`${data.rows.length} logged conversation${data.rows.length === 1 ? "" : "s"}; baseline ${baseline}: its logged replies are the reference, so it is not called again (its cost is the logged token usage ${baselinePriceWords(offList ? offListPriceFields(offList, guard) : null)}).`);
    err(usageLine(data.rows));
    if (data.rows.length < minRowsToMatch(margin)) err(`note: ${tooFewRowsLine(data.rows.length, margin)} Export more logged calls (${minRowsToMatch(margin)} or more; 100 is a good start).`);
  } else {
    const typed = String(args.baseline);
    baseline = shortName(typed, ids).id;
    if (!baseline) throw notListed("--baseline", typed);
    if (baseline !== typed) err(`note: --baseline ${typed} read as ${baseline}.`);
  }
  let candidates;
  let exampleSet = null;
  if (exampleLogs) {
    exampleSet = EXAMPLE_LOGS_CANDIDATES.filter((c) => ids.has(c));
    const gone = EXAMPLE_LOGS_CANDIDATES.filter((c) => !ids.has(c));
    if (gone.length) err(`note: ${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} no longer on the OpenRouter list, so the example runs without ${gone.length === 1 ? "it" : "them"}; rescore --example skips decisions for ${gone.length === 1 ? "it" : "them"}.`);
    if (!exampleSet.length) exampleSet = null;
    else err(`candidates: the example's fixed set (${exampleSet.join(", ")})`);
  }
  const cand = exampleSet ? exampleSet.join(",") : args.candidates == null || args.candidates === true ? "auto" : String(args.candidates);
  // "auto" alone, a list of ids, or both: "openai/gpt-6.1-sol,auto" (a replacement plus cheaper ones).
  const named = [...new Set(cand.split(",").map((s) => s.trim()).filter(Boolean).map((c) => {
    const id = c === "auto" ? c : shortName(c, ids).id || c;
    if (id !== c) err(`note: --candidates ${c} read as ${id}.`);
    return id;
  }))];
  const withAuto = named.includes("auto");
  candidates = named.filter((c) => c !== "auto" && c !== baseline);
  for (const c of candidates) if (!callable.has(c)) throw notListed("--candidates:", c);
  if (withAuto) {
    const picked = pickCandidates(models, baseline).filter((c) => !candidates.includes(c.id));
    if (!picked.length && !candidates.length) throw new NothingCheaperError(`no current text model on the list is cheaper than ${baseline}; name candidates with --candidates a,b,c`);
    if (candidates.length) err(`candidates you named: ${candidates.join(", ")}`);
    if (picked.length) {
      err(`auto candidates (published verdict picks, then the cheapest current text model per price tier below the baseline, up to 6):`);
      for (const c of picked) err(`  ${c.id}  (${c.reason})`);
    }
    candidates = [...candidates, ...picked.map((c) => c.id)];
  }
  if (!candidates.length) throw new UsageError("--candidates: name at least one model other than the baseline");
  const prices = Object.fromEntries(models.filter((m) => m.pricing).map((m) => [m.id, { prompt: Number(m.pricing.prompt), completion: Number(m.pricing.completion) }]));

  const config = {
    slug: "your-data",
    title: String(args.title || basename(String(logMode ? args.logs : args.data))),
    task: logMode ? "logs" : "match",
    dataset: { file: basename(String(logMode ? args.logs : args.data)), name: basename(String(logMode ? args.logs : args.data)), format: data.format },
    system_prompt: logMode ? "" : data.system_prompt,
    baseline,
    candidates,
    threshold: bar,
    margin,
    retries: 2,
    temperature: 0,
    max_tokens: maxTokens,
    spend_cap_usd: cap,
  };
  let effort = null;
  if (args.effort != null) {
    if (args.effort === true) throw new UsageError("--effort needs a level, e.g. --effort none");
    const plan = effortPlan(models, baseline, candidates, args.effort, maxTokens);
    if (plan.error) throw new UsageError("--" + plan.error);
    config.model_extra = plan.extra;
    effort = plan.effort;
    err(effortLine(effort));
  }
  const dir = resolve(cwd, ".clearbar");
  mkdirSync(dir, { recursive: true });
  const checkpoint = join(dir, simulated ? "cells-simulated.jsonl" : "cells.jsonl");
  const transport = simulated ? makeFakeTransport(data.rows, models) : makeOpenRouterTransport(key, { base, title: "Clearbar CLI" });
  // free-text logged replies need the same-answer judge, checked first without labels; else not judged.
  let calibration;
  if (logMode) {
    let judgeModel = args.judge && args.judge !== true ? String(args.judge) : baseline;
    const hasText = data.rows.some((r) => r.ref_kind === "text");
    if (hasText && (!args.judge || args.judge === true)) {
      // a logged model with a shutdown date does not judge; its vendor replacement does.
      await getGuard();
      if (guardErr) err(`note: the shutdown dates (${guardSrc}) could not be read (${guardErr}); ${baseline} judges the free-text rows. --judge <id> picks another.`);
      const dj = defaultJudge(baseline, guard, callable);
      if (dj.why) { judgeModel = dj.model; config.judge_reason = dj.why; err(`judge: ${judgeModel} (${dj.why}); --judge <id> picks another.`); }
      else if (!callable.has(judgeModel)) throw new UsageError(`--logs: ${baseline} would judge the free-text replies but is no longer on the OpenRouter list; name a judge: --judge <OpenRouter id>, e.g. its replacement.`);
    }
    if (hasText && !callable.has(judgeModel)) throw notListed("--judge", judgeModel);
    if (data.rows.some((r) => r.ref_kind === "text")) {
      const cache = loadCheckpoint(checkpoint);
      const t = await prepareTextRows({ rows: data.rows, judgeModel, transport, cache, concurrency });
      for (const c of (t.calibration && t.calibration.fresh) || []) appendFileSync(checkpoint, JSON.stringify({ key: c.key, cell: c }) + "\n");
      err(t.line);
      if (t.calibration && !simulated) err(`  the judge check cost ${t.calibration.cost_usd.toFixed(4)} (${t.calibration.calls} calls; kept in .clearbar/, not paid again)`);
      if (t.not_judged) data = { ...data, skipped: { ...data.skipped, not_judged: t.not_judged } };
      if (!t.rows.length) throw new UsageError("--logs: every row is free text and none can be judged, so there is nothing to compare. Try --judge <a stronger OpenRouter model id>.");
      data = { ...data, rows: t.rows };
      if (t.judge) { config.judge = t.judge; calibration = { result: { ...t.calibration, fresh: undefined } }; }
    }
  }
  const called = logMode ? candidates.length : 1 + candidates.length;
  const calls = data.rows.length * called;
  const cachedCells = data.rows.length * (1 + candidates.length);
  err(`${data.rows.length} row${data.rows.length === 1 ? "" : "s"} x ${called} ${logMode ? "candidate " : ""}models = ${calls} calls${simulated ? " (simulated)" : ""}, spend cap $${cap}`);

  // progress: one line per tenth of the run, not one per 25 calls
  let shown = -1;
  const log = (s) => {
    const m = /^progress (\d+)\/(\d+) spent \$([\d.]+)/.exec(s);
    if (!m) return err(s);
    const tenth = Math.floor((10 * Number(m[1])) / Number(m[2]));
    if (tenth > shown) { shown = tenth; err(`  ${m[1]}/${m[2]} ${logMode ? "answers" : "calls"} done${simulated ? "" : ", $" + m[3] + " spent this run"}`); }
  };
  const r = await runResumable({ config, rows: data.rows, apiKey: key, transport, prices, checkpoint, cap, concurrency, log, now, calibration });
  // a simulated run paid for nothing, so its cache line says only where the calls came from.
  if (r.resumedCells) err(`${r.resumedCells} of ${cachedCells} ${logMode ? "answers" : "calls"} reused from .clearbar/${simulated ? "" : " (paid for earlier, not paid again)"}`);
  if (r.status === "estimate_exceeds_cap") {
    throw new UsageError(`a probe of the first rows puts the whole run at ${r.estimate_usd == null ? "an unknown cost" : "about $" + r.estimate_usd}, over --max-spend $${cap}. Nothing more was spent; raise --max-spend to go on (the probe's calls are kept).`);
  }
  const result = r.result;
  if (effort) result.effort = effort;
  // Prices carry the date they were read: today's for the public list, the demo's stored date offline.
  if (simulated) result.price_snapshot_at = offline ? fakePriceDate() : listedAt;
  const files = { html: String(args.report && args.report !== true ? args.report : "clearbar-report.html"), json: String(args.json && args.json !== true ? args.json : "clearbar-result.json") };
  // the files this run read, from the result's own folder: `switch` leaves them as they are. (--example's are ours.)
  const inputs = (args.example ? [] : logMode ? [args.logs] : [args.data, args.prompt])
    .filter((f) => existsSync(resolve(cwd, String(f)))) // a prompt given as text is no file
    .map((f) => relative(dirname(resolve(cwd, files.json)), resolve(cwd, String(f))));
  if (logMode) {
    // with no decisions yet, a log run reports agreement only (no switch, no "as good", no bill saving).
    const cache = loadCheckpoint(checkpoint);
    const cell = (m, row) => cache.get(cellKey(config, m, row));
    const agreed = agreementResult(result, { rows: data.rows, cell });
    if (offList) Object.assign(agreed, offListPriceFields(offList, guard));
    if (effort) agreed.effort = effort;
    // what `clearbar rescore --labels` needs, so it runs with no cache, no key and no call.
    agreed.rescore = rescoreBlock({ config, rows: data.rows, models: [baseline, ...candidates], prices, cell });
    const json = { ...agreed, clearbar: { cli: "clearbar", simulated, data_format: data.format, inputs, logs: { rows: data.rows.length, usage_read: data.rows.filter((r) => r.ref_usage).length, skipped: data.skipped }, ...(bill ? { bill_per_month: bill } : {}), ...(volume ? { volume_per_month: volume } : {}) } };
    writeFileSync(resolve(cwd, files.json), JSON.stringify(json, null, 2) + "\n");
    writeFileSync(resolve(cwd, files.html), agreementHtml(agreed, { simulated, skipped: data.skipped, bill, usageNote: usageLine(data.rows) }));
    out(agreementTerminal(agreed, { simulated, files, bill }));
    if (r.status === "capped") err(`stopped at --max-spend $${cap}: run the same command with a higher --max-spend to finish; finished calls are reused.`);
    return { result: json, status: r.status };
  }
  const sum = summarize(result, { volume, bill });
  const json = { ...result, clearbar: { cli: "clearbar", simulated, volume_per_month: volume, monthly: sum.monthly, bill: sum.bill, unsettled: sum.unsettled, data_format: data.format, inputs } };
  writeFileSync(resolve(cwd, files.json), JSON.stringify(json, null, 2) + "\n");
  writeFileSync(resolve(cwd, files.html), html(result, sum, { simulated }));
  out(terminal(result, sum, { simulated, files }));
  const outFiles = writeOut(result, outFormats, files.json, cwd);
  if (outFiles.length) err(`also wrote ${outFiles.join(", ")}`);
  const keep = result.verdict.kind === "keep" && r.status !== "capped";
  if (keep) err(`exit ${EXIT_KEEP}: no candidate is both at your bar and shown to be as good as ${baseline}, so the verdict is to keep it (a CI job fails here; 0 means a switch was found).`);
  if (r.status === "capped") err(`stopped at --max-spend $${cap}: run the same command with a higher --max-spend to finish; finished calls are reused.`);
  return { result: json, status: r.status, exitCode: keep ? EXIT_KEEP : 0 };
}
