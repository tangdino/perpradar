import { Connection, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const idl = JSON.parse(readFileSync(new URL('./node_modules/@velocity-exchange/sdk/lib/node/idl/velocity.json', import.meta.url), 'utf8'));
const types = new Map();
for (const t of idl.types || []) types.set(t.name, t.type);
for (const a of idl.accounts || []) if (!types.has(a.name)) types.set(a.name, a.type);
const PRIM = { u8:1, i8:1, bool:1, u16:2, i16:2, u32:4, i32:4, f32:4, u64:8, i64:8, f64:8, u128:16, i128:16, publicKey:32, pubkey:32 };
function sizeOf(t) {
  if (typeof t === 'string') { if (PRIM[t]) return PRIM[t]; throw new Error('unknown prim ' + t); }
  if (t.array) return sizeOf(t.array[0]) * t.array[1];
  if (t.vec || t.string || t.bytes) throw new Error('variable-size');
  if (t.option) return 1 + sizeOf(t.option);
  if (t.defined) {
    const d = types.get(typeof t.defined === 'string' ? t.defined : t.defined.name);
    if (!d) throw new Error('defined not found');
    if (d.kind === 'struct') return d.fields.reduce((s, f) => s + sizeOf(f.type), 0);
    if (d.kind === 'enum') return 1 + Math.max(...d.variants.map(v => (v.fields || []).reduce((s, f) => s + sizeOf(f.type || f), 0)));
    throw new Error('kind ' + d.kind);
  }
  throw new Error('cannot size ' + JSON.stringify(t));
}
function offsetOf(structName, field) {
  const s = types.get(structName); let off = 8;
  for (const f of s.fields) { if (f.name === field) return { off, type: f.type }; off += sizeOf(f.type); }
  throw new Error('field not found: ' + field);
}
const F = {};
for (const f of ['name','last_funding_rate','last_funding_rate_ts','base_asset_amount_long','base_asset_amount_short','cumulative_funding_rate_long','number_of_users_with_base','status','market_index']) F[f] = offsetOf('PerpMarket', f);
console.log('offsets:', JSON.stringify(Object.fromEntries(Object.entries(F).map(([k,v])=>[k,v.off]))));
console.log('types:', JSON.stringify(Object.fromEntries(Object.entries(F).map(([k,v])=>[k,JSON.stringify(v.type)]))));

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(buf) { let n = BigInt('0x' + Buffer.from(buf).toString('hex')); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = '1' + s; else break; } return s || '1'; }
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const programId = new PublicKey('vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P');
const disc = createHash('sha256').update('account:PerpMarket').digest().subarray(0, 8);
const raw = await connection.getProgramAccounts(programId, { filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }] });
const i128 = (b, o) => b.readBigInt64LE(o + 8) * (2n ** 64n) + b.readBigUInt64LE(o);
const now = Math.floor(Date.now() / 1000);
for (const { account } of raw) {
  const d = account.data;
  const name = d.subarray(F.name.off, F.name.off + 32).toString('utf8').replace(/\0+$/, '');
  const funding = Number(d.readBigInt64LE(F.last_funding_rate.off)) / 1e9;
  const ts = Number(d.readBigInt64LE(F.last_funding_rate_ts.off));
  const oiBase = (Math.abs(Number(i128(d, F.base_asset_amount_long.off))) + Math.abs(Number(i128(d, F.base_asset_amount_short.off)))) / 2 / 1e9;
  console.log(JSON.stringify({ name, fundingHrPct: +(funding * 100).toFixed(5), fundingAprPct: +(funding * 24 * 365 * 100).toFixed(1), oiBase: +oiBase.toFixed(2), users: d.readUInt32LE(F.number_of_users_with_base.off), statusByte: d[F.status.off], fundingAgeH: +((now - ts) / 3600).toFixed(2) }));
}
process.exit(0);
