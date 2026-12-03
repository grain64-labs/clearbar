// Shared by run.mjs (the repo) and the single-file re-run script on the verdict pages.
import { runAll } from "./engine.mjs";
import { calibrate } from "./judge.mjs";
import { buildResult } from "./report.mjs";
import { makeOpenRouterTransport, fetchModelPrices } from "./openrouter.mjs";

export function parseJsonl(text) {
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
    const o = JSON.parse(l);
    if (o.input === undefined || o.expected === undefined) throw new Error("line " + (i + 1) + ": needs input and expected");
    return { id: String(o.id ?? "r" + i), input: o.input, expected: o.expected };
  });
}

export function table(result) {
  const pc = (x) => (x * 100).toFixed(1) + "%";
  const lines = [];
  lines.push(result.title + "  (bar " + pc(result.threshold) + ", baseline " + result.baseline + ")");
  lines.push(["model".padEnd(42), "pass".padStart(7), "cost/success".padStart(13), "tries/task".padStart(10), "p50 ms".padStart(7), "vs baseline", "status"].join("  "));
  for (const m of result.models) {
    const pr = m.paired ? "b=" + m.paired.b + " c=" + m.paired.c + " p=" + m.paired.p.toFixed(3) + (m.paired.non_inferior ? " ok" : " no") : "baseline";
    lines.push([
      m.model.padEnd(42), pc(m.pass_rate).padStart(7), (m.cost_per_success == null ? "-" : "$" + m.cost_per_success.toFixed(6)).padStart(13),
      String(m.attempts_per_task.toFixed(2)).padStart(10), String(m.latency_source === "not_measured" ? "logged" : m.latency_p50_ms ?? "-").padStart(7), pr, m.status,
    ].join("  "));
  }
  const v = result.verdict;
  lines.push(v.kind === "switch"
    ? "VERDICT: " + v.model + " matches " + result.baseline + " and costs $" + v.cost_per_success.toFixed(6) + " per successful task (" + (v.saving_pct * 100).toFixed(1) + "% under the baseline)."
    : "VERDICT: keep " + result.baseline + "; no cheaper candidate is non-inferior at the bar.");
  lines.push("run cost: $" + result.run_cost_usd.toFixed(4));
  if (result.judge) lines.push("judge " + result.judge.model + ": agreement " + pc(result.judge.calibration.agreement) + " on " + result.judge.calibration.n + (result.judge.calibrated ? "" : " (NOT calibrated)") + "; judge cost $" + result.judge_cost_usd.toFixed(4) + " + calibration $" + result.calibration_cost_usd.toFixed(4));
  return lines.join("\n");
}

export async function runVerdict({ config, rows, apiKey, transport, prices, cache, concurrency = 6, log = () => {}, sleep, now = () => new Date(), onCell, calibration }) {
  const tr = transport || makeOpenRouterTransport(apiKey);
  let snapshot;
  if (prices) snapshot = { fetched_at: now().toISOString(), prices };
  else snapshot = await fetchModelPrices();
  const models = [config.baseline, ...config.candidates];
  const ranAt = now().toISOString();
  let judgeInfo = null;
  if (config.judge && calibration && calibration.result) judgeInfo = calibration.result; // M10: checked by the caller before the run
  else if (config.judge) {
    if (!calibration) throw new Error("a config with a judge needs calibration items");
    judgeInfo = await calibrate({ judge: config.judge, items: calibration.items, articles: calibration.articles, transport: tr, cache, concurrency, sleep });
    log("judge " + config.judge.model + ": agreement " + judgeInfo.agreement + " on " + judgeInfo.n + " (unclear " + judgeInfo.unclear + ", cost $" + judgeInfo.cost_usd.toFixed(4) + ")");
    if (judgeInfo.unclear >= judgeInfo.n / 2) throw new Error("the judge gave no usable PASS/FAIL on most calibration items; fix the judge settings before spending on candidates");
  }
  const out = await runAll({ config, models, rows, transport: tr, prices: snapshot.prices, cache, concurrency, sleep, onCell, onProgress: (p) => log("progress " + p.done + "/" + p.total + " spent $" + p.spent.toFixed(4)) });
  return buildResult({ config, rows, cells: out.cells, prices: snapshot.prices, snapshotAt: snapshot.fetched_at, spent: out.spent, capped: out.capped, ranAt, models, judge: judgeInfo });
}
