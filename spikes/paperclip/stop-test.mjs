import { call, ids, sleep } from './lib.mjs';
import { execSync } from 'node:child_process';
const mode = process.argv[2]; // budget | estop
const containers = () => execSync('docker ps --filter name=agent-run- --format "{{.Names}}"').toString().trim().split('\n').filter(Boolean);
const ag = await call('POST', `/companies/${ids.company}/agents`, { name: `Stop test (${mode})`, role: 'researcher', reportsTo: ids.cos,
  adapterType: 'process', adapterConfig: { command: '/pc/sandbox/run-in-sandbox.sh', cwd: '/pc/sandbox', timeoutSec: 300, graceSec: 10, env: { SLEEP_SECS: '120' } }, budgetMonthlyCents: 100 });
await call('POST', `/agents/${ag.id}/resume`, {});
const w = await call('POST', `/agents/${ag.id}/wakeup`, { source: 'on_demand', reason: `exit test 3 ${mode}` });
const runId = w.id;
for (let i = 0; i < 20; i++) { await sleep(1000); if (containers().length) break; }
console.log('running containers before stop:', containers());
const t0 = Date.now();
if (mode === 'budget') {
  const ce = await call('POST', `/companies/${ids.company}/cost-events`, { agentId: ag.id, provider: 'anthropic', model: 'claude-test', inputTokens: 1000, outputTokens: 1000, costCents: 250, occurredAt: new Date().toISOString(), billingType: 'metered_api', biller: 'anthropic' });
  console.log('cost event', ce.id ?? JSON.stringify(ce).slice(0, 300));
} else {
  // Town emergency stop = pause the company, then cancel every live run.
  await call('PATCH', `/companies/${ids.company}`, { status: 'paused' });
  const live = await call('GET', `/companies/${ids.company}/live-runs`);
  const runs = Array.isArray(live) ? live : (live.runs ?? []);
  for (const r of runs) await call('POST', `/heartbeat-runs/${r.id}/cancel`, {});
  console.log('cancelled live runs:', runs.length);
}
let stoppedAt = null;
for (let i = 0; i < 60; i++) {
  await sleep(1000);
  const r = await call('GET', `/heartbeat-runs/${runId}`, null, true);
  const c = containers();
  if (i % 5 === 0) console.log(`t+${Math.round((Date.now()-t0)/1000)}s run=${r.status} containers=${c.length}`);
  if (r.status !== 'running' && r.status !== 'queued' && c.length === 0) { stoppedAt = Date.now(); console.log(`STOPPED: run=${r.status} after ${Math.round((stoppedAt-t0)/1000)}s; error=${r.error ?? ''}`); break; }
}
if (!stoppedAt) console.log('NOT STOPPED within 60s; containers:', containers());
const w2 = await call('POST', `/agents/${ag.id}/wakeup`, { source: 'on_demand', reason: 'after stop' }, true);
console.log('new wakeup after stop ->', w2.status ?? w2.error ?? JSON.stringify(w2).slice(0,200));
if (mode === 'estop') await call('PATCH', `/companies/${ids.company}`, { status: 'active' });
