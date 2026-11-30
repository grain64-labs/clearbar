// `--candidates auto`: up to 6 models from the live OpenRouter list that cost less than the baseline.
// Rule, printed with the pick so nobody has to guess: text models from established providers, no free or
// routed variants, at least 8k context; the newest from each provider; providers ordered by that model's date.

export const PROVIDERS = ["openai", "anthropic", "google", "mistralai", "meta-llama", "qwen", "deepseek", "x-ai", "moonshotai", "z-ai", "amazon", "microsoft", "cohere", "minimax"];
const SKIP = /(embed|guard|audio|image|search|research|realtime|tts|transcribe|moderation|preview-\d{2}-\d{2}-tts)/i;

// The blend assumes three input tokens per output token, typical of classification and extraction.
export const blended = (m) => (3 * Number(m.pricing.prompt) + Number(m.pricing.completion)) / 4;

function textModel(m) {
  const a = m.architecture || {};
  if (Array.isArray(a.output_modalities)) return a.output_modalities.includes("text") && (!a.input_modalities || a.input_modalities.includes("text"));
  if (typeof a.modality === "string") return /text\s*->\s*text/.test(a.modality) || a.modality.endsWith("->text");
  return true;
}

export function eligible(m) {
  if (!m || typeof m.id !== "string" || !m.pricing) return false;
  if (m.id.includes(":") || m.id.startsWith("openrouter/")) return false;
  if (!PROVIDERS.includes(m.id.split("/")[0])) return false;
  if (SKIP.test(m.id)) return false;
  if (!(Number(m.pricing.prompt) > 0) || !(Number(m.pricing.completion) > 0)) return false;
  if (m.context_length != null && m.context_length < 8000) return false;
  return textModel(m);
}

export function autoCandidates(models, baselineId, max = 6) {
  const base = models.find((m) => m.id === baselineId);
  if (!base) throw new Error(`baseline ${baselineId} is not on the OpenRouter model list`);
  const bar = blended(base);
  const byProvider = new Map();
  for (const m of models) {
    if (m.id === baselineId || !eligible(m) || !(blended(m) < bar)) continue;
    const p = m.id.split("/")[0];
    const cur = byProvider.get(p);
    if (!cur || (m.created || 0) > (cur.created || 0) || ((m.created || 0) === (cur.created || 0) && blended(m) < blended(cur))) byProvider.set(p, m);
  }
  return [...byProvider.values()]
    .sort((a, b) => (b.created || 0) - (a.created || 0) || blended(a) - blended(b) || a.id.localeCompare(b.id))
    .slice(0, max)
    .map((m) => m.id);
}

/** Close ids for a typo ("did you mean"). */
export function suggest(models, id, n = 3) {
  const tail = id.split("/").pop().toLowerCase();
  return models.map((m) => m.id).filter((x) => x.toLowerCase().includes(tail.slice(0, Math.max(4, tail.length - 4)))).slice(0, n);
}
