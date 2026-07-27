import { createHash } from 'node:crypto';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingCorrection,
  publicFindingCorrectionSchema,
  type PublicFinding,
  type PublicFindingCorrection
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PublicVerificationCorrectionRepositoryError,
  createPublicVerificationCorrectionRepository
} from './public-verification-corrections.js';

const findingEvidence = [
  createPublicEvidence({
    category: 'chain_state',
    sourceRef: 'chain:4663:block:correction-parent',
    digest: 'a'.repeat(64),
    publishedAt: '2026-07-18T05:00:00.000Z'
  }),
  createPublicEvidence({
    category: 'signed_manifest',
    sourceRef: 'manifest:public:correction-parent',
    digest: 'b'.repeat(64),
    publishedAt: '2026-07-18T05:01:00.000Z'
  })
];

const finding = createPublicFinding({
  submitterRef: 'submitter:public:correction-parent',
  type: 'source_conflict',
  summaryCode: 'conflicting_public_source',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-18T05:02:00.000Z',
  evidence: findingEvidence
});

const replacementEvidence = [
  createPublicEvidence({
    category: 'public_document',
    sourceRef: 'document:public:correction:101',
    digest: 'c'.repeat(64),
    publishedAt: '2026-07-18T05:03:00.000Z'
  }),
  createPublicEvidence({
    category: 'public_official_statement',
    sourceRef: 'statement:public:correction:101',
    digest: 'd'.repeat(64),
    publishedAt: '2026-07-18T05:04:00.000Z'
  })
];

const firstFindingEvidence = findingEvidence[0];
const firstReplacementEvidence = replacementEvidence[0];
if (!firstFindingEvidence || !firstReplacementEvidence) {
  throw new Error('expected correction fixtures');
}

const correction = createPublicFindingCorrection({
  finding,
  proposerRef: 'proposer:public:correction:101',
  policyVersion: '1.0.0',
  proposedAt: '2026-07-18T05:05:00.000Z',
  replacesEvidenceIds: findingEvidence.map(({ id }) => id),
  replacementEvidence
});

const absentStoredTarget = createPublicEvidence({
  category: 'signed_manifest',
  sourceRef: 'manifest:public:correction-absent-target',
  digest: 'e'.repeat(64),
  publishedAt: '2026-07-18T05:04:30.000Z'
});

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function rehashCorrection(
  content: Omit<PublicFindingCorrection, 'id' | 'evidenceHash'>
): PublicFindingCorrection {
  const id = `correction:${sha256(content)}`;
  return publicFindingCorrectionSchema.parse({
    id,
    ...content,
    evidenceHash: sha256({ id, ...content })
  });
}

const correctionWithAbsentTarget = rehashCorrection({
  findingId: correction.findingId,
  proposerRef: correction.proposerRef,
  policyVersion: correction.policyVersion,
  proposedAt: correction.proposedAt,
  replacesEvidenceIds: [absentStoredTarget.id],
  replacementEvidence: [...correction.replacementEvidence]
});

function findingRow(value: PublicFinding = finding) {
  return {
    id: value.id,
    submitter_ref: value.submitterRef,
    type: value.type,
    summary_code: value.summaryCode,
    policy_version: value.policyVersion,
    state: value.state,
    opened_at: value.openedAt,
    evidence_hash: value.evidenceHash,
    evidence_count: value.evidence.length
  };
}

function findingEvidenceRows(value: PublicFinding = finding) {
  return value.evidence.map((item, ordinal) => ({
    finding_id: value.id,
    evidence_id: item.id,
    ordinal,
    category: item.category,
    source_ref: item.sourceRef,
    digest: item.digest,
    published_at: item.publishedAt,
    evidence_hash: item.evidenceHash
  }));
}

function correctionRow(value: PublicFindingCorrection = correction) {
  return {
    id: value.id,
    finding_id: value.findingId,
    proposer_ref: value.proposerRef,
    policy_version: value.policyVersion,
    proposed_at: value.proposedAt,
    evidence_hash: value.evidenceHash,
    target_count: value.replacesEvidenceIds.length,
    replacement_evidence_count: value.replacementEvidence.length
  };
}

function targetRows(value: PublicFindingCorrection = correction) {
  return value.replacesEvidenceIds.map((evidenceId, ordinal) => ({
    correction_id: value.id,
    finding_id: value.findingId,
    evidence_id: evidenceId,
    ordinal
  }));
}

