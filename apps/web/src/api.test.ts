import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  prepareTrackBSwapTransactionPlan,
  type TrackBDexCalldataCodec
} from '@project-dino/contracts';
import {
  ApiClientError,
  AssetNotFoundError,
  createActionPreflightClient,
  createDirectoryClient,
  createEconomicFlowClient,
  createEconomicPlanClient,
  createIntelligenceClient,
  createRobinhoodStockTokenClient,
  createUniswapAnalyticsClient,
  createUniswapPermissionClient,
  getAsset,
  getDocuments,
  getOpenAlerts,
  getReceipt,
  NetworkNotConfiguredError,
  ReceiptNotFoundError
} from './api.js';

const address = (digit: string) => `0x${digit.repeat(40)}` as const;
const bytes32 = (digit: string) => `0x${digit.repeat(64)}` as const;

describe('Robinhood official Stock Token client', () => {
  it('requests and validates a searchable live-feed page', async () => {
    const page = {
      items: [
        {
          assetId: bytes32('1'),
          chainId: 4663,
          contractAddress: address('2'),
          name: 'Apple • Robinhood Token',
          symbol: 'AAPL',
          currentMultiplier: '1.000000000000000000',
          pendingMultiplier: null,
          logoUrl: 'https://cdn.robinhood.com/aapl.png',
          status: 'active',
          tradingCapabilities: null,
          source: 'robinhood_official_feed'
        }
      ],
      total: 96,
      nextAfterAssetId: null,
      asOf: '2026-07-22T12:00:00.000Z',
      sourceUrl: 'https://api.robinhood.com/rhj/assets',
      schemaVersion: '1.0.0'
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createRobinhoodStockTokenClient({ fetch: fetchMock });

    await expect(
      client.list({ query: 'AAPL', status: 'active', limit: 24 })
    ).resolves.toEqual(page);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/robinhood/stock-tokens?limit=24&status=active&query=AAPL',
      { headers: { accept: 'application/json' } }
    );
  });
});

describe('DINO Intelligence client', () => {
  it('submits a bounded token research conversation', async () => {
    const response = {
      answer: 'Observed facts\nApple filed its latest annual report.',
      citations: [
        {
          title: 'Apple investor relations',
          url: 'https://investor.apple.com/'
        }
      ],
      asset: {
        assetId: bytes32('1'),
        chainId: 4663,
        contractAddress: address('2'),
        name: 'Apple • Robinhood Token',
        symbol: 'AAPL',
        status: 'active',
        source: 'robinhood_official_feed',
        asOf: '2026-07-27T12:00:00.000Z'
      },
      generatedAt: '2026-07-27T12:00:01.000Z',
      disclaimer: 'Research support only. Not financial advice.'
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createIntelligenceClient({ fetch: fetchMock });
    const request = {
      assetId: bytes32('1'),
      locale: 'en' as const,
      messages: [{ role: 'user' as const, content: 'What changed recently?' }]
    };

    await expect(client.analyze(request)).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith('/api/intelligence/analyze', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json'
      },
      body: JSON.stringify(request)
    });
  });
});

describe('Uniswap analytics client', () => {
  it('requests and validates one approved-pool history window', async () => {
    const response = {
      assetId: bytes32('1'),
      chainId: 4663,
      symbol: 'AAPL',
      poolAddress: address('2'),
      stockTokenAddress: address('3'),
      usdGAddress: address('4'),
      feeTier: 10_000,
      indexedBlock: 21_000_000,
      indexedBlockHash: bytes32('5'),
      current: {
        stockTokenPriceUsdG: '200.25',
        activeLiquidityRaw: '1234',
        stockTokenLocked: '10',
        usdGLocked: '2002.5',
        cumulativeStockTokenVolume: '100',
        cumulativeUsdGVolume: '20025',
        transactionCount: 42
      },
      daily: [],
      asOf: '2026-07-27T12:00:00.000Z',
      source: 'uniswap_v3_subgraph',
      hasIndexingErrors: false,
      schemaVersion: '1.0.0'
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createUniswapAnalyticsClient({ fetch: fetchMock });

    await expect(client.get(response.assetId, 30)).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith(
      `/api/robinhood/stock-tokens/${response.assetId}/analytics?days=30`,
      { headers: { accept: 'application/json' } }
    );
  });
});

describe('Uniswap permission client', () => {
  it('checks the connected wallet before a token trade', async () => {
    const request = {
      walletAddress: address('1'),
      tokens: [address('2')],
      chainId: 4663
    };
    const response = {
      requestId: 'e63f1e1e-b9e9-411a-bcc8-ff18ce4e77cf',
      results: [{ token: request.tokens[0], isPermissioned: false }]
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createUniswapPermissionClient({ fetch: fetchMock });

    await expect(client.check(request)).resolves.toEqual(response);
    expect(fetchMock).toHaveBeenCalledWith('/api/uniswap/permissions', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json'
      },
      body: JSON.stringify(request)
    });
  });
});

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
      swapSelector: '0x12345678'
    }
  ],
  schemaVersion: '1.0.0'
} as const;

