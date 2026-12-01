// The run engine: one cell = one (model, row). Retries happen only on a validator failure or a
// transient API error and every attempt's cost is counted; a valid-but-wrong answer is final.
import { createHash } from "node:crypto";
import { judgeOne, sameMessages } from "./judge.mjs";
import { validateLabel, scoreExact, parseJsonLoose, scoreJsonFields, groundExpected, scoreToolCall, checkAsserts } from "./score.mjs";

export class FatalRunError extends Error {}

const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

export const wordCount = (s) => (String(s).trim().match(/\S+/g) || []).length;

export function renderMessages(config, row) {
  // logs: the logged conversation up to the logged reply, sent as it was (system turn included)
  if (config.task === "logs") return row.messages;
  if (config.task === "match") {
    // the buyer's own prompt: a system prompt (may be empty) and the row's input as the user turn
    const msgs = [];
    if (config.system_prompt) msgs.push({ role: "system", content: config.system_prompt });
    msgs.push({ role: "user", content: String(row.input) });
    return msgs;
  }
  if (config.task === "summarisation") {
    return [
      { role: "system", content: config.system_prompt },
      { role: "user", content: "Article:\n" + row.input },
    ];
  }
  if (config.task === "classification") {
    const sys = config.system_prompt + "\n\nLabels:\n" + config.labels.join("\n");
    return [
      { role: "system", content: sys },
      { role: "user", content: row.input },
    ];
  }
  if (config.task === "tool-call") {
    const o = JSON.parse(row.input);
    return [
      { role: "system", content: config.system_prompt + "\n\nTools:\n" + o.tools.map((t) => JSON.stringify(t)).join("\n") },
      { role: "user", content: "Conversation:\n" + o.conversation },
    ];
  }
  // extraction: input is a JSON string {schema, text}
  let schema = "", text = row.input;
  try {
    const o = JSON.parse(row.input);
    schema = JSON.stringify(o.schema);
    text = o.text;
  } catch { /* fall through with raw input */ }
  return [
    { role: "system", content: config.system_prompt },
    { role: "user", content: "JSON schema:\n" + schema + "\n\nText:\n" + text },
  ];
}

export function cellKey(config, model, row) {
  const h = createHash("sha256");
  h.update(JSON.stringify([
    row.id, row.input, row.expected, model, config.system_prompt, config.temperature,
    config.max_tokens, config.scorer_version || null, config.model_extra && config.model_extra[model], config.retries, config.labels || null,
    ...(row.asserts ? [row.asserts] : []),
    ...(row.messages ? [row.messages] : []),
    ...(config.judge ? [config.judge.model, config.judge.rubric, config.judge.body || null, config.judge.max_tokens ?? null, config.max_words || null] : []),
  ]));
  return h.digest("hex").slice(0, 32);
}

function judge(config, output, row) {
  // M10 part 3: a free-text logged reply is graded by the same-answer judge; here only an empty reply is invalid
  if (config.task === "logs" && row.ref_kind === "text") {
    if (String(output).trim() === "") return { valid: false, reason: "empty output" };
    return { valid: true, pass: null, reason: "" };
  }
  if (config.task === "match" || config.task === "logs") {
    const a = checkAsserts(output, row);
    if (!a.valid) return { valid: false, reason: a.reason };
    return { valid: true, pass: a.pass, reason: a.reason };
  }
  if (config.task === "summarisation") {
    // validity only: a usable summary is non-empty and within the word limit; quality is the judge's call
    if (String(output).trim() === "") return { valid: false, reason: "empty output" };
    const w = wordCount(output);
    if (config.max_words && w > config.max_words) return { valid: false, reason: "over the limit: " + w + " words (max " + config.max_words + ")" };
    return { valid: true, pass: null, reason: "" };
  }
  if (config.task === "classification") {
    const v = validateLabel(output, config.labels);
    if (!v.ok) return { valid: false, reason: v.reason };
    const pass = scoreExact(v.value, row.expected);
    return { valid: true, pass, reason: pass ? "" : "predicted " + v.value };
  }
  const p = parseJsonLoose(output);
  if (!p.ok) return { valid: false, reason: p.reason };
  if (config.task === "tool-call") {
    if (typeof p.value.name !== "string") return { valid: false, reason: "no tool name in the call" };
    const s = scoreToolCall(p.value, row.expected, JSON.parse(row.input).tools);
    return { valid: true, pass: s.pass, reason: s.pass ? "" : "wrong: " + s.wrong.join(", ") };
  }
  let text = row.input;
  try { text = JSON.parse(row.input).text; } catch { /* raw input */ }
  const s = scoreJsonFields(p.value, groundExpected(row.expected, text));
  return { valid: true, pass: s.pass, reason: s.pass ? "" : "wrong fields: " + s.wrong.join(", ") };
}

function attemptCost(res, model, prices) {
  if (res.usage && typeof res.usage.cost === "number") return { cost: res.usage.cost, estimated: false };
  const pr = prices && prices[model];
  if (pr && res.usage && res.usage.prompt_tokens != null) {
    return { cost: res.usage.prompt_tokens * pr.prompt + (res.usage.completion_tokens || 0) * pr.completion, estimated: true };
  }
  return { cost: 0, estimated: true };
}

/**
 * Log mode: the baseline's answer is the logged reply. It is not called again; its cost is the logged token usage at
 * today's price (estimated from the text length when the log has no usage). logged: true keeps it out of the spend.
 */
