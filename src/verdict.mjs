// What a verdict means for the buyer: the pick, the paired line, the interval, the monthly saving at their
// volume and how many more rows would settle an open call. Read from the engine's result; no new maths
// beyond multiplying the engine's cost per success by the volume.
import { pricesOf } from "./price-note.mjs";
import { settleNote } from "../lib/stats.mjs";

export const DOCS_URL = "https://clearbar.grain64.com/docs";
/** M12 (CHE-588): the line every verdict ends with, the share command for the file the run wrote. */
export const shareLine = (file = "clearbar-result.json") => `Share with your team: clearbar share${file && file !== "clearbar-result.json" ? " " + file : ""}`;
/** M12: the paid offer the HTML reports link to (waitlist only, no payment taken). */
export const TEAM_WATCH_URL = "https://clearbar.grain64.com/pricing/?utm_source=report#team-watch";

export function parseVolume(v) {
  if (v == null || v === "") return null;
  const m = String(v).replace(/[,_\s]/g, "").match(/^(\d+(?:\.\d+)?)([km])?(?:\/(?:mo|month))?$/i);
  if (!m) throw new Error(`--volume ${v}: write tasks per month, e.g. 50000/mo or 50k/mo`);
  return Math.round(Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "k" ? 1e3 : 1e6) : 1));
}

const r2 = (x) => Math.round(x * 100) / 100;

/** "500", "$500", "500/mo", "$1.2k/month" -> dollars a month. */
export function parseBill(v) {
  if (v == null || v === "") return null;
  const m = String(v).replace(/[$,_\s]/g, "").match(/^(\d+(?:\.\d+)?)(k)?(?:\/(?:mo|month))?$/i);
  if (!m || Number(m[1]) <= 0) throw new Error(`--bill ${v}: write your monthly bill for this task in dollars, e.g. 500/mo`);
  return Number(m[1]) * (m[2] ? 1e3 : 1);
}

export function summarize(result, { volume = null, bill = null } = {}) {
  const base = result.models.find((m) => m.is_baseline);
  const v = result.verdict;
  const pick = v.kind === "switch" ? result.models.find((m) => m.model === v.model) : null;
  const margin = result.margin ?? 0.05;
  const unsettled = [];
  for (const m of result.models) {
    if (m.is_baseline || !m.paired || m.paired.non_inferior || m.cost_per_success == null) continue;
    if (base.cost_per_success != null && m.cost_per_success >= base.cost_per_success) continue;
    if (pick && m.cost_per_success >= pick.cost_per_success) continue;
    const s = settleNote({ b: m.paired.b, c: m.paired.c, n: m.paired.n, margin, name: m.model, baseName: result.baseline });
    if (s.rows != null && s.text) unsettled.push({ model: m.model, rows: s.rows, more: s.rows - m.paired.n, text: s.text });
  }
  unsettled.sort((a, b) => a.more - b.more);
  let monthly = null;
  if (volume && pick && base.cost_per_success != null) {
    const b = base.cost_per_success * volume, p = pick.cost_per_success * volume;
    monthly = { volume, baseline_usd: r2(b), pick_usd: r2(p), saving_usd: r2(b - p) };
  } else if (volume && base.cost_per_success != null) {
    monthly = { volume, baseline_usd: r2(base.cost_per_success * volume), pick_usd: null, saving_usd: 0 };
  }
  // Against a bill: what this task costs today on the baseline, scaled by cost per successful task.
  let onBill = null;
  if (bill && pick && base.cost_per_success) {
    const after = r2(bill * (pick.cost_per_success / base.cost_per_success));
    onBill = { bill_usd: r2(bill), pick_usd: after, saving_usd: r2(bill - after) };
  }
  // CHE-559 part 0: a baseline that has left the OpenRouter list cannot be kept. With no cheaper match, the verdict names
  // the cheapest candidate that passes instead: first one shown to be as good (paired) and at the bar, else one at the bar.
  let gone = null;
  if (!pick && result.baseline_price_source === "last_listed") {
    const byCost = result.models.filter((m) => !m.is_baseline && m.cost_per_success != null && m.pass_rate >= result.threshold).sort((a, b) => a.cost_per_success - b.cost_per_success);
    const matched = byCost.find((m) => m.paired && m.paired.non_inferior) || null;
    gone = { model: result.baseline, pick: matched || byCost[0] || null, matched: !!matched };
  }
  return { kind: v.kind, base, pick, margin, unsettled, monthly, bill: onBill, gone };
}

