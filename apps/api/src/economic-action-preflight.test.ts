import { describe, expect, it, vi } from 'vitest';
import type {
  TrackBActionObligationPolicy,
  TrackBActionPreflightRequest,
  TrackBSpendableBalanceObserver
} from '@project-dino/contracts';
import {
  EconomicActionPreflightError,
  createTrackBEconomicActionPreflight,
  type TrackBPreflightDirectorySnapshotSource
} from './economic-action-preflight.js';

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
const checkedAt = '2026-07-21T12:00:10.000Z';
const resolves =
  <Value>(value: Value) =>
  () =>
    Promise.resolve(value);

function request(): TrackBActionPreflightRequest {
  return {
    actionId: bytes32('a'),
    wallet,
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
  };
}

function obligation() {
  return {
    obligationId: 'obligation:input-token' as const,
    assetId: policy.assetId,
    token: policy.tokenIn,
    amount: '1000',
    balanceKind: 'public_spendable' as const,
    feeMode: 'not_applicable' as const,
    schemaVersion: '1.0.0' as const
  };
}

function directorySnapshot(overrides: Record<string, unknown> = {}) {
  return {
    observationId: 'directory:synthetic:1',
    environment: 'testnet',
    chainId: 46630,
    registryId: 'registry:synthetic:1',
    registryEntryId: 'entry:synthetic:1',
    assetId: policy.assetId,
    contractAddress: policy.assetContract,
    codeHash: bytes32('1'),
    name: 'Synthetic Stock',
    symbol: 'SYN',
    decimals: 18,
    sourceIds: ['provider:synthetic:a', 'provider:synthetic:b'],
    referenceBlock: '100',
    referenceHash: bytes32('b'),
    observedAt: '2026-07-21T12:00:00.000Z',
    expiresAt: '2026-07-21T12:00:45.000Z',
    economicallyEligible: false,
    schemaVersion: '1.0.0',
    state: 'verified',
    reason: 'exact_provider_agreement',
    ...overrides
  };
}

const requiredDependencies = [
  'action_preflight',
  'allowance_observer',
  'dex_calldata_codec',
  'directory',
  'eligibility_provider',
  'receipt_observer',
  'rpc',
  'uniswap_v3_quote'
];

function releaseState(overrides: Record<string, unknown> = {}) {
  return {
    releaseId: 'release:synthetic:1',
    track: 'track_b',
    environment: 'testnet',
    chainId: 46630,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    state: {
      state: 'entry_and_exit',
      newEntryAllowed: true,
      exitEntitlementsRemainValid: false,
      requiredDependencies
    },
    observedAt: '2026-07-21T11:59:50.000Z',
    expiresAt: '2026-07-21T12:00:40.000Z',
    schemaVersion: '1.0.0',
    ...overrides
  };
}

function balance(
  balanceAmount = '2000',
  overrides: Record<string, unknown> = {}
) {
  return {
    wallet,
    chainId: 46630,
    token: policy.tokenIn,
    spendableBalance: balanceAmount,
    blockNumber: '100',
    blockHash: bytes32('b'),
    source: 'public_rpc',
    observedAt: '2026-07-21T12:00:05.000Z',
    expiresAt: '2026-07-21T12:00:30.000Z',
    schemaVersion: '1.0.0',
    ...overrides
  };
}

