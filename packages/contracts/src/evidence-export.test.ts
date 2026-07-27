import { describe, expect, it } from 'vitest';
import {
  createPublicAssetDossier,
  passportEvidenceExportSchema
} from './evidence-export.js';

const assetId = 'asset:synthetic';
const asset = {
  id: assetId,
  name: 'Synthetic Asset',
  symbol: 'SYN',
  chainId: 31337,
  contractAddress: `0x${'1'.repeat(40)}`,
  status: 'observed' as const,
  facts: []
};
const document = {
  id: 'document:synthetic',
  assetId,
  title: 'Synthetic public document',
  version: '1',
  url: 'https://issuer.example/synthetic.pdf',
  sha256: 'a'.repeat(64),
  publishedAt: '2026-07-16T00:00:00.000Z',
  source: 'declared_by_issuer' as const,
  publisher: 'Synthetic issuer',
  rightsEvidenceId: 'rights:synthetic'
};
const alert = {
  id: 'alert:synthetic',
  networkId: 'network:synthetic',
  assetId,
  type: 'supply' as const,
  severity: 'warning' as const,
  status: 'open' as const,
  evidenceEventId: null,
  openedAt: '2026-07-16T00:01:00.000Z'
};
const event = {
  id: 'event:synthetic',
  assetId,
  transactionHash: `0x${'b'.repeat(64)}`,
  blockNumber: '100',
  logIndex: 0,
  eventName: 'Transfer',
  finality: 'final' as const,
  observedAt: '2026-07-16T00:02:00.000Z',
  finalizedAt: '2026-07-16T00:03:00.000Z',
  source: 'observed_onchain' as const
};

function exportFixture() {
  return {
    schemaVersion: '1.0.0',
    generatedAt: '2026-07-16T00:04:00.000Z',
    asset,
    documents: [document],
    alerts: [alert],
    history: [event]
  };
}

const dossierEvidence = {
  reference: 'https://evidence.example/asset',
  observedAt: '2026-07-19T10:00:00.000Z',
  expiresAt: '2026-08-19T10:00:00.000Z'
};

function dossierFixture() {
  return {
    asset: {
      assetId: 'asset:synthetic',
      name: 'Synthetic Asset',
      symbol: 'SYN',
      network: {
        name: 'Robinhood Chain' as const,
        chainId: 4663 as const,
        gasAsset: 'ETH' as const
      },
      contractAddress: `0x${'1'.repeat(40)}`,
      evidence: { ...dossierEvidence, source: 'declared_by_issuer' as const }
    },
    deployment: {
      assetId: 'asset:synthetic',
      contractAddress: `0x${'1'.repeat(40)}`,
      codeHash: 'a'.repeat(64),
      evidence: { ...dossierEvidence, source: 'observed_onchain' as const }
    },
    issuer: {
      assetId: 'asset:synthetic',
      issuerId: 'issuer:synthetic',
      name: 'Synthetic Issuer',
      evidence: { ...dossierEvidence, source: 'declared_by_issuer' as const }
    },
    roles: [
      {
        id: 'role:synthetic:admin',
        assetId: 'asset:synthetic',
        role: 'admin',
        address: `0x${'2'.repeat(40)}`,
        evidence: { ...dossierEvidence, source: 'observed_onchain' as const }
      }
    ],
    supply: {
      assetId: 'asset:synthetic',
      totalSupply: '1000000',
      decimals: 18,
      evidence: { ...dossierEvidence, source: 'observed_onchain' as const }
    },
    pause: {
      assetId: 'asset:synthetic',
      status: 'observed' as const,
      evidence: { ...dossierEvidence, source: 'observed_onchain' as const }
    },
    policy: {
      assetId: 'asset:synthetic',
      policyId: 'policy:synthetic',
      rulesHash: 'b'.repeat(64),
      evidence: { ...dossierEvidence, source: 'declared_by_issuer' as const }
    },
    documents: [
      {
        id: 'document:synthetic',
        assetId: 'asset:synthetic',
        title: 'Synthetic public document',
        version: '1',
        url: 'https://issuer.example/synthetic.pdf',
        sha256: 'c'.repeat(64),
        publishedAt: '2026-07-19T09:00:00.000Z',
        source: 'declared_by_issuer' as const,
        publisher: 'Synthetic Issuer',
        rightsEvidenceId: 'rights:synthetic'
      }
    ],
    publicationRights: [
      {
        id: 'rights:synthetic',
        assetId: 'asset:synthetic',
        documentId: 'document:synthetic',
        publisher: 'Synthetic Issuer',
        scope: 'public_display' as const,
        evidence: { ...dossierEvidence, source: 'declared_by_issuer' as const }
      }
    ]
  };
}