/** The headline when the baseline is no longer on the list: never "keep" it. */
export function goneLines(result, sum) {
  const g = sum.gone, b = sum.base, p = g.pick;
  const L = [`VERDICT: ${g.model} is no longer on the OpenRouter list, so keeping it is not an option.`];
  if (!p) {
    L.push(`  No candidate reached your bar of ${pc(result.threshold)} on these rows. Try other candidates: --candidates <id>,auto`);
    return L;
  }
  const u = costUnit(result);
  L.push(`  Cheapest candidate that passes: ${p.model}, pass rate ${pc(p.pass_rate)} (95% interval ${pc(p.wilson_lo)} to ${pc(p.wilson_hi)}, bar ${pc(result.threshold)}), ${u.fmt(p.cost_per_success, p)} ${u.per}, retries counted.`);
  L.push(g.matched ? `  Paired test: ${pairedLine(p, result)}.` : `  It is not shown to be as good as ${g.model} on these rows (${pairedLine(p, result)}); check its failed rows before you move.`);
  if (b.cost_per_success != null) L.push(`  ${g.model} was ${u.fmt(b.cost_per_success, b)} ${u.per} at its last listed price${result.baseline_price_date ? ` (${result.baseline_price_date})` : ""}, which is no longer on offer.`);
  return L;
}

export const pc = (x) => (x * 100).toFixed(1) + "%";
// CHE-575 (M10.3 item 3): never fewer than 3 significant digits ($0.0000072 used to print as $0.000007).
export const usd = (x) => (x == null ? "-" : "$" + (x > 0 && x < 0.0001 ? Number(x.toPrecision(3)).toString() : x < 0.01 ? x.toFixed(6) : x.toFixed(x < 10 ? 4 : 2)));
/** CHE-575 (M10.3 item 3): the logs path (agreement run, then rescore) shows dollars per 1,000 tasks throughout, so the
 *  same model keeps the same scale between the two steps. A pairs run keeps dollars per successful task. */
export function costUnit(result) {
  const k = result && result.mode === "labelled" ? 1000 : 1;
  return k === 1000
    ? { k, col: "$/1k success", th: "$ per 1,000 successes", per: "per 1,000 successful tasks", Label: "Cost per 1,000 successful tasks", fmt: (x, m) => usd(m && m.successes && m.cost_total != null ? (m.cost_total / m.successes) * 1000 : x == null ? null : x * 1000) }
    : { k, col: "$/success", th: "$ per success", per: "per successful task", Label: "Cost per successful task", fmt: usd };
}
/** CHE-575 (M10.3 item 2): the one line a verdict without --bill or --volume ends with. */
export const BILL_HINT = "Add --bill 500/mo (what this task costs you a month) to see the saving in dollars.";
export const money = (x) => "$" + x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Whole dollars without cents ($500), otherwise money(). */
export const dollars = (x) => (Number.isInteger(x) ? "$" + x.toLocaleString("en-US") : money(x));
const pts = (m) => Math.round(m * 1000) / 10;

/** The paired sentence for one candidate. */
export function pairedLine(m, result) {
  const p = m.paired;
  if (!p) return "baseline";
  const how = `on the ${p.n} rows both ran, it got ${p.b} wrong that the baseline got right, and ${p.c} right that the baseline got wrong`;
  const pv = p.p < 0.0001 ? "p < 0.0001" : "p = " + p.p.toFixed(4);
  return p.non_inferior
    ? `not worse than the baseline by more than ${pts(p.margin)} points: ${how} (one-sided ${pv}, under 0.05)`
    : `not shown to be within ${pts(p.margin)} points of the baseline: ${how} (one-sided ${pv})`;
}

