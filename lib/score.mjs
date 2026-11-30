// Validators and scorers. A validator failure (empty output, label outside the set, JSON that
// does not parse) is retried; a valid-but-wrong answer is not, because production code cannot
// know it is wrong.

export function normLabel(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/** Classification: pull one label from the model output. Returns {ok, value|reason}. */
export function validateLabel(output, labelSet) {
  if (typeof output !== "string" || output.trim() === "") return { ok: false, reason: "empty output" };
  const map = new Map(labelSet.map((l) => [normLabel(l), l]));
  // take the first non-empty line, drop quotes/backticks/trailing punctuation
  const first = output.trim().split(/\r?\n/).find((l) => l.trim() !== "") || "";
  const cleaned = first.replace(/^(label|answer|intent)\s*[:=-]\s*/i, "").replace(/[`"'*]/g, "").trim();
  const hit = map.get(normLabel(cleaned));
  if (hit) return { ok: true, value: hit };
  return { ok: false, reason: "label outside the set: " + cleaned.slice(0, 60) };
}

export function scoreExact(value, expected) {
  return normLabel(value) === normLabel(expected);
}

export function parseJsonLoose(text) {
  if (typeof text !== "string" || text.trim() === "") return { ok: false, reason: "empty output" };
  let t = text.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const a = t.indexOf("{");
  const z = t.lastIndexOf("}");
  if (a === -1 || z <= a) return { ok: false, reason: "no JSON object in output" };
  try {
    const v = JSON.parse(t.slice(a, z + 1));
    if (v === null || typeof v !== "object" || Array.isArray(v)) return { ok: false, reason: "JSON is not an object" };
    return { ok: true, value: v };
  } catch (e) {
    return { ok: false, reason: "JSON parse error" };
  }
}

function normStr(s) {
  return s.trim().replace(/\s+/g, " ");
}

const FREE_TEXT_MIN = 40;

function tokens(s) {
  return String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/** Token F1 between two strings (bag of words). Used only for free-text fields. */
export function tokenF1(a, b) {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const cnt = new Map();
  for (const t of tb) cnt.set(t, (cnt.get(t) || 0) + 1);
  let hit = 0;
  for (const t of ta) if ((cnt.get(t) || 0) > 0) { hit++; cnt.set(t, cnt.get(t) - 1); }
  if (hit === 0) return 0;
  const p = hit / ta.length, r = hit / tb.length;
  return (2 * p * r) / (p + r);
}

/**
 * Keep only the expected values the document actually states, so a model is never marked wrong for
 * not inventing an id or an email that is not in the text. Free text (>= 40 chars) and null leaves
 * are handled by jsonEqual; short strings and numbers are kept only if they appear in the text.
 */
export function groundExpected(exp, text) {
  const hay = String(text).toLowerCase().replace(/\s+/g, " ").replace(/(\d),(\d)/g, "$1$2");
  const walk = (v) => {
    if (v === null || v === undefined) return undefined;
    if (typeof v === "string") {
      if (v.length >= FREE_TEXT_MIN) return v;
      return hay.includes(v.toLowerCase().replace(/\s+/g, " ")) ? v : undefined;
    }
    if (typeof v === "number") return hay.includes(String(v)) ? v : undefined;
    if (typeof v === "boolean") return v;
    if (Array.isArray(v)) return v.map((e) => { const w = walk(e); return w === undefined ? {} : w; });
    if (typeof v === "object") {
      const o = {};
      for (const [k, x] of Object.entries(v)) { const w = walk(x); if (w !== undefined) o[k] = w; }
      return o;
    }
    return undefined;
  };
  return walk(exp);
}

/** Lenient on extra keys, strict on every expected value. null and missing are the same. */
export function jsonEqual(got, exp) {
  if (exp === null || exp === undefined) return got === null || got === undefined;
  if (typeof exp === "string") {
    if (typeof got !== "string") return false;
    if (normStr(got).toLowerCase() === normStr(exp).toLowerCase()) return true;
    return exp.length >= FREE_TEXT_MIN && tokenF1(got, exp) >= 0.7;
  }
  if (typeof exp === "number") return typeof got === "number" && Math.abs(got - exp) < 1e-9;
  if (typeof exp === "boolean") return got === exp;
  if (Array.isArray(exp)) {
    return Array.isArray(got) && got.length === exp.length && exp.every((e, i) => jsonEqual(got[i], e));
  }
  if (typeof exp === "object") {
    if (got === null || typeof got !== "object" || Array.isArray(got)) return false;
    return Object.keys(exp).every((k) => jsonEqual(got[k], exp[k]));
  }
  return false;
}

/** Returns {pass, fields:{total, matched}, wrong:[keys]} */
export function scoreJsonFields(value, expected) {
  const keys = Object.keys(expected);
  const wrong = keys.filter((k) => !jsonEqual(value[k], expected[k]));
  return { pass: wrong.length === 0, total: keys.length, matched: keys.length - wrong.length, wrong };
}

/**
 * Tool call: the reply is one JSON object {name, arguments}. Passes when the tool name is the
 * expected one, every expected argument matches (numbers exactly, strings ignoring case and
 * spacing) and no argument outside the tool's declared parameters is sent. `arguments` may be an
 * object or a JSON string, as both are accepted by the common tool-call APIs.
 */
export function scoreToolCall(value, expected, tools) {
  let args = value.arguments;
  if (typeof args === "string") {
    try { args = JSON.parse(args); } catch { return { pass: false, wrong: ["arguments is not valid JSON"] }; }
  }
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) return { pass: false, wrong: ["arguments is not an object"] };
  const wrong = [];
  if (value.name !== expected.name) wrong.push("tool " + String(value.name).slice(0, 40));
  for (const k of Object.keys(expected.arguments)) if (!jsonEqual(args[k], expected.arguments[k])) wrong.push(k);
  const tool = (tools || []).find((t) => t.name === expected.name);
  const props = (tool && tool.parameters && tool.parameters.properties) || null;
  if (props) for (const k of Object.keys(args)) if (!(k in props) && args[k] !== null) wrong.push("unknown argument " + k);
  return { pass: wrong.length === 0, wrong };
}

// ---- failure kinds -------------------------------------------------------------------------------
// Every failed cell gets ONE kind so a reader can tell a real miss (wrong function, missing argument) from the
// scorer's strict rule meeting a label that is only one of several good answers (wording, number format).
export const FAILURE_KINDS = {
  wrong_function: "Wrong function",
  missing_argument: "Missing argument",
  extra_argument: "Extra argument",
  number_format: "Number written differently (0.2 vs 20)",
  wording: "Wording differs from the label",
  different_value: "Different value",
  empty_reply: "Empty reply",
  unusable_reply: "Reply is not a usable answer",
  wrong_answer: "Wrong answer",
};
const KIND_ORDER = ["wrong_function", "missing_argument", "extra_argument", "number_format", "different_value", "wording"];

const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

function leafKind(got, exp) {
  if (got === undefined || got === null) return exp === null || exp === undefined ? null : "missing_argument";
  if (typeof exp === "number") {
    if (typeof got !== "number") return "different_value";
    if (exp !== 0 && got !== 0) {
      const ratio = got / exp;
      for (const f of [100, 0.01, 1000, 0.001]) if (Math.abs(ratio - f) < 1e-9 * Math.max(1, f)) return "number_format";
    }
    return "different_value";
  }
  if (typeof exp === "string") {
    if (typeof got !== "string") return "different_value";
    const a = squash(got), b = squash(exp);
    if (!a || !b) return "different_value";
    return a.includes(b) || b.includes(a) ? "wording" : "different_value";
  }
  if (Array.isArray(exp)) {
    if (!Array.isArray(got) || got.length !== exp.length) return "different_value";
    const ks = exp.map((e, i) => (jsonEqual(got[i], e) ? null : leafKind(got[i], e))).filter(Boolean);
    return worst(ks);
  }
  if (exp && typeof exp === "object") {
    if (!got || typeof got !== "object" || Array.isArray(got)) return "different_value";
    return worst(Object.keys(exp).map((k) => (jsonEqual(got[k], exp[k]) ? null : leafKind(got[k], exp[k]))).filter(Boolean));
  }
  return "different_value";
}
function worst(kinds) {
  return KIND_ORDER.find((k) => kinds.includes(k)) || kinds[0] || null;
}

/** The kind of a tool call that did not pass (value = the parsed reply). Call only when scoreToolCall said pass:false. */
export function classifyToolCall(value, expected, tools) {
  if (!value || value.name !== expected.name) return "wrong_function";
  let args = value.arguments;
  if (typeof args === "string") { try { args = JSON.parse(args); } catch { return "unusable_reply"; } }
  if (args === undefined || args === null) args = {};
  if (typeof args !== "object" || Array.isArray(args)) return "unusable_reply";
  const kinds = [];
  for (const k of Object.keys(expected.arguments)) if (!jsonEqual(args[k], expected.arguments[k])) kinds.push(leafKind(args[k], expected.arguments[k]));
  const tool = (tools || []).find((t) => t.name === expected.name);
  const props = (tool && tool.parameters && tool.parameters.properties) || null;
  if (props) for (const k of Object.keys(args)) if (!(k in props) && args[k] !== null) kinds.push("extra_argument");
  return worst(kinds.filter(Boolean)) || "different_value";
}

/** Kind of any failed cell: outcome + the stored output (+ row for tool calls). */
export function failureKind(task, cell, row) {
  if (task === "summarisation") {
    if (cell.outcome === "wrong") return "judge_failed";
    if (cell.outcome === "unjudged") return "unjudged";
    if (cell.outcome === "error") return "unusable_reply";
    return String(cell.output || "").trim() === "" ? "empty_reply" : "over_length";
  }
  if (cell.outcome === "invalid" || cell.outcome === "error") {
    return cell.outcome === "error" || String(cell.output || "").trim() !== "" ? "unusable_reply" : "empty_reply";
  }
  if (task === "tool-call") {
    const p = parseJsonLoose(cell.output);
    if (!p.ok) return "unusable_reply";
    let tools = [];
    try { tools = JSON.parse(row.input).tools; } catch { /* no tools */ }
    return classifyToolCall(p.value, row.expected, tools);
  }
  return "wrong_answer";
}

// ---- asserts for the buyer's own rows (task "match") ---------------------------------------------
// A row carries `asserts` (imported from a promptfoo tests file) or just `expected`, which means one
// `equals`. An empty reply, or a reply that is not JSON when the row asks for JSON, is a validator
// failure (retried, like a label outside the set); any other miss is a wrong answer (final).
export const ASSERT_TYPES = ["equals", "contains", "icontains", "is-json", "not-equals", "not-contains", "not-icontains"];

/** equals on text ignores case, spacing, wrapping quotes or backticks and one trailing full stop. */
export function looseText(s) {
  let t = String(s == null ? "" : s).trim();
  const fence = t.match(/^```[a-z]*\s*([\s\S]*?)```$/i);
  if (fence) t = fence[1].trim();
  t = t.replace(/^["'`*]+|["'`*]+$/g, "").trim().replace(/\.$/, "");
  return t.replace(/\s+/g, " ").toLowerCase();
}

function strictJson(text) {
  let t = String(text).trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  if (fence) t = fence[1].trim();
  try { return { ok: true, value: JSON.parse(t) }; } catch { return { ok: false }; }
}

function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEq(a[k], b[k]));
}

export function rowAsserts(row) {
  if (Array.isArray(row.asserts) && row.asserts.length) return row.asserts;
  return [{ type: "equals", value: row.expected }];
}

/** Returns {valid, pass, reason}. Throws on an assert type it does not know (the importer refuses those first). */
export function checkAsserts(output, row) {
  if (typeof output !== "string" || output.trim() === "") return { valid: false, pass: false, reason: "empty output" };
  const asserts = rowAsserts(row);
  for (const a of asserts) {
    if (!ASSERT_TYPES.includes(a.type)) throw new Error("unsupported assert type: " + a.type);
    if (a.type === "is-json" && !strictJson(output).ok) return { valid: false, pass: false, reason: "reply is not valid JSON" };
  }
  for (const a of asserts) {
    const neg = a.type.startsWith("not-");
    const base = neg ? a.type.slice(4) : a.type;
    let ok;
    if (base === "is-json") ok = true;
    else if (base === "equals") {
      if (a.value !== null && typeof a.value === "object") {
        const j = strictJson(output);
        ok = j.ok && deepEq(j.value, a.value);
      } else ok = looseText(output) === looseText(a.value);
    } else if (base === "contains") ok = output.includes(String(a.value));
    else ok = output.toLowerCase().includes(String(a.value).toLowerCase());
    if (neg) ok = !ok;
    if (!ok) {
      const shown = typeof a.value === "string" ? a.value : JSON.stringify(a.value);
      return { valid: true, pass: false, reason: a.type + " " + String(shown).slice(0, 80) + " failed" };
    }
  }
  return { valid: true, pass: true, reason: "" };
}
