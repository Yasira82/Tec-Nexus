import { ownDataRoutes } from './helpers/own-data';

const run = { params: { id: 'r1' } };
const deal = { params: { code: 'c1', action: 'cancel' } };
ownDataRoutes([
  { name: 'GET nexus/runs', load: async () => (await import('@/app/api/bff/nexus/runs/route')).GET },
  { name: 'POST nexus/runs', method: 'POST', body: { templateId: 't' }, load: async () => (await import('@/app/api/bff/nexus/runs/route')).POST },
  { name: 'GET nexus/run/[id]', ...run, load: async () => (await import('@/app/api/bff/nexus/run/[id]/route')).GET },
  { name: 'POST nexus/run/[id]/advance', method: 'POST', ...run, load: async () => (await import('@/app/api/bff/nexus/run/[id]/advance/route')).POST },
  { name: 'POST nexus/run/[id]/fail', method: 'POST', ...run, body: {}, load: async () => (await import('@/app/api/bff/nexus/run/[id]/fail/route')).POST },
  { name: 'GET nexus/handshakes', load: async () => (await import('@/app/api/bff/nexus/handshakes/route')).GET },
  { name: 'POST nexus/handshakes', method: 'POST', body: { title: 'x' }, load: async () => (await import('@/app/api/bff/nexus/handshakes/route')).POST },
  { name: 'GET nexus/handshakes/[code]', ...deal, load: async () => (await import('@/app/api/bff/nexus/handshakes/[code]/route')).GET, publicHalf: true },
  { name: 'POST nexus/handshakes/[code]/[action]', method: 'POST', ...deal, body: {}, load: async () => (await import('@/app/api/bff/nexus/handshakes/[code]/[action]/route')).POST },
], () => ({ data: { runs: [], run: { id: 'r1' }, handshakes: [], handshake: { code: 'c1' } } }));
