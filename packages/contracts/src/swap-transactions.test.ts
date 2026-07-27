import {
  decodeFunctionData,
  encodeFunctionData,
  toFunctionSelector
} from 'viem';
import { describe, expect, it } from 'vitest';
import { buildTrackBVenueQuoteComparison } from './venue-quotes.js';
import {
  prepareTrackBSwapTransactionPlan,
  type TrackBSwapPlanPreparationInput
} from './swap-transactions.js';
import type {
  TrackBDexCalldataCodec,
  TrackBSwapCallArguments
} from './track-b-router.js';
import { createTrackBRouterSchemas } from './track-b-router.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const swapAbi = [
  {
    type: 'function',
    name: 'swapExactInput',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'exactInput', type: 'uint256' },
      { name: 'minimumOutput', type: 'uint256' },
      { name: 'recipient', type: 'address' },
      { name: 'refundRecipient', type: 'address' },
      { name: 'deadline', type: 'uint256' }
    ],
    outputs: []
  }
] as const;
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
const wallet = address('7');
const quoteRequest = {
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
  deadline: '2026-07-21T17:10:00.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
} as const;

const comparison = {
  comparisonReferenceBlock: '100',
  comparisonObservedAt: '2026-07-21T17:00:01.000Z',
  comparisonExpiresAt: '2026-07-21T17:00:31.000Z'
} as const;
const requestFingerprint = createTrackBRouterSchemas(
  'testnet',
  policy
).hashQuoteRequest(quoteRequest);
const quoteResult = buildTrackBVenueQuoteComparison({
  environment: 'testnet',
  policy,
  request: quoteRequest,
  ...comparison,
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
      referenceBlock: comparison.comparisonReferenceBlock,
      observedAt: comparison.comparisonObservedAt,
      expiresAt: comparison.comparisonExpiresAt,
      schemaVersion: '1.0.0'
    }
  ],
  schemaVersion: '1.0.0'
});

const selection = {
  selectionId: bytes32('d'),
  requestFingerprint,
  venueId: policy.approvedVenues[0].venueId,
  quoteId: 'quote:synthetic:a',
  selectedAt: '2026-07-21T17:00:02.000Z',
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
} as const;
const referenceBlockHash = bytes32('e');
const preflightRequest = {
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
  deadline: quoteRequest.deadline,
  referenceBlockNumber: comparison.comparisonReferenceBlock,
  referenceBlockHash,
  policyId: policy.policyId,
  policyVersion: policy.policyVersion,
  schemaVersion: '1.0.0'
} as const;
const preflightResult = {
  status: 'available',
  ...preflightRequest,
  obligations: [
    {
      obligationId: 'obligation:input-token',
      assetId: policy.assetId,
      token: policy.tokenIn,
      amount: quoteRequest.exactInput,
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
      blockNumber: comparison.comparisonReferenceBlock,
      blockHash: referenceBlockHash,
      source: 'public_rpc',
      observedAt: comparison.comparisonObservedAt,
      expiresAt: comparison.comparisonExpiresAt,
      schemaVersion: '1.0.0'
    }
  ],
  directorySnapshotId: 'directory:synthetic:1',
  economicReleaseId: 'release:synthetic:track-b:1',
  checkedAt: '2026-07-21T17:00:02.000Z',
  expiresAt: comparison.comparisonExpiresAt
} as const;
const releaseState = {
  releaseId: preflightResult.economicReleaseId,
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
  observedAt: comparison.comparisonObservedAt,
  expiresAt: comparison.comparisonExpiresAt,
  schemaVersion: '1.0.0'
} as const;

const codec: TrackBDexCalldataCodec = {
  venueId: policy.approvedVenues[0].venueId,
  adapterId: policy.approvedVenues[0].adapterId,
  decode(data) {
    const decoded = decodeFunctionData({ abi: swapAbi, data });
    if (decoded.functionName !== 'swapExactInput') {
      throw new Error('Unexpected synthetic function.');
    }
    const [
      tokenIn,
      tokenOut,
      exactInput,
      minimumOutput,
      recipient,
      refundRecipient,
      deadline
    ] = decoded.args;
    return {
      tokenIn,
      tokenOut,
      exactInput: exactInput.toString(),
      minimumOutput: minimumOutput.toString(),
      recipient,
      refundRecipient,
      deadline: new Date(Number(deadline) * 1000).toISOString()
    };
  },
  encode(arguments_: TrackBSwapCallArguments) {
    return encodeFunctionData({
      abi: swapAbi,
      functionName: 'swapExactInput',
      args: [
        arguments_.tokenIn as `0x${string}`,
        arguments_.tokenOut as `0x${string}`,
        BigInt(arguments_.exactInput),
        BigInt(arguments_.minimumOutput),
        arguments_.recipient as `0x${string}`,
        arguments_.refundRecipient as `0x${string}`,
        BigInt(Date.parse(arguments_.deadline) / 1000)
      ]
    });
  }
};

