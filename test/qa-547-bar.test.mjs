// CHE-547 finding 4: on a narrow screen the helper text of the decision bar sits in the page, not in the bar.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BIN = resolve(dirname(fileURLToPath(import.meta.url)), "../bin/clearbar.mjs");

test("agreement report: the bar's helper text is hidden in the bar under 640px and copied above the rows", () => {
  const dir = mkdtempSync(join(tmpdir(), "cb-547-bar-"));
  const r = spawnSync(process.execPath, [BIN, "run", "--logs", "--example", "--fake"], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, CLEARBAR_FAKE_OFFLINE: "1" }, encoding: "utf8", timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /spend cap \$\d/);
  const html = readFileSync(join(dir, "clearbar-report.html"), "utf8");
  assert.match(html, /@media \(max-width:640px\)\{[^`]*\.bar \.barhelp\{display:none\}\.barhelp-page\{display:block\}/);
  assert.match(html, /<span class="barhelp"><br><span class="meta">Your browser saves it to your downloads folder/);
  assert.match(html, /hp\.className="meta barhelp-page"/);
});
