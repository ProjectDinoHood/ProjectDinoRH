import {
  createTrackBActionPreflightSchemas,
  createTrackBRouterSchemas,
  economicReleaseStateObservationSchema,
  prepareTrackBSwapTransactionPlan,
  type DirectoryListRequest,
  type TrackBDexCalldataCodec,
  type TrackBRouterPolicy
} from '@project-dino/contracts';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import {
  registerEconomicRoutes,
  type EconomicRouteOptions
} from './economic-routes.js';
import {
  createEconomicSessionManager,
  economicEligibilityCookieName,
  economicPlanCookieName,
  economicTabSessionHeaderName
} from './economic-session.js';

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
      venueId: 'venue:synthetic:a',
      adapterId: 'adapter:synthetic:a',
      router: address('3'),
      spender: address('4'),
      swapSelector: '0x12345678'
    }
  ],
  schemaVersion: '1.0.0'
} satisfies TrackBRouterPolicy;

const origin = 'https://app.example.test';
const wallet = address('7');
const planId = bytes32('f');
const comparisonObservedAt = '2026-07-21T17:00:01.000Z';
const comparisonExpiresAt = '2026-07-21T17:00:31.000Z';
const deadline = '2026-07-21T17:10:00.000Z';
const routerSchemas = createTrackBRouterSchemas('testnet', policy);
const preflightSchemas = createTrackBActionPreflightSchemas('testnet', policy);
const quoteRequest = routerSchemas.quoteRequestSchema.parse({
  eligibilityId: bytes32('a'),
  wallet,
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  slippageBps: 100,
  requestedAt: '2026-07-21T17:00:00.000Z',
  deadline,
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
    comparisonObservedAt,
    comparisonExpiresAt,
    quotes: [
      {
        status: 'available',
        venueId: policy.approvedVenues[0].venueId,
        requestFingerprint,
        quoteId: 'quote:synthetic:a',
        adapterId: policy.approvedVenues[0].adapterId,
        router: policy.approvedVenues[0].router,
        spender: policy.approvedVenues[0].spender,
        chainId: 46630,
        tokenIn: policy.tokenIn,
        tokenOut: policy.tokenOut,
        exactInput: '1000',
        expectedOutput: '2500',
        minimumOutput: '2475',
        venueFee: { assetContract: policy.tokenIn, amount: '5' },
        amountBasis: 'net_output_after_venue_fee',
        referenceBlock: '100',
        observedAt: comparisonObservedAt,
        expiresAt: comparisonExpiresAt,
        schemaVersion: '1.0.0'
      }
    ],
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
    selectedAt: '2026-07-21T17:00:02.000Z',
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0'
  });
const referenceBlockHash = bytes32('e');
const preflightRequest = preflightSchemas.requestSchema.parse({
  actionId: bytes32('b'),
  wallet,
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  tokenIn: policy.tokenIn,
  exactInput: quoteRequest.exactInput,
  requestFingerprint,
  selectionId: selection.selectionId,
  venueId: selection.venueId,
  quoteId: selection.quoteId,
  slippageBps: quoteRequest.slippageBps,
  minimumOutput: '2475',
  deadline,
  referenceBlockNumber: '100',
  referenceBlockHash,
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const preflightResult = preflightSchemas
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
        wallet,
        chainId: 46630,
        token: policy.tokenIn,
        spendableBalance: '2000',
        blockNumber: '100',
        blockHash: referenceBlockHash,
        source: 'public_rpc',
        observedAt: comparisonObservedAt,
        expiresAt: comparisonExpiresAt,
        schemaVersion: '1.0.0'
      }
    ],
    directorySnapshotId: 'directory:synthetic:1',
    economicReleaseId: 'release:synthetic:track-b:1',
    checkedAt: '2026-07-21T17:00:02.000Z',
    expiresAt: comparisonExpiresAt
  });
