/**
 * The price of the payment a run is waiting for, or null when the server gave none.
 *
 * The service that owns the price (commerce, for a renewal) answers it in an earlier step,
 * and the engine keeps it as that step's `output`. This app holds no price of its own: a
 * number written here is wrong the day the plan's price changes, and wrong now for the
 * other plan (PRO 10π, ENTERPRISE 50π).
 */
export function paymentPrice(run: { cursor: number; steps: { idx: number; output?: unknown }[] }): number | null {
  for (const step of run.steps) {
    if (step.idx >= run.cursor) continue;
    const price = (step.output as { price?: unknown } | null | undefined)?.price;
    if (typeof price === 'number' && Number.isFinite(price) && price > 0) return price;
  }
  return null;
}