const preflightSchemas = createTrackBActionPreflightSchemas('testnet', policy);
const routerSchemas = createTrackBRouterSchemas('testnet', policy);
const eligibilityStatus = routerSchemas.eligibilityStatusSchema.parse({
  status: 'eligible',
  eligibilityId: bytes32('a'),
  wallet: address('7'),
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  providerId: 'provider:synthetic:eligibility',
  verifiedAt: '2026-07-21T11:59:59.000Z',
  expiresAt: '2026-07-21T12:09:59.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
if (eligibilityStatus.status !== 'eligible') {
  throw new Error('Eligible fixture did not parse as eligible.');
}
const quoteRequest = routerSchemas.quoteRequestSchema.parse({
  eligibilityId: eligibilityStatus.eligibilityId,
  wallet: address('7'),
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  slippageBps: 100,
  requestedAt: '2026-07-21T12:00:00.000Z',
  deadline: '2026-07-21T12:10:00.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const requestFingerprint = routerSchemas.hashQuoteRequest(quoteRequest);
const quoteResult = routerSchemas
  .quoteResultForRequestSchema(quoteRequest)
  .parse({
    requestFingerprint,
    slippageBps: 100,
    comparisonReferenceBlock: '100',
    comparisonObservedAt: '2026-07-21T12:00:01.000Z',
    comparisonExpiresAt: '2026-07-21T12:00:31.000Z',
    quotes: policy.approvedVenues.map((venue, index) => ({
      status: 'available' as const,
      venueId: venue.venueId,
      requestFingerprint,
      quoteId: `quote:synthetic:${index === 0 ? 'a' : 'b'}`,
      adapterId: venue.adapterId,
      router: venue.router,
      spender: venue.spender,
      chainId: 46630 as const,
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: '1000',
      expectedOutput: index === 0 ? '2500' : '2480',
      minimumOutput: index === 0 ? '2475' : '2455',
      venueFee: { assetContract: policy.tokenIn, amount: '5' },
      amountBasis: 'net_output_after_venue_fee' as const,
      referenceBlock: '100',
      observedAt: '2026-07-21T12:00:01.000Z',
      expiresAt: '2026-07-21T12:00:31.000Z',
      schemaVersion: '1.0.0' as const
    })),
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0'
  });
const selection = routerSchemas
  .quoteSelectionForResultSchema(quoteRequest, quoteResult)
  .parse({
    selectionId: bytes32('d'),
    requestFingerprint,
    venueId: policy.approvedVenues[0].venueId,
    quoteId: 'quote:synthetic:a',
    selectedAt: '2026-07-21T12:00:02.000Z',
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0'
  });
const economicPreflightRequest = preflightSchemas.requestSchema.parse({
  actionId: bytes32('e'),
  wallet: quoteRequest.wallet,
  chainId: quoteRequest.chainId,
  action: 'swap',
  assetId: quoteRequest.assetId,
  tokenIn: quoteRequest.tokenIn,
  exactInput: quoteRequest.exactInput,
  requestFingerprint,
  selectionId: selection.selectionId,
  venueId: selection.venueId,
  quoteId: selection.quoteId,
  slippageBps: quoteRequest.slippageBps,
  minimumOutput: '2475',
  deadline: quoteRequest.deadline,
  referenceBlockNumber: '100',
  referenceBlockHash: bytes32('b'),
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const economicPreflightResult = preflightSchemas
  .responseForRequestSchema(economicPreflightRequest)
  .parse({
    status: 'available',
    ...economicPreflightRequest,
    obligations: [
      {
        obligationId: 'obligation:input-token',
        assetId: policy.assetId,
        token: policy.tokenIn,
        amount: '1000',
        balanceKind: 'public_spendable',
        feeMode: 'not_applicable',
        schemaVersion: '1.0.0'
      }
    ],
    observations: [
      {
        wallet: quoteRequest.wallet,
        chainId: quoteRequest.chainId,
        token: policy.tokenIn,
        spendableBalance: '2000',
        blockNumber: '100',
        blockHash: bytes32('b'),
        source: 'public_rpc',
        observedAt: '2026-07-21T12:00:01.000Z',
        expiresAt: '2026-07-21T12:00:31.000Z',
        schemaVersion: '1.0.0'
      }
    ],
    directorySnapshotId: 'directory:synthetic:1',
    economicReleaseId: 'release:synthetic:track-b:1',
    checkedAt: '2026-07-21T12:00:02.000Z',
    expiresAt: '2026-07-21T12:00:31.000Z'
  });
const allowanceObservation = routerSchemas.allowanceObservationSchema.parse({
  wallet: quoteRequest.wallet,
  chainId: quoteRequest.chainId,
  token: policy.tokenIn,
  spender: policy.approvedVenues[0].spender,
  allowance: '2000',
  behavior: 'standard',
  blockNumber: '100',
  blockHash: bytes32('b'),
  observedAt: '2026-07-21T12:00:01.000Z',
  expiresAt: '2026-07-21T12:00:31.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const syntheticCodec: TrackBDexCalldataCodec = {
  venueId: policy.approvedVenues[0].venueId,
  adapterId: policy.approvedVenues[0].adapterId,
  decode(data) {
    if (data !== policy.approvedVenues[0].swapSelector) {
      throw new Error('Unexpected synthetic calldata.');
    }
    return {
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: quoteRequest.exactInput,
      minimumOutput: '2475',
      recipient: quoteRequest.wallet,
      refundRecipient: quoteRequest.wallet,
      deadline: quoteRequest.deadline
    };
  },
  encode() {
    return policy.approvedVenues[0].swapSelector;
  }
};
const prepared = prepareTrackBSwapTransactionPlan(
  {
    environment: 'testnet',
    policy,
    quoteRequest,
    quoteResult,
    selection,
    preflightRequest: economicPreflightRequest,
    preflightResult: economicPreflightResult,
    releaseState: {
      releaseId: economicPreflightResult.economicReleaseId,
      track: 'track_b',
      environment: 'testnet',
      chainId: 46630,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      state: {
        state: 'entry_and_exit',
        newEntryAllowed: true,
        exitEntitlementsRemainValid: false,
        requiredDependencies: [
          'action_preflight',
          'allowance_observer',
          'dex_calldata_codec',
          'directory',
          'eligibility_provider',
          'receipt_observer',
          'rpc',
          'uniswap_v3_quote'
        ]
      },
      observedAt: '2026-07-21T12:00:01.000Z',
      expiresAt: '2026-07-21T12:00:31.000Z',
      schemaVersion: '1.0.0'
    },
    allowanceObservation,
    identifiers: {
      planId: bytes32('f'),
      strategy: 'swap_only',
      swapStepId: 'step:swap',
      schemaVersion: '1.0.0'
    },
    createdAt: '2026-07-21T12:00:03.000Z',
    expiresAt: '2026-07-21T12:00:30.000Z',
    schemaVersion: '1.0.0'
  },
  syntheticCodec,
  new Date('2026-07-21T12:00:03.000Z')
);
if (!prepared.ok) {
  throw new Error(`Fixture plan failed: ${prepared.error.reason}`);
}
const transactionPlan = prepared.value;
const preflightRequest = preflightSchemas.requestSchema.parse({
  actionId: bytes32('a'),
  wallet: address('7'),
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  tokenIn: policy.tokenIn,
  exactInput: '1000',
  requestFingerprint: bytes32('c'),
  selectionId: bytes32('d'),
  venueId: policy.approvedVenues[0].venueId,
  quoteId: 'quote:synthetic:a',
  slippageBps: 100,
  minimumOutput: '2475',
  deadline: '2026-07-21T12:10:00.000Z',
  referenceBlockNumber: '100',
  referenceBlockHash: bytes32('b'),
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const preflightResponse = preflightSchemas
  .responseForRequestSchema(preflightRequest)
  .parse({
    status: 'available',
    ...preflightRequest,
    obligations: [
      {
        obligationId: 'obligation:input-token',
        assetId: policy.assetId,
        token: policy.tokenIn,
        amount: '1000',
        balanceKind: 'public_spendable',
        feeMode: 'not_applicable',
        schemaVersion: '1.0.0'
      }
    ],
    observations: [
      {
        wallet: preflightRequest.wallet,
        chainId: 46630,
        token: policy.tokenIn,
        spendableBalance: '2000',
        blockNumber: '100',
        blockHash: bytes32('b'),
        source: 'public_rpc',
        observedAt: '2026-07-21T12:00:00.000Z',
        expiresAt: '2026-07-21T12:00:30.000Z',
        schemaVersion: '1.0.0'
      }
    ],
    directorySnapshotId: 'directory:synthetic:1',
    economicReleaseId: 'release:synthetic:false:1',
    checkedAt: '2026-07-21T12:00:01.000Z',
    expiresAt: '2026-07-21T12:00:30.000Z'
  });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Passport API client', () => {
  it('classifies only the exact missing-asset contract as not found', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'asset_not_found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' }
      })
    );
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'asset_unavailable' }), {
        status: 404,
        headers: { 'content-type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAsset('missing-asset')).rejects.toBeInstanceOf(
      AssetNotFoundError
    );
    await expect(getAsset('unknown-failure')).rejects.toThrow(
      'Asset is unavailable'
    );
  });

  it('validates document provenance and preserves the response time', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'sample-memo',
              assetId: 'sample-asset',
              title: 'Synthetic memorandum',
              version: '1',
              url: 'https://issuer.example/documents/sample.pdf',
              sha256: 'a'.repeat(64),
              publishedAt: '2026-07-13T00:00:00.000Z',
              source: 'declared_by_issuer',
              publisher: 'Synthetic issuer',
              rightsEvidenceId: 'synthetic-rights-1'
            }
          ],
          asOf: '2026-07-13T00:00:00.000Z'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await getDocuments('sample-asset');

    expect(response).toMatchObject({
      asOf: '2026-07-13T00:00:00.000Z',
      data: [
        {
          source: 'declared_by_issuer',
          rightsEvidenceId: 'synthetic-rights-1'
        }
      ]
    });
  });

  it('validates asset alerts and preserves their response time', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: [
            {
              id: 'alert:code:synthetic',
              networkId: 'network:synthetic',
              assetId: 'sample-asset',
              type: 'code',
              severity: 'critical',
              status: 'open',
              evidenceEventId: null,
              openedAt: '2026-07-14T11:00:00.000Z'
            }
          ],
          asOf: '2026-07-14T12:00:00.000Z'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const response = await getOpenAlerts('sample-asset');

    expect(response.data[0]).toMatchObject({
      assetId: 'sample-asset',
      status: 'open'
    });
    expect(response.asOf).toBe('2026-07-14T12:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/assets/sample-asset/alerts',
      expect.any(Object)
    );
  });
});