describe('Passport evidence export contract', () => {
  it('constructs one deterministic public asset dossier', () => {
    const input = dossierFixture();
    const generatedAt = '2026-07-19T12:00:00.000Z';

    expect(createPublicAssetDossier(input, new Date(generatedAt))).toEqual({
      ok: true,
      dossier: {
        schemaVersion: '1.0.0',
        generatedAt,
        ...input,
        officialRecord: {
          status: 'unavailable',
          decisionReference: 'A-03'
        }
      },
      evidenceExport: {
        schemaVersion: '1.0.0',
        generatedAt,
        asset: {
          id: input.asset.assetId,
          name: input.asset.name,
          symbol: input.asset.symbol,
          chainId: 4663,
          contractAddress: input.asset.contractAddress,
          status: 'observed',
          facts: [
            {
              category: 'contract',
              label: 'Contract code hash',
              value: input.deployment.codeHash,
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'contract',
              label: 'Deployed contract',
              value: input.deployment.contractAddress,
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'issuer',
              label: 'Asset declaration',
              value: input.asset.assetId,
              source: 'declared_by_issuer',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'issuer',
              label: 'Issuer declaration',
              value: `${input.issuer.issuerId}:${input.issuer.name}`,
              source: 'declared_by_issuer',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'policy',
              label: 'Pause state',
              value: 'observed',
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'policy',
              label: 'Public policy rules hash',
              value: input.policy.rulesHash,
              source: 'declared_by_issuer',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'role',
              label: 'Role: admin',
              value: input.roles[0]!.address,
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'supply',
              label: 'Decimals',
              value: '18',
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            },
            {
              category: 'supply',
              label: 'Total supply',
              value: input.supply.totalSupply,
              source: 'observed_onchain',
              observedAt: dossierEvidence.observedAt,
              reference: dossierEvidence.reference
            }
          ]
        },
        documents: input.documents,
        alerts: [],
        history: []
      }
    });
  });

  it('canonicalizes dossier collection order without mutating input', () => {
    const input = dossierFixture();
    const secondRole = {
      ...input.roles[0]!,
      id: 'role:synthetic:auditor',
      role: 'auditor'
    };
    const secondDocument = {
      ...input.documents[0]!,
      id: 'document:synthetic:2',
      title: 'Second synthetic document',
      url: 'https://issuer.example/synthetic-2.pdf',
      sha256: 'd'.repeat(64),
      rightsEvidenceId: 'rights:synthetic:2'
    };
    const secondRights = {
      ...input.publicationRights[0]!,
      id: 'rights:synthetic:2',
      documentId: 'document:synthetic:2'
    };
    const ascending = {
      ...input,
      roles: [input.roles[0]!, secondRole],
      documents: [input.documents[0]!, secondDocument],
      publicationRights: [input.publicationRights[0]!, secondRights]
    };
    const descending = {
      ...input,
      roles: [...ascending.roles].reverse(),
      documents: [...ascending.documents].reverse(),
      publicationRights: [...ascending.publicationRights].reverse()
    };
    const originalOrder = descending.roles.map((role) => role.id);
    const now = new Date('2026-07-19T12:00:00.000Z');

    expect(JSON.stringify(createPublicAssetDossier(descending, now))).toBe(
      JSON.stringify(createPublicAssetDossier(ascending, now))
    );
    expect(descending.roles.map((role) => role.id)).toEqual(originalOrder);
  });

  it('uses locale-independent code-unit ordering', () => {
    const input = dossierFixture();
    input.roles = [
      { ...input.roles[0]!, id: 'role:synthetic:a', role: 'a' },
      { ...input.roles[0]!, id: 'role:synthetic:A', role: 'A' }
    ];

    const result = createPublicAssetDossier(
      input,
      new Date('2026-07-19T12:00:00.000Z')
    );
    if (!result.ok) {
      throw new Error('Expected a complete dossier.');
    }

    expect(result.dossier.roles.map((role) => role.id)).toEqual([
      'role:synthetic:A',
      'role:synthetic:a'
    ]);
    expect(
      result.evidenceExport.asset.facts
        .filter((fact) => fact.category === 'role')
        .map((fact) => fact.label)
    ).toEqual(['Role: A', 'Role: a']);
  });

  it.each([
    ['asset', 'asset'],
    ['deployment', 'deployment'],
    ['issuer', 'issuer'],
    ['roles', 'roles'],
    ['supply', 'supply'],
    ['pause', 'pause'],
    ['policy', 'policy'],
    ['documents', 'documents'],
    ['publicationRights', 'publication_rights']
  ] as const)(
    'returns explicit incompleteness for missing %s',
    (key, category) => {
      const input = structuredClone(dossierFixture()) as Record<
        string,
        unknown
      >;
      delete input[key];

      expect(
        createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
      ).toEqual({
        ok: false,
        error: {
          family: 'public_asset_dossier_incomplete',
          missing: [category]
        }
      });
    }
  );

  it('returns missing categories in canonical order', () => {
    const input = structuredClone(dossierFixture()) as Record<string, unknown>;
    delete input.asset;
    input.roles = [];
    delete input.policy;

    expect(
      createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
    ).toEqual({
      ok: false,
      error: {
        family: 'public_asset_dossier_incomplete',
        missing: ['asset', 'roles', 'policy']
      }
    });
  });

  it('rejects unknown fields before reporting incompleteness', () => {
    const topLevel = structuredClone(dossierFixture()) as Record<
      string,
      unknown
    >;
    delete topLevel.asset;
    topLevel.privateClaim = 'not allowed';

    const nested = structuredClone(dossierFixture()) as Record<string, unknown>;
    delete nested.asset;
    nested.issuer = {
      ...(nested.issuer as Record<string, unknown>),
      eligibility: 'approved'
    };

    [topLevel, nested].forEach((input) => {
      expect(
        createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
      ).toEqual({
        ok: false,
        error: { family: 'public_asset_dossier_invalid' }
      });
    });
  });

  it.each(['javascript:alert(1)', 'https://user:password@evidence.example/x'])(
    'rejects non-public dossier URL %s at the constructor boundary',
    (reference) => {
      const input = dossierFixture();
      input.asset.evidence.reference = reference;

      expect(
        createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
      ).toEqual({
        ok: false,
        error: { family: 'public_asset_dossier_invalid' }
      });
    }
  );

  it.each([
    [
      'duplicate IDs',
      () => {
        const input = dossierFixture();
        return { ...input, roles: [input.roles[0]!, input.roles[0]!] };
      }
    ],
    [
      'cross-asset evidence',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          supply: { ...input.supply, assetId: 'asset:other' }
        };
      }
    ],
    [
      'address conflicts',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          deployment: {
            ...input.deployment,
            contractAddress: `0x${'3'.repeat(40)}`
          }
        };
      }
    ],
    [
      'mismatched publication rights',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          publicationRights: [
            { ...input.publicationRights[0]!, documentId: 'document:other' }
          ]
        };
      }
    ]
  ] as const)(
    'rejects %s before reporting incompleteness',
    (_name, buildInput) => {
      const input = buildInput() as unknown as Record<string, unknown>;
      delete input.issuer;

      expect(
        createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
      ).toEqual({
        ok: false,
        error: { family: 'public_asset_dossier_invalid' }
      });
    }
  );

  it.each([
    [
      'duplicate IDs',
      () => {
        const input = dossierFixture();
        return { ...input, roles: [input.roles[0]!, input.roles[0]!] };
      }
    ],
    [
      'cross-asset evidence',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          supply: { ...input.supply, assetId: 'asset:other' }
        };
      }
    ],
    [
      'address conflicts',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          deployment: {
            ...input.deployment,
            contractAddress: `0x${'3'.repeat(40)}`
          }
        };
      }
    ],
    [
      'mismatched publication rights',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          publicationRights: [
            { ...input.publicationRights[0]!, documentId: 'document:other' }
          ]
        };
      }
    ],
    [
      'unknown claims',
      () => ({ ...dossierFixture(), transactionApproved: true })
    ]
  ] as const)('returns a stable invalid result for %s', (_name, buildInput) => {
    expect(
      createPublicAssetDossier(
        buildInput(),
        new Date('2026-07-19T12:00:00.000Z')
      )
    ).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_invalid' }
    });
  });

  it('returns a stable invalid result for invalid semantic time', () => {
    expect(
      createPublicAssetDossier(dossierFixture(), new Date('invalid'))
    ).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_invalid' }
    });
  });

  it.each([
    ['roles', 'roles'],
    ['documents', 'documents'],
    ['publicationRights', 'publication_rights']
  ] as const)(
    'returns explicit incompleteness for empty %s',
    (key, category) => {
      expect(
        createPublicAssetDossier(
          { ...dossierFixture(), [key]: [] },
          new Date('2026-07-19T12:00:00.000Z')
        )
      ).toEqual({
        ok: false,
        error: {
          family: 'public_asset_dossier_incomplete',
          missing: [category]
        }
      });
    }
  );

  it('accepts one complete synthetic public snapshot', () => {
    expect(passportEvidenceExportSchema.parse(exportFixture())).toEqual(
      exportFixture()
    );
  });

  it.each([
    [
      'future evidence',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          asset: {
            ...input.asset,
            evidence: {
              ...input.asset.evidence,
              observedAt: '2026-07-19T12:00:01.000Z'
            }
          }
        };
      }
    ],
    [
      'reversed evidence window',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          deployment: {
            ...input.deployment,
            evidence: {
              ...input.deployment.evidence,
              observedAt: '2026-07-19T11:00:00.000Z',
              expiresAt: '2026-07-19T10:00:00.000Z'
            }
          }
        };
      }
    ],
    [
      'stale evidence',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          supply: {
            ...input.supply,
            evidence: {
              ...input.supply.evidence,
              expiresAt: '2026-07-19T12:00:00.000Z'
            }
          }
        };
      }
    ],
    [
      'future document publication',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          documents: [
            {
              ...input.documents[0]!,
              publishedAt: '2026-07-19T12:00:01.000Z'
            }
          ]
        };
      }
    ],
    [
      'expired publication rights',
      () => {
        const input = dossierFixture();
        return {
          ...input,
          publicationRights: [
            {
              ...input.publicationRights[0]!,
              evidence: {
                ...input.publicationRights[0]!.evidence,
                expiresAt: '2026-07-19T12:00:00.000Z'
              }
            }
          ]
        };
      }
    ]
  ] as const)('rejects %s', (_name, buildInput) => {
    expect(
      createPublicAssetDossier(
        buildInput(),
        new Date('2026-07-19T12:00:00.000Z')
      )
    ).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_invalid' }
    });
  });

  it('rejects accessors without invoking them', () => {
    const input = dossierFixture();
    let accessorCalls = 0;
    Object.defineProperty(input.asset, 'name', {
      enumerable: true,
      get() {
        accessorCalls += 1;
        return 'Synthetic Asset';
      }
    });

    expect(
      createPublicAssetDossier(input, new Date('2026-07-19T12:00:00.000Z'))
    ).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_invalid' }
    });
    expect(accessorCalls).toBe(0);
  });

  it.each([
    ['transparent proxy', () => new Proxy(dossierFixture(), {})],
    [
      'throwing proxy',
      () =>
        new Proxy(dossierFixture(), {
          getOwnPropertyDescriptor() {
            throw new Error('private proxy detail');
          }
        })
    ],
    [
      'symbol key',
      () => {
        const input = dossierFixture();
        Object.defineProperty(input, Symbol('private'), { value: 'secret' });
        return input;
      }
    ],
    [
      'non-plain prototype',
      () => {
        const input = dossierFixture();
        Object.setPrototypeOf(input, { inherited: true });
        return input;
      }
    ],
    [
      'cyclic input',
      () => {
        const input = dossierFixture() as ReturnType<typeof dossierFixture> & {
          cycle?: unknown;
        };
        input.cycle = input;
        return input;
      }
    ],
    [
      'excessive depth',
      () => {
        const input = dossierFixture() as ReturnType<typeof dossierFixture> & {
          nested?: unknown;
        };
        let nested: Record<string, unknown> = {};
        input.nested = nested;
        for (let index = 0; index < 13; index += 1) {
          const next: Record<string, unknown> = {};
          nested.next = next;
          nested = next;
        }
        return input;
      }
    ],
    [
      'excessive property count',
      () => {
        const input = dossierFixture() as ReturnType<typeof dossierFixture> & {
          flood?: Record<string, number>;
        };
        input.flood = Object.fromEntries(
          Array.from({ length: 2001 }, (_, index) => [
            `key${String(index)}`,
            index
          ])
        );
        return input;
      }
    ]
  ] as const)('rejects %s input', (_name, buildInput) => {
    expect(
      createPublicAssetDossier(
        buildInput(),
        new Date('2026-07-19T12:00:00.000Z')
      )
    ).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_invalid' }
    });
  });

  it('returns detached and deeply immutable dossier results', () => {
    const input = dossierFixture();
    const result = createPublicAssetDossier(
      input,
      new Date('2026-07-19T12:00:00.000Z')
    );
    if (!result.ok) {
      throw new Error('Expected a complete dossier.');
    }

    input.asset.name = 'Caller mutation';
    input.documents[0]!.title = 'Caller mutation';
    expect(result.dossier.asset.name).toBe('Synthetic Asset');
    expect(result.dossier.documents[0]!.title).toBe(
      'Synthetic public document'
    );

    const assertDeepFrozen = (value: unknown): void => {
      if (typeof value !== 'object' || value === null) {
        return;
      }
      expect(Object.isFrozen(value)).toBe(true);
      Object.values(value).forEach(assertDeepFrozen);
    };
    assertDeepFrozen(result);

    expect(() => {
      result.dossier.asset.name = 'Output mutation';
    }).toThrow(TypeError);
  });

  it('deeply freezes invalid and incomplete results', () => {
    const invalid = createPublicAssetDossier(
      null,
      new Date('2026-07-19T12:00:00.000Z')
    );
    const incomplete = createPublicAssetDossier(
      {},
      new Date('2026-07-19T12:00:00.000Z')
    );
    if (invalid.ok || incomplete.ok) {
      throw new Error('Expected failure results.');
    }

    expect(Object.isFrozen(invalid)).toBe(true);
    expect(Object.isFrozen(invalid.error)).toBe(true);
    expect(Object.isFrozen(incomplete)).toBe(true);
    expect(Object.isFrozen(incomplete.error)).toBe(true);
    if (
      !incomplete.ok &&
      incomplete.error.family === 'public_asset_dossier_incomplete'
    ) {
      expect(Object.isFrozen(incomplete.error.missing)).toBe(true);
    } else {
      throw new Error('Expected an incomplete dossier.');
    }
  });

  it.each([
    ['documents', { ...document, assetId: 'asset:other' }],
    ['alerts', { ...alert, assetId: 'asset:other' }],
    ['history', { ...event, assetId: 'asset:other' }]
  ] as const)('rejects cross-asset %s evidence', (collection, record) => {
    expect(() =>
      passportEvidenceExportSchema.parse({
        ...exportFixture(),
        [collection]: [record]
      })
    ).toThrow();
  });

  it.each(['documents', 'alerts', 'history'] as const)(
    'caps %s at 100 records',
    (collection) => {
      const record = exportFixture()[collection][0];
      expect(() =>
        passportEvidenceExportSchema.parse({
          ...exportFixture(),
          [collection]: Array.from({ length: 101 }, () => record)
        })
      ).toThrow();
    }
  );

  it('rejects extra export and nested asset fields', () => {
    expect(() =>
      passportEvidenceExportSchema.parse({
        ...exportFixture(),
        privateNotes: 'not allowed'
      })
    ).toThrow();
    expect(() =>
      passportEvidenceExportSchema.parse({
        ...exportFixture(),
        asset: { ...asset, eligibility: 'approved' }
      })
    ).toThrow();
  });
});
