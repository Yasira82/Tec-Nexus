/**
 * A workflow payment asks for the price the server gave, never one of ours.
 *
 * The runner asked for a fixed 1π on every run, while the plan it renews costs 10π (PRO)
 * or 50π (ENTERPRISE). Commerce owns that price and answers it in the run's first step
 * (`renewable`); the engine keeps it as that step's output.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { createElement } from 'react';
import { paymentPrice } from '@/lib/nexus/price';
import { WorkflowRunner } from '@/app/workflow/[id]/WorkflowRunner';

const pay = vi.hoisted(() => ({
  isHubNavigation:      vi.fn(() => false),
  redirectToHubPayment: vi.fn(),
  createPaymentRecord:  vi.fn(async () => 'pay-1' as string | null),
  createU2APayment:     vi.fn(async () => ({ status: 'cancelled', success: false }) as unknown),
}));
vi.mock('@/lib/pi-payment', async (orig) => ({ ...(await orig<Record<string, unknown>>()), ...pay }));

const run = (output: unknown, over: Record<string, unknown> = {}) => ({
  id: 'run-1', status: 'AWAITING_PAYMENT', cursor: 1, error: null, ...over,
  steps: [
    { idx: 0, action: 'Check the subscription is renewable', service: 'c', is_payment: false, status: 'DONE', error: null, output },
    { idx: 1, action: 'Create + complete the Pi payment',    service: 'p', is_payment: true,  status: 'BLOCKED_ON_PAYMENT', error: null },
    { idx: 2, action: 'Extend the subscription period',      service: 'c', is_payment: false, status: 'PENDING', error: null },
  ],
});
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** What payment-service knows of this run's payments; null = it cannot answer. */
let paidWith: { id: string; status: string }[] | null = [];
async function mount(current: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => String(url).endsWith('/payments')
    ? new Response(JSON.stringify({ payments: paidWith }), { status: paidWith ? 200 : 503 })
    : new Response(JSON.stringify(String(url).includes('/runs') ? { runs: [current] } : { run: current }), { status: 200 })));
  render(createElement(WorkflowRunner, { templateId: 'subscription-renewal' }));
  await flush();
}
const payButton = () => screen.queryByRole('button', { name: /Pay with Pi/ }) as HTMLButtonElement | null;

beforeEach(() => {
  vi.clearAllMocks();
  pay.isHubNavigation.mockReturnValue(false);
  paidWith = [];
  (window as { Pi?: unknown }).Pi = {};
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
  delete (window as { Pi?: unknown }).Pi;
});

describe('the amount is the server\'s price', () => {
  it.each([10, 50])('%dπ: on the button, in the payment record and in Pi', async (price) => {
    await mount(run({ price }));
    const btn = payButton()!;
    expect(btn.textContent).toContain(`(${price}π)`);
    fireEvent.click(btn);
    await flush();
    expect(pay.createPaymentRecord).toHaveBeenCalledWith(price, 'nexus-run-run-1', expect.any(String), { nexusRunId: 'run-1', nexusStepIdx: 1 });
    expect(pay.createU2APayment).toHaveBeenCalledWith(price, expect.any(String), { nexusRunId: 'run-1', nexusStepIdx: 1 }, 'pay-1');
  });

  it('through the Hub: the same price', async () => {
    pay.isHubNavigation.mockReturnValue(true);
    await mount(run({ price: 10 }));
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.redirectToHubPayment).toHaveBeenCalledWith(expect.objectContaining({
      amount: 10, extra: { nexus_run: 'run-1', nexus_step: '1' },
    }));
    expect(pay.createPaymentRecord).not.toHaveBeenCalled();
  });

  it.each([[null], [undefined], [{}], [{ price: 0 }], [{ price: -1 }], [{ price: '10' }], [{ price: null }]])('no usable price (%j): nothing to pay, and it says so', async (output) => {
    await mount(run(output));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/price is not available/i)).toBeTruthy();
  });

  it('a price is read only from a step before the payment', () => {
    const steps = [{ idx: 0, output: {} }, { idx: 1, output: null }, { idx: 2, output: { price: 3 } }];
    expect(paymentPrice({ cursor: 1, steps })).toBeNull();
    expect(paymentPrice({ cursor: 1, steps: [{ idx: 0, output: { price: 10 } }, ...steps.slice(1)] })).toBe(10);
  });
});