function replacementRows(value: PublicFindingCorrection = correction) {
  return value.replacementEvidence.map((item, ordinal) => ({
    correction_id: value.id,
    evidence_id: item.id,
    ordinal,
    category: item.category,
    source_ref: item.sourceRef,
    digest: item.digest,
    published_at: item.publishedAt,
    evidence_hash: item.evidenceHash
  }));
}

type RecordingOptions = {
  insertedCorrection?: boolean;
  insertedTarget?: boolean;
  insertedEvidence?: boolean;
  findingRows?: unknown[];
  findingEvidenceRows?: unknown[];
  correctionRows?: unknown[];
  targetRows?: unknown[];
  replacementRows?: unknown[];
  fail?: (statement: string) => Error | undefined;
};

function recordingSql(options: RecordingOptions = {}) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  const query = (
    strings: TemplateStringsArray,
    ...interpolated: unknown[]
  ): Promise<unknown[]> => {
    const statement = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(statement);
    values.push(interpolated);
    const failure = options.fail?.(statement);
    if (failure) return Promise.reject(failure);
    if (statement.startsWith('insert into public_verification_correction (')) {
      return Promise.resolve(
        options.insertedCorrection === false ? [] : [{ id: correction.id }]
      );
    }
    if (
      statement.startsWith('insert into public_verification_correction_target')
    ) {
      return Promise.resolve(
        options.insertedTarget === false
          ? []
          : [{ evidence_id: interpolated[2] }]
      );
    }
    if (
      statement.startsWith(
        'insert into public_verification_correction_evidence'
      )
    ) {
      return Promise.resolve(
        options.insertedEvidence === false
          ? []
          : [{ evidence_id: interpolated[1] }]
      );
    }
    if (statement.includes('from public_verification_finding')) {
      return Promise.resolve(options.findingRows ?? [findingRow()]);
    }
    if (statement.includes('from public_verification_evidence')) {
      return Promise.resolve(
        options.findingEvidenceRows ?? findingEvidenceRows()
      );
    }
    if (statement.includes('from public_verification_correction where')) {
      return Promise.resolve(options.correctionRows ?? [correctionRow()]);
    }
    if (statement.includes('from public_verification_correction_target')) {
      return Promise.resolve(options.targetRows ?? targetRows());
    }
    if (statement.includes('from public_verification_correction_evidence')) {
      return Promise.resolve(options.replacementRows ?? replacementRows());
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(query, {
    begin: (callback: (tx: typeof query) => Promise<unknown>) => callback(query)
  }) as unknown as postgres.Sql;
  return { calls, values, sql };
}

async function expectBoundedError(
  promise: Promise<unknown>,
  code:
    | 'invalid_input'
    | 'finding_unavailable'
    | 'correction_target_unavailable'
    | 'stored_record_conflict'
    | 'stored_record_invalid'
    | 'persistence_unavailable',
  message: string,
  secret?: string
) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(PublicVerificationCorrectionRepositoryError);
  expect(error).toMatchObject({
    name: 'PublicVerificationCorrectionRepositoryError',
    code,
    message
  });
  expect(error).not.toHaveProperty('cause');
  if (secret) expect(String(error)).not.toContain(secret);
}

const foreignCorrectionId = `correction:${'f'.repeat(64)}`;
const foreignFindingId = `finding:${'f'.repeat(64)}`;

