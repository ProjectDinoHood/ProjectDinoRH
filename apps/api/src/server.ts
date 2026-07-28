import { readServerConfig } from '@project-dino/config';
import { localSyntheticTrackBPolicy } from '@project-dino/contracts';
import { RobinhoodStockTokenSource } from '@project-dino/observation';
import { connectUniswapAnalyticsRepository } from '@project-dino/database';
import { createEconomicRuntime } from './economic-runtime.js';
import { errorType } from './error-metadata.js';
import { createLocalSyntheticEconomicServices } from './local-synthetic-economic-services.js';
import { createApiRuntime } from './runtime.js';
import {
  createUniswapLiveRuntime,
  readUniswapLiveRuntimeConfig
} from './uniswap-live-runtime.js';
import { createOpenAIIntelligence } from './openai-intelligence.js';
import {
  DinoIndexedUniswapAnalytics,
  readUniswapAnalyticsConfig,
  UniswapV3SubgraphAnalytics
} from './uniswap-analytics.js';
import {
  readUniswapChainIndexerConfig,
  UniswapChainIndexer
} from './uniswap-chain-indexer.js';
import { createUniswapPermissions } from './uniswap-permissions.js';

const config = readServerConfig(process.env);
const localAppOrigin =
  process.env.DINO_LOCAL_APP_ORIGIN ?? 'http://localhost:5174';
const uniswapLive = readUniswapLiveRuntimeConfig(process.env);
const economic = uniswapLive
  ? createUniswapLiveRuntime(uniswapLive)
  : config.NODE_ENV === 'development'
    ? createEconomicRuntime({
        mode: 'local_synthetic',
        nodeEnvironment: 'development',
        environment: 'testnet',
        policy: localSyntheticTrackBPolicy,
        origin: localAppOrigin,
        services: createLocalSyntheticEconomicServices(),
        callbackAuthenticator: {
          authenticate: () => Promise.resolve(null)
        }
      })
    : createEconomicRuntime({
        mode: 'cold',
        nodeEnvironment: config.NODE_ENV ?? 'test'
      });
const intelligence = createOpenAIIntelligence(process.env);
const analyticsConfig = readUniswapAnalyticsConfig(process.env);
const chainIndexerConfig = readUniswapChainIndexerConfig(process.env);
const analyticsConnection =
  chainIndexerConfig && config.DATABASE_URL
    ? connectUniswapAnalyticsRepository(config.DATABASE_URL)
    : undefined;
if (chainIndexerConfig && !analyticsConnection) {
  throw new Error('Uniswap indexer requires DATABASE_URL.');
}
const chainIndexer =
  chainIndexerConfig && analyticsConnection
    ? new UniswapChainIndexer(
        analyticsConnection.repository,
        chainIndexerConfig
      )
    : undefined;
const uniswapPermissions = createUniswapPermissions(process.env);
const app = createApiRuntime(config, {
  economic,
  ...(intelligence ? { intelligence } : {}),
  ...(uniswapPermissions ? { uniswapPermissions } : {}),
  ...(analyticsConnection
    ? {
        uniswapAnalytics: new DinoIndexedUniswapAnalytics(
          analyticsConnection.repository
        )
      }
    : analyticsConfig
      ? { uniswapAnalytics: new UniswapV3SubgraphAnalytics(analyticsConfig) }
      : {}),
  robinhoodStockTokens: new RobinhoodStockTokenSource()
});
if (analyticsConnection) {
  app.addHook('onClose', async () => {
    chainIndexer?.stop();
    await analyticsConnection.close();
  });
}

try {
  await app.listen({ host: config.HOST, port: config.PORT });
  chainIndexer?.start((error) => {
    app.log.error(
      { errorType: errorType(error) },
      'Uniswap analytics indexing cycle failed.'
    );
  });
} catch (error) {
  app.log.error({ errorType: errorType(error) }, 'API server startup failed.');
  await app.close().catch(() => undefined);
  process.exitCode = 1;
}
