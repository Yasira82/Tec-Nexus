/** GET nexus/run/[id]/payments: which payments may already have paid a run. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gateway, KEY, request, SECRET, tokenFor } from './helpers/signed-in';

const RUN = { id: 'r1', created_at: '2026-12-25T10:00:00.000Z', cursor: 1, steps: [{ idx: 0, output: { price: 10 } }, { idx: 1 }] };
const row = (over: Record<string, unknown> = {}) => ({ id: 'p1', status: 'completed', amount: '10.00000000', source: 'nexus', ...over });

async function ask(history: unknown, run: unknown = RUN) {
  const gw = gateway((url) => ({ data: url.includes('/payment/history') ? history : { run } }), ['alice']);
  vi.stubGlobal('fetch', gw.fetch);
  const { GET } = await import('@/app/api/bff/nexus/run/[id]/payments/route');
  const res = await GET(request('GET', { token: await tokenFor('alice') }), { params: Promise.resolve({ id: 'r1' }) });
  return { status: res.status, body: await res.json(), gw };
}
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
const page = (...payments: unknown[]) => ({ payments, pagination: { hasNext: false } });

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('API_GATEWAY_URL', 'https://gateway.example');
  vi.stubEnv('INTERNAL_SECRET', KEY);
  vi.stubEnv('JWT_SECRET', SECRET);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('payments that may have paid the run', () => {
  it('asks for her own history since the run began, as her', async () => {
    const { body, gw } = await ask(page(row(), row({ id: 'p2', status: 'approved' })));
    expect(body.payments).toEqual([{ id: 'p1', status: 'completed' }, { id: 'p2', status: 'approved' }]);
    const call = gw.served.find((c) => c.url.includes('/payment/history'))!;
    expect(new URL(call.url).searchParams.get('from')).toBe(RUN.created_at);
    expect(call.user).toBe('alice');
  });

  it.each([
    ['another app',   row({ source: 'nx' })],
    ['another price', row({ amount: '5' })],
    ['cancelled',     row({ status: 'cancelled' })],
    ['failed',        row({ status: 'failed' })],
    ['opened long ago and never approved', row({ status: 'created', created_at: ago(181) })],
  ])('%s does not count', async (_n, payment) => {
    const { status, body } = await ask(page(payment));
    expect(status).toBe(200);
    expect(body.payments).toEqual([]);
  });

  // It is `created` from the moment the payment opens until Pi asks for approval: another
  // tab may be about to pay it.
  it.each([[ago(0)], [ago(170)], [undefined], ['not a date']])('opened just now, or no telling when (%s): counts as created', async (created_at) => {
    const { body } = await ask(page(row({ status: 'created', created_at })));
    expect(body.payments).toEqual([{ id: 'p1', status: 'created' }]);
  });

  it.each<[string, unknown, unknown]>([
    ['no list in the answer',       {}, RUN],
    ['more than one page',          { payments: [], pagination: { hasNext: true } }, RUN],
    ['no page information',         { payments: [] }, RUN],
    ['the run is not hers or gone', page(), null],
    ['the run has no price',        page(), { ...RUN, steps: [] }],
    ['the run has no start date',   page(), { ...RUN, created_at: undefined }],
  ])('%s: 503, never "not paid"', async (_n, history, run) => {
    expect((await ask(history, run)).status).toBe(503);
  });

  it('payment-service failing: 503', async () => {
    const gw = gateway(() => ({ data: { run: RUN } }), ['alice']);
    vi.stubGlobal('fetch', async (u: string, i: RequestInit) => String(u).includes('history') ? new Response(JSON.stringify({ data: page() }), { status: 500 }) : gw.fetch(u, i));
    const { GET } = await import('@/app/api/bff/nexus/run/[id]/payments/route');
    const res = await GET(request('GET', { token: await tokenFor('alice') }), { params: Promise.resolve({ id: 'r1' }) });
    expect(res.status).toBe(503);
  });
});
