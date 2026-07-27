import { describe, expect, it } from 'vitest';
import {
  createEconomicAssetQualifier,
  economicAssetQualificationCategories,
  type EconomicAssetIncompatibility
} from './economic-asset-qualification.js';

const now = new Date('2026-07-20T11:00:00.000Z');

function syntheticInput(environment: 'testnet' | 'mainnet') {
  const chainId = environment === 'testnet' ? 46630 : 4663;
  const prefix = environment === 'testnet' ? '1' : '2';
  const assetId = `asset:synthetic:${environment}`;
  const sourceToken = `0x${prefix}000000000000000000000000000000000000001`;
  const wrapperVault = `0x${prefix}000000000000000000000000000000000000002`;
  const wrappedToken = `0x${prefix}000000000000000000000000000000000000003`;
  const usdG = `0x${prefix}000000000000000000000000000000000000004`;
  const sourceCodeHash = `0x${'a'.repeat(64)}`;
  const policyId = 'policy:synthetic:retail-economic';
  const evidence = (
    index: number,
    source: 'observed_onchain' | 'declared_by_issuer' | 'attested_by_partner'
  ) => ({
    evidenceId: `synthetic-evidence-${String(index + 1).padStart(2, '0')}`,
    assetId,
    environment,
    chainId,
    sourceContract: sourceToken,
    source,
    reference: `https://evidence.example/synthetic/${environment}/${String(index + 1)}`,
    observedAt: `2026-07-20T10:${String(index).padStart(2, '0')}:00.000Z`,
    expiresAt: `2026-07-20T12:${String(index).padStart(2, '0')}:00.000Z`
  });

  return {
    qualificationId:
      environment === 'testnet'
        ? '0x0101010101010101010101010101010101010101010101010101010101010101'
        : '0x0202020202020202020202020202020202020202020202020202020202020202',
    environment,
    chainId,
    assetId,
    sourceToken,
    wrapperVault,
    wrappedToken,
    usdG,
    wrapperDecimals: 18,
    publicDossier: {
      dossierId: `dossier:synthetic:${environment}`,
      directoryIncluded: true,
      issuerId: 'issuer:synthetic',
      sourceToken,
      sourceCodeHash,
      decimals: 18,
      generatedAt: '2026-07-20T10:00:00.000Z',
      evidence: evidence(0, 'declared_by_issuer')
    },
    deployment: {
      sourceCodeHash,
      implementationChanged: false,
      evidence: evidence(1, 'observed_onchain')
    },
    tokenState: {
      decimals: 18,
      totalSupply: '1000000000000000000',
      pauseState: 'unpaused',
      evidence: evidence(2, 'observed_onchain')
    },
    transferControls: {
      policyId,
      identified: true,
      transferControlsPreserved: true,
      pauseControlsPreserved: true,
      evidence: evidence(3, 'declared_by_issuer')
    },
    holderRestrictions: {
      policyId,
      status: 'restricted',
      enforcedByWrapper: true,
      evidence: evidence(4, 'declared_by_issuer')
    },
    territorialScope: {
      policyId,
      territory: 'DIFC',
      preservedByWrapper: true,
      evidence: evidence(5, 'declared_by_issuer')
    },
    custodyTreatment: {
      vaultTreatmentId: 'vault-treatment:synthetic',
      wrapperVault,
      depositPermitted: true,
      custodyPermitted: true,
      evidence: evidence(6, 'attested_by_partner')
    },
    wrapperRights: {
      rightsId: 'wrapper-rights:synthetic',
      sourceToken,
      wrapperVault,
      wrappedToken,
      depositPermitted: true,
      mintPermitted: true,
      wrappedTransferPermitted: true,
      redemptionPermitted: true,
      evidence: evidence(7, 'declared_by_issuer')
    },
    venueScope: {
      scopeId: 'venue-scope:synthetic',
      wrappedToken,
      venueIds: ['venue:synthetic:a', 'venue:synthetic:b'],
      permitted: true,
      evidence: evidence(8, 'attested_by_partner')
    },
    redemption: {
      termsId: 'redemption-terms:synthetic',
      sourceToken,
      wrappedToken,
      burnOneToOne: true,
      exactIntegerAmount: true,
      sourceControlsApply: true,
      permitted: true,
      evidence: evidence(9, 'declared_by_issuer')
    },
    retailEconomicScope: {
      policyId,
      clientScope: 'difc_retail_clients',
      actions: ['wrap', 'unwrap', 'swap', 'stake', 'unstake', 'claim'],
      permitted: true,
      evidence: evidence(10, 'attested_by_partner')
    },
    abiBehavior: {
      sourceCodeHash,
      proxyAmbiguous: false,
      implementationChanged: false,
      feeOnTransfer: false,
      rebasing: false,
      mutableIdentity: false,
      unexpectedCallbacks: false,
      transferReturn: 'boolean_true',
      exactBalanceDelta: true,
      pauseBehavior: 'unambiguous',
      blacklistBehavior: 'unambiguous',
      accessControlConflict: false,
      evidence: evidence(11, 'observed_onchain')
    },
    schemaVersion: '1.0.0'
  } as const;
}

