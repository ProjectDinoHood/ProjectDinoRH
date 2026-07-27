import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { readFileSync } from 'node:fs';
import {
  canonicalPublicAssetDossierHash,
  manifestAcceptanceCandidateSchema,
  parsePublicAssetDossierAcceptanceCandidate,
  PostgresManifestAcceptanceRepository,
  publicAssetDossierAcceptanceCandidateSchema
} from './manifests.js';

const metadata = {
  manifestId: 'manifest:synthetic:1',
  schemaVersion: '1.0.0',
  issuedAt: '2026-07-14T00:00:00.000Z',
  expiresAt: '2026-08-14T00:00:00.000Z',
  publisherId: 'publisher:synthetic',
  approvalReferenceIds: ['approval:synthetic']
};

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

const commonCandidate = {
  manifestId: metadata.manifestId,
  publisherId: metadata.publisherId,
  issuedAt: metadata.issuedAt,
  expiresAt: metadata.expiresAt,
  payloadHash: 'a'.repeat(64),
  algorithm: 'Ed25519' as const,
  signerKeyId: 'key:synthetic',
  signature: Buffer.alloc(64, 1).toString('base64')
};

const assetPayload = {
  ...metadata,
  assetId: 'asset:synthetic',
  name: 'Synthetic Asset',
  symbol: 'SYN',
  network: {
    name: 'Robinhood Chain' as const,
    chainId: 4663 as const,
    gasAsset: 'ETH' as const
  },
  contractAddress: `0x${'1'.repeat(40)}`,
  codeHash: 'b'.repeat(64),
  facts: [
    {
      category: 'supply' as const,
      label: 'Supply',
      value: '1000',
      source: 'observed_onchain' as const,
      observedAt: metadata.issuedAt,
      reference: null
    }
  ],
  documentVersionIds: ['document:synthetic:1']
};

const dossierEvidence = {
  reference: 'https://evidence.example/asset',
  observedAt: '2026-07-19T10:00:00.000Z',
  expiresAt: '2026-08-19T10:00:00.000Z'
};

const publicAssetDossier = {
  schemaVersion: '1.0.0' as const,
  generatedAt: '2026-07-19T12:00:00.000Z',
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
      evidence: {
        ...dossierEvidence,
        expiresAt: '2026-08-18T10:00:00.000Z',
        source: 'declared_by_issuer' as const
      }
    }
  ],
  officialRecord: {
    status: 'unavailable' as const,
    decisionReference: 'A-03' as const
  }
};

function dossierCandidate() {
  return {
    dossierId: 'dossier:synthetic:1',
    payloadHash: canonicalPublicAssetDossierHash(publicAssetDossier),
    algorithm: 'Ed25519' as const,
    signerKeyId: 'key:synthetic',
    signature: Buffer.alloc(64, 1).toString('base64'),
    dossier: publicAssetDossier
  };
}

function recordingDossierSql(
  currentRows: readonly unknown[] = [],
  failOn?: string,
  documentRows: readonly unknown[] = [publicDocumentRow()],
  acceptanceWriteRows: readonly unknown[] = [
    { manifest_id: dossierCandidate().dossierId }
  ],
  publicManifestRows: readonly unknown[] = [publicManifestRow()]
) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  let transactions = 0;
  const transaction = (
    strings: TemplateStringsArray,
    ...interpolated: unknown[]
  ) => {
    const query = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(query);
    if (query.startsWith('set transaction isolation level')) {
      return Promise.resolve([]);
    }
    values.push(interpolated);
    if (failOn && query.includes(failOn)) {
      throw new Error('driver detail must not escape');
    }
    if (
      query.includes('from manifest_acceptance') &&
      query.includes('for update')
    ) {
      return Promise.resolve(currentRows);
    }
    if (query.includes('from public_document')) {
      return Promise.resolve(documentRows);
    }
    if (query.includes('from public_manifest')) {
      return Promise.resolve(publicManifestRows);
    }
    if (query.includes('insert into manifest_acceptance')) {
      return Promise.resolve(acceptanceWriteRows);
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(transaction, {
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) => {
      transactions += 1;
      return callback(transaction);
    },
    json: (value: unknown) => value,
    unsafe: () => Promise.resolve([])
  }) as unknown as postgres.Sql;
  return { calls, values, sql, transactionCount: () => transactions };
}

