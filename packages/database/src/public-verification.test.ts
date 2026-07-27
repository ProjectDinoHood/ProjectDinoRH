import {
  createPublicEvidence,
  createPublicFinding,
  type PublicFinding
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PublicVerificationRepositoryError,
  createPublicVerificationFindingRepository
} from './public-verification.js';

const evidence = [
  createPublicEvidence({
    category: 'chain_state',
    sourceRef: 'chain:4663:block:101',
    digest: 'a'.repeat(64),
    publishedAt: '2026-07-18T00:00:00.000Z'
  }),
  createPublicEvidence({
    category: 'signed_manifest',
    sourceRef: 'manifest:public:101',
    digest: 'b'.repeat(64),
    publishedAt: '2026-07-18T00:01:00.000Z'
  })
];

const finding = createPublicFinding({
  submitterRef: 'submitter:public:101',
  type: 'source_conflict',
  summaryCode: 'conflicting_public_source',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-18T00:02:00.000Z',
  evidence
});

const otherFinding = createPublicFinding({
  submitterRef: 'submitter:public:other',
  type: 'manifest_mismatch',
  summaryCode: 'manifest_digest_mismatch',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-18T00:04:00.000Z',
  evidence: [
    createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:public:other',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T00:03:00.000Z'
    })
  ]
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