type SyntheticInput = ReturnType<typeof syntheticInput>;

const incompatibleCases = [
  [
    'implementation_changed',
    (input: SyntheticInput) => ({
      ...input,
      deployment: { ...input.deployment, implementationChanged: true }
    })
  ],
  [
    'code_hash_conflict',
    (input: SyntheticInput) => ({
      ...input,
      deployment: {
        ...input.deployment,
        sourceCodeHash: `0x${'b'.repeat(64)}`
      }
    })
  ],
  [
    'fee_on_transfer',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, feeOnTransfer: true }
    })
  ],
  [
    'rebasing',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, rebasing: true }
    })
  ],
  [
    'mutable_identity',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, mutableIdentity: true }
    })
  ],
  [
    'unexpected_callback',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, unexpectedCallbacks: true }
    })
  ],
  [
    'balance_delta_mismatch',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, exactBalanceDelta: false }
    })
  ],
  [
    'unsupported_return_data',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, transferReturn: 'unsupported' }
    })
  ],
  [
    'source_paused',
    (input: SyntheticInput) => ({
      ...input,
      tokenState: { ...input.tokenState, pauseState: 'paused' }
    })
  ],
  [
    'pause_ambiguous',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, pauseBehavior: 'ambiguous' }
    })
  ],
  [
    'blacklist_ambiguous',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, blacklistBehavior: 'ambiguous' }
    })
  ],
  [
    'access_control_conflict',
    (input: SyntheticInput) => ({
      ...input,
      abiBehavior: { ...input.abiBehavior, accessControlConflict: true }
    })
  ],
  [
    'source_controls_not_preserved',
    (input: SyntheticInput) => ({
      ...input,
      transferControls: {
        ...input.transferControls,
        transferControlsPreserved: false
      }
    })
  ],
  [
    'holder_restrictions_not_preserved',
    (input: SyntheticInput) => ({
      ...input,
      holderRestrictions: {
        ...input.holderRestrictions,
        enforcedByWrapper: false
      }
    })
  ],
  [
    'territory_not_preserved',
    (input: SyntheticInput) => ({
      ...input,
      territorialScope: {
        ...input.territorialScope,
        preservedByWrapper: false
      }
    })
  ],
  [
    'custody_not_permitted',
    (input: SyntheticInput) => ({
      ...input,
      custodyTreatment: {
        ...input.custodyTreatment,
        custodyPermitted: false
      }
    })
  ],
  [
    'wrapper_rights_not_permitted',
    (input: SyntheticInput) => ({
      ...input,
      wrapperRights: { ...input.wrapperRights, mintPermitted: false }
    })
  ],
  [
    'venue_scope_not_permitted',
    (input: SyntheticInput) => ({
      ...input,
      venueScope: { ...input.venueScope, permitted: false }
    })
  ],
  [
    'redemption_not_permitted',
    (input: SyntheticInput) => ({
      ...input,
      redemption: { ...input.redemption, permitted: false }
    })
  ],
  [
    'retail_scope_not_permitted',
    (input: SyntheticInput) => ({
      ...input,
      retailEconomicScope: {
        ...input.retailEconomicScope,
        permitted: false
      }
    })
  ],
  [
    'decimals_mismatch',
    (input: SyntheticInput) => ({
      ...input,
      tokenState: { ...input.tokenState, decimals: 17 }
    })
  ]
] as const satisfies readonly (readonly [
  EconomicAssetIncompatibility,
  (input: SyntheticInput) => unknown
])[];

const invalidResult = {
  ok: false,
  error: { family: 'economic_asset_qualification_invalid' }
} as const;