function dependencies(
  input: {
    directory?: () => Promise<unknown>;
    obligations?: () => Promise<unknown>;
    balance?: () => Promise<unknown>;
    release?: () => Promise<unknown>;
    dependencyTimeoutMs?: number;
  } = {}
) {
  const directoryRead = vi.fn(input.directory ?? resolves(directorySnapshot()));
  const directory = {
    getSnapshot: directoryRead
  } satisfies TrackBPreflightDirectorySnapshotSource;
  const obligationRead = vi.fn(input.obligations ?? resolves([obligation()]));
  const obligations = {
    obligations: obligationRead
  } as unknown as TrackBActionObligationPolicy;
  const balanceRead = vi.fn(input.balance ?? resolves(balance()));
  const balances = {
    observe: balanceRead
  } as unknown as TrackBSpendableBalanceObserver;
  const releaseRead = vi.fn(input.release ?? resolves(releaseState()));
  const release = {
    getState: releaseRead
  };
  const port = createTrackBEconomicActionPreflight({
    environment: 'testnet',
    policy,
    directory,
    obligationPolicy: obligations,
    balanceObserver: balances,
    releaseState: release as never,
    now: () => new Date(checkedAt),
    dependencyTimeoutMs: input.dependencyTimeoutMs ?? 50
  });
  return {
    port,
    directoryRead,
    obligationRead,
    balanceRead,
    releaseRead
  };
}

