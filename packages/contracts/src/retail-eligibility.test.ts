import { toFunctionSelector } from 'viem';
import { describe, expect, it } from 'vitest';
import {
  applyTrackBEligibilityCallback,
  cancelTrackBEligibilityHandoff,
  createTrackBEligibilityHandoff,
  readTrackBEligibilityStatus
} from './retail-eligibility.js';

const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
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
      swapSelector: toFunctionSelector(
        'swapExactInput(address,address,uint256,uint256,address,address,uint256)'
      )
    }
  ],
  schemaVersion: '1.0.0'
} as const;

const request = {
  wallet: address('a'),
  chainId: 46630,
  action: 'swap',
  assetId: policy.assetId,
  assetContract: policy.assetContract,
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  returnPath: '/trade/review',
  schemaVersion: '1.0.0'
} as const;

const session = {
  browserSessionRef: bytes32('7'),
  csrfVerified: true
} as const;

const response = {
  handoffId: bytes32('8'),
  providerId: 'provider:synthetic:eligibility',
  expiresAt: '2026-07-21T16:10:00.000Z',
  schemaVersion: '1.0.0'
} as const;

const callback = {
  handoffId: response.handoffId,
  providerId: response.providerId,
  providerAuthenticationRef: bytes32('9'),
  authenticationVerified: true,
  resultRef: bytes32('a'),
  decision: 'eligible',
  verifiedAt: '2026-07-21T16:01:00.000Z',
  expiresAt: '2026-07-21T16:06:00.000Z',
  schemaVersion: '1.0.0'
} as const;

function createInput() {
  return {
    environment: 'testnet',
    policy,
    request,
    session,
    response,
    now: '2026-07-21T16:00:00.000Z'
  } as const;
}

function createHandoff() {
  const result = createTrackBEligibilityHandoff(createInput());
  if (!result.ok) throw new Error(result.error.reason);
  return result.value;
}

