import { z } from 'zod';

export const UNISWAP_ANALYTICS_SOURCE = 'dino_dual_rpc_index' as const;
export const UNISWAP_SUBGRAPH_ANALYTICS_SOURCE = 'uniswap_v3_subgraph' as const;
export const UNISWAP_ANALYTICS_SCHEMA_VERSION = '1.0.0' as const;

const assetIdSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const blockHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const decimalSchema = z.string().regex(/^\d+(?:\.\d+)?$/);

export const uniswapAnalyticsQuerySchema = z
  .object({
    days: z.coerce.number().int().min(1).max(90).default(30)
  })
  .strict();

export const uniswapAnalyticsPointSchema = z
  .object({
    periodStartUnix: z.number().int().nonnegative(),
    stockTokenPriceUsdG: decimalSchema,
    stockTokenVolume: decimalSchema,
    usdGVolume: decimalSchema,
    swapCount: z.number().int().nonnegative()
  })
  .strict();

export const uniswapAnalyticsResponseSchema = z
  .object({
    assetId: assetIdSchema,
    chainId: z.literal(4663),
    symbol: z.string().min(1).max(24),
    poolAddress: addressSchema,
    stockTokenAddress: addressSchema,
    usdGAddress: addressSchema,
    feeTier: z.union([
      z.literal(100),
      z.literal(500),
      z.literal(3000),
      z.literal(10000)
    ]),
    indexedBlock: z.number().int().nonnegative(),
    indexedBlockHash: blockHashSchema,
    current: z
      .object({
        stockTokenPriceUsdG: decimalSchema,
        activeLiquidityRaw: z.string().regex(/^\d+$/),
        stockTokenLocked: decimalSchema,
        usdGLocked: decimalSchema,
        cumulativeStockTokenVolume: decimalSchema,
        cumulativeUsdGVolume: decimalSchema,
        transactionCount: z.number().int().nonnegative()
      })
      .strict(),
    daily: z.array(uniswapAnalyticsPointSchema).max(90),
    asOf: z.iso.datetime(),
    source: z.enum([
      UNISWAP_ANALYTICS_SOURCE,
      UNISWAP_SUBGRAPH_ANALYTICS_SOURCE
    ]),
    hasIndexingErrors: z.literal(false),
    schemaVersion: z.literal(UNISWAP_ANALYTICS_SCHEMA_VERSION)
  })
  .strict()
  .superRefine((value, context) => {
    const seen = new Set<number>();
    for (let index = 0; index < value.daily.length; index += 1) {
      const point = value.daily[index]!;
      if (seen.has(point.periodStartUnix)) {
        context.addIssue({
          code: 'custom',
          message: 'Analytics points must have unique timestamps.'
        });
      }
      seen.add(point.periodStartUnix);
      if (
        index > 0 &&
        point.periodStartUnix <= value.daily[index - 1]!.periodStartUnix
      ) {
        context.addIssue({
          code: 'custom',
          message: 'Analytics points must be ordered oldest first.'
        });
      }
    }
  });

export type UniswapAnalyticsQuery = z.infer<typeof uniswapAnalyticsQuerySchema>;
export type UniswapAnalyticsResponse = z.infer<
  typeof uniswapAnalyticsResponseSchema
>;
