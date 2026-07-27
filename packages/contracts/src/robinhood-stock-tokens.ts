import { z } from 'zod';

export const ROBINHOOD_STOCK_TOKEN_SOURCE_URL =
  'https://api.robinhood.com/rhj/assets' as const;
export const ROBINHOOD_CHAIN_ID = 4663 as const;

const bytes32Schema = z.string().regex(/^0x[a-f0-9]{64}$/);
const addressSchema = z.string().regex(/^0x[a-fA-F0-9]{40}$/);
const multiplierSchema = z
  .string()
  .regex(/^\d+\.\d{18}$/)
  .refine((value) => BigInt(value.replace('.', '')) > 0n, {
    message: 'Stock Token multiplier must be positive.'
  });
const httpsUrlSchema = z
  .string()
  .url()
  .refine((value) => new URL(value).protocol === 'https:');

export const robinhoodTradingStatusSchema = z.enum(['tradable', 'untradable']);

export const robinhoodTradingSessionSchema = z
  .object({
    whole: robinhoodTradingStatusSchema,
    fractional: robinhoodTradingStatusSchema
  })
  .strict();

export const robinhoodTradingCapabilitiesSchema = z
  .object({
    market: robinhoodTradingSessionSchema,
    extended: robinhoodTradingSessionSchema,
    overnight: robinhoodTradingSessionSchema
  })
  .strict()
  .nullable();

export const robinhoodStockTokenStatusSchema = z.enum([
  'active',
  'inactive',
  'unspecified'
]);

export const robinhoodStockTokenSchema = z
  .object({
    assetId: bytes32Schema,
    chainId: z.literal(ROBINHOOD_CHAIN_ID),
    contractAddress: addressSchema,
    name: z.string().min(1).max(120),
    symbol: z.string().min(1).max(24),
    currentMultiplier: multiplierSchema,
    pendingMultiplier: multiplierSchema.nullable(),
    logoUrl: httpsUrlSchema,
    status: robinhoodStockTokenStatusSchema,
    tradingCapabilities: robinhoodTradingCapabilitiesSchema,
    source: z.literal('robinhood_official_feed')
  })
  .strict();

export const robinhoodStockTokenQuerySchema = z
  .object({
    query: z.string().trim().min(1).max(80).optional(),
    status: z.enum(['all', 'active', 'inactive', 'unspecified']).default('all'),
    limit: z.coerce.number().int().min(1).max(100).default(24),
    afterAssetId: bytes32Schema.optional()
  })
  .strict();

export const robinhoodStockTokenPageSchema = z
  .object({
    items: z.array(robinhoodStockTokenSchema).max(100),
    total: z.number().int().min(0).max(500),
    nextAfterAssetId: bytes32Schema.nullable(),
    asOf: z.iso.datetime(),
    sourceUrl: z.literal(ROBINHOOD_STOCK_TOKEN_SOURCE_URL),
    schemaVersion: z.literal('1.0.0')
  })
  .strict();

export type RobinhoodStockToken = z.infer<typeof robinhoodStockTokenSchema>;
export type RobinhoodStockTokenPage = z.infer<
  typeof robinhoodStockTokenPageSchema
>;
export type RobinhoodStockTokenQuery = z.infer<
  typeof robinhoodStockTokenQuerySchema
>;
