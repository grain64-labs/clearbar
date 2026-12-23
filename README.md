# Clearbar

**Find the cheapest model that is safe to switch to, on your own data, with your own key.**

Verdicts, shutdown dates and the method: https://grain64.com/clearbar/

Per-token price tells you little: retries and bad outputs change what a finished task costs. Clearbar runs your baseline and cheaper candidate models on the same rows and tells you, with a paired test, whether the cheaper one is **not worse than what you ship today**, and what a successful task costs with retries counted.

A real result (public data, run on 2026-11-04; yours will differ, which is the point of running it). The costs are what OpenRouter billed for each call (its `usage.cost`), retries included. The list prices stored with the result were read on 2026-11-05, about five hours after the run ended; they are only used to re-check the verdict when prices change.

Task: classification into 77 intents. Data: BANKING77 (PolyAI/banking77), test split, 150 rows (CC BY 4.0). Bar 70.0%, margin 5 points. The table shows all 10 models the run tried; the run cost, $0.578772, covers all of them and every retry.

| Model | Passed | Pass rate (95% interval) | Cost per successful task | vs baseline | Not worse than baseline by 5 points? |
|---|---|---|---|---|---|
| openai/gpt-6.1-sol | 129/150 | 86.0% (79.5%-90.7%) | $0.001272 | baseline | - |
| mistralai/mistral-small-2603 | 102/150 | 68.0% (60.2%-74.9%) | $0.000026 | 98.0% less | not shown to match (it lost 31 rows the baseline won, won 4 it lost) |
| openai/gpt-6-luna | 123/150 | 82.0% (75.1%-87.3%) | $0.000090 | 92.9% less | not shown to match (it lost 8 rows the baseline won, won 2 it lost) |
| meta-llama/llama-4-maverick | 107/150 | 71.3% (63.6%-78.0%) | $0.000125 | 90.2% less | not shown to match (it lost 24 rows the baseline won, won 2 it lost) |
| anthropic/claude-haiku-5.5 | 120/150 | 80.0% (72.9%-85.6%) | $0.000138 | 89.1% less | not shown to match (it lost 12 rows the baseline won, won 3 it lost) |
| qwen/qwen3.8-flash | 116/150 | 77.3% (70.0%-83.3%) | $0.000147 | 88.4% less | not shown to match (it lost 15 rows the baseline won, won 2 it lost) |
| deepseek/deepseek-v4.1-flash | 118/150 | 78.7% (71.4%-84.5%) | $0.000157 | 87.7% less | not shown to match (it lost 14 rows the baseline won, won 3 it lost) |
| google/gemini-3.5-flash-lite | 113/150 | 75.3% (67.9%-81.5%) | $0.000249 | 80.4% less | not shown to match (it lost 18 rows the baseline won, won 2 it lost) |
| openai/gpt-6.1-terra | 126/150 | 84.0% (77.3%-89.0%) | $0.000727 | 42.9% less | yes (it lost 3 rows the baseline won, won 0 it lost) |
| mistralai/mistral-large-4-0 | 95/150 | 63.3% (55.4%-70.6%) | $0.002274 | 78.8% more | not shown to match (it lost 34 rows the baseline won, won 2 it lost) |

Seven models are cheaper than GPT-6.1 Terra, and none of them passes the paired test: on the same rows, none is shown to be within 5 points of the baseline. GPT-6.1 Terra passes it (3 rows lost, 0 won) at $0.000727 per successful task instead of $0.001272: 43% less. On a $500/month bill for this task, that is $214.23 a month saved. The cheapest model on the list would have cost you accuracy. Failures, method and the full table: https://grain64.com/clearbar/verdicts/banking77-intent/

Prices move monthly. Check the table's date before you act on it.

## Try it: no key, no model call

```bash
npx github:grain64-labs/clearbar demo
```

Needs Node 20 or later. The download takes most of the time; the demo itself runs in under a second. It prints the stored verdict above:

