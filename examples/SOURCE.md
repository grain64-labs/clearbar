The example rows are the first 100 of a 300-row seeded sample of the Amazon Polarity test split (fancyzhx/amazon_polarity on Hugging Face), licensed Apache-2.0. Labels are the dataset's own.

logs-200.jsonl: 200 logged chat calls in OpenAI chat format (`messages` ending in the assistant reply, plus `model`, `usage` and `latency_ms`). The replies are real: two runs of openai/gpt-6.1-terra on the same 100 BANKING77 test messages (PolyAI/banking77, CC BY 4.0) on 2026-11-05. The system prompt is the one those runs used, with the 77 intent labels listed after it. `completion_tokens` is the reply length / 4; `prompt_tokens` is solved from each call's real cost at that day's price ($1/M in, $5/M out), so the logged cost matches what the call cost. Built by tools/logs-fixture/build.mjs in the Clearbar workspace.

langfuse-observations.jsonl and helicone-export.jsonl: the first 60 rows of logs-200.jsonl (same replies, model and token counts) written in the Langfuse observations export shape and the Helicone export shape (`npx @helicone/export --include-body`), with field names from each tool's public docs, plus a few rows each importer must skip (a span, an error, a tool call, a plain-string input; an error status, a row without bodies). They show the importers read the same rows; they are not files exported from a Langfuse or Helicone account. Built by tools/logs-fixture/sources.mjs.

## promptfoo-results.json (M10 part 6)
The shape `promptfoo eval -o results.json` writes (OutputFile, results version 3; field names from promptfoo's
src/types: EvaluateResult provider, promptIdx, testIdx, success, failureReason 0/1/2, cost, latencyMs). It was NOT
written by promptfoo: tools/promptfoo-fixture/build.mjs fills it from a simulated clearbar run (--fake, offline) of
pairs.csv with prompt.txt, 7 providers x 100 tests, provider ids prefixed "openrouter:". The same run's verdict and
paired counts are kept in promptfoo-results.csv-verdict.json; test/promptfoo.test.mjs checks both paths agree.
