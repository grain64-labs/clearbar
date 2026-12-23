// clearbar-report.html: one self-contained file (no script, no external request) a buyer can open, keep
// or send to a colleague. Every number comes from the engine's result and summarize().
import { effortLine } from "./effort.mjs";
import { pricesOf } from "./price-note.mjs";
import { pairedLine, pc, usd, money, dollars, DOCS_URL, goneLines, costUnit, BILL_HINT, shareLine, TEAM_WATCH_URL } from "./verdict.mjs";

const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const CSS = `
:root{--ink:#14161a;--mute:#5b6270;--line:#dfe2e8;--ok:#0f7b45;--warn:#9a5b00;--bad:#b3261e;--bg:#fff;--soft:#f5f6f8}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:980px;margin:0 auto;padding:32px 20px 48px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px}
.meta{color:var(--mute);font-size:13px}.sim{background:#fff4e0;border:1px solid #f0c36d;padding:10px 14px;border-radius:6px;margin:16px 0}
.verdict{border:2px solid var(--ok);border-radius:8px;padding:16px 18px;margin:20px 0}.verdict.keep{border-color:var(--warn)}
.verdict h2{margin:0 0 8px;font-size:20px}.verdict p{margin:4px 0}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:var(--soft);font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.yes{color:var(--ok)}.no{color:var(--warn)}code,pre{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre{white-space:pre-wrap;word-break:break-word;background:var(--soft);padding:10px;border-radius:6px;margin:0}
details{border:1px solid var(--line);border-radius:6px;margin:8px 0;padding:8px 12px}summary{cursor:pointer;font-weight:600}
.fail{border-top:1px solid var(--line);padding:10px 0}.fail:first-of-type{border-top:0}.k{color:var(--mute);font-size:12px;text-transform:uppercase;letter-spacing:.04em}
.share{margin-top:28px;padding:10px 12px;border:1px solid var(--line);border-radius:8px}footer{margin-top:40px;padding-top:12px;border-top:1px solid var(--line);color:var(--mute);font-size:13px}a{color:#1d4ed8}
@media (max-width:640px){table{font-size:12px}th,td{padding:5px}}`;

/** a logged baseline was never called here: its latency is the log's, or "logged, not measured". */
export const latencyCell = (m) => m.latency_source === "not_measured" || (m.latency_p50_ms == null && m.latency_source)
  ? "logged, not measured"
  : `${m.latency_p50_ms ?? "-"} / ${m.latency_p95_ms ?? "-"} ms${m.latency_source === "logged" ? '<br><span class="meta">from the log</span>' : ""}`;

// Stored results (the demo) may carry only the shown failures and no failed_rows: fall back to those rows.
function failedIds(result, model) {
  return result.failed_rows?.[model] || (result.failures?.[model] || []).map((f) => f.row);
}

