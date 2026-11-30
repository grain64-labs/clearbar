// The verdict's statistics, checked against figures worked out by hand (and against the stored demo verdict).
import test from "node:test";
import assert from "node:assert/strict";
import { wilson, binomUpperTail, pairedNonInferiority, percentile, settleNote } from "../lib/stats.mjs";

const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) < eps, `${what}: ${a} vs ${b}`);

test("Wilson interval: 296/300 is 96.6% to 99.5%, as in the demo table", () => {
  const w = wilson(296, 300);
  near(w.lo, 0.9662, 5e-4, "lo"); near(w.hi, 0.9948, 5e-4, "hi");
  assert.deepEqual(wilson(0, 0), { lo: 0, hi: 0 });
  const half = wilson(50, 100); // symmetric around 0.5: 0.4038 to 0.5962
  near(half.lo, 0.4038, 5e-4, "lo"); near(half.hi, 0.5962, 5e-4, "hi");
});

test("binomial upper tail is exact on small cases", () => {
  near(binomUpperTail(3, 0.5, 2), 0.5, 1e-12, "P(X>=2), Bin(3, .5)");   // (3 + 1) / 8
  near(binomUpperTail(4, 0.25, 4), 1 / 256, 1e-12, "P(X=4), Bin(4, .25)");
  assert.equal(binomUpperTail(5, 0.3, 0), 1);
  assert.equal(binomUpperTail(5, 0.3, 6), 0);
});

test("paired test: lost 4, won 1 on 300 rows at a 5-point margin is not worse (the demo's pick)", () => {
  const t = pairedNonInferiority({ b: 4, c: 1, n: 300, margin: 0.05 });
  assert.equal(t.m, 5);
  assert.ok(t.theta0 <= 0); // even 5 losses out of 300 stay inside 5 points
  assert.equal(t.p, 0);
  assert.equal(t.nonInferior, true);
});

test("paired test: lost 4, won 3 on 100 rows is not settled (p 0.065229)", () => {
  const t = pairedNonInferiority({ b: 4, c: 3, n: 100, margin: 0.05 });
  near(t.theta0, (1 - 5 / 7) / 2, 1e-12, "theta0");
  near(t.p, 0.065229, 1e-6, "p");
  assert.equal(t.nonInferior, false);
});

test("paired test: identical answers on every row count as not worse", () => {
  const t = pairedNonInferiority({ b: 0, c: 0, n: 50, margin: 0.05 });
  assert.equal(t.nonInferior, true);
});

test("settleNote: the same pattern on 200 rows (100 more) would settle it", () => {
  const s = settleNote({ b: 4, c: 3, n: 100, margin: 0.05 });
  assert.equal(s.rows, 200);
  assert.match(s.text, /about 200 rows \(100 more\) would settle it/);
  const past = settleNote({ b: 12, c: 2, n: 100, margin: 0.05 }); // 10 points lower: more rows confirm the gap
  assert.equal(past.rows, null);
  assert.match(past.text, /confirm the gap/);
  assert.deepEqual(settleNote({ b: 4, c: 1, n: 300, margin: 0.05 }), { rows: 300, text: null });
});

test("percentile is nearest-rank", () => {
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2);
  assert.equal(percentile([1, 2, 3, 4], 0.95), 4);
  assert.equal(percentile([], 0.5), null);
});
