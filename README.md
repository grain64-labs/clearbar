# Clearbar

**Find the cheapest model that is safe to switch to, on your own data, with your own key.**

Per-token price tells you little: retries and bad outputs change what a finished task costs. Clearbar runs your baseline and cheaper candidate models on the same rows and tells you, with a paired test, whether the cheaper one is **not worse than what you ship today**, and what a successful task costs with retries counted.

A real result (public data, run on 2026-11-04; yours will differ, which is the point of running it). The costs are what OpenRouter billed for each call (its `usage.cost`), retries included. The list prices stored with the result were read on 2026-11-05, two hours after the run ended; they are only used to re-check the verdict when prices change.

Task: classification. Data: Amazon Polarity (fancyzhx/amazon_polarity), test split, 300 rows (Apache-2.0). Bar 88.0%, margin 5 points. The run tried 9 models; the table shows the baseline and the 4 cheapest that passed. The run cost, $0.215045, covers all 9 models and every retry.

| Model | Passed | Pass rate (95% interval) | Cost per successful task | vs baseline | Not worse than baseline by 5 points? |
|---|---|---|---|---|---|
| openai/gpt-6.1-sol | 296/300 | 98.7% (96.6%-99.5%) | $0.000319 | baseline | - |
| mistralai/mistral-small-2603 | 293/300 | 97.7% (95.3%-98.9%) | $0.000019 | 94% cheaper | yes (it lost 4 rows the baseline won, won 1 it lost) |
| anthropic/claude-haiku-5.5 | 292/300 | 97.3% (94.8%-98.6%) | $0.000023 | 93% cheaper | yes (it lost 4 rows the baseline won, won 0 it lost) |
| openai/gpt-6-luna | 294/300 | 98.0% (95.7%-99.1%) | $0.000024 | 92% cheaper | yes (it lost 2 rows the baseline won, won 0 it lost) |
| google/gemini-3.5-flash-lite | 296/300 | 98.7% (96.6%-99.5%) | $0.000041 | 87% cheaper | yes (it lost 0 rows the baseline won, won 0 it lost) |

On 300 Amazon review rows, Mistral Small passes 97.7% against 98.7% for the baseline, at $0.000019 per successful task instead of $0.000319: 94% cheaper. Failures, method and the full table: https://clearbar.grain64.com/verdicts/amazon-sentiment/

Prices move monthly. Check the table's date before you act on it.

## Try it: no key, no model call

```bash
npx github:grain64-labs/clearbar demo
```

Needs Node 20 or later. The download takes most of the time; the demo itself runs in under a second. It prints the stored verdict above:

```text
model                            passed  pass rate (95% interval)     $/success  tries    same as baseline?
openai/gpt-6.1-sol              296/300  98.7% (96.6%-99.5%)          $0.000319   1.00    baseline
mistralai/mistral-small-2603    293/300  97.7% (95.3%-98.9%)          $0.000019   1.00    yes (lost 4, won 1)
anthropic/claude-haiku-5.5      292/300  97.3% (94.8%-98.6%)          $0.000023   1.01    yes (lost 4, won 0)
...

VERDICT: switch to mistralai/mistral-small-2603.
  Paired test: not worse than the baseline by more than 5 points: on the 300 rows both ran, it got 4 wrong that the baseline got right, and 1 right that the baseline got wrong (one-sided p = 0.0011, under 0.05).
  Pass rate 97.7%, 95% interval 95.3% to 98.9% (bar 88.0%; baseline 98.7%, 96.6% to 99.5%).
  Cost per successful task, retries counted: $0.000019 vs $0.000319 (94.0% less).
  At 50,000 tasks a month: $15.95 -> $0.95, saving $15.00 a month.
```

## Run it on your own rows

```bash
export OPENROUTER_API_KEY=...        # read from the environment only, never written to a file or report
npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt \
  --baseline openai/gpt-6.1-sol --candidates auto --bar 0.9 --volume 50000/mo
```

You get the verdict in the terminal, `clearbar-report.html` (one self-contained file that lists the rows each model gets wrong) and `clearbar-result.json`. Finished calls are kept in `./.clearbar/`, so a re-run, or a run you stopped halfway, never pays twice for the same call. `--max-spend` (default $2) stops the run before it spends more.

To try it with no key and no spend, add `--fake`: a simulated model answers, and every output says SIMULATED. The rows in `examples/` work as they are:

```bash
git clone https://github.com/grain64-labs/clearbar && cd clearbar
node bin/clearbar.mjs run --data examples/pairs.csv --prompt examples/prompt.txt \
  --baseline openai/gpt-6.1-sol --candidates auto --bar 0.9 --volume 50000/mo --fake
```

### Your data

