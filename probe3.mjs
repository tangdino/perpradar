import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { Wallet, DriftClient, initialize, BulkAccountLoader, convertToNumber, decodeName, PRICE_PRECISION, QUOTE_PRECISION } from '@drift-labs/sdk';
const connection = new Connection(process.env.SOLANA_RPC || 'https://api.mainnet-beta.solana.com', 'confirmed');
const client = new DriftClient({ connection, wallet: new Wallet(Keypair.generate()), programID: new PublicKey(initialize({ env: 'mainnet-beta' }).DRIFT_PROGRAM_ID), accountSubscription: { type: 'polling', accountLoader: new BulkAccountLoader(connection, 'confirmed', 60000) } });
const accounts = await client.program.account.perpMarket.all();
for (const { account: m } of accounts) {
  const name = decodeName(m.name);
  if (!['SOL-PERP','BTC-PERP','ETH-PERP','HYPE-PERP','PAXG-PERP'].includes(name)) continue;
  const a = m.amm, h = a.historicalOracleData;
  const premium = (convertToNumber(a.lastMarkPriceTwap, PRICE_PRECISION) - convertToNumber(h.lastOraclePriceTwap, PRICE_PRECISION)) / convertToNumber(h.lastOraclePriceTwap, PRICE_PRECISION);
  const raw = Number(a.lastFundingRate.toString());
  console.log(name, JSON.stringify({
    premiumPct: +(premium*100).toFixed(5),
    rawOverPremiumE9: premium !== 0 ? +(raw / (premium * 1e9)).toFixed(2) : null,
    pegMultiplier: a.pegMultiplier?.toString(),
    maxFundingRate: a.maxFundingRate?.toString(),
    contractTier: m.contractTier ? Object.keys(m.contractTier)[0] : null,
    marginRatioInitial: m.marginRatioInitial,
    imfFactor: m.imfFactor,
  }));
}
process.exit(0);
