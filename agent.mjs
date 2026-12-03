// PerpRadar headless agent: run scan cycles, print a compact summary per cycle.
// Usage: npm run agent -- --cycles 3 --interval 300   (interval in seconds)
import { fetchVelocityMarkets } from './src/velocity.js';
import { runCycle, lastSnapshot, writeBrief } from './src/engine.js';

const args = process.argv.slice(2);
const get = (name, dflt) => {
  const i = args.indexOf('--' + name);
  return i >= 0 ? Number(args[i + 1]) : dflt;
};
const cycles = get('cycles', 1);
const intervalS = get('interval', 300);

let prev = lastSnapshot();
for (let i = 0; i < cycles; i++) {
  const markets = await fetchVelocityMarkets();
  const r = runCycle(markets, prev);
  prev = { markets: r.markets };
  const top = [...r.markets].sort((a, b) => b.risk.total - a.risk.total)[0];
  if (top) writeBrief(top);
  console.log(`cycle ${i + 1}/${cycles} @ ${r.ts}`);
  for (const m of r.markets) {
    console.log(`  ${m.name.padEnd(10)} px $${m.price.toFixed(4)} funding ${m.fundingPctHr.toFixed(4)}%/h (${m.fundingAprPct.toFixed(0)}% APR) OI $${Math.round(m.oiUsd)} L/S ${m.longShortRatio ? m.longShortRatio.toFixed(2) : 'n/a'} risk ${m.risk.total} ${m.risk.band}`);
  }
  for (const a of r.alerts) console.log(`  ALERT ${a.type} ${a.market}: ${a.detail}`);
  for (const d of r.decisions) console.log(`  PAPER ${d.action} ${d.market} ${d.side || ''}: ${d.reason}`);
  console.log(`  paper equity $${r.book.equity} (realized $${r.book.realizedPnl}, open ${r.book.positions.length})`);
  if (i < cycles - 1) await new Promise((res) => setTimeout(res, intervalS * 1000));
}
process.exit(0);
