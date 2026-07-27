import { describe, expect, it } from 'vitest';
import {
  decodeFunctionData,
  encodeFunctionData,
  keccak256,
  toHex,
  toFunctionSelector
} from 'viem';
import * as contracts from './index.js';
import { createTrackBActionPreflightSchemas } from './action-preflight.js';
import {
  canContinueTrackBPlan,
  createTrackBRouterSchemas,
  deriveTrackBMinimumOutput,
  selectTrackBAllowanceStrategy,
  trackBRouterRoutes
} from './track-b-router.js';

const address = (digit: string) => `0x${digit.repeat(40)}`;
const bytes32 = (digit: string) => `0x${digit.repeat(64)}`;
const approveAbi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' }
    ],
    outputs: [{ name: '', type: 'bool' }]
  }
] as const;
const approvalData = (spender: string, amount: bigint) =>
  encodeFunctionData({
    abi: approveAbi,
    functionName: 'approve',
    args: [spender as `0x${string}`, amount]
  });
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
const syntheticSwapSelector = toFunctionSelector(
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
      swapSelector: syntheticSwapSelector
    }
  ],
  schemaVersion: '1.0.0'
} as const;

const wallet = address('7');
const now = '2026-07-21T12:00:00.000Z';
const soon = '2026-07-21T12:00:30.000Z';
const planExpiry = '2026-07-21T12:02:00.000Z';
const later = '2026-07-21T12:10:00.000Z';
const swapArguments = (recipient = wallet) => ({
  tokenIn: policy.tokenIn,
  tokenOut: policy.tokenOut,
  exactInput: '1000',
  minimumOutput: '2475',
  recipient,
  refundRecipient: wallet,
  deadline: later
});
const calldataCodec = {
  venueId: policy.approvedVenues[0].venueId,
  adapterId: policy.approvedVenues[0].adapterId,
  decode(data: `0x${string}`) {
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
  encode(arguments_: ReturnType<typeof swapArguments>) {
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

function request() {
  return {
    eligibilityId: bytes32('a'),
    wallet,
    chainId: 46630,
    action: 'swap' as const,
    assetId: policy.assetId,
    assetContract: policy.assetContract,
    tokenIn: policy.tokenIn,
    tokenOut: policy.tokenOut,
    exactInput: '1000',
    slippageBps: 100,
    requestedAt: now,
    deadline: later,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0' as const
  };
}

function quoteResult() {
  const requestFingerprint = createTrackBRouterSchemas(
    'testnet',
    policy
  ).hashQuoteRequest(request());
  return {
    requestFingerprint,
    slippageBps: 100,
    comparisonReferenceBlock: '100',
    comparisonObservedAt: now,
    comparisonExpiresAt: soon,
    quotes: [
      {
        status: 'available' as const,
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
        amountBasis: 'net_output_after_venue_fee' as const,
        referenceBlock: '100',
        observedAt: now,
        expiresAt: soon,
        schemaVersion: '1.0.0' as const
      }
    ],
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    schemaVersion: '1.0.0' as const
  };
}

function swapOnlyPlan() {
  const result = quoteResult();
  const data = calldataCodec.encode(swapArguments());
  return {
    planId: bytes32('f'),
    wallet,
    chainId: 46630,
    action: 'swap' as const,
    assetId: policy.assetId,
    policyId: policy.policyId,
    policyVersion: policy.policyVersion,
    requestFingerprint: result.requestFingerprint,
    quoteId: 'quote:synthetic:a',
    selectionId: bytes32('d'),
    venueId: policy.approvedVenues[0].venueId,
    tokenIn: policy.tokenIn,
    tokenOut: policy.tokenOut,
    exactInput: '1000',
    slippageBps: 100,
    minimumOutput: '2475',
    deadline: later,
    recipient: wallet,
    refundRecipient: wallet,
    preflightId: bytes32('3'),
    preflightCheckedAt: now,
    preflightExpiresAt: soon,
    releaseId: 'release:synthetic:false:1',
    balanceReference: {
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      requiredAmount: '1000',
      spendableBalance: '2000',
      blockNumber: '100',
      blockHash: bytes32('e'),
      source: 'public_rpc' as const,
      observedAt: now,
      expiresAt: soon,
      sufficient: true as const
    },
    allowanceReference: {
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      spender: policy.approvedVenues[0].spender,
      allowance: '1000',
      behavior: 'standard' as const,
      blockNumber: '100',
      blockHash: bytes32('e'),
      observedAt: now,
      expiresAt: soon
    },
    createdAt: now,
    expiresAt: soon,
    steps: [
      {
        stepId: 'step:swap',
        kind: 'swap' as const,
        prerequisiteStepId: null,
        from: wallet,
        to: policy.approvedVenues[0].router,
        value: '0x0' as const,
        selector: policy.approvedVenues[0].swapSelector,
        adapterId: policy.approvedVenues[0].adapterId,
        tokenIn: policy.tokenIn,
        tokenOut: policy.tokenOut,
        exactInput: '1000',
        minimumOutput: '2475',
        recipient: wallet,
        refundRecipient: wallet,
        deadline: later,
        data,
        calldataHash: keccak256(data)
      }
    ] as const,
    schemaVersion: '1.0.0' as const
  };
}

describe('Track B router contract freeze', () => {
  it('exports the frozen Track B contract boundary', () => {
    expect(contracts.createTrackBRouterSchemas).toBe(createTrackBRouterSchemas);
    expect(contracts).not.toHaveProperty('createTrackBRouterPlanInternals');
    expect(contracts.trackBRouterRoutes).toBe(trackBRouterRoutes);
    expect(
      contracts.economicReleaseStateObservationSchema.parse({
        releaseId: 'release:synthetic:cold:1',
        track: 'track_b',
        environment: 'testnet',
        chainId: 46630,
        policyId: policy.policyId,
        policyVersion: policy.policyVersion,
        state: {
          state: 'cold',
          newEntryAllowed: false,
          exitEntitlementsRemainValid: false,
          requiredDependencies: []
        },
        observedAt: now,
        expiresAt: soon,
        schemaVersion: '1.0.0'
      }).state.state
    ).toBe('cold');
    const trackBReady = {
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
      observedAt: now,
      expiresAt: soon,
      schemaVersion: '1.0.0'
    } as const;
    expect(
      contracts.economicReleaseStateObservationSchema.parse(trackBReady).state
        .newEntryAllowed
    ).toBe(true);
    expect(() =>
      contracts.economicReleaseStateObservationSchema.parse({
        ...trackBReady,
        state: {
          ...trackBReady.state,
          requiredDependencies: ['authorization_signer']
        }
      })
    ).toThrow();
  });

  it('requires an explicit environment and exact strict policy', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    expect(schemas).toMatchObject({ environment: 'testnet', chainId: 46630 });
    expect(Object.isFrozen(schemas.policy)).toBe(true);
    expect(() => createTrackBRouterSchemas('mainnet', policy)).not.toThrow();
    expect(() =>
      createTrackBRouterSchemas('testnet', { ...policy, inferred: true })
    ).toThrow();
    expect(() =>
      createTrackBRouterSchemas('testnet', {
        ...policy,
        approvedVenues: [
          policy.approvedVenues[0],
          {
            ...policy.approvedVenues[0],
            venueId: 'venue:synthetic:extra'
          }
        ]
      })
    ).toThrow();
    expect(() =>
      createTrackBRouterSchemas('testnet', {
        ...policy,
        maximumInput: '9'
      })
    ).toThrow();
  });

  it('accepts exactly one approved Uniswap venue under D-24', () => {
    const uniswapOnlyPolicy = {
      ...policy,
      approvedVenues: [policy.approvedVenues[0]]
    };
    expect(() =>
      createTrackBRouterSchemas('testnet', uniswapOnlyPolicy)
    ).not.toThrow();
    expect(() =>
      createTrackBRouterSchemas('testnet', {
        ...uniswapOnlyPolicy,
        approvedVenues: []
      })
    ).toThrow();
  });

  it('freezes only the selected route inventory', () => {
    expect(trackBRouterRoutes).toEqual({
      directoryAssets: { method: 'GET', path: '/directory/assets' },
      directoryAsset: { method: 'GET', path: '/directory/assets/:assetId' },
      directoryHoldings: { method: 'POST', path: '/directory/holdings' },
      eligibilityHandoffs: {
        method: 'POST',
        path: '/eligibility/handoffs'
      },
      eligibilityHandoffStatus: {
        method: 'GET',
        path: '/eligibility/handoffs/:handoffId'
      },
      eligibilityHandoffCancel: {
        method: 'DELETE',
        path: '/eligibility/handoffs/:handoffId'
      },
      eligibilityCallback: {
        method: 'POST',
        path: '/eligibility/callback'
      },
      economicQuotes: { method: 'POST', path: '/economic/quotes' },
      economicActionPreflight: {
        method: 'POST',
        path: '/economic/actions/preflight'
      },
      economicTransactionPrepare: {
        method: 'POST',
        path: '/economic/transactions/prepare'
      },
      economicPlanStatus: {
        method: 'GET',
        path: '/economic/plans/:planId/status'
      },
      economicPlanCancel: {
        method: 'DELETE',
        path: '/economic/plans/:planId'
      },
      receipt: { method: 'GET', path: '/receipts/:transactionHash' }
    });
  });

  it('binds eligibility without receiving identity evidence or credentials', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    const initiation = {
      wallet,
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
    };
    expect(
      schemas.eligibilityInitiationRequestSchema.parse(initiation)
    ).toEqual(initiation);
    for (const prohibited of [
      { state: 'credential' },
      { identity: { name: 'person' } },
      { rawProviderPayload: '{}' },
      { returnPath: 'https://evil.example' }
    ]) {
      expect(() =>
        schemas.eligibilityInitiationRequestSchema.parse({
          ...initiation,
          ...prohibited
        })
      ).toThrow();
    }

    const eligible = {
      status: 'eligible',
      eligibilityId: bytes32('a'),
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: policy.assetId,
      assetContract: policy.assetContract,
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: '1000',
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      providerId: 'provider:synthetic:eligibility',
      verifiedAt: now,
      expiresAt: later,
      schemaVersion: '1.0.0'
    };
    expect(schemas.eligibilityStatusSchema.parse(eligible)).toEqual(eligible);
    expect(() =>
      schemas.eligibilityStatusSchema.parse({
        ...eligible,
        legalReason: 'prohibited'
      })
    ).toThrow();
    expect(
      schemas.eligibilitySessionContextSchema.parse({
        browserSessionRef: bytes32('4'),
        csrfVerified: true
      })
    ).toBeDefined();
    expect(() =>
      schemas.planSessionContextSchema.parse({
        browserSessionRef: bytes32('4'),
        planSessionRef: bytes32('4'),
        csrfVerified: true
      })
    ).toThrow();
  });

  it('accepts only the policy-bound amount, slippage, and deadline request', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    expect(schemas.quoteRequestSchema.parse(request())).toEqual(request());
    for (const invalid of [
      { ...request(), chainId: 4663 },
      { ...request(), exactInput: '9' },
      { ...request(), exactInput: '1000001' },
      { ...request(), slippageBps: 0 },
      { ...request(), slippageBps: 501 },
      { ...request(), protocolFee: '1' }
    ]) {
      expect(() => schemas.quoteRequestSchema.parse(invalid)).toThrow();
    }
  });

  it('derives a deterministic positive minimum output', () => {
    expect(deriveTrackBMinimumOutput('2500', 100)).toBe('2475');
    expect(deriveTrackBMinimumOutput('3', 3333)).toBe('2');
    expect(() => deriveTrackBMinimumOutput('1', 9999)).toThrow();
    expect(() => deriveTrackBMinimumOutput('100', -1)).toThrow();
  });

  it('requires exactly one policy-bound Uniswap venue result', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    const resultSchema = schemas.quoteResultForRequestSchema(request());
    expect(resultSchema.parse(quoteResult())).toEqual(quoteResult());
    expect(() =>
      resultSchema.parse({
        ...quoteResult(),
        bestVenueId: policy.approvedVenues[0].venueId
      })
    ).toThrow();
    expect(() =>
      resultSchema.parse({
        ...quoteResult(),
        quotes: []
      })
    ).toThrow();
    expect(() =>
      resultSchema.parse({
        ...quoteResult(),
        quotes: [quoteResult().quotes[0], quoteResult().quotes[0]]
      })
    ).toThrow();
    expect(() =>
      resultSchema.parse({
        ...quoteResult(),
        quotes: [{ ...quoteResult().quotes[0], minimumOutput: '2474' }]
      })
    ).toThrow();
    expect(() =>
      resultSchema.parse({
        ...quoteResult(),
        slippageBps: 101,
        quotes: [{ ...quoteResult().quotes[0], minimumOutput: '2474' }]
      })
    ).toThrow();
  });

  it('makes venue selection explicit and binds it to an available quote', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    const result = schemas
      .quoteResultForRequestSchema(request())
      .parse(quoteResult());
    const selection = {
      selectionId: bytes32('d'),
      requestFingerprint: result.requestFingerprint,
      venueId: policy.approvedVenues[0].venueId,
      quoteId: 'quote:synthetic:a',
      selectedAt: now,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0'
    };
    expect(
      schemas.quoteSelectionForResultSchema(request(), result).parse(selection)
    ).toEqual(selection);
    expect(() =>
      schemas.quoteSelectionForResultSchema(request(), result).parse({
        ...selection,
        venueId: 'venue:synthetic:not-approved'
      })
    ).toThrow();
    expect(() =>
      schemas.quoteSelectionForResultSchema(request(), result).parse({
        ...selection,
        selectedAt: later
      })
    ).toThrow();
  });

  it('selects only the closed exact-approval allowance strategy', () => {
    const base = {
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      spender: policy.approvedVenues[0].spender,
      allowance: '0',
      behavior: 'standard' as const,
      blockNumber: '100',
      blockHash: bytes32('e'),
      observedAt: now,
      expiresAt: later,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    expect(selectTrackBAllowanceStrategy(base, '1000')).toEqual({
      status: 'ready',
      strategy: 'approve_exact_then_swap',
      approvalAmounts: ['1000']
    });
    expect(
      selectTrackBAllowanceStrategy({ ...base, allowance: '1000' }, '1000')
    ).toEqual({
      status: 'ready',
      strategy: 'swap_only',
      approvalAmounts: []
    });
    expect(
      selectTrackBAllowanceStrategy(
        { ...base, allowance: '1', behavior: 'reset_required' },
        '1000'
      )
    ).toEqual({
      status: 'ready',
      strategy: 'reset_approve_exact_then_swap',
      approvalAmounts: ['0', '1000']
    });
    expect(
      selectTrackBAllowanceStrategy(
        { ...base, behavior: 'permit_required' },
        '1000'
      )
    ).toEqual({ status: 'blocked', reason: 'permit_required' });
  });

  it('accepts only a closed ordered wallet-owned transaction plan', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    expect(schemas).not.toHaveProperty('transactionPlanForSelectionSchema');
    const result = quoteResult();
    const selection = {
      selectionId: bytes32('d'),
      requestFingerprint: result.requestFingerprint,
      venueId: policy.approvedVenues[0].venueId,
      quoteId: 'quote:synthetic:a',
      selectedAt: now,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    const plan = {
      planId: bytes32('f'),
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: policy.assetId,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      requestFingerprint: result.requestFingerprint,
      quoteId: 'quote:synthetic:a',
      selectionId: bytes32('d'),
      venueId: policy.approvedVenues[0].venueId,
      tokenIn: policy.tokenIn,
      tokenOut: policy.tokenOut,
      exactInput: '1000',
      slippageBps: 100,
      minimumOutput: '2475',
      deadline: later,
      recipient: wallet,
      refundRecipient: wallet,
      preflightId: bytes32('3'),
      preflightCheckedAt: now,
      preflightExpiresAt: soon,
      releaseId: 'release:synthetic:false:1',
      balanceReference: {
        wallet,
        chainId: 46630,
        token: policy.tokenIn,
        requiredAmount: '1000',
        spendableBalance: '2000',
        blockNumber: '100',
        blockHash: bytes32('e'),
        source: 'public_rpc',
        observedAt: now,
        expiresAt: soon,
        sufficient: true
      },
      allowanceReference: {
        wallet,
        chainId: 46630,
        token: policy.tokenIn,
        spender: policy.approvedVenues[0].spender,
        allowance: '0',
        behavior: 'standard',
        blockNumber: '100',
        blockHash: bytes32('e'),
        observedAt: now,
        expiresAt: soon
      },
      createdAt: now,
      expiresAt: soon,
      steps: [
        {
          stepId: 'step:approve:exact',
          kind: 'approve_exact',
          prerequisiteStepId: null,
          from: wallet,
          to: policy.tokenIn,
          value: '0x0',
          selector: '0x095ea7b3',
          spender: policy.approvedVenues[0].spender,
          amount: '1000',
          data: approvalData(policy.approvedVenues[0].spender, 1000n),
          calldataHash: keccak256(
            approvalData(policy.approvedVenues[0].spender, 1000n)
          )
        },
        {
          stepId: 'step:swap',
          kind: 'swap',
          prerequisiteStepId: 'step:approve:exact',
          from: wallet,
          to: policy.approvedVenues[0].router,
          value: '0x0',
          selector: policy.approvedVenues[0].swapSelector,
          adapterId: policy.approvedVenues[0].adapterId,
          tokenIn: policy.tokenIn,
          tokenOut: policy.tokenOut,
          exactInput: '1000',
          minimumOutput: '2475',
          recipient: wallet,
          refundRecipient: wallet,
          deadline: later,
          data: calldataCodec.encode(swapArguments()),
          calldataHash: keccak256(calldataCodec.encode(swapArguments()))
        }
      ],
      schemaVersion: '1.0.0'
    };
    const preflightSchemas = createTrackBActionPreflightSchemas(
      'testnet',
      policy
    );
    const preflightRequest = {
      actionId: plan.preflightId,
      wallet,
      chainId: 46630,
      action: 'swap',
      assetId: policy.assetId,
      tokenIn: policy.tokenIn,
      exactInput: '1000',
      requestFingerprint: result.requestFingerprint,
      selectionId: selection.selectionId,
      venueId: selection.venueId,
      quoteId: selection.quoteId,
      slippageBps: 100,
      minimumOutput: '2475',
      deadline: later,
      referenceBlockNumber: '100',
      referenceBlockHash: bytes32('e'),
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0'
    };
    const preflightResult = {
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
          blockHash: bytes32('e'),
          source: 'public_rpc',
          observedAt: now,
          expiresAt: soon,
          schemaVersion: '1.0.0'
        }
      ],
      directorySnapshotId: 'directory:synthetic:1',
      economicReleaseId: plan.releaseId,
      checkedAt: now,
      expiresAt: soon
    };
    const allowanceObservation = {
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      spender: policy.approvedVenues[0].spender,
      allowance: '0',
      behavior: 'standard' as const,
      blockNumber: '100',
      blockHash: bytes32('e'),
      observedAt: now,
      expiresAt: soon,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    const preflightPlanSchema =
      preflightSchemas.transactionPlanForPreflightSchema({
        quoteRequest: request(),
        quoteResult: result,
        selection,
        preflightRequest,
        preflightResult,
        allowanceObservation,
        calldataCodec
      });
    const planSchema = preflightPlanSchema;
    expect(planSchema.parse(plan)).toEqual(plan);
    expect(() =>
      planSchema.parse({ ...plan, expiresAt: planExpiry })
    ).toThrow();
    const mismatchedMinimumPreflightRequest = {
      ...preflightRequest,
      minimumOutput: '1'
    };
    const mismatchedMinimumPreflightResult = {
      ...preflightResult,
      minimumOutput: '1'
    };
    expect(() =>
      preflightSchemas
        .transactionPlanForPreflightSchema({
          quoteRequest: request(),
          quoteResult: result,
          selection,
          preflightRequest: mismatchedMinimumPreflightRequest,
          preflightResult: mismatchedMinimumPreflightResult,
          allowanceObservation,
          calldataCodec
        })
        .parse(plan)
    ).toThrow();
    expect(() =>
      preflightSchemas
        .transactionPlanForPreflightSchema({
          quoteRequest: request(),
          quoteResult: result,
          selection,
          preflightRequest,
          preflightResult: {
            ...preflightResult,
            checkedAt: '2026-07-21T12:00:01.000Z'
          },
          allowanceObservation,
          calldataCodec
        })
        .parse(plan)
    ).toThrow();
    const otherWallet = address('8');
    const otherWalletPreflightRequest = {
      ...preflightRequest,
      wallet: otherWallet
    };
    const otherWalletPreflightResult = {
      ...preflightResult,
      wallet: otherWallet,
      observations: [
        {
          ...preflightResult.observations[0],
          wallet: otherWallet
        }
      ]
    };
    expect(() =>
      preflightSchemas
        .transactionPlanForPreflightSchema({
          quoteRequest: request(),
          quoteResult: result,
          selection,
          preflightRequest: otherWalletPreflightRequest,
          preflightResult: otherWalletPreflightResult,
          allowanceObservation: {
            ...allowanceObservation,
            wallet: otherWallet
          },
          calldataCodec
        })
        .parse(plan)
    ).toThrow();
    expect(() =>
      preflightPlanSchema.parse({
        ...plan,
        releaseId: 'release:synthetic:other'
      })
    ).toThrow();
    for (const invalid of [
      { ...plan, wallet: address('8') },
      {
        ...plan,
        steps: [plan.steps[1], plan.steps[0]]
      },
      {
        ...plan,
        steps: [plan.steps[0], { ...plan.steps[1], recipient: address('8') }]
      },
      {
        ...plan,
        steps: [plan.steps[0], { ...plan.steps[1], value: '0x1' }]
      },
      {
        ...plan,
        steps: [
          { ...plan.steps[0], amount: '999999999999999999999' },
          plan.steps[1]
        ]
      }
    ]) {
      expect(() => planSchema.parse(invalid)).toThrow();
    }
    expect(() =>
      planSchema.parse({
        ...plan,
        steps: [
          {
            ...plan.steps[0],
            data: approvalData(policy.approvedVenues[0].spender, 999n),
            calldataHash: keccak256(
              approvalData(policy.approvedVenues[0].spender, 999n)
            )
          },
          plan.steps[1]
        ]
      })
    ).toThrow();
    const redirectedSwapData = calldataCodec.encode(
      swapArguments(address('8'))
    );
    expect(() =>
      planSchema.parse({
        ...plan,
        steps: [
          plan.steps[0],
          {
            ...plan.steps[1],
            data: redirectedSwapData,
            calldataHash: keccak256(redirectedSwapData)
          }
        ]
      })
    ).toThrow();
    expect(() =>
      planSchema.parse({
        ...plan,
        steps: [
          plan.steps[0],
          { ...plan.steps[1], stepId: plan.steps[0]!.stepId }
        ]
      })
    ).toThrow();
    expect(() =>
      planSchema.parse({
        ...plan,
        createdAt: '2026-07-21T12:01:00.000Z',
        preflightExpiresAt: planExpiry
      })
    ).toThrow();
    const swapOnly = {
      ...plan,
      allowanceReference: {
        ...plan.allowanceReference,
        allowance: '1000'
      },
      steps: [{ ...plan.steps[1], prerequisiteStepId: null }]
    };
    expect(() => planSchema.parse(swapOnly)).toThrow();
    const swapOnlySchema = preflightSchemas.transactionPlanForPreflightSchema({
      quoteRequest: request(),
      quoteResult: result,
      selection,
      preflightRequest,
      preflightResult,
      allowanceObservation: { ...allowanceObservation, allowance: '1000' },
      calldataCodec
    });
    expect(swapOnlySchema.parse(swapOnly)).toEqual(swapOnly);
    const reset = {
      ...plan,
      allowanceReference: {
        ...plan.allowanceReference,
        allowance: '1',
        behavior: 'reset_required'
      },
      steps: [
        {
          ...plan.steps[0],
          stepId: 'step:approve:reset',
          kind: 'approve_reset',
          amount: '0',
          data: approvalData(policy.approvedVenues[0].spender, 0n),
          calldataHash: keccak256(
            approvalData(policy.approvedVenues[0].spender, 0n)
          )
        },
        {
          ...plan.steps[0],
          prerequisiteStepId: 'step:approve:reset'
        },
        plan.steps[1]
      ]
    };
    expect(() => planSchema.parse(reset)).toThrow();
    const resetSchema = preflightSchemas.transactionPlanForPreflightSchema({
      quoteRequest: request(),
      quoteResult: result,
      selection,
      preflightRequest,
      preflightResult,
      allowanceObservation: {
        ...allowanceObservation,
        allowance: '1',
        behavior: 'reset_required'
      },
      calldataCodec
    });
    expect(resetSchema.parse(reset)).toEqual(reset);
    expect(() =>
      planSchema.parse({
        ...plan,
        allowanceReference: {
          ...plan.allowanceReference,
          behavior: 'permit_required'
        }
      })
    ).toThrow();
    expect(() =>
      planSchema.parse({
        ...plan,
        balanceReference: {
          ...plan.balanceReference,
          spendableBalance: '999'
        }
      })
    ).toThrow();
    expect(() =>
      planSchema.parse({
        ...plan,
        allowanceReference: {
          ...plan.allowanceReference,
          expiresAt: now
        }
      })
    ).toThrow();
    expect(() =>
      planSchema.parse({
        ...plan,
        steps: [plan.steps[0], { ...plan.steps[1], data: '0x12345679' }]
      })
    ).toThrow();
    expect(() =>
      preflightSchemas
        .transactionPlanForPreflightSchema({
          quoteRequest: { ...request(), exactInput: '1001' },
          quoteResult: result,
          selection,
          preflightRequest,
          preflightResult,
          allowanceObservation,
          calldataCodec
        })
        .parse(plan)
    ).toThrow();
  });

  it('separates browser-only states and blocks unsafe gas evidence', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    expect(schemas).not.toHaveProperty('gasPreflightForStepSchema');
    expect(schemas).not.toHaveProperty('gasPreflightForPlanStepSchema');
    expect(schemas).not.toHaveProperty('walletRequestForPlanStep');
    expect(schemas.browserPlanStateSchema.parse('wallet_prompted')).toBe(
      'wallet_prompted'
    );
    expect(() =>
      schemas.publicPlanStatusSchema.parse({
        planId: bytes32('f'),
        status: 'wallet_rejected',
        observedAt: now,
        schemaVersion: '1.0.0'
      })
    ).toThrow();
    expect(canContinueTrackBPlan('final')).toBe(true);
    for (const stopped of [
      'wallet_rejected',
      'submission_unknown',
      'pending_finality',
      'failed',
      'orphaned',
      'dropped_cancelled'
    ] as const) {
      expect(canContinueTrackBPlan(stopped)).toBe(false);
    }

    const plan = swapOnlyPlan();
    const result = quoteResult();
    const selection = {
      selectionId: plan.selectionId,
      requestFingerprint: result.requestFingerprint,
      venueId: policy.approvedVenues[0].venueId,
      quoteId: plan.quoteId,
      selectedAt: now,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    const preflightRequest = {
      actionId: plan.preflightId,
      wallet,
      chainId: 46630,
      action: 'swap' as const,
      assetId: policy.assetId,
      tokenIn: policy.tokenIn,
      exactInput: plan.exactInput,
      requestFingerprint: result.requestFingerprint,
      selectionId: selection.selectionId,
      venueId: selection.venueId,
      quoteId: selection.quoteId,
      slippageBps: plan.slippageBps,
      minimumOutput: plan.minimumOutput,
      deadline: plan.deadline,
      referenceBlockNumber: '100',
      referenceBlockHash: bytes32('e'),
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    const preflightResult = {
      status: 'available' as const,
      ...preflightRequest,
      obligations: [
        {
          obligationId: 'obligation:input-token',
          assetId: policy.assetId,
          token: policy.tokenIn,
          amount: plan.exactInput,
          balanceKind: 'public_spendable' as const,
          feeMode: 'not_applicable' as const,
          schemaVersion: '1.0.0' as const
        }
      ],
      observations: [
        {
          wallet,
          chainId: 46630,
          token: policy.tokenIn,
          spendableBalance: plan.balanceReference.spendableBalance,
          blockNumber: '100',
          blockHash: bytes32('e'),
          source: 'public_rpc' as const,
          observedAt: now,
          expiresAt: soon,
          schemaVersion: '1.0.0' as const
        }
      ],
      directorySnapshotId: 'directory:synthetic:1',
      economicReleaseId: plan.releaseId,
      checkedAt: now,
      expiresAt: soon
    };
    const preflightSchemas = createTrackBActionPreflightSchemas(
      'testnet',
      policy
    );
    const allowanceObservation = {
      wallet,
      chainId: 46630,
      token: policy.tokenIn,
      spender: policy.approvedVenues[0].spender,
      allowance: '1000',
      behavior: 'standard' as const,
      blockNumber: '100',
      blockHash: bytes32('e'),
      observedAt: now,
      expiresAt: soon,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0' as const
    };
    const planContext = {
      quoteRequest: request(),
      quoteResult: result,
      selection,
      preflightRequest,
      preflightResult,
      allowanceObservation,
      calldataCodec,
      plan,
      stepId: 'step:swap'
    };
    const walletRequest =
      preflightSchemas.walletRequestForPlanStep(planContext);
    expect(walletRequest).toEqual({
      from: wallet,
      to: policy.approvedVenues[0].router,
      data: plan.steps[0].data,
      value: '0x0'
    });
    const requestHash = keccak256(toHex(JSON.stringify(walletRequest)));
    const gas = {
      status: 'ready',
      planId: plan.planId,
      stepId: 'step:swap',
      requestHash,
      account: wallet,
      chainId: 46630,
      blockNumber: '100',
      blockHash: bytes32('e'),
      gasEstimate: '100000',
      maxFeePerGas: '20',
      maxPriorityFeePerGas: '2',
      maxNativeCost: '2000000',
      nativeBalance: '3000000',
      feeSource: 'eip1559',
      estimatedAt: now,
      expiresAt: soon,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      schemaVersion: '1.0.0'
    };
    const gasSchema =
      preflightSchemas.gasPreflightForPlanStepSchema(planContext);
    expect(gasSchema.parse(gas)).toEqual(gas);
    expect(() =>
      gasSchema.parse({
        ...gas,
        nativeBalance: '1999999'
      })
    ).toThrow();
    expect(() => gasSchema.parse({ ...gas, chainId: 4663 })).toThrow();
    expect(() =>
      gasSchema.parse({ ...gas, requestHash: bytes32('9') })
    ).toThrow();
    expect(() =>
      preflightSchemas.gasPreflightForPlanStepSchema({
        ...planContext,
        stepId: 'step:missing'
      })
    ).toThrow();
    const redirectedData = calldataCodec.encode(swapArguments(address('8')));
    const redirectedPlan = {
      ...plan,
      steps: [
        {
          ...plan.steps[0],
          data: redirectedData,
          calldataHash: keccak256(redirectedData)
        }
      ]
    };
    expect(() =>
      preflightSchemas.walletRequestForPlanStep({
        ...planContext,
        plan: redirectedPlan
      })
    ).toThrow();
    expect(() =>
      gasSchema.parse({
        ...gas,
        estimatedAt: '2026-07-21T12:02:01.000Z',
        expiresAt: '2026-07-21T12:02:30.000Z'
      })
    ).toThrow();
    const shortQuoteExpiry = '2026-07-21T12:00:10.000Z';
    const shortQuoteResult = {
      ...result,
      comparisonExpiresAt: shortQuoteExpiry,
      quotes: result.quotes.map((quote) => ({
        ...quote,
        expiresAt: shortQuoteExpiry
      }))
    };
    const shortQuoteGasSchema = preflightSchemas.gasPreflightForPlanStepSchema({
      ...planContext,
      quoteResult: shortQuoteResult,
      plan: { ...plan, expiresAt: shortQuoteExpiry }
    });
    expect(() =>
      shortQuoteGasSchema.parse({
        ...gas,
        estimatedAt: '2026-07-21T12:00:11.000Z',
        expiresAt: '2026-07-21T12:00:20.000Z'
      })
    ).toThrow();
  });

  it('rejects hostile input without invoking accessors', () => {
    const schemas = createTrackBRouterSchemas('testnet', policy);
    const input = request();
    expect(() =>
      schemas.quoteRequestSchema.parse(new Proxy(input, {}))
    ).toThrow();
    const cyclic: Record<string, unknown> = { ...input };
    cyclic.self = cyclic;
    expect(() => schemas.quoteRequestSchema.parse(cyclic)).toThrow();
    let calls = 0;
    const accessor = { ...input } as Record<string, unknown>;
    Object.defineProperty(accessor, 'wallet', {
      enumerable: true,
      get() {
        calls += 1;
        return wallet;
      }
    });
    expect(() => schemas.quoteRequestSchema.parse(accessor)).toThrow();
    expect(calls).toBe(0);
  });
});
