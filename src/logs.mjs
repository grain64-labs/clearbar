// `clearbar run --logs export.jsonl`: production chat logs as rows, no labelling. Each logged conversation is sent
// as-is to every candidate (up to the logged reply); the logged reply is the reference and the logged model is the
// baseline, which is NOT called again: its cost comes from the logged token usage at today's price.
//
// Shapes read (one JSON object per line, or a .json list of them):
//   A. OpenAI chat format: { messages: [...system, user, ..., assistant], model?, usage? }  (the last turn is the logged reply)
//   B. request/response:   { request: { model, messages }, response: { model, choices: [{ message }], usage } }
//                          (response.body is read too, for wrappers that nest the HTTP body)
//   C. merged:             { model, messages: [...up to the last user turn], choices: [{ message }], usage }
// Rows v1 cannot replay are skipped and counted, never dropped silently: a reply that is a tool call, a conversation
// with tool turns in it, image or audio content, an error response, an empty reply, and lines of no known shape.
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
};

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
  const u = usage && typeof usage === "object" && Number.isFinite(Number(usage.prompt_tokens))
    ? { prompt_tokens: Number(usage.prompt_tokens), completion_tokens: Number(usage.completion_tokens) || 0 }
    : null;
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
  recs.forEach((o, i) => {
    const r = readRecord(o);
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
    throw new InputError(`--logs ${basename(file)}: no conversation clearbar can replay${why ? " (" + why + ")" : ""}. It reads OpenAI chat logs: one JSON object per line with "messages" ending in the assistant reply, or { request: { messages }, response: { choices } }.`);
  }
  const models = {};
  for (const r of rows) if (r.ref_model) models[r.ref_model] = (models[r.ref_model] || 0) + 1;
  return { format: "openai-chat-log", rows, skipped, models };
}

/** The printed line for skipped rows; "" when none were skipped. */
export function skippedLine(skipped) {
  const parts = Object.entries(skipped).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${SKIP_REASONS[k] || k}`);
  if (!parts.length) return "";
  const total = Object.values(skipped).reduce((s, n) => s + n, 0);
  return `skipped ${total} logged call${total === 1 ? "" : "s"} clearbar cannot replay yet: ${parts.join(", ")}.`;
}

/**
 * Picks the baseline: --baseline if given, else the one model the log names. Rows from other models are dropped and
 * counted. Returns { baseline, rows, skipped } or throws with the line to type.
 */
export function pickBaseline(data, ids, flag) {
  const named = Object.entries(data.models).sort((a, b) => b[1] - a[1]);
  let baseline;
  if (flag) {
    baseline = String(flag);
    if (!ids.has(baseline)) return { error: "not_listed", baseline };
  } else {
    if (!named.length) throw new InputError("--logs: the log does not say which model wrote the replies; add --baseline <OpenRouter id of that model>, e.g. --baseline openai/gpt-6.1-terra");
    if (named.length > 1) throw new InputError(`--logs: the log has replies from ${named.length} models (${named.map(([m, n]) => `${m}: ${n}`).join(", ")}). Add --baseline <OpenRouter id> to pick the one you want to replace; rows from the others are skipped.`);
    baseline = resolveModel(named[0][0], ids);
    if (!baseline) throw new InputError(`--logs: the logged model "${named[0][0]}" is not on the OpenRouter list under that name; add --baseline <its OpenRouter id>, e.g. --baseline openai/${named[0][0]}`);
  }
  const skipped = { ...data.skipped };
  const rows = data.rows.filter((r) => {
    if (!r.ref_model) return true;
    const ok = r.ref_model === baseline || resolveModel(r.ref_model, ids) === baseline || resolveModel(r.ref_model, new Set([baseline])) === baseline;
    if (!ok) skipped.other_model = (skipped.other_model || 0) + 1;
    return ok;
  });
  if (!rows.length) throw new InputError(`--logs: no logged row was written by ${baseline}; the log names ${named.map(([m]) => m).join(", ")}`);
  return { baseline, rows, skipped };
}