describe('one payment per run', () => {
  it('two immediate taps start one payment', async () => {
    await mount(run({ price: 10 }));
    const btn = payButton()!;
    act(() => { btn.click(); btn.click(); });
    await flush();
    expect(pay.createPaymentRecord).toHaveBeenCalledTimes(1);
  });

  it('a cancelled payment can be tried again, though the server still holds it as approved', async () => {
    pay.createU2APayment.mockImplementationOnce(async () => {
      paidWith = [{ id: 'pay-1', status: 'approved' }];
      return { status: 'cancelled', success: false };
    });
    await mount(run({ price: 10 }));
    fireEvent.click(payButton()!);
    await flush();
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.createPaymentRecord).toHaveBeenCalledTimes(2);
  });

  it('paid, and the run has not moved yet: the button is gone and it says not to pay again', async () => {
    pay.createU2APayment.mockResolvedValueOnce({ status: 'completed', success: true, txid: 't' });
    await mount(run({ price: 10 }));
    vi.useFakeTimers();
    fireEvent.click(payButton()!);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(payButton()).toBeNull();
    expect(screen.getByText(/do not pay again/i)).toBeTruthy();
  });

  it.each([[true], [false]])('paid, then reloaded or opened in another tab, before the run moves: no button, nothing starts (Hub: %s)', async (hub) => {
    pay.isHubNavigation.mockReturnValue(hub);
    await mount(run({ price: 10 }));
    expect(payButton()).not.toBeNull();
    cleanup();                                       // the page is gone, and with it everything it remembered
    paidWith = [{ id: 'pay-1', status: 'completed' }];
    await mount(run({ price: 10 }));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/do not pay again/i)).toBeTruthy();
  });

  it('another tab paid after this one was drawn: the tap starts nothing', async () => {
    await mount(run({ price: 10 }));
    paidWith = [{ id: 'pay-9', status: 'completed' }];
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.createPaymentRecord).not.toHaveBeenCalled();
    expect(payButton()).toBeNull();
  });

  it('a payment not settled yet: no button; once it is gone, the button is back', async () => {
    paidWith = [{ id: 'pay-1', status: 'approved' }];
    await mount(run({ price: 10 }));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/still being confirmed/i)).toBeTruthy();
    paidWith = [];
    fireEvent.click(screen.getByRole('button', { name: /Check again/ }));
    await flush();
    expect(payButton()).not.toBeNull();
  });

  it('a payment just opened elsewhere: no button after a reload, and a tap starts nothing', async () => {
    await mount(run({ price: 10 }));
    paidWith = [{ id: 'pay-9', status: 'created' }];
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.createPaymentRecord).not.toHaveBeenCalled();
    cleanup();
    await mount(run({ price: 10 }));
    expect(payButton()).toBeNull();
  });

  it('two tabs tapped together: a tab that sees the other\'s payment beside its own never opens Pi', async () => {
    pay.createPaymentRecord.mockImplementationOnce(async () => {
      paidWith = [{ id: 'pay-1', status: 'created' }, { id: 'pay-2', status: 'created' }];
      return 'pay-1';
    });
    await mount(run({ price: 10 }));
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.createU2APayment).not.toHaveBeenCalled();
    expect(payButton()).toBeNull();
  });

  it('its own new payment does not stop it', async () => {
    pay.createPaymentRecord.mockImplementationOnce(async () => {
      paidWith = [{ id: 'pay-1', status: 'created' }];
      return 'pay-1';
    });
    await mount(run({ price: 10 }));
    fireEvent.click(payButton()!);
    await flush();
    expect(pay.createU2APayment).toHaveBeenCalledTimes(1);
  });

  it('payment-service cannot answer: no button', async () => {
    paidWith = null;
    await mount(run({ price: 10 }));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/could not check/i)).toBeTruthy();
  });

  it('an error after approval is not "nothing was paid"', async () => {
    pay.createU2APayment.mockImplementationOnce(async () => {
      paidWith = [{ id: 'pay-1', status: 'approved' }];
      return { status: 'error', success: false, message: 'Complete failed' };
    });
    await mount(run({ price: 10 }));
    fireEvent.click(payButton()!);
    await flush();
    expect(payButton()).toBeNull();
    expect(screen.getByText('Complete failed')).toBeTruthy();
  });

  it('back from the Hub after paying: the same', async () => {
    window.history.replaceState({}, '', '/workflow/subscription-renewal?payment_status=success');
    await mount(run({ price: 10 }));
    expect(payButton()).toBeNull();
    expect(screen.getByText(/do not pay again/i)).toBeTruthy();
  });
});

it('a failed run says why', async () => {
  await mount(run({ price: 10 }));
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    ok: true, run: run({ price: 10 }, { status: 'FAILED', error: 'HTTP 400 | Refund requires an A2U payout' }),
  }), { status: 200 })));
  fireEvent.click(screen.getByRole('button', { name: /Simulate failure/ }));
  await flush();
  expect(screen.getByText(/Refund requires/)).toBeTruthy();
});
