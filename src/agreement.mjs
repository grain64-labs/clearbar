// M10 part 2: what a log run may claim before anyone has labelled a row (ROADMAP M10, Critic change 3).
// With the logged reply as the reference, a "pass" only means "gave the same answer as your current model". So the
// result is rewritten to mode "agreement": per candidate, how often it agrees (paired, with a 95% lower bound) and the
// rows where it differs. It never says "not worse", never names a switch and never prices a saving on the bill: those
// come only in mode "labelled", after every disagreement row has a decision.
import { pricesOf } from "./price-note.mjs";
import { pc, usd, DOCS_URL } from "./verdict.mjs";
import { minRowsToMatch } from "../lib/stats.mjs";
/** CHE-575 (M10.3 item 2): the rescore line the logs path prints, with the bill so the verdict says dollars a month.
 *  A bill given to `run --logs --bill` is kept in clearbar-result.json and written in; otherwise a placeholder. */
export const rescoreCommand = (bill = null, { labels = true } = {}) => `clearbar rescore${labels ? " --labels clearbar-labels.json" : ""} --bill ${bill ? `${Number.isInteger(bill) ? bill : bill.toFixed(2)}/mo` : "<this task's monthly bill>/mo"}`;

/** CHE-584: what the buyer does next, one wording for the terminal and the report. { text, command|null }.
 *  Rows to decide: decide, save, rescore. None: say so, and never send the buyer to decide rows; under the row minimum
 *  there is nothing a rescore can change, so the step is a bigger export; at or over it, rescore needs no decisions file. */
export function nextStep(r, bill = null) {
  if (!r.decisions_lead) return { text: "", command: null };
  if (r.decisions_needed > 0) return { text: `${decisionsLine(r)} For each, is your current model's answer right? Decide them in the report, save the decisions, then run:`, command: rescoreCommand(bill) };
  const head = `${r.decisions_lead} differs from your current model on no row, so no decision is needed.`;
  if (r.verdict && r.verdict.too_few_rows) return { text: `${head} What this run lacks is rows, not decisions.`, command: null };
  const o = r.decisions_optional;
  return { text: `${head}${o ? ` ${o} row${o === 1 ? "" : "s"} where another candidate differs can also be decided in the report (optional).` : ""} For the switch verdict, run:`, command: rescoreCommand(bill, { labels: false }) };
}

/** CHE-603 (M12.1 item 2): an agreement result is not a verdict a manager can act on, so the CLI does not invite sharing it
 *  as is. The share line comes after the step that makes it a verdict: decide and rescore (rescore writes clearbar-labelled.json,
 *  which `clearbar share clearbar-labelled.json` sends), or export more rows when there are too few. */
export function agreementShareLine(r) {
  const share = "clearbar share clearbar-labelled.json";
  if (r.verdict && r.verdict.too_few_rows) return "Export more logged calls and run again before you share: a first look is not a verdict to forward.";
  const n = r.decisions_needed || 0;
  if (n > 0) return `Decide the ${n} row${n === 1 ? "" : "s"} and rescore, then share: ${share}`;
  return `Rescore, then share: ${share}`;
}

/** Under the rows a match needs (the labelled path's rule), one line every surface carries, and no saving is headlined (CHE-539 item 2). */
export const tooFewLogRowsLine = (rows, margin = 0.05) => `TOO FEW ROWS: ${rows} logged row${rows === 1 ? "" : "s"}. A switch needs ${minRowsToMatch(margin)} or more even when every answer agrees, so read these numbers as a first look only. Export more logged calls (100 is a good start).`;

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const clip = (s, n = 4000) => { s = String(s == null ? "" : s); return s.length > n ? s.slice(0, n) + " …" : s; };
export const per1k = (m) => (m.cells ? r6((m.cost_total / m.cells) * 1000) : null);

/**
 * result: the engine's result for a log run; rows: the engine rows; cell(model, row): the cell (from the cache).
 * Returns the agreement-mode result (a new object).
 */
