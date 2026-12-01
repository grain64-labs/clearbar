# Clearbar

**Find the cheapest model that is safe to switch to, on your own data, with your own key.**

Per-token price tells you little: retries and bad outputs change what a finished task costs. Clearbar runs your baseline and cheaper candidate models on the same rows and tells you, with a paired test, whether the cheaper one is **not worse than what you ship today**, and what a successful task costs with retries counted.

A real result (public data, run on 2026-11-04; yours will differ, which is the point of running it). The costs are what OpenRouter billed for each call (its `usage.cost`), retries included. The list prices stored with the result were read on 2026-11-05, about five hours after the run ended; they are only used to re-check the verdict when prices change.

Task: classification into 77 intents. Data: BANKING77 (PolyAI/banking77), test split, 150 rows (CC BY 4.0). Bar 70.0%, margin 5 points. The table shows all 10 models the run tried; the run cost, $0.578772, covers all of them and every retry.

| Model | Passed | Pass rate (95% interval) | Cost per successful task | vs baseline | Not worse than baseline by 5 points? |
|---|---|---|---|---|---|
| openai/gpt-6.1-sol | 129/150 | 86.0% (79.5%-90.7%) | $0.001272 | baseline | - |
| mistralai/mistral-small-2603 | 102/150 | 68.0% (60.2%-74.9%) | $0.000026 | 98.0% less | not shown (it lost 31 rows the baseline won, won 4 it lost) |
| openai/gpt-6-luna | 123/150 | 82.0% (75.1%-87.3%) | $0.000090 | 92.9% less | not shown (it lost 8 rows the baseline won, won 2 it lost) |
| meta-llama/llama-4-maverick | 107/150 | 71.3% (63.6%-78.0%) | $0.000125 | 90.2% less | not shown (it lost 24 rows the baseline won, won 2 it lost) |
| anthropic/claude-haiku-5.5 | 120/150 | 80.0% (72.9%-85.6%) | $0.000138 | 89.1% less | not shown (it lost 12 rows the baseline won, won 3 it lost) |
| qwen/qwen3.8-flash | 116/150 | 77.3% (70.0%-83.3%) | $0.000147 | 88.4% less | not shown (it lost 15 rows the baseline won, won 2 it lost) |
| deepseek/deepseek-v4.1-flash | 118/150 | 78.7% (71.4%-84.5%) | $0.000157 | 87.7% less | not shown (it lost 14 rows the baseline won, won 3 it lost) |
| google/gemini-3.5-flash-lite | 113/150 | 75.3% (67.9%-81.5%) | $0.000249 | 80.4% less | not shown (it lost 18 rows the baseline won, won 2 it lost) |
| openai/gpt-6.1-terra | 126/150 | 84.0% (77.3%-89.0%) | $0.000727 | 42.9% less | yes (it lost 3 rows the baseline won, won 0 it lost) |
| mistralai/mistral-large-4-0 | 95/150 | 63.3% (55.4%-70.6%) | $0.002274 | 78.8% more | not shown (it lost 34 rows the baseline won, won 2 it lost) |

Seven models are cheaper than GPT-6.1 Terra, and none of them passes the paired test: on the same rows, none is shown to be within 5 points of the baseline. GPT-6.1 Terra passes it (3 rows lost, 0 won) at $0.000727 per successful task instead of $0.001272: 43% less. On a $500/month bill for this task, that is $214.23 a month saved. The cheapest model on the list would have cost you accuracy. Failures, method and the full table: https://clearbar.grain64.com/verdicts/banking77-intent/

Prices move monthly. Check the table's date before you act on it.

## Try it: no key, no model call

```bash
npx github:grain64-labs/clearbar demo
```

Needs Node 20 or later. The download takes most of the time; the demo itself runs in under a second. It prints the stored verdict above:

