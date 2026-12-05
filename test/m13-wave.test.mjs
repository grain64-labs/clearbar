// M13: `clearbar scan` names the 2027-01-14 retirement wave (gpt-4o-mini first). A saved copy of /guard/v1.json of 2026-12-04;
// no network, no key, no model call.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// CHE-610 (M13.1 item 1): before the date the pinned id is the bar and the replacement a candidate: the pairs line for replacement b.
const movesTo = (line, b) => line.includes("run --data pairs.csv --prompt prompt.txt --baseline ") && line.endsWith(` --candidates ${b},auto`);

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const GUARD = here("./fixtures/guard-v1-2026-12-04.json");
const BIN = here("../bin/clearbar.mjs");
const PAGE = "https://clearbar.grain64.com/guard/openai-2027-01-14/";

const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
function repo(files) {
  const d = mkdtempSync(join(tmpdir(), "clearbar-m13-"));
  dirs.push(d);
  for (const [p, body] of Object.entries(files)) { mkdirSync(join(d, p, ".."), { recursive: true }); writeFileSync(join(d, p), body); }
  return d;
}
const scan = (dir) => spawnSync(process.execPath, [BIN, "scan", dir, "--guard", GUARD, "--today", "2026-12-04"], { encoding: "utf8", env: { PATH: process.env.PATH } });

test("m13: the guard copy carries deadline pages, 2027-01-14 with gpt-4o-mini first", () => {
  const g = JSON.parse(readFileSync(GUARD, "utf8"));
  const p = g.deadline_pages.find((x) => x.date === "2027-01-14");
  assert.ok(p, "2027-01-14 page in deadline_pages");
  assert.equal(p.url, PAGE);
  assert.equal(p.ids[0], "gpt-4o-mini");
  assert.deepEqual(p.replacements, ["openai/gpt-6-luna"]);
});

test("m13: a gpt-4o-mini repo gets the date, the replacement, the logs line first, then the pairs line, then the page", () => {
  const r = scan(repo({ "src/app.py": 'client.chat.completions.create(model="gpt-4o-mini", messages=m)\n' }));
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout;
  assert.match(out, /openai\/gpt-4o-mini\s+shuts down 2027-01-14 \(41 days\)/);
  assert.ok(out.includes("openai/gpt-4o-mini -> openai/gpt-6-luna"), out);
  const logs = out.indexOf("run --logs export.jsonl --candidates openai/gpt-6-luna,auto");
  const pairs = out.indexOf("run --data pairs.csv --prompt prompt.txt --baseline openai/gpt-4o-mini --candidates openai/gpt-6-luna,auto");
  const page = out.indexOf(`The 2027-01-14 page (every retiring id, the vendor's page, the grep line): ${PAGE}?utm_source=scan&utm_campaign=openai-2027-01-14`);
  assert.ok(logs > -1 && pairs > -1 && page > -1, out);
  assert.ok(logs < pairs && pairs < page, "logs line, then pairs line, then the page link");
});

test("m13: a clean repo still learns the next wave", () => {
  const r = scan(repo({ "src/app.py": "print('no model here')\n" }));
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes("Next shutdowns you do not pin:"), r.stdout);
  const line = r.stdout.split("\n").find((l) => l.startsWith("  2027-01-14  "));
  assert.ok(line, r.stdout);
  assert.match(line, /^ {2}2027-01-14 {2}OpenAI gpt-4o-mini, /);
  assert.ok(line.includes("-> openai/gpt-6-luna"));
  assert.ok(line.endsWith(`${PAGE}?utm_source=scan&utm_campaign=openai-2027-01-14`));
});

test("m13: the README names the 2027-01-14 wave and links its page", () => {
  const md = readFileSync(here("../README.md"), "utf8");
  assert.ok(md.includes("2027-01-14"));
  // M15 (CHE-632): a README link a crawler follows is the clean canonical, no query string.
  assert.ok(md.includes(`${PAGE}\n`), "deadline page linked with its canonical URL");
  for (const id of ["gpt-4o-mini", "gpt-4o", "gpt-4.1", "gpt-4.1-mini"]) assert.ok(md.includes(`(https://clearbar.grain64.com/switch/${id}/)`), `switch page ${id} linked`);
  assert.ok(md.indexOf("gpt-4o-mini") < md.indexOf("gpt-4.1"), "gpt-4o-mini named first");
});