function persistedDossierRow(
  issuedAt = publicAssetDossier.generatedAt,
  payload: unknown = publicAssetDossier,
  payloadHash = canonicalPublicAssetDossierHash(payload)
) {
  return {
    manifest_id: dossierCandidate().dossierId,
    publisher_id: publicAssetDossier.issuer.issuerId,
    issued_at: issuedAt,
    expires_at: '2026-08-18T10:00:00.000Z',
    payload_sha256: payloadHash,
    signature_algorithm: 'Ed25519',
    signer_key_id: dossierCandidate().signerKeyId,
    signature: dossierCandidate().signature,
    payload
  };
}

function dossierAt(generatedAt: string) {
  return { ...publicAssetDossier, generatedAt };
}

function publicDocumentRow() {
  const document = publicAssetDossier.documents[0];
  if (!document) throw new Error('Expected the dossier document fixture.');
  return {
    id: document.id,
    asset_id: document.assetId,
    manifest_id: dossierCandidate().dossierId,
    title: document.title,
    version: document.version,
    public_url: document.url,
    sha256: document.sha256,
    published_at: document.publishedAt,
    source_label: document.source,
    publisher: document.publisher,
    rights_evidence_id: document.rightsEvidenceId
  };
}

function publicManifestRow() {
  const candidate =
    publicAssetDossierAcceptanceCandidateSchema.parse(dossierCandidate());
  return {
    id: candidate.dossierId,
    asset_id: candidate.dossier.asset.assetId,
    schema_version: candidate.dossier.schemaVersion,
    version: candidate.issuedAt,
    publisher: candidate.publisherId,
    issued_at: candidate.issuedAt,
    expires_at: candidate.expiresAt,
    content_sha256: candidate.payloadHash,
    signature: candidate.signature
  };
}

function publicManifestRowForSnapshot(
  snapshot: ReturnType<typeof persistedDossierRow>
) {
  return {
    ...publicManifestRow(),
    id: snapshot.manifest_id,
    version: snapshot.issued_at,
    publisher: snapshot.publisher_id,
    issued_at: snapshot.issued_at,
    expires_at: snapshot.expires_at,
    content_sha256: snapshot.payload_sha256,
    signature: snapshot.signature
  };
}

function dossierWithChangedRights() {
  const dossier = structuredClone(publicAssetDossier);
  const rights = dossier.publicationRights[0];
  if (!rights) throw new Error('Expected publication rights fixture.');
  rights.evidence.reference = 'https://evidence.example/changed-rights';
  return dossier;
}

function recordingDossierReadSql(
  snapshotRows: readonly unknown[],
  documentRows: readonly unknown[],
  publicManifestRows: readonly unknown[] = [publicManifestRow()]
) {
  const calls: string[] = [];
  const transaction = (strings: TemplateStringsArray) => {
    const query = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(query);
    if (query.startsWith('set transaction isolation level')) {
      return Promise.resolve([]);
    }
    if (query.includes('from manifest_acceptance')) {
      return Promise.resolve(snapshotRows);
    }
    if (query.includes('from public_document')) {
      return Promise.resolve(documentRows);
    }
    if (query.includes('from public_manifest')) {
      return Promise.resolve(publicManifestRows);
    }
    throw new Error(`Unexpected SQL in test: ${query}`);
  };
  const sql = Object.assign(transaction, {
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction)
  }) as unknown as postgres.Sql;
  return { calls, sql };
}

