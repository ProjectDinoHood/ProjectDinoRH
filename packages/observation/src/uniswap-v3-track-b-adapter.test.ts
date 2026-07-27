import { encodeFunctionData } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { TrackBQuoteRequest } from '@project-dino/contracts';
import {
  createUniswapV3TrackBQuoteAdapter,
  createUniswapV3TrackBSwapCodec,
  type UniswapV3TrackBConfig,
  type UniswapV3TrackBReader
} from './uniswap-v3-track-b-adapter.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;

const config: UniswapV3TrackBConfig = {
  venueId: 'venue:uniswap:v3',
  adapterId: 'adapter:uniswap:v3:direct',
  chainId: 4663,
  factory: address('1'),
  factoryCodeHash: bytes32('1'),
  quoter: address('2'),
  quoterCodeHash: bytes32('2'),
  router: address('3'),
  routerCodeHash: bytes32('3'),
  pool: address('4'),
  poolCodeHash: bytes32('4'),
  stockToken: address('5'),
  stockTokenCodeHash: bytes32('5'),
  usdG: address('6'),
  usdGCodeHash: bytes32('6'),
  fee: 3000,
  minimumLiquidity: '1000000',
  maximumPriceImpactBps: 300
};

const request: TrackBQuoteRequest = {
  eligibilityId: bytes32('a'),
  wallet: address('7'),
  chainId: 4663,
  action: 'swap',
  assetId: 'asset:aapl',
  assetContract: config.stockToken,
  tokenIn: config.usdG,
  tokenOut: config.stockToken,
  exactInput: '1000000',
  slippageBps: 100,
  requestedAt: '2026-07-22T04:00:00.000Z',
  deadline: '2026-07-22T04:10:00.000Z',
  policyId: 'policy:mainnet:aapl',
  policyVersion: '1.0.0',
  schemaVersion: '1.0.0'
};

const context = {
  requestFingerprint: bytes32('f'),
  comparisonReferenceBlock: '16097708',
  comparisonObservedAt: '2026-07-22T04:00:01.000Z',
  comparisonExpiresAt: '2026-07-22T04:00:31.000Z'
} as const;

function reader(
  overrides: Partial<Awaited<ReturnType<UniswapV3TrackBReader['quote']>>> = {}
): UniswapV3TrackBReader & {
  quote: ReturnType<typeof vi.fn<UniswapV3TrackBReader['quote']>>;
} {
  return {
    quote: vi.fn(() =>
      Promise.resolve({
        chainId: 4663,
        referenceBlock: context.comparisonReferenceBlock,
        factoryCodeHash: config.factoryCodeHash,
        quoterCodeHash: config.quoterCodeHash,
        routerCodeHash: config.routerCodeHash,
        poolCodeHash: config.poolCodeHash,
        tokenInCodeHash: config.usdGCodeHash,
        tokenOutCodeHash: config.stockTokenCodeHash,
        resolvedPool: config.pool,
        amountOut: '2500000000000000',
        liquidity: '5000000',
        priceImpactBps: 25,
        ...overrides
      })
    )
  };
}

