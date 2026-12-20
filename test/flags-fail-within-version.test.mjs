// Unknown flags fail loudly, --fail-within fails a build before a shutdown,
// --version names the release tag, and the guard fetch identifies itself as a scan run (and nothing more).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { guardRequest, loadGuard, scan, GUARD_URL } from "../src/scan.mjs";
import { VERSION } from "../src/version.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const BIN = here("../bin/clearbar.mjs");
const REPO = here("./fixtures/scan-repo");
const GUARD = here("./fixtures/guard-v1.jsonl");
const cli = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: "utf8", env: { ...process.env, CLEARBAR_FAKE_OFFLINE: "1", OPENROUTER_API_KEY: "" } });

test("unknown flags exit 2 with the nearest known flag, on scan, run, demo and rescore", () => {
  let r = cli("scan", REPO, "--guard", GUARD, "--json");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag --json; did you mean --format json\?/);
  assert.equal(r.stdout, "", "no text report printed");
  r = cli("run", "--dta", "x.csv", "--prompt", "p", "--baseline", "a/b", "--fake");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag --dta; did you mean --data\?/);
  r = cli("run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake", "--bogus-thing");
  assert.equal(r.status, 2);
  assert.match(r.stderr, /unknown flag --bogus-thing/);
  assert.equal(cli("demo", "--reprot").status, 2);
  assert.equal(cli("rescore", "--label", "x.json").status, 2);
  // Known flags still pass through.
  assert.equal(cli("scan", REPO, "--guard", GUARD, "--today", "2026-12-01", "--format", "json").status, 0);
});

test("--fail-within exits 1 while a found id shuts down inside the window, 0 outside it, and refuses a non-number", async () => {
  const lines = [], errs = [];
  const opts = { out: (s) => lines.push(s), err: (s) => errs.push(s) };
  const base = { _: ["scan", REPO], guard: GUARD, today: "2026-12-01" };
  assert.equal(await scan({ ...base, "fail-within": "30" }, opts), 1);
  assert.match(errs.join("\n"), /^--fail-within 30: .*shuts down 2026-12-11 \(10 days\).*Exit 1\.$/m);
  assert.equal(await scan({ ...base, "fail-within": "3" }, { out: () => {}, err: () => {} }), 0);
  assert.equal(await scan({ ...base, "fail-within": "" }, { out: () => {}, err: () => {} }), 0, "empty (the Action default) is off");
  await assert.rejects(scan({ ...base, "fail-within": "soon" }, opts), /--fail-within soon: give a number of days/);
  const r = cli("scan", REPO, "--guard", GUARD, "--today", "2026-12-01", "--fail-within", "30");
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--fail-within 30: /);
});

test("--version and the help header print the release tag from package.json", () => {
  const major = JSON.parse(readFileSync(here("../package.json"), "utf8")).version.split(".")[0];
  assert.equal(VERSION, "v" + major);
  assert.ok(Number.isInteger(Number(major)), "the tag is a number");
  assert.equal(cli("--version").stdout.trim(), VERSION);
  assert.match(cli("--help").stdout, new RegExp(`^clearbar ${VERSION}: `));
});

test("the guard fetch says via=scan (terminal) or via=action (github format) and the release, nothing else", async () => {
  const r = guardRequest(GUARD_URL, "scan");
  assert.equal(r.url, GUARD_URL + "?via=scan");
  assert.deepEqual(r.headers, { "user-agent": "clearbar-scan/" + VERSION });
  assert.equal(guardRequest(GUARD_URL, "action", "scan").url, GUARD_URL + "?via=action");
  assert.equal(guardRequest(GUARD_URL).url, GUARD_URL + "?via=run", "run is the default and is not a scan");
  assert.deepEqual(guardRequest(GUARD_URL).headers, { "user-agent": "clearbar-run/" + VERSION });
  assert.equal(guardRequest("https://example.com/my-copy.json").url, "https://example.com/my-copy.json", "another host gets no tag");
  const seen = [];
  const fetchImpl = async (url, init) => { seen.push({ url, init }); return new Response(readFileSync(GUARD, "utf8"), { status: 200 }); };
  await loadGuard(GUARD_URL, { fetchImpl, via: "scan" });
  await scan({ _: ["scan", REPO], format: "github", guard: GUARD_URL, today: "2026-12-01" }, { out: () => {}, env: { GITHUB_WORKSPACE: REPO }, fetchImpl });
  assert.equal(seen[0].url, GUARD_URL + "?via=scan");
  assert.equal(seen[1].url, GUARD_URL + "?via=action");
  for (const s of seen) assert.deepEqual(Object.keys(s.init.headers), ["user-agent"], "no other header leaves the machine");
});