describe('manifest acceptance candidates', () => {
  it('parses a complete public dossier acceptance candidate', () => {
    const candidate = dossierCandidate();

    const parsed = publicAssetDossierAcceptanceCandidateSchema.parse(candidate);

    expect(parsed).toEqual({
      ...candidate,
      kind: 'asset',
      subjectId: 'dossier:asset:synthetic',
      publisherId: 'issuer:synthetic',
      issuedAt: publicAssetDossier.generatedAt,
      expiresAt: '2026-08-18T10:00:00.000Z'
    });
    expect(parsed).not.toBe(candidate);
    expect(parsed.dossier).not.toBe(candidate.dossier);
  });

  it('rejects a well-formed hash that does not match the dossier', () => {
    expect(() =>
      publicAssetDossierAcceptanceCandidateSchema.parse({
        ...dossierCandidate(),
        payloadHash: 'e'.repeat(64)
      })
    ).toThrow('Dossier payload hash does not match the canonical dossier.');
  });

  it.each([
    ['unknown field', { privateAgreement: 'prohibited' }],
    ['invalid hash', { payloadHash: 'A'.repeat(64) }],
    [
      'invalid signature',
      { signature: Buffer.alloc(32, 1).toString('base64') }
    ],
    [
      'official-record drift',
      {
        dossier: {
          ...publicAssetDossier,
          officialRecord: { status: 'available', decisionReference: 'A-03' }
        }
      }
    ],
    [
      'cross-asset evidence',
      {
        dossier: {
          ...publicAssetDossier,
          supply: { ...publicAssetDossier.supply, assetId: 'asset:other' }
        }
      }
    ]
  ])('rejects a dossier candidate with %s', (_name, change) => {
    expect(() =>
      publicAssetDossierAcceptanceCandidateSchema.parse({
        ...dossierCandidate(),
        ...change
      })
    ).toThrow();
  });

  it.each([
    ['future generation', new Date('2026-07-19T11:59:59.999Z')],
    ['expired evidence', new Date('2026-08-18T10:00:00.000Z')]
  ])('rejects %s at the acceptance time', (_name, now) => {
    expect(() =>
      parsePublicAssetDossierAcceptanceCandidate(dossierCandidate(), now)
    ).toThrow('Public asset dossier is not current.');
  });

  it('atomically persists one complete public dossier', async () => {
    const recording = recordingDossierSql();
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: true,
      status: 'accepted',
      dossier: publicAssetDossier
    });
    expect(recording.transactionCount()).toBe(1);
    expect(recording.calls.join('\n')).toContain('pg_advisory_xact_lock');
    expect(recording.calls.join('\n')).toContain('insert into public_manifest');
    expect(recording.calls.join('\n')).toContain('delete from public_document');
    expect(recording.calls.join('\n')).toContain('insert into public_document');
    expect(recording.calls.join('\n')).toContain(
      'insert into manifest_acceptance'
    );
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) throw new Error('Expected accepted dossier.');
    expect(Object.isFrozen(result.dossier)).toBe(true);
  });

  it('returns an exact persisted dossier replay unchanged', async () => {
    const recording = recordingDossierSql([persistedDossierRow()]);
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: true,
      status: 'unchanged',
      dossier: publicAssetDossier
    });
    expect(recording.calls).toHaveLength(4);
  });

  it('fails closed when an exact replay finds partial document state', async () => {
    const recording = recordingDossierSql(
      [persistedDossierRow()],
      undefined,
      []
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
  });

  it('fails closed when exact replay finds changed persisted rights', async () => {
    const recording = recordingDossierSql([
      persistedDossierRow(
        publicAssetDossier.generatedAt,
        dossierWithChangedRights(),
        dossierCandidate().payloadHash
      )
    ]);
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
  });

  it('advances a newer dossier snapshot on the existing stream', async () => {
    const olderDossier = dossierAt('2026-07-19T11:59:59.999Z');
    const newerCandidate = {
      ...dossierCandidate(),
      dossierId: 'dossier:synthetic:2',
      signature: Buffer.alloc(64, 2).toString('base64')
    };
    const recording = recordingDossierSql(
      [persistedDossierRow(olderDossier.generatedAt, olderDossier)],
      undefined,
      [publicDocumentRow()],
      [{ manifest_id: newerCandidate.dossierId }],
      [
        {
          ...publicManifestRow(),
          version: olderDossier.generatedAt,
          issued_at: olderDossier.generatedAt,
          content_sha256: canonicalPublicAssetDossierHash(olderDossier)
        }
      ]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      newerCandidate,
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toMatchObject({ ok: true, status: 'accepted' });
    const acceptanceWrite = recording.calls.find((call) =>
      call.includes('insert into manifest_acceptance')
    );
    expect(acceptanceWrite).toContain(
      'on conflict (manifest_kind, subject_id) do update'
    );
    expect(acceptanceWrite).toContain(
      'where excluded.issued_at > manifest_acceptance.issued_at'
    );
  });

  it('refuses to advance over a partial current document projection', async () => {
    const olderDossier = dossierAt('2026-07-19T11:59:59.999Z');
    const currentSnapshot = persistedDossierRow(
      olderDossier.generatedAt,
      olderDossier
    );
    const recording = recordingDossierSql(
      [currentSnapshot],
      undefined,
      [],
      [{ manifest_id: 'dossier:synthetic:2' }],
      [publicManifestRowForSnapshot(currentSnapshot)]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      {
        ...dossierCandidate(),
        dossierId: 'dossier:synthetic:2',
        signature: Buffer.alloc(64, 2).toString('base64')
      },
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
    expect(recording.calls.join('\n')).not.toContain(
      'insert into manifest_acceptance'
    );
  });

  it('does not project a dossier when the snapshot update loses its race', async () => {
    const olderDossier = dossierAt('2026-07-19T11:59:59.999Z');
    const recording = recordingDossierSql(
      [persistedDossierRow(olderDossier.generatedAt, olderDossier)],
      undefined,
      [publicDocumentRow()],
      []
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
    expect(recording.calls.join('\n')).not.toContain(
      'insert into public_manifest'
    );
    expect(recording.calls.join('\n')).not.toContain(
      'delete from public_document'
    );
  });

  it.each([
    [
      'rollback',
      persistedDossierRow(
        '2026-07-19T12:00:00.001Z',
        dossierAt('2026-07-19T12:00:00.001Z')
      ),
      'public_asset_dossier_rollback',
      4
    ],
    [
      'same-time conflict',
      persistedDossierRow(
        publicAssetDossier.generatedAt,
        dossierWithChangedRights()
      ),
      'public_asset_dossier_conflict',
      4
    ],
    [
      'malformed persisted state',
      persistedDossierRow(
        publicAssetDossier.generatedAt,
        { privateAgreement: 'prohibited' },
        'd'.repeat(64)
      ),
      'public_asset_dossier_unavailable',
      2
    ]
  ] as const)('fails closed on %s', async (_name, row, family, callCount) => {
    const recording = recordingDossierSql(
      [row],
      undefined,
      [publicDocumentRow()],
      [{ manifest_id: dossierCandidate().dossierId }],
      [publicManifestRowForSnapshot(row)]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({ ok: false, error: { family } });
    expect(recording.calls).toHaveLength(callCount);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('collapses transaction failures to bounded unavailability', async () => {
    const recording = recordingDossierSql([], 'insert into public_document');
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.acceptPublicAssetDossier(
      dossierCandidate(),
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
    expect(JSON.stringify(result)).not.toContain('driver detail');
  });

  it('reconstructs a detached deeply immutable public dossier', async () => {
    const storedPayload = structuredClone(publicAssetDossier);
    const storedDocument = publicDocumentRow();
    const recording = recordingDossierReadSql(
      [
        {
          ...persistedDossierRow(),
          payload: storedPayload
        }
      ],
      [storedDocument]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.findPublicAssetDossier(
      publicAssetDossier.asset.assetId,
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({ ok: true, dossier: publicAssetDossier });
    expect(Object.isFrozen(result)).toBe(true);
    if (!result.ok) throw new Error('Expected reconstructed dossier.');
    expect(Object.isFrozen(result.dossier)).toBe(true);
    expect(Object.isFrozen(result.dossier.documents)).toBe(true);
    storedPayload.asset.name = 'Changed driver value';
    storedDocument.title = 'Changed document row';
    expect(result.dossier.asset.name).toBe('Synthetic Asset');
    expect(result.dossier.documents[0]?.title).toBe(
      'Synthetic public document'
    );
  });

  it.each([
    ['missing snapshot', [], [publicDocumentRow()]],
    [
      'duplicate snapshot',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        },
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      [publicDocumentRow()]
    ],
    [
      'malformed snapshot',
      [
        {
          payload: { privateAgreement: 'prohibited' },
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      [publicDocumentRow()]
    ],
    [
      'expired snapshot',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-07-19T12:00:00.000Z'
        }
      ],
      [publicDocumentRow()]
    ],
    [
      'missing document',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      []
    ],
    [
      'duplicate document identity',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      [publicDocumentRow(), publicDocumentRow()]
    ],
    [
      'cross-asset document',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      [{ ...publicDocumentRow(), asset_id: 'asset:other' }]
    ],
    [
      'changed publication rights',
      [
        {
          payload: publicAssetDossier,
          expires_at: '2026-08-18T10:00:00.000Z'
        }
      ],
      [{ ...publicDocumentRow(), rights_evidence_id: 'rights:changed' }]
    ],
    [
      'wrong document manifest',
      [{ ...persistedDossierRow(), payload: publicAssetDossier }],
      [{ ...publicDocumentRow(), manifest_id: 'dossier:other' }]
    ]
  ] as const)(
    'returns bounded unavailability for %s',
    async (_name, snapshots, documents) => {
      const recording = recordingDossierReadSql(snapshots, documents);
      const repository = new PostgresManifestAcceptanceRepository(
        recording.sql
      );

      const result = await repository.findPublicAssetDossier(
        publicAssetDossier.asset.assetId,
        new Date('2026-07-19T12:00:00.000Z')
      );

      expect(result).toEqual({
        ok: false,
        error: { family: 'public_asset_dossier_unavailable' }
      });
      expect(Object.isFrozen(result)).toBe(true);
    }
  );

  it('rejects changed persisted rights during reconstruction', async () => {
    const recording = recordingDossierReadSql(
      [
        {
          ...persistedDossierRow(),
          payload: dossierWithChangedRights()
        }
      ],
      [publicDocumentRow()]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.findPublicAssetDossier(
      publicAssetDossier.asset.assetId,
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
  });

  it('rejects a public manifest that does not bind the dossier hash', async () => {
    const recording = recordingDossierReadSql(
      [
        {
          ...persistedDossierRow(),
          payload: publicAssetDossier
        }
      ],
      [publicDocumentRow()],
      [{ ...publicManifestRow(), content_sha256: 'e'.repeat(64) }]
    );
    const repository = new PostgresManifestAcceptanceRepository(recording.sql);

    const result = await repository.findPublicAssetDossier(
      publicAssetDossier.asset.assetId,
      new Date('2026-07-19T12:00:00.000Z')
    );

    expect(result).toEqual({
      ok: false,
      error: { family: 'public_asset_dossier_unavailable' }
    });
  });

  it('refuses to drop retained manifest acceptance evidence', () => {
    const migration = readFileSync(
      'packages/database/migrations/002_manifest_acceptance.down.sql',
      'utf8'
    );

    expect(migration).toContain(
      'if exists (select 1 from manifest_acceptance)'
    );
    expect(migration).toContain(
      "raise exception 'retained public evidence exists'"
    );
    expect(migration).toContain(
      'lock table manifest_acceptance in access exclusive mode'
    );
    expect(migration.indexOf('lock table')).toBeLessThan(
      migration.indexOf('if exists')
    );
    expect(migration.indexOf('raise exception')).toBeLessThan(
      migration.indexOf('drop table')
    );
  });

  it('binds asset, policy, and capability manifests to their release streams', () => {
    const candidates = [
      {
        ...commonCandidate,
        kind: 'asset' as const,
        subjectId: assetPayload.assetId,
        payload: assetPayload
      },
      {
        ...commonCandidate,
        kind: 'policy' as const,
        subjectId: 'policy:synthetic',
        payload: {
          ...metadata,
          policyId: 'policy:synthetic',
          assetId: assetPayload.assetId,
          rulesHash: 'c'.repeat(64),
          signerKeyIds: ['key:synthetic'],
          policyEpoch: 0,
          effectiveAt: metadata.issuedAt,
          enabled: false as const
        }
      },
      {
        ...commonCandidate,
        kind: 'capability' as const,
        subjectId: metadata.publisherId,
        payload: { ...metadata, capabilities: disabledCapabilities }
      }
    ];

    for (const candidate of candidates) {
      expect(manifestAcceptanceCandidateSchema.parse(candidate)).toEqual(
        candidate
      );
    }
  });

  it('rejects metadata that does not match the payload', () => {
    const candidate = {
      ...commonCandidate,
      kind: 'asset' as const,
      subjectId: assetPayload.assetId,
      payload: assetPayload
    };

    expect(() =>
      manifestAcceptanceCandidateSchema.parse({
        ...candidate,
        subjectId: 'asset:other'
      })
    ).toThrow('Manifest subjectId does not match the payload.');
    expect(() =>
      manifestAcceptanceCandidateSchema.parse({
        ...candidate,
        kind: 'policy'
      })
    ).toThrow('Manifest kind does not match the payload.');
    expect(() =>
      manifestAcceptanceCandidateSchema.parse({
        ...candidate,
        expiresAt: '2026-09-14T00:00:00.000Z'
      })
    ).toThrow('Manifest expiresAt does not match the payload.');
    expect(() =>
      manifestAcceptanceCandidateSchema.parse({
        ...candidate,
        signature: Buffer.alloc(32, 1).toString('base64')
      })
    ).toThrow('Manifest signature encoding is invalid.');
  });

  it('reserves dossier subjects from generic manifest acceptance', () => {
    expect(() =>
      manifestAcceptanceCandidateSchema.parse({
        ...commonCandidate,
        kind: 'asset',
        subjectId: 'dossier:asset:synthetic',
        payload: {
          ...assetPayload,
          assetId: 'dossier:asset:synthetic'
        }
      })
    ).toThrow('Dossier subjects require public dossier acceptance.');
  });
});
