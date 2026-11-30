// The calibrated judge for summarisation. A judge model grades one summary of one article against a
// rubric (PASS/FAIL, reference-free, like the SummEval annotators). Before it is allowed to grade
// candidates it grades summaries that experts already rated; the agreement with those labels is the
// "judge agreement" badge. An unusable reply counts as a disagreement, so the judge has to answer.
import { createHash } from "node:crypto";
import { FatalRunError } from "./engine.mjs";

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const sleepReal = (ms) => new Promise((r) => setTimeout(r, ms));

export const AGREEMENT_BAR = 0.8;

/** Everything that changes what the judge says: a reused reply must come from the same rubric, settings and model. */
export const judgeFingerprint = (judge) =>
  createHash("sha256").update(JSON.stringify([judge.model, judge.rubric, judge.body || null, judge.max_tokens ?? null])).digest("hex").slice(0, 16);

export function judgeMessages(judge, article, summary) {
  return [
    { role: "system", content: "You grade one summary of a news article against a rubric. Reply with exactly PASS or FAIL and nothing else.\n\nRubric:\n" + judge.rubric },
    { role: "user", content: "Article:\n" + article + "\n\nSummary to grade:\n" + summary },
  ];
}

export function parseVerdict(text) {
  const m = /^\s*\W*(PASS|FAIL)\b/i.exec(String(text || ""));
  return m ? m[1].toUpperCase() === "PASS" : null;
}

/** One judge call with retries on an unusable reply or a transient error. Cost of every call is summed. */
export async function judgeOne({ judge, article, summary, transport, sleep = sleepReal }) {
  const retries = judge.retries ?? 2;
  let cost = 0, calls = 0, pass = null, last = "";
  for (let a = 0; a <= retries; a++) {
    const res = await transport({ model: judge.model, messages: judgeMessages(judge, article, summary), max_tokens: judge.max_tokens ?? 16, temperature: 0, extra: judge.body });
    calls++;
    if (!res.ok && (res.status === 401 || res.status === 402)) throw new FatalRunError("OpenRouter refused the judge request (HTTP " + res.status + "): " + res.error);
    if (res.ok) {
      if (res.usage && typeof res.usage.cost === "number") cost += res.usage.cost;
      last = res.text;
      pass = parseVerdict(res.text);
      if (pass !== null) break;
    } else {
      last = res.error;
      const transient = res.status === 0 || res.status === 429 || res.status >= 500;
      if (!transient) break;
      await sleep(1000 * 2 ** a);
    }
  }
  return { pass, cost, calls, reply: String(last).slice(0, 80) };
}

export function scoreAgreement(pairs) {
  const n = pairs.length;
  const agree = pairs.filter((p) => p.judge === p.human).length;
  const hf = pairs.filter((p) => !p.human), hp = pairs.filter((p) => p.human);
  const falsePasses = hf.filter((p) => p.judge === true).length;
  const falseFails = hp.filter((p) => p.judge === false).length;
  return {
    n, agree,
    agreement: n ? r4(agree / n) : null,
    false_pass_rate: hf.length ? r4(falsePasses / hf.length) : null,
    false_fail_rate: hp.length ? r4(falseFails / hp.length) : null,
    human_passes: hp.length, human_fails: hf.length, false_passes: falsePasses, false_fails: falseFails,
  };
}

/**
 * items: [{article, system, summary, scores, human_pass}], articles: Map id -> article text.
 * Returns the calibration block stored in the result JSON.
 */
export async function calibrate({ judge, items, articles, transport, cache = new Map(), concurrency = 6, sleep }) {
  const out = new Array(items.length);
  let i = 0, fatal = null;
  async function worker() {
    while (!fatal) {
      const idx = i++;
      if (idx >= items.length) return;
      const it = items[idx];
      const key = "cal:" + judge.model + ":" + it.article + ":" + it.system + ":" + judgeFingerprint(judge);
      let r = cache.get(key);
      if (!r) {
        try {
          r = await judgeOne({ judge, article: articles.get(it.article), summary: it.summary, transport, sleep });
        } catch (e) { if (e instanceof FatalRunError) { fatal = e; return; } throw e; }
        cache.set(key, { key, ...r });
      }
      out[idx] = r;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (fatal) throw fatal;
  const pairs = items.map((it, k) => ({ human: it.human_pass, judge: out[k].pass === null ? !it.human_pass : out[k].pass }));
  const s = scoreAgreement(pairs);
  const unclear = out.filter((r) => r.pass === null).length;
  const cost = out.reduce((a, r) => a + r.cost, 0);
  return {
    ...s,
    unclear,
    calls: out.reduce((a, r) => a + r.calls, 0),
    cost_usd: r6(cost),
    calibrated: s.agreement != null && s.agreement >= AGREEMENT_BAR,
    disagreements: items.map((it, k) => ({ article: it.article, system: it.system, human: it.human_pass, judge: out[k].pass, scores: it.scores, summary: it.summary }))
      .filter((d) => d.judge !== d.human),
  };
}
