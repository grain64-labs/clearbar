// clearbar-report.html for a log run with no decisions yet (mode "agreement"). Self-contained.
// a small inline script adds a keep/flip choice per row and "Save decisions" (downloads clearbar-labels.json
// for `clearbar rescore`). With no script the page still reads in full; the choices simply do not show.
// It says how often each candidate gives the same answer as the logged model and lists the rows where any differs.
// It never claims a candidate is as good or names a switch: that needs decisions on those rows (mode "labelled").
import { effortLine } from "./effort.mjs";
import { pricesOf, baselinePriceWords } from "./price-note.mjs";
import { nextStep, rescoreCommand, agreementShareLine } from "./agreement.mjs";
import { pc, usd, DOCS_URL, TEAM_WATCH_URL } from "./verdict.mjs";

/** A row's summary opens with the user message's first 60 characters, so rows can be scanned before opening. */
export const snippet = (s, n = 60) => { s = String(s == null ? "" : s).replace(/\s+/g, " ").trim(); return s ? (s.length > n ? s.slice(0, n - 1) + "…" : s) : "(no user message)"; };
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// the run's next step in the report's own words ("below", not "in the report"); no command when none applies.
const nextHtml = (s) => esc(s.text.replace("in the report", "below")) + (s.command ? ` <code>${esc(s.command)}</code>.` : "");

const CSS = `
:root{--ink:#14161a;--mute:#5b6270;--line:#dfe2e8;--ok:#0f7b45;--warn:#9a5b00;--bg:#fff;--soft:#f5f6f8;--info:#1d4ed8}
*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink);background:var(--bg)}
main{max-width:980px;margin:0 auto;padding:32px 20px 48px}h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:32px 0 8px}
.meta{color:var(--mute);font-size:13px}.sim{background:#fff4e0;border:1px solid #f0c36d;padding:10px 14px;border-radius:6px;margin:16px 0}
.mode{background:#eef3ff;border:1px solid #b9c9f5;padding:10px 14px;border-radius:6px;margin:16px 0}
.verdict{border:2px solid var(--info);border-radius:8px;padding:16px 18px;margin:20px 0}.verdict h2{margin:0 0 8px;font-size:20px}.verdict p{margin:4px 0}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{background:var(--soft);font-weight:600}td.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.same{color:var(--ok)}.diff{color:var(--warn)}code,pre{font:13px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace}
pre{white-space:pre-wrap;word-break:break-word;background:var(--soft);padding:10px;border-radius:6px;margin:0}
details{border:1px solid var(--line);border-radius:6px;margin:8px 0;padding:8px 12px}summary{cursor:pointer;font-weight:600}
.k{color:var(--mute);font-size:12px;text-transform:uppercase;letter-spacing:.04em;margin-top:8px}
.share{margin-top:28px;padding:10px 12px;border:1px solid var(--line);border-radius:8px}footer{margin-top:40px;padding-top:12px;border-top:1px solid var(--line);color:var(--mute);font-size:13px}a{color:var(--info)}
.req{color:var(--warn);font-weight:600}.opt{color:var(--mute)}.decide{background:var(--soft);border-radius:6px;padding:8px 10px;margin:10px 0 4px}.decide label{display:block;margin:2px 0}
.bar{position:sticky;bottom:0;background:#fff;border-top:1px solid var(--line);padding:10px 0;margin-top:16px}
html.has-bar,html.has-bar body{height:100%}html.has-bar body{display:flex;flex-direction:column}.scroll{flex:1;overflow:auto;min-height:0}
html.has-bar .bar{position:static;flex:none;margin:0;padding:10px max(20px,calc((100% - 940px)/2))}button{font:inherit;padding:6px 14px;border-radius:6px;border:1px solid var(--info);background:var(--info);color:#fff;cursor:pointer}
.barhelp-page{display:none}
@media (max-width:640px){table{font-size:12px}th,td{padding:5px}.bar .barhelp{display:none}.barhelp-page{display:block}html.has-bar .bar{padding:6px 12px}.bar button{padding:4px 10px}#count{display:block;font-size:12px;margin-top:2px}}`;

