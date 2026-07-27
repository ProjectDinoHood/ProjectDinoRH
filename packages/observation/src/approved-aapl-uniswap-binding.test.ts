import { describe, expect, it } from 'vitest';
import { approvedAaplTrackBPolicy } from '@project-dino/contracts';
import {
  approvedAaplUniswapV3Config,
  approvedAaplUniswapV3PoolBinding
} from './approved-aapl-uniswap-binding.js';
import { createUniswapV3TrackBSwapCodec } from './uniswap-v3-track-b-adapter.js';

describe('approved AAPL/USDG Uniswap V3 binding', () => {
  it('pins the approved pool, infrastructure code, and fail-closed risk limits', () => {
    expect(approvedAaplUniswapV3PoolBinding).toMatchObject({
      assetId:
        '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
      chainId: 4663,
      stockToken: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
      stockTokenDecimals: 18,
      usdG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
      usdGDecimals: 6,
      pool: '0x3714aa8105DE1f384481B425788Af413748C1837',
      fee: 10000,
      minimumLiquidity: '209512560165165',
      maximumPriceImpactBps: 100
    });
    expect(approvedAaplUniswapV3Config).toMatchObject({
      venueId: 'venue:uniswap:v3',
      adapterId: 'adapter:uniswap:v3:direct',
      factory: '0x1f7d7550B1b028f7571E69A784071F0205FD2EfA',
      quoter: '0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7',
      router: '0xCaf681a66D020601342297493863E78C959E5cb2'
    });
  });

  it('keeps the adapter and eligibility binding exactly aligned', () => {
    expect(approvedAaplUniswapV3Config).toMatchObject({
      pool: approvedAaplUniswapV3PoolBinding.pool,
      poolCodeHash: approvedAaplUniswapV3PoolBinding.poolCodeHash,
      stockToken: approvedAaplUniswapV3PoolBinding.stockToken,
      stockTokenCodeHash: approvedAaplUniswapV3PoolBinding.stockTokenCodeHash,
      usdG: approvedAaplUniswapV3PoolBinding.usdG,
      usdGCodeHash: approvedAaplUniswapV3PoolBinding.usdGCodeHash,
      fee: approvedAaplUniswapV3PoolBinding.fee,
      minimumLiquidity: approvedAaplUniswapV3PoolBinding.minimumLiquidity,
      maximumPriceImpactBps:
        approvedAaplUniswapV3PoolBinding.maximumPriceImpactBps
    });
  });

  it('constructs exact bounded calldata only for the approved existing router', () => {
    const venue = approvedAaplTrackBPolicy.approvedVenues[0];
    const codec = createUniswapV3TrackBSwapCodec(approvedAaplUniswapV3Config);
    const call = {
      tokenIn: approvedAaplTrackBPolicy.tokenIn,
      tokenOut: approvedAaplTrackBPolicy.tokenOut,
      exactInput: '1000000',
      minimumOutput: '1000000000000000',
      recipient: '0x0000000000000000000000000000000000000007',
      refundRecipient: '0x0000000000000000000000000000000000000007',
      deadline: '2026-07-22T18:30:00.000Z'
    } as const;

    const data = codec.encode(call);
    expect(codec.venueId).toBe(venue.venueId);
    expect(approvedAaplUniswapV3Config.router).toBe(venue.router);
    expect(data.startsWith(venue.swapSelector)).toBe(true);
    expect(codec.decode(data)).toEqual(call);
  });
});