describe('Phase 4A public directory client', () => {
  it('normalizes and deterministically encodes list filters and cursors', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [],
          asOf: '2026-07-21T12:00:00.000Z'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const client = createDirectoryClient({
      environment: 'mainnet',
      fetch: fetchMock
    });

    await expect(
      client.list({
        limit: 25,
        query: '  Asset A  ',
        states: ['conflicting', 'verified'],
        afterAssetId: 'asset:a'
      })
    ).resolves.toEqual({
      items: [],
      asOf: '2026-07-21T12:00:00.000Z'
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/directory/assets?limit=25&query=asset+a&states=conflicting&states=verified&afterAssetId=asset%3Aa',
      {
        headers: { accept: 'application/json' }
      }
    );
  });

  it('uses the selected environment schema for exact asset detail', async () => {
    const asset = {
      observationId: 'directory-observation:asset-a:100',
      environment: 'testnet',
      chainId: 46630,
      registryId: 'registry:synthetic:1',
      registryEntryId: 'registry-entry:asset-a',
      assetId: 'asset:a',
      contractAddress: address('3'),
      codeHash: bytes32('4'),
      name: 'Asset A',
      symbol: 'ASA',
      decimals: 18,
      state: 'verified',
      reason: 'exact_provider_agreement',
      sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
      referenceBlock: '100',
      referenceHash: bytes32('2'),
      observedAt: '2026-07-21T12:00:00.000Z',
      expiresAt: '2026-07-21T12:05:00.000Z',
      economicallyEligible: false,
      schemaVersion: '1.0.0'
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(asset), {
        status: 200,
        headers: { 'content-type': 'application/json; charset=utf-8' }
      })
    );
    const client = createDirectoryClient({
      environment: 'testnet',
      fetch: fetchMock
    });

    await expect(client.detail('asset:a')).resolves.toEqual(asset);
    expect(fetchMock).toHaveBeenCalledWith('/api/directory/assets/asset%3Aa', {
      headers: { accept: 'application/json' }
    });

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...asset, environment: 'mainnet' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    await expect(client.detail('asset:a')).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'directory_detail'
    });
  });

  it('posts only bounded shared-schema holdings requests and verifies response binding', async () => {
    const request = {
      address: address('7'),
      chainId: 46630,
      blockNumber: '100',
      targets: [
        {
          assetId: 'asset:a',
          symbol: 'ASA',
          contractAddress: address('3')
        }
      ]
    };
    const snapshot = {
      providerId: 'provider:synthetic:a',
      chainId: 46630,
      blockNumber: '100',
      blockHash: bytes32('2'),
      checkedAt: '2026-07-21T12:00:00.000Z',
      assets: [
        {
          ...request.targets[0],
          balance: '2500',
          decimals: 18
        }
      ]
    };
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(snapshot), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createDirectoryClient({
      environment: 'testnet',
      fetch: fetchMock
    });

    await expect(client.holdings(request)).resolves.toEqual(snapshot);
    expect(fetchMock).toHaveBeenCalledWith('/api/directory/holdings', {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json'
      },
      body: JSON.stringify(request)
    });

    await expect(
      client.holdings({ ...request, privateOwner: 'prohibited' } as never)
    ).rejects.toMatchObject({
      family: 'invalid_request',
      operation: 'directory_holdings'
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...snapshot, blockNumber: '101' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    await expect(client.holdings(request)).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'directory_holdings'
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ...snapshot,
          assets: [{ ...snapshot.assets[0], symbol: 'WRONG' }]
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    await expect(client.holdings(request)).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'directory_holdings'
    });
  });

  it('returns typed safe unavailable, malformed, and network error families', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'dependency_unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response('not-json', {
          status: 200,
          headers: { 'content-type': 'text/plain' }
        })
      )
      .mockRejectedValueOnce(new Error('private provider detail'));
    const client = createDirectoryClient({
      environment: 'testnet',
      fetch: fetchMock
    });

    await expect(client.list({ limit: 25 })).rejects.toMatchObject({
      family: 'unavailable',
      operation: 'directory_list',
      message: 'Directory list is unavailable.'
    });
    await expect(client.list({ limit: 25 })).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'directory_list'
    });
    const networkFailure = client.list({ limit: 25 });
    await expect(networkFailure).rejects.toBeInstanceOf(ApiClientError);
    await expect(networkFailure).rejects.toMatchObject({
      family: 'network_error',
      operation: 'directory_list',
      message: 'Directory list could not reach the service.'
    });
  });

  it('recognizes only the exact directory not-found contract', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'asset_not_found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'private_dependency_detail' }), {
          status: 404,
          headers: { 'content-type': 'application/json' }
        })
      );
    const client = createDirectoryClient({
      environment: 'testnet',
      fetch: fetchMock
    });

    await expect(client.detail('asset:a')).rejects.toMatchObject({
      family: 'not_found',
      operation: 'directory_detail'
    });
    await expect(client.detail('asset:b')).rejects.toMatchObject({
      family: 'unavailable',
      operation: 'directory_detail',
      message: 'Directory asset is unavailable.'
    });
  });
});