// The decisions script: no network. It builds the labels file the rescore reads, stamped with the run (ran_at) so the
// rescore can find the right file in the downloads folder, and keeps the choices per run in this browser's localStorage
// so a reload or a reopen the next day restores them.
const SCRIPT = `(function(){
var RUN=document.body.dataset.run||"";var KEY="clearbar-decisions:"+RUN;
function load(){try{return JSON.parse(localStorage.getItem(KEY)||"null");}catch(e){return null;}}
var rows=[].slice.call(document.querySelectorAll("details[data-row]"));
var need=rows.filter(function(r){return r.dataset.required==="1"}).length;
rows.forEach(function(r){r.querySelector(".decide").hidden=false;});
var bar=document.getElementById("bar");bar.hidden=false;
// the bar sits below a scrolling page, never over a row's controls.
var sc=document.createElement("div");sc.className="scroll";var m=document.querySelector("main");m.parentNode.insertBefore(sc,m);sc.appendChild(m);document.body.appendChild(bar);document.documentElement.classList.add("has-bar");
var hp=document.createElement("p");hp.className="meta barhelp-page";hp.innerHTML=bar.querySelector(".barhelp .meta").innerHTML;if(rows[0])rows[0].parentNode.insertBefore(hp,rows[0]);
function pick(r){var x=r.querySelector("input[type=radio]:checked");return x?x.value:null;}
var kept=load();if(kept&&kept.decisions)rows.forEach(function(r){var d=kept.decisions[r.dataset.row];if(!d)return;
var x=r.querySelector("input[type=radio][value="+(d.reference_right?"keep":"flip")+"]");if(x)x.checked=true;
r.querySelectorAll("input[type=checkbox]").forEach(function(c){c.checked=(d.right||[]).indexOf(c.dataset.model)>=0;});});
function collect(){var d={};rows.forEach(function(r){var p=pick(r);if(!p)return;
d[r.dataset.row]={reference_right:p==="keep",right:[].slice.call(r.querySelectorAll("input[type=checkbox]:checked")).map(function(c){return c.dataset.model;})};});
return {schema:"clearbar.labels.v1",run:RUN,decisions:d};}
function store(){try{localStorage.setItem(KEY,JSON.stringify(collect()));}catch(e){}}
function count(){var done=0,flips=0;rows.forEach(function(r){var p=pick(r);if(p&&r.dataset.required==="1")done++;if(p==="flip")flips++;r.querySelector(".st").textContent=p?(p==="keep"?" · kept":" · flipped"):"";});
document.getElementById("count").textContent=done+" of "+need+" needed decisions made"+(flips?", "+flips+" flipped":"")+(done<need?" (the rescore needs all of them)":"");}
document.addEventListener("change",function(){count();store();});count();
document.getElementById("openall").addEventListener("click",function(){rows.forEach(function(r){if(r.dataset.required==="1")r.open=true;});});
document.getElementById("save").addEventListener("click",function(){store();
var a=document.createElement("a");a.href=URL.createObjectURL(new Blob([JSON.stringify(collect(),null,1)],{type:"application/json"}));
a.download="clearbar-labels.json";document.body.appendChild(a);a.click();a.remove();});
})();`;

