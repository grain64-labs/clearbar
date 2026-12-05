// A small YAML reader for promptfoo tests files: block maps and sequences, plain, quoted and block (| >)
// scalars, flow [..] and {..} collections, comments. Anchors, aliases, tags and multi-line plain scalars
// are refused with the line number rather than read wrongly. No dependencies.

export class YamlError extends Error {}

export function parseYaml(text) {
  const raw = String(text).replace(/^﻿/, "").replace(/\t/g, "  ").split(/\r?\n/);
  const lines = raw.map((s) => s.replace(/\s+$/, ""));
  const p = { lines, i: 0 };
  skipBlank(p);
  if (p.i < lines.length && /^---(\s|$)/.test(lines[p.i])) { p.i++; skipBlank(p); }
  if (p.i >= lines.length) return null;
  const v = parseNode(p, indentOf(lines[p.i]));
  skipBlank(p);
  if (p.i < lines.length && !/^(---|\.\.\.)(\s|$)/.test(lines[p.i])) fail(p, "unexpected indentation");
  return v;
}

const indentOf = (s) => s.length - s.trimStart().length;
const isBlank = (s) => s.trim() === "" || s.trimStart().startsWith("#");
function skipBlank(p) { while (p.i < p.lines.length && isBlank(p.lines[p.i])) p.i++; }
function fail(p, msg) { throw new YamlError("YAML line " + (p.i + 1) + ": " + msg); }

function parseNode(p, ind) {
  skipBlank(p);
  const line = p.lines[p.i];
  const t = line.trimStart();
  if (t === "-" || t.startsWith("- ")) return parseSeq(p, indentOf(line));
  if (keyMatch(t)) return parseMap(p, indentOf(line));
  p.i++;
  return scalar(p, t);
}

function keyMatch(t) {
  return t.match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#\[\]{}&*!|>,-][^:#]*?|-[^\s:#][^:#]*?):(?:\s+(.*))?$/);
}

function parseSeq(p, ind) {
  const out = [];
  for (;;) {
    skipBlank(p);
    if (p.i >= p.lines.length) break;
    const line = p.lines[p.i];
    const t = line.trimStart();
    if (indentOf(line) !== ind || !(t === "-" || t.startsWith("- "))) {
      if (indentOf(line) > ind) fail(p, "unexpected indentation in a list");
      break;
    }
    const rest = t === "-" ? "" : t.slice(2).trimStart();
    const restInd = ind + (t.length - rest.length);
    if (rest === "" ) {
      p.i++;
      skipBlank(p);
      if (p.i < p.lines.length && indentOf(p.lines[p.i]) > ind) out.push(parseNode(p, indentOf(p.lines[p.i])));
      else out.push(null);
    } else if (rest.startsWith("- ") || rest === "-" || keyMatch(rest)) {
      // "- key: v" / "- - x": the item is a block node starting at the column after the dash
      p.lines[p.i] = " ".repeat(restInd) + rest;
      out.push(parseNode(p, restInd));
    } else if (/^[|>]/.test(rest)) {
      p.i++;
      out.push(blockScalar(p, rest, ind));
    } else {
      p.i++;
      out.push(scalar(p, rest));
    }
  }
  return out;
}

function parseMap(p, ind) {
  const out = {};
  for (;;) {
    skipBlank(p);
    if (p.i >= p.lines.length) break;
    const line = p.lines[p.i];
    if (indentOf(line) !== ind) {
      if (indentOf(line) > ind) fail(p, "unexpected indentation (a multi-line plain value? quote it or use |)");
      break;
    }
    const t = line.trimStart();
    const m = keyMatch(t);
    if (!m) { if (t.startsWith("- ")) break; fail(p, "expected `key: value`"); }
    let key = m[1].trim();
    if (key.startsWith('"')) key = JSON.parse(key);
    else if (key.startsWith("'")) key = key.slice(1, -1).replace(/''/g, "'");
    const rest = stripComment(m[2] || "");
    if (key === "<<") fail(p, "merge keys (<<) are not supported");
    if (rest === "") {
      p.i++;
      skipBlank(p);
      if (p.i < p.lines.length) {
        const nl = p.lines[p.i], ni = indentOf(nl), nt = nl.trimStart();
        if (ni > ind) out[key] = parseNode(p, ni);
        else if (ni === ind && (nt === "-" || nt.startsWith("- "))) out[key] = parseSeq(p, ind);
        else out[key] = null;
      } else out[key] = null;
    } else if (/^[|>][-+0-9]*$/.test(rest)) {
      p.i++;
      out[key] = blockScalar(p, rest, ind);
    } else {
      p.i++;
      out[key] = scalar(p, rest);
    }
  }
  return out;
}

