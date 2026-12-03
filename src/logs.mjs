// `clearbar run --logs export.jsonl`: production chat logs as rows, no labelling. Each logged conversation is sent
// as-is to every candidate (up to the logged reply); the logged reply is the reference and the logged model is the
// baseline, which is NOT called again: its cost comes from the logged token usage at today's price.
//
// Shapes read (one JSON object per line, or a .json list of them):
//   A. OpenAI chat format: { messages: [...system, user, ..., assistant], model?, usage? }  (the last turn is the logged reply)
//   B. request/response:   { request: { model, messages }, response: { model, choices: [{ message }], usage } }
//                          (response.body is read too, for wrappers that nest the HTTP body)
//   C. merged:             { model, messages: [...up to the last user turn], choices: [{ message }], usage }
//   D. Langfuse observations (M10 part 5): the blob-storage export `observations_v2` (snake_case: type, trace_id,
//      input, output, provided_model_name, usage_details{input,output}, level, tool_calls) or GET /api/public/v2/observations
//      (camelCase: traceId, model, usageDetails, ...). Field names from langfuse.com/docs export-to-blob-storage and the
//      public openapi.yml (2026-12-01). Only GENERATION observations are model calls; others are skipped and counted.
//      Not in the docs: the exact input/output of an OpenAI chat generation. Read only when it is unambiguous: input
//      an array of {role, content} or { messages: [...] }; output a string, {role, content} or { choices: [...] }. A plain
//      string input is refused (it may be a completion prompt, not a conversation), not guessed.
//   E. Helicone requests (M10 part 5): `npx @helicone/export --format jsonl|json --include-body` (fields request_id, model,
//      request_model, response_model, response_status, prompt_tokens, completion_tokens, delay_ms, request_body,
//      response_body; from the export CLI's README and source, 2026-12-01). Without --include-body there is no reply
//      to compare, so those rows are skipped with the line to re-export. Its CSV carries no reply and is refused.
//      Not in the docs: the bodies' inner shape; read only as the raw OpenAI request {messages} and response
//      {choices}, else skipped as a line of no known shape.
// Rows v1 cannot replay are skipped and counted, never dropped silently: a reply that is a tool call, a conversation
// with tool turns in it, image or audio content, an error response, an empty reply, and lines of no known shape.
import { suggest } from "./candidates.mjs";
import { readFileSync } from "node:fs";
import { extname, basename } from "node:path";
import { InputError } from "./importers.mjs";

export const SKIP_REASONS = {
  tool_call: "the logged reply is a tool call",
  tool_turns: "tool turns earlier in the conversation",
  not_text: "image, audio or file content",
  no_reply: "no assistant reply logged",
  empty_reply: "the logged reply is empty",
  error: "an error response",
  shape: "a line of no known shape",
  other_model: "written by another model than the baseline",
  not_generation: "Langfuse observations that are not model calls (spans, events, tools)",
  string_input: "Langfuse generations whose input is a plain string, not a conversation",
  no_body: "Helicone rows exported without bodies (re-export with npx @helicone/export --include-body)",
};

