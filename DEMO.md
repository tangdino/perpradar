# PerpRadar - 3-minute demo script

1. **Open on the problem (0:00-0:30).** April 2026: Drift, Solana's biggest
   perps venue, loses ~$295M to an admin-key takeover; the program is paused
   mid-trading. The team relaunches as Velocity Exchange in September 2026 -
   a young, thin venue: 5 perp markets, ~$119k open interest, 85 position
   holders. Thin + one-sided + extreme funding is where liquidation cascades
   are born. Nobody is watching it. PerpRadar is.
2. **Live dashboard tour (0:30-1:30).** Show the market table refreshing from
   Solana mainnet: ZEC funding +90% APR paid by longs; ETH long/short 0.27
   (crowded shorts); BTC and ETH cascade risk HIGH on skew + thinness +
   fragile holder base. Explain the 0-100 score and its four components.
3. **The agent acting (1:30-2:15).** Show the paper funding-harvest book: it
   opened a $2,000 paper short on ZEC to collect the 90% APR from crowded
   longs; show the alert log (PAPER_OPEN, SKEW_EXTREME) and a generated
   evidence brief. Emphasize: paper only, every decision logged with reasons.
4. **Why Solana / how it works (2:15-2:45).** No API key, no intermediary:
   PerpRadar hand-decodes Velocity's PerpMarket program accounts straight
   from RPC, because the published SDK IDLs cannot decode the live account
   layout. Show `src/velocity.js` briefly and a `npm run scan` in terminal.
5. **Close (2:45-3:00).** PerpRadar turns a fragile young venue into a
   watched one - for traders sizing positions, keepers hunting cascades, and
   the venue itself. Roadmap: more Solana perp venues, liquidation-event
   streaming, alert webhooks.
