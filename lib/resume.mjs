// A run that loses nothing (CHE-118 item 2). Every finished cell is appended to a checkpoint file the moment it
// completes; a later run loads it and pays only for the cells still missing. The cap is cumulative across resumes
// (cells already paid for count against it), and a probe of the first rows scales to a full-cell estimate BEFORE the
// real run: a cell whose estimate exceeds the cap is refused with nothing further spent, instead of stopping at 44%.
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { runAll, cellKey } from "./engine.mjs";
import { runVerdict } from "./cli.mjs";
import { fetchModelPrices } from "./openrouter.mjs";

export function loadCheckpoint(file) {
  const cache = new Map();
  if (!file || !existsSync(file)) return cache;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try { const { key, cell } = JSON.parse(line); cache.set(key, cell); } catch { /* a torn last line from a killed run: that cell is simply paid again */ }
  }
  return cache;
}

const saver = (file) => (cell) => { if (file) appendFileSync(file, JSON.stringify({ key: cell.key, cell }) + "\n"); };
// a logged baseline cell (log mode) was paid for in production, not by this run
const sumCost = (cache) => [...cache.values()].reduce((s, c) => s + (c.logged ? 0 : c.cost || 0), 0);

/**
 * status: "complete" (result set) | "capped" (cells kept in the checkpoint; run again with a higher --cap to resume)
 *       | "estimate_exceeds_cap" (probe done, nothing more spent).
 */
export async function runResumable({ config, rows, apiKey, transport, prices, checkpoint, cap, probeRows = 20, concurrency = 6, log = () => {}, sleep, now, calibration }) {
  const cache = loadCheckpoint(checkpoint);
  const onCell = saver(checkpoint);
  const models = [config.baseline, ...config.candidates];
  const alreadySpent = sumCost(cache);
  const out = { status: "complete", alreadySpent, resumedCells: 0 };
  const wanted = (rs) => rs.flatMap((row) => models.map((m) => cellKey(config, m, row)));
  out.resumedCells = wanted(rows).filter((k) => cache.has(k)).length;
  const room = cap == null ? null : Math.max(0, cap - alreadySpent);

  // Probe: price the first rows (kept in the checkpoint, never wasted) and scale to the whole cell.
  const probe = rows.slice(0, Math.min(probeRows, rows.length));
  if (cap != null && rows.length > probe.length && wanted(probe).some((k) => !cache.has(k))) {
    const snap = prices ? { prices } : await fetchModelPrices();
    const p = await runAll({ config: { ...config, spend_cap_usd: room }, models, rows: probe, transport: transport || (await import("./openrouter.mjs")).makeOpenRouterTransport(apiKey), prices: snap.prices, cache, concurrency, sleep, onCell });
    if (p.capped) return { ...out, status: "estimate_exceeds_cap", cap, estimate_usd: null };
  }
  if (cap != null) {
    const have = wanted(probe).filter((k) => cache.has(k)).map((k) => (cache.get(k).logged ? 0 : cache.get(k).cost || 0));
    const perRow = have.reduce((s, x) => s + x, 0) / Math.max(1, probe.length);
    out.estimate_usd = Math.round(perRow * rows.length * 1e6) / 1e6;
    if (out.estimate_usd > cap) return { ...out, status: "estimate_exceeds_cap", cap };
  }
  const roomNow = cap == null ? null : Math.max(0, cap - sumCost(cache));
  const result = await runVerdict({ config: { ...config, spend_cap_usd: roomNow }, rows, apiKey, transport, prices, cache, concurrency, log, sleep, now, onCell, calibration });
  if (result.capped) return { ...out, status: "capped", result };
  return { ...out, status: "complete", result };
}
