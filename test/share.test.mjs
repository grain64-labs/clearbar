// M12 (CHE-588) part 2: clearbar share, on a fake HTTP transport. What leaves the machine: figures and replies, no input
// or expected answer unless --with-inputs, never the key (canary through OPENROUTER_API_KEY, checked in the request,
// stdout, stderr and every file). Delete with the printed or saved token. Every verdict ends with the share line.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { shareDoc, shareBody, shareCommand, ShareError } from "../src/share.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const BIN = resolve(here, "../bin/clearbar.mjs");
const CANARY = "sk-or-v1-CANARY-" + "5e1d77" + "a0c3b98244ff10";

function runCli(args, cwd, env = {}) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, ...env } });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (status) => ok({ status, stdout, stderr }));
  });
}

let pairsDir, logsDir, pairsRun, logsRun;
test.before(async () => {
  pairsDir = mkdtempSync(join(tmpdir(), "cb-share-p-"));
  logsDir = mkdtempSync(join(tmpdir(), "cb-share-l-"));
  pairsRun = await runCli(["run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake", "--bill", "500/mo"], pairsDir);
  logsRun = await runCli(["run", "--logs", "--example", "--fake", "--bill", "500/mo"], logsDir);
});
const load = (dir, f = "clearbar-result.json") => JSON.parse(readFileSync(join(dir, f), "utf8"));

/** A fake share server: records every request, answers like the Worker. */
function fakeFetch() {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, ...init });
    const json = (status, body) => ({ status, json: async () => body });
    if (init.method === "POST" && url.endsWith("/api/r")) return json(201, { id: "k3m9x2p7q4rt", url: "https://clearbar.grain64.com/r/k3m9x2p7q4rt?utm_source=share", delete_token: "a".repeat(64), with_inputs: JSON.parse(init.body).with_inputs });
    if (init.method === "DELETE") return JSON.parse(init.body).delete_token === "a".repeat(64) ? json(200, { ok: true, deleted: true }) : json(403, { error: "That token does not delete this page." });
    return json(404, { error: "not found" });
  };
  return { fn, calls };
}

test("share: a switch verdict ends with the share line; an agreement run says decide and rescore first (CHE-603 item 2)", () => {
  assert.equal(pairsRun.status, 0, pairsRun.stderr);
  assert.equal(pairsRun.stdout.trim().split("\n").pop(), "Share with your team: clearbar share");
  const last = logsRun.stdout.trim().split("\n").pop();
  assert.match(last, /^Decide the \d+ rows? and rescore, then share: clearbar share clearbar-labelled\.json$/);
  assert.doesNotMatch(logsRun.stdout, /Share with your team/);
  const logsHtml = readFileSync(join(logsDir, "clearbar-report.html"), "utf8");
  assert.match(logsHtml, /Decide the \d+ rows? and rescore, then share: clearbar share clearbar-labelled\.json/);
  assert.doesNotMatch(logsHtml, /Share with your team/);
  assert.match(readFileSync(join(pairsDir, "clearbar-report.html"), "utf8"), /Share with your team: clearbar share/);
  for (const d of [pairsDir, logsDir]) {
    const html = readFileSync(join(d, "clearbar-report.html"), "utf8");
    assert.match(html, /pricing\/\?utm_source=report#team-watch/);
    assert.match(html, /no payment taken/);
  }
});

test("share: a pairs result sends the verdict, table and replies, and no input or expected answer by default", () => {
  const r = load(pairsDir);
  const doc = shareDoc(r);
  assert.equal(doc.schema, "clearbar.share.v1");
  assert.equal(doc.mode, "labelled");
  assert.match(doc.headline[0], /^VERDICT: /);
  assert.equal(doc.table.length, r.models.length);
  assert.ok(doc.table.some((t) => t.baseline));
  assert.equal(doc.saving.bill_usd, 500);
  assert.ok(doc.shown.length > 0 && doc.shown.length <= 60);
  const body = shareBody(r);
  for (const fails of Object.values(r.failures)) for (const f of fails) assert.ok(!body.includes(JSON.stringify(f.input).slice(1, -1)), "no input in the body");
  for (const x of doc.shown) { assert.equal(x.input, undefined); assert.equal(x.expected, undefined); }
  const withIn = shareDoc(r, { withInputs: true });
  assert.ok(withIn.shown.every((x) => typeof x.input === "string" && "expected" in x));
});

test("share: an agreement result never prices a saving and shows the lead's differing rows against the logged reply", () => {
  const r = load(logsDir);
  const doc = shareDoc(r);
  assert.equal(doc.mode, "agreement");
  assert.equal(doc.saving, null);
  assert.equal(doc.monthly, null);
  assert.equal(doc.rows_kind, "disagreements");
  assert.equal(doc.lead, r.decisions_lead);
  assert.equal(doc.rows_total, r.decisions_needed);
  assert.match(doc.headline[0], /^AGREEMENT: /);
  assert.ok(doc.shown.every((x) => x.reference != null && x.input === undefined));
});

test("share: upload on a fake transport, token saved (mode 600), delete with the saved token", async () => {
  const t = fakeFetch(), lines = [];
  const j = await shareCommand({ _: ["share"] }, { env: {}, cwd: pairsDir, fetch: t.fn, out: (s) => lines.push(s) });
  assert.equal(j.id, "k3m9x2p7q4rt");
  assert.equal(t.calls[0].url, "https://clearbar.grain64.com/api/r");
  assert.equal(JSON.parse(t.calls[0].body).with_inputs, false);
  const text = lines.join("\n");
  assert.match(text, /Shared: https:\/\/clearbar\.grain64\.com\/r\/k3m9x2p7q4rt/);
  assert.match(text, /clearbar share --delete k3m9x2p7q4rt --token a{64}/);
  const store = join(pairsDir, ".clearbar", "shares.json");
  assert.equal(JSON.parse(readFileSync(store, "utf8")).shares[0].delete_token, "a".repeat(64));
  if (process.platform !== "win32") assert.equal(statSync(store).mode & 0o777, 0o600);
  const d = await shareCommand({ _: ["share"], delete: "k3m9x2p7q4rt" }, { env: {}, cwd: pairsDir, fetch: t.fn, out: () => {} });
  assert.equal(d.deleted, true);
  assert.equal(t.calls[1].method, "DELETE");
  assert.ok(JSON.parse(readFileSync(store, "utf8")).shares[0].deleted_at);
  await assert.rejects(shareCommand({ _: ["share"], delete: "k3m9x2p7q4rt", token: "b".repeat(64) }, { env: {}, cwd: pairsDir, fetch: t.fn, out: () => {} }), /not deleted \(403\)/);
});

test("share: a key shape inside a reply stops the share before anything is sent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-share-k-"));
  const r = load(pairsDir);
  const m = Object.keys(r.failures).find((k) => k === r.baseline);
  r.failures[m][0].got = "here you go: sk-or-v1-" + "0123456789abcdef";
  writeFileSync(join(dir, "clearbar-result.json"), JSON.stringify(r));
  const t = fakeFetch();
  await assert.rejects(shareCommand({ _: ["share"] }, { env: {}, cwd: dir, fetch: t.fn, out: () => {} }), (e) => e instanceof ShareError && /nothing was sent/.test(e.message));
  assert.equal(t.calls.length, 0);
});

