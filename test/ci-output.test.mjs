// CI fit of `clearbar run`: the exit code, --out csv|jsonl|junit, --concurrency in --help. Fake transport only: no key, no credits.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" };
const cli = (args, cwd) => spawnSync(process.execPath, [BIN, ...args], { cwd, env, encoding: "utf8", timeout: 60000 });
const dir = () => mkdtempSync(join(tmpdir(), "cb-ci-"));
const RUN = ["run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake"];

test("a switch verdict exits 0 and says nothing about a CI failure", () => {
  const r = cli(RUN, dir());
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /VERDICT: switch to /);
  assert.doesNotMatch(r.stderr, /exit 4/);
});

test("exit 4: no candidate clears the bar, the verdict is keep, and stderr says why", () => {
  const r = cli([...RUN, "--bar", "0.999"], dir());
  assert.equal(r.status, 4, r.stderr + r.stdout);
  assert.match(r.stdout, /VERDICT: keep /);
  assert.match(r.stderr, /exit 4: no candidate is both at your bar and shown to be as good as openai\/gpt-6\.1-sol/);
});

test("exit 3 stays 'nothing on the list is cheaper than the baseline', distinct from 4", () => {
  const r = cli(["run", "--example", "--baseline", "deepseek/deepseek-v4.1-flash", "--fake"], dir());
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stderr, /no current text model on the list is cheaper/);
});

test("exit 2 for a mistake in the command", () => {
  assert.equal(cli([...RUN, "--out", "xml"], dir()).status, 2);
  assert.equal(cli([...RUN, "--concurrency", "99"], dir()).status, 2);
});

test("--out csv,jsonl,junit writes three files beside the JSON, one row per model", () => {
  const d = dir();
  const r = cli([...RUN, "--out", "csv,jsonl,junit"], d);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /also wrote clearbar-result\.csv, clearbar-result\.jsonl, clearbar-result\.junit\.xml/);
  const json = JSON.parse(readFileSync(join(d, "clearbar-result.json"), "utf8"));
  const csv = readFileSync(join(d, "clearbar-result.csv"), "utf8").trim().split("\n");
  assert.equal(csv.length, 1 + json.models.length);
  assert.match(csv[0], /^model,role,status,verdict,passed,tasks,pass_rate,/);
  assert.ok(csv.some((l) => l.startsWith(json.verdict.model + ",candidate,switch,pick,")));
  const lines = readFileSync(join(d, "clearbar-result.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(lines.length, json.models.length);
  assert.equal(lines.filter((l) => l.verdict === "pick").length, 1);
  assert.equal(lines.find((l) => l.role === "baseline").model, "openai/gpt-6.1-sol");
});

test("the junit file parses: a switch passes, other candidates are skipped, nothing fails", () => {
  const d = dir();
  cli([...RUN, "--out", "junit"], d);
  const xml = readFileSync(join(d, "clearbar-result.junit.xml"), "utf8");
  assert.match(xml, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<testsuites name="clearbar" tests="(\d+)" failures="0" errors="0" skipped="(\d+)"/);
  assert.equal((xml.match(/<testcase /g) || []).length, Number(/tests="(\d+)"/.exec(xml)[1]));
  assert.equal((xml.match(/<testcase /g) || []).length, (xml.match(/<\/testcase>/g) || []).length);
  assert.match(xml, /<testcase [^>]*name="verdict"[^>]*><system-out>switch to /);
  assert.doesNotMatch(xml, /<failure/);
  assert.equal((xml.match(/<skipped /g) || []).length, Number(/skipped="(\d+)"/.exec(xml)[1]));
});

test("the junit file of a keep verdict fails: the verdict case and the baseline below the bar, matching exit 4", () => {
  const d = dir();
  const r = cli([...RUN, "--bar", "0.999", "--out", "junit"], d);
  assert.equal(r.status, 4);
  const xml = readFileSync(join(d, "clearbar-result.junit.xml"), "utf8");
  assert.match(xml, /failures="2"/);
  assert.match(xml, /<testcase [^>]*name="verdict"[^>]*><failure message="no candidate is both at the bar of 99\.9%/);
  // the baseline is below the 99.9% bar too: that is a second failure, reported as the baseline's own
  assert.match(xml, /name="baseline openai\/gpt-6\.1-sol"/);
});

test("--out files go beside a --json file of another name", () => {
  const d = dir();
  cli([...RUN, "--json", "x.json", "--out", "csv,junit"], d);
  assert.ok(existsSync(join(d, "x.csv")) && existsSync(join(d, "x.junit.xml")));
  assert.ok(!existsSync(join(d, "x.jsonl")));
});

test("--out on a --logs run is refused with the reason, before any call", () => {
  const r = cli(["run", "--logs", "--example", "--fake", "--out", "csv"], dir());
  assert.equal(r.status, 2);
  assert.match(r.stderr, /--logs run has none until you decide/);
});

test("clearbar --help lists --concurrency, --out and the exit codes", () => {
  const r = cli(["--help"], dir());
  assert.match(r.stdout, /--concurrency\s+how many calls run at once, 1-32 \(default 6\)/);
  assert.match(r.stdout, /--out\s+also write the verdict as csv, jsonl and\/or junit/);
  assert.match(r.stdout, /Exit code: 0 a switch was found, 4 no candidate/);
});
