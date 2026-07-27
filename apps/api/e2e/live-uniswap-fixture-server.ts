import { approvedAaplTrackBPolicy } from '@project-dino/contracts';
import {
  approvedAaplUniswapV3Config,
  approvedAaplUniswapV3PoolBinding,
  createUniswapV3LiveQuoteService,
  createUniswapV3TrackBQuoteAdapter,
  type RobinhoodStockTokenListPort,
  type UniswapV3TrackBReader
} from '@project-dino/observation';
import { buildApp } from '../src/app.js';
import { createEconomicRuntime } from '../src/economic-runtime.js';
import { createUniswapLiveEconomicServices } from '../src/uniswap-live-economic-services.js';
import type {
  UniswapLiveChainReader,
  UniswapLiveReceiptObservation
} from '../src/uniswap-live-rpc.js';

const port = Number(process.env.PORT ?? '4198');
const origin = process.env.DINO_APP_ORIGIN ?? 'http://localhost:5181';
const blockNumber = '16894451';
const blockHash = `0x${'d'.repeat(64)}` as const;

const robinhood: RobinhoodStockTokenListPort = {
  list() {
    return Promise.resolve([
      {
        assetId: approvedAaplTrackBPolicy.assetId,
        contractAddress:
          approvedAaplTrackBPolicy.assetContract as `0x${string}`,
        name: 'Apple',
        symbol: 'AAPL',
        currentMultiplier: '1.000000000000000000',
        pendingMultiplier: null,
        logoUrl: 'https://cdn.robinhood.com/assets/aapl.png',
        status: 'active' as const,
        tradingCapabilities: null
      }
    ]);
  }
};

const quoteReader: UniswapV3TrackBReader = {
  quote(input) {
    const amountOut =
      (BigInt(input.exactInput) * 3_054_705_121_617_419n) / 1_000_000n;
    return Promise.resolve({
      chainId: 4663,
      referenceBlock: input.referenceBlock,
      factoryCodeHash: approvedAaplUniswapV3Config.factoryCodeHash,
      quoterCodeHash: approvedAaplUniswapV3Config.quoterCodeHash,
      routerCodeHash: approvedAaplUniswapV3Config.routerCodeHash,
      poolCodeHash: approvedAaplUniswapV3Config.poolCodeHash,
      tokenInCodeHash: approvedAaplUniswapV3PoolBinding.usdGCodeHash,
      tokenOutCodeHash: approvedAaplUniswapV3PoolBinding.stockTokenCodeHash,
      resolvedPool: approvedAaplUniswapV3Config.pool,
      amountOut: amountOut.toString(),
      liquidity: approvedAaplUniswapV3Config.minimumLiquidity,
      priceImpactBps: 5
    });
  }
};

const chain: UniswapLiveChainReader = {
  referenceBlock() {
    return Promise.resolve({ number: blockNumber, hash: blockHash });
  },
  block(requestedBlock) {
    if (requestedBlock !== blockNumber)
      throw new Error('Fixture block mismatch.');
    return Promise.resolve({ number: blockNumber, hash: blockHash });
  },
  codeHash(address) {
    if (
      address.toLowerCase() ===
      approvedAaplUniswapV3PoolBinding.stockToken.toLowerCase()
    ) {
      return Promise.resolve(
        approvedAaplUniswapV3PoolBinding.stockTokenCodeHash
      );
    }
    if (
      address.toLowerCase() ===
      approvedAaplUniswapV3PoolBinding.usdG.toLowerCase()
    ) {
      return Promise.resolve(approvedAaplUniswapV3PoolBinding.usdGCodeHash);
    }
    throw new Error('Fixture contract is not approved.');
  },
  decimals(address) {
    if (
      address.toLowerCase() ===
      approvedAaplUniswapV3PoolBinding.stockToken.toLowerCase()
    ) {
      return Promise.resolve(
        approvedAaplUniswapV3PoolBinding.stockTokenDecimals
      );
    }
    if (
      address.toLowerCase() ===
      approvedAaplUniswapV3PoolBinding.usdG.toLowerCase()
    ) {
      return Promise.resolve(approvedAaplUniswapV3PoolBinding.usdGDecimals);
    }
    throw new Error('Fixture contract is not approved.');
  },
  balance() {
    return Promise.resolve(approvedAaplTrackBPolicy.maximumInput);
  },
  allowance() {
    return Promise.resolve('0');
  },
  receipt(transactionHash) {
    return Promise.resolve({
      transactionHash: transactionHash as `0x${string}`,
      blockNumber,
      blockHash,
      succeeded: true,
      canonical: true,
      confirmations: 12
    } satisfies UniswapLiveReceiptObservation);
  }
};

const quoteAdapter = createUniswapV3TrackBQuoteAdapter(
  approvedAaplUniswapV3Config,
  quoteReader
);
const quotes = createUniswapV3LiveQuoteService({
  policy: approvedAaplTrackBPolicy,
  adapter: quoteAdapter,
  referenceBlocks: {
    read() {
      return Promise.resolve({ blockNumber });
    }
  }
});
const services = createUniswapLiveEconomicServices({
  robinhood,
  quotes,
  chain,
  releaseEnabled: true,
  finalityConfirmations: 12
});
const economic = createEconomicRuntime({
  mode: 'uniswap_live',
  nodeEnvironment: 'test',
  environment: 'mainnet',
  policy: approvedAaplTrackBPolicy,
  origin,
  services,
  rpcProviderCount: 1,
  callbackAuthenticator: {
    authenticate: () => Promise.resolve(null)
  }
});
if (economic.state !== 'entry_and_exit') {
  throw new Error('Live fixture runtime did not activate.');
}

const app = buildApp({
  economic: economic.routes,
  receiptObservation: economic.receiptObservation,
  robinhoodStockTokens: robinhood
});

await app.listen({ host: '127.0.0.1', port });

const close = async () => {
  await app.close();
  process.exit(0);
};
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
