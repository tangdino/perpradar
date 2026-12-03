# PerpRadar

**A funding-rate and liquidation-risk sentinel for Solana perpetuals.**
PerpRadar watches every perpetual market on Velocity Exchange, reads the
market state **directly from Solana program accounts** (no intermediary API,
no API key), scores each market's cascade risk, raises alerts, and runs a
clearly-labeled paper funding-harvest book that collects funding from crowded
sides.

![PerpRadar dashboard](screenshots/dashboard.png)

## Why this exists

In April 2026 Drift, then Solana's largest perps venue, was drained of roughly
$295M through an admin-key takeover and its program was paused mid-trading.
The team rebuilt the exchange from the Drift v2 codebase and relaunched it as
**Velocity Exchange** (September 2026) under a new program
(`vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P`), USDT-settled, with a reduced
market set.

Velocity is young and thin: five perp markets, ~$119k total open interest and
85 position holders at first scan. On a venue like this, funding rates swing
to +90% APR, positioning goes one-sided (ETH long/short ratio 0.27), and a
handful of holders *are* the book. That is exactly where liquidation cascades
start - and exactly what PerpRadar watches.

## What it does

Every cycle (5 minutes by default) PerpRadar:

1. Fetches all Velocity `PerpMarket` accounts from Solana mainnet via RPC and
   hand-decodes them (see below): price (AMM peg), last funding rate, open
   interest by side, long/short ratio, position-holder counts, funding
   timestamp.
2. Scores **cascade risk (0-100)** per market:
   funding extremity (35, |funding APR| vs a 200% cap) + positioning skew
   (25, |log2(long/short)| vs a 4:1 cap) + thin open interest (25, vs $100k)
   + fragile holder base (15, vs 50 holders).
3. Emits alerts: `FUNDING_EXTREME` (|APR| >= 150%), `SKEW_EXTREME`
   (L/S >= 2.5 or <= 0.4), `CASCADE_RISK` (risk band EXTREME), `FUNDING_FLIP`,
   `OI_SPIKE` (+-30% between cycles) - all appended to `logs/alerts.jsonl`
   with the underlying numbers as evidence.
4. Runs a **paper funding-harvest book** (simulated $10,000, no wallet, no
   transactions): when |funding APR| >= 75% it opens a $2,000 paper position
   on the side that *collects* funding; funding accrues hourly at the live
   rate; it closes when the edge fades (|APR| < 25%) or cascade risk turns
   EXTREME. Every open/close is logged with its reason.
5. Writes an evidence brief for the riskiest market to `archive/briefs/` and
   serves a live dashboard.

## The interesting part: hand-decoded chain state

The published SDK IDLs - both `@drift-labs/sdk` 2.163 beta and
`@velocity-exchange/sdk` 0.27 - **fail to decode the live PerpMarket
accounts** (Anchor's buffer-layout throws a union error on the deployed
account layout, which the Velocity fork restructured: funding and OI fields
moved to the top level of the market account). PerpRadar therefore computes
field offsets from the Velocity IDL's struct layout at runtime
(`src/velocity.js`) and reads the raw account bytes itself. The layout is
validated on every field that matters: market names, funding timestamps
(fresh within the hour), and the AMM peg, which tracks the oracle price.
The stored funding rate is denominated against the market's pegged price;
PerpRadar normalizes it (`rate/hour = raw / (peg x 1e9)`), which lands every
market in the normal funding band and matches the venue's economics.

The legacy Drift program (`dRifty...`) is paused and its state has been
frozen since the April 2026 exploit - PerpRadar reads the live Velocity
program only.

## Quickstart

```bash
npm install
npm start          # dashboard on http://localhost:4320, cycles every 5 min
npm run scan       # one snapshot to stdout
npm run agent -- --cycles 3 --interval 300   # headless cycles
```

Optional `.env`: `SOLANA_RPC` (default public mainnet RPC), `PORT` (4320),
`CYCLE_MS` (300000).

## Honesty notes

- Prices shown are the markets' AMM pegged prices read on-chain; they track
  the oracle but are not a price feed product.
- The paper book is a simulation for research. Funding accrual uses the
  market's last stored funding rate between cycles.
- This is a risk-monitoring tool, not financial advice.

## Layout

- `src/velocity.js` - on-chain data layer (IDL offset walker + raw decode)
- `src/engine.js` - risk scoring, alert rules, paper book, briefs
- `server.mjs` - dashboard server (`public/index.html`)
- `agent.mjs` - headless cycle runner
- `logs/` - snapshots, alerts, paper book state; `archive/briefs/` - briefs

MIT licensed. Built for the Solana Perps & Prediction Markets Hackathon
(December 2026).
