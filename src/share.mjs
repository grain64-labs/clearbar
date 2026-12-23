// `clearbar share` turns clearbar-result.json (or clearbar-labelled.json) into one link a manager
// can open. What leaves the machine is a share document (clearbar.share.v1) built here: the verdict lines as the terminal
// prints them, the table, the saving, and the failed (or differing) rows' replies. Inputs and expected answers go only
// with --with-inputs. The key is never read here; a body holding anything shaped like a key is not sent at all
// (the server refuses it too). The delete token is printed once and kept in .clearbar/shares.json (mode 600).
import { effortLine } from "./effort.mjs";
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from "node:fs";
import { resolve, basename } from "node:path";
import { summarize, terminal, costUnit, pc, usd, shareLine } from "./verdict.mjs";
import { agreementTerminal } from "./agreement.mjs";
import { VERSION } from "./version.mjs";

export class ShareError extends Error {}

export const SHARE_ORIGIN = "https://clearbar.grain64.com";
export const SHARE_MAX_ROWS = 60;
export const SHARE_MAX_BYTES = 512 * 1024;
// Shapes that look like an API key: a share is refused if any row matches.
const KEY_RES = [/sk-or-/i, /sk-(proj|ant|live)-[A-Za-z0-9_-]{8,}/, /\bsk-[A-Za-z0-9]{32,}/, /\bAIza[0-9A-Za-z_-]{30,}/];
export const hasKey = (text) => KEY_RES.some((re) => re.test(text));

export { shareLine };

