# A sample repository for the Clearbar Action

A small app that labels product reviews with `openai/gpt-6.1-sol` (pinned in `app/classify.py` and `config/llm.yaml`),
100 labelled reviews in `evals/reviews.csv`, and the one workflow file that checks every month whether a cheaper model
is as good on them: `.github/workflows/clearbar.yml`. See the Clearbar README for its dry run.