function allowance(
  amount = '0',
  behavior:
    | 'standard'
    | 'reset_required'
    | 'permit_required'
    | 'unsupported' = 'standard'
) {
  return {
    wallet,
    chainId: 46630,
    token: policy.tokenIn,
    spender: policy.approvedVenues[0].spender,
    allowance: amount,
    behavior,
    blockNumber: comparison.comparisonReferenceBlock,
    blockHash: referenceBlockHash,
    observedAt: comparison.comparisonObservedAt,
    expiresAt: comparison.comparisonExpiresAt,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0'
  } as const;
}

const identifiers = {
  strategy: 'approve_exact_then_swap',
  planId: bytes32('f'),
  approveStepId: 'step:approve:exact',
  swapStepId: 'step:swap',
  schemaVersion: '1.0.0'
} as const;

function input(
  overrides: Partial<TrackBSwapPlanPreparationInput> = {}
): TrackBSwapPlanPreparationInput {
  return {
    environment: 'testnet',
    policy,
    quoteRequest,
    quoteResult,
    selection,
    preflightRequest,
    preflightResult,
    releaseState,
    allowanceObservation: allowance(),
    identifiers,
    createdAt: '2026-07-21T17:00:03.000Z',
    expiresAt: '2026-07-21T17:00:20.000Z',
    schemaVersion: '1.0.0',
    ...overrides
  };
}

function prepare(
  overrides: Partial<TrackBSwapPlanPreparationInput> = {},
  submittedCodec: TrackBDexCalldataCodec = codec
) {
  return prepareTrackBSwapTransactionPlan(
    input(overrides),
    submittedCodec,
    new Date('2026-07-21T17:00:03.000Z')
  );
}