```text
A stored real verdict: 150 rows of BANKING77 (PolyAI/banking77), test split (CC BY 4.0), run 2026-11-04.
No key, no model call. Prices move monthly: yours will differ, which is why you run it on your own rows.

Banking customer-message intent classification (77 intents): 150 rows, bar 70.0%, tolerance 5 points, retries 2
prices of 2026-11-05, run 2026-11-04, run cost $0.5788

model                            passed  pass rate (95% interval)       $/success  tries    same as baseline?
openai/gpt-6.1-sol              129/150  86.0% (79.5%-90.7%)            $0.001272   1.00    baseline
mistralai/mistral-small-2603    102/150  68.0% (60.2%-74.9%)            $0.000026   1.00    not shown to match (lost 31, won 4)
openai/gpt-6-luna               123/150  82.0% (75.1%-87.3%)             $0.00009   1.01    not shown to match (lost 8, won 2)
meta-llama/llama-4-maverick     107/150  71.3% (63.6%-78.0%)            $0.000125   1.00    not shown to match (lost 24, won 2)
anthropic/claude-haiku-5.5      120/150  80.0% (72.9%-85.6%)            $0.000138   1.03    not shown to match (lost 12, won 3)
qwen/qwen3.8-flash              116/150  77.3% (70.0%-83.3%)            $0.000147   1.15    not shown to match (lost 15, won 2)
deepseek/deepseek-v4.1-flash    118/150  78.7% (71.4%-84.5%)            $0.000157   1.21    not shown to match (lost 14, won 3)
google/gemini-3.5-flash-lite    113/150  75.3% (67.9%-81.5%)            $0.000249   1.00    not shown to match (lost 18, won 2)
openai/gpt-6.1-terra            126/150  84.0% (77.3%-89.0%)            $0.000727   1.00    yes (lost 3, won 0)
mistralai/mistral-large-4-0      95/150  63.3% (55.4%-70.6%)            $0.002274   1.71    not shown to match (lost 34, won 2)

VERDICT: switch to openai/gpt-6.1-terra.
  Paired test: not worse than the baseline by more than 5 points: on the 150 rows both ran, it got 3 wrong that the baseline got right, and 0 right that the baseline got wrong (one-sided p = 0.0459, under 0.05).
  Pass rate 84.0%, 95% interval 77.3% to 89.0% (bar 70.0%; baseline 86.0%, 79.5% to 90.7%).
  Cost per successful task, retries counted: $0.000727 vs $0.001272 (42.9% less).
  On a $500/month bill for this task: you would pay $285.77, saving $214.23 a month.

  Open: openai/gpt-6-luna got 8 rows wrong that openai/gpt-6.1-sol got right and 2 the other way; 150 rows are too few to call that within 5 points. If the pattern holds, 1,619 more rows would settle it.

verdict by Clearbar - https://grain64.com/clearbar/docs/?utm_source=cli

Your turn, on your own rows (key from OPENROUTER_API_KEY; add --fake to try it with no key):
  npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline openai/gpt-6.1-sol --candidates auto --bar 0.9 --bill 500/mo

The sentiment demo, where nearly every model passes: npx github:grain64-labs/clearbar demo --dataset sentiment
```

