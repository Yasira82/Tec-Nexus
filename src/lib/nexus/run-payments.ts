import { gatewayFetch } from '@/lib/gateway-fetch';
import { gatewayCredentials } from '@/lib/auth/verified-session';
import { APP_SOURCE } from '@/lib/app-source';
import { getRun, type Signed } from '@/lib/nexus/server';
import { paymentPrice } from '@/lib/nexus/price';

/** A payment that may already have paid this run: Pi moved, or may be about to. */
export interface RunPayment { id: string; status: 'created' | 'approved' | 'completed' }

interface HistoryRow { id?: unknown; status?: unknown; amount?: unknown; source?: unknown; created_at?: unknown }

const LIMIT = 100;

/**
 * How long a payment that was opened but not approved still counts. Pi asks for approval
 * within seconds and the page gives up after 90; past this, a payment left behind (the
 * wallet never opened) must not keep someone from paying.
 */
const OPENING_MS = 180_000;

const mayPay = (p: HistoryRow): boolean => {
  if (p.status === 'approved' || p.status === 'completed') return true;
  if (p.status !== 'created') return false;
  const opened = Date.parse(String(p.created_at));
  return Number.isNaN(opened) || Date.now() - opened < OPENING_MS;
};

/**
 * The payments that may already have paid this run, asked of payment-service.
 *
 * A run stays "awaiting payment" for a while after a real payment completes (the engine
 * hears of it from an event), so the page cannot tell from the run alone. The person's
 * payment history can, whatever happened to the page since: a reload, another tab, or a
 * payment made in the Hub. The history names the app but not the run, so any payment of
 * this app for this price since the run began counts: at worst someone ends the run and
 * starts another, never pays twice.
 *
 * Null when it cannot be told. The caller must then offer no payment.
 */
export async function runPayments(who: Signed, runId: string): Promise<RunPayment[] | null> {
  const GW = process.env.API_GATEWAY_URL ?? '';
  const { run } = await getRun(who, runId);
  const price = run && paymentPrice(run);
  if (!GW || !run?.created_at || !price) return null;
  try {
    const query = new URLSearchParams({ from: run.created_at, limit: String(LIMIT) });
    const res = await gatewayFetch(`${GW}/api/payment/history?${query}`, {
      headers: { 'Content-Type': 'application/json', 'x-request-id': crypto.randomUUID(), ...gatewayCredentials(who) },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json())?.data as { payments?: HistoryRow[]; pagination?: { hasNext?: boolean } } | undefined;
    if (!Array.isArray(data?.payments) || data.pagination?.hasNext !== false) return null;
    return data.payments
      .filter((p) => p.source === APP_SOURCE && Number(p.amount) === price && mayPay(p))
      .map((p) => ({ id: String(p.id), status: p.status as RunPayment['status'] }));
  } catch {
    return null;
  }
}
