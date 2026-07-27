import { createHash } from 'node:crypto';
import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingModerationSignal,
  publicFindingModerationSignalSchema,
  type PublicFinding,
  type PublicFindingModerationSignal
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PublicVerificationModerationSignalRepositoryError,
  createPublicVerificationModerationSignalRepository
} from './public-verification-moderation-signals.js';

const parent = createPublicFinding({
  submitterRef: 'submitter:public:moderation-parent',
  type: 'source_conflict',
  summaryCode: 'conflicting_public_source',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-19T04:00:00.000Z',
  evidence: [
    createPublicEvidence({
      category: 'chain_state',
      sourceRef: 'chain:moderation-parent',
      digest: '1'.repeat(64),
      publishedAt: '2026-07-19T04:00:00.000Z'
    }),
    createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:moderation-parent',
      digest: '2'.repeat(64),
      publishedAt: '2026-07-19T04:01:00.000Z'
    })
  ]
});

const signal = createPublicFindingModerationSignal({
  finding: parent,
  reporterRef: 'reporter:public:opaque',
  reasonCode: 'manipulation_indicator',
  policyVersion: '1.0.0',
  signaledAt: '2026-07-19T04:02:00.000Z',
  targetEvidenceIds: [parent.evidence[1]!.id, parent.evidence[0]!.id]
});

function rehashSignal(
  value: Omit<PublicFindingModerationSignal, 'id' | 'signalHash'>
): PublicFindingModerationSignal {
  const id = `moderation-signal:${createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex')}`;
  return publicFindingModerationSignalSchema.parse({
    id,
    ...value,
    signalHash: createHash('sha256')
      .update(JSON.stringify({ id, ...value }), 'utf8')
      .digest('hex')
  });
}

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

function signalRow(value: PublicFindingModerationSignal = signal) {
  return {
    id: value.id,
    finding_id: value.findingId,
    reporter_ref: value.reporterRef,
    reason_code: value.reasonCode,
    policy_version: value.policyVersion,
    signaled_at: value.signaledAt,
    signal_hash: value.signalHash,
    target_count: value.targetEvidenceIds.length
  };
}

function targetRows(value: PublicFindingModerationSignal = signal) {
  return value.targetEvidenceIds.map((evidenceId, ordinal) => ({
    moderation_signal_id: value.id,
    finding_id: value.findingId,
    evidence_id: evidenceId,
    ordinal
  }));
}

type RecordingOptions = {
  insertedSignal?: boolean;
  insertedTarget?: boolean;
  findingRows?: unknown[];
  findingEvidenceRows?: unknown[];
  signalRows?: unknown[];
  targetRows?: unknown[];
  fail?: (statement: string) => Error | undefined;
};

