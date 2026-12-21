// `clearbar run --out csv,jsonl,junit`: the verdict as files a CI job reads, written next to clearbar-result.json.
// One row (or one test case) per model, from the same result the JSON and the HTML report come from.
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export const OUT_FORMATS = { csv: ".csv", jsonl: ".jsonl", junit: ".junit.xml" };

/** "csv,junit" -> ["csv","junit"]; anything else is refused before a call is paid for. */
export function parseOut(v) {
  if (v == null) return [];
  if (v === true || !String(v).trim()) return { error: `--out needs a format: ${Object.keys(OUT_FORMATS).join(", ")} (a list works: --out csv,junit)` };
  const list = [...new Set(String(v).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean))];
  const bad = list.find((f) => !OUT_FORMATS[f]);
  if (bad) return { error: `--out ${bad}: choose from ${Object.keys(OUT_FORMATS).join(", ")} (a list works: --out csv,junit)` };
  return list;
}

/** the files go beside the JSON: clearbar-result.json -> clearbar-result.csv, .jsonl, .junit.xml */
export const outFile = (jsonFile, format) => String(jsonFile).replace(/\.json$/i, "") + OUT_FORMATS[format];

/** why a model is or is not the answer, in words a CI log shows. */
function status(m, result) {
  if (m.is_baseline) return m.pass_rate >= result.threshold ? "baseline" : "baseline_below_bar";
  const v = result.verdict;
  if (v.kind === "switch" && v.model === m.model) return "switch";
  const atBar = m.pass_rate >= result.threshold;
  const same = !!(m.paired && m.paired.non_inferior);
  if (atBar && same) return "passes_not_cheaper";
  if (!atBar && !same) return "below_bar_and_not_shown_as_good";
  return atBar ? "at_bar_not_shown_as_good" : "shown_as_good_below_bar";
}

export function rowsOf(result) {
  const u = result.verdict && result.verdict.kind;
  return result.models.map((m) => ({
    model: m.model,
    role: m.is_baseline ? "baseline" : "candidate",
    status: status(m, result),
    verdict: u === "switch" && result.verdict.model === m.model ? "pick" : "",
    passed: m.successes,
    tasks: m.cells,
    pass_rate: m.pass_rate,
    interval_lo: m.wilson_lo,
    interval_hi: m.wilson_hi,
    bar: result.threshold,
    cost_per_success_usd: m.cost_per_success,
    tries_per_task: m.attempts_per_task,
    lost_vs_baseline: m.paired ? m.paired.b : null,
    won_vs_baseline: m.paired ? m.paired.c : null,
    paired_rows: m.paired ? m.paired.n : null,
    as_good_as_baseline: m.paired ? !!m.paired.non_inferior : null,
    p_value: m.paired ? m.paired.p : null,
  }));
}

const cell = (v) => {
  if (v == null) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function toCsv(result) {
  const rows = rowsOf(result);
  const cols = Object.keys(rows[0]);
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n";
}

export function toJsonl(result) {
  return rowsOf(result).map((r) => JSON.stringify(r)).join("\n") + "\n";
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const pct = (x) => (x * 100).toFixed(1) + "%";

/** JUnit XML, the same answer as the exit code: a test case "verdict" fails when the verdict is keep (no candidate is
 *  both at the bar and shown as good as the baseline), and passes on a switch. Each model is a case too: the pick
 *  and a baseline at the bar pass, a baseline below the bar fails, and a candidate that is not the answer is
 *  skipped with the reason (a candidate that misses the bar is information, not a broken build). Time is 0:
 *  the file reports the verdict, not wall-clock. */
export function toJunit(result) {
  const rows = rowsOf(result);
  const v = result.verdict;
  const cases = [];
  let failures = 0, skipped = 0;
  const open = (name) => `    <testcase classname="clearbar.${esc(result.slug || "run")}" name="${esc(name)}" time="0">`;
  const verdict = v.kind === "switch" ? `switch to ${v.model}` : `keep ${v.model}`;
  if (v.kind === "switch") cases.push(`${open("verdict")}<system-out>${esc(verdict)}</system-out></testcase>`);
  else { failures++; const why = `no candidate is both at the bar of ${pct(result.threshold)} and shown to be as good as ${v.model}: keep ${v.model}`; cases.push(`${open("verdict")}<failure message="${esc(why)}" type="keep">${esc(why)}</failure></testcase>`); }
  for (const r of rows) {
    const name = `${r.role} ${r.model}`;
    const line = `${r.passed}/${r.tasks} passed (${pct(r.pass_rate)}), cost per successful task ${r.cost_per_success_usd == null ? "n/a" : "$" + r.cost_per_success_usd}`;
    if (r.status === "switch" || r.status === "baseline") cases.push(`${open(name)}<system-out>${esc(line + (r.verdict ? ", the verdict's pick" : ""))}</system-out></testcase>`);
    else if (r.role === "baseline") { failures++; const why = `baseline pass rate ${pct(r.pass_rate)} is below the bar of ${pct(r.bar)}`; cases.push(`${open(name)}<failure message="${esc(why)}" type="${esc(r.status)}">${esc(why)}</failure></testcase>`); }
    else { skipped++; const why = `not the answer: ${line}; ${r.status.replace(/_/g, " ")} (lost ${r.lost_vs_baseline}, won ${r.won_vs_baseline} against the baseline)`; cases.push(`${open(name)}<skipped message="${esc(why)}"/></testcase>`); }
  }
  const n = cases.length;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="clearbar" tests="${n}" failures="${failures}" errors="0" skipped="${skipped}" time="0">\n  <testsuite name="${esc(`clearbar: ${result.title || "run"} (${verdict})`)}" tests="${n}" failures="${failures}" errors="0" skipped="${skipped}" time="0">\n${cases.join("\n")}\n  </testsuite>\n</testsuites>\n`;
}

const WRITERS = { csv: toCsv, jsonl: toJsonl, junit: toJunit };

/** write each wanted format beside the JSON; returns the file names written. */
export function writeOut(result, formats, jsonFile, cwd) {
  return formats.map((f) => {
    const file = outFile(jsonFile, f);
    writeFileSync(resolve(cwd, file), WRITERS[f](result));
    return file;
  });
}