const parseMaybe = (v) => {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!/^[[{"]/.test(t)) return v;
  try { return JSON.parse(t); } catch { return v; }
};
const num = (v) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
/**
 * Token usage from any field set a log export carries, as { prompt_tokens, completion_tokens }, or null.
 * M10 pass 4 item 1: OpenAI chat (prompt_tokens/completion_tokens; completion includes reasoning), OpenAI Responses and
 * Anthropic (input_tokens/output_tokens), Langfuse usage_details/usageDetails and the older usage {input, output, unit},
 * Langfuse API v2 top-level inputUsage/outputUsage, and the legacy promptTokens/completionTokens. Langfuse's breakdown
 * keys (input_cached_tokens, output_reasoning_tokens, ...) are added to input/output: Langfuse's own integrations
 * subtract them from input/output, and its total is the sum of all keys. When a total is given and input+output
 * already reach it, the breakdown is not added again.
 */
export function usageOf(u) {
  u = parseMaybe(u);
  if (!u || typeof u !== "object" || Array.isArray(u)) return null;
  const pairs = [["prompt_tokens", "completion_tokens"], ["input_tokens", "output_tokens"], ["promptTokens", "completionTokens"], ["inputUsage", "outputUsage"], ["input", "output"]];
  for (const [a, b] of pairs) {
    const p = num(u[a]), c = num(u[b]);
    if (!p && !c) continue; // absent, or 0/0 (an export's placeholder for "no usage"; a real call has tokens)
    if (a !== "input") return { prompt_tokens: p || 0, completion_tokens: c || 0 };
    let pi = p || 0, co = c || 0;
    let xi = 0, xo = 0;
    for (const [k, v] of Object.entries(u)) {
      const n = num(v);
      if (n == null) continue;
      if (k.startsWith("input_")) xi += n;
      else if (k.startsWith("output_")) xo += n;
    }
    const total = num(u.total);
    if (total == null || pi + co + xi + xo <= total + 0.5) { pi += xi; co += xo; }
    return { prompt_tokens: pi, completion_tokens: co };
  }
  return null;
}

const isLangfuse = (o) => typeof o.type === "string" && /^[A-Z_]+$/.test(o.type) && (typeof o.trace_id === "string" || typeof o.traceId === "string");
const isHelicone = (o) => o.request_id != null && ("request_body" in o || "response_status" in o || "signed_body_url" in o);

/** A Langfuse observation as shape B, or { skip }. */
export function fromLangfuse(o) {
  if (o.type !== "GENERATION") return { skip: "not_generation" };
  if (o.level === "ERROR") return { skip: "error" };
  const calls = parseMaybe(o.tool_calls ?? o.toolCalls);
  if (Array.isArray(calls) && calls.length) return { skip: "tool_call" };
  const input = parseMaybe(o.input);
  const output = parseMaybe(o.output);
  const messages = Array.isArray(input) ? input : input && typeof input === "object" && Array.isArray(input.messages) ? input.messages : null;
  if (!messages) return { skip: typeof input === "string" ? "string_input" : "shape" };
  let message;
  if (typeof output === "string") message = { role: "assistant", content: output };
  else if (output && typeof output === "object" && Array.isArray(output.choices)) message = output.choices[0] && output.choices[0].message;
  else if (output && typeof output === "object" && "content" in output) message = output;
  else if (output == null || output === "") return { skip: "no_reply" };
  else return { skip: "shape" };
  // M10 pass 4 item 1: every Langfuse usage shape (usage_details, usageDetails, the API v2 inputUsage/outputUsage, the
  // older usage {input, output, unit} and promptTokens/completionTokens); the first one present wins.
  const usage = usageOf(o.usage_details ?? o.usageDetails) || usageOf(o) || usageOf(o.usage) || undefined;
  const model = o.provided_model_name || o.providedModelName || o.model || undefined;
  // latency is left out: the docs give it in seconds for newer projects and milliseconds for older ones.
  return { rec: { id: o.id, request: { model, messages }, response: { model, choices: [{ message }], usage } } };
}

/** A Helicone exported request as shape B, or { skip }. */
export function fromHelicone(o) {
  const st = Number(o.response_status);
  if (o.response_status != null && Number.isFinite(st) && st !== 200) return { skip: "error" };
  const req = parseMaybe(o.request_body);
  const res = parseMaybe(o.response_body);
  const noBody = (v) => v == null || v === "" || (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0);
  if (noBody(req) || noBody(res)) return { skip: "no_body" };
  if (!req || typeof req !== "object" || !Array.isArray(req.messages)) return { skip: "shape" };
  if (!res || typeof res !== "object" || (!Array.isArray(res.choices) && !res.error)) return { skip: "shape" };
  // Helicone's columns prompt_tokens/completion_tokens (completion counts reasoning), else the response body's usage.
  const usage = usageOf(o) || usageOf(res.usage) || undefined;
  const model = o.response_model || res.model || o.model || o.request_model || req.model || undefined;
  return { rec: { id: o.request_id, request: { model, messages: req.messages }, response: { ...res, model, usage }, latency_ms: o.delay_ms } };
}

const TEXT_PART = new Set(["text", "input_text", "output_text"]);

/** A message's content as plain text, or null when it holds anything but text. */
export function textOf(content) {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (Array.isArray(content)) {
    let s = "";
    for (const p of content) {
      if (typeof p === "string") { s += p; continue; }
      if (!p || !TEXT_PART.has(p.type) || typeof p.text !== "string") return null;
      s += p.text;
    }
    return s;
  }
  return null;
}

const hasToolCalls = (m) => !!m && ((Array.isArray(m.tool_calls) && m.tool_calls.length > 0) || !!m.function_call);

/** One log record -> { reply, messages, model, usage, ms, id } or { skip: reason }. */
export function readRecord(o) {
  if (!o || typeof o !== "object" || Array.isArray(o)) return { skip: "shape" };
  if (isLangfuse(o) || isHelicone(o)) {
    const source = isLangfuse(o) ? "langfuse" : "helicone";
    const m = source === "langfuse" ? fromLangfuse(o) : fromHelicone(o);
    if (m.skip) return { skip: m.skip, source };
    return { ...readRecord(m.rec), source };
  }
  let msgs, reply, model = o.model, usage = o.usage;
  const resp = o.response && typeof o.response === "object" ? (o.response.body && typeof o.response.body === "object" ? o.response.body : o.response) : null;
  if (o.response && typeof o.response.status_code === "number" && o.response.status_code !== 200) return { skip: "error" };
  if (o.error || (resp && resp.error)) return { skip: "error" };
  if (o.request && Array.isArray(o.request.messages)) {
    msgs = o.request.messages;
    model = (resp && resp.model) || o.request.model || model;
    usage = (resp && resp.usage) || usage;
    reply = resp && Array.isArray(resp.choices) && resp.choices[0] ? resp.choices[0].message : undefined;
  } else if (Array.isArray(o.messages) && Array.isArray(o.choices)) {
    msgs = o.messages;
    reply = o.choices[0] ? o.choices[0].message : undefined;
  } else if (Array.isArray(o.messages)) {
    const last = o.messages[o.messages.length - 1];
    if (!last || last.role !== "assistant") return { skip: "no_reply" };
    msgs = o.messages.slice(0, -1);
    reply = last;
  } else return { skip: "shape" };
  if (!reply) return { skip: "no_reply" };
  if (hasToolCalls(reply)) return { skip: "tool_call" };
  const replyText = textOf(reply.content);
  if (replyText === null) return { skip: "not_text" };
  if (replyText.trim() === "") return { skip: "empty_reply" };
  const messages = [];
  for (const m of msgs) {
    if (!m || typeof m !== "object") return { skip: "shape" };
    if (m.role === "tool" || m.role === "function" || hasToolCalls(m)) return { skip: "tool_turns" };
    const t = textOf(m.content);
    if (t === null) return { skip: "not_text" };
    const role = m.role === "developer" ? "system" : m.role;
    if (!["system", "user", "assistant"].includes(role)) return { skip: "shape" };
    messages.push({ role, content: t });
  }
  if (!messages.some((m) => m.role === "user")) return { skip: "shape" };
  const u = usageOf(usage);
  const ms = Number.isFinite(Number(o.latency_ms)) ? Number(o.latency_ms) : null;
  return { reply: replyText, messages, model: typeof model === "string" && model ? model : null, usage: u, ms, id: o.id ?? o.custom_id ?? null };
}

/** How a logged reply is compared: a JSON value field for field, a short label normalised, anything longer as free text. */
export function refKind(reply) {
  const t = String(reply).trim().replace(/^```(?:json)?\s*([\s\S]*?)```$/i, "$1").trim();
  if (/^[[{]/.test(t)) { try { const v = JSON.parse(t); if (v && typeof v === "object") return { kind: "json", value: v }; } catch { /* not JSON */ } }
  if (!/\n/.test(t) && t.length <= 60) return { kind: "label", value: reply };
  return { kind: "text", value: reply };
}

/** The OpenRouter id for a logged model name: as written, with the vendor prefix, or without a date suffix. */
export function resolveModel(name, ids) {
  if (!name) return null;
  const tries = [name];
  const undated = name.replace(/-\d{4}-\d{2}-\d{2}$/, "").replace(/-\d{8}$/, "");
  tries.push(undated);
  if (!name.includes("/")) for (const v of ["openai", "anthropic", "google", "mistralai", "meta-llama", "deepseek", "qwen"]) tries.push(v + "/" + name, v + "/" + undated);
  return tries.find((t) => ids.has(t)) || null;
}

/** Reads the export: rows for the engine plus the skip counts and the logged models seen. */
export function loadLogs(file) {
  let text;
  try { text = readFileSync(file, "utf8"); } catch { throw new InputError(`--logs: cannot read ${file}`); }
  let recs;
  const ext = extname(file).toLowerCase();
  if (ext === ".gz") throw new InputError(`--logs ${basename(file)}: unzip it first (gunzip ${basename(file)}), then pass the .jsonl or .json file`);
  if (ext === ".csv" || ext === ".parquet") throw new InputError(`--logs ${basename(file)}: export as JSONL or JSON, not ${ext.slice(1).toUpperCase()}. A Helicone CSV has no reply column (use npx @helicone/export --format jsonl --include-body); a Langfuse blob export can be set to JSONL.`);
  if (ext === ".json") {
    let doc;
    try { doc = JSON.parse(text); } catch (e) { throw new InputError(`--logs ${basename(file)}: not valid JSON (${e.message})`); }
    recs = Array.isArray(doc) ? doc : Array.isArray(doc && doc.data) ? doc.data : null;
    if (!recs) throw new InputError(`--logs ${basename(file)}: a .json export must be a list of logged calls`);
  } else {
    recs = [];
    text.split(/\r?\n/).forEach((l, i) => {
      if (!l.trim()) return;
      try { recs.push(JSON.parse(l)); } catch { throw new InputError(`--logs line ${i + 1}: not valid JSON`); }
    });
  }
  const skipped = {};
  const rows = [];
  const ids = new Set();
  const sources = {};
  recs.forEach((o, i) => {
    const r = readRecord(o);
    const src = r.source || "openai";
    sources[src] = (sources[src] || 0) + 1;
    if (r.skip) { skipped[r.skip] = (skipped[r.skip] || 0) + 1; return; }
    let id = String(r.id ?? "log" + (i + 1));
    if (ids.has(id)) id = id + "#" + (i + 1);
    ids.add(id);
    const ref = refKind(r.reply);
    const lastUser = [...r.messages].reverse().find((m) => m.role === "user");
    rows.push({
      id,
      input: lastUser.content,
      messages: r.messages,
      expected: r.reply,
      reference: r.reply,
      ref_kind: ref.kind,
      asserts: [{ type: "equals", value: ref.kind === "json" ? ref.value : r.reply }],
      ref_model: r.model,
      ref_usage: r.usage,
      ref_ms: r.ms,
    });
  });
  if (!rows.length) {
    const why = Object.entries(skipped).map(([k, n]) => `${n} ${SKIP_REASONS[k]}`).join(", ");
    throw new InputError(`--logs ${basename(file)}: no conversation clearbar can replay${why ? " (" + why + ")" : ""}. It reads OpenAI chat logs (one JSON object per line with "messages" ending in the assistant reply, or { request: { messages }, response: { choices } }), a Langfuse observations export (JSONL or JSON) and a Helicone export made with npx @helicone/export --include-body.`);
  }
  const models = {};
  for (const r of rows) if (r.ref_model) models[r.ref_model] = (models[r.ref_model] || 0) + 1;
  const top = Object.entries(sources).sort((a, b) => b[1] - a[1])[0][0];
  const format = { openai: "openai-chat-log", langfuse: "langfuse-observations", helicone: "helicone-requests" }[top];
  return { format, rows, skipped, models };
}

/**
 * M10 pass 4 item 1: how much of the baseline's cost was read and how much guessed. The line printed after the row count;
 * when any row is estimated it says that the current model's cost is a floor (text length cannot see reasoning tokens).
 */
export function usageLine(rows) {
  const n = rows.length, read = rows.filter((r) => r.ref_usage).length, est = n - read;
  let s = `usage read from the log on ${read} of ${n} row${n === 1 ? "" : "s"}`;
  if (est) s += `; ${est} row${est === 1 ? "" : "s"} estimated from text length: reasoning tokens are not visible, so your current model's cost is a floor`;
  return s + ".";
}

/** The printed line for skipped rows; "" when none were skipped. */
export function skippedLine(skipped) {
  const parts = Object.entries(skipped).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${SKIP_REASONS[k] || k}`);
  if (!parts.length) return "";
  const total = Object.values(skipped).reduce((s, n) => s + n, 0);
  return `skipped ${total} logged call${total === 1 ? "" : "s"} clearbar cannot replay yet: ${parts.join(", ")}.`;
}

/**
 * Picks the baseline: --baseline if given, else the model behind more than half the logged calls. Rows from other models are dropped and
 * counted. Returns { baseline, rows, skipped } or throws with the line to type.
 */
export function pickBaseline(data, ids, flag) {
  const named = Object.entries(data.models).sort((a, b) => b[1] - a[1]);
  let baseline, note = null;
  if (flag) {
    baseline = String(flag);
    if (!ids.has(baseline)) return { error: "not_listed", baseline };
  } else {
    if (!named.length) throw new InputError("--logs: the log does not say which model wrote the replies; add --baseline <OpenRouter id of that model>, e.g. --baseline openai/gpt-6.1-terra");
    // M10 pass 1 item 5: the model behind more than half the calls is the one to replace; a close split still asks.
    const total = named.reduce((t, [, n]) => t + n, 0);
    if (named.length > 1 && named[0][1] * 2 <= total) throw new InputError(`--logs: the log has replies from ${named.length} models (${named.map(([m, n]) => `${m}: ${n}`).join(", ")}). Add --baseline <OpenRouter id> to pick the one you want to replace; rows from the others are skipped.`);
    baseline = resolveModel(named[0][0], ids);
    if (!baseline) {
      // CHE-547 finding 2: never "openai/openai/..."; the vendor prefix is a guess only for a bare id, else the nearest listed ids.
      const got = named[0][0];
      const near = suggest([...ids].map((id) => ({ id })), got);
      const hint = near.length ? `; nearest listed (check it is the same model): ${near.join(", ")}` : got.includes("/") ? "" : `, e.g. --baseline openai/${got}`;
      throw new InputError(`--logs: the logged model "${got}" is not on the OpenRouter list under that name, and the guard data has no last price for it; add --baseline <its OpenRouter id>${hint}`);
    }
    if (named.length > 1) note = `baseline ${baseline} (${named[0][1]} of ${total} calls; --baseline to choose another)`;
  }
  const skipped = { ...data.skipped };
  const rows = data.rows.filter((r) => {
    if (!r.ref_model) return true;
    const ok = r.ref_model === baseline || resolveModel(r.ref_model, ids) === baseline || resolveModel(r.ref_model, new Set([baseline])) === baseline;
    if (!ok) skipped.other_model = (skipped.other_model || 0) + 1;
    return ok;
  });
  if (!rows.length) throw new InputError(`--logs: no logged row was written by ${baseline}; the log names ${named.map(([m]) => m).join(", ")}`);
  return { baseline, rows, skipped, note };
}
