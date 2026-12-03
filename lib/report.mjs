// Turns cells into the result JSON every page, the script and the tests read. All numbers are
// computed here once; nothing downstream retypes them.
import { wilson, pairedNonInferiority, percentile, settleNote, minRowsToMatch } from "./stats.mjs";
import { failureKind } from "./score.mjs";

const PAYBACK_BILLS = [200, 500, 2000];
const OFFER_PRICES = [19, 49];

const r6 = (x) => (x == null ? null : Math.round(x * 1e6) / 1e6);
const r4 = (x) => (x == null ? null : Math.round(x * 1e4) / 1e4);

export function displayInput(config, row, max = 320) {
  let s = row.input;
  if (config.task === "tool-call") {
    try { s = JSON.parse(row.input).conversation; } catch { /* raw */ }
  }
  if (config.task === "extraction") {
    try { s = JSON.parse(row.input).text; } catch { /* raw */ }
  }
  s = String(s).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max) + " …" : s;
}

function clip(s, max) {
  s = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max) + " …" : s;
}

// The headline rule, used by buildResult and by a single-cell refresh (rerun-cell.mjs): same stats in, same verdict out.
export function decide(stats, config) {
  const threshold = config.threshold;
  const baseline = stats.find((s) => s.is_baseline);
  const passing = stats
    .filter((s) => !s.is_baseline && s.cost_per_success != null && s.pass_rate >= threshold && s.paired && s.paired.non_inferior)
    .sort((a, b) => a.cost_per_success - b.cost_per_success);
  const cleared = stats
    .filter((s) => s.cost_per_success != null && s.status === "cleared")
    .sort((a, b) => a.cost_per_success - b.cost_per_success);
  const cheaperThanBase = passing.filter((s) => baseline.cost_per_success == null || s.cost_per_success < baseline.cost_per_success);
  const pick = cheaperThanBase[0] || null;

  let verdict;
  if (pick) {
    verdict = {
      kind: "switch",
      model: pick.model,
      matches_baseline: true,
      cost_per_success: pick.cost_per_success,
      baseline_cost_per_success: baseline.cost_per_success,
      saving_pct: r4(baseline.cost_per_success ? 1 - pick.cost_per_success / baseline.cost_per_success : 0),
    };
  } else {
    verdict = {
      kind: "keep",
      model: config.baseline,
      cheapest_cleared: cleared[0] ? cleared[0].model : null,
      cost_per_success: baseline.cost_per_success,
    };
  }

  const payback = pick
    ? PAYBACK_BILLS.map((bill) => {
        const saving = bill * (1 - pick.cost_per_success / baseline.cost_per_success);
        return {
          monthly_bill: bill,
          monthly_saving: Math.round(saving * 100) / 100,
          days_to_repay: OFFER_PRICES.map((price) => ({ price, days: saving > 0 ? Math.round((price / (saving / 30)) * 10) / 10 : null })),
        };
      })
    : [];

  return { verdict, payback };
}

function judgeBlock(config, cells, cal) {
  const judgeCost = r6(cells.reduce((s, c) => s + (c.judge_cost || 0), 0));
  const calCost = cal ? cal.cost_usd : 0;
  return {
    max_words: config.max_words,
    judge: {
      model: config.judge.model,
      rubric: config.judge.rubric,
      human_rule: config.judge.human_rule,
      calibration: cal,
      calibrated: !!(cal && cal.calibrated),
    },
    judge_cost_usd: judgeCost,
    calibration_cost_usd: calCost,
    total_cost_usd: r6(cells.reduce((s, c) => s + c.cost, 0) + judgeCost + calCost),
  };
}

