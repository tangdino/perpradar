// PerpRadar dashboard server (zero-dependency Node http).
// Runs scan cycles against live Velocity program accounts and serves the
// latest snapshot, alerts and the paper funding-harvest book.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchVelocityMarkets } from './src/velocity.js';
import { runCycle, lastSnapshot, recentAlerts, writeBrief } from './src/engine.js';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4320);
const CYCLE_MS = Number(process.env.CYCLE_MS || 300000);

let state = { status: 'starting', updatedAt: null, markets: [], alerts: [], decisions: [], book: null, error: null };
let prev = lastSnapshot();

async function cycle() {
  try {
    const markets = await fetchVelocityMarkets();
    const result = runCycle(markets, prev);
    prev = { markets: result.markets };
    const top = [...result.markets].sort((a, b) => b.risk.total - a.risk.total)[0];
    if (top) writeBrief(top);
    state = { status: 'live', updatedAt: result.ts, markets: result.markets, alerts: recentAlerts(30), decisions: result.decisions, book: result.book, error: null };
    console.log(`[perpradar] cycle ok: ${result.markets.length} markets, ${result.alerts.length} alerts, equity $${result.book.equity}`);
  } catch (e) {
    state = { ...state, status: 'error', error: String(e && e.message || e) };
    console.error('[perpradar] cycle failed:', state.error);
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/status') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(state));
    return;
  }
  if (url.pathname === '/api/refresh' && req.method === 'POST') {
    cycle().then(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true })); });
    return;
  }
  const file = join(ROOT, 'public', 'index.html');
  if (existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(readFileSync(file));
    return;
  }
  res.writeHead(404); res.end('not found');
});

server.listen(PORT, async () => {
  console.log(`[perpradar] dashboard on http://localhost:${PORT} (cycle ${CYCLE_MS}ms)`);
  await cycle();
  setInterval(cycle, CYCLE_MS);
});
