import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import type { RobinhoodStockTokenSourceAsset } from './robinhood-stock-token-source.js';

const addressSchema = z
  .string()
  .refine((value) => isAddress(value, { strict: false }))
  .transform((value) => getAddress(value));
const poolBindingSchema = z
  .object({
    assetId: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    chainId: z.literal(4663),
    stockToken: addressSchema,
    stockTokenCodeHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    stockTokenDecimals: z.number().int().min(0).max(255),
    usdG: addressSchema,
    usdGCodeHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    usdGDecimals: z.number().int().min(0).max(255),
    pool: addressSchema,
    poolCodeHash: z.string().regex(/^0x[a-fA-F0-9]{64}$/),
    fee: z.union([
      z.literal(100),
      z.literal(500),
      z.literal(3000),
      z.literal(10000)
    ]),
    minimumLiquidity: z.string().regex(/^[1-9][0-9]*$/),
    maximumPriceImpactBps: z.number().int().min(1).max(5000)
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.stockToken.toLowerCase() === value.usdG.toLowerCase() ||
      value.pool.toLowerCase() === value.stockToken.toLowerCase() ||
      value.pool.toLowerCase() === value.usdG.toLowerCase()
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Uniswap eligibility binding addresses conflict.'
      });
    }
  });

export type TrackBUniswapV3PoolBinding = Readonly<{
  assetId: string;
  chainId: 4663;
  stockToken: string;
  stockTokenCodeHash: string;
  stockTokenDecimals: number;
  usdG: string;
  usdGCodeHash: string;
  usdGDecimals: number;
  pool: string;
  poolCodeHash: string;
  fee: 100 | 500 | 3000 | 10000;
  minimumLiquidity: string;
  maximumPriceImpactBps: number;
}>;

export type TrackBMarketEligibilityCandidate = Readonly<
  RobinhoodStockTokenSourceAsset & {
    pool: Readonly<z.output<typeof poolBindingSchema>>;
  }
>;

export function deriveTrackBMarketEligibilityCandidates(
  robinhoodAssets: readonly Readonly<RobinhoodStockTokenSourceAsset>[],
  poolBindings: readonly Readonly<TrackBUniswapV3PoolBinding>[]
): readonly TrackBMarketEligibilityCandidate[] {
  const robinhoodContracts = new Set<string>();
  const robinhoodIds = new Set<string>();
  const robinhoodById = new Map<
    string,
    Readonly<RobinhoodStockTokenSourceAsset>
  >();
  for (const asset of robinhoodAssets) {
    const contract = asset.contractAddress.toLowerCase();
    if (
      robinhoodContracts.has(contract) ||
      robinhoodIds.has(asset.assetId.toLowerCase())
    ) {
      throw new Error(
        'Robinhood eligibility input contains a duplicate asset.'
      );
    }
    robinhoodContracts.add(contract);
    robinhoodIds.add(asset.assetId.toLowerCase());
    robinhoodById.set(asset.assetId.toLowerCase(), asset);
  }

  const bindings = poolBindings.map((binding) =>
    poolBindingSchema.parse(structuredClone(binding))
  );
  const bindingAssets = new Set<string>();
  const bindingPools = new Set<string>();
  const bindingTokens = new Set<string>();
  const byAsset = new Map<
    string,
    Readonly<z.output<typeof poolBindingSchema>>
  >();
  for (const binding of bindings) {
    const assetId = binding.assetId.toLowerCase();
    const pool = binding.pool.toLowerCase();
    const token = binding.stockToken.toLowerCase();
    if (
      bindingAssets.has(assetId) ||
      bindingPools.has(pool) ||
      bindingTokens.has(token)
    ) {
      throw new Error('Uniswap eligibility input contains a duplicate pool.');
    }
    const asset = robinhoodById.get(assetId);
    if (asset === undefined || asset.contractAddress.toLowerCase() !== token) {
      throw new Error(
        'Uniswap eligibility binding does not match an official asset.'
      );
    }
    bindingAssets.add(assetId);
    bindingPools.add(pool);
    bindingTokens.add(token);
    byAsset.set(assetId, Object.freeze(binding));
  }

  const result = robinhoodAssets.flatMap((asset) => {
    if (asset.status !== 'active' || asset.pendingMultiplier !== null) {
      return [];
    }
    const pool = byAsset.get(asset.assetId.toLowerCase());
    return pool === undefined ? [] : [Object.freeze({ ...asset, pool })];
  });
  result.sort((left, right) => left.assetId.localeCompare(right.assetId));
  return Object.freeze(result);
}