describe('direct Uniswap V3 Track B adapter', () => {
  it('returns a request-bound quote after validating every pinned binding', async () => {
    const chainReader = reader();
    const adapter = createUniswapV3TrackBQuoteAdapter(config, chainReader);

    const result = await adapter.quote(request, context);
    expect((result as { quoteId: unknown }).quoteId).toMatch(
      /^quote:uniswap:v3:/
    );
    expect(result).toEqual({
      status: 'available',
      venueId: config.venueId,
      requestFingerprint: context.requestFingerprint,
      quoteId: (result as { quoteId: string }).quoteId,
      adapterId: config.adapterId,
      router: config.router,
      spender: config.router,
      chainId: 4663,
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      exactInput: request.exactInput,
      expectedOutput: '2500000000000000',
      minimumOutput: '2475000000000000',
      venueFee: { assetContract: request.tokenIn, amount: '3000' },
      amountBasis: 'net_output_after_venue_fee',
      referenceBlock: context.comparisonReferenceBlock,
      observedAt: context.comparisonObservedAt,
      expiresAt: context.comparisonExpiresAt,
      schemaVersion: '1.0.0'
    });
    expect(chainReader.quote).toHaveBeenCalledWith({
      chainId: 4663,
      referenceBlock: context.comparisonReferenceBlock,
      factory: config.factory,
      quoter: config.quoter,
      router: config.router,
      pool: config.pool,
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      exactInput: request.exactInput,
      fee: config.fee
    });
  });

  it.each([
    ['wrong chain', { chainId: 1 }],
    ['wrong block', { referenceBlock: '16097709' }],
    ['wrong pool', { resolvedPool: address('8') }],
    ['wrong router code', { routerCodeHash: bytes32('9') }],
    ['wrong pool code', { poolCodeHash: bytes32('9') }],
    ['wrong token code', { tokenOutCodeHash: bytes32('9') }]
  ])('fails closed for %s', async (_description, overrides) => {
    const adapter = createUniswapV3TrackBQuoteAdapter(
      config,
      reader(overrides)
    );
    await expect(adapter.quote(request, context)).rejects.toThrow();
  });

  it('returns bounded insufficient-liquidity instead of an optimistic quote', async () => {
    const adapter = createUniswapV3TrackBQuoteAdapter(
      config,
      reader({ amountOut: '0' })
    );
    await expect(adapter.quote(request, context)).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'insufficient_liquidity',
      requestFingerprint: context.requestFingerprint
    });
  });

  it('fails closed below the liquidity floor or above maximum price impact', async () => {
    await expect(
      createUniswapV3TrackBQuoteAdapter(
        config,
        reader({ liquidity: '999999' })
      ).quote(request, context)
    ).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'insufficient_liquidity'
    });
    await expect(
      createUniswapV3TrackBQuoteAdapter(
        config,
        reader({ priceImpactBps: 301 })
      ).quote(request, context)
    ).resolves.toMatchObject({
      status: 'unavailable',
      reason: 'excessive_price_impact'
    });
  });

  it('rejects a request outside the exact configured Stock Token/USDG pair', async () => {
    const adapter = createUniswapV3TrackBQuoteAdapter(config, reader());
    await expect(
      adapter.quote({ ...request, tokenOut: address('9') }, context)
    ).rejects.toThrow();
  });

  it('canonically encodes and decodes one deadline-bound exactInputSingle call', () => {
    const codec = createUniswapV3TrackBSwapCodec(config);
    const arguments_ = {
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      exactInput: request.exactInput,
      minimumOutput: '2475000000000000',
      recipient: request.wallet,
      refundRecipient: request.wallet,
      deadline: request.deadline
    };
    const data = codec.encode(arguments_);

    expect(data.startsWith('0x5ae401dc')).toBe(true);
    expect(codec.decode(data)).toEqual(arguments_);
    expect(codec.encode(codec.decode(data))).toBe(data);
  });

  it('rejects extra multicall actions and redirected refund semantics', () => {
    const codec = createUniswapV3TrackBSwapCodec(config);
    const inner = codec.encode({
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      exactInput: request.exactInput,
      minimumOutput: '2475000000000000',
      recipient: request.wallet,
      refundRecipient: request.wallet,
      deadline: request.deadline
    });
    const extra = encodeFunctionData({
      abi: [
        {
          type: 'function',
          name: 'multicall',
          stateMutability: 'payable',
          inputs: [
            { name: 'deadline', type: 'uint256' },
            { name: 'data', type: 'bytes[]' }
          ],
          outputs: [{ name: 'results', type: 'bytes[]' }]
        }
      ] as const,
      functionName: 'multicall',
      args: [1784693400n, [inner, '0x12345678']]
    });

    expect(() => codec.decode(extra)).toThrow();
    expect(() =>
      codec.encode({
        tokenIn: request.tokenIn,
        tokenOut: request.tokenOut,
        exactInput: request.exactInput,
        minimumOutput: '2475000000000000',
        recipient: request.wallet,
        refundRecipient: address('8'),
        deadline: request.deadline
      })
    ).toThrow();
  });
});
