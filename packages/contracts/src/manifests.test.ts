import { describe, expect, it } from 'vitest';
import {
  assetManifestSchema,
  capabilityManifestSchema,
  officialRecordAvailabilitySchema,
  policyManifestSchema,
  publicAssetDossierSchema,
  publicAssetDossierInputSchema,
  signedManifestEnvelopeSchema,
  validateManifestWindow
} from './manifests.js';

const disabledCapabilities = {
  OBSERVE_MAINNET_ENABLED: false,
  PARTNER_PASSPORT_ENABLED: false,
  ISSUER_STUDIO_ENABLED: false,
  RESTRICTED_ASSET_DEPLOYMENT_ENABLED: false,
  PARTNER_HANDOFF_ENABLED: false,
  INLINE_PERMIT_DVP_ENABLED: false,
  AUTHORIZED_TRANSFERS_ENABLED: false,
  RECORDKEEPER_SYNC_ENABLED: false,
  PUBLIC_VERIFICATION_ENABLED: false,
  VERIFIER_STAKING_ENABLED: false,
  VERIFIER_REWARDS_ENABLED: false,
  DINO_TOKEN_INTEGRATION_ENABLED: false,
  ROBINHOOD_APP_INTEGRATION_ENABLED: false,
  PUBLIC_PERMANENT_STORAGE_ENABLED: false,
  RETAIL_ECONOMIC_ACCESS_ENABLED: false,
  ASSET_WRAPPING_ENABLED: false,
  EMBEDDED_TRADING_ENABLED: false,
  PROTOCOL_FEES_ENABLED: false,
  DINO_STAKING_ENABLED: false,
  DINO_FEE_SHARING_ENABLED: false
} as const;

const manifestMetadata = {
  manifestId: 'manifest:synthetic-asset:1',
  schemaVersion: '1.0.0',
  issuedAt: '2026-07-13T00:00:00.000Z',
  expiresAt: '2026-08-13T00:00:00.000Z',
  publisherId: 'publisher:synthetic',
  approvalReferenceIds: ['approval:synthetic-publication']
};

const assetManifest = {
  ...manifestMetadata,
  assetId: 'synthetic-asset',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  network: {
    name: 'Robinhood Chain',
    chainId: 4663,
    gasAsset: 'ETH'
  },
  contractAddress: '0x0000000000000000000000000000000000000001',
  codeHash: 'a'.repeat(64),
  facts: [
    {
      category: 'supply',
      label: 'Supply',
      value: '1000',
      source: 'observed_onchain',
      observedAt: '2026-07-13T00:00:00.000Z',
      reference: 'https://explorer.example/address/0x1'
    }
  ],
  documentVersionIds: ['document:synthetic:1']
};

const dossierEvidence = {
  reference: 'https://evidence.example/asset',
  observedAt: '2026-07-19T10:00:00.000Z',
  expiresAt: '2026-08-19T10:00:00.000Z'
};