const invalidStoredCases: [string, unknown, unknown[], unknown[]][] = [
  [
    'requested correction ID mismatch',
    { ...correctionRow(), id: foreignCorrectionId },
    targetRows().map((row) => ({
      ...row,
      correction_id: foreignCorrectionId
    })),
    replacementRows().map((row) => ({
      ...row,
      correction_id: foreignCorrectionId
    }))
  ],
  [
    'target count mismatch',
    { ...correctionRow(), target_count: 1 },
    targetRows(),
    replacementRows()
  ],
  [
    'replacement count mismatch',
    { ...correctionRow(), replacement_evidence_count: 1 },
    targetRows(),
    replacementRows()
  ],
  [
    'target ordinal gap',
    correctionRow(),
    targetRows().map((row) => ({ ...row, ordinal: row.ordinal + 1 })),
    replacementRows()
  ],
  [
    'target duplicate ordinal',
    correctionRow(),
    targetRows().map((row, index) => ({
      ...row,
      ordinal: index === 1 ? 0 : row.ordinal
    })),
    replacementRows()
  ],
  [
    'replacement ordinal gap',
    correctionRow(),
    targetRows(),
    replacementRows().map((row) => ({ ...row, ordinal: row.ordinal + 1 }))
  ],
  [
    'replacement duplicate ordinal',
    correctionRow(),
    targetRows(),
    replacementRows().map((row, index) => ({
      ...row,
      ordinal: index === 1 ? 0 : row.ordinal
    }))
  ],
  [
    'foreign target correction ownership',
    correctionRow(),
    targetRows().map((row) => ({
      ...row,
      correction_id: foreignCorrectionId
    })),
    replacementRows()
  ],
  [
    'foreign replacement correction ownership',
    correctionRow(),
    targetRows(),
    replacementRows().map((row) => ({
      ...row,
      correction_id: foreignCorrectionId
    }))
  ],
  [
    'target finding mismatch',
    correctionRow(),
    targetRows().map((row) => ({ ...row, finding_id: foreignFindingId })),
    replacementRows()
  ],
  [
    'duplicate target evidence ID',
    correctionRow(),
    targetRows().map((row, index, rows) => ({
      ...row,
      evidence_id: index === 1 ? rows[0]?.evidence_id : row.evidence_id
    })),
    replacementRows()
  ],
  [
    'duplicate replacement evidence ID',
    correctionRow(),
    targetRows(),
    replacementRows().map((row, index, rows) => ({
      ...row,
      evidence_id: index === 1 ? rows[0]?.evidence_id : row.evidence_id
    }))
  ],
  [
    'malformed target ID',
    correctionRow(),
    targetRows().map((row, index) =>
      index === 0 ? { ...row, evidence_id: 'invalid' } : row
    ),
    replacementRows()
  ],
  [
    'malformed replacement evidence row',
    correctionRow(),
    targetRows(),
    replacementRows().map((row, index) =>
      index === 0 ? { ...row, source_ref: 'stored-row-secret private' } : row
    )
  ],
  [
    'correction hash mismatch',
    { ...correctionRow(), evidence_hash: '0'.repeat(64) },
    targetRows(),
    replacementRows()
  ],
  [
    'replacement evidence hash mismatch',
    correctionRow(),
    targetRows(),
    replacementRows().map((row, index) =>
      index === 0 ? { ...row, evidence_hash: '0'.repeat(64) } : row
    )
  ]
];

