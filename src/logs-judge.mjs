// M10 part 3: free-text rows of a log run. Labels and JSON are compared directly; a longer free-text reply needs a
// judge ("same answer as the logged reply?"). The judge (default: the logged model itself) must first pass the
// label-free check in lib/judge.mjs. If it does not, or there are too few free-text rows to check it, those rows are
// not judged: they are left out of the run and counted, never scored by a guess.
import { calibrateSame, SAME_ANSWER_RUBRIC, SAME_CHECK_MIN } from "../lib/judge.mjs";

/**
 * rows: the log rows; judgeModel: an OpenRouter id. Returns { rows, judge|null, calibration|null, not_judged, line }.
 * cache: a Map consulted and filled by the check (its new entries are in calibration.fresh, for the checkpoint).
 */
export async function prepareTextRows({ rows, judgeModel, transport, cache = new Map(), concurrency = 6, sleep }) {
  const text = rows.filter((r) => r.ref_kind === "text");
  if (!text.length) return { rows, judge: null, calibration: null, not_judged: 0, line: null };
  const rest = rows.filter((r) => r.ref_kind !== "text");
  const judge = { model: judgeModel, rubric: SAME_ANSWER_RUBRIC, max_tokens: 16, retries: 2 };
  const drop = (why, calibration = null) => ({
    rows: rest, judge: null, calibration, not_judged: text.length,
    line: `${text.length} free-text row${text.length === 1 ? "" : "s"} not judged (${why}); they are left out of this run.`,
  });
  if (text.length < SAME_CHECK_MIN) return drop(`fewer than ${SAME_CHECK_MIN} free-text rows, too few to check a judge on`);
  const cal = await calibrateSame({ judge, rows: text, transport, cache, concurrency, sleep });
  const score = `${cal.agree} of ${cal.n} checks right: said "same" on ${cal.false_pass_rate == null ? "?" : Math.round(cal.false_pass_rate * 100)}% of mismatched pairs, "differs" on ${cal.false_fail_rate == null ? "?" : Math.round(cal.false_fail_rate * 100)}% of identical ones`;
  if (!cal.enough) return drop(`their logged replies are too alike to check a judge on`, cal);
  if (!cal.calibrated) return drop(`the judge ${judgeModel} failed the check: ${score}`, cal);
  return {
    rows, judge, calibration: cal, not_judged: 0,
    line: `${text.length} free-text row${text.length === 1 ? "" : "s"} graded by ${judgeModel} ("same answer as the logged reply?"); it passed the check first: ${score}.`,
  };
}

/**
 * M10 pass 1 item 3 (CHE-544): the default judge is the logged model, unless the guard data gives it a shutdown date
 * and a replacement on the list. Then the replacement judges, so a late run still grades its free-text rows.
 * guard: a clearbar.guard.v1 object (or null); ids: the OpenRouter ids on the list. Returns { model, why|null }.
 */
export function defaultJudge(baseline, guard, ids) {
  const m = guard && Array.isArray(guard.models) ? guard.models.find((x) => x.id === baseline || x.c === baseline) : null;
  const date = m && (m.shutdown || m.exp);
  if (date && m.replacement_id && m.replacement_id !== baseline && ids.has(m.replacement_id)) {
    return { model: m.replacement_id, why: `${baseline} shuts down ${date}` };
  }
  return { model: baseline, why: null };
}

/**
 * M10 pass 1 (found by the Builder): after a shutdown the logged model may leave the OpenRouter list, though log mode
 * never calls it. The guard data keeps its last listed price (in/out per million tokens), which is all a log run needs.
 * Returns a model-list entry for it, or null when the guard data does not know it.
 */
export function offListModel(name, guard, resolve) {
  if (!guard || !name) return null;
  // CHE-547: retired_models (build-guard) holds the last listed row of each model gone from the list; `retired` is ids only.
  const all = [...(Array.isArray(guard.models) ? guard.models : []), ...(Array.isArray(guard.retired_models) ? guard.retired_models : []), ...(Array.isArray(guard.retired) ? guard.retired.filter((x) => x && typeof x === "object") : [])];
  const m = all.find((x) => x && (x.id === name || x.c === name)) || all.find((x) => x && x.id && resolve(name, new Set([x.id])) === x.id);
  if (!m || !Number.isFinite(Number(m.in)) || !Number.isFinite(Number(m.out)) || m.in == null || m.out == null) return null;
  return {
    id: m.id, name: m.name || m.id, off_list: true, shutdown: m.shutdown || m.exp || null, last_listed: m.last_listed || null, in: Number(m.in), out: Number(m.out),
    pricing: { prompt: String(Number(m.in) / 1e6), completion: String(Number(m.out) / 1e6) },
  };
}
