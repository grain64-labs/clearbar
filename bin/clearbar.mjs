#!/usr/bin/env node
// clearbar: find the cheapest model that is safe to switch to, on your own rows, with your own OpenRouter key.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { run, UsageError, NothingCheaperError, EXAMPLE_COMMAND } from "../src/run.mjs";
import { InputError } from "../src/importers.mjs";
import { DEMOS } from "../src/fake.mjs";
import { summarize, terminal, parseVolume, parseBill } from "../src/verdict.mjs";
import { html } from "../src/html.mjs";
import { FatalRunError } from "../lib/engine.mjs";
import { scan, ScanError } from "../src/scan.mjs";
import { rescore, RescoreError } from "../src/rescore.mjs";
import { verdictCommand, PromptfooError } from "../src/promptfoo-results.mjs";
import { switchCommand, SwitchError } from "../src/switch.mjs";
import { precheck } from "../src/precheck.mjs";
import { shareCommand, ShareError } from "../src/share.mjs";

import { VERSION } from "../src/version.mjs";

const HELP = `clearbar ${VERSION}: is a cheaper model safe to switch to, on your own data?

  clearbar scan [path]
      Finds the model ids pinned in your code, prints each one's shutdown date and the vendor's
      replacement (public data from clearbar.grain64.com/guard/v1.json), then the ready
      "clearbar run" line for that replacement. No key, no model call; your code stays here.
      --format    text (default), json, or github (the GitHub Action's job summary)
      --guard     a saved copy of the guard data (a file), instead of the public URL
      --today     count days left from this date (YYYY-MM-DD; default today, UTC)
      --fail-within  exit 1 when any found id shuts down within this many days (e.g. 30), for CI

  clearbar demo [--dataset banking77|sentiment] [--bill 500/mo] [--report]
      Prints a stored real verdict. No key, no model call.
      --dataset   banking77 (default): 150 bank customer messages, 77 intents; the cheapest
                  models fail and one passes. sentiment: 300 Amazon reviews; nearly all pass.
      --bill      your monthly bill for this task in dollars (default 500/mo), for the saving
      --report    also writes clearbar-demo-report.html.

  clearbar run --data pairs.csv --prompt prompt.txt --baseline <model id> [options]
      (clearbar run pairs.csv prompt.txt --baseline <id> works too)
      --data        .csv or .jsonl with input and expected columns (other columns can fill
                    {{placeholders}} in the prompt), or a promptfoo tests file (.yaml/.json)
                    with vars and equals / contains / icontains / is-json asserts
      --prompt      a text file, or the prompt text itself in quotes: the system prompt (the
                    row's input is the user message), or a template with {{input}} /
                    {{any column}} that becomes the user message
      --baseline    the OpenRouter model id you use today, e.g. openai/gpt-6.1-sol
      --candidates  auto (default: up to 6 cheaper current text models from the live list,
                    each printed with its reason), id,id,... or both (openai/gpt-6.1-sol,auto)
      --effort      ask candidates for a reasoning effort (none, minimal, low, medium, high, xhigh, max),
                    e.g. --effort none. Sent only to candidates whose OpenRouter listing names the level;
                    your current model is never changed. The result says which models got it.
      --bar         pass rate a model must reach, 0-1 (default 0.9)
      --margin      how much worse than the baseline still counts as the same, 0-0.5 (default 0.05)
      --bill        what this task costs you a month today, e.g. 500/mo, for the saving on it
      --max-spend   stop before spending more than this many dollars (default 2)
      --concurrency how many calls run at once, 1-32 (default 6); lower it if OpenRouter rate-limits you
      --out         also write the verdict as csv, jsonl and/or junit (a list: --out csv,junit) beside
                    clearbar-result.json: clearbar-result.csv, .jsonl, .junit.xml (a pairs run, not --logs)
      --fake        simulated run: no key, no model call, no spend (try the tool, run the tests)
      --example     use the bundled example rows and prompt (100 product reviews) instead of
                    --data and --prompt

      Exit code: 0 a switch was found, 4 no candidate is both at your bar and shown to be as good as the
      baseline (keep it; a CI job fails here), 3 nothing on the list is cheaper than the baseline,
      2 a mistake in the command or the data, 1 anything else. A run stopped by --max-spend exits 0.

  clearbar run --logs export.jsonl [--candidates auto] [options]
      No labels needed: your production chat logs are the rows. Reads OpenAI chat logs (one
      call per line), a Langfuse observations export (JSONL or JSON) and a Helicone export
      (npx @helicone/export --format jsonl --include-body). Your logged model is the baseline
      and is not called again; its replies are the reference. The result says how often each
      candidate gives the same answer, and lists the rows where one differs for you to decide.
      --baseline    which logged model to replace; default the model behind most calls
      --judge       the model that grades free-text replies ("same answer?"); default your
                    logged model, or its vendor replacement when it has a shutdown date.
                    It must pass a check first, or those rows are not judged.
      --guard       a saved copy of clearbar.grain64.com/guard/v1.json (shutdown dates)
      --example     instead of a file: 200 bundled chat-log calls (add --fake: no key)
      Limit: a mistake every model makes, your current one included, never shows as a
      difference, so agreement can read higher than accuracy.

  clearbar rescore --labels clearbar-labels.json [--result clearbar-result.json] [--bill 500/mo]
  clearbar rescore --example    (the bundled decisions for run --logs --example)
      After a --logs run: your decisions (saved from the report) on the rows where answers
      differed turn agreement into a verdict. The rows where the leading candidate differs
      must be decided; every other candidate is scored once its rows are decided, and is
      otherwise listed as agreement only. No key, no model call. Writes
      clearbar-labelled-report.html and clearbar-labelled.json.

  clearbar verdict --promptfoo results.json --baseline <provider id> [--candidates a,b]
  clearbar verdict --promptfoo --example    (a bundled results file from a simulated run)
      Already run an eval in promptfoo? Reads its "promptfoo eval -o results.json" file and
      gives the same paired verdict: pass and fail are your own promptfoo asserts, cost is the
      cost promptfoo wrote. No key, no model call.

  clearbar switch [--result clearbar-result.json] [--open-pr]
      After a run (or a rescore: --result clearbar-labelled.json): when a cheaper candidate is shown
      to be as good, swaps the baseline id where your code pins it and writes pr-body.md, summary.md
      and clearbar-switch.patch. --open-pr (the GitHub Action) commits on a branch, pushes, and opens
      the pull request with GITHUB_TOKEN. Nothing clears: the summary only, no change.
      Action: uses: grain64-labs/clearbar/switch@<full commit SHA of a release you have read>   (https://grain64.com/clearbar/docs/#action)
      --repo      the repository folder (default here)     --out   where the files go (default here)
      --paths     folders or files to scan for the pin      --exclude  files never rewritten
      --bill            for the monthly saving              --base  the branch the PR targets
  clearbar precheck --baseline ID   (the switch Action's first step: runs on a push only when it changed a model
      id or the rows; skips, at no cost, when the app no longer pins the baseline. Offline.)

  clearbar share [clearbar-result.json] [--with-inputs]
  clearbar share --delete <id> [--token <token>]
      One link to this verdict for your team: the verdict, the table, the saving and the models'
      replies on the failed (or differing) rows, at clearbar.grain64.com/r/<id> (not listed, not
      indexed). Inputs and expected answers are sent only with --with-inputs; your key never is.
      Prints the delete command; the token is kept in .clearbar/shares.json.

  The key is read from OPENROUTER_API_KEY only, sent only to OpenRouter, and written nowhere.
  Finished calls are kept in ./.clearbar/ so a re-run never pays twice.
  Writes clearbar-report.html and clearbar-result.json in the current folder.

  Docs: https://grain64.com/clearbar/docs/`;

