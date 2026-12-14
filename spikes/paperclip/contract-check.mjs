// The Town's Paperclip contract: every call the Town adapter relies on.
// usage: node contract.mjs <base> <keyfile> <cookiejar> [seed]
import fs from 'node:fs'; import { createRequire } from 'node:module';
const WebSocket = createRequire('/tmp/pc/node_modules/')('ws');
const [base, keyfile, jar, seed] = process.argv.slice(2);
const KEY = JSON.parse(fs.readFileSync(keyfile, 'utf8')).token;
const origin = base;
const cookie = fs.readFileSync(jar, 'utf8').split('\n').filter(l => l.includes('session_token')).map(l => { const f = l.split('\t'); return `${f[5]}=${f[6]}`; })[0];
const h = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', origin };
const results = [];
async function call(name, method, path, body) {
  const r = await fetch(base + '/api' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  results.push([name, r.ok ? 'PASS' : `FAIL ${r.status} ${JSON.stringify(j).slice(0, 160)}`]);
  return j;
}
const stateFile = `${keyfile}.state.json`;
let st = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {};
if (seed) {
  const co = await call('create company', 'POST', '/companies', { name: 'Upgrade test', budgetMonthlyCents: 1500 });
  const a = await call('create agent', 'POST', `/companies/${co.id}/agents`, { name: 'Lead', role: 'ceo', adapterType: 'process', adapterConfig: { command: 'true' } });
  const i = await call('create issue', 'POST', `/companies/${co.id}/issues`, { title: 'Upgrade test task' });
  const ap = await call('create approval', 'POST', `/companies/${co.id}/approvals`, { type: 'request_board_approval', requestedByAgentId: a.id, payload: { summary: 'x' }, issueIds: [i.id] });
  st = { company: co.id, agent: a.id, issue: i.id, approval: ap.id }; fs.writeFileSync(stateFile, JSON.stringify(st));
}
const org = await call('read org', 'GET', `/companies/${st.company}/org`);
const issues = await call('read issues', 'GET', `/companies/${st.company}/issues`);
const aps = await call('read approvals', 'GET', `/companies/${st.company}/approvals`);
results.push(['seeded data survived', org?.[0]?.id === st.agent && issues?.some?.(x => x.id === st.issue) && aps?.some?.(x => x.id === st.approval) ? 'PASS' : 'FAIL']);
await call('read budgets', 'GET', `/companies/${st.company}/budgets/overview`);
await call('read live runs', 'GET', `/companies/${st.company}/live-runs`);
await call('pause agent', 'POST', `/agents/${st.agent}/pause`, {});
await call('resume agent', 'POST', `/agents/${st.agent}/resume`, {});
await call('pause company', 'PATCH', `/companies/${st.company}`, { status: 'paused' });
await call('activate company', 'PATCH', `/companies/${st.company}`, { status: 'active' });
await call('record cost', 'POST', `/companies/${st.company}/cost-events`, { agentId: st.agent, provider: 'anthropic', biller: 'anthropic', billingType: 'metered_api', model: 'm', inputTokens: 1, outputTokens: 1, costCents: 0, occurredAt: new Date().toISOString() });
const ws = new WebSocket(`${base.replace('http', 'ws')}/api/companies/${st.company}/events/ws`, { headers: { cookie, origin } });
const got = await new Promise((res) => {
  ws.on('unexpected-response', (_q, r) => res(`ws rejected ${r.statusCode}`));
  ws.on('open', async () => { ws.once('message', () => res('ok')); await new Promise(r => setTimeout(r, 1000)); await fetch(`${base}/api/issues/${st.issue}`, { method: 'PATCH', headers: h, body: JSON.stringify({ title: 'Upgrade test task ' + Date.now() }) }); });
  setTimeout(() => res('no event in 5s'), 5000);
});
ws.terminate();
results.push(['live events (ws)', got === 'ok' ? 'PASS' : `FAIL ${got}`]);
for (const [n, r] of results) console.log(r.startsWith('PASS') ? '✓' : '✗', n, r === 'PASS' ? '' : r);
process.exit(results.every(([, r]) => r === 'PASS') ? 0 : 1);
