// The public price-and-shutdown list (/guard/v1.json): where it is, how it is fetched, how it is read. Shared by
// `clearbar run` (the off-list notes) and `clearbar scan`; one copy.
import { readFileSync } from "node:fs";
import { VERSION } from "./version.mjs";

export const GUARD_URL = "https://clearbar.grain64.com/guard/v1.json";

// the fetch says which command made it (?via=<command>, user-agent clearbar-<agent>/<release>; the agent is the
// command unless the caller names another) and which release, so the site can count reads. Nothing else leaves the
// machine: no code, path, id or repo name.
export function guardRequest(src, via = "run", agent = via) {
  const u = new URL(src);
  if (u.host === new URL(GUARD_URL).host && !u.searchParams.has("via")) u.searchParams.set("via", via);
  return { url: u.toString(), headers: { "user-agent": `clearbar-${agent}/${VERSION}` } };
}

export async function loadGuard(src, { fetchImpl = fetch, via = "run", agent = via } = {}) {
  let data;
  if (/^https?:\/\//.test(src)) {
    const req = guardRequest(src, via, agent);
    const r = await fetchImpl(req.url, { headers: req.headers, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    data = await r.json();
  } else data = JSON.parse(readFileSync(src.replace(/^file:\/\//, ""), "utf8"));
  if (!data || data.schema !== "clearbar.guard.v1") throw new Error("not a clearbar.guard.v1 file");
  return data;
}