describe('Phase 4A receipt client', () => {
  it('parses and binds the public receipt to the requested transaction', async () => {
    const transactionHash = bytes32('a');
    const receipt = {
      transactionHash,
      network: {
        name: 'Robinhood Chain',
        chainId: 4663,
        gasAsset: 'ETH'
      },
      status: 'pending',
      blockNumber: null,
      blockHash: null,
      assetDeltas: [],
      paymentDeltas: [],
      policyReferenceId: null,
      recordStatus: 'pending',
      source: 'observed_onchain',
      observedAt: '2026-07-21T12:00:00.000Z'
    } as const;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(receipt), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(getReceipt(transactionHash)).resolves.toEqual(receipt);
    expect(fetchMock).toHaveBeenCalledWith(`/api/receipts/${transactionHash}`, {
      headers: { accept: 'application/json' }
    });

    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ...receipt, transactionHash: bytes32('b') }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    await expect(getReceipt(transactionHash)).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'receipt'
    });
  });

  it('preserves exact not-found/network-unconfigured types and hides other failures', async () => {
    const transactionHash = bytes32('a');
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'receipt_not_found' }), {
          status: 404,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'network_not_configured' }), {
          status: 503,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockRejectedValueOnce(new Error('private RPC origin'));
    vi.stubGlobal('fetch', fetchMock);

    await expect(getReceipt(transactionHash)).rejects.toBeInstanceOf(
      ReceiptNotFoundError
    );
    await expect(getReceipt(transactionHash)).rejects.toBeInstanceOf(
      NetworkNotConfiguredError
    );
    await expect(getReceipt(transactionHash)).rejects.toMatchObject({
      family: 'network_error',
      operation: 'receipt',
      message: 'Receipt could not reach the service.'
    });
    await expect(getReceipt('not-a-transaction')).rejects.toMatchObject({
      family: 'invalid_request',
      operation: 'receipt'
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('dormant action-preflight client', () => {
  it('parses the injected exact schema and sends only the parsed request', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(preflightResponse), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const tabToken = 't'.repeat(43);
    const client = createActionPreflightClient({
      schemas: preflightSchemas,
      fetch: fetchMock,
      getTabSessionToken: () => tabToken
    });

    await expect(client.preflight(preflightRequest)).resolves.toEqual(
      preflightResponse
    );
    expect(fetchMock).toHaveBeenCalledWith('/api/economic/actions/preflight', {
      method: 'POST',
      credentials: 'include',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-dino-tab-session': tabToken
      },
      body: JSON.stringify(preflightRequest)
    });
  });

  it('rejects extra or inapplicable fields before any request', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const client = createActionPreflightClient({
      schemas: preflightSchemas,
      fetch: fetchMock
    });

    for (const inapplicable of [
      { eligibilityId: bytes32('e') },
      { fee: '1' },
      { waiver: true },
      { requiredAmount: '999' },
      { transaction: { to: address('3') } }
    ]) {
      await expect(
        client.preflight({ ...preflightRequest, ...inapplicable })
      ).rejects.toMatchObject({
        family: 'invalid_request',
        operation: 'action_preflight'
      });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('omits absent tab state and rejects malformed responses safely', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ...preflightResponse, fee: '1' }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    );
    const client = createActionPreflightClient({
      schemas: preflightSchemas,
      fetch: fetchMock,
      getTabSessionToken: () => undefined
    });

    await expect(client.preflight(preflightRequest)).rejects.toMatchObject({
      family: 'malformed_response',
      operation: 'action_preflight'
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/economic/actions/preflight',
      expect.objectContaining({
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json'
        }
      })
    );
  });

  it('rejects malformed tab state and classifies unavailable/network failures', async () => {
    const invalidTabFetch = vi.fn<typeof fetch>();
    const invalidTabClient = createActionPreflightClient({
      schemas: preflightSchemas,
      fetch: invalidTabFetch,
      getTabSessionToken: () => 'not-a-token'
    });
    await expect(
      invalidTabClient.preflight(preflightRequest)
    ).rejects.toMatchObject({
      family: 'invalid_request',
      operation: 'action_preflight'
    });
    expect(invalidTabFetch).not.toHaveBeenCalled();

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'dependency_unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockRejectedValueOnce(new Error('private service detail'));
    const client = createActionPreflightClient({
      schemas: preflightSchemas,
      fetch: fetchMock
    });
    await expect(client.preflight(preflightRequest)).rejects.toMatchObject({
      family: 'unavailable',
      operation: 'action_preflight',
      message: 'Action preflight is unavailable.'
    });
    await expect(client.preflight(preflightRequest)).rejects.toMatchObject({
      family: 'network_error',
      operation: 'action_preflight',
      message: 'Action preflight could not reach the service.'
    });
  });
});

