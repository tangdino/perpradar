import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { Wallet, DriftClient, initialize, BulkAccountLoader, convertToNumber, decodeName, PRICE_PRECISION } from '@drift-labs/sdk';
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const client = new DriftClient({ connection, wallet: new Wallet(Keypair.generate()), programID: new PublicKey(initialize({ env: 'mainnet-beta' }).DRIFT_PROGRAM_ID), accountSubscription: { type: 'polling', accountLoader: new BulkAccountLoader(connection, 'confirmed', 60000) } });
const accounts = await client.program.account.perpMarket.all();
for (const { account: m } of accounts) {
  const name = decodeName(m.name);
  if (!['SOL-PERP','BTC-PERP','ETH-PERP','HYPE-PERP'].includes(name)) continue;
  const a = m.amm, h = a.historicalOracleData;
  console.log(name, JSON.stringify({
    lastFundingRate: a.lastFundingRate.toString(),
    lastFundingRateLong: a.lastFundingRateLong?.toString(),
    lastFundingRateShort: a.lastFundingRateShort?.toString(),
    cumFundingLong: a.cumulativeFundingRateLong?.toString(),
    lastMarkTwap: a.lastMarkPriceTwap ? convertToNumber(a.lastMarkPriceTwap, PRICE_PRECISION) : null,
    lastOracleTwap: convertToNumber(h.lastOraclePriceTwap, PRICE_PRECISION),
    lastOracle: convertToNumber(h.lastOraclePrice, PRICE_PRECISION),
    lastFundingTs: a.lastFundingRateTs?.toString(),
    fundingPeriod: a.fundingPeriod?.toString(),
  }));
}
process.exit(0);
