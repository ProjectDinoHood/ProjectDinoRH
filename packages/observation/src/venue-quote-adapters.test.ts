import { describe, expect, it, vi } from 'vitest';
import {
  collectTrackBVenueQuoteComparison,
  type TrackBVenueQuoteContext,
  type TrackBVenueQuoteAdapterPort
} from './venue-quote-adapters.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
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
      venueId: 'venue:uniswap:v3',
      adapterId: 'adapter:uniswap:v3',
      router: address('3'),
      spender: address('3'),
      swapSelector: '0x5ae401dc'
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
const context = {
  comparisonReferenceBlock: '100',
  comparisonObservedAt: '2026-07-21T17:00:01.000Z',
  comparisonExpiresAt: '2026-07-21T17:00:31.000Z'
} as const;
const collectedAt = new Date(context.comparisonObservedAt);

function candidate(overrides: Record<string, unknown> = {}) {
  const venue = policy.approvedVenues[0];
  return {
    status: 'available',
    venueId: venue.venueId,
    requestFingerprint: bytes32('f'),
    quoteId: 'quote:uniswap:v3:synthetic',
    adapterId: venue.adapterId,
    router: venue.router,
    spender: venue.spender,
    chainId: 46630,
    tokenIn: policy.tokenIn,
    tokenOut: policy.tokenOut,
    exactInput: request.exactInput,
    expectedOutput: '2500',
    minimumOutput: '2475',
    venueFee: { assetContract: policy.tokenIn, amount: '5' },
    amountBasis: 'net_output_after_venue_fee',
    referenceBlock: context.comparisonReferenceBlock,
    observedAt: context.comparisonObservedAt,
    expiresAt: context.comparisonExpiresAt,
    schemaVersion: '1.0.0',
    ...overrides
  };
}

function adapter(result: unknown): TrackBVenueQuoteAdapterPort {
  const venue = policy.approvedVenues[0];
  return {
    venueId: venue.venueId,
    adapterId: venue.adapterId,
    quote: vi.fn((_request, submittedContext: TrackBVenueQuoteContext) =>
      Promise.resolve().then(() => {
        if (typeof result === 'function') return (result as () => unknown)();
        return {
          ...(result as Record<string, unknown>),
          requestFingerprint: submittedContext.requestFingerprint
        };
      })
    )
  };
}

function input() {
  return {
    environment: 'testnet',
    policy,
    request,
    ...context,
    schemaVersion: '1.0.0'
  } as const;
}

describe('Track B Uniswap quote adapter collection', () => {
  it('calls exactly one injected Uniswap adapter with the common context', async () => {
    const uniswap = adapter(candidate());
    const result = await collectTrackBVenueQuoteComparison(
      input(),
      [uniswap],
      collectedAt
    );

    expect(uniswap.quote).toHaveBeenCalledOnce();
    expect(uniswap.quote).toHaveBeenCalledWith(
      expect.objectContaining({ exactInput: '1000' }),
      expect.objectContaining({ ...context })
    );
    expect(result.quotes).toHaveLength(1);
    expect(result.quotes[0]).toMatchObject({
      status: 'available',
      venueId: policy.approvedVenues[0].venueId
    });
  });

  it.each([
    ['exception', () => adapter(() => Promise.reject(new Error('private')))],
    ['invalid response', () => adapter(candidate({ rawProviderPayload: '{}' }))]
  ])('fails closed for an adapter %s', async (_name, build) => {
    const result = await collectTrackBVenueQuoteComparison(
      input(),
      [build()],
      collectedAt
    );
    expect(result.quotes[0]).toMatchObject({ status: 'unavailable' });
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('rejects missing, extra, or policy-mismatched adapters before calls', async () => {
    const uniswap = adapter(candidate());
    await expect(
      collectTrackBVenueQuoteComparison(input(), [] as never, collectedAt)
    ).rejects.toThrow('Exactly one');
    await expect(
      collectTrackBVenueQuoteComparison(
        input(),
        [uniswap, uniswap] as never,
        collectedAt
      )
    ).rejects.toThrow('Exactly one');
    const wrong = { ...uniswap, adapterId: 'adapter:not-approved' };
    await expect(
      collectTrackBVenueQuoteComparison(input(), [wrong], collectedAt)
    ).rejects.toThrow('policy venue');
    expect(uniswap.quote).not.toHaveBeenCalled();
  });

  it('rejects hostile input before calling Uniswap', async () => {
    const uniswap = adapter(candidate());
    await expect(
      collectTrackBVenueQuoteComparison(
        { ...input(), selectedVenueId: policy.approvedVenues[0].venueId },
        [uniswap],
        collectedAt
      )
    ).rejects.toThrow();
    await expect(
      collectTrackBVenueQuoteComparison(
        new Proxy(input(), {}),
        [uniswap],
        collectedAt
      )
    ).rejects.toThrow();
    expect(uniswap.quote).not.toHaveBeenCalled();
  });

  it('maps a never-settling Uniswap call to a bounded timeout', async () => {
    vi.useFakeTimers();
    try {
      const venue = policy.approvedVenues[0];
      const hung: TrackBVenueQuoteAdapterPort = {
        venueId: venue.venueId,
        adapterId: venue.adapterId,
        quote: vi.fn(() => new Promise(() => undefined))
      };
      const pending = collectTrackBVenueQuoteComparison(
        input(),
        [hung],
        new Date(context.comparisonObservedAt)
      );
      await vi.advanceTimersByTimeAsync(30_000);
      await expect(pending).resolves.toMatchObject({
        quotes: [{ status: 'unavailable', reason: 'timeout' }]
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
