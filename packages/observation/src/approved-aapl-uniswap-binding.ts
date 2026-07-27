import type { TrackBUniswapV3PoolBinding } from './track-b-market-eligibility.js';
import type { UniswapV3TrackBConfig } from './uniswap-v3-track-b-adapter.js';

export const approvedAaplUniswapV3PoolBinding = Object.freeze({
  assetId: '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
  chainId: 4663,
  stockToken: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9',
  stockTokenCodeHash:
    '0x6c1fdd40002dcb440c7fff6a84171404d279ccb057803b65826f7546acd65630',
  stockTokenDecimals: 18,
  usdG: '0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168',
  usdGCodeHash:
    '0x864cc9ad53b338b82da1f7cab85ab0b3d5c8861acb422b6fec63cf36234f36a6',
  usdGDecimals: 6,
  pool: '0x3714aa8105DE1f384481B425788Af413748C1837',
  poolCodeHash:
    '0xbfd87c8d0cefba96b4a4d135805e36ff724f39ca44e40e6342c5c801e47d83c7',
  fee: 10000,
  minimumLiquidity: '209512560165165',
  maximumPriceImpactBps: 100
} as const satisfies TrackBUniswapV3PoolBinding);

export const approvedAaplUniswapV3Config = Object.freeze({
  venueId: 'venue:uniswap:v3',
  adapterId: 'adapter:uniswap:v3:direct',
  chainId: 4663,
  factory: '0x1f7d7550B1b028f7571E69A784071F0205FD2EfA',
  factoryCodeHash:
    '0xec72b1abd1f2faee020cfea9c646bd8994f9fb389054f6e574f103a895091739',
  quoter: '0x33e885eD0Ec9bF04EcfB19341582aADCb4c8A9E7',
  quoterCodeHash:
    '0x3db0868d945e9304c9bc6a8b2181948109ea617647142f3c4083e14393496a28',
  router: '0xCaf681a66D020601342297493863E78C959E5cb2',
  routerCodeHash:
    '0x6f36c378e272c6324c48f045182bcb54bd8ad654cf9ebd42e8893d52c4cb25dc',
  pool: approvedAaplUniswapV3PoolBinding.pool,
  poolCodeHash: approvedAaplUniswapV3PoolBinding.poolCodeHash,
  stockToken: approvedAaplUniswapV3PoolBinding.stockToken,
  stockTokenCodeHash: approvedAaplUniswapV3PoolBinding.stockTokenCodeHash,
  usdG: approvedAaplUniswapV3PoolBinding.usdG,
  usdGCodeHash: approvedAaplUniswapV3PoolBinding.usdGCodeHash,
  fee: approvedAaplUniswapV3PoolBinding.fee,
  minimumLiquidity: approvedAaplUniswapV3PoolBinding.minimumLiquidity,
  maximumPriceImpactBps: approvedAaplUniswapV3PoolBinding.maximumPriceImpactBps
} as const satisfies UniswapV3TrackBConfig);
