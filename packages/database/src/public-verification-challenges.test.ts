import { createHash } from 'node:crypto';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingChallenge,
  publicFindingChallengeSchema,
  type PublicFinding,
  type PublicFindingChallenge
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PublicVerificationChallengeRepositoryError,
  createPublicVerificationChallengeRepository
} from './public-verification-challenges.js';

const parent = createPublicFinding({
  submitterRef: 'submitter:public:challenge-parent',
  type: 'source_conflict',
  summaryCode: 'conflicting_public_source',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-19T00:00:00.000Z',
  evidence: [
    createPublicEvidence({
      category: 'chain_state',
      sourceRef: 'chain:challenge-parent',
      digest: '1'.repeat(64),
      publishedAt: '2026-07-19T00:00:00.000Z'
    })
  ]
});

const newEvidence = createPublicEvidence({
  category: 'public_document',
  sourceRef: 'document:challenge-new',
  digest: '2'.repeat(64),
  publishedAt: '2026-07-19T00:01:00.000Z'
});

const challenge = createPublicFindingChallenge({
  finding: parent,
  challengerRef: 'challenger:public:opaque',
  reasonCode: 'conflicting_public_evidence',
  policyVersion: '1.0.0',
  challengedAt: '2026-07-19T00:02:00.000Z',
  evidence: [parent.evidence[0]!, newEvidence]
});