// A flag that is only on or off never takes the next word: `share --with-inputs clearbar-labelled.json`
// shares that file. --json and --report take the next word whenever it does not start with "--", whatever
// it is called (`--json myresult` writes ./myresult). Only the true/false flags are restricted to true/false.
const SWITCHES = new Set(["fake", "example", "with-inputs", "help", "version"]);
const OPTIONAL_VALUE = { "open-pr": /^(true|false)$/i, "fail-on-retired": /^(true|false)$/i, "fail-on-unlisted": /^(true|false)$/i };
export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) { args[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const name = a.slice(2);
      const next = argv[i + 1];
      const takes = next !== undefined && !next.startsWith("--") && !SWITCHES.has(name) && (!(name in OPTIONAL_VALUE) || OPTIONAL_VALUE[name].test(next));
      if (takes) { args[name] = next; i++; }
      else args[a.slice(2)] = true;
    } else args._.push(a);
  }
  return args;
}

// a flag a command does not know is an error (exit 2) with the nearest known flag, never ignored:
// a CI script built on a command's --json output must not parse the text report quietly.
const COMMON = ["help", "version"];
export const FLAGS = {
  scan: ["format", "guard", "today", "task", "fail-on-retired", "fail-on-unlisted", "fail-within"],
  demo: ["dataset", "bill", "volume", "report"],
  run: ["data", "prompt", "baseline", "candidates", "effort", "bar", "margin", "bill", "volume", "max-spend", "max-tokens", "concurrency", "fake", "example", "title", "logs", "judge", "guard", "json", "report", "out"],
  rescore: ["labels", "result", "bill", "volume", "json", "report", "example"],
  switch: ["result", "repo", "out", "paths", "exclude", "open-pr", "base", "bill", "volume", "workflow-baseline"],
  precheck: ["baseline", "repo", "out", "paths", "exclude", "logs"],
  share: ["with-inputs", "delete", "token"],
  verdict: ["promptfoo", "example", "baseline", "candidates", "bar", "margin", "bill", "volume", "title", "json", "report"],
};
const ALIASES = { scan: { json: "--format json", github: "--format github", text: "--format text", "fail-on": "--fail-within 30", dir: "a path after scan: clearbar scan ./src" }, run: { "dry-run": "--fake", key: "OPENROUTER_API_KEY in the environment", model: "--baseline", models: "--candidates" } };
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}
export function unknownFlag(cmd, args) {
  const known = FLAGS[cmd];
  if (!known) return null;
  for (const k of Object.keys(args)) {
    if (k === "_" || known.includes(k) || COMMON.includes(k)) continue;
    let hint = (ALIASES[cmd] || {})[k];
    if (!hint) {
      const best = known.map((f) => [f, distance(k, f)]).sort((x, y) => x[1] - y[1])[0];
      if (best && (best[1] <= 2 || best[0].startsWith(k) || k.startsWith(best[0]))) hint = "--" + best[0];
    }
    return `unknown flag --${k}${hint ? `; did you mean ${hint}?` : ""} (clearbar ${cmd} takes ${known.map((f) => "--" + f).join(", ")})`;
  }
  return null;
}

