// Statistics used by the verdict. No dependencies; every function is covered by test/stats.test.mjs
// against numbers computed by hand.

const Z95 = 1.959963984540054;

/** Wilson score interval for k successes in n trials (two-sided 95%). */
export function wilson(k, n, z = Z95) {
  if (n === 0) return { lo: 0, hi: 0 };
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

function logChoose(n, k) {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}

/** P(X >= c) for X ~ Binomial(m, theta). Exact sum. */
export function binomUpperTail(m, theta, c) {
  if (c <= 0) return 1;
  if (c > m) return 0;
  if (theta <= 0) return 0;
  if (theta >= 1) return 1;
  let sum = 0;
  for (let k = c; k <= m; k++) {
    sum += Math.exp(logChoose(m, k) + k * Math.log(theta) + (m - k) * Math.log(1 - theta));
  }
  return Math.min(1, sum);
}

/**
 * Paired non-inferiority of a candidate against the baseline on the SAME rows.
 *   b = rows the candidate got wrong and the baseline got right
 *   c = rows the candidate got right and the baseline got wrong
 *   n = rows scored for both
 * Hypothesis: candidate pass rate minus baseline pass rate is not below -margin.
 * Exact conditional test on the m = b + c discordant pairs: given m, c ~ Binomial(m, theta) with
 * theta = pi_c / (pi_c + pi_b). The null boundary (difference = -margin) maps to
 * theta0 = (1 - margin * n / m) / 2 using the observed discordance rate m / n.
 * One-sided p = P(Binomial(m, theta0) >= c). Non-inferior if p < alpha.
 */
export function pairedNonInferiority({ b, c, n, margin = 0.05, alpha = 0.05 }) {
  const m = b + c;
  const diff = n === 0 ? 0 : (c - b) / n;
  if (m === 0) {
    // identical outcomes on every row: the difference is exactly 0, inside any positive margin
    return { b, c, n, m, diff, theta0: 0.5, p: 0, nonInferior: margin > 0, margin, alpha };
  }
  const theta0 = (1 - (margin * n) / m) / 2;
  // theta0 <= 0: even if every discordant pair were a loss the difference (-m/n) stays inside the margin
  const p = theta0 <= 0 ? 0 : binomUpperTail(m, theta0, c);
  return { b, c, n, m, diff, theta0, p, nonInferior: p < alpha, margin, alpha };
}

export function percentile(sorted, q) {
  if (sorted.length === 0) return null;
  // nearest-rank
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/**
 * What it would take for a candidate that fell short of the paired test to be settled, in plain words.
 * Keeps the observed pattern (the share of rows lost and won against the baseline) and asks how many rows
 * the exact test needs before that same pattern clears. Returns { rows, text }; rows is null when more rows
 * would not change the call (the observed loss is already past the margin, or the test never clears at any size tried).
 */
export function settleNote({ b, c, n, margin = 0.05, alpha = 0.05, name = "It", baseName = "your baseline" }) {
  const pct = (x) => (Math.round(x * 1000) / 10).toString() + " points";
  const lost = `${name} got ${b} row${b === 1 ? "" : "s"} wrong that ${baseName} got right and ${c === 0 ? "none" : c} the other way`;
  const diff = n ? (c - b) / n : 0;
  if (diff <= -margin) {
    return { rows: null, text: `${lost}, ${pct(-diff)} lower on ${n} rows. That is past your ${Math.round(margin * 1000) / 10}-point tolerance, so more rows would confirm the gap, not close it.` };
  }
  for (let k = 1; k <= 200; k++) {
    const t = pairedNonInferiority({ b: Math.round(b * k), c: Math.round(c * k), n: n * k, margin, alpha });
    if (t.nonInferior) {
      if (k === 1) return { rows: n, text: null };
      return { rows: n * k, text: `${lost}; ${n} rows are too few to call that within ${pct(margin)}. If the pattern holds, about ${n * k} rows (${n * (k - 1)} more) would settle it.` };
    }
  }
  return { rows: null, text: `${lost}; ${n} rows are too few to call that within ${pct(margin)}, and the pattern would still not settle it at 20,000 rows.` };
}