const allowance = routerSchemas.allowanceObservationSchema.parse({
  wallet,
  chainId: 46630,
  token: policy.tokenIn,
  spender: policy.approvedVenues[0].spender,
  allowance: '1000',
  behavior: 'standard',
  blockNumber: '100',
  blockHash: referenceBlockHash,
  observedAt: comparisonObservedAt,
  expiresAt: comparisonExpiresAt,
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
});
const releaseState = economicReleaseStateObservationSchema.parse({
  releaseId: 'release:synthetic:track-b:1',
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
  observedAt: comparisonObservedAt,
  expiresAt: comparisonExpiresAt,
  schemaVersion: '1.0.0'
});
const codec: TrackBDexCalldataCodec = {
  venueId: policy.approvedVenues[0].venueId,
  adapterId: policy.approvedVenues[0].adapterId,
  decode(data) {
    if (data !== policy.approvedVenues[0].swapSelector) {
      throw new Error('Unexpected synthetic calldata.');
    }
    return {
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: '1000',
      minimumOutput: '2475',
      recipient: wallet,
      refundRecipient: wallet,
      deadline
    };
  },
  encode() {
    return '0x12345678';
  }
};

function eligibilityRequest() {
  return {
    wallet,
    chainId: 46630,
    action: 'swap' as const,
    assetId: policy.assetId,
    assetContract: policy.assetContract,
    tokenIn: policy.tokenIn,
    tokenOut: policy.tokenOut,
    exactInput: '1000',
    returnPath: '/trade',
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0' as const
  };
}

function cookiePair(setCookie: string | string[] | undefined): string {
  if (typeof setCookie !== 'string') throw new Error('Missing cookie.');
  return setCookie.split(';', 1)[0]!;
}

function routeOptions(
  overrides: Partial<EconomicRouteOptions> = {}
): EconomicRouteOptions {
  return {
    environment: 'testnet',
    policy,
    policies: [policy],
    allowedOrigins: [origin],
    clock: () => new Date('2026-07-21T17:00:02.000Z'),
    callbackAuthenticator: {
      authenticate: () => Promise.resolve(null)
    },
    sessions: {
      createEligibility: () => {
        throw new Error('not used');
      },
      resolveEligibility: () => {
        throw new Error('not used');
      },
      bindPlan: () => {
        throw new Error('not used');
      },
      resolvePlan: () => {
        throw new Error('not used');
      },
      deletePlan: () => {
        throw new Error('not used');
      }
    },
    services: {
      directory: {
        list: () =>
          Promise.resolve({
            items: [],
            asOf: '2026-07-21T17:00:01.000Z'
          }),
        detail: () => Promise.resolve(null),
        holdings: () => Promise.reject(new Error('not used'))
      },
      eligibility: {
        initiate: () => Promise.reject(new Error('not used')),
        status: () => Promise.reject(new Error('not used')),
        cancel: () => Promise.reject(new Error('not used')),
        consumeCallback: () => Promise.reject(new Error('not used'))
      },
      quotes: { quote: () => Promise.reject(new Error('not used')) },
      allowance: { observe: () => Promise.reject(new Error('not used')) },
      dexCalls: {
        codec: () => {
          throw new Error('not used');
        },
        buildSwap: () => Promise.reject(new Error('not used'))
      },
      preflight: { preflight: () => Promise.reject(new Error('not used')) },
      plans: { prepare: () => Promise.reject(new Error('not used')) },
      gas: { preflight: () => Promise.reject(new Error('not used')) },
      planStatus: {
        status: () => Promise.reject(new Error('not used')),
        cancel: () => Promise.reject(new Error('not used'))
      },
      receipts: { getReceipt: () => Promise.resolve(null) },
      release: {
        getState: () => Promise.resolve(releaseState)
      }
    },
    ...overrides
  };
}