function demo(args) {
  const name = args.dataset && args.dataset !== true ? String(args.dataset).toLowerCase() : "banking77";
  if (!DEMOS[name]) throw new UsageError(`--dataset ${args.dataset}: choose one of ${Object.keys(DEMOS).join(", ")}`);
  const result = JSON.parse(readFileSync(DEMOS[name], "utf8"));
  let volume, bill;
  try {
    volume = parseVolume(args.volume && args.volume !== true ? args.volume : null);
    bill = parseBill(args.bill && args.bill !== true ? args.bill : "500/mo");
  } catch (e) { throw new UsageError(e.message); }
  const sum = summarize(result, { volume, bill });
  const header = `A stored real verdict: ${result.dataset.rows} rows of ${result.dataset.name} (${result.dataset.licence}), run ${result.ran_at.slice(0, 10)}.\nNo key, no model call. Prices move monthly: yours will differ, which is why you run it on your own rows.`;
  let files = null;
  if (args.report) {
    writeFileSync(resolve("clearbar-demo-report.html"), html(result, sum, { shareFile: null }));
    files = { html: "clearbar-demo-report.html", json: "(stored, not written)" };
  }
  console.log(terminal(result, sum, { header, files }));
  console.log(`\nYour turn, on your own rows (key from OPENROUTER_API_KEY; add --fake to try it with no key):\n  npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline ${result.baseline} --candidates auto --bar 0.9 --bill 500/mo`);
  if (name === "banking77") console.log(`\nThe sentiment demo, where nearly every model passes: npx github:grain64-labs/clearbar demo --dataset sentiment`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cmd = args._[0];
  if (args.version) { console.log(VERSION); return; }
  if (!cmd || cmd === "help" || args.help) { console.log(HELP); return; }
  const bad = unknownFlag(cmd, args);
  if (bad) throw new UsageError(bad);
  if (cmd === "demo") return demo(args);
  if (cmd === "run") { const r = await run(args, { env: process.env }); if (r && r.exitCode) process.exitCode = r.exitCode; return; }
  if (cmd === "rescore") { rescore(args); return; }
  if (cmd === "verdict") { verdictCommand(args); return; }
  if (cmd === "switch") { await switchCommand(args, { env: process.env }); return; }
  if (cmd === "precheck") { precheck(args, { env: process.env }); return; }
  if (cmd === "share") { await shareCommand(args, { env: process.env }); return; }
  if (cmd === "scan") { process.exitCode = await scan(args, { env: process.env }); return; }
  if (/\.(csv|jsonl|ya?ml|json)$/i.test(cmd)) throw new UsageError(`"${cmd}" looks like your rows: put "run" first.\n  Example: ${EXAMPLE_COMMAND.replace("pairs.csv", cmd)}`);
  throw new UsageError(`unknown command "${cmd}". Try: clearbar scan, clearbar demo, clearbar run, clearbar rescore, clearbar verdict, clearbar switch, clearbar share, or clearbar --help`);
}

main().catch((e) => {
  if (e instanceof NothingCheaperError) {
    console.error("clearbar: " + e.message);
    process.exit(3);
  }
  if (e instanceof UsageError || e instanceof InputError || e instanceof FatalRunError || e instanceof ScanError || e instanceof RescoreError || e instanceof PromptfooError || e instanceof SwitchError || e instanceof ShareError) {
    console.error("clearbar: " + e.message);
    process.exit(2);
  }
  // A file the run could not open is the buyer's to fix, said in their words; never a raw stack path.
  if (e && (e.code === "ENOENT" || e.code === "EACCES" || e.code === "EISDIR")) {
    console.error(`clearbar: cannot open ${e.path ? basename(e.path) : "a file"} (${e.code === "ENOENT" ? "no such file" : e.code === "EISDIR" ? "a folder" : "permission denied"}).\n  Example: ${EXAMPLE_COMMAND}`);
    process.exit(2);
  }
  console.error("clearbar: unexpected error: " + (e && e.message ? e.message : e));
  process.exit(1);
});
