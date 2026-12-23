// `--candidates auto`: the one candidate rule, used by `clearbar run`,
// with data rows or with logs.
//
// The rule, printed with every pick so nobody has to guess:
//   1. The pool: current general text models on the live OpenRouter list that cost less than the baseline. Not in the
//      pool: vision-first, audio, image, code and domain variants (-vl, omni, coder, -legal ...), safety classifiers,
//      previews and experiments, dated snapshots of a model that is also listed undated, routed or ":" variants, and
//      models from an older generation than the baseline (listed, or dated in their id, more than a year before it),
//      and, when the baseline's date is known, models whose date is not.
//   2. The published verdicts' picks first, when they are in the pool ("won 2 public verdicts").
//   3. The other slots go across the price tiers between the cheapest model in the pool and the baseline, cheapest
//      tier first, one provider per pick where the tier allows it.
//   4. Printed cheapest first, up to 6.
import { WINNERS } from "./winners.mjs";

export const PROVIDERS = ["openai", "anthropic", "google", "mistralai", "meta-llama", "qwen", "deepseek", "x-ai", "moonshotai", "z-ai", "amazon", "microsoft", "cohere", "minimax"];
const PROVIDER_NAME = { openai: "OpenAI", anthropic: "Anthropic", google: "Google", mistralai: "Mistral", "meta-llama": "Meta Llama", qwen: "Qwen", deepseek: "DeepSeek", "x-ai": "xAI", moonshotai: "Moonshot", "z-ai": "Z.ai", amazon: "Amazon", microsoft: "Microsoft", cohere: "Cohere", minimax: "MiniMax" };
const SKIP = /(embed|guard|audio|image|search|research|realtime|tts|transcribe|moderation)/i;
// Not a general text model for a text task: vision-first, audio, code and domain variants, previews and experiments.
const NOT_GENERAL = /(-vl\b|-vl-|vl-\d|vision|pixtral|omni|voxtral|coder|codestral|devstral|codex|-legal|-medical|-math|safeguard|saba|-exp\b|-exp-|preview|thinking)/i;
const YEAR_MS = 365 * 86400 * 1000;

// The blend assumes three input tokens per output token, typical of classification and extraction.
export const blended = (m) => (3 * Number(m.pricing.prompt) + Number(m.pricing.completion)) / 4;
export const providerName = (id) => PROVIDER_NAME[id.split("/")[0]] || id.split("/")[0];

function textModel(m) {
  const a = m.architecture || {};
  if (Array.isArray(a.output_modalities)) return a.output_modalities.includes("text") && (!a.input_modalities || a.input_modalities.includes("text"));
  if (typeof a.modality === "string") return /text\s*->\s*text/.test(a.modality) || a.modality.endsWith("->text");
  return true;
}

// OpenAI shuts these down on 2027-01-14: people still run them, so they can be a baseline, but they are never suggested.
export const RETIRING = ["openai/gpt-4o", "openai/gpt-4o-mini", "openai/gpt-4.1", "openai/gpt-4.1-mini"];

/**
 * A typed model name as a list id: as written, in lower case, or without its vendor when only one vendor has it
 * ("GPT-4o" is openai/gpt-4o). Returns { id } or { matches } (none, or several to choose from).
 */
export function shortName(name, ids) {
  const typed = String(name).trim(), low = typed.toLowerCase();
  if (ids.has(typed)) return { id: typed };
  if (ids.has(low)) return { id: low };
  const matches = low.includes("/") ? [] : [...ids].filter((x) => x.slice(x.indexOf("/") + 1).toLowerCase() === low);
  return matches.length === 1 ? { id: matches[0] } : { matches };
}

/** The id alone says it is a general text model from an established provider (also used where only ids are known). */
export function generalTextId(id) {
  if (typeof id !== "string" || id.includes(":") || id.startsWith("openrouter/") || id.startsWith("~")) return false;
  if (!PROVIDERS.includes(id.split("/")[0])) return false;
  return !SKIP.test(id) && !NOT_GENERAL.test(id);
}

/** Runnable at all: priced, text in and out, enough context. */
export function eligible(m) {
  if (!m || typeof m.id !== "string" || !m.pricing) return false;
  if (m.id.includes(":") || m.id.startsWith("openrouter/") || m.id.startsWith("~")) return false;
  if (!PROVIDERS.includes(m.id.split("/")[0])) return false;
  if (SKIP.test(m.id)) return false;
  if (!(Number(m.pricing.prompt) > 0) || !(Number(m.pricing.completion) > 0)) return false;
  if (m.context_length != null && m.context_length < 8000) return false;
  return textModel(m);
}

