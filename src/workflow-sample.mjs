// the switch Action's workflow file, in one place: the README block and examples/switch-repo show this file.
import { readFileSync } from "node:fs";

export const WORKFLOW_SAMPLE = new URL("../examples/switch-repo/.github/workflows/clearbar.yml", import.meta.url);

/** The sample workflow, exactly as the file reads. */
export function workflowSample() {
  return readFileSync(WORKFLOW_SAMPLE, "utf8");
}
