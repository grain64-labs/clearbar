// QA regression (CHE-469): a paired "not worse" call must not rest on the p = 0 shortcut.
// Fixed in CHE-472 (Tango's score test computes p for every case); these now gate.
import test from "node:test";
import assert from "node:assert/strict";
import { pairedNonInferiority } from "../lib/stats.mjs";

test("4 rows, identical answers: no 'matches' call at this sample size", () => {
  const t = pairedNonInferiority({ b: 0, c: 0, n: 4 });
  assert.equal(t.nonInferior, false);
});

test("300 rows, candidate lost 15 and won 0 (exactly 5 points worse): not 'not worse than 5 points'", () => {
  const t = pairedNonInferiority({ b: 15, c: 0, n: 300 });
  assert.equal(t.nonInferior, false);
});

test("a stored p is a computed number, never an exact 0 (the CLI prints it as 'p < 0.0001')", () => {
  const t = pairedNonInferiority({ b: 4, c: 1, n: 300 });
  assert.ok(t.p > 0);
  assert.equal(t.nonInferior, true); // the live amazon-sentiment pick stays a match (Wald z = 5.4)
});
