// CHE-570 (M10 pass 2): the decide-then-rescore handoff survives the downloads folder and a reload, the report names
// why the lead was picked, and rescore opens with the mode line and the verdict.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const LOGS = resolve(here, "../examples/logs-200.jsonl");
const LABELS = resolve(here, "../examples/logs-200.labels.json");

function setup() {
  const root = mkdtempSync(join(tmpdir(), "cb-570-"));
  const dir = join(root, "run"), dl = join(root, "Downloads");
  mkdirSync(dir); mkdirSync(dl);
  const env = { PATH: process.env.PATH, HOME: root, CLEARBAR_FAKE_OFFLINE: "1", CLEARBAR_DOWNLOADS: dl };
  const cli = (...args) => spawnSync(process.execPath, [BIN, ...args], { cwd: dir, env, encoding: "utf8", timeout: 60000 });
  const r = cli("run", "--logs", LOGS, "--candidates", "auto", "--fake");
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(readFileSync(join(dir, "clearbar-result.json"), "utf8"));
  return { dir, dl, cli, result, stdout: r.stdout };
}
const truthFor = (result, rows) => {
  const truth = JSON.parse(readFileSync(LABELS, "utf8")).decisions;
  return Object.fromEntries(rows.map((id) => [id, truth[id] || { reference_right: true }]));
};

test("item 1: rescore finds the decisions file in the downloads folder, newest for this run, and says which", () => {
  const { dir, dl, cli, result } = setup();
  const req = result.disagreements.filter((d) => d.required).map((d) => d.row);
  // an older file for this run, a newer file for another run, and the newest file for this run under a browser's "(1)" name
  writeFileSync(join(dl, "clearbar-labels.json"), JSON.stringify({ schema: "clearbar.labels.v1", run: result.ran_at, decisions: {} }));
  writeFileSync(join(dl, "clearbar-labels (2).json"), JSON.stringify({ schema: "clearbar.labels.v1", run: "2020-01-01T00:00:00Z", decisions: truthFor(result, req) }));
  writeFileSync(join(dl, "clearbar-labels (1).json"), JSON.stringify({ schema: "clearbar.labels.v1", run: result.ran_at, decisions: truthFor(result, req) }));
  const t = Date.now() / 1000;
  utimesSync(join(dl, "clearbar-labels.json"), t - 100, t - 100);
  utimesSync(join(dl, "clearbar-labels (1).json"), t - 10, t - 10);
  utimesSync(join(dl, "clearbar-labels (2).json"), t, t);
  const s = cli("rescore", "--labels", "clearbar-labels.json");
  assert.equal(s.status, 0, s.stderr);
  assert.match(s.stderr, /clearbar-labels\.json is not in this folder; using .*clearbar-labels \(1\)\.json/);
  assert.match(s.stdout, /VERDICT: /);
  assert.equal(JSON.parse(readFileSync(join(dir, "clearbar-labelled.json"), "utf8")).clearbar.labels_file, join(dl, "clearbar-labels (1).json"));
});

test("item 1: with no file here or in downloads, the error names the downloads folder", () => {
  const { dl, cli } = setup();
  const s = cli("rescore", "--labels", "clearbar-labels.json");
  assert.equal(s.status, 2);
  assert.ok(s.stderr.includes(`no such file here, and no clearbar-labels*.json for this run in ${dl}`), s.stderr);
});

test("item 1: an unstamped decisions file still matches when every row is in this run", () => {
  const { dl, cli, result } = setup();
  const req = result.disagreements.filter((d) => d.required).map((d) => d.row);
  writeFileSync(join(dl, "clearbar-labels.json"), JSON.stringify({ decisions: truthFor(result, req) }));
  const s = cli("rescore", "--labels", "clearbar-labels.json");
  assert.equal(s.status, 0, s.stderr);
});

test("item 1: the report says where the file goes, stamps the run, and keeps choices per run in localStorage", () => {
  const { dir, result } = setup();
  const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.match(html, /Your browser saves it to your downloads folder/);
  assert.ok(html.includes(`<body data-run="${result.ran_at}">`));
  assert.match(html, /localStorage\.setItem\(KEY/);
  assert.match(html, /localStorage\.getItem\(KEY/);
  assert.match(html, /schema:"clearbar\.labels\.v1",run:RUN/);
});

test("item 4: the report header names the lead as the cheapest above the bar, not the closest", () => {
  const { dir, result } = setup();
  assert.ok(result.verdict.meets_bar);
  const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.ok(html.includes(`Cheapest that agrees above your bar: <code>${result.verdict.model}</code>`));
  assert.doesNotMatch(html, /Closest to your current model/);
});

test("item 5: rescore opens with the mode line, then the verdict, then one not-scored line", () => {
  const { dir, cli, result } = setup();
  const req = result.disagreements.filter((d) => d.required).map((d) => d.row);
  writeFileSync(join(dir, "lead.json"), JSON.stringify({ decisions: truthFor(result, req) }));
  const s = cli("rescore", "--labels", "lead.json");
  assert.equal(s.status, 0, s.stderr);
  const lines = s.stdout.split("\n");
  assert.match(lines[0], /^MODE: labelled \(\d+ decisions?; your current model wrong on \d+\)$/);
  const v = lines.findIndex((l) => l.startsWith("VERDICT: "));
  const n = lines.findIndex((l) => l.startsWith("Not scored, rows undecided: "));
  assert.ok(v > 0 && n > v, "the not-scored line comes after the verdict");
  assert.match(lines[n], /^Not scored, rows undecided: [^ ]+ \d+(, [^ ]+ \d+)*$/);
  assert.doesNotMatch(s.stdout, /taken as right|paired test counts only/);
});
