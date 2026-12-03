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
 * P(Z >= z) for a standard normal Z. Marsaglia's Taylor series for |z| < 5 (Journal of Statistical Software 11(4), 2004),
 * a continued fraction for the far tail; both accurate to about 1e-15 absolute and 1e-12 relative.
 */
export function normUpper(z) {
  if (!Number.isFinite(z)) return z > 0 ? 0 : 1;
  const pdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  const x = Math.abs(z);
  let tail;
  if (x < 5) {
    let sum = x, term = x;
    for (let i = 3; i < 400; i += 2) { term = (term * x * x) / i; sum += term; if (term < 1e-17 * sum) break; }
    tail = 0.5 - pdf(x) * sum;
  } else {
    let f = 0; // Laplace continued fraction for Q(x) / pdf(x) = 1 / (x + 1 / (x + 2 / (x + 3 / ...)))
    for (let k = 60; k >= 1; k--) f = k / (x + f);
    tail = pdf(x) / (x + f);
  }
  return z >= 0 ? tail : 1 - tail;
}

/**
 * Paired non-inferiority of a candidate against the baseline on the SAME rows.
 *   b = rows the candidate got wrong and the baseline got right
 *   c = rows the candidate got right and the baseline got wrong
 *   n = rows scored for both
 * Null: the candidate's pass rate is lower than the baseline's by the margin or more (c - b <= -margin * n in expectation).
 * Tango's score test for paired proportions (Tango 1998, Statistics in Medicine 17:891), the standard test for a
 * paired non-inferiority margin. Under the null boundary the cell probabilities are fitted by restricted maximum
 * likelihood: pb (candidate-only fails) is the larger root of 2n x^2 - (c + b + margin (2n + b - c)) x + b margin (1 + margin) = 0
 * and pc = pb - margin. Then z = (c - b + margin n) / sqrt(n (pb + pc - margin^2)) and the one-sided p = P(Z >= z).
 * It is computed for every case, including no disagreements at all (m = 0): 4 identical rows give p = 0.32, not a match;
 * 300 identical rows give p = 0.00004, a match. A candidate exactly margin points worse gives z = 0, p = 0.5.
 * Non-inferior if p < alpha.
 */
export function pairedNonInferiority({ b, c, n, margin = 0.05, alpha = 0.05 }) {
  const m = b + c;
  const diff = n === 0 ? 0 : (c - b) / n;
  if (n === 0) return { b, c, n, m, diff, z: 0, p: 1, nonInferior: false, margin, alpha };
  const d = margin;
  const B = m + d * (2 * n + b - c);
  const pb = Math.max(d, (B + Math.sqrt(Math.max(0, B * B - 8 * n * b * d * (1 + d)))) / (4 * n));
  const pc = pb - d;
  const v = n * (pb + pc - d * d);
  const num = c - b + d * n;
  const z = v > 0 ? num / Math.sqrt(v) : num > 0 ? Infinity : num < 0 ? -Infinity : 0;
  const p = normUpper(z);
  return { b, c, n, m, diff, z, p, nonInferior: p < alpha, margin, alpha };
}

/**
 * The fewest rows on which a candidate can be shown to match at all: identical answers on every row (b = c = 0)
 * still need this many (52 at a 5-point margin and alpha 0.05). Below it a run can show pass rates and cost, never a switch.
 */
export function minRowsToMatch(margin = 0.05, alpha = 0.05) {
  for (let n = 1; n <= 100000; n++) if (pairedNonInferiority({ b: 0, c: 0, n, margin, alpha }).nonInferior) return n;
  return Infinity;
}
/** The one line every surface shows under that count (M9 pass 3 item 2). */
export const tooFewRowsLine = (rows, margin = 0.05) =>
  `With ${rows} row${rows === 1 ? "" : "s"} no cheaper model can be shown to match (the test needs ${minRowsToMatch(margin)} or more, even with identical answers): this run shows pass rates and cost only.`;

export function percentile(sorted, q) {
  if (sorted.length === 0) return null;
  // nearest-rank
  const rank = Math.ceil(q * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/**
 * What it would take for a candidate that fell short of the paired test to be settled, in plain words.
 * Keeps the observed pattern (the share of rows lost and won against the baseline) and asks how many rows
 * the paired test needs before that same pattern clears. Returns { rows, text }; rows is null when more rows
 * would not change the call (the observed loss is already past the margin, or the test never clears at any size tried).
 */
export function settleNote({ b, c, n, margin = 0.05, alpha = 0.05, name = "It", baseName = "your baseline" }) {
  const pct = (x) => (Math.round(x * 1000) / 10).toString() + " points";
  const lost = `${name} got ${b} row${b === 1 ? "" : "s"} wrong that ${baseName} got right and ${c === 0 ? "none" : c} the other way`;
  const diff = n ? (c - b) / n : 0;
  if (diff <= -margin) {
    return { rows: null, text: `${lost}, ${pct(-diff)} lower on ${n} rows. That is past your ${Math.round(margin * 1000) / 10}-point tolerance, so more rows would confirm the gap, not close it.` };
  }
  // Row by row, not in whole multiples of n: the same pattern scaled to N rows (b and c in proportion), smallest N that settles.
  // Never fewer than minRowsToMatch(): every surface says a match needs that many rows, so no note may promise fewer.
  if (n >= minRowsToMatch(margin, alpha) && pairedNonInferiority({ b, c, n, margin, alpha }).nonInferior) return { rows: n, text: null };
  for (let N = Math.max(n + 1, minRowsToMatch(margin, alpha)); N <= Math.max(n * 200, 20000); N++) {
    const t = pairedNonInferiority({ b: Math.round((b * N) / n), c: Math.round((c * N) / n), n: N, margin, alpha });
    if (t.nonInferior) return { rows: N, text: `${lost}; ${n} rows are too few to call that within ${pct(margin)}. If the pattern holds, about ${N} rows (${N - n} more) would settle it.` };
  }
  return { rows: null, text: `${lost}; ${n} rows are too few to call that within ${pct(margin)}, and the pattern would still not settle it at 20,000 rows.` };
}
