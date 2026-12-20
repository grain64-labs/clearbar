// The verdict's statistics, checked against figures worked out by hand (and against the stored demo verdict).
import test from "node:test";
import assert from "node:assert/strict";
import { wilson, binomUpperTail, normUpper, pairedNonInferiority, percentile, settleNote } from "../lib/stats.mjs";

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

test("paired test: lost 4, won 1 on 300 rows at a 5-point margin is not worse (the demo's pick), p 0.0011", () => {
  const t = pairedNonInferiority({ b: 4, c: 1, n: 300, margin: 0.05 });
  assert.equal(t.m, 5);
  near(t.z, 3.0630, 1e-4, "z");
  near(t.p, 0.0010956, 1e-6, "p");
  assert.equal(t.nonInferior, true);
});

test("paired test: lost 4, won 3 on 100 rows is not settled (p 0.0889)", () => {
  const t = pairedNonInferiority({ b: 4, c: 3, n: 100, margin: 0.05 });
  near(t.z, 1.3474, 1e-4, "z");
  near(t.p, 0.088932, 1e-5, "p");
  assert.equal(t.nonInferior, false);
});

test("paired test: identical answers count as not worse only when there are enough rows", () => {
  const few = pairedNonInferiority({ b: 0, c: 0, n: 50, margin: 0.05 }); // z = 2.5 / sqrt(50 x .0475) = 1.622
  near(few.p, 0.052379, 1e-5, "p at 50 rows");
  assert.equal(few.nonInferior, false);
  const many = pairedNonInferiority({ b: 0, c: 0, n: 300, margin: 0.05 }); // z = 15 / sqrt(300 x .0475) = 3.974
  near(many.p, 0.0000354, 1e-6, "p at 300 rows");
  assert.equal(many.nonInferior, true);
});

test("normal upper tail matches the tables", () => {
  near(normUpper(0), 0.5, 1e-15, "Q(0)"); near(normUpper(1.959963984540054), 0.025, 1e-12, "Q(1.96)");
  near(normUpper(3), 0.0013498980316301, 1e-15, "Q(3)"); near(normUpper(6) / 9.8658764503769e-10, 1, 1e-9, "Q(6)");
  near(normUpper(-1), 0.8413447460685429, 1e-12, "Q(-1)");
});

test("settleNote: the smallest row count that settles the same pattern, row by row", () => {
  const s = settleNote({ b: 4, c: 3, n: 100, margin: 0.05 });
  assert.equal(s.rows, 132);
  assert.match(s.text, /about 132 rows \(32 more\) would settle it/);
  // 20 identical rows: p = 0.0507 at 51 rows, 0.0490 at 52, so 52 settle it (not 60, a multiple of 20)
  assert.equal(settleNote({ b: 0, c: 0, n: 20, margin: 0.05 }).rows, 52);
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