`--bill 2000/mo` restates the saving against your own bill. `clearbar demo --dataset sentiment` prints the other stored verdict: 300 Amazon reviews, where nearly every model passes and Mistral Small is 94% cheaper (https://grain64.com/clearbar/verdicts/amazon-sentiment/).

All stored results, one row per task and model with cost per successful task and the date of the run, are also a dataset: https://huggingface.co/datasets/grain64-labs/clearbar-llm-cost-per-success (CC BY 4.0).

## Is a model you pin shutting down? `clearbar scan`

OpenAI retires gpt-4o-mini, gpt-4o, gpt-4.1 and gpt-4.1-mini on 2027-01-14 (replacement gpt-6-luna): https://grain64.com/clearbar/guard/openai-2027-01-14/

Which model cheaper than gpt-6-luna still passes, per retiring id, from stored paired verdicts on public tasks: [gpt-4o-mini](https://grain64.com/clearbar/switch/gpt-4o-mini/) · [gpt-4o](https://grain64.com/clearbar/switch/gpt-4o/) · [gpt-4.1](https://grain64.com/clearbar/switch/gpt-4.1/) · [gpt-4.1-mini](https://grain64.com/clearbar/switch/gpt-4.1-mini/) · [all retiring models](https://grain64.com/clearbar/switch/)

```bash
npx github:grain64-labs/clearbar scan
```

Run it in your repository root. It lists every pinned model id with an announced shutdown: where it is pinned (file and line), the date and the days left, the vendor's replacement and the vendor's page. Then, for each replacement, it prints two commands that test it against cheaper models on your own task. The first needs no labels, only your production logs; the second takes rows you wrote:

```bash
npx github:grain64-labs/clearbar run --logs export.jsonl --candidates <replacement id>,auto --bill 500/mo
npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt --baseline <replacement id> --candidates auto
```

No key, no model call: it reads one public file, https://clearbar.grain64.com/guard/v1.json, and nothing from your repository leaves your machine. `--format json` for scripts; `--fail-within 30` exits 1 while any pinned id shuts down within 30 days, so a weekly job warns you before the date. No rows yet? `npx github:grain64-labs/clearbar run --example --baseline <replacement id> --fake` shows the report on the bundled example rows, simulated, at no cost.

Moving to a gpt-6 model can need more than the new name. Where a file that pins the retiring id also passes `tools`, `stop`, `temperature`, `top_p` or `logprobs`, `scan` lists those lines and what to do (for gpt-6-luna, what OpenAI's pages say). It is a text search of that file, so settings passed from elsewhere are not seen.

The same scan runs in CI on every pull request and once a week, with the result in the job summary. `fail-within: 30` fails the job a month before a pinned model shuts down:

```yaml
# .github/workflows/clearbar-scan.yml
permissions:
  contents: read
on:
  pull_request:
  schedule:
    - cron: "0 7 * * 1" # Mondays 07:00 UTC
  workflow_dispatch:
jobs:
  guard:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<full-commit-sha> # pin by full commit SHA, not by tag
      - uses: grain64-labs/clearbar@<full-commit-sha> # the commit of a release you have read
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
| `--effort none` | ask candidates for a reasoning effort (`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`). Sent only to candidates whose OpenRouter listing names the level, never to your current model; the result says which models got it |
| `--bar 0.9` | the pass rate a model must reach |
| `--margin 0.05` | how much worse than the baseline still counts as the same (5 points) |
| `--bill 500/mo` | what this task costs you a month today, for the saving on that bill |
| `--max-spend 2` | dollars; the run stops before it spends more |
| `--concurrency 6` | how many calls run at once, 1 to 32; lower it if OpenRouter rate-limits you |
| `--out csv,jsonl,junit` | also write the verdict as `clearbar-result.csv`, `.jsonl` and `.junit.xml` beside the JSON (one row, or one test case, per model) |
| `--fake` | simulated run, no key, no model call, no spend |

`--candidates id,auto` runs the model you name first, then the automatic picks (no model twice).

### In a CI job

`clearbar run` ends with an exit code a pipeline can read:

| Exit code | Meaning |
|---|---|
| 0 | a candidate is both at your bar and shown to be as good as the baseline: the verdict is *switch* |
| 4 | no candidate is both at your bar and shown to be as good as the baseline: the verdict is *keep*, so a CI job fails here (at the default 5-point margin, a run with fewer than 52 rows can never show it, so it ends here too) |
| 3 | no current model on the list is cheaper than the baseline, so nothing was tested or spent |
| 2 | a mistake in the command or the data |

A run stopped by `--max-spend` before every row ran exits 0 and says so. A cap set below the probe's estimate refuses the run before it spends, and exits 2. A `--logs` run has no verdict until you decide the rows that differ, so it exits 0.

```bash
npx github:grain64-labs/clearbar run --data pairs.csv --prompt prompt.txt \
  --baseline openai/gpt-6.1-sol --bar 0.9 --out junit,csv
```

`--out junit` writes `clearbar-result.junit.xml` for the test report your CI already shows: a `verdict` case that fails on *keep*, the baseline (fails only when it is below your bar) and one skipped case, with the reason, for each candidate that is not the answer. `csv` and `jsonl` give one row per model with the pass rate, interval, cost per successful task and the paired counts. Try it with no key: `npx github:grain64-labs/clearbar run --example --baseline openai/gpt-6.1-sol --fake --out junit`.

## No labels? Start from your production logs

Writing 100 expected answers is the slow part. If you log your model calls, the log already holds the rows: the conversation that went in and the answer your current model gave.

```bash
npx github:grain64-labs/clearbar run --logs export.jsonl --candidates auto --bill 500/mo
```

- **What it reads.** OpenAI chat logs, one call per line (the `messages` sent and the assistant reply, as one object or as a request and response pair); a Langfuse observations export (JSONL or JSON; generation observations only); a Helicone export made with `npx @helicone/export --format jsonl --include-body`. CSV, Parquet and gzipped exports are refused with the line that re-exports them as JSONL. Rows it cannot use are skipped and counted: tool calls, tool turns, non-text content, empty replies, logged errors, calls to another model.
- **Your current model is the baseline and is not called again.** Its logged replies are the reference; its cost is the logged token usage at today's OpenRouter price. Only the candidates are called. When the log holds several models, the one behind more than half the calls is the baseline (the run prints `baseline openai/gpt-5 (200 of 201 calls; --baseline to choose another)`) and the rest are skipped and counted. A model that left the OpenRouter list since 22 November 2026 is priced at its last listed price from Clearbar's shutdown data, and the run, the report and the result file name that date; it is never called. A model that left before that date is refused, as no price is stored for it.
- **Agreement first.** A one-line reply of 60 characters or less is compared as a label, a JSON reply as JSON, and longer replies go to a judge asked "same answer?", checked first without labels (a reply against itself must pass, against another row's different reply must fail). The judge is your logged model, unless that model has a shutdown date in Clearbar's shutdown data (`/guard/v1.json`): then its vendor replacement judges, and the run says so (`judge: openai/gpt-6.1-sol (openai/gpt-5 shuts down 2026-12-11)`). `--judge` picks another. The result reads "Agrees with your current model on N of M rows (paired, 95% lower bound X%); here are the K rows where they differ." That is not a switch verdict, and every output says so.
- **Then your decisions.** The report lists the rows where a candidate differs. You decide those where the leading candidate differs (the cheapest that meets your bar on agreement, or the closest): the report says "4 decisions settle <model>". The others are optional, and each other candidate is scored once the rows where it differs are decided; until then it is listed as agreement only. The report keeps your choices in your browser, so a reload keeps them. Save decisions downloads `clearbar-labels.json` to your downloads folder, and `npx github:grain64-labs/clearbar rescore --labels clearbar-labels.json --bill <this task's monthly bill>/mo`, run in the run's folder, finds it there (the newest `clearbar-labels*.json` for this run, and it prints which) and turns agreement into the usual verdict (paired test, cost per 1,000 successful tasks, and with `--bill` the saving in dollars a month) with no model call. It refuses while a required row has no decision.
- **The limit.** A mistake every model makes, your current model included, never shows as a difference, so you are never asked about it. Agreement measures sameness, not accuracy. On the bundled example log (200 BANKING77 bank messages with a real GPT-6.1 Terra reply each), the logged model is wrong on 16 of the 200 rows against the dataset's own labels. If your current model is often wrong, start from labelled rows (`--data`).

Try it with no key; every output says SIMULATED:

```bash
npx github:grain64-labs/clearbar run --logs --example --fake
npx github:grain64-labs/clearbar rescore --example
```

Run the second line in the same folder, after the first: it scores the run the first one wrote. With `--fake`, the example runs the same six candidates at their stored prices, so the bundled decisions match them. With a key it runs those of the six that today's list still carries, at today's prices, and `rescore --example` skips decisions for any that are gone. On your own log, `--candidates auto` picks from today's list.

## Already ran an eval in promptfoo?

```bash
npx github:grain64-labs/clearbar verdict --promptfoo results.json --baseline <provider id>
```

It reads the file `promptfoo eval -o results.json` writes and gives the same paired verdict, with no key and no model call. Pass and fail are your own promptfoo asserts; results are paired by test; cost is the cost promptfoo wrote per result. A provider with no cost in the file is left out and named. promptfoo's retries are not in the file, so tries per task show as 1. `verdict --promptfoo --example` uses a bundled file in promptfoo's format, built from a simulated run, not written by promptfoo.

## Share the verdict with your team: `clearbar share`

Every verdict ends with `Share with your team: clearbar share`. Run it in the folder of the run:

```bash
npx github:grain64-labs/clearbar share                      # clearbar-result.json
npx github:grain64-labs/clearbar share clearbar-labelled.json   # after a rescore
```

It prints one link, `https://clearbar.grain64.com/r/<id>`, for your manager or team: the verdict, the mode (labelled or agreement), the table, cost per successful task, the monthly saving at your `--bill`, and the models' replies on the failed rows (or, after a log run, the rows where the leading candidate differs from your current model). The page is not listed and not indexed; anyone with the link can open it.

- **What is sent:** figures and model replies only. Inputs and expected answers are sent only with `--with-inputs`; the server drops them otherwise, whatever a client sends. At most 60 rows.
- **Never your key:** `share` does not read `OPENROUTER_API_KEY`, and a share holding anything shaped like a key (`sk-or-...`) is not sent; the server refuses one too.
- **Delete it:** `clearbar share --delete <id> --token <token>`. The token is printed once and kept in `.clearbar/shares.json` (so `--token` can be left out in the same folder). After that the link says the page was deleted.

The shared page also offers Team Watch: a monthly re-check of up to 5 stored datasets when prices or models change, a shared verdict history and the manager report, at $29 per month per team. It is a waitlist today: no payment is taken, and this CLI stays free.

## The switch Action

Add one workflow file. Once a month (and when you run it by hand, and when a file that pins the model changes), it runs the verdict on the rows in your repository with your own OpenRouter key. When a cheaper model is shown to be as good, the job summary says which, with the verdict, the monthly saving and the rows the new model failed, and the swap of the pinned model id is in a patch you can apply. When none is, the summary says so and nothing else happens.

The workflow below is read-only: its token can read your repository and nothing else, so a run cannot push or open anything. To have the Action open the pull request itself, change three lines: set `open-pr: "true"` (or delete the line), delete `persist-credentials: false` under the checkout, and give the workflow `contents: write` and `pull-requests: write` in place of `contents: read`. A workflow that can push holds your OpenRouter key too, so do that only after you have read the release you pin.

A push runs the verdict only when it changes a line that pins a model id or the rows file; any other push, a run after you merged its pull request, and a run where your model is already the cheapest make no model call and end green.

This workflow holds your OpenRouter key, and the opt-in above gives it write access, so pin both Actions by full commit SHA (replace `<full-commit-sha>`), not by tag, and read the release you pin.

```yaml
# .github/workflows/clearbar.yml
name: clearbar
on:
  workflow_dispatch:
  schedule:
    - cron: "0 6 1 * *" # the 1st of each month, 06:00 UTC
  push:
    branches: [main]
    paths: ["app/**", "config/**", "evals/**"] # where your model id and your rows live
permissions:
  contents: read # read only: the verdict goes to the job summary and an artifact; the text above this file says how to let it open the pull request
jobs:
  verdict:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<full-commit-sha> # pin by full commit SHA, not by tag
        with:
          persist-credentials: false
      - uses: grain64-labs/clearbar/switch@<full-commit-sha> # the commit of a release you have read
        with:
          data: evals/reviews.csv # rows with input and expected (.csv, .jsonl or a promptfoo tests file)
          prompt: evals/prompt.txt
          # No baseline: line: it tests from the one OpenRouter id your code pins, so after you merge
          # a switch, the next month tests from the new model with no edit here.
          open-pr: "false" # summary and patch only: nothing is pushed
          volume: 1.5m/mo # optional: tasks a month, for the saving in dollars (stays true after a switch)
          openrouter-api-key: ${{ secrets.OPENROUTER_API_KEY }}
```

- **Rows or logs.** `data` and `prompt` take rows with the answer you expect. `logs` takes a chat-log export instead (OpenAI, Langfuse or Helicone); with `labels` (the decisions file you save from the report and commit) it gives the full verdict. Without `labels` a log run gives agreement only and never opens a pull request: agreement with your current model is not proof that a model is as good.
- **The saving in dollars.** `volume` is how many times a month the task runs; the saving is that volume times the drop in cost per successful task. It does not change with the model, so the next pull request after a merge is still right. `bill` (what the task costs a month today) works too, but it is the bill of the model you use now: after you merge a switch, set it to the new bill (the pull request gives the figure) or the next saving is overstated.
- **After you merge (when the Action opens pull requests).** The push that merges a Clearbar pull request makes no model call and ends green: the switch commit carries a `Clearbar-Switch: <from> -> <to>` line, and a push whose only id change is that switch is skipped. The new model is tested on the next schedule, or when you run the workflow by hand. A push that changes a pinned id by hand, or your rows, still runs the verdict. If your repository's squash merge default message (Settings > General > Pull Requests) is "Pull request title", merge with Clearbar's title unchanged: an edited title drops the switch's `Clearbar-Switch:` line, so that push runs the verdict and spends calls, and its summary names this setting.
- **Settings the new model treats differently.** When the swap moves to a gpt-6 model and a file that pins the old id also passes `tools`, `stop`, `temperature`, `top_p` or `logprobs`, the pull request title starts "Not safe to merge as it is" and the text lists the lines and what to do. The Action changes the model id only.
- **The other inputs:** `effort` (a reasoning effort for the candidates that list it, such as `none`; empty leaves each model at its default), `candidates` (default `auto`), `bar` (0.9), `margin` (0.05), `bill`, `max-spend` (dollars of your OpenRouter credit per run, default 2), `paths` (where to look for the pinned id, default the whole repository), `open-pr` (`false` for the summary and the patch only), `fake` (`true` for a simulated run: no key, no model call, no spend).
- **Leave `baseline:` out.** Without it, every run tests from the one OpenRouter id your code pins, so after you merge a switch the next month tests from the new model with no edit. A variant such as `:nitro` or a dated form of another id is not counted as a second id. Set `baseline:` only when your code pins several ids; then, after you merge a switch, set it to the new id by hand (the pull request's first line names the line, as GitHub does not let a workflow's own token change files in `.github/workflows/`). Until you do, runs make no model call, and the run page shows a warning that names the line.
- **Where it swaps.** It finds the pinned id with the same code as `clearbar scan` and changes exactly those strings. Your rows, your prompt and files in `.github/workflows/` are never changed. Variants such as `:nitro` or a dated id are listed under "Found but not changed".
- **One setting (only when the Action opens the pull request).** Most repositories do not let Actions open pull requests until you tick **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**. Until then the Action still pushes the branch, and the job summary says which setting to tick and gives a one-click link that opens the pull request. The patch, the pull request text and the full report are always in the run's `clearbar-verdict` artifact.
- **What a run costs.** Your OpenRouter credit, at your rows and the current prices. The sample below, 100 rows and 7 models, is 700 calls: about $0.06 at the 2026-11-05 prices (an estimate from the rows' length, not a measured run). `max-spend` caps every run (default $2). A skipped run costs nothing.
- **The key.** It is passed to the verdict step only and removed before the step that pushes and calls GitHub. `test/switch-action.test.mjs` runs the Action's own steps with a canary OpenRouter key and a canary GitHub token, and finds neither in the output, the summary, the pull request, the patch or the artifact.
- **The report stays out of your repository.** The run works in the runner's temp folder; the only change to your files is the swap.

### A dry run on the sample repository

`examples/switch-repo` is a small app that labels product reviews with `openai/gpt-6.1-sol`, pinned in `app/classify.py` and `config/llm.yaml`, with 100 labelled reviews and the workflow above. This is the Action's run on it with `fake: true`, so the numbers are simulated: they show what you get, not how real models do. Real runs use your key and your rows. The run below had `open-pr` on; with the read-only workflow above, the same text is the job summary and the patch, and nothing is pushed.

The pull request it opens is titled **Switch openai/gpt-6.1-sol to anthropic/claude-haiku-5.5: 95.0% less per successful task**, and starts:

> **`anthropic/claude-haiku-5.5` passed your rows as well as `openai/gpt-6.1-sol` and costs 95.0% less per successful task**, retries counted ($0.000017 vs $0.000341).
>
> **Paired test:** not worse than the baseline by more than 5 points: on the 100 rows both ran, it got 3 wrong that the baseline got right, and 3 right that the baseline got wrong (one-sided p = 0.0427, under 0.05).
>
> **At 1,500,000 tasks a month:** $511.50 becomes $25.50, saving **$486.00 a month**.
>
> **What this pull request changes**
> - `app/classify.py:5`: `openai/gpt-6.1-sol` → `anthropic/claude-haiku-5.5`
> - `config/llm.yaml:3`: `openai/gpt-6.1-sol` → `anthropic/claude-haiku-5.5`
>
> Found but not changed (check by hand):
> - `config/llm.yaml:6`: `openai/gpt-6.1-sol:nitro`: a variant or dated form of the id; change it by hand if it should move too

It goes on with the rows the new model failed (up to five shown, all in the report) and every model tried. The diff:

```diff
--- a/app/classify.py
+++ b/app/classify.py
-MODEL = "openai/gpt-6.1-sol"
+MODEL = "anthropic/claude-haiku-5.5"
--- a/config/llm.yaml
+++ b/config/llm.yaml
 reviews:
-  model: openai/gpt-6.1-sol
+  model: anthropic/claude-haiku-5.5
```

To see it yourself without a GitHub run, from a clone of this repository:

```bash
cp -R examples/switch-repo /tmp/switch-repo && cd /tmp/switch-repo && git init -q && git add -A && git commit -qm init && cd -
node bin/clearbar.mjs run --data /tmp/switch-repo/evals/reviews.csv --prompt /tmp/switch-repo/evals/prompt.txt \
  --baseline openai/gpt-6.1-sol --candidates auto --bill 500/mo --fake --json /tmp/clearbar-result.json
node bin/clearbar.mjs switch --result /tmp/clearbar-result.json --repo /tmp/switch-repo --out /tmp --open-pr false --bill 500/mo
git -C /tmp/switch-repo diff
```

Here `--bill 500/mo` stands in for the workflow's `volume:`, so the saving line reads against a $500 bill. `clearbar switch` writes `pr-body.md`, `summary.md` and `clearbar-switch.patch` to `--out`; with `--open-pr false` it leaves the swap in the working tree and pushes nothing.

## How to read the verdict

- **Paired test.** Both models answer the same rows. Clearbar counts the rows the candidate lost that the baseline won, and the other way, and runs a one-sided paired score test (Tango's test for paired proportions) that the candidate is not worse by more than your margin. The p is computed in every case, including when the two models never disagree, so a handful of identical rows is not a match: 20 such rows give p = 0.15; 52 are needed (p = 0.049). "Not shown" means your rows cannot rule that out yet, not that the model is worse.
- **Wilson interval.** The 95% interval on each pass rate. When it reaches below your bar, the verdict says so.
- **Cost per successful task.** What you paid, retries included, divided by the rows that passed. This is the number your bill follows, not the per-token price.
- **N more rows would settle it.** When a cheaper model than the pick is not settled yet, Clearbar says how many more rows, if the pattern holds, would settle it.

## The key

Your key is read from `OPENROUTER_API_KEY` only. It goes into the Authorization header of calls to OpenRouter and nowhere else: no file, log, cache or report. `test/canary-key.test.mjs` checks this with a canary key against a local stand-in for OpenRouter. Your rows, the cache and the reports stay in your working folder. Two things reach clearbar.grain64.com: the read of the public shutdown-date list (see "What is free and what is hosted"; no key, no rows), and, only when you run `clearbar share`, what is listed above. `test/share.test.mjs` runs `share` with the same canary key in the environment and checks the request, the output and every file.

To check where your data goes, read `lib/openrouter.mjs` (the only code that sends a request to a model, with your key), `src/guard.mjs` (the read of the public list), `src/share.mjs` (`clearbar share`) and `lib/resume.mjs` (the cache).

## How the code is laid out

- `lib/` is the verdict engine: the engine that computes the verdicts in the public library, without the extra fields the hosted public library adds. `engine.mjs` runs the calls and retries, `score.mjs` checks answers, `stats.mjs` has the Wilson interval and the paired test, `report.mjs` builds the result, `resume.mjs` keeps the cache, `openrouter.mjs` talks to OpenRouter, and `cli.mjs` is the engine's own runner, which `resume.mjs` calls. `judge.mjs` asks a judge model whether two replies say the same thing. `clearbar run` with `expected` answers or asserts never calls it. `clearbar run --logs` does, for long free-text replies (see the logs section above), and those calls are billed to your key.
- `src/` is the command line around the engine and holds no maths: argument parsing, the CSV, JSONL and promptfoo importers (`yaml.mjs` is a small reader for promptfoo files), the `auto` candidate pick, the `--fake` transport, and the terminal and HTML output. `logs.mjs` reads OpenAI, Langfuse and Helicone logs, `agreement.mjs` and `agreement-html.mjs` build the agreement result and report, `rescore.mjs` turns saved decisions into a verdict, `promptfoo-results.mjs` reads a promptfoo results file, and `scan.mjs` is `clearbar scan`. `switch.mjs` is `clearbar switch`: it swaps the pinned id, writes the pull request text and the patch, and opens the pull request. `share.mjs` is `clearbar share`: it builds the share document and uploads or deletes it.
- `bin/clearbar.mjs` is the command. `action.yml` is the scan Action; `switch/action.yml` is the switch Action, and `examples/switch-repo` is its sample repository. `demo/` holds the two stored verdicts the demo prints (BANKING77 by default, Amazon sentiment with `--dataset sentiment`). `examples/` holds 100 rows to try, the 200-call example log with its decisions, and the promptfoo results file.

## Tests

```bash
npm test
```

No key and no network. It covers the Wilson interval and the paired test against hand-worked figures, the cache (a re-run makes no new call), a 100-row simulated run with cost checked to the micro-dollar against the fixture, re-run reuse from the cache, the canary key, the CSV, JSONL and promptfoo importers, the log importers, agreement and rescore, the promptfoo results reader, the scan, `clearbar share` on a local stand-in for the share server, and the switch Action: its own steps run under bash on a fixture repository with a local stand-in for GitHub, and the pull request text and diff must match stored files exactly.

## What is free and what is hosted

- **Free, Apache-2.0, runs on your machine:** this CLI, the verdict engine (Wilson intervals, the paired non-inferiority test, cost per success with retries), the HTML report, the CSV, JSONL and promptfoo importers, the OpenAI, Langfuse and Helicone log importers, the promptfoo results reader, and the scan and switch Actions (they run in your own GitHub workflow). Model calls go from your machine or your runner to OpenRouter with your key.
- **A read from clearbar.grain64.com, no key and none of your data:** `clearbar run --logs` fetches one public file, https://clearbar.grain64.com/guard/v1.json (shutdown dates and last listed prices), when the logged model has left the OpenRouter list or free-text replies need a judge. The request names the command and the release (`?via=run`, user-agent `clearbar-run/<release>`) so the site can count reads; the site also sees your IP address, as with any request. Nothing else is sent: no key, rows, path or repository name. `--guard <file>` reads a saved copy and makes no request. `clearbar scan` reads the same file.
- **Hosted, no account needed to read:** the public verdict library at https://grain64.com/clearbar/verdicts/ and the method at https://grain64.com/clearbar/docs/.
- **Hosted, when you ask for it:** a shared verdict page from `clearbar share`, which you can delete. Team Watch (monthly re-checks for a team) is a waitlist: no payment is taken.

## License

Apache-2.0. The example rows are the first 100 of a seeded sample of the Amazon Polarity test split (Apache-2.0); see `examples/SOURCE.md`.