export function buildResult({ config, rows, cells, prices, snapshotAt, spent, capped, ranAt, models, judge = null }) {
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const byModel = new Map(models.map((m) => [m, []]));
  for (const c of cells) if (byModel.has(c.model)) byModel.get(c.model).push(c);
  const threshold = config.threshold;
  const margin = config.margin ?? 0.05;

  const outcomeOf = (model) => new Map(byModel.get(model).map((c) => [c.rowId, c.success]));
  const baseOut = outcomeOf(config.baseline);

  const stats = models.map((model) => {
    const cs = byModel.get(model);
    const n = cs.length;
    const successes = cs.filter((c) => c.success).length;
    const attempts = cs.reduce((s, c) => s + c.attempts.length, 0);
    const costTotal = cs.reduce((s, c) => s + c.cost, 0);
    const firstAttemptCost = cs.reduce((s, c) => s + (c.attempts[0] ? c.attempts[0].cost : 0), 0);
    // M10 pass 4 item 3: a logged baseline is not called, so its cells have no measured time; only a latency the log
    // itself carries counts (Helicone's delay_ms), and with none the model's latency is "logged, not measured", never 0.
    const timed = cs.filter((c) => !(c.logged && !(c.ms > 0)));
    const lat = timed.map((c) => c.ms).sort((a, b) => a - b);
    const loggedOnly = cs.length > 0 && cs.every((c) => c.logged);
    const errors = cs.filter((c) => c.outcome === "error").length;
    const w = wilson(successes, n);
    const passRate = n ? successes / n : 0;
    let status;
    if (n === 0 || errors / n > 0.2) status = "errored";
    else if (passRate >= threshold && w.lo >= threshold) status = "cleared";
    else if (passRate >= threshold) status = "borderline";
    else status = "below bar";
    const out = outcomeOf(model);
    let b = 0, c2 = 0, both = 0;
    for (const [rid, ok] of out) {
      if (!baseOut.has(rid)) continue;
      both++;
      const bo = baseOut.get(rid);
      if (!ok && bo) b++;
      if (ok && !bo) c2++;
    }
    // Under minRowsToMatch() rows no candidate is called a match, even one that won rows: every surface states that rule.
    const raw = model === config.baseline ? null : pairedNonInferiority({ b, c: c2, n: both, margin });
    const paired = raw && { ...raw, nonInferior: raw.nonInferior && both >= minRowsToMatch(margin) };
    return {
      model,
      is_baseline: model === config.baseline,
      cells: n,
      successes,
      pass_rate: r4(passRate),
      wilson_lo: r4(w.lo),
      wilson_hi: r4(w.hi),
      attempts,
      attempts_per_task: r4(n ? attempts / n : 0),
      retries_total: attempts - n,
      retry_cost_share: r4(costTotal > 0 ? (costTotal - firstAttemptCost) / costTotal : 0),
      invalid_final: cs.filter((c) => c.outcome === "invalid").length,
      failure_kinds: Object.fromEntries([...cs.filter((c) => !c.success).reduce((m, c) => { const k = failureKind(config.task, c, rowById.get(c.rowId)); return m.set(k, (m.get(k) || 0) + 1); }, new Map())].sort((a, b) => b[1] - a[1])),
      errors,
      cost_total: r6(costTotal),
      ...(config.judge ? { judge_cost_total: r6(cs.reduce((s, c) => s + (c.judge_cost || 0), 0)), judge_calls: cs.reduce((s, c) => s + (c.judge_calls || 0), 0) } : {}),
      cost_per_success: successes ? r6(costTotal / successes) : null,
      cost_per_1k_tasks: r6(n ? (costTotal / n) * 1000 : 0),
      cost_estimated: cs.some((c) => c.attempts.some((a) => a.cost_estimated)),
      latency_p50_ms: percentile(lat, 0.5),
      latency_p95_ms: percentile(lat, 0.95),
      ...(loggedOnly ? { latency_source: lat.length ? "logged" : "not_measured" } : {}),
      status,
      paired: paired && {
        b: paired.b, c: paired.c, n: paired.n, diff: r4(paired.diff), p: r6(paired.p),
        non_inferior: paired.nonInferior, margin: paired.margin,
        note: !paired.nonInferior && passRate >= threshold ? settleNote({ b: paired.b, c: paired.c, n: paired.n, margin, name: model, baseName: config.baseline }).text : null,
      },
      price: prices[model]
        ? { prompt_per_mtok: r6(prices[model].prompt * 1e6), completion_per_mtok: r6(prices[model].completion * 1e6) }
        : null,
    };
  });

  const { verdict, payback } = decide(stats, config);

  const failures = {};
  const failedRows = {};
  for (const m of models) {
    failedRows[m] = byModel.get(m).filter((c) => !c.success).map((c) => c.rowId);
    failures[m] = byModel.get(m)
      .filter((c) => !c.success)
      .slice(0, 12)
      .map((c) => {
        const row = rowById.get(c.rowId);
        return {
          row: c.rowId,
          input: displayInput(config, row),
          expected: clip(typeof row.expected === "string" ? row.expected : JSON.stringify(row.expected), 300),
          got: clip(c.output, 300),
          outcome: c.outcome,
          kind: failureKind(config.task, c, row),
          reason: clip(c.reason, 200),
          attempts: c.attempts.length,
        };
      });
  }

  return {
    schema: "clearbar.verdict.v1",
    slug: config.slug,
    title: config.title,
    ...(config.short_title ? { short_title: config.short_title } : {}),
    task: config.task,
    ran_at: ranAt,
    price_snapshot_at: snapshotAt,
    dataset: { ...config.dataset, rows: rows.length },
    threshold,
    margin,
    retries: config.retries,
    temperature: config.temperature,
    max_tokens: config.max_tokens,
    system_prompt: config.system_prompt,
    baseline: config.baseline,
    models: stats,
    verdict,
    payback,
    failures,
    failed_rows: failedRows,
    run_cost_usd: r6(cells.reduce((s, c) => s + (c.logged ? 0 : c.cost), 0)),
    ...(config.judge ? judgeBlock(config, cells, judge) : {}),
    spend_cap_usd: config.spend_cap_usd,
    capped: !!capped,
    cost_note: "cost = sum of OpenRouter usage.cost over every attempt, retries included",
  };
}
