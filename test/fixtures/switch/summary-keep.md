## Clearbar: is a cheaper model safe to switch to?

**Keep `deepseek/deepseek-v4.1-flash`.** No cheaper candidate is shown to be as good on these rows at your bar, so no pull request. It runs again on its schedule; prices and models move monthly.

| model | passed | pass rate (95% interval) | $ per successful task | tries per task | as good as today's? |
|---|---:|---|---:|---:|---|
| `deepseek/deepseek-v4.1-flash` (today) | 99/100 | 99.0% (94.5% to 99.8%) | $0.000008 | 1.04 | - |
| `openai/gpt-6-luna` | 96/100 | 96.0% (90.2% to 98.4%) | $0.000017 | 1.02 | not shown (lost 4, won 1) |

Rows: `reviews.csv`, 100 rows · bar 90.0% · tolerance 5 points · retries 2 · prices of 2026-11-05 · run cost $0.002472

The full report (every failed row, every model) is the `clearbar-verdict` artifact of [this run](https://github.com/sample-org/reviews-app/actions/runs/1234567890).

> **Simulated run (`fake: true`).** No model was called and nothing was spent: the numbers show the method, not a real model. Do not merge this one.