```text
model                            passed  pass rate (95% interval)     $/success  tries    same as baseline?
openai/gpt-6.1-sol              129/150  86.0% (79.5%-90.7%)          $0.001272   1.00    baseline
mistralai/mistral-small-2603    102/150  68.0% (60.2%-74.9%)          $0.000026   1.00    not shown (lost 31, won 4)
openai/gpt-6-luna               123/150  82.0% (75.1%-87.3%)          $0.000090   1.01    not shown (lost 8, won 2)
meta-llama/llama-4-maverick     107/150  71.3% (63.6%-78.0%)          $0.000125   1.00    not shown (lost 24, won 2)
anthropic/claude-haiku-5.5      120/150  80.0% (72.9%-85.6%)          $0.000138   1.03    not shown (lost 12, won 3)
qwen/qwen3.8-flash              116/150  77.3% (70.0%-83.3%)          $0.000147   1.15    not shown (lost 15, won 2)
deepseek/deepseek-v4.1-flash    118/150  78.7% (71.4%-84.5%)          $0.000157   1.21    not shown (lost 14, won 3)
google/gemini-3.5-flash-lite    113/150  75.3% (67.9%-81.5%)          $0.000249   1.00    not shown (lost 18, won 2)
openai/gpt-6.1-terra            126/150  84.0% (77.3%-89.0%)          $0.000727   1.00    yes (lost 3, won 0)
mistralai/mistral-large-4-0      95/150  63.3% (55.4%-70.6%)          $0.002274   1.71    not shown (lost 34, won 2)

VERDICT: switch to openai/gpt-6.1-terra.
  Paired test: not worse than the baseline by more than 5 points: on the 150 rows both ran, it got 3 wrong that the baseline got right, and 0 right that the baseline got wrong (one-sided p = 0.0459, under 0.05).
  Pass rate 84.0%, 95% interval 77.3% to 89.0% (bar 70.0%; baseline 86.0%, 79.5% to 90.7%).
  Cost per successful task, retries counted: $0.000727 vs $0.001272 (42.9% less).
  On a $500/month bill for this task: you would pay $285.77, saving $214.23 a month.

  Open: openai/gpt-6-luna got 8 rows wrong that openai/gpt-6.1-sol got right and 2 the other way; 150 rows are too few to call that within 5 points. If the pattern holds, 1,800 more rows would settle it.
```

