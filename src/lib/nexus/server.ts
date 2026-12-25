import { gatewayFetch } from '@/lib/gateway-fetch';
import { gatewayCredentials, verifiedSession, type VerifiedSession } from '@/lib/auth/verified-session';

// Server-only access to the Nexus Workflow Run Engine (identity-service) via the
// gateway with the inter-service key. Runs are owner-scoped: `owner` is the
// Pi username of the signed session token — NEVER the request body (P6). NEW-A: the
// gateway URL is server-only (API_GATEWAY_URL) — never shipped to the client.
const GW = process.env.API_GATEWAY_URL ?? '';

// A run is one person's: their token, so the engine checks the owner itself. The catalog is public: the internal key.
const gwHeaders = (who: VerifiedSession | null = null) => ({
  'Content-Type': 'application/json',
  'x-request-id': crypto.randomUUID(),
  ...gatewayCredentials(who),
});

export type RunStatus =
  | 'PENDING' | 'RUNNING' | 'AWAITING_PAYMENT' | 'COMPLETED' | 'COMPENSATING' | 'COMPENSATED' | 'FAILED';
export type StepStatus =
  | 'PENDING' | 'DONE' | 'BLOCKED_ON_PAYMENT' | 'FAILED' | 'COMPENSATED';

export interface RunStep {
  idx: number; service: string; action: string; is_payment: boolean;
  compensation: string | null; status: StepStatus; error: string | null;
  /** What the step's service answered, e.g. the `price` the payment step asks for. */
  output?: Record<string, unknown> | null;
}
export interface WorkflowRun {
  id: string; template_id: string; status: RunStatus; cursor: number;
  error: string | null; steps: RunStep[];
  created_at?: string;
}

export interface RunResult { ok: boolean; run: WorkflowRun | null; status: number; error?: string }

/** A session that has the Pi username the engine keys runs on. */
export type Signed = VerifiedSession & { username: string };

/** The person whose runs these are, or null: nobody signed in, or a token with no Pi username. */
export async function signedOwner(jar: Parameters<typeof verifiedSession>[0]): Promise<Signed | null> {
  const who = await verifiedSession(jar);
  return who?.username ? { ...who, username: who.username } : null;
}

async function call(who: Signed, path: string, init: RequestInit): Promise<RunResult> {
  if (!GW) return { ok: false, run: null, status: 503, error: 'unavailable' };
  try {
    const res  = await gatewayFetch(`${GW}${path}`, { ...init, headers: gwHeaders(who), cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, run: null, status: res.status, error: body?.message ?? 'error' };
    return { ok: true, run: (body?.data?.run ?? null) as WorkflowRun | null, status: 200 };
  } catch {
    return { ok: false, run: null, status: 503, error: 'unavailable' };
  }
}

/** The caller's OWN runs (newest first) — used to RESTORE an active run on return. */
export async function listRuns(who: Signed): Promise<WorkflowRun[]> {
  if (!GW) return [];
  try {
    const res = await gatewayFetch(`${GW}/api/identity/nexus/runs/${encodeURIComponent(who.username)}`, {
      headers: gwHeaders(who), cache: 'no-store',
    });
    if (!res.ok) return [];
    const body = await res.json().catch(() => ({}));
    const runs = body?.data?.runs;
    return Array.isArray(runs) ? (runs as WorkflowRun[]) : [];
  } catch {
    return [];
  }
}

/**
 * Start a run.
 *
 * `owner` and `userId` are the two names of ONE signed session, so a run's username and
 * auth id can never belong to two different people (P6). `input` is the workflow's
 * parameters — which products, which listing — and it IS supplied by the caller, because it
 * says what to buy, not who is buying. The owning service validates it: commerce checks the
 * products exist, are ACTIVE and in stock; asset checks the listing is live.
 */
export const startRun = (who: Signed, templateId: string, input?: Record<string, unknown> | null) =>
  call(who, '/api/identity/nexus/runs', {
    method: 'POST',
    body: JSON.stringify({ owner: who.username, templateId, userId: who.id, ...(input ? { input } : {}) }),
  });

/**
 * The governed template catalog, FROM THE ENGINE (C-109 §5).
 *
 * Not a local copy. The engine owns the steps, which one moves Pi, what compensates
 * what, and — since the dispatcher landed — whether each step can actually run. This
 * app owns only the human blurb (`TEMPLATE_COPY`).
 *
 * Returns null when the engine cannot be reached, and the caller SAYS SO. It must
 * never fall back to a bundled catalog: a stale list of workflows is worse than no
 * list, because the reader cannot tell which one they are looking at — the same rule
 * Explorer applies to its directory.
 */
export async function fetchTemplates(): Promise<EngineTemplateDto[] | null> {
  if (!GW) return null;
  try {
    const res = await gatewayFetch(`${GW}/api/identity/nexus/templates`, {
      headers: gwHeaders(), cache: 'no-store',
    });
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    const templates = body?.data?.templates;
    return Array.isArray(templates) ? (templates as EngineTemplateDto[]) : null;
  } catch {
    return null;
  }
}

/** The engine's template shape, as served by GET /identity/nexus/templates. */
export interface EngineTemplateDto {
  id: string; name: string; kind: string; runnable: boolean;
  steps: { idx: number; service: string; action: string; isPayment: boolean; executable: boolean; needs: string | null }[];
}

export const getRun = (who: Signed, runId: string) =>
  call(who, `/api/identity/nexus/run/${encodeURIComponent(who.username)}/${encodeURIComponent(runId)}`, { method: 'GET' });

export const advanceRun = (who: Signed, runId: string) =>
  call(who, `/api/identity/nexus/run/${encodeURIComponent(runId)}/advance`, { method: 'POST', body: JSON.stringify({ owner: who.username }) });

export const failRun = (who: Signed, runId: string, reason?: string) =>
  call(who, `/api/identity/nexus/run/${encodeURIComponent(runId)}/fail`, { method: 'POST', body: JSON.stringify({ owner: who.username, reason }) });