export function agreementHtml(result, { simulated = false, skipped: skip = {}, bill = null, usageNote = "", shareFile = "clearbar-result.json" } = {}) {
  const rescoreCmd = esc(rescoreCommand(bill));
  const v = result.verdict;
  const sorted = [...result.models].sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_1k_tasks ?? 1e9) - (b.cost_per_1k_tasks ?? 1e9)));
  const table = sorted.map((m) => m.is_baseline
    ? `<tr><td><code>${esc(m.model)}</code> (your current model)</td><td class="n">logged</td><td>the reference</td><td class="n">-</td><td class="n">${usd(m.cost_per_1k_tasks)}</td><td class="n">-</td></tr>`
    : `<tr><td><code>${esc(m.model)}</code></td><td class="n">${m.agreement.agree}/${m.agreement.rows}</td><td class="n">${pc(m.agreement.rate)}<br><span class="meta">95% lower bound ${pc(m.agreement.lower_bound)}</span></td><td class="n">${m.agreement.differ}</td><td class="n">${usd(m.cost_per_1k_tasks)}</td><td class="n">${m.attempts_per_task.toFixed(2)}</td></tr>`).join("\n");

  const saving = v.model && v.baseline_cost_per_1k_tasks ? 1 - v.cost_per_1k_tasks / v.baseline_cost_per_1k_tasks : null;
  const box = v.model
    ? `<div class="verdict">${v.too_few_rows ? `<p><b>${esc(v.too_few_rows)}</b></p>` : ""}<h2>${v.meets_bar ? "Cheapest that agrees above your bar" : "Closest to your current model"}: <code>${esc(v.model)}</code></h2>
<p>${esc(v.line)}</p>
${v.meets_bar ? "" : `<p>No candidate agrees on ${pc(result.threshold)} of rows (your bar); this is the closest.</p>`}
<p><b>Cost per 1,000 tasks</b>, retries counted: ${usd(v.cost_per_1k_tasks)} vs ${usd(v.baseline_cost_per_1k_tasks)} for <code>${esc(result.baseline)}</code>${saving != null && saving > 0 && !v.too_few_rows ? ` (${pc(saving)} less)` : ""}.</p>
<p><b>This is not a switch verdict yet.</b> A row where they differ may be the candidate's mistake or your current model's. ${nextHtml(nextStep(result, bill))}</p></div>`
    : `<div class="verdict"><h2>${esc(v.line)}</h2></div>`;

  const cands = result.models.filter((m) => !m.is_baseline).map((m) => m.model);
  const ordered = [...result.disagreements].sort((a, b) => (b.required === true) - (a.required === true));
  const rows = ordered.map((d) => `<details data-row="${esc(d.row)}" data-required="${d.required ? 1 : 0}"><summary>${esc(snippet(d.input))} <span class="meta">(row ${esc(d.row)}: ${d.answers.filter((a) => !a.agrees).length} of ${d.answers.length} candidates differ)</span> · ${d.required ? `<span class="req">decision needed</span>` : `<span class="opt">optional (scores another candidate)</span>`}<span class="st"></span></summary>
${d.system ? `<div class="k">system prompt</div><pre>${esc(d.system)}</pre>` : ""}
<div class="k">last user message${d.turns > 2 ? ` (conversation of ${d.turns} messages)` : ""}</div><pre>${esc(d.input)}</pre>
<div class="k">your current model answered (logged)</div><pre>${esc(d.reference)}</pre>
<table><thead><tr><th>Candidate</th><th>Same answer?</th><th>Answer</th></tr></thead><tbody>
${cands.map((c) => { const a = d.answers.find((x) => x.model === c); return a ? `<tr><td><code>${esc(c)}</code></td><td class="${a.agrees ? "same" : "diff"}">${a.agrees ? "same" : "differs"}${!a.agrees && a.outcome && a.outcome !== "wrong" ? ` (${esc(a.outcome)})` : ""}</td><td><pre>${esc(a.output || "(empty)")}</pre></td></tr>` : `<tr><td><code>${esc(c)}</code></td><td>not run</td><td></td></tr>`; }).join("\n")}
</tbody></table>
<div class="decide" hidden><b>Is your current model's logged answer right?</b>
<label><input type="radio" name="ref-${esc(d.row)}" value="keep"> Yes, it is right (keep)</label>
<label><input type="radio" name="ref-${esc(d.row)}" value="flip"> No, it is wrong (flip)</label>
${d.answers.filter((a) => !a.agrees && (a.outcome === "wrong" || !a.outcome)).map((a) => `<label><input type="checkbox" data-model="${esc(a.model)}"> <code>${esc(a.model)}</code>'s different answer is right</label>`).join("\n")}</div></details>`).join("\n");

  const skipped = Object.entries(skip || {}).filter(([, n]) => n);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Clearbar agreement report: ${esc(result.title)}</title><style>${CSS}</style></head><body data-run="${esc(result.ran_at)}"><main>
<h1>Clearbar agreement report: ${esc(result.title)}</h1>
<p class="meta">${result.dataset.rows} logged row${result.dataset.rows === 1 ? "" : "s"} · your current model <code>${esc(result.baseline)}</code> (not called again: its answers come from the log) · bar ${pc(result.threshold)} · retries ${result.retries} · run ${esc(String(result.ran_at).slice(0, 16).replace("T", " "))} UTC · ${pricesOf(result, esc)} · run cost ${usd(result.run_cost_usd)}</p>
${simulated ? `<div class="sim"><b>Simulated run (--fake).</b> No model was called and nothing was spent. The numbers show the method, not a real model.</div>` : ""}
${result.capped ? `<div class="sim"><b>Stopped at the spend cap.</b> Not every row ran; run again with a higher --max-spend to finish (finished calls are reused).</div>` : ""}
${result.effort ? `<p class="meta">${esc(effortLine(result.effort))}</p>\n` : ""}<div class="mode"><b>Mode: agreement.</b> ${esc(result.mode_note)}${result.judge ? ` Free-text replies were graded by <code>${esc(result.judge.model)}</code> ("same answer as the logged reply?"), after it passed a check: ${result.judge.calibration.agree} of ${result.judge.calibration.n} right on replies set against themselves (must be "same") and against other rows' replies (must be "differs"). The check shows it tells same from different; it does not prove it catches every small difference.` : ""}</div>
${box}
<h2>Every candidate on the same logged rows</h2>
<table><thead><tr><th>Model</th><th>Same answer</th><th>Agreement</th><th>Rows that differ</th><th>$ per 1k tasks</th><th>Tries per task</th></tr></thead><tbody>
${table}</tbody></table>
${usageNote ? `<p class="meta">Baseline cost: ${esc(usageNote.charAt(0).toUpperCase() + usageNote.slice(1))}</p>` : ""}
${skipped.length ? `<p class="meta">Skipped from the log, not replayed: ${skipped.map(([k, n]) => `${n} ${esc(k.replace(/_/g, " "))}`).join(", ")}.</p>` : ""}
<h2>Rows where a candidate differs (${result.disagreements.length}: ${result.decisions_needed} need a decision)</h2>
<p class="meta">One entry per row, all candidates side by side. For each, the question is whether your current model's logged answer is right.</p>
${rows || `<p>Every candidate gave the same answer as your current model on every row.</p>`}
${rows ? `<div class="bar" id="bar" hidden><button type="button" id="openall">Open all needed rows</button> <button type="button" id="save">Save decisions</button> <span id="count"></span><span class="barhelp"><br><span class="meta">Your browser saves it to your downloads folder. Then run <code>${rescoreCmd}</code> in this folder: it also looks in your downloads folder. Your choices are also kept in this browser, so a reload keeps them. Nothing leaves your machine.</span></span></div>
<noscript><p class="meta">Scripts are off, so the choices do not show. Write clearbar-labels.json by hand: { "schema": "clearbar.labels.v1", "decisions": { "&lt;row id&gt;": { "reference_right": false, "right": ["&lt;model id&gt;"] } } }</p></noscript>
<script>${SCRIPT}</script>` : ""}
<h2>How this was measured</h2>
<p>Each logged conversation was sent as-is, up to the logged reply, to every candidate at temperature ${result.temperature}. The logged reply is the reference: a short label is compared after normalising case and punctuation, JSON field by field. An empty reply, or a reply that is not JSON when the reference is JSON, is retried up to ${result.retries} times and every try is paid for and counted. Agreement intervals are Wilson 95% intervals. Cost per 1,000 tasks is the total cost of all tries over the rows run; your current model's cost is its logged token usage ${baselinePriceWords(result)}.</p>
<p>Agreement is not correctness. Once every row above has a decision, the rescore compares each candidate with your current model on the rows where one was right and the other wrong (a one-sided paired test), and only then says whether a switch holds.</p>
${shareFile ? `<p class="share"><b>${esc(agreementShareLine(result))}</b>${result.verdict && result.verdict.too_few_rows ? "" : ": one link with the switch verdict, the table and the models' replies on the rows shown (inputs only with --with-inputs; never your key)."} To have it re-checked every month when prices or models change: <a href="${TEAM_WATCH_URL}">Team Watch</a>, $29 per month per team (waitlist only, no payment taken; the CLI stays free).</p>` : ""}
<footer>report by <a href="${DOCS_URL}?utm_source=report">Clearbar</a> · open source, Apache-2.0 · runs on your machine with your own OpenRouter key</footer>
</main></body></html>
`;
}