`--bill 2000/mo` restates the saving against your own bill. `clearbar demo --dataset sentiment` prints the other stored verdict: 300 Amazon reviews, where nearly every model passes and Mistral Small is 94% cheaper (https://clearbar.grain64.com/verdicts/amazon-sentiment/).

## Is a model you pin shutting down? `clearbar scan`

```bash
npx github:grain64-labs/clearbar scan
```

Run it in your repository root. It lists every pinned model id with an announced shutdown: where it is pinned (file and line), the date and the days left, the vendor's replacement and the vendor's page. Then, for each replacement, it prints the command that tests it against cheaper models on your own rows:

```bash
npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline <replacement id> --candidates auto
```

No key, no model call: it reads one public file, https://clearbar.grain64.com/guard/v1.json, and nothing from your repository leaves your machine. `--format json` for scripts; `--fail-within 30` exits 1 while any pinned id shuts down within 30 days, so a weekly job warns you before the date. No rows yet? `npx github:grain64-labs/clearbar run --example --baseline <replacement id> --fake` shows the report on the bundled example rows, simulated, at no cost.

The same scan runs in CI on every pull request and once a week, with the result in the job summary. `fail-within: 30` fails the job a month before a pinned model shuts down:

```yaml
# .github/workflows/clearbar-scan.yml
on:
  pull_request:
  schedule:
    - cron: "0 7 * * 1" # Mondays 07:00 UTC
  workflow_dispatch:
jobs:
  guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: grain64-labs/clearbar@v13
        with:
          fail-within: 30 # fail the job while a pinned id shuts down within 30 days (or already has)
```

## Run it on your own rows

```bash
export OPENROUTER_API_KEY=...        # read from the environment only, never written to a file or report
npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt \
  --baseline openai/gpt-6.1-sol --candidates auto --bar 0.9 --bill 500/mo
```

No prompt file yet? `--prompt` also takes the text itself in quotes (`--prompt "Classify the ticket as billing, bug or other. Answer with the label only."`), and `clearbar run pairs.csv prompt.txt --baseline …` works without the flag names.

You get the verdict in the terminal, `clearbar-report.html` (one self-contained file that lists the rows each model gets wrong) and `clearbar-result.json`. Finished calls are kept in `./.clearbar/`, so a re-run, or a run you stopped halfway, never pays twice for the same call. `--max-spend` (default $2) stops the run before it spends more.

To try it with no key and no spend, add `--fake`: a simulated model answers, and every output says SIMULATED. The rows in `examples/` work as they are:

```bash
git clone https://github.com/grain64-labs/clearbar && cd clearbar
node bin/clearbar.mjs run --data examples/pairs.csv --prompt examples/prompt.txt \
  --baseline openai/gpt-6.1-sol --candidates auto --bar 0.9 --bill 500/mo --fake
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
| `--candidates auto` or `id,id,...` | `auto` (the default) takes up to 6 current general text models cheaper than your baseline from the live OpenRouter list: the published verdicts' winners first, then the cheapest per price tier, a different provider per pick where it can, with no vision, code or domain variants. It prints each pick with its reason |
| `--bar 0.9` | the pass rate a model must reach |
| `--margin 0.05` | how much worse than the baseline still counts as the same (5 points) |
| `--bill 500/mo` | what this task costs you a month today, for the saving on that bill |
| `--max-spend 2` | dollars; the run stops before it spends more |
| `--fake` | simulated run, no key, no model call, no spend |

## How to read the verdict

- **Paired test.** Both models answer the same rows. Clearbar counts the rows the candidate lost that the baseline won, and the other way, and runs a one-sided paired score test (Tango's test for paired proportions) that the candidate is not worse by more than your margin. The p is computed in every case, including when the two models never disagree, so a handful of identical rows is not a match: 20 such rows give p = 0.15; 52 are needed (p = 0.049). "Not shown" means your rows cannot rule that out yet, not that the model is worse.
- **Wilson interval.** The 95% interval on each pass rate. When it reaches below your bar, the verdict says so.
- **Cost per successful task.** What you paid, retries included, divided by the rows that passed. This is the number your bill follows, not the per-token price.
- **N more rows would settle it.** When a cheaper model than the pick is not settled yet, Clearbar says how many more rows, if the pattern holds, would settle it.

## The key

Your key is read from `OPENROUTER_API_KEY` only. It goes into the Authorization header of calls to OpenRouter and nowhere else: no file, log, cache or report. `test/canary-key.test.mjs` checks this with a canary key against a local stand-in for OpenRouter. Your rows, the cache and the reports stay in your working folder.

## How the code is laid out

- `lib/` is the verdict engine: the same files, byte for byte, that compute the verdicts in the public library. `engine.mjs` runs the calls and retries, `score.mjs` checks answers, `stats.mjs` has the Wilson interval and the paired test, `report.mjs` builds the result, `resume.mjs` keeps the cache, `openrouter.mjs` talks to OpenRouter, and `cli.mjs` is the engine's own runner, which `resume.mjs` calls. `judge.mjs` scores free-text summaries with a judge model; `engine.mjs` imports it, but `clearbar run` checks answers against `expected` or asserts and never calls a judge.
- `src/` is the command line around the engine and holds no maths: argument parsing, the CSV, JSONL and promptfoo importers (`yaml.mjs` is a small reader for promptfoo files), the `auto` candidate pick, the `--fake` transport, and the terminal and HTML output.
- `bin/clearbar.mjs` is the command. `demo/` holds the two stored verdicts the demo prints (BANKING77 by default, Amazon sentiment with `--dataset sentiment`). `examples/` holds 100 rows to try.

## Tests

```bash
npm test
```

No key and no network. It covers the Wilson interval and the paired test against hand-worked figures, the cache (a re-run makes no new call), a 100-row simulated run with cost checked to the micro-dollar against the fixture, re-run reuse from the cache, the canary key, and the CSV, JSONL and promptfoo importers.

## What is free and what is hosted

- **Free, Apache-2.0, runs on your machine:** this CLI, the verdict engine (Wilson intervals, the paired non-inferiority test, cost per success with retries), the HTML report, and the CSV, JSONL and promptfoo importers. Model calls go from your machine to OpenRouter with your key.
- **Hosted, no account needed to read:** the public verdict library at https://clearbar.grain64.com/verdicts/ and the method at https://clearbar.grain64.com/docs.
- **Not here yet:** a verdict from production logs, a GitHub Action that opens the switch pull request, shareable report links.

## License

Apache-2.0. The example rows are the first 100 of a seeded sample of the Amazon Polarity test split (Apache-2.0); see `examples/SOURCE.md`.