test("share: missing file, bad id, plain-http origin are clear errors", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-share-e-"));
  await assert.rejects(shareCommand({ _: ["share"] }, { env: {}, cwd: dir, fetch: fakeFetch().fn }), /no clearbar-result\.json here/);
  await assert.rejects(shareCommand({ _: ["share"], delete: "nope" }, { env: {}, cwd: dir, fetch: fakeFetch().fn }), /--delete needs the page id/);
  await assert.rejects(shareCommand({ _: ["share"] }, { env: { CLEARBAR_SHARE_URL: "http://evil.example" }, cwd: dir, fetch: fakeFetch().fn }), /must be https/);
});

test("share: canary key in the environment reaches no request, output or file (CLI end to end on a local server)", async () => {
  const seen = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      seen.push({ method: req.method, url: req.url, headers: JSON.stringify(req.headers), body });
      res.writeHead(req.method === "POST" ? 201 : 200, { "content-type": "application/json" });
      res.end(JSON.stringify(req.method === "POST" ? { id: "q2w3e4r5t6y7", url: "http://127.0.0.1/r/q2w3e4r5t6y7?utm_source=share", delete_token: "c".repeat(64), with_inputs: true } : { ok: true, deleted: true }));
    });
  });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const env = { OPENROUTER_API_KEY: CANARY, CLEARBAR_SHARE_URL: `http://127.0.0.1:${server.address().port}` };
  try {
    const a = await runCli(["share", "--with-inputs"], logsDir, env);
    assert.equal(a.status, 0, a.stderr);
    assert.match(a.stdout, /Shared: /);
    const b = await runCli(["share", "--delete", "q2w3e4r5t6y7"], logsDir, env);
    assert.equal(b.status, 0, b.stderr);
    assert.equal(seen.length, 2);
    assert.equal(seen[1].method, "DELETE");
    for (const s of seen) for (const v of Object.values(s)) assert.ok(!v.includes(CANARY), "key in a request");
    for (const out of [a.stdout, a.stderr, b.stdout, b.stderr]) assert.ok(!out.includes(CANARY), "key in output");
    const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(logsDir)) assert.ok(!readFileSync(f, "utf8").includes(CANARY), `key in ${f}`);
  } finally { server.close(); }
});