const clip = (s, n) => { if (s == null) return null; s = String(s); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const txt = (v) => (v == null ? null : typeof v === "string" ? v : JSON.stringify(v));

/** The block of verdict lines (from "VERDICT:" or "AGREEMENT:" to the next blank line), first line first. */
function headlineFrom(text) {
  const L = text.split("\n");
  let i = L.findIndex((l) => /^(VERDICT|AGREEMENT):/.test(l));
  if (i < 0) return [];
  const pre = [];
  if (i > 0 && /^TOO FEW ROWS:/.test(L[i - 1])) pre.push(L[i - 1]);
  const out = [];
  for (; i < L.length && L[i].trim() !== ""; i++) out.push(L[i].trim());
  return [out[0], ...pre, ...out.slice(1)].filter(Boolean).slice(0, 14);
}

// a shared verdict got at a chosen reasoning effort says so (the server keeps at most 14 headline lines of 600).
const withEffort = (lines, effort) => (effort ? [...lines.slice(0, 13), clip(effortLine(effort), 600)] : lines);

/** The share document for a result file's JSON. Pure: no I/O. */
export function shareDoc(result, { withInputs = false } = {}) {
  if (!result || result.schema !== "clearbar.verdict.v1" || !Array.isArray(result.models)) throw new ShareError("that file is not a clearbar result (clearbar-result.json or clearbar-labelled.json from clearbar run, rescore or verdict).");
  const cb = result.clearbar || {};
  const agreement = result.mode === "agreement";
  const base = {
    schema: "clearbar.share.v1",
    cli_version: VERSION,
    title: clip(result.title || "Clearbar verdict", 120),
    mode: agreement ? "agreement" : "labelled",
    kind: String((result.verdict && result.verdict.kind) || "keep").slice(0, 24),
    simulated: !!cb.simulated,
    ran_at: String(result.ran_at || "").slice(0, 32),
    prices_at: result.price_snapshot_at ? String(result.price_snapshot_at).slice(0, 32) : null,
    rows: (result.dataset && result.dataset.rows) || 0,
    bar: result.threshold,
    margin: result.margin ?? 0.05,
    baseline: result.baseline,
  };
  if (agreement) {
    const lead = result.decisions_lead || (result.verdict && result.verdict.model) || null;
    const bill = cb.bill_per_month || null;
    const dis = (result.disagreements || []).filter((d) => d.required || (lead && d.answers && d.answers.some((a) => a.model === lead && !a.agrees)));
    const shown = dis.slice(0, SHARE_MAX_ROWS).map((d) => {
      const a = (d.answers || []).find((x) => x.model === lead) || {};
      const o = { row: clip(d.row, 80), model: lead, outcome: a.outcome && a.outcome !== "wrong" ? clip(a.outcome, 24) : null, output: clip(txt(a.output), 600), reference: clip(txt(d.reference), 600) };
      if (withInputs) o.input = clip(txt(d.input), 2000);
      return o;
    });
    const sorted = [...result.models].sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_1k_tasks ?? 1e9) - (b.cost_per_1k_tasks ?? 1e9)));
    return {
      ...base,
      pick: null,
      lead,
      headline: withEffort(headlineFrom(agreementTerminal(result, { bill })), result.effort),
      cost_label: "$/1k tasks",
      table: sorted.slice(0, 24).map((m) => ({
        model: m.model, baseline: !!m.is_baseline,
        passed: m.is_baseline ? "logged" : `${m.agreement.agree}/${m.agreement.rows}`,
        rate: m.is_baseline ? "the reference" : `${pc(m.agreement.rate)} (${pc(m.agreement.lower_bound)})`,
        cost: usd(m.cost_per_1k_tasks), tries: m.is_baseline ? "-" : m.attempts_per_task.toFixed(2), same: null,
      })),
      saving: null, // agreement never prices a saving
      monthly: null,
      bill_arg: bill ? `${bill}/mo` : null,
      rows_kind: "disagreements",
      rows_total: dis.length,
      shown,
    };
  }
  const billUsd = cb.bill && cb.bill.bill_usd ? cb.bill.bill_usd : null;
  const sum = summarize(result, { volume: cb.volume_per_month || null, bill: billUsd });
  const u = costUnit(result);
  const pick = sum.pick ? sum.pick.model : sum.gone && sum.gone.pick ? sum.gone.pick.model : null;
  const sorted = [...result.models].sort((a, b) => (b.is_baseline - a.is_baseline) || ((a.cost_per_success ?? 1e9) - (b.cost_per_success ?? 1e9)));
  const failures = result.failures || {};
  const of = [...new Set([pick, result.baseline].filter(Boolean))];
  const all = of.flatMap((m) => (failures[m] || []).map((f) => ({ ...f, model: m })));
  const shown = all.slice(0, SHARE_MAX_ROWS).map((f) => {
    const o = { row: clip(f.row, 80), model: f.model, outcome: f.outcome ? clip(f.outcome, 24) : null, output: clip(txt(f.got), 600), reference: null };
    if (withInputs) { o.input = clip(txt(f.input), 2000); o.expected = clip(txt(f.expected), 600); }
    return o;
  });
  return {
    ...base,
    pick,
    lead: null,
    headline: withEffort(headlineFrom(terminal(result, sum)), result.effort),
    cost_label: u.col,
    table: sorted.slice(0, 24).map((m) => ({
      model: m.model, baseline: !!m.is_baseline, passed: `${m.successes}/${m.cells}`,
      rate: `${pc(m.pass_rate)} (${pc(m.wilson_lo)}-${pc(m.wilson_hi)})`, cost: u.fmt(m.cost_per_success, m), tries: m.attempts_per_task.toFixed(2),
      same: m.is_baseline ? "baseline" : m.paired ? (m.paired.non_inferior ? `yes (lost ${m.paired.b}, won ${m.paired.c})` : `not shown to match (lost ${m.paired.b}, won ${m.paired.c})`) : null,
    })),
    saving: sum.bill || null,
    monthly: sum.monthly && sum.monthly.pick_usd != null ? sum.monthly : null,
    bill_arg: billUsd ? `${billUsd}/mo` : null,
    rows_kind: "failures",
    rows_total: all.length,
    shown,
  };
}

/** The request body, checked here before anything leaves the machine. */
export function shareBody(result, { withInputs = false } = {}) {
  const text = JSON.stringify({ report: shareDoc(result, { withInputs }), with_inputs: !!withInputs });
  if (hasKey(text)) throw new ShareError(`nothing was sent: ${withInputs ? "the rows" : "a model reply in this result"} hold${withInputs ? "" : "s"} something shaped like an API key (sk-or-...). Remove it from your data and run again${withInputs ? ", or share without --with-inputs" : ""}.`);
  if (text.length > SHARE_MAX_BYTES) throw new ShareError(`nothing was sent: the share is over ${SHARE_MAX_BYTES / 1024} KB${withInputs ? "; try without --with-inputs" : ""}.`);
  return text;
}

