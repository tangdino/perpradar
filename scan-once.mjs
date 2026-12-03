// PerpRadar one-shot scan: print one live snapshot of all Velocity perp
// markets (funding, open interest, long/short, cascade risk) to stdout.
import { fetchVelocityMarkets } from './src/velocity.js';
import { riskScore, fundingSignal } from './src/engine.js';
const markets = await fetchVelocityMarkets();
for (const m of markets) {
  const risk = riskScore(m);
  const sig = fundingSignal(m);
  console.log(JSON.stringify({ name: m.name, price: +m.price.toFixed(4), fundingPctHr: +m.fundingPctHr.toFixed(5), fundingAprPct: Math.round(m.fundingAprPct), paidBy: sig.payer, oiUsd: Math.round(m.oiUsd), lsRatio: m.longShortRatio ? +m.longShortRatio.toFixed(2) : null, users: m.usersWithBase, risk: risk.total, band: risk.band }));
}
process.exit(0);
