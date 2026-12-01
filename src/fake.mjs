// `--fake`: a simulated OpenRouter for trying the CLI and for the tests. No model call, no key, no spend.
// The model list and prices come from the public OpenRouter list (a GET that needs no key), so any id on it
// can be simulated and prices carry the date they were read; with no network it falls back to the 10 models
// of the two stored demo verdicts, at their stored prices and date. Every answer is decided by a hash of
// (model, row), so a run is repeatable to the micro-dollar. A demo model gets right the share of rows it
// really passed in the stored sentiment verdict (banking77 for the one model only there); any other id gets
// a rate between 85% and 98%. Output and reports say SIMULATED.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// The fake serves the sentiment verdict's models: every one of them passes, so a --fake run shows a switch.
export const DEMO_FILE = resolve(here, "../demo/amazon-sentiment.json");
/** The stored verdicts `clearbar demo` can print; the first is the default. */
export const DEMOS = {
  banking77: resolve(here, "../demo/banking77-intent.json"),
  sentiment: DEMO_FILE,
};

export function hash01(s) {
  return parseInt(createHash("sha256").update(s).digest("hex").slice(0, 12), 16) / 2 ** 48;
}

const readDemo = (f) => JSON.parse(readFileSync(f, "utf8"));
/** The offline model list: the sentiment verdict's 9 models, plus the one banking77 model it lacks, at their stored prices. */
export function fakeModels() {
  const seen = new Set();
  const out = [];
  for (const f of [DEMO_FILE, DEMOS.banking77]) {
    for (const m of readDemo(f).models) {
      if (!m.price || seen.has(m.model)) continue;
      seen.add(m.model);
      out.push({
        id: m.model,
        name: m.model,
        created: 0,
        context_length: 128000,
        architecture: { input_modalities: ["text"], output_modalities: ["text"] },
        pricing: { prompt: String(m.price.prompt_per_mtok / 1e6), completion: String(m.price.completion_per_mtok / 1e6) },
        _pass_rate: m.pass_rate,
      });
    }
  }
  return out;
}
/** The date of the stored prices the offline list uses. */
export const fakePriceDate = () => String(readDemo(DEMO_FILE).price_snapshot_at);
export const FAKE_OFFLINE_ERROR = (n) => `--fake knows only the demo's ${n} models; with a key this id runs`;

/** The public list with each demo model's stored pass rate attached, so a --fake run on a live id behaves like the demo. */
export function withDemoRates(live) {
  const rate = new Map(fakeModels().map((m) => [m.id, m._pass_rate]));
  return live.map((m) => (rate.has(m.id) ? { ...m, _pass_rate: rate.get(m.id) } : m));
}

export function fakeQuality(models, id) {
  const m = models.find((x) => x.id === id);
  return m && m._pass_rate != null ? m._pass_rate : 0.85 + 0.13 * hash01("q|" + id);
}

export function rightAnswer(row) {
  const as = row.asserts || [];
  const eq = as.find((a) => a.type === "equals");
  if (eq) return typeof eq.value === "string" ? eq.value : JSON.stringify(eq.value);
  if (!as.length) return typeof row.expected === "string" ? row.expected : JSON.stringify(row.expected);
  const parts = as.filter((a) => a.type === "contains" || a.type === "icontains").map((a) => String(a.value));
  if (as.some((a) => a.type === "is-json")) return JSON.stringify({ answer: parts.join(" ") || "ok" });
  return parts.join(" ") || "ok";
}

export function wrongAnswer(row) {
  return (row.asserts || []).some((a) => a.type === "is-json") ? '{"answer":"(simulated wrong answer)"}' : "(simulated wrong answer)";
}

export const tokensOf = (s) => Math.ceil(String(s).length / 4);

/** One simulated call: what the fake would say for (model, row, attempt) and what it costs. */
export function fakeCall({ models, model, row, messages, attempt }) {
  const m = models.find((x) => x.id === model);
  if (!m) return { ok: false, status: 404, ms: 1, error: "simulated: no such model " + model };
  const empty = hash01(`empty|${model}|${row.id}|${attempt}`) < 0.02;
  const right = hash01(`right|${model}|${row.id}`) < fakeQuality(models, model);
  const text = empty ? "" : right ? rightAnswer(row) : wrongAnswer(row);
  const prompt_tokens = tokensOf(messages.map((x) => x.content).join("\n")) + 8;
  const completion_tokens = tokensOf(text) + 1;
  const cost = prompt_tokens * Number(m.pricing.prompt) + completion_tokens * Number(m.pricing.completion);
  return { ok: true, status: 200, ms: 150 + Math.round(500 * hash01(`ms|${model}|${row.id}|${attempt}`)), text, usage: { prompt_tokens, completion_tokens, cost } };
}

export function makeFakeTransport(rows, models = fakeModels()) {
  // a logged conversation (--logs) is known by its whole message list; a row by its user message
  const keyOf = (r) => (r.messages ? "m|" + JSON.stringify(r.messages) : "i|" + String(r.input));
  const byInput = new Map();
  for (const r of rows) if (!byInput.has(keyOf(r))) byInput.set(keyOf(r), r);
  const tries = new Map();
  return async ({ model, messages }) => {
    // M10: the same-answer judge, simulated as an exact comparison of the two replies
    if (/^You compare two replies to the same request\./.test(messages[0].content)) {
      const m = /\n\nReference reply:\n([\s\S]*)\n\nCandidate reply:\n([\s\S]*)$/.exec(messages[1].content);
      const text = m && m[1].trim() === m[2].trim() ? "PASS" : "FAIL";
      const jm = models.find((x) => x.id === model);
      const pt = tokensOf(messages.map((x) => x.content).join("\n")) + 8;
      const cost = jm ? pt * Number(jm.pricing.prompt) + 2 * Number(jm.pricing.completion) : 0;
      return { ok: true, status: 200, ms: 120, text, usage: { prompt_tokens: pt, completion_tokens: 2, cost } };
    }
    const row = byInput.get("m|" + JSON.stringify(messages)) || byInput.get("i|" + messages[messages.length - 1].content);
    if (!row) return { ok: false, status: 400, ms: 1, error: "simulated: unknown row" };
    const k = model + "|" + row.id;
    const attempt = tries.get(k) || 0;
    tries.set(k, attempt + 1);
    return fakeCall({ models, model, row, messages, attempt });
  };
}