const qualificationSections = [
  ['publicDossier', 'public_dossier'],
  ['deployment', 'deployment'],
  ['tokenState', 'token_state'],
  ['transferControls', 'transfer_controls'],
  ['holderRestrictions', 'holder_restrictions'],
  ['territorialScope', 'territorial_scope'],
  ['custodyTreatment', 'custody_treatment'],
  ['wrapperRights', 'wrapper_rights'],
  ['venueScope', 'venue_scope'],
  ['redemption', 'redemption'],
  ['retailEconomicScope', 'retail_economic_scope'],
  ['abiBehavior', 'abi_behavior']
] as const;

function omitKey(input: SyntheticInput, key: keyof SyntheticInput): unknown {
  return Object.fromEntries(
    Object.entries(input).filter(([candidate]) => candidate !== key)
  );
}

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  expect(Object.isFrozen(value)).toBe(true);
  Object.values(value).forEach(expectDeepFrozen);
}

describe('economic asset qualification', () => {
  it('returns canonical incompleteness for an identity-only candidate', () => {
    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      {
        qualificationId:
          '0x0101010101010101010101010101010101010101010101010101010101010101',
        environment: 'testnet',
        chainId: 46630,
        assetId: 'asset:synthetic:testnet',
        sourceToken: '0x1000000000000000000000000000000000000001',
        wrapperVault: '0x1000000000000000000000000000000000000002',
        wrappedToken: '0x1000000000000000000000000000000000000003',
        usdG: '0x1000000000000000000000000000000000000004',
        wrapperDecimals: 18,
        schemaVersion: '1.0.0'
      },
      now
    );

    expect(result).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incomplete',
        missing: economicAssetQualificationCategories
      }
    });
  });

  it('qualifies one compatible synthetic testnet asset', () => {
    const input = syntheticInput('testnet');

    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      input,
      now
    );

    expect(result).toEqual({
      ok: true,
      qualification: {
        qualificationId: input.qualificationId,
        environment: 'testnet',
        chainId: 46630,
        assetId: input.assetId,
        sourceToken: input.sourceToken,
        wrapperVault: input.wrapperVault,
        wrappedToken: input.wrappedToken,
        usdG: input.usdG,
        decimals: 18,
        sourceCodeHash: input.deployment.sourceCodeHash,
        evidenceIds: [
          'synthetic-evidence-01',
          'synthetic-evidence-02',
          'synthetic-evidence-03',
          'synthetic-evidence-04',
          'synthetic-evidence-05',
          'synthetic-evidence-06',
          'synthetic-evidence-07',
          'synthetic-evidence-08',
          'synthetic-evidence-09',
          'synthetic-evidence-10',
          'synthetic-evidence-11',
          'synthetic-evidence-12'
        ],
        proxyAmbiguous: false,
        feeOnTransfer: false,
        rebasing: false,
        unsupportedCallbacks: false,
        mutableIdentity: false,
        sourceControlsPreserved: true,
        observedAt: '2026-07-20T10:11:00.000Z',
        expiresAt: '2026-07-20T12:00:00.000Z',
        schemaVersion: '1.0.0'
      }
    });
  });

  it('rejects proxy ambiguity', () => {
    const baseline = syntheticInput('testnet');
    const input = {
      ...baseline,
      abiBehavior: {
        ...baseline.abiBehavior,
        proxyAmbiguous: true
      }
    };

    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      input,
      now
    );

    expect(result).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incompatible',
        reason: 'proxy_ambiguous'
      }
    });
  });

  it.each(incompatibleCases)('rejects %s', (reason, mutate) => {
    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      mutate(syntheticInput('testnet')),
      now
    );

    expect(result).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incompatible',
        reason
      }
    });
  });

  it('qualifies one compatible synthetic mainnet asset only in the mainnet evaluator', () => {
    const input = syntheticInput('mainnet');

    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(input, now)
    ).toEqual(invalidResult);
    const result = createEconomicAssetQualifier('mainnet').qualifyEconomicAsset(
      input,
      now
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.qualification.environment).toBe('mainnet');
      expect(result.qualification.chainId).toBe(4663);
      expect(result.qualification.sourceToken).toBe(input.sourceToken);
      expect(Array.isArray(result.qualification)).toBe(false);
    }
  });

  it.each(qualificationSections)(
    'returns incompleteness for missing %s',
    (key, category) => {
      expect(
        createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
          omitKey(syntheticInput('testnet'), key),
          now
        )
      ).toEqual({
        ok: false,
        error: {
          family: 'economic_asset_qualification_incomplete',
          missing: [category]
        }
      });
    }
  );

  it('does not treat directory inclusion as economic qualification', () => {
    const input = syntheticInput('testnet');
    const directoryOnly = Object.fromEntries(
      Object.entries(input).filter(
        ([key]) =>
          ![
            'deployment',
            'tokenState',
            'transferControls',
            'holderRestrictions',
            'territorialScope',
            'custodyTreatment',
            'wrapperRights',
            'venueScope',
            'redemption',
            'retailEconomicScope',
            'abiBehavior'
          ].includes(key)
      )
    );

    const result = createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
      directoryOnly,
      now
    );

    expect(result).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incomplete',
        missing: economicAssetQualificationCategories.slice(1)
      }
    });
  });

  it.each(qualificationSections)(
    'returns incompleteness when present %s has no evidence record',
    (key, category) => {
      const input = structuredClone(
        syntheticInput('testnet')
      ) as unknown as Record<string, unknown>;
      const section = input[key] as Record<string, unknown>;
      delete section.evidence;

      expect(
        createEconomicAssetQualifier('testnet').qualifyEconomicAsset(input, now)
      ).toEqual({
        ok: false,
        error: {
          family: 'economic_asset_qualification_incomplete',
          missing: [category]
        }
      });
    }
  );

  it('rejects unknown fields in every section and evidence record', () => {
    const qualifier = createEconomicAssetQualifier('testnet');
    for (const [key] of qualificationSections) {
      const sectionInput = structuredClone(
        syntheticInput('testnet')
      ) as unknown as Record<string, unknown>;
      const section = sectionInput[key] as Record<string, unknown>;
      section.unknownField = true;
      expect(qualifier.qualifyEconomicAsset(sectionInput, now)).toEqual(
        invalidResult
      );

      const evidenceInput = structuredClone(
        syntheticInput('testnet')
      ) as unknown as Record<string, unknown>;
      const evidenceSection = evidenceInput[key] as Record<string, unknown>;
      const evidence = evidenceSection.evidence as Record<string, unknown>;
      evidence.unknownField = true;
      expect(qualifier.qualifyEconomicAsset(evidenceInput, now)).toEqual(
        invalidResult
      );
    }
  });

  it('rejects throwing proxies and indirect cycles', () => {
    const qualifier = createEconomicAssetQualifier('testnet');
    const throwingProxy = new Proxy(syntheticInput('testnet'), {
      getPrototypeOf: () => {
        throw new Error('synthetic proxy trap');
      }
    });
    const first: Record<string, unknown> = {};
    const second: Record<string, unknown> = { first };
    first.second = second;
    const cyclicInput = {
      ...syntheticInput('testnet'),
      unknownCycle: first
    };

    expect(qualifier.qualifyEconomicAsset(throwingProxy, now)).toEqual(
      invalidResult
    );
    expect(qualifier.qualifyEconomicAsset(cyclicInput, now)).toEqual(
      invalidResult
    );
  });

  it('is independent of input property and evidence-section order', () => {
    const input = syntheticInput('testnet');
    const reordered = Object.fromEntries(Object.entries(input).reverse());
    const qualifier = createEconomicAssetQualifier('testnet');

    expect(JSON.stringify(qualifier.qualifyEconomicAsset(reordered, now))).toBe(
      JSON.stringify(qualifier.qualifyEconomicAsset(input, now))
    );
  });

  it('deeply freezes incomplete, incompatible, and invalid results', () => {
    const qualifier = createEconomicAssetQualifier('testnet');
    const baseline = syntheticInput('testnet');
    const incomplete = qualifier.qualifyEconomicAsset(
      omitKey(baseline, 'deployment'),
      now
    );
    const incompatible = qualifier.qualifyEconomicAsset(
      {
        ...baseline,
        abiBehavior: { ...baseline.abiBehavior, proxyAmbiguous: true }
      },
      now
    );
    const invalid = qualifier.qualifyEconomicAsset(
      { ...baseline, unknownField: true },
      now
    );

    expectDeepFrozen(incomplete);
    expectDeepFrozen(incompatible);
    expectDeepFrozen(invalid);
  });

  it.each([
    ['wrong chain', (input: SyntheticInput) => ({ ...input, chainId: 4663 })],
    [
      'duplicate contract address',
      (input: SyntheticInput) => ({ ...input, usdG: input.sourceToken })
    ],
    [
      'cross-asset evidence',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            assetId: 'asset:synthetic:other'
          }
        }
      })
    ],
    [
      'wrong evidence source contract',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            sourceContract: input.wrappedToken
          }
        }
      })
    ],
    [
      'wrong dossier source token',
      (input: SyntheticInput) => ({
        ...input,
        publicDossier: {
          ...input.publicDossier,
          sourceToken: input.wrappedToken
        }
      })
    ],
    [
      'wrong custody vault',
      (input: SyntheticInput) => ({
        ...input,
        custodyTreatment: {
          ...input.custodyTreatment,
          wrapperVault: input.wrappedToken
        }
      })
    ],
    [
      'wrong rights wrapper',
      (input: SyntheticInput) => ({
        ...input,
        wrapperRights: {
          ...input.wrapperRights,
          wrappedToken: input.sourceToken
        }
      })
    ],
    [
      'wrong venue wrapper',
      (input: SyntheticInput) => ({
        ...input,
        venueScope: {
          ...input.venueScope,
          wrappedToken: input.sourceToken
        }
      })
    ],
    [
      'wrong redemption source',
      (input: SyntheticInput) => ({
        ...input,
        redemption: {
          ...input.redemption,
          sourceToken: input.wrappedToken
        }
      })
    ],
    [
      'conflicting policy IDs',
      (input: SyntheticInput) => ({
        ...input,
        territorialScope: {
          ...input.territorialScope,
          policyId: 'policy:synthetic:other'
        }
      })
    ],
    [
      'duplicate evidence IDs',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            evidenceId: input.publicDossier.evidence.evidenceId
          }
        }
      })
    ],
    [
      'unsorted venue IDs',
      (input: SyntheticInput) => ({
        ...input,
        venueScope: {
          ...input.venueScope,
          venueIds: ['venue:synthetic:b', 'venue:synthetic:a']
        }
      })
    ],
    [
      'invalid hash',
      (input: SyntheticInput) => ({
        ...input,
        deployment: { ...input.deployment, sourceCodeHash: 'not-a-hash' }
      })
    ],
    [
      'noncanonical total supply',
      (input: SyntheticInput) => ({
        ...input,
        tokenState: { ...input.tokenState, totalSupply: '01' }
      })
    ]
  ] as const)('rejects invalid binding: %s', (_name, mutate) => {
    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
        mutate(syntheticInput('testnet')),
        now
      )
    ).toEqual(invalidResult);
  });

  it.each([
    [
      'future observation',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            observedAt: '2026-07-20T11:00:00.001Z'
          }
        }
      }),
      now
    ],
    [
      'expiry at now',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            expiresAt: now.toISOString()
          }
        }
      }),
      now
    ],
    [
      'reversed window',
      (input: SyntheticInput) => ({
        ...input,
        deployment: {
          ...input.deployment,
          evidence: {
            ...input.deployment.evidence,
            observedAt: '2026-07-20T10:30:00.000Z',
            expiresAt: '2026-07-20T10:29:00.000Z'
          }
        }
      }),
      now
    ],
    [
      'future dossier generation',
      (input: SyntheticInput) => ({
        ...input,
        publicDossier: {
          ...input.publicDossier,
          generatedAt: '2026-07-20T11:00:00.001Z'
        }
      }),
      now
    ],
    [
      'invalid caller time',
      (input: SyntheticInput) => input,
      new Date(Number.NaN)
    ]
  ] as const)('rejects invalid time: %s', (_name, mutate, at) => {
    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
        mutate(syntheticInput('testnet')),
        at
      )
    ).toEqual(invalidResult);
  });

  it('accepts evidence observed exactly at the caller time', () => {
    const baseline = syntheticInput('testnet');
    const input = {
      ...baseline,
      abiBehavior: {
        ...baseline.abiBehavior,
        evidence: {
          ...baseline.abiBehavior.evidence,
          observedAt: now.toISOString()
        }
      }
    };

    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(input, now)
        .ok
    ).toBe(true);
  });

  it('copies caller time by its Date semantic value', () => {
    class VaryingDate extends Date {
      calls = 0;

      override getTime(): number {
        this.calls += 1;
        return this.calls === 1
          ? super.getTime()
          : Date.parse('2026-07-20T13:00:00.000Z');
      }
    }
    const varyingNow = new VaryingDate(now);

    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
        syntheticInput('testnet'),
        varyingNow
      ).ok
    ).toBe(true);
    expect(varyingNow.calls).toBe(0);
  });

  it('uses the first incompatible reason in canonical precedence', () => {
    const baseline = syntheticInput('testnet');
    const input = {
      ...baseline,
      deployment: { ...baseline.deployment, implementationChanged: true },
      abiBehavior: {
        ...baseline.abiBehavior,
        proxyAmbiguous: true,
        feeOnTransfer: true,
        rebasing: true
      }
    };

    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(input, now)
    ).toEqual({
      ok: false,
      error: {
        family: 'economic_asset_qualification_incompatible',
        reason: 'proxy_ambiguous'
      }
    });
  });

  it('rejects accessors without invoking them', () => {
    const input = structuredClone(syntheticInput('testnet'));
    let accessed = false;
    Object.defineProperty(input.deployment, 'sourceCodeHash', {
      enumerable: true,
      get: () => {
        accessed = true;
        return input.publicDossier.sourceCodeHash;
      }
    });

    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(input, now)
    ).toEqual(invalidResult);
    expect(accessed).toBe(false);
  });

  it.each([
    ['top-level unknown field', { privateKey: 'synthetic-forbidden' }],
    ['unsafe number', { unsafe: Number.MAX_SAFE_INTEGER + 1 }],
    ['function', { unsafe: () => 'forbidden' }],
    ['date object', { unsafe: new Date() }]
  ] as const)('rejects hostile plain input: %s', (_name, addition) => {
    expect(
      createEconomicAssetQualifier('testnet').qualifyEconomicAsset(
        { ...syntheticInput('testnet'), ...addition },
        now
      )
    ).toEqual(invalidResult);
  });

  it('rejects symbol, non-enumerable, prototype, proxy, and cyclic input', () => {
    const qualifier = createEconomicAssetQualifier('testnet');
    const symbolInput = structuredClone(syntheticInput('testnet'));
    Object.defineProperty(symbolInput, Symbol('unsafe'), {
      value: 'unsafe',
      enumerable: true
    });
    const hiddenInput = structuredClone(syntheticInput('testnet'));
    Object.defineProperty(hiddenInput, 'unsafe', {
      value: 'unsafe',
      enumerable: false
    });
    class NonPlainInput {
      readonly unsafe = true;
    }
    const prototypeInput = Object.assign(
      new NonPlainInput(),
      syntheticInput('testnet')
    );
    const proxyInput = new Proxy(syntheticInput('testnet'), {});
    const cyclicInput = structuredClone(
      syntheticInput('testnet')
    ) as unknown as Record<string, unknown>;
    cyclicInput.cycle = cyclicInput;

    for (const input of [
      symbolInput,
      hiddenInput,
      prototypeInput,
      proxyInput,
      cyclicInput
    ]) {
      expect(qualifier.qualifyEconomicAsset(input, now)).toEqual(invalidResult);
    }
  });

  it('rejects excessive depth and property count', () => {
    const deep: Record<string, unknown> = {};
    let cursor = deep;
    for (let index = 0; index < 13; index += 1) {
      const next: Record<string, unknown> = {};
      cursor.next = next;
      cursor = next;
    }
    const wide = Object.fromEntries(
      Array.from({ length: 2001 }, (_, index) => [`key${String(index)}`, index])
    );
    const qualifier = createEconomicAssetQualifier('testnet');

    expect(
      qualifier.qualifyEconomicAsset(
        { ...syntheticInput('testnet'), unsafe: deep },
        now
      )
    ).toEqual(invalidResult);
    expect(qualifier.qualifyEconomicAsset(wide, now)).toEqual(invalidResult);
  });

  it('returns detached deeply immutable deterministic private-data-free results', () => {
    const input = structuredClone(syntheticInput('testnet'));
    const qualifier = createEconomicAssetQualifier('testnet');
    const first = qualifier.qualifyEconomicAsset(input, now);
    const beforeMutation = JSON.stringify(first);

    expect(Reflect.set(input, 'assetId', 'asset:synthetic:mutated')).toBe(true);
    const second = qualifier.qualifyEconomicAsset(
      structuredClone(syntheticInput('testnet')),
      new Date(now.getTime())
    );
    const serialized = JSON.stringify(first);

    expect(serialized).toBe(beforeMutation);
    expect(JSON.stringify(second)).toBe(serialized);
    expectDeepFrozen(first);
    expectDeepFrozen(second);
    for (const forbidden of [
      'identity',
      'eligibility',
      'credential',
      'privateKey',
      'providerPayload',
      'legalConclusion',
      'endorsement',
      'recordkeeper',
      'officialOwner',
      'universallyTransferable',
      'RETAIL_ECONOMIC_ACCESS_ENABLED',
      'ASSET_WRAPPING_ENABLED',
      'EMBEDDED_TRADING_ENABLED',
      'PROTOCOL_FEES_ENABLED',
      'DINO_STAKING_ENABLED',
      'DINO_FEE_SHARING_ENABLED'
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
