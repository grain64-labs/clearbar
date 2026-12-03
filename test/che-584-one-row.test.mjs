// CHE-584 (QA on v26): a log with one usable row says "1 logged conversation" (singular everywhere), and when no row
// needs a decision the run never tells the buyer to decide rows; rescore then needs no decisions file.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { nextStep } from "../src/agreement.mjs";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");
const row = { id: "o1", type: "GENERATION", traceId: "t1", model: "openai/gpt-6.1-terra", input: [{ role: "system", content: "Route the ticket." }, { role: "user", content: "Sync fails with error 502" }], output: "bug", inputUsage: 48, outputUsage: 180 };

test("a one-row log: singular wording, no decide/rescore instruction, and rescore runs without --labels", () => {
  const root = mkdtempSync(join(tmpdir(), "cb-584-"));
  writeFileSync(join(root, "one.jsonl"), JSON.stringify(row) + "\n");
  const env = { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_DOWNLOADS: join(root, "none") };
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: root, env, encoding: "utf8", timeout: 60000 });
  const r = cli("run", "--logs", "one.jsonl", "--candidates", "auto", "--bill", "800/mo", "--fake");
  assert.equal(r.status, 0, r.stderr);
  const all = r.stdout + r.stderr;
  assert.match(all, /^1 logged conversation; baseline/m);
  assert.match(all, /usage read from the log on 1 of 1 row\./);
  assert.match(all, /With 1 row no cheaper model/);
  assert.match(all, /^1 row x 6 candidate models/m);
  assert.match(all, /one\.jsonl: 1 logged row, bar/);
  assert.match(all, /on 1 of 1 row \(paired/);
  assert.doesNotMatch(all, /\b1 (logged )?(rows|conversations)\b|of 1 rows/);
  assert.match(all, /differs from your current model on no row, so no decision is needed\. What this run lacks is rows, not decisions\./);
  assert.doesNotMatch(all, /Decide them|For each, is your current model|clearbar rescore/);
  const html = readFileSync(join(root, "clearbar-report.html"), "utf8");
  assert.match(html, /1 logged row ·/);
  assert.doesNotMatch(html, /Decide the rows|Decide them|<code>clearbar rescore/);
  // nothing to decide: rescore with no --labels scores it (still flagged as too few rows)
  const s = cli("rescore", "--bill", "800/mo");
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stderr, /no row needs a decision/);
  assert.match(s.stdout, /MODE: labelled/);
});

test("rows to decide keep the decide/rescore step; at or over the minimum with none, the step is a rescore without --labels", () => {
  const base = { decisions_lead: "m/cheap", decisions_optional: 0, verdict: { too_few_rows: null } };
  const need = nextStep({ ...base, decisions_needed: 3 }, 800);
  assert.match(need.text, /^3 decisions settle m\/cheap\. For each, is your current model's answer right\? Decide them in the report/);
  assert.equal(need.command, "clearbar rescore --labels clearbar-labels.json --bill 800/mo");
  const none = nextStep({ ...base, decisions_needed: 0 }, 800);
  assert.equal(none.text, "m/cheap differs from your current model on no row, so no decision is needed. For the switch verdict, run:");
  assert.equal(none.command, "clearbar rescore --bill 800/mo");
  const opt = nextStep({ ...base, decisions_needed: 0, decisions_optional: 1 }, 800);
  assert.match(opt.text, /1 row where another candidate differs can also be decided in the report \(optional\)\. For the switch verdict, run:$/);
  assert.equal(nextStep({ ...base, decisions_needed: 0, verdict: { too_few_rows: "TOO FEW ROWS" } }).command, null);
});

test("rescore still asks for --labels when a row needs a decision", () => {
  const root = mkdtempSync(join(tmpdir(), "cb-584-"));
  const env = { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_DOWNLOADS: join(root, "none") };
  const cli = (...a) => spawnSync(process.execPath, [BIN, ...a], { cwd: root, env, encoding: "utf8", timeout: 60000 });
  assert.equal(cli("run", "--logs", "--example", "--fake").status, 0);
  const s = cli("rescore");
  assert.notEqual(s.status, 0);
  assert.match(s.stderr, /--labels is missing/);
});