function origin(env) {
  const o = (env.CLEARBAR_SHARE_URL || SHARE_ORIGIN).replace(/\/+$/, "");
  if (!/^https:\/\//.test(o) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(o)) throw new ShareError(`CLEARBAR_SHARE_URL must be https (got ${o}).`);
  return o;
}

const storeFile = (cwd) => resolve(cwd, ".clearbar", "shares.json");
function readStore(cwd) {
  try { const j = JSON.parse(readFileSync(storeFile(cwd), "utf8")); return Array.isArray(j.shares) ? j : { shares: [] }; } catch { return { shares: [] }; }
}
function writeStore(cwd, store) {
  mkdirSync(resolve(cwd, ".clearbar"), { recursive: true });
  writeFileSync(storeFile(cwd), JSON.stringify(store, null, 2) + "\n", { mode: 0o600 });
  try { chmodSync(storeFile(cwd), 0o600); } catch { /* best effort on filesystems without modes */ }
}

async function call(fetchFn, url, init) {
  let res;
  try { res = await fetchFn(url, init); } catch (e) { throw new ShareError(`could not reach ${new URL(url).host} (${e && e.message ? e.message : e}). Nothing was shared.`); }
  let j = null;
  try { j = await res.json(); } catch { /* not JSON */ }
  return { status: res.status, j: j || {} };
}

/** clearbar share [file] [--with-inputs] | clearbar share --delete <id> [--token <t>] */
export async function shareCommand(args, { env = process.env, cwd = process.cwd(), fetch: fetchFn = globalThis.fetch, out = console.log } = {}) {
  const base = origin(env);
  if (args.delete !== undefined) {
    const id = typeof args.delete === "string" ? args.delete : "";
    if (!/^[a-z0-9]{12}$/.test(id)) throw new ShareError("--delete needs the page id, e.g. clearbar share --delete k3m9x2p7q4rt --token <token>.");
    const store = readStore(cwd);
    const saved = store.shares.find((s) => s.id === id);
    const token = typeof args.token === "string" ? args.token : saved ? saved.delete_token : "";
    if (!token) throw new ShareError(`--token is missing and .clearbar/shares.json here has no token for ${id}. Use the token clearbar share printed.`);
    const { status, j } = await call(fetchFn, `${base}/api/r/${id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ delete_token: token }) });
    if (status !== 200) throw new ShareError(`the page was not deleted (${status}): ${j.error || "no reason given"}`);
    if (saved) { saved.deleted_at = new Date().toISOString(); writeStore(cwd, store); }
    out(`Deleted: ${base}/r/${id} now says the page was deleted. Nothing of it is kept but the fact that it existed.`);
    return { id, deleted: true };
  }
  const file = args._[1] || "clearbar-result.json";
  const path = resolve(cwd, file);
  if (!existsSync(path)) throw new ShareError(`no ${basename(file)} here. Run clearbar run (or rescore) first, or name the file: clearbar share path/to/clearbar-result.json`);
  let result;
  try { result = JSON.parse(readFileSync(path, "utf8")); } catch { throw new ShareError(`${basename(file)} is not JSON.`); }
  const withInputs = args["with-inputs"] === true;
  const body = shareBody(result, { withInputs });
  const { status, j } = await call(fetchFn, `${base}/api/r`, { method: "POST", headers: { "content-type": "application/json" }, body });
  if (status !== 201 || !j.id) throw new ShareError(`the page was not made (${status}): ${j.error || "no reason given"}`);
  const store = readStore(cwd);
  store.shares.push({ id: j.id, url: j.url, delete_token: j.delete_token, file: basename(file), with_inputs: !!j.with_inputs, created_at: new Date().toISOString() });
  writeStore(cwd, store);
  const doc = JSON.parse(body).report;
  out([
    `Shared: ${j.url}`,
    `  Anyone with the link can open it. It is not listed or indexed.`,
    `  ${withInputs ? "It holds the figures, the replies and the inputs of the rows shown." : "It holds the figures and the models' replies on the rows shown; no input and no expected answer (add --with-inputs to include them)."} Never your key.`,
    `  ${doc.shown.length} row${doc.shown.length === 1 ? "" : "s"} shown${doc.rows_total > doc.shown.length ? ` of ${doc.rows_total}` : ""}.`,
    `To delete it: clearbar share --delete ${j.id} --token ${j.delete_token}`,
    `  (the token is also kept in .clearbar/shares.json)`,
  ].join("\n"));
  return j;
}
