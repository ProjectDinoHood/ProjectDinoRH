import { readServerConfig } from '@project-dino/config';
import { localSyntheticTrackBPolicy } from '@project-dino/contracts';
import { RobinhoodStockTokenSource } from '@project-dino/observation';
import { createEconomicRuntime } from './economic-runtime.js';
import { errorType } from './error-metadata.js';
import { createLocalSyntheticEconomicServices } from './local-synthetic-economic-services.js';
import { createApiRuntime } from './runtime.js';
import {
  createUniswapLiveRuntime,
  readUniswapLiveRuntimeConfig
} from './uniswap-live-runtime.js';
import { createOpenAIIntelligence } from './openai-intelligence.js';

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
const app = createApiRuntime(config, {
  economic,
  ...(intelligence ? { intelligence } : {}),
  robinhoodStockTokens: new RobinhoodStockTokenSource()
});

try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error({ errorType: errorType(error) }, 'API server startup failed.');
  await app.close().catch(() => undefined);
  process.exitCode = 1;
}
