import { fetchVelocityMarkets } from './src/velocity.js';
const markets = await fetchVelocityMarkets();
for (const m of markets) console.log(JSON.stringify({ name: m.name, price: +m.price.toFixed(4), fundingPctHr: +m.fundingPctHr.toFixed(5), fundingAprPct: Math.round(m.fundingAprPct), oiUsd: Math.round(m.oiUsd), lsRatio: m.longShortRatio ? +m.longShortRatio.toFixed(2) : null, users: m.usersWithBase, fundingAgeH: +m.fundingAgeH.toFixed(2), status: m.statusByte }));
process.exit(0);