export function loggedCell(config, row, prices) {
  const pr = prices && prices[config.baseline];
  const est = !row.ref_usage;
  const pt = est ? Math.ceil(row.messages.map((m) => m.content).join("\n").length / 4) + 8 : row.ref_usage.prompt_tokens;
  const ct = est ? Math.ceil(String(row.reference).length / 4) + 1 : row.ref_usage.completion_tokens;
  const cost = pr ? pt * pr.prompt + ct * pr.completion : 0;
  return {
    key: cellKey(config, config.baseline, row),
    rowId: row.id,
    model: config.baseline,
    attempts: [{ ms: row.ref_ms || 0, cost, cost_estimated: est || !pr, status: 200, valid: true, logged: true }],
    success: true,
    outcome: "pass",
    reason: "",
    output: row.reference,
    cost,
    logged: true,
    ms: row.ref_ms || 0,
  };
}

export async function runCell({ config, model, row, transport, prices, sleep = sleepReal }) {
  if (config.task === "logs" && model === config.baseline) return loggedCell(config, row, prices);
  const messages = renderMessages(config, row);
  const extra = (config.model_extra && config.model_extra[model]) || undefined;
  const maxTokens = (extra && extra.max_tokens) || config.max_tokens;
  const attempts = [];
  let last = null, judgeInfo = null;
  for (let a = 0; a <= config.retries; a++) {
    const res = await transport({ model, messages, max_tokens: maxTokens, temperature: config.temperature, extra: extra && extra.body });
    if (!res.ok && (res.status === 401 || res.status === 402)) {
      throw new FatalRunError("OpenRouter refused the request (HTTP " + res.status + "): " + res.error);
    }
    const { cost, estimated } = res.ok ? attemptCost(res, model, prices) : { cost: 0, estimated: false };
    const rec = { ms: res.ms, cost, cost_estimated: estimated, status: res.status };
    if (!res.ok) {
      rec.error = res.error;
      attempts.push(rec);
      last = { outcome: "error", reason: res.error, output: "" };
      const transient = res.status === 0 || res.status === 429 || res.status >= 500;
      if (!transient) break;
      await sleep(1000 * 2 ** a);
      continue;
    }
    const j = judge(config, res.text, row);
    rec.valid = j.valid;
    attempts.push(rec);
    const sameJudge = config.task === "logs" && row.ref_kind === "text";
    if (j.valid && sameJudge && !config.judge) { last = { outcome: "unjudged", reason: "free text: no calibrated judge", output: res.text }; break; }
    if (j.valid && (config.task === "summarisation" || sameJudge)) {
      // the judge's cost is kept out of cell.cost so the page can report candidates and judge separately
      const jr = sameJudge
        ? await judgeOne({ judge: config.judge, messages: sameMessages(config.judge, row.input, row.reference, res.text.trim()), transport, sleep })
        : await judgeOne({ judge: config.judge, article: row.input, summary: res.text.trim(), transport, sleep });
      judgeInfo = { cost: jr.cost, calls: jr.calls, pass: jr.pass };
      if (jr.pass === null) last = { outcome: "unjudged", reason: "judge gave no PASS/FAIL: " + jr.reply, output: res.text };
      else last = { outcome: jr.pass ? "pass" : "wrong", reason: jr.pass ? "" : "judge: FAIL", output: res.text };
      break;
    }
    if (j.valid) {
      last = { outcome: j.pass ? "pass" : "wrong", reason: j.reason, output: res.text };
      break;
    }
    last = { outcome: "invalid", reason: j.reason, output: res.text };
  }
  const success = last.outcome === "pass";
  return {
    key: cellKey(config, model, row),
    rowId: row.id,
    model,
    attempts,
    success,
    outcome: last.outcome,
    reason: last.reason,
    output: last.output,
    cost: attempts.reduce((s, x) => s + x.cost, 0),
    ...(judgeInfo ? { judge_cost: judgeInfo.cost, judge_calls: judgeInfo.calls, judge_pass: judgeInfo.pass } : {}),
    // latency of the whole cell: all attempts, since a retry is time the user waits
    ms: attempts.reduce((s, x) => s + (x.ms || 0), 0),
  };
}

/**
 * Run every (model, row) cell with a small concurrency pool. `cache` maps cell key -> cell and is
 * consulted first, so a re-run spends only on new or changed cells. Stops launching new cells once
 * total spend reaches config.spend_cap_usd.
 */
export async function runAll({ config, models, rows, transport, prices, cache = new Map(), concurrency = 6, sleep, onProgress, onCell }) {
  const jobs = [];
  for (const row of rows) for (const model of models) jobs.push({ row, model });
  // Log mode: the baseline's logged replies are read, not called, so progress counts only the calls the run makes.
  const counted = (j) => !(config.task === "logs" && j.model === config.baseline);
  const progressTotal = jobs.filter(counted).length;
  const cells = [];
  let spent = 0;
  let i = 0, capped = false, fatal = null, done = 0;
  async function worker() {
    while (!fatal) {
      const idx = i++;
      if (idx >= jobs.length) return;
      const { row, model } = jobs[idx];
      const key = cellKey(config, model, row);
      let cell = cache.get(key);
      if (!cell) {
        if (config.spend_cap_usd != null && spent >= config.spend_cap_usd) { capped = true; continue; }
        try {
          cell = await runCell({ config, model, row, transport, prices, sleep });
        } catch (e) {
          if (e instanceof FatalRunError) { fatal = e; return; }
          throw e;
        }
        if (!cell.logged) spent += cell.cost + (cell.judge_cost || 0);
        cache.set(key, cell);
        if (onCell) onCell(cell);
      }
      cells.push(cell);
      if (!counted(jobs[idx])) continue;
      done++;
      if (onProgress && (done % 25 === 0 || done === progressTotal)) onProgress({ done, total: progressTotal, spent });
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (fatal) throw fatal;
  return { cells, spent, capped, total: jobs.length };
}