function stripComment(s) {
  s = s.trim();
  // A quoted value may carry a comment after its closing quote: `cron: "0 6 1 * *" # monthly`.
  if (s.startsWith('"') || s.startsWith("'")) {
    const q = s[0];
    let k = 1;
    while (k < s.length) {
      if (q === '"' && s[k] === "\\") { k += 2; continue; }
      if (s[k] === q) { if (q === "'" && s[k + 1] === "'") { k += 2; continue; } break; }
      k++;
    }
    const rest = s.slice(k + 1);
    return k < s.length && /^\s+#/.test(rest) ? s.slice(0, k + 1) : s;
  }
  if (s.startsWith("[") || s.startsWith("{")) return s;
  const k = s.search(/\s#/);
  return k === -1 ? s : s.slice(0, k).trim();
}

function blockScalar(p, header, parentInd) {
  const style = header[0];
  const chomp = header.includes("-") ? "strip" : header.includes("+") ? "keep" : "clip";
  const body = [];
  let blockInd = null;
  while (p.i < p.lines.length) {
    const l = p.lines[p.i];
    if (l.trim() === "") { body.push(""); p.i++; continue; }
    const li = indentOf(l);
    if (li <= parentInd) break;
    if (blockInd === null) blockInd = li;
    if (li < blockInd) break;
    body.push(l.slice(blockInd));
    p.i++;
  }
  let trailing = 0;
  while (body.length && body[body.length - 1] === "") { body.pop(); trailing++; }
  let s;
  if (style === "|") s = body.join("\n");
  else s = body.reduce((acc, l, k) => (k === 0 ? l : l === "" ? acc + "\n" : acc.endsWith("\n") ? acc + l : acc + " " + l), "");
  if (chomp === "strip") return s;
  if (chomp === "keep") return s + "\n".repeat(trailing + 1);
  return s === "" ? "" : s + "\n";
}

function scalar(p, t) {
  t = stripComment(t);
  if (/^[&*!]/.test(t)) fail(p, "anchors, aliases and tags are not supported");
  if (t.startsWith('"')) {
    if (!/"$/.test(t) || t.length < 2) fail(p, "a double-quoted value must end on the same line");
    try { return JSON.parse(t.replace(/\\'/g, "'")); } catch { fail(p, "bad double-quoted value"); }
  }
  if (t.startsWith("'")) {
    if (!t.endsWith("'") || t.length < 2) fail(p, "a single-quoted value must end on the same line");
    return t.slice(1, -1).replace(/''/g, "'");
  }
  if (t.startsWith("[") || t.startsWith("{")) {
    const f = { s: t, k: 0 };
    const v = flow(p, f);
    const after = f.s.slice(f.k);
    if (after.trim() !== "" && !/^\s+#/.test(after)) fail(p, "text after a flow collection");
    return v;
  }
  return plain(t);
}

function plain(t) {
  if (t === "" || t === "~" || t === "null" || t === "Null" || t === "NULL") return null;
  if (/^(true|True|TRUE)$/.test(t)) return true;
  if (/^(false|False|FALSE)$/.test(t)) return false;
  if (/^[-+]?(\d+|\d*\.\d+|\d+\.\d*)([eE][-+]?\d+)?$/.test(t)) return Number(t);
  return t;
}

function flow(p, f) {
  const ws = () => { while (f.k < f.s.length && /\s/.test(f.s[f.k])) f.k++; };
  ws();
  const c = f.s[f.k];
  if (c === "[" || c === "{") {
    const close = c === "[" ? "]" : "}";
    f.k++;
    const arr = [], obj = {};
    for (;;) {
      ws();
      if (f.s[f.k] === close) { f.k++; break; }
      if (f.k >= f.s.length) fail(p, "unclosed flow collection");
      if (c === "[") arr.push(flow(p, f));
      else {
        const key = flowScalar(p, f, true);
        ws();
        if (f.s[f.k] !== ":") fail(p, "expected : in a flow map");
        f.k++;
        obj[String(key)] = flow(p, f);
      }
      ws();
      if (f.s[f.k] === ",") f.k++;
    }
    return c === "[" ? arr : obj;
  }
  return flowScalar(p, f, false);
}

function flowScalar(p, f, isKey) {
  while (f.k < f.s.length && /\s/.test(f.s[f.k])) f.k++;
  const c = f.s[f.k];
  if (c === '"') {
    let j = f.k + 1;
    while (j < f.s.length && f.s[j] !== '"') j += f.s[j] === "\\" ? 2 : 1;
    const v = JSON.parse(f.s.slice(f.k, j + 1));
    f.k = j + 1;
    return v;
  }
  if (c === "'") {
    let j = f.k + 1;
    while (j < f.s.length && !(f.s[j] === "'" && f.s[j + 1] !== "'")) j += f.s[j] === "'" ? 2 : 1;
    const v = f.s.slice(f.k + 1, j).replace(/''/g, "'");
    f.k = j + 1;
    return v;
  }
  if (c === "[" || c === "{") return flow(p, f);
  const stop = isKey ? /[:,\]}]/ : /[,\]}]/;
  let j = f.k;
  while (j < f.s.length && !stop.test(f.s[j])) j++;
  const v = f.s.slice(f.k, j).trim();
  f.k = j;
  return plain(v);
}
