// A flag that is only on or off never takes the next word: `share --with-inputs <file>`
// shares that file or refuses it, in either argument order; --fake, --example and the other switches never eat a path.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync, copyFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");
function runCli(args, cwd, env = {}) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [BIN, ...args], { cwd, env: { PATH: process.env.PATH, HOME: cwd, CLEARBAR_FAKE_OFFLINE: "1", ...env } });
    let stdout = "", stderr = "";
    p.stdout.on("data", (d) => (stdout += d));
    p.stderr.on("data", (d) => (stderr += d));
    p.on("close", (status) => ok({ status, stdout, stderr }));
  });
}

test("share --with-inputs <file> and share <file> --with-inputs both share <file>, or refuse a file that is not there", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-switch-"));
  const run = await runCli(["run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake"], dir);
  assert.equal(run.status, 0, run.stderr);
  copyFileSync(join(dir, "clearbar-result.json"), join(dir, "other.json"));
  const bodies = [];
  const server = createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => { bodies.push(JSON.parse(b)); res.writeHead(201, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "abc12345", url: "http://x/r/abc12345", delete_token: "t", with_inputs: true })); });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const env = { CLEARBAR_SHARE_URL: `http://127.0.0.1:${server.address().port}` };
  try {
    // flag first, file second: refuses a file that is not there, uploads nothing
    let r = await runCli(["share", "--with-inputs", "nonexist.json"], dir, env);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no nonexist\.json here/);
    assert.equal(bodies.length, 0, "nothing was uploaded");
    // file first, flag second: same refusal
    r = await runCli(["share", "nonexist.json", "--with-inputs"], dir, env);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /no nonexist\.json here/);
    assert.equal(bodies.length, 0);
    // both orders share the named file, not the default one
    r = await runCli(["share", "--with-inputs", "other.json"], dir, env);
    assert.equal(r.status, 0, r.stderr);
    r = await runCli(["share", "other.json", "--with-inputs"], dir, env);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(bodies.length, 2);
    assert.equal(readFileSync(join(dir, ".clearbar/shares.json"), "utf8").match(/"file": ?"other\.json"/g).length, 2);
  } finally { server.close(); }
});

test("--fake, --example and --report never take the word after them", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-switch2-"));
  writeFileSync(join(dir, "notes.txt"), "x");
  const r = await runCli(["run", "--example", "--fake", "--baseline", "openai/gpt-6.1-sol"], dir);
  assert.equal(r.status, 0, r.stderr);
  // --fake before a path-like word, --report with its own .html path
  const r2 = await runCli(["run", "--fake", "--example", "--baseline", "openai/gpt-6.1-sol", "--report", "mine.html", "--json", "mine.json"], dir);
  assert.equal(r2.status, 0, r2.stderr);
  assert.ok(readFileSync(join(dir, "mine.html"), "utf8").length > 100);
  assert.ok(readFileSync(join(dir, "mine.json"), "utf8").length > 100);
  const d = await runCli(["demo", "--report", "demo-out.html"], dir);
  assert.equal(d.status, 0, d.stderr);
});

test("--json and --report take the next word whatever it is called: no file named true", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-switch3-"));
  const r = await runCli(["run", "--example", "--baseline", "openai/gpt-6.1-sol", "--fake", "--json", "myresult", "--report", "myrep"], dir);
  assert.equal(r.status, 0, r.stderr);
  const files = readdirSync(dir);
  assert.ok(files.includes("myresult") && files.includes("myrep"), files.join(","));
  assert.ok(!files.includes("true"), "no file called true");
  assert.ok(readFileSync(join(dir, "myresult"), "utf8").length > 100);
  // rescore and verdict --promptfoo name their outputs the same way
  const pre = await runCli(["run", "--logs", "--example", "--fake"], dir);
  assert.equal(pre.status, 0, pre.stderr);
  const rs = await runCli(["rescore", "--example", "--json", "labelled-out", "--report", "labelled-rep"], dir);
  assert.equal(rs.status, 0, rs.stderr);
  const after = readdirSync(dir);
  assert.ok(after.includes("labelled-out") && after.includes("labelled-rep") && !after.includes("true"), after.join(","));
  const v = await runCli(["verdict", "--promptfoo", "--example", "--json", "vout", "--report", "vrep"], dir);
  assert.equal(v.status, 0, v.stderr);
  const last = readdirSync(dir);
  assert.ok(last.includes("vout") && last.includes("vrep") && !last.includes("true"), last.join(","));
});
