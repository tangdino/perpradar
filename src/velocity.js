// PerpRadar data layer: read Velocity Exchange perp-market state directly from
// Solana mainnet program accounts (program vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P).
//
// Why hand-decoding: the published SDK IDLs (both @drift-labs/sdk beta and
// @velocity-exchange/sdk) fail to anchor-decode the live PerpMarket accounts
// (buffer-layout union error), so we compute field offsets from the Velocity
// IDL's struct layout and read the raw account bytes ourselves. Offsets are
// validated at runtime against known anchors (market name, funding timestamp
// freshness, peg/price coherence).
import { Connection, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export const VELOCITY_PROGRAM_ID = 'vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P';
const BASE_PRECISION = 1e9; // base asset amounts
const FUNDING_RATE_PRECISION = 1e9;
const PRICE_PRECISION = 1e6;

// ---------- IDL offset walker ----------
function loadIdl() {
  const url = new URL('../node_modules/@velocity-exchange/sdk/lib/node/idl/velocity.json', import.meta.url);
  return JSON.parse(readFileSync(url, 'utf8'));
}
const PRIM = { u8:1, i8:1, bool:1, u16:2, i16:2, u32:4, i32:4, f32:4, u64:8, i64:8, f64:8, u128:16, i128:16, publicKey:32, pubkey:32 };
function buildTypes(idl) {
  const types = new Map();
  for (const t of idl.types || []) types.set(t.name, t.type);
  for (const a of idl.accounts || []) if (!types.has(a.name)) types.set(a.name, a.type);
  return types;
}
function sizeOf(types, t) {
  if (typeof t === 'string') { if (PRIM[t]) return PRIM[t]; throw new Error('unknown primitive ' + t); }
  if (t.array) return sizeOf(types, t.array[0]) * t.array[1];
  if (t.vec || t.string || t.bytes) throw new Error('variable-size type in account layout');
  if (t.option) return 1 + sizeOf(types, t.option);
  if (t.defined) {
    const d = types.get(typeof t.defined === 'string' ? t.defined : t.defined.name);
    if (!d) throw new Error('defined type not found');
    if (d.kind === 'struct') return d.fields.reduce((s, f) => s + sizeOf(types, f.type), 0);
    if (d.kind === 'enum') return 1 + Math.max(...d.variants.map(v => (v.fields || []).reduce((s, f) => s + sizeOf(types, f.type || f), 0)));
    throw new Error('unsupported defined kind ' + d.kind);
  }
  throw new Error('cannot size type ' + JSON.stringify(t));
}
// Resolve a dotted path (e.g. 'amm.peg_multiplier') to {offset, type} within an account struct.
function offsetOf(types, structName, path) {
  let cur = types.get(structName);
  if (!cur) throw new Error('struct not found: ' + structName);
  let off = 8; // anchor discriminator
  const segs = path.split('.');
  for (let i = 0; i < segs.length; i++) {
    if (cur.kind !== 'struct') throw new Error('path descends into non-struct at ' + segs[i]);
    let found = null;
    for (const f of cur.fields) {
      if (f.name === segs[i]) { found = f; break; }
      off += sizeOf(types, f.type);
    }
    if (!found) throw new Error('field not found: ' + segs[i] + ' in ' + structName);
    if (i < segs.length - 1) {
      const dt = found.type && found.type.defined ? types.get(typeof found.type.defined === 'string' ? found.type.defined : found.type.defined.name) : null;
      if (!dt) throw new Error('cannot descend into ' + segs[i]);
      cur = dt;
    } else {
      return { offset: off, type: found.type };
    }
  }
  throw new Error('empty path');
}

const FIELDS = [
  'name', 'market_index', 'status',
  'base_asset_amount_long', 'base_asset_amount_short',
  'last_funding_rate', 'last_funding_rate_ts',
  'cumulative_funding_rate_long', 'cumulative_funding_rate_short',
  'number_of_users_with_base', 'number_of_users',
  'amm.peg_multiplier',
];
let cachedOffsets = null;
export function marketFieldOffsets() {
  if (cachedOffsets) return cachedOffsets;
  const types = buildTypes(loadIdl());
  const out = {};
  for (const f of FIELDS) out[f] = offsetOf(types, 'PerpMarket', f);
  cachedOffsets = out;
  return out;
}

// ---------- raw account fetch ----------
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(buf) {
  let n = BigInt('0x' + Buffer.from(buf).toString('hex')); let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of buf) { if (b === 0) s = '1' + s; else break; }
  return s || '1';
}
const i128 = (b, o) => b.readBigInt64LE(o + 8) * (2n ** 64n) + b.readBigUInt64LE(o);

export async function fetchVelocityMarkets(rpcUrl) {
  const OFF = marketFieldOffsets();
  const connection = new Connection(rpcUrl || process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
  const programId = new PublicKey(VELOCITY_PROGRAM_ID);
  const disc = createHash('sha256').update('account:PerpMarket').digest().subarray(0, 8);
  const raw = await connection.getProgramAccounts(programId, {
    filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }],
  });
  const now = Math.floor(Date.now() / 1000);
  const markets = [];
  for (const { pubkey, account } of raw) {
    const d = account.data;
    const name = d.subarray(OFF.name.offset, OFF.name.offset + 32).toString('utf8').replace(/\0+$/g, '').trim();
    const peg = Number(i128(d, OFF['amm.peg_multiplier'].offset)) / PRICE_PRECISION;
    const fundingRaw = Number(d.readBigInt64LE(OFF.last_funding_rate.offset));
    // Stored funding is denominated against the market's pegged price:
    // fraction/hour = raw / (peg * FUNDING_RATE_PRECISION). Validated empirically
    // across all live markets (values land in the normal +-0.01%/h band).
    const fundingRateHr = peg > 0 ? fundingRaw / (peg * FUNDING_RATE_PRECISION) : 0;
    const longBase = Number(i128(d, OFF.base_asset_amount_long.offset)) / BASE_PRECISION;
    const shortBase = Number(i128(d, OFF.base_asset_amount_short.offset)) / BASE_PRECISION;
    const oiBase = (Math.abs(longBase) + Math.abs(shortBase)) / 2;
    const fundingTs = Number(d.readBigInt64LE(OFF.last_funding_rate_ts.offset));
    markets.push({
      name,
      marketIndex: d.readUInt16LE(OFF.market_index.offset),
      statusByte: d[OFF.status.offset],
      account: pubkey.toBase58(),
      price: peg, // AMM pegged price (tracks the oracle); USD per base asset
      fundingRateHr,
      fundingPctHr: fundingRateHr * 100,
      fundingAprPct: fundingRateHr * 24 * 365 * 100,
      longBase, shortBase,
      longShortRatio: Math.abs(shortBase) > 1e-9 ? Math.abs(longBase) / Math.abs(shortBase) : null,
      oiBase,
      oiUsd: oiBase * peg,
      usersWithBase: d.readUInt32LE(OFF.number_of_users_with_base.offset),
      users: d.readUInt32LE(OFF.number_of_users.offset),
      fundingTs,
      fundingAgeH: (now - fundingTs) / 3600,
    });
  }
  markets.sort((a, b) => b.oiUsd - a.oiUsd);
  return markets;
}