describe('Track B economic routes', () => {
  it('registers the frozen directory list route and validates its response', async () => {
    const list = vi.fn((request: DirectoryListRequest) =>
      routeOptions().services.directory.list(request)
    );
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: {
          ...routeOptions().services,
          directory: { ...routeOptions().services.directory, list }
        }
      })
    );

    const response = await app.inject({
      method: 'GET',
      url: '/directory/assets?limit=25'
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      items: [],
      asOf: '2026-07-21T17:00:01.000Z'
    });
    expect(list).toHaveBeenCalledWith({ limit: 25 });
    await app.close();
  });

  it('fails closed when a directory dependency returns malformed data', async () => {
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: {
          ...routeOptions().services,
          directory: {
            ...routeOptions().services.directory,
            list: () =>
              Promise.resolve({
                items: [],
                asOf: 'private provider error' as never
              })
          }
        }
      })
    );

    const response = await app.inject({
      method: 'GET',
      url: '/directory/assets?limit=25'
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'dependency_unavailable' });
    expect(response.body).not.toContain('private provider error');
    await app.close();
  });

  it('rejects hostile directory query input before calling a dependency', async () => {
    const list = vi.fn((request: DirectoryListRequest) =>
      routeOptions().services.directory.list(request)
    );
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: {
          ...routeOptions().services,
          directory: { ...routeOptions().services.directory, list }
        }
      })
    );

    const response = await app.inject({
      method: 'GET',
      url: `/directory/assets?limit=101&query=${'x'.repeat(81)}`
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(list).not.toHaveBeenCalled();
    await app.close();
  });

  it('issues one opaque eligibility cookie and requires the same origin and session', async () => {
    let randomValue = 1;
    const sessions = createEconomicSessionManager({
      origin,
      eligibilityTtlSeconds: policy.eligibilityTtlSeconds,
      planStatusTtlSeconds: policy.planStatusTtlSeconds,
      clock: () => new Date('2026-07-21T17:00:02.000Z'),
      randomBytes: (size) => {
        const bytes = new Uint8Array(size);
        bytes.fill(randomValue);
        randomValue += 1;
        return bytes;
      }
    });
    const createEligibility = vi.fn((input: { origin: string }) =>
      sessions.createEligibility(input)
    );
    const handoffId = bytes32('c');
    const initiate = vi.fn(() =>
      Promise.resolve({
        handoffId,
        providerId: 'provider:synthetic:eligibility',
        expiresAt: '2026-07-21T17:05:00.000Z',
        schemaVersion: '1.0.0' as const
      })
    );
    const status = vi.fn(() =>
      Promise.resolve({
        status: 'pending' as const,
        expiresAt: '2026-07-21T17:05:00.000Z',
        schemaVersion: '1.0.0' as const
      })
    );
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        sessions: { ...sessions, createEligibility },
        services: {
          ...base.services,
          eligibility: { ...base.services.eligibility, initiate, status }
        }
      })
    );

    const initiation = await app.inject({
      method: 'POST',
      url: '/eligibility/handoffs',
      headers: { origin },
      payload: eligibilityRequest()
    });
    expect(createEligibility, initiation.body).toHaveBeenCalledOnce();
    expect(sessions.size().eligibility, initiation.body).toBe(1);
    expect(initiate, initiation.body).toHaveBeenCalledOnce();
    expect(initiation.statusCode, initiation.body).toBe(200);
    const cookie = cookiePair(initiation.headers['set-cookie']);
    const tabSessionToken = initiation.headers[economicTabSessionHeaderName];
    const wrongOrigin = await app.inject({
      method: 'GET',
      url: `/eligibility/handoffs/${handoffId}`,
      headers: { origin: 'https://attacker.example.test', cookie }
    });
    const statusResponse = await app.inject({
      method: 'GET',
      url: `/eligibility/handoffs/${handoffId}`,
      headers: {
        referer: `${origin}/trade`,
        'sec-fetch-site': 'same-origin',
        cookie,
        [economicTabSessionHeaderName]: tabSessionToken
      }
    });

    expect(cookie).toMatch(
      new RegExp(`^${economicEligibilityCookieName}=[A-Za-z0-9_-]{43}$`)
    );
    expect(initiation.body).not.toContain(cookie.split('=')[1]!);
    expect(tabSessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(initiation.headers['access-control-expose-headers']).toBe(
      economicTabSessionHeaderName
    );
    expect(initiation.body).not.toContain(tabSessionToken!);
    expect(initiation.body).not.toContain('browserSessionRef');
    expect(wrongOrigin.statusCode).toBe(403);
    expect(wrongOrigin.json()).toEqual({ error: 'csrf_rejected' });
    expect(statusResponse.statusCode).toBe(200);
    expect(statusResponse.json()).toEqual({
      status: 'pending',
      expiresAt: '2026-07-21T17:05:00.000Z',
      schemaVersion: '1.0.0'
    });
    expect(status).toHaveBeenCalledOnce();
    await app.close();
  });

  it('selects the exact policy schema for a second approved market', async () => {
    const secondPolicy = {
      ...policy,
      assetId: 'asset:synthetic-stock:2',
      assetContract: address('8'),
      tokenOut: address('8')
    } satisfies TrackBRouterPolicy;
    let randomValue = 6;
    const sessions = createEconomicSessionManager({
      origin,
      eligibilityTtlSeconds: policy.eligibilityTtlSeconds,
      planStatusTtlSeconds: policy.planStatusTtlSeconds,
      clock: () => new Date('2026-07-21T17:00:02.000Z'),
      randomBytes: (size) => {
        const bytes = new Uint8Array(size).fill(randomValue);
        randomValue += 1;
        return bytes;
      }
    });
    const initiate = vi.fn(() =>
      Promise.resolve({
        handoffId: bytes32('c'),
        providerId: 'provider:synthetic:eligibility',
        expiresAt: '2026-07-21T17:05:00.000Z',
        schemaVersion: '1.0.0' as const
      })
    );
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        policies: [policy, secondPolicy],
        sessions,
        services: {
          ...base.services,
          eligibility: { ...base.services.eligibility, initiate }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/eligibility/handoffs',
      headers: { origin },
      payload: {
        ...eligibilityRequest(),
        assetId: secondPolicy.assetId,
        assetContract: secondPolicy.assetContract,
        tokenOut: secondPolicy.tokenOut
      }
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(initiate).toHaveBeenCalledWith(
      expect.objectContaining({ assetId: secondPolicy.assetId }),
      expect.any(Object)
    );
    await app.close();
  });

  it('fails new eligibility entry closed when release evidence is expired', async () => {
    const createEligibility = vi.fn(() => {
      throw new Error('must not create a session');
    });
    const initiate = vi.fn(() => Promise.reject(new Error('must not call')));
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        clock: () => new Date('2026-07-21T17:00:31.000Z'),
        sessions: { ...base.sessions, createEligibility },
        services: {
          ...base.services,
          eligibility: { ...base.services.eligibility, initiate }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/eligibility/handoffs',
      headers: { origin },
      payload: eligibilityRequest()
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'capability_disabled' });
    expect(createEligibility).not.toHaveBeenCalled();
    expect(initiate).not.toHaveBeenCalled();
    await app.close();
  });

  it('never accepts callback authentication asserted by the request body', async () => {
    const forgedCallback = {
      handoffId: bytes32('c'),
      providerId: 'provider:synthetic:eligibility',
      providerAuthenticationRef: bytes32('8'),
      authenticationVerified: true,
      resultRef: bytes32('9'),
      decision: 'eligible',
      verifiedAt: '2026-07-21T17:00:02.000Z',
      expiresAt: '2026-07-21T17:05:00.000Z',
      schemaVersion: '1.0.0'
    } as const;
    const consumeCallback = vi.fn(() => Promise.resolve());
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: {
          ...base.services,
          eligibility: { ...base.services.eligibility, consumeCallback }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/eligibility/callback',
      payload: forgedCallback
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'callback_unauthenticated' });
    expect(consumeCallback).not.toHaveBeenCalled();
    await app.close();
  });

  it('accepts only the verified callback returned by the authenticator port', async () => {
    const callback = {
      handoffId: bytes32('c'),
      providerId: 'provider:synthetic:eligibility',
      providerAuthenticationRef: bytes32('8'),
      authenticationVerified: true,
      resultRef: bytes32('9'),
      decision: 'eligible',
      verifiedAt: '2026-07-21T17:00:02.000Z',
      expiresAt: '2026-07-21T17:05:00.000Z',
      schemaVersion: '1.0.0'
    } as const;
    const consumeCallback = vi.fn(() => Promise.resolve());
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        callbackAuthenticator: {
          authenticate: () => Promise.resolve(callback)
        },
        services: {
          ...base.services,
          eligibility: { ...base.services.eligibility, consumeCallback }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/eligibility/callback',
      payload: { providerEnvelope: 'opaque' }
    });

    expect(response.statusCode).toBe(204);
    expect(consumeCallback).toHaveBeenCalledWith(callback);
    await app.close();
  });

  it('keeps action preflight read-only and independent of eligibility sessions', async () => {
    const preflight = vi.fn(() => Promise.resolve(preflightResult));
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: {
          ...base.services,
          preflight: { preflight }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/economic/actions/preflight',
      headers: { origin },
      payload: preflightRequest
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(preflightResult);
    expect(response.body).not.toContain('eligibility');
    expect(response.body).not.toContain('steps');
    expect(response.body).not.toContain('calldata');
    expect(preflight).toHaveBeenCalledWith(preflightRequest);
    await app.close();
  });

  it('rejects eligibility, allowance, release, and transaction assertions in preflight input', async () => {
    const preflight = vi.fn(() => Promise.resolve(preflightResult));
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        services: { ...base.services, preflight: { preflight } }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/economic/actions/preflight',
      headers: { origin },
      payload: {
        ...preflightRequest,
        eligibilityId: bytes32('a'),
        allowance: '1000',
        releaseState: 'entry_and_exit',
        transaction: { to: address('3') }
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(preflight).not.toHaveBeenCalled();
    await app.close();
  });

  it('returns exactly one policy-bound Uniswap quote and rejects an invalid slot', async () => {
    const base = routeOptions();
    const sessions = {
      ...base.sessions,
      resolveEligibility: () => ({
        browserSessionRef: bytes32('1'),
        csrfVerified: true as const
      })
    };
    const validApp = Fastify({ logger: false });
    registerEconomicRoutes(
      validApp,
      routeOptions({
        sessions,
        services: {
          ...base.services,
          quotes: { quote: () => Promise.resolve(quoteResult) }
        }
      })
    );
    const valid = await validApp.inject({
      method: 'POST',
      url: '/economic/quotes',
      headers: { origin, cookie: 'opaque=session' },
      payload: quoteRequest
    });
    const validBody = routerSchemas
      .quoteResultForRequestSchema(quoteRequest)
      .parse(valid.json());

    expect(valid.statusCode).toBe(200);
    expect(validBody.quotes.map((quote) => quote.venueId)).toEqual(
      policy.approvedVenues.map((venue) => venue.venueId)
    );
    expect(valid.body).not.toContain('recommended');
    expect(valid.body).not.toContain('selectedVenue');
    await validApp.close();

    const reorderedApp = Fastify({ logger: false });
    registerEconomicRoutes(
      reorderedApp,
      routeOptions({
        sessions,
        services: {
          ...base.services,
          quotes: {
            quote: () =>
              Promise.resolve({
                ...quoteResult,
                quotes: []
              } as never)
          }
        }
      })
    );
    const reordered = await reorderedApp.inject({
      method: 'POST',
      url: '/economic/quotes',
      headers: { origin, cookie: 'opaque=session' },
      payload: quoteRequest
    });
    expect(reordered.statusCode).toBe(503);
    expect(reordered.json()).toEqual({ error: 'dependency_unavailable' });
    await reorderedApp.close();
  });

  it('prepares only the explicitly selected zero-value wallet plan and sets a distinct plan cookie', async () => {
    const prepare = vi.fn(() => {
      const result = prepareTrackBSwapTransactionPlan(
        {
          environment: 'testnet',
          policy,
          quoteRequest,
          quoteResult,
          selection,
          preflightRequest,
          preflightResult,
          releaseState,
          allowanceObservation: allowance,
          identifiers: {
            strategy: 'swap_only',
            planId,
            swapStepId: 'step:swap',
            schemaVersion: '1.0.0'
          },
          createdAt: '2026-07-21T17:00:03.000Z',
          expiresAt: '2026-07-21T17:00:20.000Z',
          schemaVersion: '1.0.0'
        },
        codec,
        new Date('2026-07-21T17:00:03.000Z')
      );
      if (!result.ok) throw new Error(result.error.reason);
      return Promise.resolve(result.value);
    });
    const bindPlan = vi.fn(() => ({
      context: {
        browserSessionRef: bytes32('1'),
        planSessionRef: bytes32('2'),
        csrfVerified: true as const
      },
      setCookieHeader: `${economicPlanCookieName}=opaque; Path=/; Secure; HttpOnly; SameSite=Strict`,
      expiresAt: '2026-07-21T17:15:03.000Z'
    }));
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        clock: () => new Date('2026-07-21T17:00:03.000Z'),
        sessions: {
          ...base.sessions,
          resolveEligibility: () => ({
            browserSessionRef: bytes32('1'),
            csrfVerified: true
          }),
          bindPlan
        },
        services: {
          ...base.services,
          preflight: { preflight: () => Promise.resolve(preflightResult) },
          allowance: { observe: () => Promise.resolve(allowance) },
          dexCalls: {
            ...base.services.dexCalls,
            codec: () => codec
          },
          plans: { prepare }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/economic/transactions/prepare',
      headers: { origin, cookie: `${economicEligibilityCookieName}=opaque` },
      payload: {
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest,
        schemaVersion: '1.0.0'
      }
    });
    const body = preflightSchemas
      .transactionPlanForPreflightSchema({
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest,
        preflightResult,
        allowanceObservation: allowance,
        calldataCodec: codec
      })
      .parse(response.json());

    expect(response.statusCode).toBe(200);
    expect(response.headers['set-cookie']).toContain(
      `${economicPlanCookieName}=opaque`
    );
    expect(body.planId).toBe(planId);
    expect(body.venueId).toBe(selection.venueId);
    expect(body.steps).toHaveLength(1);
    expect(body.steps[0]).toMatchObject({
      kind: 'swap',
      from: wallet,
      recipient: wallet,
      refundRecipient: wallet,
      value: '0x0'
    });
    for (const prohibited of [
      'signature',
      'signedTransaction',
      'privateKey',
      'broadcast',
      'nonce',
      'gas'
    ]) {
      expect(body).not.toHaveProperty(prohibited);
    }
    expect(bindPlan).toHaveBeenCalledWith(
      { planId, wallet, chainId: 46630, action: 'swap' },
      {
        origin,
        cookieHeader: `${economicEligibilityCookieName}=opaque`,
        tabSessionToken: undefined
      }
    );
    await app.close();
  });

  it('rejects request-supplied release, allowance, and preflight results during preparation', async () => {
    const observe = vi.fn(() => Promise.resolve(allowance));
    const prepare = vi.fn(() => Promise.reject(new Error('must not call')));
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        sessions: {
          ...base.sessions,
          resolveEligibility: () => ({
            browserSessionRef: bytes32('1'),
            csrfVerified: true
          })
        },
        services: {
          ...base.services,
          allowance: { observe },
          plans: { prepare }
        }
      })
    );

    const response = await app.inject({
      method: 'POST',
      url: '/economic/transactions/prepare',
      headers: { origin, cookie: `${economicEligibilityCookieName}=opaque` },
      payload: {
        quoteRequest,
        quoteResult,
        selection,
        preflightRequest,
        preflightResult,
        allowance,
        releaseState,
        schemaVersion: '1.0.0'
      }
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_request' });
    expect(observe).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    await app.close();
  });

  it('binds plan status to the path and opaque plan session', async () => {
    const status = vi.fn(() =>
      Promise.resolve({
        planId,
        status: 'prepared' as const,
        observedAt: '2026-07-21T17:00:02.000Z',
        schemaVersion: '1.0.0' as const
      })
    );
    const base = routeOptions();
    const sessions = {
      ...base.sessions,
      resolvePlan: () => ({
        browserSessionRef: bytes32('1'),
        planSessionRef: bytes32('2'),
        csrfVerified: true as const
      })
    };
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        sessions,
        services: {
          ...base.services,
          planStatus: { ...base.services.planStatus, status }
        }
      })
    );

    const response = await app.inject({
      method: 'GET',
      url: `/economic/plans/${planId}/status`,
      headers: { origin, cookie: `${economicPlanCookieName}=opaque` }
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ planId, status: 'prepared' });
    expect(status).toHaveBeenCalledOnce();
    await app.close();
  });

  it('requires the per-tab binding even when another tab shares the plan cookie', async () => {
    let randomValue = 1;
    const sessions = createEconomicSessionManager({
      origin,
      eligibilityTtlSeconds: policy.eligibilityTtlSeconds,
      planStatusTtlSeconds: policy.planStatusTtlSeconds,
      clock: () => new Date('2026-07-21T17:00:02.000Z'),
      randomBytes: (size) => {
        const bytes = new Uint8Array(size);
        bytes.fill(randomValue);
        randomValue += 1;
        return bytes;
      }
    });
    const eligibility = sessions.createEligibility({ origin });
    const eligibilityCookie = cookiePair(eligibility.setCookieHeader);
    const plan = sessions.bindPlan(
      { planId, wallet, chainId: 46_630, action: 'swap' },
      {
        origin,
        cookieHeader: eligibilityCookie,
        tabSessionToken: eligibility.tabSessionToken
      }
    );
    const cookie = `${eligibilityCookie}; ${cookiePair(plan.setCookieHeader)}`;
    const status = vi.fn(() =>
      Promise.resolve({
        planId,
        status: 'prepared' as const,
        observedAt: '2026-07-21T17:00:02.000Z',
        schemaVersion: '1.0.0' as const
      })
    );
    const cancel = vi.fn(() => Promise.resolve());
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        sessions,
        services: {
          ...base.services,
          planStatus: { status, cancel }
        }
      })
    );

    const sameTab = await app.inject({
      method: 'GET',
      url: `/economic/plans/${planId}/status`,
      headers: {
        origin,
        cookie,
        [economicTabSessionHeaderName]: eligibility.tabSessionToken
      }
    });
    const missingTab = await app.inject({
      method: 'GET',
      url: `/economic/plans/${planId}/status`,
      headers: { origin, cookie }
    });
    const anotherTab = await app.inject({
      method: 'DELETE',
      url: `/economic/plans/${planId}`,
      headers: {
        origin,
        cookie,
        [economicTabSessionHeaderName]: 'z'.repeat(43)
      }
    });

    expect(sameTab.statusCode).toBe(200);
    expect(missingTab.statusCode).toBe(404);
    expect(missingTab.json()).toEqual({ error: 'session_not_found' });
    expect(anotherTab.statusCode).toBe(404);
    expect(anotherTab.json()).toEqual({ error: 'session_not_found' });
    expect(status).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
    await app.close();
  });

  it('rejects a plan-status dependency response for another path plan', async () => {
    const base = routeOptions();
    const app = Fastify({ logger: false });
    registerEconomicRoutes(
      app,
      routeOptions({
        sessions: {
          ...base.sessions,
          resolvePlan: () => ({
            browserSessionRef: bytes32('1'),
            planSessionRef: bytes32('2'),
            csrfVerified: true
          })
        },
        services: {
          ...base.services,
          planStatus: {
            ...base.services.planStatus,
            status: () =>
              Promise.resolve({
                planId: bytes32('9'),
                status: 'prepared',
                observedAt: '2026-07-21T17:00:02.000Z',
                schemaVersion: '1.0.0'
              })
          }
        }
      })
    );

    const response = await app.inject({
      method: 'GET',
      url: `/economic/plans/${planId}/status`,
      headers: { origin, cookie: `${economicPlanCookieName}=opaque` }
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'dependency_unavailable' });
    await app.close();
  });

  it('exposes no signer, relay, broadcast, fee, wrapper, or staking route', async () => {
    const app = Fastify({ logger: false });
    registerEconomicRoutes(app, routeOptions());

    for (const url of [
      '/sign',
      '/relay',
      '/broadcast',
      '/economic/sign',
      '/economic/fees',
      '/wrapper/deposit',
      '/staking/deposit'
    ]) {
      const response = await app.inject({ method: 'POST', url, payload: {} });
      expect(response.statusCode, url).toBe(404);
    }
    await app.close();
  });
});