const publicAssetDossierInput = {
  asset: {
    assetId: 'asset:synthetic',
    name: 'Synthetic Asset',
    symbol: 'SYN',
    network: {
      name: 'Robinhood Chain',
      chainId: 4663,
      gasAsset: 'ETH'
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

describe('v4 manifest contracts', () => {
  it('accepts a complete public asset dossier input', () => {
    expect(
      publicAssetDossierInputSchema.parse(publicAssetDossierInput)
    ).toEqual(publicAssetDossierInput);
  });

  it('forces official-record status unavailable under A-03', () => {
    expect(
      officialRecordAvailabilitySchema.parse({
        status: 'unavailable',
        decisionReference: 'A-03'
      })
    ).toEqual({ status: 'unavailable', decisionReference: 'A-03' });
    expect(() =>
      officialRecordAvailabilitySchema.parse({
        status: 'observed',
        decisionReference: 'A-03'
      })
    ).toThrow();
  });

  it('rejects duplicate dossier role IDs', () => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        roles: [
          publicAssetDossierInput.roles[0],
          publicAssetDossierInput.roles[0]
        ]
      })
    ).toThrow();
  });

  it.each(['documents', 'publicationRights'] as const)(
    'rejects duplicate dossier %s IDs',
    (collection) => {
      const record = publicAssetDossierInput[collection][0];
      expect(() =>
        publicAssetDossierInputSchema.parse({
          ...publicAssetDossierInput,
          [collection]: [record, record]
        })
      ).toThrow();
    }
  );

  it('rejects cross-asset dossier evidence', () => {
    const otherAssetId = 'asset:other';
    const variants = [
      {
        ...publicAssetDossierInput,
        deployment: {
          ...publicAssetDossierInput.deployment,
          assetId: otherAssetId
        }
      },
      {
        ...publicAssetDossierInput,
        issuer: { ...publicAssetDossierInput.issuer, assetId: otherAssetId }
      },
      {
        ...publicAssetDossierInput,
        roles: [{ ...publicAssetDossierInput.roles[0], assetId: otherAssetId }]
      },
      {
        ...publicAssetDossierInput,
        supply: { ...publicAssetDossierInput.supply, assetId: otherAssetId }
      },
      {
        ...publicAssetDossierInput,
        pause: { ...publicAssetDossierInput.pause, assetId: otherAssetId }
      },
      {
        ...publicAssetDossierInput,
        policy: { ...publicAssetDossierInput.policy, assetId: otherAssetId }
      },
      {
        ...publicAssetDossierInput,
        documents: [
          { ...publicAssetDossierInput.documents[0], assetId: otherAssetId }
        ]
      },
      {
        ...publicAssetDossierInput,
        publicationRights: [
          {
            ...publicAssetDossierInput.publicationRights[0],
            assetId: otherAssetId
          }
        ]
      }
    ];

    variants.forEach((variant) => {
      expect(() => publicAssetDossierInputSchema.parse(variant)).toThrow();
    });
  });

  it('rejects conflicting dossier contract addresses', () => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        deployment: {
          ...publicAssetDossierInput.deployment,
          contractAddress: `0x${'3'.repeat(40)}`
        }
      })
    ).toThrow();
  });

  it('rejects mismatched public document rights', () => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        publicationRights: [
          {
            ...publicAssetDossierInput.publicationRights[0],
            documentId: 'document:other'
          }
        ]
      })
    ).toThrow();
  });

  it('accepts only the bounded public asset dossier output', () => {
    const dossier = {
      schemaVersion: '1.0.0',
      generatedAt: '2026-07-19T12:00:00.000Z',
      ...publicAssetDossierInput,
      officialRecord: {
        status: 'unavailable' as const,
        decisionReference: 'A-03' as const
      }
    };

    expect(publicAssetDossierSchema.parse(dossier)).toEqual(dossier);
    expect(() =>
      publicAssetDossierSchema.parse({
        ...dossier,
        eligibility: 'approved'
      })
    ).toThrow();
  });

  it('rejects unknown fields and prohibited dossier claims', () => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        eligibility: 'approved'
      })
    ).toThrow();
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        issuer: {
          ...publicAssetDossierInput.issuer,
          officialRecordkeeper: true
        }
      })
    ).toThrow();
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        policy: {
          ...publicAssetDossierInput.policy,
          transferApproved: true
        }
      })
    ).toThrow();
  });

  it('rejects noncanonical hashes and wrong source or status vocabulary', () => {
    const variants = [
      {
        ...publicAssetDossierInput,
        deployment: {
          ...publicAssetDossierInput.deployment,
          codeHash: 'A'.repeat(64)
        }
      },
      {
        ...publicAssetDossierInput,
        documents: [
          { ...publicAssetDossierInput.documents[0], sha256: 'C'.repeat(64) }
        ]
      },
      {
        ...publicAssetDossierInput,
        issuer: {
          ...publicAssetDossierInput.issuer,
          evidence: {
            ...publicAssetDossierInput.issuer.evidence,
            source: 'observed_onchain'
          }
        }
      },
      {
        ...publicAssetDossierInput,
        pause: { ...publicAssetDossierInput.pause, status: 'approved' }
      }
    ];

    variants.forEach((variant) => {
      expect(() => publicAssetDossierInputSchema.parse(variant)).toThrow();
    });
  });

  it('rejects the wrong dossier network', () => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        asset: {
          ...publicAssetDossierInput.asset,
          network: { ...publicAssetDossierInput.asset.network, chainId: 1 }
        }
      })
    ).toThrow();
  });

  it.each([
    ['roles', 51],
    ['documents', 101],
    ['publicationRights', 101]
  ] as const)('bounds dossier %s', (collection, count) => {
    const record = publicAssetDossierInput[collection][0]!;
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        [collection]: Array.from({ length: count }, (_, index) => ({
          ...record,
          id: `${record.id}:${String(index)}`,
          ...(collection === 'documents'
            ? { rightsEvidenceId: `rights:synthetic:${String(index)}` }
            : {}),
          ...(collection === 'publicationRights'
            ? {
                documentId: `document:synthetic:${String(index)}`
              }
            : {})
        }))
      })
    ).toThrow();
  });

  it('bounds scalar dossier export inputs', () => {
    const oversizedUrl = `https://evidence.example/${'a'.repeat(2048)}`;
    const variants = [
      {
        ...publicAssetDossierInput,
        asset: {
          ...publicAssetDossierInput.asset,
          evidence: {
            ...publicAssetDossierInput.asset.evidence,
            reference: oversizedUrl
          }
        }
      },
      {
        ...publicAssetDossierInput,
        roles: [
          {
            ...publicAssetDossierInput.roles[0],
            role: `role${'a'.repeat(100)}`
          }
        ]
      },
      {
        ...publicAssetDossierInput,
        supply: {
          ...publicAssetDossierInput.supply,
          totalSupply: '1'.repeat(501)
        }
      },
      {
        ...publicAssetDossierInput,
        documents: [
          { ...publicAssetDossierInput.documents[0], url: oversizedUrl }
        ]
      }
    ];

    variants.forEach((variant) => {
      expect(() => publicAssetDossierInputSchema.parse(variant)).toThrow();
    });
  });

  it.each([
    'javascript:alert(1)',
    'data:text/plain,private',
    'file:///tmp/private',
    'ftp://evidence.example/asset',
    'https://user:password@evidence.example/asset'
  ])('rejects non-public dossier URL %s', (reference) => {
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        asset: {
          ...publicAssetDossierInput.asset,
          evidence: {
            ...publicAssetDossierInput.asset.evidence,
            reference
          }
        }
      })
    ).toThrow();
    expect(() =>
      publicAssetDossierInputSchema.parse({
        ...publicAssetDossierInput,
        documents: [{ ...publicAssetDossierInput.documents[0], url: reference }]
      })
    ).toThrow();
  });

  it('accepts a complete synthetic asset manifest', () => {
    expect(assetManifestSchema.parse(assetManifest)).toEqual(assetManifest);
  });

  it('accepts a disabled policy manifest without approving categories', () => {
    const policy = {
      ...manifestMetadata,
      manifestId: 'manifest:synthetic-policy:1',
      policyId: 'policy:synthetic:1',
      assetId: 'synthetic-asset',
      rulesHash: 'b'.repeat(64),
      signerKeyIds: ['key:synthetic-policy'],
      policyEpoch: 0,
      effectiveAt: '2026-07-13T00:00:00.000Z',
      enabled: false
    };

    expect(policyManifestSchema.parse(policy)).toEqual(policy);
  });

  it('requires every capability to remain disabled', () => {
    const manifest = {
      ...manifestMetadata,
      manifestId: 'manifest:synthetic-capabilities:1',
      capabilities: disabledCapabilities
    };
    expect(capabilityManifestSchema.parse(manifest)).toEqual(manifest);
    expect(() =>
      capabilityManifestSchema.parse({
        ...manifest,
        capabilities: {
          ...disabledCapabilities,
          PUBLIC_VERIFICATION_ENABLED: true
        }
      })
    ).toThrow();
    expect(() =>
      capabilityManifestSchema.parse({
        ...manifest,
        capabilities: {
          ...disabledCapabilities,
          UNREVIEWED_CAPABILITY_ENABLED: false
        }
      })
    ).toThrow();
  });

  it('accepts a bounded signed envelope without treating it as verified', () => {
    const envelope = {
      algorithm: 'Ed25519',
      payloadHash: 'c'.repeat(64),
      signerKeyId: 'key:synthetic-release',
      signature: 'c3ludGhldGljLXNpZ25hdHVyZQ==',
      issuedAt: '2026-07-13T00:00:00.000Z',
      expiresAt: '2026-08-13T00:00:00.000Z'
    };

    expect(signedManifestEnvelopeSchema.parse(envelope)).toEqual(envelope);
  });

  it('rejects unknown and prohibited fields', () => {
    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        passportNumber: 'SYNTHETIC-123'
      })
    ).toThrow();
    expect(() =>
      signedManifestEnvelopeSchema.parse({
        algorithm: 'Ed25519',
        payloadHash: 'c'.repeat(64),
        signerKeyId: 'key:synthetic-release',
        signature: 'c3ludGhldGljLXNpZ25hdHVyZQ==',
        issuedAt: '2026-07-13T00:00:00.000Z',
        expiresAt: '2026-08-13T00:00:00.000Z',
        privateKey: 'never-accepted'
      })
    ).toThrow();
  });

  it('rejects the wrong network and malformed public identifiers', () => {
    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        network: { ...assetManifest.network, chainId: 1 }
      })
    ).toThrow();
    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        contractAddress: '0x1234'
      })
    ).toThrow();
    expect(() =>
      assetManifestSchema.parse({ ...assetManifest, codeHash: 'abc' })
    ).toThrow();
  });

  it('rejects invalid timestamps and unapproved policy content', () => {
    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        issuedAt: 'not-a-timestamp'
      })
    ).toThrow();
    expect(() =>
      policyManifestSchema.parse({
        ...manifestMetadata,
        manifestId: 'manifest:synthetic-policy:1',
        policyId: 'policy:synthetic:1',
        assetId: 'synthetic-asset',
        rulesHash: 'b'.repeat(64),
        signerKeyIds: ['key:synthetic-policy'],
        policyEpoch: 0,
        effectiveAt: '2026-07-13T00:00:00.000Z',
        enabled: false,
        transferCategories: ['unapproved']
      })
    ).toThrow();
  });

  it('requires sources, publishers, and approval references', () => {
    const factWithoutSource = { ...assetManifest.facts[0] } as Record<
      string,
      unknown
    >;
    delete factWithoutSource.source;

    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        facts: [factWithoutSource]
      })
    ).toThrow();
    expect(() =>
      assetManifestSchema.parse({ ...assetManifest, publisherId: '' })
    ).toThrow();
    expect(() =>
      assetManifestSchema.parse({
        ...assetManifest,
        approvalReferenceIds: []
      })
    ).toThrow();
  });

  it('validates time windows against an explicit current time', () => {
    expect(() =>
      validateManifestWindow(
        {
          issuedAt: '2026-07-13T00:00:00.000Z',
          expiresAt: '2026-08-13T00:00:00.000Z'
        },
        new Date('2026-07-20T00:00:00.000Z')
      )
    ).not.toThrow();
    expect(() =>
      validateManifestWindow(
        {
          issuedAt: '2026-08-13T00:00:00.000Z',
          expiresAt: '2026-07-13T00:00:00.000Z'
        },
        new Date('2026-07-20T00:00:00.000Z')
      )
    ).toThrow('Manifest expiration must follow issuance.');
    expect(() =>
      validateManifestWindow(
        {
          issuedAt: '2026-06-13T00:00:00.000Z',
          expiresAt: '2026-07-13T00:00:00.000Z'
        },
        new Date('2026-07-20T00:00:00.000Z')
      )
    ).toThrow('Manifest is expired.');
    expect(() =>
      validateManifestWindow(
        {
          issuedAt: '2026-07-21T00:00:00.000Z',
          expiresAt: '2026-08-13T00:00:00.000Z'
        },
        new Date('2026-07-20T00:00:00.000Z')
      )
    ).toThrow('Manifest issuance is in the future.');
    expect(() =>
      validateManifestWindow(
        {
          issuedAt: '2026-07-13T00:00:00.000Z',
          expiresAt: '2026-08-13T00:00:00.000Z'
        },
        new Date('invalid')
      )
    ).toThrow('Current time is invalid.');
  });

  it('rejects ambiguous signature encodings and algorithms', () => {
    const envelope = {
      algorithm: 'Ed25519',
      payloadHash: 'c'.repeat(64),
      signerKeyId: 'key:synthetic-release',
      signature: 'c3ludGhldGljLXNpZ25hdHVyZQ==',
      issuedAt: '2026-07-13T00:00:00.000Z',
      expiresAt: '2026-08-13T00:00:00.000Z'
    };

    expect(() =>
      signedManifestEnvelopeSchema.parse({
        ...envelope,
        algorithm: 'RSA'
      })
    ).toThrow();
    expect(() =>
      signedManifestEnvelopeSchema.parse({
        ...envelope,
        signature: 'not base64'
      })
    ).toThrow();
    expect(() =>
      signedManifestEnvelopeSchema.parse({
        ...envelope,
        payloadHash: 'C'.repeat(64)
      })
    ).toThrow();
  });
});
