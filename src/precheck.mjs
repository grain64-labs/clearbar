// CHE-602 (M11 pass 1 items 1-2): the switch Action's first step, before any model call.
//  (CHE-618: also the push that merges a Clearbar switch, read from its Clearbar-Switch: trailer.) Offline: no key, no
// network but `git fetch` of the pushed range's parent. It decides whether a run is worth the buyer's money:
//  - on a push, only when the push changed a model id or the rows (else 0 calls, exit 0, one summary line);
//  - only when the configured baseline is still pinned in the app. After the first switch is merged, the workflow's
//    `baseline:` still names the old id (the Action cannot edit .github/workflows); re-testing it would spend the key
//    and open nothing, so the summary names the id the app pins now and the line to change.
//  - with data and no `baseline:`, the baseline is the one OpenRouter id the app pins.
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import { spawnSync } from "node:child_process";
import { listFiles, findIds, slugResolver } from "./scan.mjs";
import { findPins, SwitchError } from "./switch.mjs";

const WORKFLOW = /^\.github\/workflows\//;
const HEAD = "## Clearbar: is a cheaper model safe to switch to?";
const list = (v) => (v && v !== true ? String(v).split(/[\s,]+/).filter(Boolean) : []);
const code = (s) => "`" + s + "`";
const where = (w) => w.slice(0, 3).map(code).join(", ") + (w.length > 3 ? ` and ${w.length - 3} more` : "");

/** The workflow file running this (GITHUB_WORKFLOW_REF), else the workflow line that names the baseline. */
function workflowOf(env, pins) {
  const m = /\/(\.github\/workflows\/[^@]+)@/.exec(env.GITHUB_WORKFLOW_REF || "");
  const pin = pins.find((p) => WORKFLOW.test(p.file));
  if (m) return { file: m[1], line: pin && pin.file === m[1] ? pin.line : null };
  if (pin) return { file: pin.file, line: pin.line };
  return { file: ".github/workflows/clearbar.yml", line: null };
}

/** An id's base: a `:variant` suffix or a dated tail (-2024-08-06, -20241022) removed, as findPins' "variant or dated form". */
export const baseId = (id) => String(id).toLowerCase().replace(/:[a-z]+$/, "").replace(/-20\d\d(?:-?\d\d){0,2}$/, "");

/**
 * Ids pinned outside the workflow files: [{ id, where, exact, variants }], variants and dated forms folded into their
 * base id. exact: the places that pin the id itself (what the switch changes); variants: the places that pin only a
 * variant or dated form (what the switch lists under "Found but not changed").
 */
export function pinnedIds(repo, paths, exclude) {
  const skip = new Set(exclude.map((f) => resolve(repo, f)));
  const files = listFiles(repo, paths).filter((f) => !skip.has(resolve(f)) && !WORKFLOW.test(relative(repo, f).split("\\").join("/")));
  const by = new Map();
  for (const e of findIds(repo, files, slugResolver()).values()) {
    const id = baseId(e.id);
    if (!by.has(id)) by.set(id, { id, where: [], exact: [], variants: [], forms: new Set() });
    const x = by.get(id);
    x.forms.add(e.id.toLowerCase().replace(/:[a-z]+$/, ""));
    x.where.push(...e.where);
    (e.id.toLowerCase() === id ? x.exact : x.variants).push(...e.where);
  }
  return [...by.values()];
}

const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return { ok: r.status === 0, out: r.stdout || "" };
};

