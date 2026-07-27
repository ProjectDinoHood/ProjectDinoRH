import {
  createTrackBRouterSchemas,
  type TrackBQuoteRequest,
  type TrackBRouterPolicy
} from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createUniswapV3LiveQuoteRegistryService,
  createUniswapV3LiveQuoteService
} from './uniswap-v3-live-quote-service.js';
import type { TrackBVenueQuoteContext } from './venue-quote-adapters.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const policy = {
  policyId: 'policy:uniswap-v3:aapl',
  policyVersion: '1.0.0',
  assetId: 'asset:aapl',
  assetContract: address('1'),
  tokenIn: address('2'),
  tokenOut: address('1'),
  minimumInput: '1',
  maximumInput: '1000000000000',
  minimumSlippageBps: 1,
  maximumSlippageBps: 500,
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
      router: address('3'),
      spender: address('3'),
      swapSelector: '0x5ae401dc'
    }
  ],
  schemaVersion: '1.0.0'
} satisfies TrackBRouterPolicy;
const schemas = createTrackBRouterSchemas('mainnet', policy);
const request = schemas.quoteRequestSchema.parse({
  eligibilityId: bytes32('a'),
  wallet: address('7'),
  chainId: 4663,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000000',
  slippageBps: 100,
  requestedAt: '2026-07-22T18:00:00.000Z',
  deadline: '2026-07-22T18:10:00.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});

describe('Uniswap V3 live quote service', () => {
  it('binds one adapter quote to the trusted common reference block', async () => {
    const adapter = {
      venueId: policy.approvedVenues[0].venueId,
      adapterId: policy.approvedVenues[0].adapterId,
      quote: vi.fn(
        (submitted: TrackBQuoteRequest, context: TrackBVenueQuoteContext) =>
          Promise.resolve({
            status: 'available',
            venueId: policy.approvedVenues[0].venueId,
            requestFingerprint: context.requestFingerprint,
            quoteId: 'quote:uniswap:v3:aapl',
            adapterId: policy.approvedVenues[0].adapterId,
            router: policy.approvedVenues[0].router,
            spender: policy.approvedVenues[0].spender,
            chainId: 4663,
            tokenIn: submitted.tokenIn,
            tokenOut: submitted.tokenOut,
            exactInput: submitted.exactInput,
            expectedOutput: '2500000',
            minimumOutput: '2475000',
            venueFee: { assetContract: submitted.tokenIn, amount: '3000' },
            amountBasis: 'net_output_after_venue_fee',
            referenceBlock: context.comparisonReferenceBlock,
            observedAt: context.comparisonObservedAt,
            expiresAt: context.comparisonExpiresAt,
            schemaVersion: '1.0.0'
          })
      )
    };
    const referenceBlocks = {
      read: vi.fn(() => Promise.resolve({ blockNumber: '16097708' }))
    };
    const service = createUniswapV3LiveQuoteService({
      policy,
      adapter,
      referenceBlocks,
      clock: () => new Date('2026-07-22T18:00:01.000Z')
    });

    await expect(service.quote(request)).resolves.toMatchObject({
      comparisonReferenceBlock: '16097708',
      quotes: [{ status: 'available', venueId: 'venue:uniswap:v3' }]
    });
    expect(referenceBlocks.read).toHaveBeenCalledOnce();
    expect(adapter.quote).toHaveBeenCalledOnce();
  });

  it('fails closed for an invalid reference block or non-Uniswap adapter', () => {
    const adapter = {
      venueId: 'venue:rialto',
      adapterId: 'adapter:rialto',
      quote: vi.fn(() => Promise.reject(new Error('not used')))
    };
    expect(() =>
      createUniswapV3LiveQuoteService({
        policy,
        adapter,
        referenceBlocks: { read: () => Promise.resolve({ blockNumber: '0' }) }
      })
    ).toThrow();
  });

  it('routes each approved asset to its exact policy and adapter', async () => {
    const secondPolicy = {
      ...policy,
      assetId: 'asset:nvda',
      assetContract: address('4'),
      tokenOut: address('4')
    } satisfies TrackBRouterPolicy;
    const secondSchemas = createTrackBRouterSchemas('mainnet', secondPolicy);
    const secondRequest = secondSchemas.quoteRequestSchema.parse({
      ...request,
      assetId: secondPolicy.assetId,
      assetContract: secondPolicy.assetContract,
      tokenOut: secondPolicy.tokenOut
    });
    const firstAdapter = {
      venueId: policy.approvedVenues[0].venueId,
      adapterId: policy.approvedVenues[0].adapterId,
      quote: vi.fn(() => Promise.reject(new Error('wrong adapter')))
    };
    const secondAdapter = {
      venueId: secondPolicy.approvedVenues[0].venueId,
      adapterId: secondPolicy.approvedVenues[0].adapterId,
      quote: vi.fn(
        (submitted: TrackBQuoteRequest, context: TrackBVenueQuoteContext) =>
          Promise.resolve({
            status: 'available' as const,
            venueId: secondPolicy.approvedVenues[0].venueId,
            requestFingerprint: context.requestFingerprint,
            quoteId: 'quote:uniswap:v3:nvda',
            adapterId: secondPolicy.approvedVenues[0].adapterId,
            router: secondPolicy.approvedVenues[0].router,
            spender: secondPolicy.approvedVenues[0].spender,
            chainId: 4663 as const,
            tokenIn: submitted.tokenIn,
            tokenOut: submitted.tokenOut,
            exactInput: submitted.exactInput,
            expectedOutput: '2500000',
            minimumOutput: '2475000',
            venueFee: { assetContract: submitted.tokenIn, amount: '3000' },
            amountBasis: 'net_output_after_venue_fee' as const,
            referenceBlock: context.comparisonReferenceBlock,
            observedAt: context.comparisonObservedAt,
            expiresAt: context.comparisonExpiresAt,
            schemaVersion: '1.0.0' as const
          })
      )
    };
    const service = createUniswapV3LiveQuoteRegistryService({
      markets: [
        { policy, adapter: firstAdapter },
        { policy: secondPolicy, adapter: secondAdapter }
      ],
      referenceBlocks: {
        read: () => Promise.resolve({ blockNumber: '16097708' })
      },
      clock: () => new Date('2026-07-22T18:00:01.000Z')
    });

    await expect(service.quote(secondRequest)).resolves.toMatchObject({
      quotes: [{ quoteId: 'quote:uniswap:v3:nvda' }]
    });
    expect(secondAdapter.quote).toHaveBeenCalledOnce();
    expect(firstAdapter.quote).not.toHaveBeenCalled();
    await expect(
      service.quote({ ...secondRequest, assetId: 'asset:unknown' })
    ).rejects.toThrow('not approved');
  });
});
