// CHE-552: a logged baseline that left the OpenRouter list is priced at its last listed price, not today's.
// Every place that shows the price date says so (terminal, report header + method, result JSON, rescore).

/** result fields for an off-list baseline: { baseline_price_source, baseline_price_date, baseline_price_note }; cost_note stays the candidates' cost definition (CHE-555) */
export function offListPriceFields(m, guard) {
  const date = m.last_listed || (guard && guard.price_list && guard.price_list.date) || null;
  return {
    baseline_price_source: "last_listed",
    baseline_price_date: date,
    baseline_price_note: `${m.id} is no longer on the OpenRouter list: its logged usage is priced at its last listed price ($${m.in} in / $${m.out} out per million tokens${date ? `, last listed ${date}` : ""}), not today's.`,
  };
}

/** "at today's price" or "at its last listed price (last listed 2026-11-22)" */
export const baselinePriceWords = (result) =>
  result && result.baseline_price_source === "last_listed"
    ? `at its last listed price${result.baseline_price_date ? `, last listed ${result.baseline_price_date}` : ""}`
    : "at today's price";

/** header phrase: "prices of 2026-12-01" plus the baseline's own date when it is off the list. */
export const pricesOf = (result, esc = (s) => s) => {
  const base = `prices of ${esc(String(result.price_snapshot_at).slice(0, 10))}`;
  return result && result.baseline_price_source === "last_listed"
    ? `${base} (your current model ${esc(String(result.baseline))}: last listed ${esc(String(result.baseline_price_date || "date unknown"))}, no longer on the list)`
    : base;
};