/** On a push: { relevant, files, note }. relevant is null when the pushed range cannot be read (then the run goes ahead). */
export function pushChanges(repo, env, rows, baseline) {
  let ev;
  try { ev = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")); } catch { return { relevant: null }; }
  const before = ev.before, after = env.GITHUB_SHA || ev.after;
  if (!before || /^0+$/.test(before) || !after) return { relevant: null };
  if (!git(repo, ["cat-file", "-e", `${before}^{commit}`]).ok) git(repo, ["fetch", "-q", "--no-tags", "--depth=1", "origin", before]);
  const d = git(repo, ["diff", "--no-color", "--unified=0", "--no-renames", before, after]);
  if (!d.ok) return { relevant: null };
  const files = [], resolveTok = slugResolver(), ids = new Set();
  const bare = baseline ? baseline.split("/").pop().toLowerCase() : null;
  let idLine = null;
  for (const line of d.out.split("\n")) {
    const f = /^diff --git a\/(.+?) b\//.exec(line);
    if (f) { files.push(f[1]); continue; }
    if (!/^[+-]/.test(line) || /^(\+\+\+|---) /.test(line)) continue;
    let hit = false;
    for (const m of line.slice(1).matchAll(/[A-Za-z0-9][A-Za-z0-9._:/-]*/g)) {
      const r = resolveTok(m[0]);
      if (r) { hit = true; ids.add(baseId(r.id)); } else if (bare && m[0].toLowerCase().startsWith(bare)) { hit = true; ids.add(baseId(baseline)); }
    }
    if (hit && !idLine) idLine = files[files.length - 1];
  }
  const rowsHit = files.find((f) => rows.includes(f));
  const hm = git(repo, ["log", "-1", "--format=%s", after]);
  return { relevant: !!(rowsHit || idLine), files, ids: [...ids], rowsHit: !!rowsHit, trailers: switchTrailers(repo, ev, before, after), ev, headMessage: hm.ok ? hm.out.trim() : "",
    because: rowsHit ? `your rows (${code(rowsHit)})` : idLine ? `a model id (${code(idLine)})` : null };
}

/**
 * CHE-618 (M11 pass 3 item 1): the `Clearbar-Switch: <from> -> <to>` trailers in the pushed commits. The switch commit
 * carries one, and the pull request body carries it as an HTML comment, so a merge commit, a squash (commit or PR text)
 * and a rebase all keep it. Read from the push event's commits (a depth-1 checkout has no history), else `git log`.
 */
export const TRAILER = "Clearbar-Switch";
const TRAILER_RE = /^(?:<!--\s*)?Clearbar-Switch:\s*(\S+)\s*->\s*(\S+?)\s*(?:-->)?\s*$/gim;
export function switchTrailers(repo, ev, before, after) {
  const msgs = [...(Array.isArray(ev.commits) ? ev.commits : []), ev.head_commit].filter(Boolean).map((c) => String(c.message || ""));
  const l = git(repo, ["log", "--format=%B", `${before}..${after}`]);
  if (l.ok) msgs.push(l.out);
  const out = [];
  const add = (from, to) => { if (!out.some((t) => t.from === from && t.to === to)) out.push({ from, to }); };
  for (const m of msgs.join("\n").matchAll(TRAILER_RE)) add(m[1], m[2]);
  // CHE-622: a repository whose squash merge default message is "Pull request title" keeps only the PR's title line
  // ("Switch <from> to <to>: 38.0% less per successful task (#12)"). That title is Clearbar's own wording, so it stands in
  // for the trailer; onlySwitch still requires the diff's ids to be exactly that switch's and the rows untouched.
  if (!out.length) for (const m of msgs.join("\n").matchAll(TITLE_RE)) add(m[1] || m[3], m[2] || m[4]);
  return out;
}
const TITLE_RE = /^(?:Switch (\S+) to (\S+): \d+(?:\.\d+)?% less per successful task|Move off (\S+) \(no longer on OpenRouter\) to (\S+?))(?: \(#\d+\))?\s*$/gm;

/**
 * CHE-622: a push that changed exactly two model ids, rows untouched, with no Clearbar-Switch: line and a squash-merge
 * head commit ("... (#12)"), looks like a merged Clearbar pull request whose trailer the repository's squash setting
 * dropped. The run goes ahead (it may be a hand edit), and the summary names the setting so the next merge costs nothing.
 */
export function squashDropped(p, ev) {
  if (!p.relevant || p.rowsHit || (p.trailers && p.trailers.length) || !p.ids || p.ids.length !== 2) return false;
  const head = String((ev && ev.head_commit && ev.head_commit.message) || p.headMessage || "").split("\n")[0];
  return /\(#\d+\)\s*$/.test(head);
}
export const SQUASH_NOTE = "**If this push merged a Clearbar pull request, it ran because your repository's squash merge keeps only the pull request title**, which drops the `Clearbar-Switch:` line that lets that push skip. In Settings > General > Pull Requests, set the squash merge default message to \"Pull request title and description\" (or \"Default message\"), and the next merge of a Clearbar switch calls no model.";

/** True when every model id the push changed is the from or the to of a Clearbar switch in it, and the rows are untouched. */
export function onlySwitch(p) {
  if (!p.relevant || p.rowsHit || !p.trailers || !p.trailers.length || !p.ids.length) return false;
  const known = new Set(p.trailers.flatMap((t) => [baseId(t.from), baseId(t.to)]));
  return p.ids.every((id) => known.has(id));
}

/** args: { baseline, repo, out, paths, exclude, logs }. Returns { go, baseline, verdict, summary }. */
export function precheck(args, { env = {}, cwd = process.cwd(), out = (s) => process.stdout.write(s + "\n") } = {}) {
  const repo = resolve(cwd, args.repo && args.repo !== true ? String(args.repo) : ".");
  const outDir = resolve(cwd, args.out && args.out !== true ? String(args.out) : ".");
  const paths = list(args.paths).length ? list(args.paths) : ["."];
  const exclude = list(args.exclude);
  const logs = args.logs && args.logs !== true ? String(args.logs) : "";
  let baseline = args.baseline && args.baseline !== true ? String(args.baseline).trim() : "";
  const notes = [];
  let switched = null, squashNote = false;

  const finish = (go, verdict, lines) => {
    if (go && squashNote) {
      // Before the verdict's own summary, and as a notice on the run page: the run goes ahead, the reader learns why.
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, SQUASH_NOTE + "\n\n");
      out(`::notice title=Clearbar: squash merge dropped the Clearbar-Switch line::If this push merged a Clearbar pull request, set Settings > General > Pull Requests > squash merge default message to "Pull request title and description" so the next merge calls no model.`);
      out(SQUASH_NOTE);
    }
    const summary = lines.length ? [HEAD, "", ...lines].join("\n") + "\n" : "";
    if (summary) {
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, "summary.md"), summary);
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
      out(summary);
    }
    if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `go=${go}\nbaseline=${baseline}\nverdict=${verdict}\n`);
    return { go, baseline, verdict, summary };
  };

  // 1. A push that touched neither a model id nor the rows costs nothing.
  if (env.GITHUB_EVENT_NAME === "push") {
    const p = pushChanges(repo, env, exclude, baseline);
    if (p.relevant === false) {
      const n = p.files.length;
      return finish(false, "skipped", [
        `**Nothing to re-check: this push changed no model id and not your rows** (${n} file${n === 1 ? "" : "s"}: ${where(p.files)}). No model was called and nothing was spent.`,
        "",
        "It runs again on its schedule, when a push changes a pinned id or the rows, or now from the Actions tab (Run workflow).",
      ]);
    }
    if (p.relevant === null) notes.push("(The pushed range could not be read, so this run went ahead.)");
    if (onlySwitch(p)) switched = p.trailers[p.trailers.length - 1];
    else if (squashDropped(p, p.ev)) squashNote = true;
  }
  // The push that merges a Clearbar pull request: the swap was tested in the run that opened it. The new id is tested on
  // the next schedule or a manual run, not minutes after the merge (that would be an unasked charge and a chain of PRs).
  const switchSkip = () => finish(false, "skipped", [
    `**Nothing to re-check: this push is the Clearbar switch you merged** (${code(switched.from)} → ${code(switched.to)}). No model was called and nothing was spent.`,
    "",
    `The next run tests from ${code(switched.to)}: on its schedule, or now from the Actions tab (Run workflow). A push that changes a pinned id by hand, or your rows, still runs the verdict.`,
  ]);
  if (switched && !baseline) return switchSkip();

  // 2. With data and no baseline: the one OpenRouter id the app pins. A variant or dated form left behind by a merged
  // switch (`openai/gpt-6.1-sol:nitro` beside the new id) is not a second id: the switch lists it, it never changes it.
  if (!baseline && !logs) {
    const all = pinnedIds(repo, paths, exclude);
    const exact = all.filter((x) => x.exact.length);
    const ids = exact.length ? exact : all;
    if (ids.length !== 1) {
      throw new SwitchError(ids.length
        ? `set baseline: in the workflow to the model this task uses. The repository pins ${ids.length} OpenRouter ids: ${ids.map((x) => `${x.id} (${x.where[0]})`).join(", ")}`
        : "set baseline: in the workflow to the OpenRouter id this task uses (no OpenRouter id is pinned in the files scanned)");
    }
    // Only variants pinned: a dated id is its own OpenRouter id (keep it); a :variant runs as its base id.
    baseline = exact.length || ids[0].forms.size !== 1 ? ids[0].id : [...ids[0].forms][0];
    const at = exact.length ? ids[0].exact : ids[0].where;
    const left = all.filter((x) => x !== ids[0] && x.variants.length).flatMap((x) => x.variants);
    out(`clearbar: baseline ${baseline}, the one OpenRouter id pinned in the repository (${at.join(", ")}).` +
      (left.length ? ` Variants or dated forms of other ids are not counted: ${left.join(", ")}.` : ""));
    return finish(true, "", []);
  }

  // 3. The baseline must still be pinned somewhere the switch can change; else, if the app pins another id, it was switched.
  if (baseline) {
    const { pins } = findPins(repo, baseline, baseline, { paths, exclude });
    if (!pins.some((p) => p.to)) {
      const others = pinnedIds(repo, paths, exclude).filter((x) => x.id !== baseId(baseline));
      if (others.length) {
        const wf = workflowOf(env, pins);
        const at = `${code(wf.file)}${wf.line ? ` (line ${wf.line})` : ""}`;
        const lines = others.length === 1
          ? [`**Already switched to ${code(others[0].id)}.** It is pinned in ${where(others[0].where)}, and ${code(baseline)} is pinned nowhere outside \`.github/workflows\`. No model was called and nothing was spent.`,
            "", `Set \`baseline: ${others[0].id}\` in ${at}, so the next run tests from the model you use now, or remove the \`baseline:\` line: without it, every run tests from the one id your code pins.`]
          : [`**${code(baseline)} is pinned nowhere outside \`.github/workflows\`.** The repository pins ${others.map((x) => `${code(x.id)} (${where(x.where)})`).join(", ")}. No model was called and nothing was spent.`,
            "", `Set \`baseline:\` in ${at} to the one this task uses.`];
        // A green skip nobody opens would end the monthly re-check quietly: also an annotation on the run page.
        const msg = others.length === 1
          ? `clearbar: ${baseline} is no longer pinned; the code pins ${others[0].id}. No model was called. Set baseline: ${others[0].id} in ${wf.file}, or remove the baseline: line so it follows the pinned id.`
          : `clearbar: ${baseline} is no longer pinned; the code pins ${others.map((x) => x.id).join(", ")}. No model was called. Set baseline: in ${wf.file} to the one this task uses.`;
        out(`::warning file=${wf.file}${wf.line ? `,line=${wf.line}` : ""},title=Clearbar re-check skipped::${msg}`);
        return finish(false, "skipped", lines);
      }
    }
  }
  if (switched) return switchSkip();
  if (notes.length) out(notes.join("\n"));
  return finish(true, "", []);
}
