import type {
  TrackBRouterPolicy,
  TrackBRouterServices
} from '@project-dino/contracts';
import { approvedAaplTrackBPolicy } from '@project-dino/contracts';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createEconomicRuntime } from './economic-runtime.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;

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
const uniswapPolicy = approvedAaplTrackBPolicy;

function services(): TrackBRouterServices {
  return {
    directory: {
      list: () => Promise.reject(new Error('not used')),
      detail: () => Promise.reject(new Error('not used')),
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
    release: { getState: () => Promise.reject(new Error('not used')) }
  };
}

describe('Track B economic runtime', () => {
  it('is cold by default and contains no route options', () => {
    const runtime = createEconomicRuntime({
      mode: 'cold',
      nodeEnvironment: 'production'
    });

    expect(runtime).toEqual({ state: 'cold' });
    expect(runtime).not.toHaveProperty('routes');
    expect(Object.isFrozen(runtime)).toBe(true);
  });

  it('creates explicit local synthetic composition only in test or development', async () => {
    const runtime = createEconomicRuntime({
      mode: 'local_synthetic',
      nodeEnvironment: 'test',
      environment: 'testnet',
      policy,
      origin: 'https://app.example.test',
      services: services(),
      callbackAuthenticator: {
        authenticate: () => Promise.resolve(null)
      },
      clock: () => new Date('2026-07-21T17:00:02.000Z'),
      sessionRandomBytes: () => new Uint8Array(32).fill(7)
    });

    expect(runtime.state).toBe('entry_and_exit');
    if (runtime.state !== 'entry_and_exit') throw new Error('unreachable');
    expect(runtime.routes.allowedOrigins).toEqual(['https://app.example.test']);
    expect(runtime.routes.services).toBeDefined();
    expect(runtime.receiptObservation).toBe(runtime.routes.services.receipts);

    const app = buildApp({ economic: runtime.routes });
    const response = await app.inject({
      method: 'GET',
      url: '/directory/assets?limit=1'
    });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ error: 'dependency_unavailable' });
    await app.close();
  });

  it('rejects every synthetic composition attempt in production', () => {
    expect(() =>
      createEconomicRuntime({
        mode: 'local_synthetic',
        nodeEnvironment: 'production',
        environment: 'testnet',
        policy,
        origin: 'https://app.example.test',
        services: services(),
        callbackAuthenticator: {
          authenticate: () => Promise.resolve(null)
        }
      })
    ).toThrow('Local synthetic economic runtime is unavailable in production.');
  });

  it.each(['development', 'production'] as const)(
    'composes the approved mainnet Uniswap runtime in %s',
    (nodeEnvironment) => {
      const runtime = createEconomicRuntime({
        mode: 'uniswap_live',
        nodeEnvironment,
        environment: 'mainnet',
        policy: uniswapPolicy,
        origin: 'https://app.example.test',
        services: services(),
        rpcProviderCount: 1,
        callbackAuthenticator: {
          authenticate: () => Promise.resolve(null)
        }
      });

      expect(runtime.state).toBe('entry_and_exit');
      if (runtime.state !== 'entry_and_exit') throw new Error('unreachable');
      expect(runtime.mode).toBe('uniswap_live');
      expect(runtime.nodeEnvironment).toBe(nodeEnvironment);
      expect(runtime.routes.policy.approvedVenues).toHaveLength(1);
      expect(runtime.routes.policy.approvedVenues[0]?.venueId).toBe(
        'venue:uniswap:v3'
      );
    }
  );

  it('composes multiple exact Uniswap market policies without widening either one', () => {
    const secondPolicy = {
      ...uniswapPolicy,
      assetId: `0x${'9'.repeat(64)}`,
      assetContract: address('9'),
      tokenOut: address('9')
    } satisfies TrackBRouterPolicy;
    const runtime = createEconomicRuntime({
      mode: 'uniswap_live',
      nodeEnvironment: 'development',
      environment: 'mainnet',
      policies: [uniswapPolicy, secondPolicy],
      origin: 'https://app.example.test',
      services: services(),
      rpcProviderCount: 1,
      callbackAuthenticator: {
        authenticate: () => Promise.resolve(null)
      }
    });

    expect(runtime.state).toBe('entry_and_exit');
    if (runtime.state !== 'entry_and_exit') throw new Error('unreachable');
    expect(runtime.routes.policies).toHaveLength(2);
    expect(runtime.routes.policies.map(({ assetId }) => assetId)).toEqual([
      uniswapPolicy.assetId,
      secondPolicy.assetId
    ]);
  });

  it('rejects Rialto or noncanonical Uniswap composition', () => {
    for (const candidate of [
      {
        ...uniswapPolicy,
        approvedVenues: [
          { ...uniswapPolicy.approvedVenues[0], venueId: 'venue:rialto' }
        ]
      },
      {
        ...uniswapPolicy,
        approvedVenues: [
          { ...uniswapPolicy.approvedVenues[0], spender: address('4') }
        ]
      }
    ]) {
      expect(() =>
        createEconomicRuntime({
          mode: 'uniswap_live',
          nodeEnvironment: 'development',
          environment: 'mainnet',
          policy: candidate as TrackBRouterPolicy,
          origin: 'https://app.example.test',
          services: services(),
          rpcProviderCount: 1,
          callbackAuthenticator: {
            authenticate: () => Promise.resolve(null)
          }
        })
      ).toThrow();
    }
  });

  it('rejects incomplete synthetic dependencies instead of falling back', () => {
    const incomplete = {
      ...services(),
      quotes: undefined
    } as unknown as TrackBRouterServices;

    expect(() =>
      createEconomicRuntime({
        mode: 'local_synthetic',
        nodeEnvironment: 'test',
        environment: 'testnet',
        policy,
        origin: 'https://app.example.test',
        services: incomplete,
        callbackAuthenticator: {
          authenticate: () => Promise.resolve(null)
        }
      })
    ).toThrow('Economic synthetic dependencies are incomplete.');
  });
});
