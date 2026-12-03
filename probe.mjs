// PerpRadar probe v2: fetch ONLY Drift perp-market accounts (one getProgramAccounts
// call via the anchor coder) and decode them with the stable @drift-labs/sdk.
// No DriftClient.subscribe() — the full polling subscription rate-limits public RPC.
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import {
  Wallet, DriftClient, initialize, BulkAccountLoader,
  convertToNumber, decodeName,
  FUNDING_RATE_PRECISION, PRICE_PRECISION, BASE_PRECISION,
} from '@drift-labs/sdk';

const RPC = process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com';
const connection = new Connection(RPC, 'confirmed');
const wallet = new Wallet(Keypair.generate());
const sdkConfig = initialize({ env: 'mainnet-beta' });
const accountLoader = new BulkAccountLoader(connection, 'confirmed', 60000);
const client = new DriftClient({
  connection,
  wallet,
  programID: new PublicKey(sdkConfig.DRIFT_PROGRAM_ID),
  accountSubscription: { type: 'polling', accountLoader },
});

const program = client.program;
if (!program) throw new Error('DriftClient.program not exposed in this SDK version');
const accounts = await program.account.perpMarket.all();
console.log(`perp markets: ${accounts.length}`);
const rows = [];
for (const { account: m } of accounts) {
  const name = decodeName(m.name);
  const fundingHr = convertToNumber(m.amm.lastFundingRate, FUNDING_RATE_PRECISION);
  const oracle = convertToNumber(m.amm.historicalOracleData.lastOraclePrice, PRICE_PRECISION);
  const longBase = Math.abs(convertToNumber(m.amm.baseAssetAmountLong, BASE_PRECISION));
  const shortBase = Math.abs(convertToNumber(m.amm.baseAssetAmountShort, BASE_PRECISION));
  const oiBase = (longBase + shortBase) / 2;
  rows.push({
    name,
    fundingHrPct: +(fundingHr * 100).toFixed(5),
    fundingAprPct: +(fundingHr * 24 * 365 * 100).toFixed(1),
    oracle,
    oiUsd: Math.round(oiBase * oracle),
    users: m.numberOfUsersWithBase ?? null,
    status: Object.keys(m.status)[0],
  });
}
rows.sort((a, b) => b.oiUsd - a.oiUsd);
for (const r of rows.slice(0, 12)) console.log(JSON.stringify(r));
console.log('SOL-PERP:', JSON.stringify(rows.find((r) => r.name === 'SOL-PERP')));
process.exit(0);
