// PerpRadar engine: risk scoring, alert rules and a paper funding-harvest book
// on top of live Velocity market snapshots (see velocity.js).
// Everything here is read-only analysis plus clearly-labeled PAPER positions:
// no wallet, no transactions, no real orders.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LOG_DIR = join(ROOT, 'logs');
const BRIEF_DIR = join(ROOT, 'archive', 'briefs');
mkdirSync(LOG_DIR, { recursive: true });
mkdirSync(BRIEF_DIR, { recursive: true });
const SNAP_FILE = join(LOG_DIR, 'snapshots.jsonl');
const ALERT_FILE = join(LOG_DIR, 'alerts.jsonl');
const BOOK_FILE = join(LOG_DIR, 'paper-book.json');

// ---- Cascade-risk score (0-100, higher = more fragile) ----
// Funding extremity 35: |funding APR| scaled to a 200% cap.
// Positioning skew  25: |log2(long/short)| capped at 2 (4:1 skew).
// Thin venue        25: open interest below $100k, scaled inversely.
// Fragile base      15: fewer than 50 position holders, scaled inversely.
export function riskScore(m) {
  const funding = Math.min(Math.abs(m.fundingAprPct) / 200, 1) * 35;
  const skew = m.longShortRatio && m.longShortRatio > 0
    ? Math.min(Math.abs(Math.log2(m.longShortRatio)) / 2, 1) * 25
    : 12;
  const thin = Math.max(0, 1 - m.oiUsd / 100000) * 25;
  const fragile = Math.max(0, 1 - m.usersWithBase / 50) * 15;
  const total = Math.round(funding + skew + thin + fragile);
  return {
    total,
    band: total >= 70 ? 'EXTREME' : total >= 50 ? 'HIGH' : total >= 30 ? 'MODERATE' : 'LOW',
    parts: {
      funding: Math.round(funding),
      skew: Math.round(skew),
      thinness: Math.round(thin),
      fragileBase: Math.round(fragile),
    },
  };
}

export function fundingSignal(m) {
  // Who pays whom: positive funding -> longs pay shorts.
  if (m.fundingRateHr > 0) return { payer: 'longs', receiver: 'shorts' };
  if (m.fundingRateHr < 0) return { payer: 'shorts', receiver: 'longs' };
  return { payer: 'none', receiver: 'none' };
}

// ---- Paper funding-harvest book ----
// Rule: when |funding APR| >= 75% the funding payer is crowded; open a PAPER
// position on the receiving side (the side that collects funding), sized
// $2,000 notional, one position per market. Close when |APR| < 25% (edge gone)
// or risk band hits EXTREME (cascade danger). Funding accrues hourly at the
// market's current rate; price P&L is tracked on the position side.
const BOOK_START_EQUITY = 10000;
const POSITION_NOTIONAL = 2000;
const OPEN_APR = 75;
const CLOSE_APR = 25;

function loadBook() {
  if (existsSync(BOOK_FILE)) {
    try { return JSON.parse(readFileSync(BOOK_FILE, 'utf8')); } catch { /* fall through */ }
  }
  return { equityStart: BOOK_START_EQUITY, realizedPnl: 0, positions: [], history: [] };
}
function saveBook(book) { writeFileSync(BOOK_FILE, JSON.stringify(book, null, 2)); }

function logAlert(alert) {
  appendFileSync(ALERT_FILE, JSON.stringify(alert) + '\n');
  return alert;
}