describe('Phase 6A economic-flow client', () => {
  it('binds the eligibility handoff to the opaque per-tab session header', async () => {
    const initiation = routerSchemas.eligibilityInitiationRequestSchema.parse({
      wallet: address('7'),
      chainId: 46630,
      action: 'swap',
      assetId: policy.assetId,
      assetContract: policy.assetContract,
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: '1000',
      returnPath: '/dashboard/disputes',
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0'
    });
    const response = routerSchemas.eligibilityInitiationResponseSchema.parse({
      handoffId: bytes32('a'),
      providerId: 'provider:synthetic:eligibility',
      expiresAt: '2026-07-21T12:10:00.000Z',
      schemaVersion: '1.0.0'
    });
    const tabToken = 't'.repeat(43);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(response), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-dino-tab-session': tabToken
        }
      })
    );
    const saveTabToken = vi.fn();
    const client = createEconomicFlowClient({
      schemas: routerSchemas,
      fetch: fetchMock,
      getTabSessionToken: () => undefined,
      saveTabSessionToken: saveTabToken
    });

    await expect(client.initiateEligibility(initiation)).resolves.toEqual(
      response
    );
    expect(saveTabToken).toHaveBeenCalledWith(tabToken);
    expect(fetchMock).toHaveBeenCalledWith('/api/eligibility/handoffs', {
      method: 'POST',
      credentials: 'include',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json'
      },
      body: JSON.stringify(initiation)
    });
  });

  it('parses eligibility and exactly one Uniswap quote through the bound tab session', async () => {
    const tabToken = 'u'.repeat(43);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(eligibilityStatus), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(quoteResult), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      );
    const client = createEconomicFlowClient({
      schemas: routerSchemas,
      fetch: fetchMock,
      getTabSessionToken: () => tabToken,
      saveTabSessionToken: vi.fn()
    });

    await expect(client.getEligibility(bytes32('a'))).resolves.toEqual(
      eligibilityStatus
    );
    await expect(client.getQuotes(quoteRequest)).resolves.toEqual(quoteResult);
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/eligibility/handoffs/${bytes32('a')}`,
      {
        credentials: 'include',
        headers: {
          accept: 'application/json',
          'x-dino-tab-session': tabToken
        }
      }
    );
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/economic/quotes', {
      method: 'POST',
      credentials: 'include',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        'x-dino-tab-session': tabToken
      },
      body: JSON.stringify(quoteRequest)
    });
  });
});

describe('Phase 6A economic-plan client', () => {
  it('validates and binds cancellation, preparation, status, and plan cleanup', async () => {
    const tabToken = 'v'.repeat(43);
    const planStatus = routerSchemas.publicPlanStatusSchema.parse({
      planId: transactionPlan.planId,
      status: 'prepared',
      observedAt: '2026-07-21T12:00:04.000Z',
      schemaVersion: '1.0.0'
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify(transactionPlan), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(planStatus), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createEconomicPlanClient({
      schemas: routerSchemas,
      preflightSchemas,
      calldataCodec: syntheticCodec,
      fetch: fetchMock,
      getTabSessionToken: () => tabToken
    });

    await expect(
      client.cancelEligibility(eligibilityStatus.eligibilityId)
    ).resolves.toBeUndefined();
    await expect(
      client.prepareTransaction({
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest: economicPreflightRequest,
        preflightResult: economicPreflightResult
      })
    ).resolves.toEqual(transactionPlan);
    await expect(client.getPlanStatus(transactionPlan.planId)).resolves.toEqual(
      planStatus
    );
    await expect(
      client.cancelPlan(transactionPlan.planId)
    ).resolves.toBeUndefined();

    const headers = {
      accept: 'application/json',
      'x-dino-tab-session': tabToken
    };
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `/api/eligibility/handoffs/${eligibilityStatus.eligibilityId}`,
      { method: 'DELETE', credentials: 'include', headers }
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/economic/transactions/prepare',
      {
        method: 'POST',
        credentials: 'include',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
          quoteRequest,
          quoteResult,
          selection,
          preflightRequest: economicPreflightRequest,
          schemaVersion: '1.0.0'
        })
      }
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `/api/economic/plans/${transactionPlan.planId}/status`,
      { credentials: 'include', headers }
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      `/api/economic/plans/${transactionPlan.planId}`,
      { method: 'DELETE', credentials: 'include', headers }
    );
  });
});