function recordingSql(options: RecordingOptions = {}) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  let transactions = 0;
  const query = (
    strings: TemplateStringsArray,
    ...interpolated: unknown[]
  ): Promise<unknown[]> => {
    const statement = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(statement);
    values.push(interpolated);
    const failure = options.fail?.(statement);
    if (failure) return Promise.reject(failure);
    if (
      statement.startsWith(
        'insert into public_verification_moderation_signal ('
      )
    ) {
      return Promise.resolve(
        options.insertedSignal === false ? [] : [{ id: signal.id }]
      );
    }
    if (
      statement.startsWith(
        'insert into public_verification_moderation_signal_target'
      )
    ) {
      return Promise.resolve(
        options.insertedTarget === false
          ? []
          : [{ evidence_id: interpolated[2] }]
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
    if (
      statement.includes('from public_verification_moderation_signal where')
    ) {
      return Promise.resolve(options.signalRows ?? [signalRow()]);
    }
    if (
      statement.includes('from public_verification_moderation_signal_target')
    ) {
      return Promise.resolve(options.targetRows ?? targetRows());
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(query, {
    begin: (callback: (tx: typeof query) => Promise<unknown>) => {
      transactions += 1;
      return callback(query);
    }
  }) as unknown as postgres.Sql;
  return {
    calls,
    values,
    sql,
    get transactions() {
      return transactions;
    }
  };
}

const expectedMessages = {
  invalid_input: 'Public finding moderation signal input is invalid.',
  finding_unavailable: 'Referenced public finding is unavailable.',
  moderation_target_unavailable:
    'Moderation signal target evidence is unavailable.',
  stored_record_conflict:
    'Stored public finding moderation signal conflicts with the request.',
  stored_record_invalid: 'Stored public finding moderation signal is invalid.',
  persistence_unavailable:
    'Public finding moderation signal persistence is unavailable.'
} as const;

type ErrorCode = keyof typeof expectedMessages;

async function expectBoundedError(
  promise: Promise<unknown>,
  code: ErrorCode,
  secret?: string
) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(
    PublicVerificationModerationSignalRepositoryError
  );
  expect(error).toMatchObject({
    name: 'PublicVerificationModerationSignalRepositoryError',
    code,
    message: expectedMessages[code]
  });
  expect(error).not.toHaveProperty('cause');
  if (secret) expect(String(error)).not.toContain(secret);
}

describe('public finding moderation signal persistence', () => {
  it('rejects malformed signals and duplicate targets before SQL', async () => {
    const duplicate = {
      ...signal,
      targetEvidenceIds: [
        signal.targetEvidenceIds[0],
        signal.targetEvidenceIds[0]
      ]
    };
    for (const input of [{ ...signal, id: 'invalid' }, duplicate]) {
      const recorded = recordingSql();
      const repository = createPublicVerificationModerationSignalRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.savePublicFindingModerationSignal(input),
        'invalid_input'
      );
      expect(recorded.calls).toEqual([]);
    }
  });

  it('requires a complete finding and all targets before write', async () => {
    for (const rows of [[], [{ ...findingRow(), evidence_count: 1 }]]) {
      const recorded = recordingSql({ findingRows: rows });
      const repository = createPublicVerificationModerationSignalRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.savePublicFindingModerationSignal(signal),
        'finding_unavailable'
      );
      expect(recorded.calls.some((call) => call.startsWith('insert'))).toBe(
        false
      );
    }

    const absent = `evidence:${'f'.repeat(64)}`;
    const absentTarget = rehashSignal({
      findingId: signal.findingId,
      reporterRef: signal.reporterRef,
      reasonCode: signal.reasonCode,
      policyVersion: signal.policyVersion,
      signaledAt: signal.signaledAt,
      targetEvidenceIds: [absent]
    });
    const recorded = recordingSql();
    const repository = createPublicVerificationModerationSignalRepository(
      recorded.sql
    );
    await expectBoundedError(
      repository.savePublicFindingModerationSignal(absentTarget),
      'moderation_target_unavailable'
    );
    expect(recorded.calls.some((call) => call.startsWith('insert'))).toBe(
      false
    );
  });

  it('writes one parent and ordered targets atomically', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationModerationSignalRepository(
      recorded.sql
    );
    await expect(
      repository.savePublicFindingModerationSignal(signal)
    ).resolves.toBeUndefined();
    expect(recorded.transactions).toBe(1);
    const parentIndexes = recorded.calls
      .map((call, index) => ({ call, index }))
      .filter(({ call }) =>
        call.startsWith('insert into public_verification_moderation_signal (')
      )
      .map(({ index }) => index);
    const targetIndexes = recorded.calls
      .map((call, index) => ({ call, index }))
      .filter(({ call }) =>
        call.startsWith(
          'insert into public_verification_moderation_signal_target'
        )
      )
      .map(({ index }) => index);
    expect(parentIndexes).toHaveLength(1);
    expect(targetIndexes).toHaveLength(2);
    expect(recorded.values[parentIndexes[0]!]).toEqual([
      signal.id,
      signal.findingId,
      signal.reporterRef,
      signal.reasonCode,
      signal.policyVersion,
      signal.signaledAt,
      signal.signalHash,
      2
    ]);
    expect(targetIndexes.map((index) => recorded.values[index])).toEqual(
      signal.targetEvidenceIds.map((evidenceId, ordinal) => [
        signal.id,
        signal.findingId,
        evidenceId,
        ordinal
      ])
    );
  });

  it('accepts exact replay after reconstructing the retained aggregate', async () => {
    const recorded = recordingSql({ insertedSignal: false });
    const repository = createPublicVerificationModerationSignalRepository(
      recorded.sql
    );
    await expect(
      repository.savePublicFindingModerationSignal(signal)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.some((call) =>
        call.startsWith(
          'insert into public_verification_moderation_signal_target'
        )
      )
    ).toBe(false);
  });

  it('rejects conflicting and partial replay without repair', async () => {
    for (const options of [
      {
        signalRows: [
          { ...signalRow(), reporter_ref: 'reporter:public:changed' }
        ]
      },
      { targetRows: [] }
    ]) {
      const recorded = recordingSql({ insertedSignal: false, ...options });
      const repository = createPublicVerificationModerationSignalRepository(
        recorded.sql
      );
      await expectBoundedError(
        repository.savePublicFindingModerationSignal(signal),
        'stored_record_conflict'
      );
      expect(
        recorded.calls.some((call) =>
          call.startsWith(
            'insert into public_verification_moderation_signal_target'
          )
        )
      ).toBe(false);
    }
  });

  it('reconstructs a deeply frozen moderation signal', async () => {
    const repository = createPublicVerificationModerationSignalRepository(
      recordingSql().sql
    );
    const restored = await repository.getPublicFindingModerationSignal(
      signal.id
    );
    expect(restored).toEqual(signal);
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored?.targetEvidenceIds)).toBe(true);
  });

  it('returns undefined for a missing signal and validates IDs before SQL', async () => {
    const missing = recordingSql({ signalRows: [] });
    await expect(
      createPublicVerificationModerationSignalRepository(
        missing.sql
      ).getPublicFindingModerationSignal(signal.id)
    ).resolves.toBeUndefined();
    expect(missing.calls).toHaveLength(1);

    const invalid = recordingSql();
    await expectBoundedError(
      createPublicVerificationModerationSignalRepository(
        invalid.sql
      ).getPublicFindingModerationSignal('invalid'),
      'invalid_input'
    );
    expect(invalid.calls).toEqual([]);
  });

  it.each([
    ['count', { signalRows: [{ ...signalRow(), target_count: 1 }] }],
    [
      'ownership',
      {
        targetRows: targetRows().map((row) => ({
          ...row,
          moderation_signal_id: `moderation-signal:${'f'.repeat(64)}`
        }))
      }
    ],
    [
      'finding ownership',
      {
        targetRows: targetRows().map((row) => ({
          ...row,
          finding_id: `finding:${'f'.repeat(64)}`
        }))
      }
    ],
    [
      'ordinal',
      {
        targetRows: targetRows().map((row) => ({
          ...row,
          ordinal: row.ordinal + 1
        }))
      }
    ],
    [
      'duplicate target',
      {
        targetRows: targetRows().map((row, index, rows) => ({
          ...row,
          evidence_id: index === 1 ? rows[0]!.evidence_id : row.evidence_id
        }))
      }
    ],
    [
      'aggregate hash',
      { signalRows: [{ ...signalRow(), signal_hash: '0'.repeat(64) }] }
    ],
    [
      'requested id',
      {
        signalRows: [
          {
            ...signalRow(),
            id: `moderation-signal:${'f'.repeat(64)}`
          }
        ]
      }
    ]
  ] satisfies [string, RecordingOptions][])(
    'rejects invalid stored %s',
    async (_caseName, options) => {
      const repository = createPublicVerificationModerationSignalRepository(
        recordingSql(options).sql
      );
      await expectBoundedError(
        repository.getPublicFindingModerationSignal(signal.id),
        'stored_record_invalid'
      );
    }
  );

  it('revalidates the complete finding and target membership on read', async () => {
    for (const options of [
      { findingRows: [] },
      { findingRows: [{ ...findingRow(), evidence_count: 1 }] }
    ]) {
      await expectBoundedError(
        createPublicVerificationModerationSignalRepository(
          recordingSql(options).sql
        ).getPublicFindingModerationSignal(signal.id),
        'stored_record_invalid'
      );
    }

    const absentTarget = rehashSignal({
      findingId: signal.findingId,
      reporterRef: signal.reporterRef,
      reasonCode: signal.reasonCode,
      policyVersion: signal.policyVersion,
      signaledAt: signal.signaledAt,
      targetEvidenceIds: [`evidence:${'f'.repeat(64)}`]
    });
    await expectBoundedError(
      createPublicVerificationModerationSignalRepository(
        recordingSql({
          signalRows: [signalRow(absentTarget)],
          targetRows: targetRows(absentTarget)
        }).sql
      ).getPublicFindingModerationSignal(absentTarget.id),
      'stored_record_invalid'
    );
  });

  it.each([
    ['parent query', 'from public_verification_moderation_signal where'],
    ['target query', 'from public_verification_moderation_signal_target'],
    ['finding query', 'from public_verification_finding'],
    ['finding evidence query', 'from public_verification_evidence']
  ] as const)('contains %s transport failure', async (_caseName, query) => {
    const secret = 'driver-private-secret';
    const recorded = recordingSql({
      fail: (statement) =>
        statement.includes(query) ? new Error(secret) : undefined
    });
    await expectBoundedError(
      createPublicVerificationModerationSignalRepository(
        recorded.sql
      ).getPublicFindingModerationSignal(signal.id),
      'persistence_unavailable',
      secret
    );
  });

  it('contains target insertion failure and forged exported errors', async () => {
    const secret = 'target-driver-private-secret';
    for (const failure of [
      new Error(secret),
      Object.assign(
        new PublicVerificationModerationSignalRepositoryError(
          'stored_record_conflict'
        ),
        { message: secret }
      )
    ]) {
      const recorded = recordingSql({
        fail: (statement) =>
          statement.startsWith(
            'insert into public_verification_moderation_signal_target'
          )
            ? failure
            : undefined
      });
      await expectBoundedError(
        createPublicVerificationModerationSignalRepository(
          recorded.sql
        ).savePublicFindingModerationSignal(signal),
        'persistence_unavailable',
        secret
      );
    }
  });
});