describe('Track B bounded retail eligibility lifecycle', () => {
  it('creates a detached pending handoff bound to the exact request and session', () => {
    const mutable = structuredClone(createInput());
    const result = createTrackBEligibilityHandoff(mutable);

    expect(result).toMatchObject({
      ok: true,
      value: {
        handoffId: response.handoffId,
        providerId: response.providerId,
        browserSessionRef: session.browserSessionRef,
        status: 'pending',
        request,
        createdAt: createInput().now,
        expiresAt: response.expiresAt,
        schemaVersion: '1.0.0'
      }
    });
    if (!result.ok) return;
    (mutable.request as { exactInput: string }).exactInput = '2000';
    (
      mutable.session as { browserSessionRef: `0x${string}` }
    ).browserSessionRef = bytes32('6');
    expect(result.value.request.exactInput).toBe('1000');
    expect(result.value.browserSessionRef).toBe(bytes32('7'));
    expect(Object.isFrozen(result.value)).toBe(true);
    expect(Object.isFrozen(result.value.request)).toBe(true);
  });

  it('rejects raw, identity, credential, unknown, and zero-reference input', () => {
    for (const mutation of [
      { request: { ...request, rawProviderPayload: '{}' } },
      { request: { ...request, identity: { name: 'person' } } },
      { request: { ...request, credential: 'secret' } },
      { response: { ...response, unknown: true } },
      { response: { ...response, handoffId: bytes32('0') } },
      { session: { ...session, browserSessionRef: bytes32('0') } }
    ]) {
      expect(
        createTrackBEligibilityHandoff({ ...createInput(), ...mutation })
      ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    }
  });

  it('rejects accessors, proxies, and cycles without reading private values', () => {
    let reads = 0;
    const accessor = { ...createInput() } as Record<string, unknown>;
    Object.defineProperty(accessor, 'request', {
      enumerable: true,
      get() {
        reads += 1;
        return request;
      }
    });
    expect(createTrackBEligibilityHandoff(accessor)).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
    expect(reads).toBe(0);

    expect(
      createTrackBEligibilityHandoff(new Proxy(createInput(), {}))
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });

    const cyclic = structuredClone(createInput()) as Record<string, unknown>;
    cyclic.self = cyclic;
    expect(createTrackBEligibilityHandoff(cyclic)).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
  });

  it('accepts one exact authenticated eligible callback and returns bounded status', () => {
    const handoff = createHandoff();
    const transition = applyTrackBEligibilityCallback({
      environment: 'testnet',
      policy,
      handoff,
      callback,
      now: '2026-07-21T16:02:00.000Z'
    });

    expect(transition).toMatchObject({
      ok: true,
      value: { status: 'eligible' }
    });
    if (!transition.ok) return;
    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff: transition.value,
        session,
        now: '2026-07-21T16:03:00.000Z'
      })
    ).toEqual({
      ok: true,
      value: {
        status: 'eligible',
        eligibilityId: callback.resultRef,
        wallet: request.wallet,
        chainId: 46630,
        action: 'swap',
        assetId: request.assetId,
        assetContract: request.assetContract,
        tokenIn: request.tokenIn,
        tokenOut: request.tokenOut,
        exactInput: request.exactInput,
        policyId: request.policyId,
        policyVersion: request.policyVersion,
        providerId: callback.providerId,
        verifiedAt: callback.verifiedAt,
        expiresAt: callback.expiresAt,
        schemaVersion: '1.0.0'
      }
    });
    expect(Reflect.ownKeys(transition.value)).not.toContain(
      'providerAuthenticationRef'
    );
  });

  it.each(['ineligible', 'unavailable'] as const)(
    'returns only a bounded %s result',
    (decision) => {
      const transition = applyTrackBEligibilityCallback({
        environment: 'testnet',
        policy,
        handoff: createHandoff(),
        callback: { ...callback, decision },
        now: '2026-07-21T16:02:00.000Z'
      });
      expect(transition).toMatchObject({
        ok: true,
        value: { status: decision }
      });
      if (!transition.ok) return;
      expect(
        readTrackBEligibilityStatus({
          environment: 'testnet',
          policy,
          handoff: transition.value,
          session,
          now: '2026-07-21T16:03:00.000Z'
        })
      ).toEqual({
        ok: true,
        value: {
          status: decision,
          expiresAt: callback.expiresAt,
          schemaVersion: '1.0.0'
        }
      });
    }
  );

  it('rejects unauthenticated, misbound, future, stale, and private callback data', () => {
    const handoff = createHandoff();
    const cases = [
      { callback: { ...callback, authenticationVerified: false } },
      { callback: { ...callback, handoffId: bytes32('1') } },
      { callback: { ...callback, providerId: 'provider:other' } },
      {
        callback: {
          ...callback,
          verifiedAt: '2026-07-21T16:03:00.000Z'
        },
        now: '2026-07-21T16:02:00.000Z'
      },
      {
        callback: {
          ...callback,
          expiresAt: '2026-07-21T16:01:00.000Z'
        }
      },
      { callback: { ...callback, rawProviderPayload: '{}' } },
      { callback: { ...callback, identityDocument: 'private' } },
      { callback: { ...callback, signature: '0x1234' } }
    ];

    for (const candidate of cases) {
      expect(
        applyTrackBEligibilityCallback({
          environment: 'testnet',
          policy,
          handoff,
          now: '2026-07-21T16:02:00.000Z',
          ...candidate
        }).ok
      ).toBe(false);
    }
  });

  it('rejects duplicate and late callbacks without changing the terminal result', () => {
    const first = applyTrackBEligibilityCallback({
      environment: 'testnet',
      policy,
      handoff: createHandoff(),
      callback,
      now: '2026-07-21T16:02:00.000Z'
    });
    if (!first.ok) throw new Error(first.error.reason);

    expect(
      applyTrackBEligibilityCallback({
        environment: 'testnet',
        policy,
        handoff: first.value,
        callback,
        now: '2026-07-21T16:03:00.000Z'
      })
    ).toEqual({ ok: false, error: { reason: 'callback_replayed' } });
    expect(
      applyTrackBEligibilityCallback({
        environment: 'testnet',
        policy,
        handoff: createHandoff(),
        callback,
        now: response.expiresAt
      })
    ).toEqual({ ok: false, error: { reason: 'handoff_expired' } });
  });

  it('rejects forged persisted state before returning eligibility', () => {
    const transitioned = applyTrackBEligibilityCallback({
      environment: 'testnet',
      policy,
      handoff: createHandoff(),
      callback,
      now: '2026-07-21T16:02:00.000Z'
    });
    if (!transitioned.ok) throw new Error(transitioned.error.reason);

    const zeroEligibility = structuredClone(transitioned.value) as Record<
      string,
      unknown
    >;
    (zeroEligibility.result as Record<string, unknown>).eligibilityId =
      bytes32('0');
    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff: zeroEligibility,
        session,
        now: '2026-07-21T16:03:00.000Z'
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });

    const earlyDecision = structuredClone(transitioned.value) as Record<
      string,
      unknown
    >;
    (earlyDecision.result as Record<string, unknown>).verifiedAt =
      '2026-07-21T15:59:00.000Z';
    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff: earlyDecision,
        session,
        now: '2026-07-21T16:03:00.000Z'
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });

    const futureCreated = structuredClone(createHandoff()) as Record<
      string,
      unknown
    >;
    futureCreated.createdAt = '2026-07-21T16:04:00.000Z';
    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff: futureCreated,
        session,
        now: '2026-07-21T16:03:00.000Z'
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
  });

  it('cancels only a pending same-session handoff and derives honest expiry', () => {
    const handoff = createHandoff();
    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff,
        session: { ...session, browserSessionRef: bytes32('6') },
        now: '2026-07-21T16:02:00.000Z'
      })
    ).toEqual({ ok: false, error: { reason: 'session_not_found' } });

    const cancelled = cancelTrackBEligibilityHandoff({
      environment: 'testnet',
      policy,
      handoff,
      session,
      now: '2026-07-21T16:02:00.000Z'
    });
    expect(cancelled).toMatchObject({
      ok: true,
      value: { status: 'cancelled' }
    });

    expect(
      readTrackBEligibilityStatus({
        environment: 'testnet',
        policy,
        handoff,
        session,
        now: response.expiresAt
      })
    ).toEqual({
      ok: true,
      value: {
        status: 'expired',
        expiresAt: response.expiresAt,
        schemaVersion: '1.0.0'
      }
    });
  });
});
