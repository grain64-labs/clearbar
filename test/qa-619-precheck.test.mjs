// QA CHE-619 (independent probe of CHE-618 item 1): the precheck on pushes built by hand, no Action steps, no key, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { precheck } from "../src/precheck.mjs";

const A = "openai/gpt-6.1-sol", B = "anthropic/claude-haiku-5.5", C = "openai/gpt-6-luna";
const git = (cwd, ...a) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });
const trailer = (f, t) => `Switch\n\nClearbar-Switch: ${f} -> ${t}`;
function repo() {
  const d = mkdtempSync(join(tmpdir(), "qa619-"));
  git(d, "init", "-q", "-b", "main");
  mkdirSync(join(d, "config")); mkdirSync(join(d, "evals"));
  writeFileSync(join(d, "config/llm.yaml"), `a:\n  model: ${A}\nb:\n  note: hi\n`);
  writeFileSync(join(d, "evals/rows.csv"), "input,expected\nx,y\n");
  git(d, "add", "-A"); git(d, "commit", "-qm", "init");
  return { d, before: git(d, "rev-parse", "HEAD").stdout.trim() };
}
function push({ edit = [], rows = false, commits = [], baseline = "" }) {
  const { d, before } = repo();
  const f = join(d, "config/llm.yaml");
  for (const [from, to] of edit) writeFileSync(f, readFileSync(f, "utf8").replace(from, to));
  if (rows) writeFileSync(join(d, "evals/rows.csv"), "input,expected\nx,z\n");
  git(d, "commit", "-qam", "change");
  const after = git(d, "rev-parse", "HEAD").stdout.trim();
  const ev = join(mkdtempSync(join(tmpdir(), "qa619-ev-")), "event.json");
  writeFileSync(ev, JSON.stringify({ before, after, commits }));
  return precheck({ baseline, repo: d, out: join(d, ".out"), exclude: "evals/rows.csv" }, { env: { GITHUB_EVENT_NAME: "push", GITHUB_EVENT_PATH: ev, GITHUB_SHA: after }, cwd: d, out: () => {} });
}

test("QA CHE-619: a switch in a squash commit whose body came from the PR text (CRLF, HTML comment) is skipped", () => {
  const r = push({ edit: [[A, B]], commits: [{ message: `Switch (#7)\r\n\r\ntext\r\n\r\n<!-- Clearbar-Switch: ${A} -> ${B} -->\r\n` }] });
  assert.equal(r.go, false);
  assert.match(r.summary, /this push is the Clearbar switch you merged/);
});
test("QA CHE-619: the trailer does not excuse a hand edit to a third id, a variant edit or a rows edit in the same push", () => {
  assert.equal(push({ edit: [[A, C]], commits: [{ message: trailer(A, B) }] }).go, true);
  assert.equal(push({ edit: [[A, B]], rows: true, commits: [{ message: trailer(A, B) }] }).go, true);
});
test("QA CHE-619: a push with no trailer anywhere (a squash that used the PR title only) runs: the documented limit", () => {
  assert.equal(push({ edit: [[A, B]], commits: [{ message: "Switch gpt to haiku (#7)" }] }).go, true);
});