function findingRow(value: PublicFinding = parent) {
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

function findingEvidenceRows(value: PublicFinding = parent) {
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

function challengeRow(value: PublicFindingChallenge = challenge) {
  return {
    id: value.id,
    finding_id: value.findingId,
    challenger_ref: value.challengerRef,
    reason_code: value.reasonCode,
    policy_version: value.policyVersion,
    challenged_at: value.challengedAt,
    evidence_hash: value.evidenceHash,
    evidence_count: value.evidence.length
  };
}

function challengeEvidenceRows(value: PublicFindingChallenge = challenge) {
  return value.evidence.map((item, ordinal) => ({
    challenge_id: value.id,
    evidence_id: item.id,
    ordinal,
    category: item.category,
    source_ref: item.sourceRef,
    digest: item.digest,
    published_at: item.publishedAt,
    evidence_hash: item.evidenceHash
  }));
}

function validFindingRows(value: PublicFinding = parent) {
  return {
    findingRows: [findingRow(value)],
    findingEvidenceRows: findingEvidenceRows(value)
  };
}

function validChallengeRows(value: PublicFindingChallenge = challenge) {
  return {
    challengeRows: [challengeRow(value)],
    challengeEvidenceRows: challengeEvidenceRows(value)
  };
}

type RecordingOptions = {
  insertedChallenge?: boolean;
  insertedEvidence?: boolean;
  findingRows?: unknown[];
  findingEvidenceRows?: unknown[];
  challengeRows?: unknown[];
  challengeEvidenceRows?: unknown[];
  fail?: (statement: string) => Error | undefined;
};

function recordingSql(options: RecordingOptions = {}) {
  const statements: { text: string; values: unknown[] }[] = [];
  let transactionCount = 0;
  let challengeInsertCount = 0;
  const query = (
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<unknown[]> => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    statements.push({ text, values });
    const failure = options.fail?.(text);
    if (failure) return Promise.reject(failure);
    if (text.startsWith('insert into public_verification_challenge (')) {
      challengeInsertCount += 1;
      return Promise.resolve(
        options.insertedChallenge === false || challengeInsertCount > 1
          ? []
          : [{ id: challenge.id }]
      );
    }
    if (text.startsWith('insert into public_verification_challenge_evidence')) {
      return Promise.resolve(
        options.insertedEvidence === false ? [] : [{ evidence_id: values[1] }]
      );
    }
    if (text.includes('from public_verification_finding')) {
      return Promise.resolve(options.findingRows ?? [findingRow()]);
    }
    if (text.includes('from public_verification_evidence')) {
      return Promise.resolve(
        options.findingEvidenceRows ?? findingEvidenceRows()
      );
    }
    if (text.includes('from public_verification_challenge where')) {
      return Promise.resolve(options.challengeRows ?? [challengeRow()]);
    }
    if (text.includes('from public_verification_challenge_evidence')) {
      return Promise.resolve(
        options.challengeEvidenceRows ?? challengeEvidenceRows()
      );
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(query, {
    begin: async (callback: (tx: typeof query) => Promise<unknown>) => {
      transactionCount += 1;
      return callback(query);
    }
  }) as unknown as postgres.Sql;
  return {
    statements,
    get transactionCount() {
      return transactionCount;
    },
    sql
  };
}

async function expectBoundedError(
  promise: Promise<unknown>,
  code:
    | 'invalid_input'
    | 'finding_unavailable'
    | 'challenge_evidence_not_new'
    | 'stored_record_conflict'
    | 'stored_record_invalid'
    | 'persistence_unavailable',
  message: string,
  secret?: string
) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(PublicVerificationChallengeRepositoryError);
  expect(error).toMatchObject({
    name: 'PublicVerificationChallengeRepositoryError',
    code,
    message
  });
  expect(error).not.toHaveProperty('cause');
  if (secret) expect(String(error)).not.toContain(secret);
}

function rehashChallenge(
  value: Omit<PublicFindingChallenge, 'id' | 'evidenceHash'> & {
    id?: string;
    evidenceHash?: string;
  }
): PublicFindingChallenge {
  const { id: ignoredId, evidenceHash: ignoredHash, ...content } = value;
  void ignoredId;
  void ignoredHash;
  const id = `challenge:${createHash('sha256')
    .update(JSON.stringify(content), 'utf8')
    .digest('hex')}`;
  return publicFindingChallengeSchema.parse({
    id,
    ...content,
    evidenceHash: createHash('sha256')
      .update(JSON.stringify({ id, ...content }), 'utf8')
      .digest('hex')
  });
}

describe('public verification challenge repository', () => {
  it('rejects malformed challenges and duplicate evidence before SQL', async () => {
    const sql = recordingSql();
    const repository = createPublicVerificationChallengeRepository(sql.sql);

    await expect(
      repository.savePublicFindingChallenge({ ...challenge, id: 'bad' })
    ).rejects.toMatchObject({ code: 'invalid_input' });
    const duplicate = {
      ...challenge,
      evidence: [challenge.evidence[0]!, challenge.evidence[0]!]
    };
    await expect(
      repository.savePublicFindingChallenge(duplicate)
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(sql.statements).toHaveLength(0);
  });

  it('requires a complete finding and at least one new evidence ID before write', async () => {
    const missing = recordingSql({ findingRows: [] });
    await expect(
      createPublicVerificationChallengeRepository(
        missing.sql
      ).savePublicFindingChallenge(challenge)
    ).rejects.toMatchObject({ code: 'finding_unavailable' });
    expect(missing.statements).toHaveLength(1);

    const overlapOnly = rehashChallenge({
      ...challenge,
      evidence: parent.evidence
    });
    const retained = recordingSql(validFindingRows(parent));
    await expect(
      createPublicVerificationChallengeRepository(
        retained.sql
      ).savePublicFindingChallenge(overlapOnly)
    ).rejects.toMatchObject({ code: 'challenge_evidence_not_new' });
    expect(
      retained.statements.some(({ text }) =>
        text.includes('insert into public_verification_challenge')
      )
    ).toBe(false);
  });

  it('writes the parent and ordered evidence atomically and permits exact replay', async () => {
    const sql = recordingSql(validFindingRows(parent));
    const repository = createPublicVerificationChallengeRepository(sql.sql);
    await repository.savePublicFindingChallenge(challenge);
    await repository.savePublicFindingChallenge(challenge);

    expect(sql.transactionCount).toBe(2);
    expect(
      sql.statements.filter(({ text }) =>
        text.includes('insert into public_verification_challenge (')
      )
    ).toHaveLength(2);
    expect(
      sql.statements.filter(({ text }) =>
        text.includes('insert into public_verification_challenge_evidence')
      )
    ).toHaveLength(challenge.evidence.length);
  });

  it('reconstructs a deeply frozen challenge and revalidates evidence newness', async () => {
    const sql = recordingSql({
      ...validFindingRows(parent),
      ...validChallengeRows(challenge)
    });
    const retained = await createPublicVerificationChallengeRepository(
      sql.sql
    ).getPublicFindingChallenge(challenge.id);
    expect(retained).toEqual(challenge);
    expect(Object.isFrozen(retained)).toBe(true);
    expect(Object.isFrozen(retained?.evidence)).toBe(true);
    expect(Object.isFrozen(retained?.evidence[0])).toBe(true);

    const invalidRelationship = rehashChallenge({
      ...challenge,
      evidence: parent.evidence
    });
    const invalid = recordingSql({
      ...validFindingRows(parent),
      ...validChallengeRows(invalidRelationship)
    });
    await expect(
      createPublicVerificationChallengeRepository(
        invalid.sql
      ).getPublicFindingChallenge(invalidRelationship.id)
    ).rejects.toMatchObject({ code: 'stored_record_invalid' });
  });

  it('contains malformed and unavailable finding failures on save', async () => {
    const malformed = recordingSql({
      findingRows: [{ ...findingRow(), evidence_hash: 'bad' }]
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        malformed.sql
      ).savePublicFindingChallenge(challenge),
      'finding_unavailable',
      'Referenced public finding is unavailable.'
    );

    const secret = 'driver-secret:challenge-finding';
    const unavailable = recordingSql({
      fail: (statement) =>
        statement.includes('from public_verification_finding')
          ? new Error(secret)
          : undefined
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        unavailable.sql
      ).savePublicFindingChallenge(challenge),
      'persistence_unavailable',
      'Public finding challenge persistence is unavailable.',
      secret
    );
  });

  it('contains evidence insertion failure and does not classify forged public errors', async () => {
    const evidenceFailure = recordingSql({
      ...validFindingRows(parent),
      fail: (statement) =>
        statement.startsWith(
          'insert into public_verification_challenge_evidence'
        )
          ? new Error('driver-secret:challenge-evidence')
          : undefined
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        evidenceFailure.sql
      ).savePublicFindingChallenge(challenge),
      'persistence_unavailable',
      'Public finding challenge persistence is unavailable.',
      'driver-secret:challenge-evidence'
    );

    const forgedError = new PublicVerificationChallengeRepositoryError(
      'stored_record_conflict'
    );
    const forged = recordingSql({
      ...validFindingRows(parent),
      fail: (statement) =>
        statement.startsWith('insert into public_verification_challenge (')
          ? forgedError
          : undefined
    });
    const caught = await createPublicVerificationChallengeRepository(forged.sql)
      .savePublicFindingChallenge(challenge)
      .catch((error: unknown) => error);
    expect(caught).toMatchObject({ code: 'persistence_unavailable' });
    expect(caught).not.toBe(forgedError);
  });

  it('rejects partial replay without repairing child rows', async () => {
    const partial = recordingSql({
      ...validFindingRows(parent),
      insertedChallenge: false,
      challengeRows: [challengeRow()],
      challengeEvidenceRows: []
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        partial.sql
      ).savePublicFindingChallenge(challenge),
      'stored_record_conflict',
      'Stored public finding challenge conflicts with the request.'
    );
    expect(
      partial.statements.some(({ text }) =>
        text.startsWith('insert into public_verification_challenge_evidence')
      )
    ).toBe(false);
  });

  it('returns undefined for a missing challenge and validates IDs before SQL', async () => {
    const missing = recordingSql({ challengeRows: [] });
    await expect(
      createPublicVerificationChallengeRepository(
        missing.sql
      ).getPublicFindingChallenge(challenge.id)
    ).resolves.toBeUndefined();

    const invalid = recordingSql();
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        invalid.sql
      ).getPublicFindingChallenge('challenge:bad'),
      'invalid_input',
      'Public finding challenge input is invalid.'
    );
    expect(invalid.statements).toHaveLength(0);
  });

  it.each([
    [
      'count',
      { ...challengeRow(), evidence_count: 1 },
      challengeEvidenceRows()
    ],
    [
      'ownership',
      challengeRow(),
      challengeEvidenceRows().map((row) => ({
        ...row,
        challenge_id: `challenge:${'f'.repeat(64)}`
      }))
    ],
    [
      'ordinal',
      challengeRow(),
      challengeEvidenceRows().map((row) => ({
        ...row,
        ordinal: row.ordinal + 1
      }))
    ],
    [
      'evidence hash',
      challengeRow(),
      challengeEvidenceRows().map((row, index) => ({
        ...row,
        evidence_hash: index === 0 ? '0'.repeat(64) : row.evidence_hash
      }))
    ],
    [
      'aggregate hash',
      { ...challengeRow(), evidence_hash: '0'.repeat(64) },
      challengeEvidenceRows()
    ],
    [
      'requested id',
      { ...challengeRow(), id: `challenge:${'f'.repeat(64)}` },
      challengeEvidenceRows()
    ]
  ])('rejects invalid stored %s', async (_name, row, evidenceRows) => {
    const sql = recordingSql({
      ...validFindingRows(parent),
      challengeRows: [row],
      challengeEvidenceRows: evidenceRows
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        sql.sql
      ).getPublicFindingChallenge(challenge.id),
      'stored_record_invalid',
      'Stored public finding challenge is invalid.'
    );
  });

  it.each([
    ['parent query', 'from public_verification_challenge where'],
    ['child query', 'from public_verification_challenge_evidence'],
    ['finding query', 'from public_verification_finding']
  ])('contains %s transport failure', async (_name, needle) => {
    const secret = `driver-secret:${needle}`;
    const sql = recordingSql({
      ...validFindingRows(parent),
      ...validChallengeRows(challenge),
      fail: (statement) =>
        statement.includes(needle) ? new Error(secret) : undefined
    });
    await expectBoundedError(
      createPublicVerificationChallengeRepository(
        sql.sql
      ).getPublicFindingChallenge(challenge.id),
      'persistence_unavailable',
      'Public finding challenge persistence is unavailable.',
      secret
    );
  });
});
