import { NextRequest, NextResponse } from 'next/server';
import { signedOwner } from '@/lib/nexus/server';
import { runPayments } from '@/lib/nexus/run-payments';
import { isE2eMode, e2eStub } from '@/lib/server/e2e-mode';

// GET /api/bff/nexus/run/[id]/payments — the caller's own payments that may already have
// paid this run. 503 when that cannot be told: the page then offers no payment.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  if (isE2eMode()) return e2eStub(200, { payments: [] });
  const { id } = await ctx.params;
  const who = await signedOwner(req.cookies);
  if (!who) return NextResponse.json({ ok: false, error: 'sign in required' }, { status: 401 });
  const payments = await runPayments(who, id);
  if (!payments) return NextResponse.json({ ok: false, error: 'unavailable' }, { status: 503 });
  return NextResponse.json({ ok: true, payments }, { headers: { 'Cache-Control': 'no-store' } });
}
