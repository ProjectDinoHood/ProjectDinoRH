import { describe, expect, it } from 'vitest';
import { createTrackBActionPreflightSchemas } from './action-preflight.js';
import * as contracts from './index.js';

const address = (digit: string) => `0x${digit.repeat(40)}`;
const bytes32 = (digit: string) => `0x${digit.repeat(64)}`;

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

const wallet = address('7');
const now = '2026-07-21T12:00:00.000Z';
const later = '2026-07-21T12:00:30.000Z';

function request() {
  return {
    actionId: bytes32('a'),
    wallet,
    chainId: 46630,
    action: 'swap' as const,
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
    schemaVersion: '1.0.0' as const
  };
}

function obligation() {
  return {
    obligationId: 'obligation:input-token',
    assetId: policy.assetId,
    token: policy.tokenIn,
    amount: '1000',
    balanceKind: 'public_spendable',
    feeMode: 'not_applicable',
    schemaVersion: '1.0.0' as const
  };
}

function observation(balance = '2000') {
  return {
    wallet,
    chainId: 46630,
    token: policy.tokenIn,
    spendableBalance: balance,
    blockNumber: '100',
    blockHash: bytes32('b'),
    source: 'public_rpc' as const,
    observedAt: now,
    expiresAt: later,
    schemaVersion: '1.0.0' as const
  };
}

function availableResponse() {
  return {
    status: 'available' as const,
    actionId: bytes32('a'),
    wallet,
    chainId: 46630,
    action: 'swap' as const,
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
    obligations: [obligation()],
    observations: [observation()],
    directorySnapshotId: 'directory:synthetic:1',
    economicReleaseId: 'release:synthetic:false:1',
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    checkedAt: now,
    expiresAt: later,
    schemaVersion: '1.0.0' as const
  };
}

describe('Track B action preflight contract', () => {
  it('exports the read-only preflight boundary', () => {
    expect(contracts.createTrackBActionPreflightSchemas).toBe(
      createTrackBActionPreflightSchemas
    );
  });

  it('requires one exact input-token action without authorization data', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    expect(schemas).toMatchObject({ environment: 'testnet', chainId: 46630 });
    expect(schemas.requestSchema.parse(request())).toEqual(request());
    for (const prohibited of [
      { eligibilityId: bytes32('c') },
      { authorization: 'prohibited' },
      { allowance: '1000' },
      { calldata: '0x12345678' },
      { transaction: { to: address('3') } }
    ]) {
      expect(() =>
        schemas.requestSchema.parse({ ...request(), ...prohibited })
      ).toThrow();
    }
  });

  it('freezes exactly one fee-free obligation', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    const obligations = schemas.obligationsForRequestSchema(request());
    expect(obligations.parse([obligation()])).toEqual([obligation()]);
    expect(() => obligations.parse([])).toThrow();
    expect(() => obligations.parse([obligation(), obligation()])).toThrow();
    expect(() =>
      obligations.parse([{ ...obligation(), feeMode: 'protocol_fee' }])
    ).toThrow();
    expect(() =>
      obligations.parse([{ ...obligation(), amount: '1001' }])
    ).toThrow();
  });

  it('accepts a complete available result at one public reference block', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    const responseSchema = schemas.responseForRequestSchema(request());
    expect(responseSchema.parse(availableResponse())).toEqual(
      availableResponse()
    );
    expect(() =>
      responseSchema.parse({
        ...availableResponse(),
        observations: [observation('999')]
      })
    ).toThrow();
    expect(() =>
      responseSchema.parse({
        ...availableResponse(),
        observations: [{ ...observation(), blockHash: bytes32('c') }]
      })
    ).toThrow();
    expect(() =>
      responseSchema.parse({
        ...availableResponse(),
        checkedAt: '2026-07-21T12:00:31.000Z',
        expiresAt: '2026-07-21T12:01:00.000Z'
      })
    ).toThrow();
    const unavailable = {
      ...availableResponse(),
      status: 'blocked',
      reason: 'balance_unavailable',
      observations: []
    } as const;
    expect(responseSchema.parse(unavailable)).toEqual(unavailable);
    expect(() =>
      responseSchema.parse({ ...availableResponse(), exactInput: '1001' })
    ).toThrow();
  });

  it('returns bounded blocked evidence instead of partial availability', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    const responseSchema = schemas.responseForRequestSchema(request());
    const blocked = {
      ...availableResponse(),
      status: 'blocked',
      reason: 'insufficient_balance',
      observations: [observation('999')]
    } as const;
    expect(responseSchema.parse(blocked)).toEqual(blocked);
    expect(() =>
      responseSchema.parse({
        ...blocked,
        observations: [observation('1000')]
      })
    ).toThrow();
  });

  it('rejects wrong environment, token, wallet, and stale windows', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    const responseSchema = schemas.responseForRequestSchema(request());
    for (const invalid of [
      { ...availableResponse(), chainId: 4663 },
      {
        ...availableResponse(),
        observations: [{ ...observation(), wallet: address('8') }]
      },
      {
        ...availableResponse(),
        observations: [{ ...observation(), token: address('8') }]
      },
      { ...availableResponse(), expiresAt: now }
    ]) {
      expect(() => responseSchema.parse(invalid)).toThrow();
    }
  });

  it('rejects hostile input without invoking accessors', () => {
    const schemas = createTrackBActionPreflightSchemas('testnet', policy);
    expect(() =>
      schemas.requestSchema.parse(new Proxy(request(), {}))
    ).toThrow();
    const cyclic: Record<string, unknown> = { ...request() };
    cyclic.self = cyclic;
    expect(() => schemas.requestSchema.parse(cyclic)).toThrow();
    let calls = 0;
    const accessor = { ...request() } as Record<string, unknown>;
    Object.defineProperty(accessor, 'wallet', {
      enumerable: true,
      get() {
        calls += 1;
        return wallet;
      }
    });
    expect(() => schemas.requestSchema.parse(accessor)).toThrow();
    expect(calls).toBe(0);
  });
});
