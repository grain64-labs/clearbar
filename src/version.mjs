// R CHE-515 item 5: the version a user, QA or a bug report names is the release tag (v13, v14 ...), the same tag the
// README's CI snippet pins. package.json carries it as <release>.0.0; bump it with each release.
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
export const VERSION = "v" + String(pkg).split(".")[0];
