import { toFunctionSelector } from 'viem';
import { describe, expect, it } from 'vitest';
import { createTrackBRouterSchemas } from './track-b-router.js';
import { buildTrackBVenueQuoteComparison } from './venue-quotes.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;

const selector = toFunctionSelector(
  'swapExactInput(address,address,uint256,uint256,address,address,uint256)'
);
const policy = {
  policyId: 'policy:synthetic-track-b:1',
  policyVersion: '1.0.0',
  assetId: 'asset:synthetic-stock:1',
  assetContract: address('1'),
  tokenIn: address('2'),
  tokenOut: address('1'),
  minimumInput: '10',
  maximumInput: '1000000',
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
      venueId: 'venue:synthetic:a',
      adapterId: 'adapter:synthetic:a',
      router: address('3'),
      spender: address('4'),
      swapSelector: selector
    }
  ],
  schemaVersion: '1.0.0'
} as const;

const request = {
  eligibilityId: bytes32('a'),
  wallet: address('7'),
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  slippageBps: 100,
  requestedAt: '2026-07-21T17:00:00.000Z',
  deadline: '2026-07-21T17:10:00.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
} as const;

const schemas = createTrackBRouterSchemas('testnet', policy);
const requestFingerprint = schemas.hashQuoteRequest(request);
const comparison = {
  comparisonReferenceBlock: '100',
  comparisonObservedAt: '2026-07-21T17:00:01.000Z',
  comparisonExpiresAt: '2026-07-21T17:00:31.000Z'
} as const;

const available = (index: 0, expectedOutput: string) => ({
  status: 'available' as const,
  venueId: policy.approvedVenues[index].venueId,
  requestFingerprint,
  quoteId: 'quote:synthetic:uniswap',
  adapterId: policy.approvedVenues[index].adapterId,
  router: policy.approvedVenues[index].router,
  spender: policy.approvedVenues[index].spender,
  chainId: 46630,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: request.exactInput,
  expectedOutput,
  minimumOutput: (
    (BigInt(expectedOutput) * BigInt(10_000 - request.slippageBps)) /
    10_000n
  ).toString(),
  venueFee: { assetContract: policy.tokenIn, amount: '5' },
  amountBasis: 'net_output_after_venue_fee' as const,
  referenceBlock: comparison.comparisonReferenceBlock,
  observedAt: comparison.comparisonObservedAt,
  expiresAt: comparison.comparisonExpiresAt,
  schemaVersion: '1.0.0' as const
});

const unavailable = (index: 0) => ({
  status: 'unavailable' as const,
  venueId: policy.approvedVenues[index].venueId,
  requestFingerprint,
  chainId: 46630,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: request.exactInput,
  reason: 'insufficient_liquidity' as const,
  referenceBlock: comparison.comparisonReferenceBlock,
  observedAt: comparison.comparisonObservedAt,
  expiresAt: comparison.comparisonExpiresAt,
  schemaVersion: '1.0.0' as const
});

function buildInput(quotes: unknown = [available(0, '2500')]) {
  return {
    environment: 'testnet',
    policy,
    request,
    ...comparison,
    quotes,
    schemaVersion: '1.0.0'
  } as const;
}

describe('Track B Uniswap quote result', () => {
  it('returns exactly one policy-bound quote without ranking fields', () => {
    const result = buildTrackBVenueQuoteComparison(buildInput());

    expect(result.quotes.map((quote) => quote.venueId)).toEqual([
      policy.approvedVenues[0].venueId
    ]);
    expect(result.quotes.map((quote) => quote.status)).toEqual(['available']);
    expect(Reflect.ownKeys(result)).not.toContain('bestVenueId');
    expect(Reflect.ownKeys(result)).not.toContain('rankedQuotes');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.quotes)).toBe(true);
  });

  it('preserves honest bounded Uniswap unavailability', () => {
    const result = buildTrackBVenueQuoteComparison(
      buildInput([unavailable(0)])
    );
    expect(result.quotes[0]).toMatchObject({
      status: 'unavailable',
      reason: 'insufficient_liquidity'
    });
  });

  it('detaches caller data before returning a comparison', () => {
    const input = structuredClone(buildInput([available(0, '2500')]));
    const result = buildTrackBVenueQuoteComparison(input);
    (
      input as { quotes: Array<{ expectedOutput: string }> }
    ).quotes[0]!.expectedOutput = '999999';
    expect(result.quotes[0]).toMatchObject({ expectedOutput: '2500' });
  });

  it('rejects duplicate, missing, extra, and unknown-field quote slots', () => {
    for (const quotes of [
      [],
      [available(0, '2500'), available(0, '2500')],
      [{ ...available(0, '2500'), rawProviderPayload: '{}' }]
    ]) {
      expect(() =>
        buildTrackBVenueQuoteComparison(buildInput(quotes))
      ).toThrow();
    }
  });

  it('rejects mismatched requests, common blocks, freshness, and economics', () => {
    for (const mutation of [
      {
        quotes: [{ ...available(0, '2500'), exactInput: '1001' }]
      },
      {
        quotes: [{ ...available(0, '2500'), referenceBlock: '101' }]
      },
      {
        quotes: [{ ...available(0, '2500'), minimumOutput: '2499' }]
      },
      {
        quotes: [{ ...available(0, '2500'), requestFingerprint: bytes32('b') }]
      },
      { comparisonObservedAt: '2026-07-21T16:59:59.000Z' },
      { comparisonExpiresAt: '2026-07-21T17:00:32.000Z' }
    ]) {
      expect(() =>
        buildTrackBVenueQuoteComparison({ ...buildInput(), ...mutation })
      ).toThrow();
    }
  });

  it('rejects accessors, proxies, cycles, and user-choice fields', () => {
    let reads = 0;
    const accessor = { ...buildInput() } as Record<string, unknown>;
    Object.defineProperty(accessor, 'quotes', {
      enumerable: true,
      get() {
        reads += 1;
        return [available(0, '2500')];
      }
    });
    expect(() => buildTrackBVenueQuoteComparison(accessor)).toThrow();
    expect(reads).toBe(0);
    expect(() =>
      buildTrackBVenueQuoteComparison(new Proxy(buildInput(), {}))
    ).toThrow();
    const cyclic = structuredClone(buildInput()) as Record<string, unknown>;
    cyclic.self = cyclic;
    expect(() => buildTrackBVenueQuoteComparison(cyclic)).toThrow();
    expect(() =>
      buildTrackBVenueQuoteComparison({
        ...buildInput(),
        selectedVenueId: policy.approvedVenues[0].venueId
      })
    ).toThrow();
  });
});