export function runCycle(markets, prevSnapshot) {
  const ts = new Date().toISOString();
  const scored = markets.map((m) => ({ ...m, risk: riskScore(m), signal: fundingSignal(m) }));
  appendFileSync(SNAP_FILE, JSON.stringify({ ts, markets: scored }) + '\n');

  const alerts = [];
  const prevByName = new Map((prevSnapshot?.markets || []).map((m) => [m.name, m]));
  for (const m of scored) {
    const prev = prevByName.get(m.name);
    if (Math.abs(m.fundingAprPct) >= 150) {
      alerts.push(logAlert({ ts, type: 'FUNDING_EXTREME', market: m.name, fundingAprPct: Math.round(m.fundingAprPct), detail: `${m.signal.payer} pay ${m.signal.receiver} at ${Math.abs(m.fundingAprPct).toFixed(0)}% APR` }));
    }
    if (m.longShortRatio && (m.longShortRatio >= 2.5 || m.longShortRatio <= 0.4)) {
      alerts.push(logAlert({ ts, type: 'SKEW_EXTREME', market: m.name, longShortRatio: +m.longShortRatio.toFixed(2), detail: `long/short ratio ${m.longShortRatio.toFixed(2)} - one-sided positioning` }));
    }
    if (m.risk.band === 'EXTREME') {
      alerts.push(logAlert({ ts, type: 'CASCADE_RISK', market: m.name, risk: m.risk.total, detail: `cascade risk ${m.risk.total}/100 (funding ${m.risk.parts.funding}, skew ${m.risk.parts.skew}, thinness ${m.risk.parts.thinness}, fragile base ${m.risk.parts.fragileBase})` }));
    }
    if (prev && prev.fundingRateHr !== 0 && Math.sign(prev.fundingRateHr) !== Math.sign(m.fundingRateHr) && m.fundingRateHr !== 0) {
      alerts.push(logAlert({ ts, type: 'FUNDING_FLIP', market: m.name, detail: `funding flipped ${prev.fundingPctHr.toFixed(4)}% -> ${m.fundingPctHr.toFixed(4)}% per hour` }));
    }
    if (prev && prev.oiUsd > 0 && Math.abs(m.oiUsd - prev.oiUsd) / prev.oiUsd >= 0.3) {
      alerts.push(logAlert({ ts, type: 'OI_SPIKE', market: m.name, detail: `open interest moved ${(((m.oiUsd - prev.oiUsd) / prev.oiUsd) * 100).toFixed(0)}% since last cycle ($${Math.round(prev.oiUsd)} -> $${Math.round(m.oiUsd)})` }));
    }
  }

  // Paper book: accrue funding + mark price P&L on open positions, then apply rules.
  const book = loadBook();
  const nowMs = Date.now();
  for (const pos of book.positions) {
    const m = scored.find((x) => x.name === pos.market);
    if (!m) continue;
    const hours = Math.max(0, (nowMs - new Date(pos.lastAccrualTs).getTime()) / 3600000);
    // Receiving side collects |funding| * notional * hours.
    pos.accruedFunding += Math.abs(m.fundingRateHr) * pos.notional * hours;
    pos.lastAccrualTs = ts;
    pos.markPrice = m.price;
    pos.unrealizedPnl = (m.price - pos.entryPrice) / pos.entryPrice * pos.notional * (pos.side === 'long' ? 1 : -1);
  }
  const decisions = [];
  for (const pos of [...book.positions]) {
    const m = scored.find((x) => x.name === pos.market);
    if (!m) continue;
    let reason = null;
    if (Math.abs(m.fundingAprPct) < CLOSE_APR) reason = `funding edge faded (|APR| ${Math.abs(m.fundingAprPct).toFixed(0)}% < ${CLOSE_APR}%)`;
    else if (m.risk.band === 'EXTREME') reason = `cascade risk EXTREME (${m.risk.total}/100)`;
    if (reason) {
      const pnl = pos.accruedFunding + pos.unrealizedPnl;
      book.realizedPnl += pnl;
      book.history.push({ ...pos, closedTs: ts, closeReason: reason, realizedPnl: +pnl.toFixed(2) });
      book.positions = book.positions.filter((p) => p !== pos);
      decisions.push({ ts, action: 'CLOSE', market: pos.market, side: pos.side, pnl: +pnl.toFixed(2), reason });
      logAlert({ ts, type: 'PAPER_CLOSE', market: pos.market, detail: `closed paper ${pos.side} (${reason}); pnl $${pnl.toFixed(2)}` });
    }
  }
  for (const m of scored) {
    if (Math.abs(m.fundingAprPct) < OPEN_APR) continue;
    if (book.positions.some((p) => p.market === m.name)) continue;
    if (m.risk.band === 'EXTREME') continue;
    const side = m.fundingRateHr > 0 ? 'short' : 'long'; // receiving side
    const pos = {
      market: m.name, side, notional: POSITION_NOTIONAL,
      entryPrice: m.price, openedTs: ts, lastAccrualTs: ts,
      accruedFunding: 0, unrealizedPnl: 0, markPrice: m.price,
      entryFundingAprPct: Math.round(m.fundingAprPct),
    };
    book.positions.push(pos);
    decisions.push({ ts, action: 'OPEN', market: m.name, side, notional: POSITION_NOTIONAL, reason: `funding ${m.fundingAprPct.toFixed(0)}% APR paid by ${m.signal.payer}; paper ${side} collects` });
    logAlert({ ts, type: 'PAPER_OPEN', market: m.name, detail: `opened paper ${side} $${POSITION_NOTIONAL} to collect funding at ${Math.abs(m.fundingAprPct).toFixed(0)}% APR` });
  }
  saveBook(book);
  const unrealized = book.positions.reduce((s, p) => s + p.accruedFunding + p.unrealizedPnl, 0);
  const bookView = {
    equityStart: book.equityStart,
    realizedPnl: +book.realizedPnl.toFixed(2),
    unrealizedPnl: +unrealized.toFixed(2),
    equity: +(book.equityStart + book.realizedPnl + unrealized).toFixed(2),
    positions: book.positions,
    closedCount: book.history.length,
  };
  return { ts, markets: scored, alerts, decisions, book: bookView };
}

export function lastSnapshot() {
  if (!existsSync(SNAP_FILE)) return null;
  const lines = readFileSync(SNAP_FILE, 'utf8').trim().split('\n').filter(Boolean);
  if (!lines.length) return null;
  try { return JSON.parse(lines[lines.length - 1]); } catch { return null; }
}

export function recentAlerts(limit = 30) {
  if (!existsSync(ALERT_FILE)) return [];
  const lines = readFileSync(ALERT_FILE, 'utf8').trim().split('\n').filter(Boolean);
  return lines.slice(-limit).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
}

export function writeBrief(market) {
  const file = join(BRIEF_DIR, `${market.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}.md`);
  const lines = [
    `# ${market.name} - PerpRadar brief`,
    ``,
    `Generated: ${new Date().toISOString()} from live Velocity program accounts on Solana mainnet.`,
    ``,
    `- Price (AMM peg): $${market.price.toFixed(4)}`,
    `- Funding: ${market.fundingPctHr.toFixed(4)}%/hour (${market.fundingAprPct.toFixed(0)}% APR) - ${market.signal.payer} pay ${market.signal.receiver}`,
    `- Open interest: $${Math.round(market.oiUsd).toLocaleString()} across ${market.usersWithBase} position holders`,
    `- Long/short ratio: ${market.longShortRatio ? market.longShortRatio.toFixed(2) : 'n/a'}`,
    `- Cascade risk: ${market.risk.total}/100 (${market.risk.band}) = funding ${market.risk.parts.funding} + skew ${market.risk.parts.skew} + thinness ${market.risk.parts.thinness} + fragile base ${market.risk.parts.fragileBase}`,
    ``,
    `Data: Velocity Exchange program ${'vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P'} read directly via Solana RPC. Paper analysis only - not financial advice.`,
  ];
  writeFileSync(file, lines.join('\n'));
  return file;
}
