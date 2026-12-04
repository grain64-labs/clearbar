**`deepseek/deepseek-v4.1-flash` passed your rows as well as `openai/gpt-6.1-sol` and costs 97.7% less per successful task**, retries counted ($0.000008 vs $0.000341).

**Paired test:** not worse than the baseline by more than 5 points: on the 100 rows both ran, it got 1 wrong that the baseline got right, and 3 right that the baseline got wrong (one-sided p = 0.0062, under 0.05).

**Pass rate:** 99.0%, 95% interval 94.5% to 99.8% (your bar 90.0%; `openai/gpt-6.1-sol` 97.0%).

**On a $500/month bill for this task:** $11.73 a month, saving **$488.27 a month**.

### What this pull request changes

- **After you merge, set `baseline: deepseek/deepseek-v4.1-flash` in `.github/workflows/clearbar.yml:23` by hand.** GitHub does not let a workflow's own token change workflow files, and the next run must test from the model you use then.
- `app/classify.py:5`: `openai/gpt-6.1-sol` → `deepseek/deepseek-v4.1-flash`
- `config/llm.yaml:3`: `openai/gpt-6.1-sol` → `deepseek/deepseek-v4.1-flash`

Found but not changed (check by hand):
- `config/llm.yaml:6`: `openai/gpt-6.1-sol:nitro`: a variant or dated form of the id; change it by hand if it should move too

### Where `deepseek/deepseek-v4.1-flash` failed

<details><summary><code>deepseek/deepseek-v4.1-flash</code> failed 1 of 100 rows (first 1 below; all in the report)</summary>

| row | expected | got | why |
|---|---|---|---|
| az-29 | negative | (simulated wrong answer) | answered something other than "negative" |

</details>

### Every model tried

| model | passed | pass rate (95% interval) | $ per successful task | tries per task | as good as today's? |
|---|---:|---|---:|---:|---|
| `openai/gpt-6.1-sol` (today) | 97/100 | 97.0% (91.5% to 99.0%) | $0.000341 | 1.03 | - |
| `deepseek/deepseek-v4.1-flash` | 99/100 | 99.0% (94.5% to 99.8%) | $0.000008 | 1.04 | yes (lost 1, won 3) |
| `anthropic/claude-haiku-5.5` | 97/100 | 97.0% (91.5% to 99.0%) | $0.000017 | 1.01 | yes (lost 3, won 3) |
| `openai/gpt-6-luna` | 96/100 | 96.0% (90.2% to 98.4%) | $0.000017 | 1.02 | not shown (lost 4, won 3) |
| `mistralai/mistral-small-2603` | 98/100 | 98.0% (93.0% to 99.5%) | $0.000025 | 1.03 | yes (lost 2, won 3) |
| `google/gemini-3.5-flash-lite` | 97/100 | 97.0% (91.5% to 99.0%) | $0.000054 | 1.02 | yes (lost 3, won 3) |
| `openai/gpt-6.1-terra` | 98/100 | 98.0% (93.0% to 99.5%) | $0.000166 | 1.02 | yes (lost 2, won 3) |

Rows: `reviews.csv`, 100 rows · bar 90.0% · tolerance 5 points · retries 2 · prices of 2026-11-05 · run cost $0.0611

The full report (every failed row, every model) is the `clearbar-verdict` artifact of [this run](https://github.com/sample-org/reviews-app/actions/runs/1234567890).

> **Simulated run (`fake: true`).** No model was called and nothing was spent: the numbers show the method, not a real model. Do not merge this one.

---
Opened by the [Clearbar](https://clearbar.grain64.com/docs?utm_source=action&utm_campaign=switch) Action in your own workflow, with your own OpenRouter key; it runs again on its schedule. Review the failed rows above before you merge.
