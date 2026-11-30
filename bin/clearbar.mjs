#!/usr/bin/env node
// clearbar: find the cheapest model that is safe to switch to, on your own rows, with your own OpenRouter key.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { run, UsageError } from "../src/run.mjs";
import { InputError } from "../src/importers.mjs";
import { DEMOS } from "../src/fake.mjs";
import { summarize, terminal, parseVolume, parseBill } from "../src/verdict.mjs";
import { html } from "../src/html.mjs";
import { FatalRunError } from "../lib/engine.mjs";

const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

const HELP = `clearbar ${VERSION}: is a cheaper model safe to switch to, on your own data?

  clearbar demo [--dataset banking77|sentiment] [--bill 500/mo] [--volume 50000/mo] [--report]
      Prints a stored real verdict. No key, no model call.
      --dataset   banking77 (default): 150 bank customer messages, 77 intents; the cheapest
                  models fail and one passes. sentiment: 300 Amazon reviews; nearly all pass.
      --bill      your monthly bill for this task in dollars (default 500/mo), for the saving
      --volume    tasks per month, for a saving in tasks instead
      --report    also writes clearbar-demo-report.html.

  clearbar run --data pairs.csv --prompt prompt.txt --baseline <model id> [options]
      --data        .csv or .jsonl with input and expected columns (other columns can fill
                    {{placeholders}} in the prompt), or a promptfoo tests file (.yaml/.json)
                    with vars and equals / contains / icontains / is-json asserts
      --prompt      a text file: the system prompt (the row's input is the user message), or a
                    template with {{input}} / {{any column}} that becomes the user message
      --baseline    the OpenRouter model id you use today, e.g. openai/gpt-6.1-sol
      --candidates  auto (default: up to 6 cheaper models from the live list) or id,id,...
      --bar         pass rate a model must reach, 0-1 (default 0.9)
      --margin      how much worse than the baseline still counts as the same, 0-0.5 (default 0.05)
      --volume      your tasks per month, e.g. 50000/mo, for the monthly saving
      --bill        what this task costs you a month today, e.g. 500/mo, for the saving on it
      --max-spend   stop before spending more than this many dollars (default 2)
      --fake        simulated run: no key, no model call, no spend (try the tool, run the tests)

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
  throw new UsageError(`unknown command "${cmd}". Try: clearbar demo, or clearbar run --help`);
}

main().catch((e) => {
  if (e instanceof UsageError || e instanceof InputError || e instanceof FatalRunError) {
    console.error("clearbar: " + e.message);
    process.exit(2);
  }
  console.error("clearbar: unexpected error: " + (e && e.message ? e.message : e));
  process.exit(1);
});
