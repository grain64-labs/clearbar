// Each importer on the awkward cases real files have.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCsv, loadData, applyPrompt, fromPromptfoo, InputError } from "../src/importers.mjs";
import { parseYaml, YamlError } from "../src/yaml.mjs";

const tmp = mkdtempSync(join(tmpdir(), "cb-imp-"));
const file = (name, text) => { const p = join(tmp, name); writeFileSync(p, text); return p; };

test("CSV: quotes, doubled quotes, newlines inside quotes, CRLF, BOM", () => {
  const rows = parseCsv('﻿input,expected\r\n"Hello, world","a ""quoted"" b"\r\n"two\nlines",x\r\n');
  assert.deepEqual(rows, [
    { input: "Hello, world", expected: 'a "quoted" b' },
    { input: "two\nlines", expected: "x" },
  ]);
  assert.throws(() => parseCsv('input,expected\n"open,x\n'), InputError);
  assert.throws(() => parseCsv("input,expected\na,b,c\n"), /3 fields, the header has 2/);
});

test("CSV file: column names and the plain prompt as system prompt", () => {
  const d = loadData(file("a.csv", "question,label\nIs it red?,yes\nIs it blue?,no\n"), "Answer yes or no.\n");
  assert.equal(d.format, "csv");
  assert.equal(d.system_prompt, "Answer yes or no.");
  assert.deepEqual(d.rows.map((r) => [r.id, r.input, r.expected]), [["r1", "Is it red?", "yes"], ["r2", "Is it blue?", "no"]]);
});

test("JSONL: ids, asserts, blank lines, bad line named", () => {
  const d = loadData(file("a.jsonl", '{"id":"a","input":"x","expected":"1"}\n\n{"id":"b","input":"y","assert":[{"type":"contains","value":"2"}]}\n'), "p");
  assert.equal(d.format, "jsonl");
  assert.equal(d.rows[1].id, "b");
  assert.deepEqual(d.rows[1].asserts, [{ type: "contains", value: "2" }]);
  assert.equal(d.rows[1].expected, null);
  assert.throws(() => loadData(file("bad.jsonl", '{"input":"x","expected":"1"}\n{oops\n'), "p"), /JSONL line 2: not valid JSON/);
});

test("YAML: block scalars, flow collections, quoted strings, comments", () => {
  const doc = parseYaml([
    "# promptfoo",
    "tests:",
    "  - description: first",
    "    vars:",
    "      text: |",
    "        line one",
    "        line two",
    "      tags: [a, 'b c', \"d\"]",
    "    assert:",
    "      - { type: icontains, value: \"Yes\" }",
    "  - vars: {text: 'it''s'}",
    "    assert:",
    "      - type: is-json",
  ].join("\n"));
  assert.equal(doc.tests[0].vars.text, "line one\nline two\n");
  assert.deepEqual(doc.tests[0].vars.tags, ["a", "b c", "d"]);
  assert.deepEqual(doc.tests[0].assert, [{ type: "icontains", value: "Yes" }]);
  assert.equal(doc.tests[1].vars.text, "it's");
  assert.throws(() => parseYaml("a: &x 1\nb: *x\n"), YamlError);
});

test("promptfoo: templated prompt, defaultTest asserts, unsupported assert, missing var", () => {
  const recs = fromPromptfoo({ defaultTest: { assert: [{ type: "is-json" }] }, tests: [{ vars: { q: "hi" }, assert: [{ type: "contains", value: "ok" }] }] });
  const { rows, system_prompt } = applyPrompt(recs, "Reply in JSON to: {{q}}");
  assert.equal(system_prompt, "");
  assert.equal(rows[0].input, "Reply in JSON to: hi");
  assert.deepEqual(rows[0].asserts, [{ type: "is-json" }, { type: "contains", value: "ok" }]);
  assert.throws(() => fromPromptfoo({ tests: [{ vars: {}, assert: [{ type: "llm-rubric", value: "x" }] }] }), /llm-rubric" is not supported/);
  assert.throws(() => applyPrompt(recs, "{{missing}}"), /the prompt uses \{\{missing\}\} but the row has no missing/);
  assert.throws(() => fromPromptfoo({ tests: "file://tests.csv" }), /pass that file to --data/);
});

test("promptfoo JSON file and an unknown extension", () => {
  const d = loadData(file("t.json", JSON.stringify([{ vars: { x: "a" }, assert: [{ type: "equals", value: "A" }] }])), "Upper-case: {{x}}");
  assert.equal(d.format, "promptfoo");
  assert.equal(d.rows[0].input, "Upper-case: a");
  assert.throws(() => loadData(file("t.txt", "hello"), "p"), /use a \.csv, \.jsonl/);
});
