// CHE-602 (M11 pass 1 items 1-2): the switch Action's first step, before any model call. Offline: no key, no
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

/** Ids pinned outside the workflow files: [{ id, where }], variants folded into their id. */
function pinnedIds(repo, paths, exclude) {
  const skip = new Set(exclude.map((f) => resolve(repo, f)));
  const files = listFiles(repo, paths).filter((f) => !skip.has(resolve(f)) && !WORKFLOW.test(relative(repo, f).split("\\").join("/")));
  const by = new Map();
  for (const e of findIds(repo, files, slugResolver()).values()) {
    const id = e.id.replace(/:[a-z]+$/, "");
    if (!by.has(id)) by.set(id, []);
    by.get(id).push(...e.where);
  }
  return [...by].map(([id, w]) => ({ id, where: w }));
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
  const files = [], resolveTok = slugResolver();
  const bare = baseline ? baseline.split("/").pop().toLowerCase() : null;
  let idLine = null;
  for (const line of d.out.split("\n")) {
    const f = /^diff --git a\/(.+?) b\//.exec(line);
    if (f) { files.push(f[1]); continue; }
    if (!/^[+-]/.test(line) || /^(\+\+\+|---) /.test(line)) continue;
    const hit = [...line.slice(1).matchAll(/[A-Za-z0-9][A-Za-z0-9._:/-]*/g)].some((m) => resolveTok(m[0]) || (bare && m[0].toLowerCase().startsWith(bare)));
    if (hit && !idLine) idLine = files[files.length - 1];
  }
  const rowsHit = files.find((f) => rows.includes(f));
  return { relevant: !!(rowsHit || idLine), files, because: rowsHit ? `your rows (${code(rowsHit)})` : idLine ? `a model id (${code(idLine)})` : null };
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

  const finish = (go, verdict, lines) => {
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
  }

  // 2. With data and no baseline: the one OpenRouter id the app pins.
  if (!baseline && !logs) {
    const ids = pinnedIds(repo, paths, exclude);
    if (ids.length !== 1) {
      throw new SwitchError(ids.length
        ? `set baseline: in the workflow to the model this task uses. The repository pins ${ids.length} OpenRouter ids: ${ids.map((x) => `${x.id} (${x.where[0]})`).join(", ")}`
        : "set baseline: in the workflow to the OpenRouter id this task uses (no OpenRouter id is pinned in the files scanned)");
    }
    baseline = ids[0].id;
    out(`clearbar: baseline ${baseline}, the one OpenRouter id pinned in the repository (${ids[0].where.join(", ")}).`);
    return finish(true, "", []);
  }

  // 3. The baseline must still be pinned somewhere the switch can change; else, if the app pins another id, it was switched.
  if (baseline) {
    const { pins } = findPins(repo, baseline, baseline, { paths, exclude });
    if (!pins.some((p) => p.to)) {
      const others = pinnedIds(repo, paths, exclude).filter((x) => x.id !== baseline.toLowerCase());
      if (others.length) {
        const wf = workflowOf(env, pins);
        const at = `${code(wf.file)}${wf.line ? ` (line ${wf.line})` : ""}`;
        const lines = others.length === 1
          ? [`**Already switched to ${code(others[0].id)}.** It is pinned in ${where(others[0].where)}, and ${code(baseline)} is pinned nowhere outside \`.github/workflows\`. No model was called and nothing was spent.`,
            "", `Set \`baseline: ${others[0].id}\` in ${at}, so the next run tests from the model you use now.`]
          : [`**${code(baseline)} is pinned nowhere outside \`.github/workflows\`.** The repository pins ${others.map((x) => `${code(x.id)} (${where(x.where)})`).join(", ")}. No model was called and nothing was spent.`,
            "", `Set \`baseline:\` in ${at} to the one this task uses.`];
        return finish(false, "skipped", lines);
      }
    }
  }
  if (notes.length) out(notes.join("\n"));
  return finish(true, "", []);
}
