import { describe, expect, it } from 'vitest';
import {
  approvedStockTokenTrackBPolicyId,
  createApprovedStockTokenTrackBPolicy
} from './approved-stock-token-track-b.js';

describe('approved Stock Token/USDG Track B policy factory', () => {
  it('binds one exact Stock Token while preserving the shared router limits', () => {
    const first = createApprovedStockTokenTrackBPolicy({
      assetId: `0x${'1'.repeat(64)}`,
      assetContract: `0x${'2'.repeat(40)}`
    });
    const second = createApprovedStockTokenTrackBPolicy({
      assetId: `0x${'3'.repeat(64)}`,
      assetContract: `0x${'4'.repeat(40)}`
    });

    expect(first).toMatchObject({
      policyId: approvedStockTokenTrackBPolicyId,
      assetId: `0x${'1'.repeat(64)}`,
      assetContract: `0x${'2'.repeat(40)}`,
      tokenIn: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      tokenOut: `0x${'2'.repeat(40)}`,
      approvedVenues: [
        {
          venueId: 'venue:uniswap:v3',
          adapterId: 'adapter:uniswap:v3:direct',
          router: '0xCaf681a66D020601342297493863E78C959E5cb2'
        }
      ]
    });
    expect(first).not.toHaveProperty('maximumPriceImpactBps');
    expect(second.policyId).toBe(first.policyId);
    expect(second.policyVersion).toBe(first.policyVersion);
    expect(second.assetId).not.toBe(first.assetId);
    expect(second.tokenOut).not.toBe(first.tokenOut);
  });
});