| `--data` | What a row needs |
|---|---|
| `.csv` | an `input` column (or `prompt`, `question`, `text`) and an `expected` column (or `output`, `answer`, `label`, `ideal`); an optional `id` |
| `.jsonl` | one object per line with the same fields; `assert: [...]` instead of `expected` works too |
| promptfoo tests file (`.yaml`, `.yml`, `.json`) | `vars` plus `equals`, `contains`, `icontains` or `is-json` asserts (and their `not-` forms); `defaultTest.assert` is applied to every test |

`--prompt` is a text file. Plain text becomes the system prompt and the row's input is the user message. If it has `{{placeholders}}` (`{{input}}` or any column or var), it is filled per row and sent as the user message.

A row passes when the answer equals `expected` (ignoring case, extra spaces, surrounding quotes or a code fence, and a trailing full stop), or when every assert holds. An empty answer, or one that is not JSON where `is-json` asks for it, counts as a failed call: it is retried (twice by default) and every try is paid for and counted in the cost per successful task.

### The options

| Flag | Meaning |
|---|---|
| `--baseline <id>` | the OpenRouter model id you use today |
| `--candidates auto` or `id,id,...` | `auto` (the default) takes up to 6 cheaper text models from the live OpenRouter list, the newest per provider, and prints which |
| `--bar 0.9` | the pass rate a model must reach |
| `--margin 0.05` | how much worse than the baseline still counts as the same (5 points) |
| `--volume 50000/mo` | your tasks a month, for the monthly saving |
| `--max-spend 2` | dollars; the run stops before it spends more |
| `--fake` | simulated run, no key, no model call, no spend |

## How to read the verdict

- **Paired test.** Both models answer the same rows. Clearbar counts the rows the candidate lost that the baseline won, and the other way, and runs a one-sided paired score test (Tango's test for paired proportions) that the candidate is not worse by more than your margin. The p is computed in every case, including when the two models never disagree, so a handful of identical rows is not a match: 20 such rows give p = 0.15, about 60 are needed. "Not shown" means your rows cannot rule that out yet, not that the model is worse.
- **Wilson interval.** The 95% interval on each pass rate. When it reaches below your bar, the verdict says so.
- **Cost per successful task.** What you paid, retries included, divided by the rows that passed. This is the number your bill follows, not the per-token price.
- **N more rows would settle it.** When a cheaper model than the pick is not settled yet, Clearbar says how many more rows, if the pattern holds, would settle it.

## The key

Your key is read from `OPENROUTER_API_KEY` only. It goes into the Authorization header of calls to OpenRouter and nowhere else: no file, log, cache or report. `test/canary-key.test.mjs` checks this with a canary key against a local stand-in for OpenRouter. Your rows, the cache and the reports stay in your working folder.

## How the code is laid out

- `lib/` is the verdict engine: the same files, byte for byte, that compute the verdicts in the public library. `engine.mjs` runs the calls and retries, `score.mjs` checks answers, `stats.mjs` has the Wilson interval and the paired test, `report.mjs` builds the result, `resume.mjs` keeps the cache, `openrouter.mjs` talks to OpenRouter, and `cli.mjs` is the engine's own runner, which `resume.mjs` calls. `judge.mjs` scores free-text summaries with a judge model; `engine.mjs` imports it, but `clearbar run` checks answers against `expected` or asserts and never calls a judge.
- `src/` is the command line around the engine and holds no maths: argument parsing, the CSV, JSONL and promptfoo importers (`yaml.mjs` is a small reader for promptfoo files), the `auto` candidate pick, the `--fake` transport, and the terminal and HTML output.
- `bin/clearbar.mjs` is the command. `demo/` holds the stored verdict the demo prints. `examples/` holds 100 rows to try.

## Tests

```bash
npm test
```

No key and no network. It covers the Wilson interval and the paired test against hand-worked figures, the cache (a re-run makes no new call), a 100-row simulated run with cost checked to the micro-dollar against the fixture, re-run reuse from the cache, the canary key, and the CSV, JSONL and promptfoo importers.

## What is free and what is hosted

- **Free, Apache-2.0, runs on your machine:** this CLI, the verdict engine (Wilson intervals, the paired non-inferiority test, cost per success with retries), the HTML report, and the CSV, JSONL and promptfoo importers. Model calls go from your machine to OpenRouter with your key.
- **Hosted, no account needed to read:** the public verdict library at https://clearbar.grain64.com/verdicts/ and the method at https://clearbar.grain64.com/docs.
- **Not here yet:** a verdict from production logs, a GitHub Action that opens the switch pull request, shareable report links.

Related: [model-price-guard](https://github.com/grain64-labs/model-price-guard), a GitHub Action that lists the model ids pinned in your repository and flags retired or expiring ones. No key, no model call.

## License

Apache-2.0. The example rows are the first 100 of a seeded sample of the Amazon Polarity test split (Apache-2.0); see `examples/SOURCE.md`.