export function agreementResult(result, { rows, cell }) {
  const baseline = result.baseline;
  const cands = result.models.filter((m) => !m.is_baseline);
  const differ = new Map(); // rowId -> disagreement entry, union across candidates
  for (const row of rows) {
    const answers = cands.map((m) => {
      const c = cell(m.model, row);
      return c ? { model: m.model, agrees: !!c.success, outcome: c.outcome, output: clip(c.output) } : null;
    }).filter(Boolean);
    if (answers.some((a) => !a.agrees)) {
      const convo = row.messages || [];
      differ.set(row.id, {
        row: row.id,
        input: clip(row.input, 1500),
        turns: convo.length,
        system: clip((convo.find((m) => m.role === "system") || {}).content || "", 600),
        reference: clip(row.reference),
        answers,
      });
    }
  }
  const models = result.models.map((m) => {
    if (m.is_baseline) return { ...m, paired: null, agreement: null, cost_per_1k_tasks: per1k(m) };
    const differs = (result.failed_rows[m.model] || []).length;
    return {
      ...m,
      // a "success" here is agreement with the logged reply, not a checked right answer
      paired: null,
      status: "agreement only",
      agreement: { agree: m.successes, rows: m.cells, rate: m.pass_rate, lower_bound: m.wilson_lo, upper_bound: m.wilson_hi, differ: differs },
      cost_per_1k_tasks: per1k(m),
    };
  });
  const byCost = (a, b) => (a.cost_per_1k_tasks ?? 1e9) - (b.cost_per_1k_tasks ?? 1e9);
  const cs = models.filter((m) => !m.is_baseline && m.cells);
  const over = cs.filter((m) => m.agreement.rate >= result.threshold).sort(byCost);
  const lead = over[0] || [...cs].sort((a, b) => b.agreement.rate - a.agreement.rate || byCost(a, b))[0] || null;
  const base = models.find((m) => m.is_baseline);
  const verdict = lead
    ? {
        kind: "agreement",
        model: lead.model,
        agree: lead.agreement.agree,
        rows: lead.agreement.rows,
        lower_bound: lead.agreement.lower_bound,
        differ: lead.agreement.differ,
        meets_bar: lead.agreement.rate >= result.threshold,
        cost_per_1k_tasks: lead.cost_per_1k_tasks,
        baseline_cost_per_1k_tasks: base.cost_per_1k_tasks,
        line: agreementLine(lead.agreement),
        too_few_rows: lead.agreement.rows < minRowsToMatch(result.margin ?? 0.05) ? tooFewLogRowsLine(lead.agreement.rows, result.margin ?? 0.05) : null,
      }
    : { kind: "agreement", model: null, line: "No candidate finished a row." };
  // M10 pass 1 item 2 (CHE-544): a decision is required only on rows where the lead differs (the cheapest candidate
  // that meets the bar on agreement, or the closest when none does): its paired test depends on those rows alone.
  // Rows where only another candidate differs are listed and may be decided; rescore scores each other candidate
  // whose differing rows are all decided, and lists the rest as agreement only.
  const contenders = new Set(lead ? [lead.model] : []);
  const disagreements = [...differ.values()].map((d) => ({ ...d, required: d.answers.some((x) => !x.agrees && contenders.has(x.model)) }));
  return {
    ...result,
    mode: "agreement",
    mode_note: "No labels yet: each logged reply of your current model is the reference, so these numbers say how often a model gives the same answer, not whether it is right.",
    models,
    verdict,
    payback: [],
    contenders: [...contenders],
    disagreements,
    decisions_needed: disagreements.filter((d) => d.required).length,
    decisions_optional: disagreements.filter((d) => !d.required).length,
    decisions_lead: lead ? lead.model : null,
  };
}

/** "4 decisions settle X; 43 more would also score the others." (M10 pass 1 item 2) */
export const decisionsLine = (r) => {
  const n = r.decisions_needed, o = r.decisions_optional;
  if (!r.decisions_lead) return "";
  const head = n === 0 ? `${r.decisions_lead} differs on no row, so no decision is needed for it.` : `${n} decision${n === 1 ? "" : "s"} settle${n === 1 ? "s" : ""} ${r.decisions_lead}.`;
  return head + (o ? ` ${o} more would also score the others (optional).` : "");
};