function evidenceRows(value: PublicFinding = finding) {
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

type RecordingOptions = {
  insertedFinding?: boolean;
  findingRows?: unknown[];
  evidenceRows?: unknown[];
  fail?: Error;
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
    if (options.fail) return Promise.reject(options.fail);
    if (statement.startsWith('insert into public_verification_finding')) {
      return Promise.resolve(
        options.insertedFinding === false ? [] : [{ id: finding.id }]
      );
    }
    if (statement.startsWith('insert into public_verification_evidence')) {
      return Promise.resolve([{ evidence_id: interpolated[1] }]);
    }
    if (statement.includes('from public_verification_finding')) {
      return Promise.resolve(options.findingRows ?? [findingRow()]);
    }
    if (statement.includes('from public_verification_evidence')) {
      return Promise.resolve(options.evidenceRows ?? evidenceRows());
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(query, {
    begin: (callback: (tx: typeof query) => Promise<unknown>) => callback(query)
  }) as unknown as postgres.Sql;
  return { calls, values, sql };
}

describe('public verification finding persistence', () => {
  it.each([
    ['invalid_input', 'Public verification input is invalid.'],
    ['finding_not_open', 'Only open public findings can be persisted.'],
    [
      'stored_record_conflict',
      'Stored public verification record conflicts with the request.'
    ],
    ['stored_record_invalid', 'Stored public verification record is invalid.'],
    [
      'persistence_unavailable',
      'Public verification persistence is unavailable.'
    ]
  ] as const)('exposes only the bounded %s error', (code, message) => {
    expect(new PublicVerificationRepositoryError(code)).toMatchObject({
      name: 'PublicVerificationRepositoryError',
      code,
      message
    });
  });

  it('rejects malformed, tampered, and draft findings before SQL', async () => {
    for (const input of [
      { ...finding, privateDetail: 'not allowed' },
      { ...finding, evidenceHash: '0'.repeat(64) },
      createPublicFinding({
        submitterRef: 'submitter:public:draft',
        type: 'manifest_mismatch',
        summaryCode: 'manifest_digest_mismatch',
        policyVersion: '1.0.0',
        state: 'draft',
        openedAt: '2026-07-18T00:03:00.000Z',
        evidence: [evidence[0]]
      })
    ]) {
      const recorded = recordingSql();
      const repository = createPublicVerificationFindingRepository(
        recorded.sql
      );
      const expectedCode =
        'state' in input && input.state === 'draft'
          ? 'finding_not_open'
          : 'invalid_input';
      await expect(repository.savePublicFinding(input)).rejects.toMatchObject({
        code: expectedCode
      });
      expect(recorded.calls).toEqual([]);
    }
  });

  it('writes allowlisted columns and returns a deeply frozen round trip', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(
      repository.savePublicFinding(finding)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.filter((call) =>
        call.startsWith('insert into public_verification_evidence')
      )
    ).toHaveLength(2);
    expect(recorded.calls.join(' ')).not.toMatch(/private|payload|json/i);
    const restored = await repository.getPublicFinding(finding.id);
    expect(restored).toEqual(finding);
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored?.evidence)).toBe(true);
    expect(restored?.evidence.every(Object.isFrozen)).toBe(true);
  });

  it('accepts exact replay without inserting or repairing evidence', async () => {
    const recorded = recordingSql({ insertedFinding: false });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(
      repository.savePublicFinding(finding)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_evidence')
      )
    ).toBe(false);
  });

  it('rejects a partial replay without repairing missing evidence', async () => {
    const recorded = recordingSql({
      insertedFinding: false,
      evidenceRows: evidenceRows().slice(0, 1)
    });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(repository.savePublicFinding(finding)).rejects.toMatchObject({
      code: 'stored_record_conflict'
    });
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_evidence')
      )
    ).toBe(false);
  });

  it('returns undefined for a missing finding', async () => {
    const recorded = recordingSql({ findingRows: [] });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(
      repository.getPublicFinding(finding.id)
    ).resolves.toBeUndefined();
    expect(recorded.calls).toHaveLength(1);
  });

  it('rejects an invalid requested ID before SQL', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(
      repository.getPublicFinding('invalid finding')
    ).rejects.toMatchObject({
      code: 'invalid_input'
    });
    expect(recorded.calls).toEqual([]);
  });

  it('rejects a valid stored aggregate whose ID differs from the requested ID', async () => {
    const recorded = recordingSql({
      findingRows: [findingRow(otherFinding)],
      evidenceRows: evidenceRows(otherFinding)
    });
    const repository = createPublicVerificationFindingRepository(recorded.sql);

    await expect(repository.getPublicFinding(finding.id)).rejects.toMatchObject(
      {
        code: 'stored_record_invalid',
        message: 'Stored public verification record is invalid.'
      }
    );
  });

  it.each([
    ['count mismatch', { ...findingRow(), evidence_count: 1 }, evidenceRows()],
    [
      'ordinal gap',
      findingRow(),
      evidenceRows().map((row, index) => ({ ...row, ordinal: index + 1 }))
    ],
    [
      'duplicate ordinal',
      findingRow(),
      evidenceRows().map((row, index) => ({
        ...row,
        ordinal: index === 1 ? 0 : row.ordinal
      }))
    ],
    [
      'foreign evidence',
      findingRow(),
      evidenceRows().map((row) => ({
        ...row,
        finding_id: `finding:${'f'.repeat(64)}`
      }))
    ],
    [
      'invalid deterministic ID',
      { ...findingRow(), id: `finding:${'0'.repeat(64)}` },
      evidenceRows().map((row) => ({
        ...row,
        finding_id: `finding:${'0'.repeat(64)}`
      }))
    ],
    [
      'malformed evidence row',
      findingRow(),
      evidenceRows().map((row, index) =>
        index ? row : { ...row, evidence_id: 'invalid' }
      )
    ],
    [
      'evidence hash mismatch',
      findingRow(),
      evidenceRows().map((row, index) =>
        index ? row : { ...row, evidence_hash: '0'.repeat(64) }
      )
    ]
  ])('rejects stored %s without leaking row data', async (_case, row, rows) => {
    const recorded = recordingSql({ findingRows: [row], evidenceRows: rows });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(repository.getPublicFinding(finding.id)).rejects.toMatchObject(
      {
        code: 'stored_record_invalid',
        message: 'Stored public verification record is invalid.'
      }
    );
  });

  it('rejects conflicting replay with the bounded conflict error', async () => {
    const conflicting = {
      ...findingRow(),
      summary_code: 'manifest_digest_mismatch'
    };
    const recorded = recordingSql({
      insertedFinding: false,
      findingRows: [conflicting]
    });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    await expect(repository.savePublicFinding(finding)).rejects.toMatchObject({
      code: 'stored_record_conflict'
    });
  });

  it.each([
    ['ordinary driver error', () => new Error('save-driver-secret')],
    [
      'exported repository error',
      () => {
        const error = new PublicVerificationRepositoryError(
          'stored_record_conflict'
        );
        error.message = 'forged-repository-error-secret';
        return error;
      }
    ]
  ] as const)(
    'collapses save-path %s without leaking a cause or sentinels',
    async (_case, createFailure) => {
      const recorded = recordingSql({ fail: createFailure() });
      const repository = createPublicVerificationFindingRepository(
        recorded.sql
      );
      const error = await repository
        .savePublicFinding(finding)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PublicVerificationRepositoryError);
      expect(error).toMatchObject({
        code: 'persistence_unavailable',
        message: 'Public verification persistence is unavailable.'
      });
      expect(String(error)).not.toMatch(
        /save-driver-secret|forged-repository-error-secret/
      );
      expect(error).not.toHaveProperty('cause');
    }
  );

  it('collapses driver failures without exposing a cause or sentinels', async () => {
    const recorded = recordingSql({
      fail: new Error('driver-secret row-secret')
    });
    const repository = createPublicVerificationFindingRepository(recorded.sql);
    const error = await repository
      .getPublicFinding(finding.id)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({
      code: 'persistence_unavailable',
      message: 'Public verification persistence is unavailable.'
    });
    expect(String(error)).not.toMatch(/driver-secret|row-secret/);
    expect(error).not.toHaveProperty('cause');
  });
});