describe('public verification correction persistence', () => {
  it.each([
    ['invalid_input', 'Public verification correction input is invalid.'],
    ['finding_unavailable', 'Referenced public finding is unavailable.'],
    [
      'correction_target_unavailable',
      'Referenced correction target is unavailable.'
    ],
    [
      'stored_record_conflict',
      'Stored public verification correction conflicts with the request.'
    ],
    [
      'stored_record_invalid',
      'Stored public verification correction is invalid.'
    ],
    [
      'persistence_unavailable',
      'Public verification correction persistence is unavailable.'
    ]
  ] as const)('exposes only the bounded %s error', (code, message) => {
    expect(new PublicVerificationCorrectionRepositoryError(code)).toMatchObject(
      {
        name: 'PublicVerificationCorrectionRepositoryError',
        code,
        message
      }
    );
  });

  it('rejects malformed and hash-tampered input before SQL', async () => {
    for (const input of [
      { ...correction, privateDetail: 'not allowed' },
      { ...correction, evidenceHash: '0'.repeat(64) }
    ]) {
      const recorded = recordingSql();
      const repository = createPublicVerificationCorrectionRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.savePublicFindingCorrection(input),
        'invalid_input',
        'Public verification correction input is invalid.'
      );
      expect(recorded.calls).toEqual([]);
    }
  });

  it.each(['target', 'replacement'] as const)(
    'rejects duplicate %s evidence IDs before SQL',
    async (kind) => {
      const duplicate = rehashCorrection({
        findingId: correction.findingId,
        proposerRef: correction.proposerRef,
        policyVersion: correction.policyVersion,
        proposedAt: correction.proposedAt,
        replacesEvidenceIds:
          kind === 'target'
            ? [firstFindingEvidence.id, firstFindingEvidence.id]
            : [...correction.replacesEvidenceIds],
        replacementEvidence:
          kind === 'replacement'
            ? [firstReplacementEvidence, firstReplacementEvidence]
            : [...correction.replacementEvidence]
      });
      const recorded = recordingSql();
      const repository = createPublicVerificationCorrectionRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.savePublicFindingCorrection(duplicate),
        'invalid_input',
        'Public verification correction input is invalid.'
      );
      expect(recorded.calls).toEqual([]);
    }
  );

  it.each([
    ['missing', []],
    ['malformed', [{ ...findingRow(), evidence_count: 1 }]]
  ])('rejects a %s parent before correction writes', async (_case, rows) => {
    const recorded = recordingSql({ findingRows: rows });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(correction),
      'finding_unavailable',
      'Referenced public finding is unavailable.'
    );
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_correction')
      )
    ).toBe(false);
  });

  it('rejects an absent target before correction writes', async () => {
    const absentTarget = rehashCorrection({
      findingId: correction.findingId,
      proposerRef: correction.proposerRef,
      policyVersion: correction.policyVersion,
      proposedAt: correction.proposedAt,
      replacesEvidenceIds: [`evidence:${'f'.repeat(64)}`],
      replacementEvidence: [...correction.replacementEvidence]
    });
    const recorded = recordingSql();
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(absentTarget),
      'correction_target_unavailable',
      'Referenced correction target is unavailable.'
    );
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_correction')
      )
    ).toBe(false);
  });

  it('classifies parent transport failure as persistence unavailable', async () => {
    const secret = 'parent-save-driver-secret';
    const recorded = recordingSql({
      fail: (statement) =>
        statement.includes('from public_verification_finding')
          ? new Error(secret)
          : undefined
    });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(correction),
      'persistence_unavailable',
      'Public verification correction persistence is unavailable.',
      secret
    );
  });

  it('writes only allowlisted relational columns and reads a deeply frozen correction', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expect(
      repository.savePublicFindingCorrection(correction)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.filter((call) =>
        call.startsWith('insert into public_verification_correction_target')
      )
    ).toHaveLength(2);
    expect(
      recorded.calls.filter((call) =>
        call.startsWith('insert into public_verification_correction_evidence')
      )
    ).toHaveLength(2);
    expect(recorded.calls.join(' ')).not.toMatch(
      /private|payload|json|credential|raw/i
    );
    const restored = await repository.getPublicFindingCorrection(correction.id);
    expect(restored).toEqual(correction);
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored?.replacesEvidenceIds)).toBe(true);
    expect(Object.isFrozen(restored?.replacementEvidence)).toBe(true);
    expect(restored?.replacementEvidence.every(Object.isFrozen)).toBe(true);
  });

  it('accepts exact replay without inserting or repairing children', async () => {
    const recorded = recordingSql({ insertedCorrection: false });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expect(
      repository.savePublicFindingCorrection(correction)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.some(
        (call) =>
          call.startsWith(
            'insert into public_verification_correction_target'
          ) ||
          call.startsWith('insert into public_verification_correction_evidence')
      )
    ).toBe(false);
  });

  it.each([
    ['target', { targetRows: targetRows().slice(0, 1) }],
    ['replacement', { replacementRows: replacementRows().slice(0, 1) }]
  ])('rejects a partial %s replay without repair', async (_case, options) => {
    const recorded = recordingSql({
      insertedCorrection: false,
      ...options
    });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(correction),
      'stored_record_conflict',
      'Stored public verification correction conflicts with the request.'
    );
    expect(
      recorded.calls.some(
        (call) =>
          call.startsWith(
            'insert into public_verification_correction_target'
          ) ||
          call.startsWith('insert into public_verification_correction_evidence')
      )
    ).toBe(false);
  });

  it('rejects a changed-row replay as a conflict', async () => {
    const recorded = recordingSql({
      insertedCorrection: false,
      correctionRows: [
        { ...correctionRow(), proposer_ref: 'proposer:public:changed' }
      ]
    });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(correction),
      'stored_record_conflict',
      'Stored public verification correction conflicts with the request.'
    );
  });

  it.each([
    ['target', { insertedTarget: false }],
    ['replacement evidence', { insertedEvidence: false }]
  ])('classifies a %s child collision as conflict', async (_case, options) => {
    const recorded = recordingSql(options);
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingCorrection(correction),
      'stored_record_conflict',
      'Stored public verification correction conflicts with the request.'
    );
  });

  it('returns undefined for a missing correction without reading children or parent', async () => {
    const recorded = recordingSql({ correctionRows: [] });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expect(
      repository.getPublicFindingCorrection(correction.id)
    ).resolves.toBeUndefined();
    expect(recorded.calls).toHaveLength(1);
  });

  it('rejects an invalid requested ID before SQL', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.getPublicFindingCorrection('invalid correction'),
      'invalid_input',
      'Public verification correction input is invalid.'
    );
    expect(recorded.calls).toEqual([]);
  });

  it.each(invalidStoredCases)(
    'rejects stored %s with a bounded error',
    async (_case, row, targets, replacements) => {
      const secret = 'stored-row-secret';
      const recorded = recordingSql({
        correctionRows: [row],
        targetRows: targets,
        replacementRows: replacements
      });
      const repository = createPublicVerificationCorrectionRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.getPublicFindingCorrection(correction.id),
        'stored_record_invalid',
        'Stored public verification correction is invalid.',
        secret
      );
    }
  );

  it.each([
    ['missing parent', { findingRows: [] }],
    [
      'malformed parent',
      { findingRows: [{ ...findingRow(), evidence_count: 1 }] }
    ]
  ])('maps a %s on read to stored_record_invalid', async (_case, options) => {
    const recorded = recordingSql(options);
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.getPublicFindingCorrection(correction.id),
      'stored_record_invalid',
      'Stored public verification correction is invalid.'
    );
  });

  it('maps a schema-valid correction target absent from its valid parent to stored_record_invalid', async () => {
    expect(findingEvidenceRows()).toHaveLength(finding.evidence.length);
    expect(
      finding.evidence.some(({ id }) => id === absentStoredTarget.id)
    ).toBe(false);
    const recorded = recordingSql({
      correctionRows: [correctionRow(correctionWithAbsentTarget)],
      targetRows: targetRows(correctionWithAbsentTarget),
      replacementRows: replacementRows(correctionWithAbsentTarget)
    });
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.getPublicFindingCorrection(correctionWithAbsentTarget.id),
      'stored_record_invalid',
      'Stored public verification correction is invalid.'
    );
  });

  it.each(['save', 'read'] as const)(
    'contains a forged exported error on %s',
    async (operation) => {
      const secret = 'forged-correction-error-secret';
      const forged = new PublicVerificationCorrectionRepositoryError(
        'stored_record_conflict'
      );
      forged.message = secret;
      const recorded = recordingSql({
        fail: (statement) =>
          statement.includes('public_verification_correction')
            ? forged
            : undefined
      });
      const repository = createPublicVerificationCorrectionRepository(
        recorded.sql
      );
      await expectBoundedError(
        operation === 'save'
          ? repository.savePublicFindingCorrection(correction)
          : repository.getPublicFindingCorrection(correction.id),
        'persistence_unavailable',
        'Public verification correction persistence is unavailable.',
        secret
      );
    }
  );

  it.each([
    [
      'parent evidence select during save',
      'save',
      (statement: string) =>
        statement.includes('from public_verification_evidence')
    ],
    [
      'target select during save',
      'save',
      (statement: string) =>
        statement.includes('from public_verification_correction_target')
    ],
    [
      'replacement select during save',
      'save',
      (statement: string) =>
        statement.includes('from public_verification_correction_evidence')
    ],
    [
      'target select during read',
      'read',
      (statement: string) =>
        statement.includes('from public_verification_correction_target')
    ],
    [
      'replacement select during read',
      'read',
      (statement: string) =>
        statement.includes('from public_verification_correction_evidence')
    ],
    [
      'parent select during read',
      'read',
      (statement: string) =>
        statement.includes('from public_verification_finding')
    ]
  ] as const)(
    'contains a %s transport failure',
    async (label, operation, shouldFail) => {
      const secret = `${label.replace(/\s+/g, '-')}-secret`;
      const failure = new Error(secret);
      const recorded = recordingSql({
        fail: (statement) => (shouldFail(statement) ? failure : undefined)
      });
      const repository = createPublicVerificationCorrectionRepository(
        recorded.sql
      );
      await expectBoundedError(
        operation === 'save'
          ? repository.savePublicFindingCorrection(correction)
          : repository.getPublicFindingCorrection(correction.id),
        'persistence_unavailable',
        'Public verification correction persistence is unavailable.',
        secret
      );
    }
  );

  it('does not retain caller-owned correction references', async () => {
    const caller = {
      ...correction,
      replacesEvidenceIds: [...correction.replacesEvidenceIds],
      replacementEvidence: correction.replacementEvidence.map((item) => ({
        ...item
      }))
    };
    const recorded = recordingSql();
    const repository = createPublicVerificationCorrectionRepository(
      recorded.sql
    );
    await repository.savePublicFindingCorrection(caller);
    caller.replacesEvidenceIds.reverse();
    caller.replacementEvidence.reverse();
    const first = caller.replacementEvidence[0];
    expect(first).toBeDefined();
    if (!first) throw new Error('expected replacement evidence');
    first.sourceRef = 'caller:mutated';
    await expect(
      repository.getPublicFindingCorrection(correction.id)
    ).resolves.toEqual(correction);
  });
});