// "-2512" (YYMM, a Mistral-style release date) in an id; null when the id carries no such date.
function idDate(id) {
  const m = /-(2[3-9])(0[1-9]|1[0-2])(?:$|-)/.exec(id.split("/")[1] || "");
  return m ? Date.UTC(2000 + Number(m[1]), Number(m[2]) - 1, 1) : null;
}
// A dated snapshot ("-0731", "-1017", "-2024-07-18", "-02-23") of a model the list also carries undated.
function snapshotOf(id, ids) {
  const bare = id.replace(/-(\d{4}-\d{2}-\d{2}|\d{2}-\d{2}|\d{4})$/, "");
  return bare !== id && ids.has(bare);
}
const ageMs = (m) => {
  const c = m.created ? m.created * 1000 : null, d = idDate(m.id);
  return c && d ? Math.min(c, d) : c || d;
};

/** The pool: current general text models cheaper than the baseline (see the rule at the top). */
export function pool(models, baselineId) {
  const base = models.find((m) => m.id === baselineId);
  if (!base) throw new Error(`baseline ${baselineId} is not on the OpenRouter model list`);
  const bar = blended(base);
  const ids = new Set(models.map((m) => m.id));
  const since = ageMs(base) ? ageMs(base) - YEAR_MS : null;
  return models.filter((m) => m.id !== baselineId && !RETIRING.includes(m.id) && eligible(m) && generalTextId(m.id) && !snapshotOf(m.id, ids)
    && blended(m) < bar && (since == null || (ageMs(m) != null && ageMs(m) >= since)));
}

/**
 * Up to `max` candidates, each { id, reason }, cheapest first.
 * `winners` maps a model id to the number of published verdicts it won (default: this package's winners.mjs).
 */
export function pickCandidates(models, baselineId, { max = 6, winners = WINNERS } = {}) {
  const base = models.find((m) => m.id === baselineId);
  const p = pool(models, baselineId).sort((a, b) => blended(a) - blended(b) || a.id.localeCompare(b.id));
  if (!p.length) return [];
  const picks = new Map();
  const cheapestOf = new Map();
  for (const m of p) if (!cheapestOf.has(m.id.split("/")[0])) cheapestOf.set(m.id.split("/")[0], m.id);
  const add = (m, reason) => { if (picks.size < max && !picks.has(m.id)) picks.set(m.id, { id: m.id, reason, price: blended(m) }); };
  for (const m of p) if (winners[m.id]) add(m, `won ${winners[m.id]} public verdict${winners[m.id] === 1 ? "" : "s"}`);
  const why = (m, tier, tiers) => cheapestOf.get(m.id.split("/")[0]) === m.id
    ? `cheapest current ${providerName(m.id)} text model`
    : `${providerName(m.id)}, price tier ${tier + 1} of ${tiers}`;
  const providers = () => new Set([...picks.keys()].map((id) => id.split("/")[0]));
  const left = max - picks.size;
  if (left > 0) {
    // Tier edges on a log scale between the cheapest model in the pool and the baseline.
    const lo = Math.log(blended(p[0])), hi = Math.log(blended(base));
    for (let t = 0; t < left; t++) {
      const a = lo + ((hi - lo) * t) / left, b = lo + ((hi - lo) * (t + 1)) / left;
      const inTier = p.filter((m) => !picks.has(m.id) && Math.log(blended(m)) >= a - 1e-12 && (Math.log(blended(m)) < b || t === left - 1));
      const fresh = inTier.find((m) => !providers().has(m.id.split("/")[0]));
      if (fresh || inTier[0]) add(fresh || inTier[0], why(fresh || inTier[0], t, left));
    }
    // Empty tiers: the cheapest remaining models, a new provider first.
    const next = (m) => cheapestOf.get(m.id.split("/")[0]) === m.id ? `cheapest current ${providerName(m.id)} text model` : `next cheapest ${providerName(m.id)} text model`;
    for (const m of p) if (!providers().has(m.id.split("/")[0])) add(m, next(m));
    for (const m of p) add(m, next(m));
  }
  return [...picks.values()].sort((a, b) => a.price - b.price || a.id.localeCompare(b.id)).map(({ id, reason }) => ({ id, reason }));
}

/** The ids alone (kept for callers that only need the list). */
export const autoCandidates = (models, baselineId, max = 6) => pickCandidates(models, baselineId, { max }).map((c) => c.id);

/** Close ids for a typo ("did you mean"). */
export function suggest(models, id, n = 3) {
  const tail = id.split("/").pop().toLowerCase();
  return models.map((m) => m.id).filter((x) => x.toLowerCase().includes(tail.slice(0, Math.max(4, tail.length - 4)))).slice(0, n);
}
