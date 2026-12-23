// `--effort <level>`: ask candidates for a reasoning effort, so a setting can be tested before it is relied on
// (OpenRouter's body field reasoning.effort). Sent only to a candidate whose row on the public model list names that
// level. Your current model is never changed: it is the thing being compared against.
// Reasoning tokens count against the reply limit, so every level but none raises that limit for those candidates:
// otherwise a reply cut off by the run's own limit would be scored as a wrong answer.
export const EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
export const EFFORT_REPLY_TOKENS = 4096;

const takes = (m, level) => !!(m && m.reasoning && Array.isArray(m.reasoning.supported_efforts) && m.reasoning.supported_efforts.includes(level));

/** { extra: config.model_extra, effort: { level, models, unchanged } } or { error }. */
export function effortPlan(models, baseline, candidates, level, maxTokens) {
  const want = String(level).trim().toLowerCase();
  if (!EFFORTS.includes(want)) return { error: `effort "${level}": choose one of ${EFFORTS.join(", ")}` };
  const byId = new Map(models.map((m) => [m.id, m]));
  const on = candidates.filter((id) => id !== baseline && takes(byId.get(id), want));
  if (!on.length) return { error: `effort ${want}: none of the candidates lists this level on OpenRouter, so the run would not test it. Name one that does (openai/gpt-6-luna lists "none"), or leave the effort out.` };
  const room = want === "none" ? {} : { max_tokens: Math.max(EFFORT_REPLY_TOKENS, maxTokens || 0) };
  return {
    extra: Object.fromEntries(on.map((id) => [id, { body: { reasoning: { effort: want } }, ...room }])),
    effort: { level: want, models: on, unchanged: [baseline, ...candidates.filter((id) => id !== baseline && !on.includes(id))] },
  };
}

/** One sentence for every place a result is shown. */
export function effortLine(effort, { md = false } = {}) {
  if (!effort) return null;
  const c = (s) => (md ? "`" + s + "`" : s);
  const rest = effort.unchanged.length ? ` Run without it, at their own default: ${effort.unchanged.map(c).join(", ")}.` : "";
  return `Reasoning effort ${c(effort.level)} was requested for ${effort.models.map(c).join(", ")}.${rest}`;
}