export function html(result, sum, { simulated = false, modeNote = null, billHint = false, shareFile = "clearbar-result.json" } = {}) {
  const b = sum.base, p = sum.pick, u = costUnit(result);
  const sorted = [...result.models].sort((a, c) => (c.is_baseline - a.is_baseline) || ((a.cost_per_success ?? 1e9) - (c.cost_per_success ?? 1e9)));
  const rows = sorted.map((m) => `<tr><td><code>${esc(m.model)}</code>${m.is_baseline ? " (baseline)" : ""}</td>
<td class="n">${m.successes}/${m.cells}</td><td class="n">${pc(m.pass_rate)}<br><span class="meta">${pc(m.wilson_lo)} to ${pc(m.wilson_hi)}</span></td>
<td class="n">${u.fmt(m.cost_per_success, m)}</td><td class="n">${m.attempts_per_task.toFixed(2)}</td><td class="n">${m.retry_cost_share != null ? pc(m.retry_cost_share) : "-"}</td><td class="n">${latencyCell(m)}</td>
<td>${m.is_baseline ? "-" : m.paired ? `<span class="${m.paired.non_inferior ? "yes" : "no"}">${m.paired.non_inferior ? "yes" : "not shown to match"}</span><br><span class="meta">lost ${m.paired.b}, won ${m.paired.c}, p ${m.paired.p < 0.0001 ? "< 0.0001" : "= " + m.paired.p.toFixed(4)}</span>` : "-"}</td></tr>`).join("\n");

  const verdict = p
    ? `<div class="verdict"><h2>Switch to <code>${esc(p.model)}</code></h2>
<p><b>Paired test:</b> ${esc(pairedLine(p, result))}.</p>
<p><b>Pass rate</b> ${pc(p.pass_rate)}, 95% interval ${pc(p.wilson_lo)} to ${pc(p.wilson_hi)} (bar ${pc(result.threshold)}; baseline ${pc(b.pass_rate)}).${p.wilson_lo < result.threshold ? " The interval reaches below your bar; more rows would make the call firm." : ""}</p>
<p><b>${u.Label}</b>, retries counted: ${u.fmt(p.cost_per_success, p)} vs ${u.fmt(b.cost_per_success, b)} (${pc(result.verdict.saving_pct)} less).</p>
${sum.bill ? `<p><b>On a ${dollars(sum.bill.bill_usd)}/month bill for this task:</b> you would pay ${money(sum.bill.pick_usd)}, saving ${money(sum.bill.saving_usd)} a month.</p>` : ""}
${sum.monthly ? `<p><b>At ${sum.monthly.volume.toLocaleString("en-US")} tasks a month:</b> ${money(sum.monthly.baseline_usd)} becomes ${money(sum.monthly.pick_usd)}, saving ${money(sum.monthly.saving_usd)} a month.</p>` : ""}
${!sum.bill && !sum.monthly && billHint ? `<p class="meta">${esc(BILL_HINT)}</p>` : ""}</div>`
    : sum.gone ? `<div class="verdict keep"><h2><code>${esc(result.baseline)}</code> is no longer on the OpenRouter list</h2>
${goneLines(result, sum).slice(1).map((l) => `<p>${esc(l.trim())}</p>`).join("\n")}</div>`
    : `<div class="verdict keep"><h2>Keep <code>${esc(result.baseline)}</code></h2>
<p>No cheaper candidate is shown to be as good on these rows at your bar. Baseline: ${pc(b.pass_rate)} (95% interval ${pc(b.wilson_lo)} to ${pc(b.wilson_hi)}), ${u.fmt(b.cost_per_success, b)} ${u.per}, retries counted.</p>
${sum.monthly ? `<p>At ${sum.monthly.volume.toLocaleString("en-US")} tasks a month that is ${money(sum.monthly.baseline_usd)}.</p>` : ""}</div>`;

  const open = sum.unsettled.length ? `<h2>Not settled yet</h2>${sum.unsettled.map((u) => `<p>${esc(u.text)}</p>`).join("")}` : "";

  const fails = sorted.map((m) => {
    const list = result.failures?.[m.model] || [];
    const ids = failedIds(result, m.model);
    // The stored demo keeps only the first failures per model: the count is cells minus successes, never the stored list's length.
    const total = Math.max(ids.length, (m.cells || 0) - (m.successes || 0));
    if (!total) return `<details><summary><code>${esc(m.model)}</code>: no failed rows</summary></details>`;
    const items = list.map((f) => `<div class="fail"><div class="k">row ${esc(f.row)} · ${esc(f.outcome)}${f.attempts > 1 ? " after " + f.attempts + " tries" : ""}${f.reason ? " · " + esc(f.reason) : ""}</div>
<div class="k">input</div><pre>${esc(f.input)}</pre><div class="k">expected</div><pre>${esc(f.expected)}</pre><div class="k">got</div><pre>${esc(f.got || "(empty)")}</pre></div>`).join("");
    const more = total > list.length ? `<p class="meta">Showing ${list.length} of ${total}.${ids.length === total ? " All failed row ids: " + esc(ids.join(", ")) : ""}</p>` : "";
    return `<details${m === p || m.is_baseline ? " open" : ""}><summary><code>${esc(m.model)}</code>: ${total} failed row${total === 1 ? "" : "s"}</summary>${items}${more}</details>`;
  }).join("\n");

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Clearbar verdict: ${esc(result.title)}</title><style>${CSS}</style></head><body><main>
<h1>Clearbar verdict: ${esc(result.title)}</h1>
<p class="meta">${result.dataset.rows} rows · bar ${pc(result.threshold)} · tolerance ${Math.round((result.margin ?? 0.05) * 1000) / 10} points · retries ${result.retries} · run ${esc(String(result.ran_at).slice(0, 16).replace("T", " "))} UTC · ${result.price_snapshot_at ? pricesOf(result, esc) : "costs as your file wrote them"} · run cost ${usd(result.run_cost_usd)}</p>
${result.effort ? `<p class="meta">${esc(effortLine(result.effort))}</p>` : ""}
${simulated ? `<div class="sim"><b>Simulated run (--fake).</b> No model was called and nothing was spent. The numbers show the method, not a real model.</div>` : ""}
${modeNote ? `<div class="sim"><b>Mode: labelled.</b> ${esc(modeNote)}</div>` : ""}
${result.capped ? `<div class="sim"><b>Stopped at the spend cap.</b> Not every row ran; run again with a higher --max-spend to finish (finished calls are reused).</div>` : ""}
${verdict}
<h2>Every model on the same rows</h2>
<table><thead><tr><th>Model</th><th>Passed</th><th>Pass rate (95% interval)</th><th>${u.th}</th><th>Tries per task</th><th>Retry tax (share of cost)</th><th>Latency p50 / p95</th><th>As good as the baseline?</th></tr></thead><tbody>
${rows}</tbody></table>
${open}
<h2>Failures</h2>
<p class="meta">The rows each model got wrong, so you can judge whether a miss matters before you switch.</p>
${fails}
<h2>How this was decided</h2>
<p>Each model answered every row with the same prompt at temperature ${result.temperature}. An empty reply, or a reply that is not JSON when the row asks for JSON, is retried up to ${result.retries} times and every try is paid for and counted; a wrong answer is final. A candidate is recommended only if its pass rate meets your bar and a one-sided paired score test (Tango's, on the rows each model got right and the other got wrong, out of all rows both ran) shows it is not worse than the baseline by more than ${Math.round((result.margin ?? 0.05) * 1000) / 10} points (test at the 5% level). Pass-rate intervals are Wilson 95% intervals. Cost per successful task is the total cost of all tries divided by the rows passed; the retry tax is the share of that cost spent on second and later tries. Latency is per row, all tries included.</p>
${result.system_prompt ? `<details><summary>The prompt</summary><pre>${esc(result.system_prompt)}</pre></details>` : ""}
${shareFile ? `<p class="share"><b>${esc(shareLine(shareFile))}</b>: one link with this verdict, the table and the models' replies on the rows shown (inputs only with --with-inputs; never your key). To have it re-checked every month when prices or models change: <a href="${TEAM_WATCH_URL}">Team Watch</a>, $29 per month per team (waitlist only, no payment taken; the CLI stays free).</p>` : ""}
<footer>verdict by <a href="${DOCS_URL}?utm_source=report">Clearbar</a> · open source, Apache-2.0 · runs on your machine with your own OpenRouter key</footer>
</main></body></html>
`;
}
