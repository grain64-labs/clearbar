// Reads the buyer's rows: CSV, JSONL, or a promptfoo tests file (YAML or JSON), and applies their prompt.
// Every row comes out as { id, input, expected, asserts? } where input is the exact user message sent.
import { readFileSync } from "node:fs";
import { extname, basename } from "node:path";
import { parseYaml } from "./yaml.mjs";
import { ASSERT_TYPES } from "../lib/score.mjs";

export class InputError extends Error {}

const INPUT_COLS = ["input", "prompt", "question", "text"];
const EXPECTED_COLS = ["expected", "__expected", "output", "answer", "label", "ideal"];

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes, CRLF, a BOM. */
export function parseCsv(text) {
  const s = String(text).replace(/^﻿/, "");
  const rows = [];
  let row = [], field = "", q = false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (q) {
      if (c === '"') { if (s[k + 1] === '"') { field += '"'; k++; } else q = false; }
      else field += c;
    } else if (c === '"' && field === "") q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[k + 1] === "\n") k++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (q) throw new InputError("CSV: a quoted field is never closed");
  row.push(field);
  if (row.length > 1 || row[0] !== "") rows.push(row);
  if (rows.length < 2) throw new InputError("CSV: needs a header row and at least one data row");
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r, i) => {
    if (r.length !== head.length) throw new InputError(`CSV row ${i + 2}: ${r.length} fields, the header has ${head.length}`);
    return Object.fromEntries(head.map((h, j) => [h, r[j]]));
  });
}

const pick = (o, names) => names.find((n) => Object.prototype.hasOwnProperty.call(o, n));

function fromRecords(recs, where) {
  return recs.map((o, i) => {
    if (o === null || typeof o !== "object" || Array.isArray(o)) throw new InputError(`${where} ${i + 1}: not an object`);
    const ik = pick(o, INPUT_COLS), ek = pick(o, EXPECTED_COLS);
    const vars = { ...(o.vars && typeof o.vars === "object" ? o.vars : {}) };
    for (const [k, v] of Object.entries(o)) if (!["id", "vars", "asserts", "assert", ek].includes(k)) vars[k] = v;
    const asserts = o.asserts || o.assert;
    return {
      id: String(o.id ?? "r" + (i + 1)),
      input: ik ? o[ik] : undefined,
      vars,
      expected: ek ? o[ek] : undefined,
      ...(asserts ? { asserts: normAsserts(asserts, `${where} ${i + 1}`) } : {}),
    };
  });
}

function normAsserts(list, where) {
  if (!Array.isArray(list)) throw new InputError(`${where}: assert must be a list`);
  return list.map((a) => {
    if (!a || typeof a.type !== "string") throw new InputError(`${where}: every assert needs a type`);
    if (!ASSERT_TYPES.includes(a.type)) {
      throw new InputError(`${where}: assert type "${a.type}" is not supported. Clearbar reads ${ASSERT_TYPES.join(", ")}; drop or change the others, or score that test in promptfoo.`);
    }
    if (a.type !== "is-json" && a.type !== "not-is-json" && a.value === undefined) throw new InputError(`${where}: ${a.type} needs a value`);
    return a.type === "is-json" ? { type: "is-json" } : { type: a.type, value: a.value };
  });
}

/** promptfoo: a list of tests, or a config object with `tests:` (and optional `defaultTest.assert`). */
export function fromPromptfoo(doc) {
  let tests = doc, defaults = [];
  if (doc && !Array.isArray(doc) && typeof doc === "object") {
    if (typeof doc.tests === "string") throw new InputError(`promptfoo: tests points to another file (${doc.tests}); pass that file to --data instead`);
    tests = doc.tests;
    defaults = (doc.defaultTest && doc.defaultTest.assert) || [];
  }
  if (!Array.isArray(tests)) throw new InputError("promptfoo: no list of tests found (expected a list, or a `tests:` key)");
  return tests.map((t, i) => {
    const where = "test " + (i + 1) + (t && t.description ? ` (${t.description})` : "");
    const asserts = normAsserts([...defaults, ...((t && t.assert) || [])], where);
    if (!asserts.length) throw new InputError(`${where}: no assert, so nothing to score`);
    return { id: "t" + (i + 1), input: undefined, vars: { ...((t && t.vars) || {}) }, expected: undefined, asserts };
  });
}

