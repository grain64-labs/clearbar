// CHE-612 (M11 pass 2 item 1): the one source of the switch Action's workflow file. The README block, /docs#action and
// examples/switch-repo all show this file, so a copied snippet always has its name, its triggers and its permissions.
import { readFileSync } from "node:fs";
import { VERSION } from "./version.mjs";

export const WORKFLOW_SAMPLE = new URL("../examples/switch-repo/.github/workflows/clearbar.yml", import.meta.url);

/** The sample workflow, pinned to `ref` (the release tag by default). */
export function workflowSample(ref = VERSION) {
  return readFileSync(WORKFLOW_SAMPLE, "utf8").replace(/(grain64-labs\/clearbar\/switch@)v\d+/, `$1${ref}`);
}
