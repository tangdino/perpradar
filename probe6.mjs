import { Connection, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const idl = JSON.parse(readFileSync(new URL('./node_modules/@velocity-exchange/sdk/lib/node/idl/velocity.json', import.meta.url), 'utf8'));
const types = new Map();
for (const t of idl.types || []) types.set(t.name, t.type);
for (const a of idl.accounts || []) if (!types.has(a.name)) types.set(a.name, a.type);

const PRIM = { u8:1, i8:1, bool:1, u16:2, i16:2, u32:4, i32:4, f32:4, u64:8, i64:8, f64:8, u128:16, i128:16, publicKey:32, pubkey:32 };
function sizeOf(t, depth=0) {
  if (typeof t === 'string') { if (PRIM[t]) return PRIM[t]; throw new Error('unknown prim ' + t); }
  if (t.array) return sizeOf(t.array[0], depth+1) * t.array[1];
  if (t.vec || t.string || t.bytes) throw new Error('variable-size type in path');
  if (t.option) return 1 + sizeOf(t.option, depth+1);
  if (t.defined) {
    const d = typeof t.defined === 'string' ? types.get(t.defined) : types.get(t.defined.name);
    if (!d) throw new Error('defined not found');
    if (d.kind === 'struct') return d.fields.reduce((s, f) => s + sizeOf(f.type, depth+1), 0);
    if (d.kind === 'enum') return 1 + Math.max(...d.variants.map(v => (v.fields || []).reduce((s, f) => s + sizeOf(f.type || f, depth+1), 0)));
    throw new Error('defined kind ' + d.kind);
  }
  throw new Error('cannot size ' + JSON.stringify(t));
}
function offsetOf(structName, path) {
  let cur = types.get(structName); let off = 8; // discriminator
  for (const seg of path) {
    if (cur.kind !== 'struct') throw new Error('not struct at ' + seg);
    for (const f of cur.fields) { if (f.name === seg) { cur = resolveType(f.type); break; } off += sizeOf(f.type); }
  }
  return off;
  function resolveType(t) { if (t && t.defined) return types.get(typeof t.defined === 'string' ? t.defined : t.defined.name); return t; }
}

const WANT = {
  name: ['name'], lastFundingRate: ['amm','lastFundingRate'], lastFundingRateTs: ['amm','lastFundingRateTs'],
  lastOraclePrice: ['amm','historicalOracleData','lastOraclePrice'],
  lastOraclePriceTwap: ['amm','historicalOracleData','lastOraclePriceTwap'],
  lastMarkPriceTwap: ['amm','lastMarkPriceTwap'],
  baseLong: ['amm','baseAssetAmountLong'], baseShort: ['amm','baseAssetAmountShort'],
  users: ['numberOfUsersWithBase'],
};
const OFF = {}; for (const [k, p] of Object.entries(WANT)) { try { OFF[k] = offsetOf('PerpMarket', p); } catch (e) { OFF[k] = 'ERR:' + e.message; } }
console.log('offsets:', JSON.stringify(OFF));

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(buf) { let n = BigInt('0x' + Buffer.from(buf).toString('hex')); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = '1' + s; else break; } return s || '1'; }
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const programId = new PublicKey('vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P');
const disc = createHash('sha256').update('account:PerpMarket').digest().subarray(0, 8);
const raw = await connection.getProgramAccounts(programId, { filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }] });
console.log('accounts:', raw.length, 'acct len:', raw[0]?.account.data.length);
const i128 = (b, o) => { const lo = b.readBigUInt64LE(o); const hi = b.readBigInt64LE(o + 8); return hi * (2n ** 64n) + lo; };
const now = Math.floor(Date.now() / 1000);
for (const { account } of raw) {
  const d = account.data;
  const name = d.subarray(OFF.name, OFF.name + 32).toString('utf8').replace(/\0+$/, '');
  const funding = Number(i128(d, OFF.lastFundingRate)) / 1e9;
  const ts = Number(d.readBigInt64LE(OFF.lastFundingRateTs));
  const oracle = Number(d.readBigInt64LE(OFF.lastOraclePrice)) / 1e6;
  const oiBase = (Math.abs(Number(i128(d, OFF.baseLong))) + Math.abs(Number(i128(d, OFF.baseShort)))) / 2 / 1e9;
  console.log(JSON.stringify({ name, fundingHrPct: +(funding * 100).toFixed(5), fundingAprPct: +(funding * 24 * 365 * 100).toFixed(1), oracle, oiUsd: Math.round(oiBase * oracle), users: d.readUInt32LE(OFF.users), fundingAgeH: +((now - ts) / 3600).toFixed(2) }));
}
process.exit(0);
