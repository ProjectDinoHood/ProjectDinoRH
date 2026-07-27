import { describe, expect, it } from 'vitest';
import {
  createEconomicSchemas,
  economicChainIdByEnvironment,
  economicEnvironmentSchema
} from './economic.js';
import * as contracts from './index.js';

describe('economic environment contract', () => {
  it('requires an explicit environment and binds its exact chain ID', () => {
    expect(economicEnvironmentSchema.parse('testnet')).toBe('testnet');
    expect(economicEnvironmentSchema.parse('mainnet')).toBe('mainnet');
    expect(() => economicEnvironmentSchema.parse(undefined)).toThrow();
    expect(() => economicEnvironmentSchema.parse('production')).toThrow();
    expect(economicChainIdByEnvironment).toEqual({
      testnet: 46630,
      mainnet: 4663
    });
    expect(createEconomicSchemas('testnet')).toMatchObject({
      environment: 'testnet',
      chainId: 46630
    });
    expect(createEconomicSchemas('mainnet')).toMatchObject({
      environment: 'mainnet',
      chainId: 4663
    });
  });

  it('accepts only an exact environment-bound retail authorization', () => {
    const testnet = createEconomicSchemas('testnet');
    const authorization = {
      authorizationId: `0x${'1'.repeat(64)}`,
      wallet: `0x${'2'.repeat(40)}`,
      chainId: 46630,
      policyId: 'policy:synthetic-retail:1',
      providerId: 'provider:synthetic-retail:1',
      action: 'wrap',
      assetId: 'asset:synthetic:1',
      assetContract: `0x${'3'.repeat(40)}`,
      targetContract: `0x${'4'.repeat(40)}`,
      maximumAmount: '1000',
      nonce: '1',
      issuedAt: '2026-07-20T08:00:00.000Z',
      validFrom: '2026-07-20T08:00:01.000Z',
      expiresAt: '2026-07-20T08:10:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(
      testnet.retailEconomicAuthorizationSchema.parse(authorization)
    ).toEqual(authorization);
    expect(() =>
      createEconomicSchemas('mainnet').retailEconomicAuthorizationSchema.parse(
        authorization
      )
    ).toThrow();
    expect(() =>
      testnet.retailEconomicAuthorizationSchema.parse({
        ...authorization,
        rawProviderPayload: 'prohibited'
      })
    ).toThrow();
  });

  it('accepts only canonical unique exit action limits', () => {
    const schemas = createEconomicSchemas('mainnet');
    const unstake = {
      action: 'unstake',
      assetContract: `0x${'5'.repeat(40)}`,
      maximumAmount: '500'
    } as const;
    const claim = {
      action: 'claim',
      assetContract: `0x${'6'.repeat(40)}`,
      maximumAmount: '20'
    } as const;

    expect(
      schemas.economicExitActionLimitsSchema.parse([unstake, claim])
    ).toEqual([unstake, claim]);
    expect(() =>
      schemas.economicExitActionLimitsSchema.parse([claim, unstake])
    ).toThrow();
    expect(() =>
      schemas.economicExitActionLimitsSchema.parse([unstake, unstake])
    ).toThrow();
  });

  it('binds an exit entitlement to one wallet, position, policy, and environment', () => {
    const schemas = createEconomicSchemas('mainnet');
    const entitlement = {
      entitlementId: `0x${'7'.repeat(64)}`,
      wallet: `0x${'8'.repeat(40)}`,
      chainId: 4663,
      assetId: 'asset:synthetic:1',
      assetContract: `0x${'9'.repeat(40)}`,
      positionContract: `0x${'a'.repeat(40)}`,
      actionLimits: [
        {
          action: 'unwrap',
          assetContract: `0x${'9'.repeat(40)}`,
          maximumAmount: '100'
        }
      ],
      exitPolicyId: 'exit-policy:synthetic:1',
      recordedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-08-20T08:00:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(schemas.economicExitEntitlementSchema.parse(entitlement)).toEqual(
      entitlement
    );
    expect(() =>
      createEconomicSchemas('testnet').economicExitEntitlementSchema.parse(
        entitlement
      )
    ).toThrow();
    expect(() =>
      schemas.economicExitEntitlementSchema.parse({
        ...entitlement,
        actionLimits: [
          {
            ...entitlement.actionLimits[0],
            assetContract: `0x${'b'.repeat(40)}`
          }
        ]
      })
    ).toThrow();
  });

  it('binds staking exit limits to DINO unstake and USDG claim assets', () => {
    const schemas = createEconomicSchemas('mainnet');
    const dino = `0x${'9'.repeat(40)}`;
    const usdG = `0x${'b'.repeat(40)}`;
    const deployment = {
      environment: 'mainnet',
      chainId: 4663,
      sourceToken: `0x${'1'.repeat(40)}`,
      wrapperVault: `0x${'2'.repeat(40)}`,
      wrappedToken: `0x${'3'.repeat(40)}`,
      authorizationVerifier: `0x${'4'.repeat(40)}`,
      exitPolicy: `0x${'5'.repeat(40)}`,
      swapRouter: `0x${'6'.repeat(40)}`,
      feeCollector: `0x${'7'.repeat(40)}`,
      stakingDistributor: `0x${'8'.repeat(40)}`,
      usdG,
      dino,
      treasury: `0x${'c'.repeat(40)}`,
      venues: [
        { venueId: 'venue:synthetic:a', custody: `0x${'d'.repeat(40)}` },
        { venueId: 'venue:synthetic:b', custody: `0x${'e'.repeat(40)}` }
      ],
      schemaVersion: '1.0.0'
    } as const;
    const entitlement = {
      entitlementId: `0x${'7'.repeat(64)}`,
      wallet: `0x${'8'.repeat(40)}`,
      chainId: 4663,
      assetId: 'asset:dino:1',
      assetContract: dino,
      positionContract: deployment.stakingDistributor,
      actionLimits: [
        { action: 'unstake', assetContract: dino, maximumAmount: '100' },
        { action: 'claim', assetContract: usdG, maximumAmount: '10' }
      ],
      exitPolicyId: 'exit-policy:synthetic:1',
      recordedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-08-20T08:00:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    const boundSchema =
      schemas.economicExitEntitlementForDeploymentSchema(deployment);
    expect(boundSchema.parse(entitlement)).toEqual(entitlement);
    expect(() =>
      boundSchema.parse({
        ...entitlement,
        actionLimits: [
          entitlement.actionLimits[0],
          {
            ...entitlement.actionLimits[1],
            assetContract: deployment.treasury
          }
        ]
      })
    ).toThrow();
  });

  it('rejects hostile inputs and returns detached deeply immutable values', () => {
    const schemas = createEconomicSchemas('testnet');
    const authorization = {
      authorizationId: `0x${'1'.repeat(64)}`,
      wallet: `0x${'2'.repeat(40)}`,
      chainId: 46630,
      policyId: 'policy:synthetic-retail:1',
      providerId: 'provider:synthetic-retail:1',
      action: 'wrap',
      assetId: 'asset:synthetic:1',
      assetContract: `0x${'3'.repeat(40)}`,
      targetContract: `0x${'4'.repeat(40)}`,
      maximumAmount: '1000',
      nonce: '1',
      issuedAt: '2026-07-20T08:00:00.000Z',
      validFrom: '2026-07-20T08:00:01.000Z',
      expiresAt: '2026-07-20T08:10:00.000Z',
      schemaVersion: '1.0.0'
    } as const;
    const parsed =
      schemas.retailEconomicAuthorizationSchema.parse(authorization);

    expect(parsed).not.toBe(authorization);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(() =>
      schemas.retailEconomicAuthorizationSchema.parse(
        new Proxy(authorization, {})
      )
    ).toThrow();

    let accessorCalls = 0;
    const accessorInput = { ...authorization } as Record<string, unknown>;
    Object.defineProperty(accessorInput, 'providerId', {
      enumerable: true,
      get() {
        accessorCalls += 1;
        return 'provider:prohibited';
      }
    });
    expect(() =>
      schemas.retailEconomicAuthorizationSchema.parse(accessorInput)
    ).toThrow();
    expect(accessorCalls).toBe(0);
  });

  it('accepts only a safe one-asset qualification with nonconflicting addresses', () => {
    const schemas = createEconomicSchemas('testnet');
    const qualification = {
      qualificationId: `0x${'c'.repeat(64)}`,
      environment: 'testnet',
      chainId: 46630,
      assetId: 'asset:synthetic:1',
      sourceToken: `0x${'1'.repeat(40)}`,
      wrapperVault: `0x${'2'.repeat(40)}`,
      wrappedToken: `0x${'3'.repeat(40)}`,
      usdG: `0x${'4'.repeat(40)}`,
      decimals: 18,
      sourceCodeHash: `0x${'d'.repeat(64)}`,
      evidenceIds: ['evidence:asset:1', 'evidence:rights:1'],
      proxyAmbiguous: false,
      feeOnTransfer: false,
      rebasing: false,
      unsupportedCallbacks: false,
      mutableIdentity: false,
      sourceControlsPreserved: true,
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-21T08:00:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(
      schemas.economicAssetQualificationSchema.parse(qualification)
    ).toEqual(qualification);
    expect(() =>
      schemas.economicAssetQualificationSchema.parse({
        ...qualification,
        wrappedToken: qualification.sourceToken
      })
    ).toThrow();
    expect(() =>
      schemas.economicAssetQualificationSchema.parse({
        ...qualification,
        proxyAmbiguous: true
      })
    ).toThrow();
  });

  it('requires exactly two unique bounded venue quote results', () => {
    const schemas = createEconomicSchemas('mainnet');
    const available = {
      status: 'available',
      quoteId: 'quote:synthetic:1',
      venueId: 'venue:synthetic:a',
      chainId: 4663,
      router: `0x${'1'.repeat(40)}`,
      tokenIn: `0x${'2'.repeat(40)}`,
      tokenOut: `0x${'3'.repeat(40)}`,
      exactInput: '100',
      expectedOutput: '95',
      minimumOutput: '90',
      venueFee: {
        assetContract: `0x${'2'.repeat(40)}`,
        amount: '1'
      },
      dinoFeeUsdG: '2',
      referenceBlock: '1000',
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:01:00.000Z',
      calldataHash: `0x${'4'.repeat(64)}`
    } as const;
    const unavailable = {
      status: 'unavailable',
      venueId: 'venue:synthetic:b',
      chainId: 4663,
      tokenIn: available.tokenIn,
      tokenOut: available.tokenOut,
      exactInput: available.exactInput,
      observedAt: available.observedAt,
      reason: 'insufficient_liquidity'
    } as const;

    expect(
      schemas.twoVenueQuoteResultSchema.parse([available, unavailable])
    ).toEqual([available, unavailable]);
    expect(() =>
      schemas.twoVenueQuoteResultSchema.parse([available])
    ).toThrow();
    expect(() =>
      schemas.twoVenueQuoteResultSchema.parse([available, available])
    ).toThrow();
  });

  it('rejects a duplicated quote identity across different venues', () => {
    const schemas = createEconomicSchemas('mainnet');
    const first = {
      status: 'available',
      quoteId: 'quote:synthetic:duplicate',
      venueId: 'venue:synthetic:a',
      chainId: 4663,
      router: `0x${'1'.repeat(40)}`,
      tokenIn: `0x${'2'.repeat(40)}`,
      tokenOut: `0x${'3'.repeat(40)}`,
      exactInput: '100',
      expectedOutput: '95',
      minimumOutput: '90',
      venueFee: { assetContract: `0x${'2'.repeat(40)}`, amount: '1' },
      dinoFeeUsdG: '2',
      referenceBlock: '1000',
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:01:00.000Z',
      calldataHash: `0x${'4'.repeat(64)}`
    } as const;
    expect(() =>
      schemas.twoVenueQuoteResultSchema.parse([
        first,
        {
          ...first,
          venueId: 'venue:synthetic:b',
          router: `0x${'5'.repeat(40)}`,
          calldataHash: `0x${'6'.repeat(64)}`
        }
      ])
    ).toThrow();
  });

  it('binds two-venue results to the immutable deployment venue pair', () => {
    const schemas = createEconomicSchemas('testnet');
    const dependencies = {
      environment: 'testnet',
      chainId: 46630,
      sourceToken: `0x${'1'.repeat(40)}`,
      wrapperVault: `0x${'2'.repeat(40)}`,
      wrappedToken: `0x${'3'.repeat(40)}`,
      authorizationVerifier: `0x${'4'.repeat(40)}`,
      exitPolicy: `0x${'5'.repeat(40)}`,
      swapRouter: `0x${'6'.repeat(40)}`,
      feeCollector: `0x${'7'.repeat(40)}`,
      stakingDistributor: `0x${'8'.repeat(40)}`,
      usdG: `0x${'9'.repeat(40)}`,
      dino: `0x${'a'.repeat(40)}`,
      treasury: `0x${'b'.repeat(40)}`,
      venues: [
        { venueId: 'venue:synthetic:a', custody: `0x${'c'.repeat(40)}` },
        { venueId: 'venue:synthetic:b', custody: `0x${'d'.repeat(40)}` }
      ],
      schemaVersion: '1.0.0'
    } as const;
    const quote = (venueId: string, quoteId: string) => ({
      status: 'available' as const,
      quoteId,
      venueId,
      chainId: 46630 as const,
      router: dependencies.swapRouter,
      tokenIn: dependencies.wrappedToken,
      tokenOut: dependencies.usdG,
      exactInput: '100',
      expectedOutput: '95',
      minimumOutput: '90',
      venueFee: { assetContract: dependencies.wrappedToken, amount: '1' },
      dinoFeeUsdG: '2',
      referenceBlock: '1000',
      observedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-20T08:01:00.000Z',
      calldataHash: `0x${'e'.repeat(64)}`
    });
    const boundSchema =
      schemas.twoVenueQuoteResultForDeploymentSchema(dependencies);

    expect(
      boundSchema.parse([
        quote('venue:synthetic:a', 'quote:synthetic:a'),
        quote('venue:synthetic:b', 'quote:synthetic:b')
      ])
    ).toHaveLength(2);
    expect(() =>
      boundSchema.parse([
        quote('venue:synthetic:a', 'quote:synthetic:a'),
        quote('venue:unapproved', 'quote:synthetic:b')
      ])
    ).toThrow();
  });

  it('requires one explicit fee schedule for each supported fee action', () => {
    const schemas = createEconomicSchemas('mainnet');
    const manifest = {
      feeManifestId: 'fee-manifest:synthetic:1',
      environment: 'mainnet',
      chainId: 4663,
      usdG: `0x${'1'.repeat(40)}`,
      collector: `0x${'2'.repeat(40)}`,
      schedules: [
        { action: 'wrap', feeScheduleId: `0x${'3'.repeat(64)}` },
        { action: 'unwrap', feeScheduleId: `0x${'4'.repeat(64)}` },
        { action: 'swap', feeScheduleId: `0x${'5'.repeat(64)}` }
      ],
      evidenceIds: ['evidence:fees:1'],
      issuedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-07-21T08:00:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(schemas.economicFeeManifestSchema.parse(manifest)).toEqual(manifest);
    expect(() =>
      schemas.economicFeeManifestSchema.parse({
        ...manifest,
        schedules: [
          manifest.schedules[0],
          manifest.schedules[0],
          manifest.schedules[2]
        ]
      })
    ).toThrow();
  });

  it('accepts only the closed exit decision vocabulary and exact fee mode', () => {
    const schemas = createEconomicSchemas('mainnet');
    const collectorDecision = {
      outcome: 'allow_with_collector',
      collector: `0x${'1'.repeat(40)}`,
      feeScheduleId: `0x${'2'.repeat(64)}`,
      decisionReference: `0x${'3'.repeat(64)}`
    } as const;

    expect(schemas.economicExitDecisionSchema.parse(collectorDecision)).toEqual(
      collectorDecision
    );
    expect(
      schemas.economicExitDecisionSchema.parse({
        outcome: 'explicit_hold',
        decisionReference: `0x${'4'.repeat(64)}`
      })
    ).toMatchObject({ outcome: 'explicit_hold' });
    expect(() =>
      schemas.economicExitDecisionSchema.parse({
        ...collectorDecision,
        outcome: 'operator_override'
      })
    ).toThrow();
    expect(() =>
      schemas.economicExitDecisionSchema.parse({
        outcome: 'allow_with_waiver',
        collector: collectorDecision.collector,
        decisionReference: collectorDecision.decisionReference
      })
    ).toThrow();
  });

  it('defines typed transaction requests without arbitrary calldata', () => {
    const schemas = createEconomicSchemas('testnet');
    const request = {
      requestId: `0x${'1'.repeat(64)}`,
      environment: 'testnet',
      chainId: 46630,
      wallet: `0x${'2'.repeat(40)}`,
      targetContract: `0x${'3'.repeat(40)}`,
      action: 'swap',
      assetId: 'asset:synthetic:1',
      assetContract: `0x${'4'.repeat(40)}`,
      amount: '100',
      authorizationId: `0x${'5'.repeat(64)}`,
      quoteId: 'quote:synthetic:1',
      venueId: 'venue:synthetic:a',
      router: `0x${'3'.repeat(40)}`,
      calldataHash: `0x${'6'.repeat(64)}`,
      minimumOutput: '90',
      feeScheduleId: `0x${'7'.repeat(64)}`,
      feeAmountUsdG: '2',
      deadline: '2026-07-20T08:10:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(schemas.economicTransactionRequestSchema.parse(request)).toEqual(
      request
    );
    expect(() =>
      schemas.economicTransactionRequestSchema.parse({
        ...request,
        calldata: '0xdeadbeef'
      })
    ).toThrow();
    expect(() =>
      schemas.economicTransactionRequestSchema.parse({
        ...request,
        router: `0x${'8'.repeat(40)}`
      })
    ).toThrow();
  });

  it('requires status-specific bounded economic receipt evidence', () => {
    const schemas = createEconomicSchemas('mainnet');
    const receipt = {
      status: 'finalized',
      receiptId: `0x${'1'.repeat(64)}`,
      requestId: `0x${'2'.repeat(64)}`,
      transactionHash: `0x${'3'.repeat(64)}`,
      environment: 'mainnet',
      chainId: 4663,
      wallet: `0x${'4'.repeat(40)}`,
      targetContract: `0x${'5'.repeat(40)}`,
      action: 'wrap',
      assetId: 'asset:synthetic:1',
      assetDeltas: [
        {
          assetContract: `0x${'6'.repeat(40)}`,
          direction: 'credit',
          amount: '100'
        }
      ],
      protocolFee: {
        usdG: `0x${'7'.repeat(40)}`,
        amount: '2'
      },
      submittedAt: '2026-07-20T08:00:00.000Z',
      blockNumber: '1000',
      blockHash: `0x${'8'.repeat(64)}`,
      finalizedAt: '2026-07-20T08:01:00.000Z',
      explorerUrl: 'https://explorer.example/tx/0x3',
      schemaVersion: '1.0.0'
    } as const;

    expect(schemas.economicReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(() =>
      schemas.economicReceiptSchema.parse({
        ...receipt,
        assetDeltas: [receipt.assetDeltas[0], receipt.assetDeltas[0]]
      })
    ).toThrow();
    expect(() =>
      schemas.economicReceiptSchema.parse({
        ...receipt,
        status: 'submitted'
      })
    ).toThrow();
  });

  it('binds exit policy to one router, two custody addresses, and an explicit fee mode', () => {
    const schemas = createEconomicSchemas('mainnet');
    const policy = {
      exitPolicyId: 'exit-policy:synthetic:1',
      environment: 'mainnet',
      chainId: 4663,
      policyContract: `0x${'1'.repeat(40)}`,
      approvedSwapRouter: `0x${'2'.repeat(40)}`,
      approvedVenueCustodies: [`0x${'3'.repeat(40)}`, `0x${'4'.repeat(40)}`],
      exitFeeMode: {
        mode: 'collector',
        collector: `0x${'5'.repeat(40)}`,
        feeScheduleId: `0x${'6'.repeat(64)}`
      },
      evidenceIds: ['evidence:exit-policy:1'],
      issuedAt: '2026-07-20T08:00:00.000Z',
      expiresAt: '2026-08-20T08:00:00.000Z',
      schemaVersion: '1.0.0'
    } as const;

    expect(schemas.economicExitPolicySchema.parse(policy)).toEqual(policy);
    expect(() =>
      schemas.economicExitPolicySchema.parse({
        ...policy,
        approvedVenueCustodies: [
          policy.approvedVenueCustodies[0],
          policy.approvedVenueCustodies[0]
        ]
      })
    ).toThrow();
    expect(() =>
      schemas.economicExitPolicySchema.parse({
        ...policy,
        exitFeeMode: { mode: 'automatic' }
      })
    ).toThrow();
  });

  it('binds entitlement reassignment to the approved custody and exact calling router', () => {
    const schemas = createEconomicSchemas('mainnet');
    const reassignment = {
      entryAuthorizationId: `0x${'1'.repeat(64)}`,
      sourceEntitlementId: `0x${'2'.repeat(64)}`,
      sourceWallet: `0x${'3'.repeat(40)}`,
      destinationWallet: `0x${'4'.repeat(40)}`,
      positionContract: `0x${'5'.repeat(40)}`,
      assetContract: `0x${'6'.repeat(40)}`,
      amount: '100',
      exitPolicyId: 'exit-policy:synthetic:1',
      venueCustody: `0x${'7'.repeat(40)}`,
      callingRouter: `0x${'8'.repeat(40)}`
    } as const;

    expect(schemas.entitlementReassignmentSchema.parse(reassignment)).toEqual(
      reassignment
    );
    expect(() =>
      schemas.entitlementReassignmentSchema.parse({
        ...reassignment,
        destinationWallet: reassignment.sourceWallet
      })
    ).toThrow();
    expect(() =>
      schemas.entitlementReassignmentSchema.parse({
        ...reassignment,
        transferTo: `0x${'9'.repeat(40)}`
      })
    ).toThrow();
  });

  it('requires a complete immutable deployment with unique role addresses', () => {
    const schemas = createEconomicSchemas('testnet');
    const dependencies = {
      environment: 'testnet',
      chainId: 46630,
      sourceToken: `0x${'1'.repeat(40)}`,
      wrapperVault: `0x${'2'.repeat(40)}`,
      wrappedToken: `0x${'3'.repeat(40)}`,
      authorizationVerifier: `0x${'4'.repeat(40)}`,
      exitPolicy: `0x${'5'.repeat(40)}`,
      swapRouter: `0x${'6'.repeat(40)}`,
      feeCollector: `0x${'7'.repeat(40)}`,
      stakingDistributor: `0x${'8'.repeat(40)}`,
      usdG: `0x${'9'.repeat(40)}`,
      dino: `0x${'a'.repeat(40)}`,
      treasury: `0x${'b'.repeat(40)}`,
      venues: [
        { venueId: 'venue:synthetic:a', custody: `0x${'c'.repeat(40)}` },
        { venueId: 'venue:synthetic:b', custody: `0x${'d'.repeat(40)}` }
      ],
      schemaVersion: '1.0.0'
    } as const;

    expect(
      schemas.economicDeploymentDependenciesSchema.parse(dependencies)
    ).toEqual(dependencies);
    expect(() =>
      schemas.economicDeploymentDependenciesSchema.parse({
        ...dependencies,
        treasury: dependencies.feeCollector
      })
    ).toThrow();
    expect(() =>
      createEconomicSchemas(
        'mainnet'
      ).economicDeploymentDependenciesSchema.parse(dependencies)
    ).toThrow();
  });

  it('exports only the approved economic contract modules from the package', () => {
    expect(contracts.createEconomicSchemas).toBe(createEconomicSchemas);
    expect(contracts.verifyEconomicReleaseAuthorization).toBeTypeOf('function');
    expect(contracts.evaluateEconomicReleaseState).toBeTypeOf('function');
  });
});
