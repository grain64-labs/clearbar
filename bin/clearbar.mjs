#!/usr/bin/env node
// clearbar: find the cheapest model that is safe to switch to, on your own rows, with your own OpenRouter key.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { run, UsageError, EXAMPLE_COMMAND } from "../src/run.mjs";
import { InputError } from "../src/importers.mjs";
import { DEMOS } from "../src/fake.mjs";
import { summarize, terminal, parseVolume, parseBill } from "../src/verdict.mjs";
import { html } from "../src/html.mjs";
import { FatalRunError } from "../lib/engine.mjs";
import { scan, ScanError } from "../src/scan.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const HELP = `clearbar ${VERSION}: is a cheaper model safe to switch to, on your own data?

  clearbar scan [path]
      Finds the model ids pinned in your code, prints each one's shutdown date and the vendor's
      replacement (public data from clearbar.grain64.com/guard/v1.json), then the ready
      "clearbar run" line for that replacement. No key, no model call; your code stays here.
      --format    text (default), json, or github (the GitHub Action's job summary)
      --guard     a saved copy of the guard data (a file), instead of the public URL
      --today     count days left from this date (YYYY-MM-DD; default today, UTC)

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
                    each printed with its reason) or id,id,...
      --bar         pass rate a model must reach, 0-1 (default 0.9)
      --margin      how much worse than the baseline still counts as the same, 0-0.5 (default 0.05)
      --bill        what this task costs you a month today, e.g. 500/mo, for the saving on it
      --max-spend   stop before spending more than this many dollars (default 2)
      --fake        simulated run: no key, no model call, no spend (try the tool, run the tests)
      --example     use the bundled example rows and prompt (200 product reviews) instead of
                    --data and --prompt

  The key is read from OPENROUTER_API_KEY only, sent only to OpenRouter, and written nowhere.
  Finished calls are kept in ./.clearbar/ so a re-run never pays twice.
  Writes clearbar-report.html and clearbar-result.json in the current folder.

  Docs: https://clearbar.grain64.com/docs`;

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq > 0) { args[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) { args[a.slice(2)] = next; i++; }
      else args[a.slice(2)] = true;
    } else args._.push(a);
  }
  return args;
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
    writeFileSync(resolve("clearbar-demo-report.html"), html(result, sum));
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
  if (cmd === "demo") return demo(args);
  if (cmd === "run") { await run(args, { env: process.env }); return; }
  if (cmd === "scan") { process.exitCode = await scan(args, { env: process.env }); return; }
  if (/\.(csv|jsonl|ya?ml|json)$/i.test(cmd)) throw new UsageError(`"${cmd}" looks like your rows: put "run" first.\n  Example: ${EXAMPLE_COMMAND.replace("pairs.csv", cmd)}`);
  throw new UsageError(`unknown command "${cmd}". Try: clearbar scan, clearbar demo, or clearbar run --help`);
}

main().catch((e) => {
  if (e instanceof UsageError || e instanceof InputError || e instanceof FatalRunError || e instanceof ScanError) {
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
