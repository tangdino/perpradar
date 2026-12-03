import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { createHash } from 'node:crypto';
import * as V from '@velocity-exchange/sdk';
const { Wallet, VelocityClient, initialize, BulkAccountLoader, convertToNumber, decodeName, FUNDING_RATE_PRECISION, PRICE_PRECISION, BASE_PRECISION } = V;

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58encode(buf) { let n = BigInt('0x' + Buffer.from(buf).toString('hex')); let s = ''; while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; } for (const b of buf) { if (b === 0) s = '1' + s; else break; } return s || '1'; }

const cfg = initialize({ env: 'mainnet-beta' });
console.log('config keys:', Object.keys(cfg).join(','));
const programIdStr = cfg.VELOCITY_PROGRAM_ID || cfg.DRIFT_PROGRAM_ID;
console.log('program:', programIdStr);
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const client = new VelocityClient({ connection, wallet: new Wallet(Keypair.generate()), programID: new PublicKey(programIdStr), accountSubscription: { type: 'polling', accountLoader: new BulkAccountLoader(connection, 'confirmed', 60000) } });
const disc = createHash('sha256').update('account:PerpMarket').digest().subarray(0, 8);
const raw = await connection.getProgramAccounts(client.program.programId, { filters: [{ memcmp: { offset: 0, bytes: b58encode(disc) } }] });
console.log('raw perp market accounts:', raw.length);
let ok = 0, fail = 0; const rows = [];
for (const { account } of raw) {
  let m; try { m = client.program.coder.accounts.decode('PerpMarket', account.data); } catch (e) { fail++; continue; }
  ok++;
  const fundingHr = convertToNumber(m.amm.lastFundingRate, FUNDING_RATE_PRECISION);
  const oracle = convertToNumber(m.amm.historicalOracleData.lastOraclePrice, PRICE_PRECISION);
  const oiBase = (Math.abs(convertToNumber(m.amm.baseAssetAmountLong, BASE_PRECISION)) + Math.abs(convertToNumber(m.amm.baseAssetAmountShort, BASE_PRECISION))) / 2;
  rows.push({ name: decodeName(m.name), fundingHrPct: +(fundingHr * 100).toFixed(5), fundingAprPct: +(fundingHr * 24 * 365 * 100).toFixed(1), oracle, oiUsd: Math.round(oiBase * oracle), users: m.numberOfUsersWithBase ?? null, fundingTs: Number(m.amm.lastFundingRateTs?.toString() || 0) });
}
console.log(`decoded ok=${ok} failed=${fail}`);
rows.sort((a, b) => b.oiUsd - a.oiUsd);
for (const r of rows) console.log(JSON.stringify(r));
const now = Math.floor(Date.now() / 1000);
if (rows[0]) console.log('funding age (h):', ((now - rows[0].fundingTs) / 3600).toFixed(2));
process.exit(0);
