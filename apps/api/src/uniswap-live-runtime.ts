import { networkStatusSchema } from '@project-dino/contracts';
import {
  RobinhoodStockTokenSource,
  approvedStockTokenUniswapMarkets,
  createUniswapV3LiveQuoteRegistryService,
  createUniswapV3RpcReader,
  createUniswapV3TrackBQuoteAdapter,
  type TrackBRpcProvider,
  type TrackBRpcTransport
} from '@project-dino/observation';
import { z } from 'zod';
import {
  createEconomicRuntime,
  type EconomicRuntime
} from './economic-runtime.js';
import { createUniswapLiveEconomicServices } from './uniswap-live-economic-services.js';
import {
  createUniswapLiveChainReader,
  defaultUniswapLiveRpcTransport
} from './uniswap-live-rpc.js';

const exactOriginSchema = z
  .string()
  .url()
  .transform((value, context) => {
    const parsed = new URL(value);
    if (
      parsed.origin !== value ||
      parsed.username !== '' ||
      parsed.password !== '' ||
      !['http:', 'https:'].includes(parsed.protocol)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Invalid application origin.'
      });
      return z.NEVER;
    }
    return parsed.origin;
  });

const providerEndpointSchema = z
  .string()
  .url()
  .refine((value) => {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.username === '' &&
      parsed.password === '' &&
      parsed.search === '' &&
      parsed.hash === ''
    );
  });

const liveConfigSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    DINO_TRACK_B_MODE: z.literal('uniswap_live'),
    DINO_APP_ORIGIN: exactOriginSchema,
    DINO_TRACK_B_RELEASE_ENABLED: z.literal('true'),
    DINO_TRACK_B_PRODUCTION_APPROVED: z.literal('true').optional(),
    DINO_PRIMARY_RPC_OPERATOR: z.string().min(1).max(120),
    DINO_PRIMARY_RPC_URL: providerEndpointSchema,
    DINO_SECONDARY_RPC_OPERATOR: z.string().min(1).max(120).optional(),
    DINO_SECONDARY_RPC_URL: providerEndpointSchema.optional(),
    DINO_RPC_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(30_000)
      .default(5_000),
    DINO_FINALITY_CONFIRMATIONS: z.coerce
      .number()
      .int()
      .min(1)
      .max(10_000)
      .default(12)
  })
  .passthrough()
  .superRefine((value, context) => {
    const hasSecondaryOperator =
      value.DINO_SECONDARY_RPC_OPERATOR !== undefined;
    const hasSecondaryUrl = value.DINO_SECONDARY_RPC_URL !== undefined;
    if (hasSecondaryOperator !== hasSecondaryUrl) {
      context.addIssue({
        code: 'custom',
        message: 'The secondary RPC provider is incomplete.'
      });
    }
    if (
      value.NODE_ENV === 'production' &&
      value.DINO_TRACK_B_PRODUCTION_APPROVED !== 'true'
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Production Track B activation is owner-controlled.'
      });
    }
  });

export type UniswapLiveRuntimeConfig = Readonly<{
  appOrigin: string;
  finalityConfirmations: number;
  nodeEnvironment: 'development' | 'test' | 'production';
  providers:
    | readonly [TrackBRpcProvider]
    | readonly [TrackBRpcProvider, TrackBRpcProvider];
  rpcTimeoutMs: number;
}>;

export function readUniswapLiveRuntimeConfig(
  environment: Record<string, string | undefined>
): UniswapLiveRuntimeConfig | null {
  if (environment.DINO_TRACK_B_MODE !== 'uniswap_live') return null;
  const parsed = liveConfigSchema.parse(environment);
  const primary = {
    operatorId: parsed.DINO_PRIMARY_RPC_OPERATOR,
    origin: parsed.DINO_PRIMARY_RPC_URL
  };
  const providers =
    parsed.DINO_SECONDARY_RPC_OPERATOR === undefined ||
    parsed.DINO_SECONDARY_RPC_URL === undefined
      ? ([primary] as const)
      : ([
          primary,
          {
            operatorId: parsed.DINO_SECONDARY_RPC_OPERATOR,
            origin: parsed.DINO_SECONDARY_RPC_URL
          }
        ] as const);
  return Object.freeze({
    appOrigin: parsed.DINO_APP_ORIGIN,
    finalityConfirmations: parsed.DINO_FINALITY_CONFIRMATIONS,
    nodeEnvironment:
      parsed.DINO_TRACK_B_PRODUCTION_APPROVED === 'true'
        ? 'production'
        : parsed.NODE_ENV,
    providers,
    rpcTimeoutMs: parsed.DINO_RPC_TIMEOUT_MS
  });
}

export function createUniswapLiveRuntime(
  config: UniswapLiveRuntimeConfig,
  options: Readonly<{
    transport?: TrackBRpcTransport;
    robinhood?: RobinhoodStockTokenSource;
    clock?: () => Date;
  }> = {}
): EconomicRuntime {
  const transport = options.transport ?? defaultUniswapLiveRpcTransport;
  const chain = createUniswapLiveChainReader({
    providers: config.providers,
    transport,
    timeoutMs: config.rpcTimeoutMs
  });
  const reader = createUniswapV3RpcReader(
    config.providers,
    transport,
    config.rpcTimeoutMs
  );
  const quoteMarkets = approvedStockTokenUniswapMarkets.map((market) => ({
    policy: market.policy,
    adapter: createUniswapV3TrackBQuoteAdapter(market.config, reader)
  }));
  const quotes = createUniswapV3LiveQuoteRegistryService({
    markets: quoteMarkets,
    referenceBlocks: {
      async read() {
        const block = await chain.referenceBlock();
        return { blockNumber: block.number };
      }
    },
    ...(options.clock === undefined ? {} : { clock: options.clock })
  });
  const services = createUniswapLiveEconomicServices({
    markets: approvedStockTokenUniswapMarkets,
    robinhood: options.robinhood ?? new RobinhoodStockTokenSource(),
    quotes,
    chain,
    releaseEnabled: true,
    finalityConfirmations: config.finalityConfirmations,
    ...(options.clock === undefined ? {} : { clock: options.clock })
  });
  const clock = options.clock ?? (() => new Date());
  const networkStatus = Object.freeze({
    async getNetworkStatus() {
      const block = await chain.referenceBlock();
      const latestObservedBlock = Number(block.number);
      if (!Number.isSafeInteger(latestObservedBlock)) {
        throw new Error('Track B reference block exceeds the public range.');
      }
      const hasIndependentAgreement = config.providers.length === 2;
      return networkStatusSchema.parse({
        networkName: 'Robinhood Chain',
        chainId: 4663,
        status: hasIndependentAgreement ? 'healthy' : 'degraded',
        latestObservedBlock,
        providerAgreement: hasIndependentAgreement ? 'agreed' : 'unknown',
        accessEnabled: false,
        checkedAt: clock().toISOString()
      });
    }
  });
  return createEconomicRuntime({
    mode: 'uniswap_live',
    nodeEnvironment: config.nodeEnvironment,
    environment: 'mainnet',
    policies: approvedStockTokenUniswapMarkets.map(({ policy }) => policy),
    origin: config.appOrigin,
    services,
    rpcProviderCount: config.providers.length,
    networkStatus,
    callbackAuthenticator: {
      authenticate: () => Promise.resolve(null)
    },
    ...(options.clock === undefined ? {} : { clock: options.clock })
  });
}
