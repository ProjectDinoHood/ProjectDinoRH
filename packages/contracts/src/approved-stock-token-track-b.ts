import { getAddress, isAddress } from 'viem';
import { z } from 'zod';
import {
  trackBRouterPolicySchema,
  type TrackBRouterPolicy
} from './track-b-router.js';

const assetIdSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const addressSchema = z
  .string()
  .refine((value) => isAddress(value, { strict: false }))
  .transform((value) => getAddress(value));

export const approvedStockTokenTrackBPolicyId =
  'policy:track-b:stock-token-usdg:1' as const;
export const approvedStockTokenDefaultSlippageBps = 50 as const;
export const approvedStockTokenUsdG =
  '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168' as const;

export function createApprovedStockTokenTrackBPolicy(input: {
  assetId: string;
  assetContract: string;
}): TrackBRouterPolicy {
  const assetId = assetIdSchema.parse(input.assetId);
  const assetContract = addressSchema.parse(input.assetContract);
  return trackBRouterPolicySchema.parse({
    policyId: approvedStockTokenTrackBPolicyId,
    policyVersion: '1.0.0',
    assetId,
    assetContract,
    tokenIn: approvedStockTokenUsdG,
    tokenOut: assetContract,
    minimumInput: '1000000',
    maximumInput: '10000000000',
    minimumSlippageBps: 1,
    maximumSlippageBps: 100,
    minimumDeadlineSeconds: 60,
    maximumDeadlineSeconds: 1800,
    eligibilityTtlSeconds: 600,
    quoteTtlSeconds: 30,
    allowanceTtlSeconds: 30,
    planTtlSeconds: 120,
    planStatusTtlSeconds: 900,
    retentionSeconds: 3600,
    gasFreshnessSeconds: 30,
    eligibilityRateLimitPerMinute: 10,
    planStatusRateLimitPerMinute: 30,
    sessionCookieSameSite: 'strict',
    sessionCookieSecure: true,
    csrfProtection: 'origin_and_session',
    refreshScope: 'same_browser_session',
    crossTabAccess: false,
    approvedVenues: [
      {
        venueId: 'venue:uniswap:v3',
        adapterId: 'adapter:uniswap:v3:direct',
        router: '0xCaf681a66D020601342297493863E78C959E5cb2',
        spender: '0xCaf681a66D020601342297493863E78C959E5cb2',
        swapSelector: '0x5ae401dc'
      }
    ],
    schemaVersion: '1.0.0'
  });
}