export const agreementLine = (a) =>
  `Agrees with your current model on ${a.agree} of ${a.rows} row${a.rows === 1 ? "" : "s"} (paired, 95% lower bound ${pc(a.lower_bound)}); ${a.differ === 0 ? "they differ on none." : a.differ === 1 ? "here is the 1 row where they differ." : `here are the ${a.differ} rows where they differ.`}`;

export function agreementTerminal(result, { simulated = false, files = null, bill = null } = {}) {
  const L = [];
  if (simulated) L.push("SIMULATED RUN (--fake): no model was called and nothing was spent. The numbers show the method, not a real model.", "");
  L.push(`${result.title}: ${result.dataset.rows} logged row${result.dataset.rows === 1 ? "" : "s"}, bar ${pc(result.threshold)}, retries ${result.retries}`);
  L.push(`${pricesOf(result)}, run ${String(result.ran_at).slice(0, 10)}, run cost ${usd(result.run_cost_usd)} (your current model was not called: its answers come from the log)${result.capped ? "  (STOPPED AT THE SPEND CAP: not every row ran)" : ""}`);
  L.push("", `MODE: agreement. ${result.mode_note}`);
  if (result.judge) L.push(`Free-text replies graded by ${result.judge.model} ("same answer as the logged reply?"), after it passed a check: ${result.judge.calibration.agree} of ${result.judge.calibration.n} right on replies set against themselves and against other rows' replies.`);
  L.push("");
  const w = Math.max(24, ...result.models.map((m) => m.model.length));
  L.push(["model".padEnd(w), "agrees".padStart(9), "agreement (95% lower bound)".padEnd(28), "$/1k tasks".padStart(10), "tries".padStart(5)].join("  "));
  const sorted = [...result.models].sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_1k_tasks ?? 1e9) - (b.cost_per_1k_tasks ?? 1e9)));
  for (const m of sorted) {
    L.push([
      m.model.padEnd(w),
      (m.is_baseline ? "logged" : `${m.agreement.agree}/${m.agreement.rows}`).padStart(9),
      (m.is_baseline ? "the reference" : `${pc(m.agreement.rate)} (${pc(m.agreement.lower_bound)})`).padEnd(28),
      usd(m.cost_per_1k_tasks).padStart(10),
      (m.is_baseline ? "-" : m.attempts_per_task.toFixed(2)).padStart(5),
    ].join("  "));
  }
  L.push("");
  const v = result.verdict;
  if (v.too_few_rows) L.push(v.too_few_rows);
  if (v.model) {
    L.push(`AGREEMENT: ${v.model}. ${v.line}`);
    if (!v.meets_bar) L.push(`  No candidate agrees on ${pc(result.threshold)} of rows (your bar); this is the closest.`);
    const saving = v.baseline_cost_per_1k_tasks ? 1 - v.cost_per_1k_tasks / v.baseline_cost_per_1k_tasks : null;
    L.push(`  Cost per 1,000 tasks, retries counted: ${usd(v.cost_per_1k_tasks)} vs ${usd(v.baseline_cost_per_1k_tasks)} for ${result.baseline}${saving != null && saving > 0 && !v.too_few_rows ? ` (${pc(saving)} less)` : ""}.`);
  } else L.push(`AGREEMENT: ${v.line}`);
  const step = nextStep(result, bill);
  L.push(`  This is not a switch verdict yet. ${step.text}`);
  if (step.command) L.push(`    ${step.command}`);
  if (files) { L.push(""); L.push(`Report: ${files.html}   Data: ${files.json}`); }
  L.push("", `verdict by Clearbar - ${DOCS_URL}?utm_source=cli`);
  if (files && /\.json$/.test(files.json)) L.push(agreementShareLine(result));
  return L.join("\n");
}
