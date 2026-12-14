import fs from 'node:fs';
export const BASE = 'http://127.0.0.1:3100/api';
export const KEY = JSON.parse(fs.readFileSync('/tmp/spike/key.json','utf8')).token;
export const ids = JSON.parse(fs.readFileSync('/tmp/spike/ids.json','utf8'));
const h = { authorization: `Bearer ${KEY}`, 'content-type': 'application/json', origin: 'http://127.0.0.1:3100' };
export async function call(method, path, body, quiet) {
  const r = await fetch(BASE + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let j; try { j = JSON.parse(t) } catch { j = t }
  if (!r.ok && !quiet) console.log('ERR', method, path, r.status, (typeof j === 'string' ? j : JSON.stringify(j)).slice(0,400));
  return j;
}
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
