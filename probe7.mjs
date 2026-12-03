import { Connection, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(buf) { let n = BigInt('0x' + Buffer.from(buf).toString('hex')); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = '1' + s; else break; } return s || '1'; }
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const programId = new PublicKey('vELoC1audYbSYVRXn1vPaV8Axoa9oU6BYmNGZZBDZ1P');
const disc = createHash('sha256').update('account:PerpMarket').digest().subarray(0, 8);
const raw = await connection.getProgramAccounts(programId, { filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }] });
const now = Math.floor(Date.now() / 1000);
for (const { pubkey, account } of raw) {
  const d = account.data;
  // ascii runs >=4 chars
  const runs = []; let cur = '';
  for (let i = 0; i < d.length; i++) { const c = d[i]; if (c >= 32 && c < 127) { if (!cur) cur = String(i) + ':'; cur += String.fromCharCode(c); } else { if (cur.length > 7) runs.push(cur); cur = ''; } }
  console.log('== acct', pubkey.toBase58().slice(0, 8), 'len', d.length, 'ascii:', runs.join(' | '));
  const hits = [];
  for (let o = 8; o + 8 <= d.length; o++) {
    const v = d.readBigInt64LE(o);
    const av = v < 0n ? -v : v;
    if ((av >= 1000000n && av <= 900000000000n) || (v >= BigInt(now - 86400) && v <= BigInt(now + 3600))) hits.push(`${o}:${v}`);
  }
  console.log('   i64 hits:', hits.join(' '));
}
process.exit(0);