describe('Track B economic action preflight coordinator', () => {
  it('returns one complete read-only result bound to exact fresh evidence', async () => {
    const { port, directoryRead, obligationRead, balanceRead, releaseRead } =
      dependencies();

    await expect(port.preflight(request())).resolves.toEqual({
      status: 'available',
      ...request(),
      obligations: [obligation()],
      observations: [balance()],
      directorySnapshotId: 'directory:synthetic:1',
      economicReleaseId: 'release:synthetic:1',
      checkedAt,
      expiresAt: '2026-07-21T12:00:30.000Z',
      schemaVersion: '1.0.0'
    });
    expect(directoryRead).toHaveBeenCalledWith({
      environment: 'testnet',
      chainId: 46630,
      assetId: policy.assetId,
      referenceBlockNumber: '100',
      referenceBlockHash: bytes32('b')
    });
    expect(releaseRead).toHaveBeenCalledWith({
      track: 'track_b',
      environment: 'testnet',
      chainId: 46630,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion
    });
    expect(obligationRead).toHaveBeenCalledWith(request());
    expect(balanceRead).toHaveBeenCalledWith({
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      blockNumber: '100',
      blockHash: bytes32('b')
    });

    const result = await port.preflight(request());
    expect(JSON.stringify(result)).not.toMatch(
      /eligibility|authorization|allowance|approval|calldata|transaction/i
    );
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('returns blocked before any approval when the exact balance is insufficient', async () => {
    const { port } = dependencies({ balance: resolves(balance('999')) });

    await expect(port.preflight(request())).resolves.toMatchObject({
      status: 'blocked',
      reason: 'insufficient_balance',
      obligations: [obligation()],
      observations: [balance('999')]
    });
  });

  it.each([
    ['provider error', () => Promise.reject(new Error('secret rpc url'))],
    ['malformed', resolves({ rawProviderPayload: 'secret' })],
    [
      'future',
      resolves(balance('2000', { observedAt: '2026-07-21T12:00:11.000Z' }))
    ],
    [
      'stale',
      resolves(balance('2000', { expiresAt: '2026-07-21T12:00:10.000Z' }))
    ],
    ['wrong wallet', resolves(balance('2000', { wallet: address('8') }))],
    ['wrong token', resolves(balance('2000', { token: address('8') }))],
    ['wrong block', resolves(balance('2000', { blockNumber: '101' }))],
    ['wrong hash', resolves(balance('2000', { blockHash: bytes32('c') }))]
  ])(
    'maps %s balance evidence to a bounded unavailable result',
    async (_name, read) => {
      const { port } = dependencies({ balance: read });

      const result = await port.preflight(request());
      expect(result).toMatchObject({
        status: 'blocked',
        reason: 'balance_unavailable',
        observations: []
      });
      expect(JSON.stringify(result)).not.toContain('secret');
    }
  );

  it.each([
    [
      'directory asset',
      resolves(directorySnapshot({ assetId: 'asset:other' }))
    ],
    [
      'directory contract',
      resolves(directorySnapshot({ contractAddress: address('9') }))
    ],
    ['directory block', resolves(directorySnapshot({ referenceBlock: '101' }))],
    [
      'directory hash',
      resolves(directorySnapshot({ referenceHash: bytes32('c') }))
    ],
    ['directory stale', resolves(directorySnapshot({ expiresAt: checkedAt }))],
    [
      'directory future',
      resolves(directorySnapshot({ observedAt: '2026-07-21T12:00:11.000Z' }))
    ],
    [
      'directory state',
      resolves(directorySnapshot({ state: 'stale', reason: 'expired' }))
    ]
  ])('fails closed for wrong-scope %s evidence', async (_name, read) => {
    const { port } = dependencies({ directory: read });

    await expect(port.preflight(request())).rejects.toMatchObject({
      name: 'EconomicActionPreflightError',
      reason: 'dependency_unavailable',
      message: 'Economic action preflight is unavailable.'
    });
  });

  it.each([
    ['release scope', resolves(releaseState({ policyId: 'policy:other:1' }))],
    ['release stale', resolves(releaseState({ expiresAt: checkedAt }))],
    [
      'release future',
      resolves(releaseState({ observedAt: '2026-07-21T12:00:11.000Z' }))
    ],
    [
      'release cold',
      resolves(
        releaseState({
          state: {
            state: 'cold',
            newEntryAllowed: false,
            exitEntitlementsRemainValid: false,
            requiredDependencies: []
          }
        })
      )
    ],
    ['obligation missing', resolves([])],
    ['obligation amount', resolves([{ ...obligation(), amount: '1001' }])],
    ['obligation extra', resolves([obligation(), obligation()])]
  ])(
    'fails closed for malformed or incomplete %s evidence',
    async (name, read) => {
      const deps = name.startsWith('obligation')
        ? dependencies({ obligations: read })
        : dependencies({ release: read });

      await expect(deps.port.preflight(request())).rejects.toBeInstanceOf(
        EconomicActionPreflightError
      );
      await expect(deps.port.preflight(request())).rejects.not.toThrow(
        /policy:other|secret|Zod|parse/i
      );
    }
  );

  it('rejects hostile requests before invoking any dependency', async () => {
    const deps = dependencies();
    const hostile = { ...request(), eligibilityId: bytes32('e') };

    await expect(deps.port.preflight(hostile as never)).rejects.toMatchObject({
      reason: 'request_mismatch'
    });
    expect(deps.directoryRead).not.toHaveBeenCalled();
    expect(deps.obligationRead).not.toHaveBeenCalled();
    expect(deps.balanceRead).not.toHaveBeenCalled();
    expect(deps.releaseRead).not.toHaveBeenCalled();
  });

  it('bounds dependency waits without exposing timeout errors', async () => {
    const never = () => new Promise<never>(() => undefined);
    const unavailableBalance = dependencies({
      balance: never,
      dependencyTimeoutMs: 5
    });
    await expect(
      unavailableBalance.port.preflight(request())
    ).resolves.toMatchObject({
      status: 'blocked',
      reason: 'balance_unavailable'
    });

    const unavailableDirectory = dependencies({
      directory: never,
      dependencyTimeoutMs: 5
    });
    await expect(
      unavailableDirectory.port.preflight(request())
    ).rejects.toMatchObject({
      reason: 'dependency_unavailable',
      message: 'Economic action preflight is unavailable.'
    });
  });

  it('caps expiry by every evidence window and policy freshness', async () => {
    const { port } = dependencies({
      directory: resolves(
        directorySnapshot({ expiresAt: '2026-07-21T12:00:20.000Z' })
      ),
      balance: resolves(
        balance('2000', { expiresAt: '2026-07-21T12:00:35.000Z' })
      )
    });

    await expect(port.preflight(request())).resolves.toMatchObject({
      status: 'available',
      expiresAt: '2026-07-21T12:00:20.000Z'
    });
  });
});
