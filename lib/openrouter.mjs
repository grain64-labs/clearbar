// One OpenRouter chat call. The key is read by the caller from the process environment and is
// passed straight into the Authorization header: it is never logged, stored or returned.

export const OPENROUTER_BASE = "https://openrouter.ai/api/v1";
const URL_CHAT = OPENROUTER_BASE + "/chat/completions";
export const URL_MODELS = OPENROUTER_BASE + "/models";

// `base` exists for tests that point the runner at a local stand-in for OpenRouter; nobody else sets it.
export function makeOpenRouterTransport(apiKey, { timeoutMs = 90000, base = OPENROUTER_BASE, title = "Clearbar verdict runner" } = {}) {
  const urlChat = base === OPENROUTER_BASE ? URL_CHAT : base + "/chat/completions";
  return async function chat({ model, messages, max_tokens, temperature, extra }) {
    const started = Date.now();
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const res = await fetch(urlChat, {
        method: "POST",
        signal: ctl.signal,
        headers: {
          Authorization: "Bearer " + apiKey,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://clearbar.grain64.com",
          "X-Title": title,
        },
        body: JSON.stringify({ model, messages, max_tokens, temperature, ...(extra || {}) }),
      });
      const ms = Date.now() - started;
      let body = null;
      try { body = await res.json(); } catch { /* non-JSON error body */ }
      if (!res.ok) {
        const msg = body && body.error && body.error.message ? String(body.error.message) : "HTTP " + res.status;
        return { ok: false, status: res.status, ms, error: scrub(msg, apiKey) };
      }
      if (body && body.error) {
        return { ok: false, status: body.error.code || 502, ms, error: scrub(String(body.error.message || "provider error"), apiKey) };
      }
      const choice = body && body.choices && body.choices[0];
      const u = (body && body.usage) || {};
      return {
        ok: true,
        status: 200,
        ms,
        text: choice && choice.message && typeof choice.message.content === "string" ? choice.message.content : "",
        finish: choice && choice.finish_reason,
        usage: {
          prompt_tokens: u.prompt_tokens ?? null,
          completion_tokens: u.completion_tokens ?? null,
          cost: typeof u.cost === "number" ? u.cost : null,
        },
      };
    } catch (e) {
      return { ok: false, status: 0, ms: Date.now() - started, error: scrub(e && e.name === "AbortError" ? "timeout" : String((e && e.message) || e), apiKey) };
    } finally {
      clearTimeout(timer);
    }
  };
}

function scrub(s, key) {
  return key ? s.split(key).join("[key]") : s;
}

/** The public model list (no key needed): id, name, created, pricing, architecture, context_length. */
export async function fetchModels(base = OPENROUTER_BASE) {
  const res = await fetch(base + "/models");
  if (!res.ok) throw new Error("models list HTTP " + res.status);
  return (await res.json()).data;
}

export async function fetchModelPrices(base = OPENROUTER_BASE) {
  const j = { data: await fetchModels(base) };
  const map = {};
  for (const m of j.data) {
    if (m.pricing && m.pricing.prompt !== undefined) {
      map[m.id] = { prompt: Number(m.pricing.prompt), completion: Number(m.pricing.completion) };
    }
  }
  return { fetched_at: new Date().toISOString(), prices: map };
}