export function terminal(result, sum, { simulated = false, files = null, header = null, billHint = false } = {}) {
  const L = [];
  const n = result.dataset.rows;
  if (header) L.push(header, "");
  if (simulated) L.push("SIMULATED RUN (--fake): no model was called and nothing was spent. The numbers show the method, not a real model.", "");
  L.push(`${result.title}: ${n} rows, bar ${pc(result.threshold)}, tolerance ${pts(sum.margin)} points, retries ${result.retries}`);
  L.push(`${result.price_snapshot_at ? pricesOf(result) : "costs as your file wrote them"}, run ${String(result.ran_at).slice(0, 10)}, run cost ${usd(result.run_cost_usd)}${result.capped ? "  (STOPPED AT THE SPEND CAP: not every row ran)" : ""}`);
  L.push("");
  const w = Math.max(24, ...result.models.map((m) => m.model.length));
  const u = costUnit(result);
  L.push(["model".padEnd(w), "passed".padStart(9), "pass rate (95% interval)".padEnd(26), u.col.padStart(12), "tries".padStart(5), "  same as baseline?"].join("  "));
  const sorted = [...result.models].sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_success ?? 1e9) - (b.cost_per_success ?? 1e9)));
  for (const m of sorted) {
    const same = m.is_baseline ? "baseline" : m.paired ? (m.paired.non_inferior ? `yes (lost ${m.paired.b}, won ${m.paired.c})` : `not shown to match (lost ${m.paired.b}, won ${m.paired.c})`) : "-";
    L.push([
      m.model.padEnd(w), `${m.successes}/${m.cells}`.padStart(9), `${pc(m.pass_rate)} (${pc(m.wilson_lo)}-${pc(m.wilson_hi)})`.padEnd(26),
      u.fmt(m.cost_per_success, m).padStart(12), m.attempts_per_task.toFixed(2).padStart(5), "  " + same,
    ].join("  "));
  }
  L.push("");
  const b = sum.base;
  if (sum.pick) {
    const p = sum.pick;
    L.push(`VERDICT: switch to ${p.model}.`);
    L.push(`  Paired test: ${pairedLine(p, result)}.`);
    L.push(`  Pass rate ${pc(p.pass_rate)}, 95% interval ${pc(p.wilson_lo)} to ${pc(p.wilson_hi)} (bar ${pc(result.threshold)}; baseline ${pc(b.pass_rate)}, ${pc(b.wilson_lo)} to ${pc(b.wilson_hi)}).`);
    if (p.wilson_lo < result.threshold) L.push(`  The interval reaches below your bar: the pass rate clears it, but more rows would make that firm.`);
    L.push(`  ${u.Label}, retries counted: ${u.fmt(p.cost_per_success, p)} vs ${u.fmt(b.cost_per_success, b)} (${pc(result.verdict.saving_pct)} less).`);
    if (sum.bill) L.push(`  On a ${dollars(sum.bill.bill_usd)}/month bill for this task: you would pay ${money(sum.bill.pick_usd)}, saving ${money(sum.bill.saving_usd)} a month.`);
    if (sum.monthly) L.push(`  At ${sum.monthly.volume.toLocaleString("en-US")} tasks a month: ${money(sum.monthly.baseline_usd)} -> ${money(sum.monthly.pick_usd)}, saving ${money(sum.monthly.saving_usd)} a month.`);
    if (!sum.bill && !sum.monthly && billHint) L.push(`  ${BILL_HINT}`);
  } else if (sum.gone) {
    L.push(...goneLines(result, sum));
  } else {
    L.push(`VERDICT: keep ${result.baseline}. No cheaper candidate is shown to be as good on these rows at your bar.`);
    L.push(`  Baseline: ${pc(b.pass_rate)}, 95% interval ${pc(b.wilson_lo)} to ${pc(b.wilson_hi)}, ${u.fmt(b.cost_per_success, b)} ${u.per}, retries counted.`);
    if (sum.monthly) L.push(`  At ${sum.monthly.volume.toLocaleString("en-US")} tasks a month that is ${money(sum.monthly.baseline_usd)}; no saving is shown yet.`);
  }
  if (sum.unsettled.length) {
    L.push("");
    for (const u of sum.unsettled.slice(0, 3)) L.push(`  Open: ${u.text.replace(/about \d+ rows \((\d+) more\) would settle it/, (_, more) => `${Number(more).toLocaleString("en-US")} more rows would settle it`)}`);
  }
  if (files) { L.push(""); L.push(`Report: ${files.html}   Data: ${files.json}`); }
  L.push("", `verdict by Clearbar - ${DOCS_URL}?utm_source=cli`);
  if (files && /\.json$/.test(files.json)) L.push(shareLine(files.json));
  return L.join("\n");
}
