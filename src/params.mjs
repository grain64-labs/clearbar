// A move to a gpt-6 model is more than a model name. Finds the lines that pass a setting the new model
// treats differently, and says what to do. A text search of the files that pin the id: settings passed from elsewhere are
// not seen, and the output says so. The advice states only what OpenAI's pages (PARAM_DOCS) say; calls made through
// another provider's API were not checked.
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const PARAM_DOCS = {
  model: "https://developers.openai.com/api/docs/models/gpt-6-luna",
  chat: "https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create",
  guide: "https://developers.openai.com/api/docs/guides/latest-model/gpt-6-astra",
};

const tail = (id) => String(id || "").toLowerCase().split("/").pop();
export const isGpt6 = (id) => /^gpt-6(?!\d)/.test(tail(id));
const isLuna = (id) => /^gpt-6-luna(?!\w)/.test(tail(id));

const NAMES = "tools|functions|stop_sequences|stopSequences|stop|temperature|top_p|topP|top_logprobs|topLogprobs|logprobs";
const SHORTHAND = /(?:[{,]\s*|^\s*)(tools|functions|temperature|stop)\s*(?=[,}]|$)/g;
// Forms: name= or name: (not ==, =>, obj.name =); a quoted key opening a line or following { or , (so that
// finish_reason == "stop": and case "stop": are not keys); x["name"] =; JS shorthand { model, tools }.
const FORMS = [
  new RegExp(`(?:^|[\\s({,])(${NAMES})\\s*(?:=(?![=>])|:(?!:))`, "g"),
  new RegExp(`(?:^\\s*|[{,]\\s*)["'](${NAMES})["']\\s*:`, "g"),
  new RegExp(`\\[\\s*["'](${NAMES})["']\\s*\\]\\s*=(?![=>])`, "g"),
  SHORTHAND,
  // capitalised field names (Go structs), only where a field can open.
  /(?:^\s*|[{,]\s*)(Tools|Temperature|Stop|TopP)\s*:(?![:=])/g,
];
const DECLARED = /\b(?:const|let|var)\s+$/;
const NOT_A_CALL = /^\s*(?:#|\/\/|\*|\/\*|import\b|from\s+\S+\s+import\b)/;

// `stop: () => clearInterval(t)` is a method called stop, not stop sequences.
const METHOD = /^\s*(?:async\s+)?(?:function\b|\([^()]*\)\s*=>|[\w$]+\s*=>)/;

export function paramGroup(given) {
  const name = given.toLowerCase();
  if (name === "tools" || name === "functions") return "tools";
  return /^stop/.test(name) ? "stop" : "sampling";
}

/** [{ line, name }] for every line of `text` that passes one of the settings. */
export function paramLines(text) {
  const hits = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((line, i) => {
    if (line.length > 2000 || NOT_A_CALL.test(line)) return;
    const names = new Set();
    for (const re of FORMS) for (const m of line.matchAll(re)) {
      if (DECLARED.test(line.slice(0, m.index + m[0].indexOf(m[1])))) continue;
      const rest = line.slice(m.index + m[0].length);
      // a shorthand with no comma ends its line only when the object closes on the next one.
      if (re === SHORTHAND && !rest && !/^\s*\}/.test(lines[i + 1] || "")) continue;
      if (m[1] === "stop" && METHOD.test(rest.replace(/^\s*:/, ""))) continue;
      names.add(m[1]);
    }
    for (const name of names) hits.push({ line: i + 1, name });
  });
  return hits;
}

/** The hits of several files under root: [{ file, line, name }]. */
export function paramHits(root, files) {
  const out = [];
  for (const file of [...new Set(files)].sort()) {
    let text;
    try { const p = resolve(root, file); if (statSync(p).size > 1_000_000) continue; text = readFileSync(p, "utf8"); } catch { continue; }
    for (const h of paramLines(text)) out.push({ file, ...h });
  }
  return out;
}

const code = (s, md) => (md ? "`" + s + "`" : s);

/** One sentence per group of settings found, for the model moved to. */
export function paramAdvice(hits, to, { md = false } = {}) {
  const model = code(tail(to), md), c = (s) => code(s, md);
  const at = (group) => {
    const g = hits.filter((h) => paramGroup(h.name) === group);
    const names = [...new Set(g.map((h) => h.name))].map(c).join(", ");
    const where = g.slice(0, 6).map((h) => c(`${h.file}:${h.line}`)).join(", ") + (g.length > 6 ? ` +${g.length - 6} more` : "");
    return g.length ? `${names} at ${where}: ` : null;
  };
  const out = [];
  if (!isLuna(to)) {
    for (const g of ["tools", "stop", "sampling"]) if (at(g)) out.push(`${at(g)}check the model page of ${model} for this setting before you swap the name.`);
    return out;
  }
  if (at("tools")) out.push(`${at("tools")}in Chat Completions, ${model} supports function calling only with ${c('reasoning_effort: "none"')} (its default is ${c("medium")}). Set it, or move the call to the Responses API.`);
  if (at("stop")) out.push(`${at("stop")}${model} does not support stop sequences. Remove it and cut the text in your own code.`);
  if (at("sampling")) out.push(`${at("sampling")}when reasoning effort is not ${c("none")} (the default is ${c("medium")}), remove ${c("temperature")}, ${c("top_p")} and ${c("top_logprobs")}; in Chat Completions also ${c("logprobs")}.`);
  return out;
}

/** "Set none" is among the advice (tools or sampling, on gpt-6-luna): what ran at the default must then say so. */
export const saysSetNone = (hits, to) => isLuna(to) && hits.some((h) => paramGroup(h.name) !== "stop");
export const paramSources = (to) => (isLuna(to) ? [PARAM_DOCS.model, PARAM_DOCS.chat, PARAM_DOCS.guide] : []);
export const NOT_SEEN = "Settings passed from other files were not checked.";