describe('Track B deterministic swap transaction preparation', () => {
  it('builds the exact approval then wallet-owned swap sequence', () => {
    const result = prepare();
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;

    expect(result.value.steps.map((step) => step.kind)).toEqual([
      'approve_exact',
      'swap'
    ]);
    expect(result.value.steps.every((step) => step.value === '0x0')).toBe(true);
    expect(result.value.steps.every((step) => step.from === wallet)).toBe(true);
    expect(result.value.steps[0]).toMatchObject({
      to: policy.tokenIn,
      spender: policy.approvedVenues[0].spender,
      amount: quoteRequest.exactInput
    });
    expect(result.value.steps[1]).toMatchObject({
      to: policy.approvedVenues[0].router,
      recipient: wallet,
      refundRecipient: wallet,
      exactInput: quoteRequest.exactInput,
      minimumOutput: '2475'
    });
    for (const prohibited of [
      'authorization',
      'signature',
      'signedTransaction',
      'privateKey',
      'broadcast'
    ]) {
      expect(Reflect.ownKeys(result.value)).not.toContain(prohibited);
    }
    expect(Object.isFrozen(result.value)).toBe(true);
    expect(Object.isFrozen(result.value.steps)).toBe(true);
  });

  it('builds swap-only when exact allowance is already sufficient', () => {
    const result = prepare({
      allowanceObservation: allowance('1000'),
      identifiers: {
        strategy: 'swap_only',
        planId: bytes32('f'),
        swapStepId: 'step:swap',
        schemaVersion: '1.0.0'
      }
    });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.value.steps.map((step) => step.kind)).toEqual(['swap']);
      expect(result.value.steps[0].prerequisiteStepId).toBeNull();
    }
  });

  it('builds reset, exact approval, and swap only for reset-required tokens', () => {
    const result = prepare({
      allowanceObservation: allowance('1', 'reset_required'),
      identifiers: {
        strategy: 'reset_approve_exact_then_swap',
        planId: bytes32('f'),
        resetStepId: 'step:approve:reset',
        approveStepId: 'step:approve:exact',
        swapStepId: 'step:swap',
        schemaVersion: '1.0.0'
      }
    });
    expect(result).toMatchObject({ ok: true });
    if (result.ok) {
      expect(result.value.steps.map((step) => step.kind)).toEqual([
        'approve_reset',
        'approve_exact',
        'swap'
      ]);
      expect(result.value.steps[0]).toMatchObject({ amount: '0' });
      expect(result.value.steps[1]).toMatchObject({ amount: '1000' });
    }
  });

  it.each([
    ['permit_required', 'permit_required'],
    ['unsupported', 'unsupported_token']
  ] as const)(
    'blocks %s tokens without returning steps',
    (behavior, reason) => {
      expect(
        prepare({ allowanceObservation: allowance('0', behavior) })
      ).toEqual({ ok: false, error: { reason } });
    }
  );

  it('requires an explicit available user selection and matching strategy IDs', () => {
    for (const overrides of [
      { selection: undefined },
      {
        selection: {
          ...selection,
          venueId: 'venue:synthetic:not-approved',
          quoteId: 'quote:missing'
        }
      },
      {
        identifiers: {
          strategy: 'swap_only',
          planId: bytes32('f'),
          swapStepId: 'step:swap',
          schemaVersion: '1.0.0'
        }
      },
      { identifiers: { ...identifiers, planId: bytes32('0') } }
    ]) {
      expect(
        prepare(overrides as Partial<TrackBSwapPlanPreparationInput>)
      ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    }
  });

  it('rejects an extra quote slot when the comparison builder is bypassed', () => {
    const first = quoteResult.quotes[0];
    if (first.status !== 'available')
      throw new Error('Expected available quote.');
    expect(
      prepare({
        quoteResult: {
          ...quoteResult,
          quotes: [
            first,
            {
              ...first,
              quoteId: 'quote:synthetic:extra'
            }
          ]
        } as never
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
  });

  it('rejects edited amount, slippage, deadline, preflight, and allowance evidence', () => {
    for (const overrides of [
      { quoteRequest: { ...quoteRequest, exactInput: '1001' } },
      { quoteRequest: { ...quoteRequest, slippageBps: 101 } },
      {
        quoteRequest: {
          ...quoteRequest,
          deadline: '2026-07-21T17:11:00.000Z'
        }
      },
      {
        preflightResult: {
          ...preflightResult,
          observations: [
            { ...preflightResult.observations[0], spendableBalance: '999' }
          ]
        }
      },
      {
        allowanceObservation: {
          ...allowance(),
          spender: address('9')
        }
      }
    ]) {
      expect(
        prepare(overrides as Partial<TrackBSwapPlanPreparationInput>)
      ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    }
  });

  it('requires trusted current time and the exact current entry release', () => {
    expect(
      prepareTrackBSwapTransactionPlan(
        input(),
        codec,
        new Date('2026-07-21T17:00:02.000Z')
      )
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    expect(
      prepare({
        releaseState: {
          ...releaseState,
          releaseId: 'release:synthetic:replacement:2'
        }
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    expect(
      prepare({
        releaseState: {
          ...releaseState,
          state: {
            state: 'cold',
            newEntryAllowed: false,
            exitEntitlementsRemainValid: false,
            requiredDependencies: []
          }
        }
      })
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
  });

  it('rejects a mismatched, generic, or recipient-redirecting codec', () => {
    expect(prepare({}, { ...codec, adapterId: 'adapter:other' })).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
    expect(
      prepare({}, {
        ...codec,
        arbitraryCall: true
      } as TrackBDexCalldataCodec)
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });

    const redirectingCodec: TrackBDexCalldataCodec = {
      ...codec,
      encode(arguments_) {
        return codec.encode({ ...arguments_, recipient: address('8') });
      }
    };
    expect(prepare({}, redirectingCodec)).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
  });

  it('rejects unknown authority, signing, relay, fee, and arbitrary-call input', () => {
    for (const prohibited of [
      { authorization: bytes32('1') },
      { signature: '0x1234' },
      { signedTransaction: '0x1234' },
      { broadcast: true },
      { protocolFee: '1' },
      { calldata: '0x1234' },
      { target: address('8') }
    ]) {
      expect(
        prepareTrackBSwapTransactionPlan(
          { ...input(), ...prohibited },
          codec,
          new Date('2026-07-21T17:00:03.000Z')
        )
      ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    }
  });

  it('rejects accessors, proxies, and cycles without reading private input', () => {
    let reads = 0;
    const accessor = { ...input() } as Record<string, unknown>;
    Object.defineProperty(accessor, 'quoteResult', {
      enumerable: true,
      get() {
        reads += 1;
        return quoteResult;
      }
    });
    expect(
      prepareTrackBSwapTransactionPlan(
        accessor,
        codec,
        new Date('2026-07-21T17:00:03.000Z')
      )
    ).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
    expect(reads).toBe(0);
    expect(
      prepareTrackBSwapTransactionPlan(
        new Proxy(input(), {}),
        codec,
        new Date('2026-07-21T17:00:03.000Z')
      )
    ).toEqual({ ok: false, error: { reason: 'request_mismatch' } });
    const cyclic = structuredClone(input()) as Record<string, unknown>;
    cyclic.self = cyclic;
    expect(
      prepareTrackBSwapTransactionPlan(
        cyclic,
        codec,
        new Date('2026-07-21T17:00:03.000Z')
      )
    ).toEqual({
      ok: false,
      error: { reason: 'request_mismatch' }
    });
  });
});