const TEMPLATE_VAR = /\{\{\s*([A-Za-z_][\w.]*)\s*\}\}/g;

/** Turns records + the buyer's prompt into engine rows and the system prompt. */
export function applyPrompt(records, prompt) {
  const p = String(prompt ?? "");
  if (/\{%|\{\{[^}]*\|/.test(p)) throw new InputError("prompt: template tags ({% %}) and filters ({{ x | f }}) are not supported; use plain {{name}} placeholders");
  const templated = TEMPLATE_VAR.test(p);
  TEMPLATE_VAR.lastIndex = 0;
  const rows = records.map((r, i) => {
    let input;
    if (templated) {
      const vars = { ...r.vars, ...(r.input !== undefined ? { input: r.input } : {}) };
      input = p.replace(TEMPLATE_VAR, (_, name) => {
        const v = name.split(".").reduce((o, k) => (o == null ? undefined : o[k]), vars);
        if (v === undefined) throw new InputError(`row ${r.id}: the prompt uses {{${name}}} but the row has no ${name}`);
        return typeof v === "string" ? v : JSON.stringify(v);
      });
    } else {
      if (r.input !== undefined) input = r.input;
      else {
        const names = Object.keys(r.vars);
        if (names.length !== 1) throw new InputError(`row ${r.id}: no input column, and the prompt has no {{placeholders}} to fill from ${names.join(", ") || "the row"}`);
        input = r.vars[names[0]];
      }
      input = typeof input === "string" ? input : JSON.stringify(input);
    }
    if (input === "") throw new InputError(`row ${r.id}: the input is empty`);
    const hasExpected = r.expected !== undefined && r.expected !== null && r.expected !== "";
    if (!hasExpected && !r.asserts) throw new InputError(`row ${i + 1} (${r.id}): no expected answer and no assert`);
    return { id: r.id, input, expected: hasExpected ? r.expected : null, ...(r.asserts ? { asserts: r.asserts } : {}) };
  });
  const ids = new Set();
  for (const r of rows) { if (ids.has(r.id)) throw new InputError(`two rows share the id ${r.id}`); ids.add(r.id); }
  return { rows, system_prompt: templated ? "" : p.trim() };
}

export function detectFormat(file, text) {
  const ext = extname(file).toLowerCase();
  if (ext === ".csv") return "csv";
  if (ext === ".jsonl" || ext === ".ndjson") return "jsonl";
  if (ext === ".yaml" || ext === ".yml") return "promptfoo";
  if (ext === ".json") return "promptfoo";
  const t = text.trimStart();
  if (t.startsWith("{") && t.split("\n").filter((l) => l.trim()).every((l) => l.trim().startsWith("{"))) return "jsonl";
  throw new InputError(`--data ${basename(file)}: use a .csv, .jsonl, or a promptfoo tests file (.yaml, .yml, .json)`);
}

export function loadData(file, prompt) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { throw new InputError(`--data: cannot read ${file}`); }
  const fmt = detectFormat(file, text);
  let recs;
  if (fmt === "csv") recs = fromRecords(parseCsv(text), "CSV row");
  else if (fmt === "jsonl") {
    recs = fromRecords(text.split(/\r?\n/).filter((l) => l.trim()).map((l, i) => {
      try { return JSON.parse(l); } catch { throw new InputError(`JSONL line ${i + 1}: not valid JSON`); }
    }), "JSONL line");
  } else {
    let doc;
    try { doc = extname(file).toLowerCase() === ".json" ? JSON.parse(text) : parseYaml(text); } catch (e) { throw new InputError("promptfoo file: " + e.message); }
    recs = fromPromptfoo(doc);
  }
  if (!recs.length) throw new InputError("--data: no rows");
  return { format: fmt, ...applyPrompt(recs, prompt) };
}
