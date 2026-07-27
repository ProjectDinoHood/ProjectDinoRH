import {
  createPublicEvidence,
  createPublicFinding,
  createPublicFindingResponse,
  type PublicFinding,
  type PublicFindingResponse
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import {
  PublicVerificationResponseRepositoryError,
  createPublicVerificationResponseRepository
} from './public-verification-responses.js';

const findingEvidence = createPublicEvidence({
  category: 'chain_state',
  sourceRef: 'chain:4663:block:response-parent',
  digest: 'a'.repeat(64),
  publishedAt: '2026-07-18T03:00:00.000Z'
});
const finding = createPublicFinding({
  submitterRef: 'submitter:public:response-parent',
  type: 'source_conflict',
  summaryCode: 'conflicting_public_source',
  policyVersion: '1.0.0',
  state: 'open',
  openedAt: '2026-07-18T03:01:00.000Z',
  evidence: [findingEvidence]
});
const response = createPublicFindingResponse({
  finding,
  responderRef: 'responder:public:101',
  kind: 'evidence_submission',
  policyVersion: '1.0.0',
  respondedAt: '2026-07-18T03:04:00.000Z',
  evidence: [
    createPublicEvidence({
      category: 'public_document',
      sourceRef: 'document:public:response:101',
      digest: 'b'.repeat(64),
      publishedAt: '2026-07-18T03:02:00.000Z'
    }),
    createPublicEvidence({
      category: 'public_official_statement',
      sourceRef: 'statement:public:response:101',
      digest: 'c'.repeat(64),
      publishedAt: '2026-07-18T03:03:00.000Z'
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

function responseRow(value: PublicFindingResponse = response) {
  return {
    id: value.id,
    finding_id: value.findingId,
    responder_ref: value.responderRef,
    kind: value.kind,
    policy_version: value.policyVersion,
    responded_at: value.respondedAt,
    evidence_hash: value.evidenceHash,
    evidence_count: value.evidence.length
  };
}

function responseEvidenceRows(value: PublicFindingResponse = response) {
  return value.evidence.map((item, ordinal) => ({
    response_id: value.id,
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
  insertedResponse?: boolean;
  insertedEvidence?: boolean;
  findingRows?: unknown[];
  findingEvidenceRows?: unknown[];
  responseRows?: unknown[];
  responseEvidenceRows?: unknown[];
  fail?: (statement: string) => Error | undefined;
};

function recordingSql(options: RecordingOptions = {}) {
  const calls: string[] = [];
  const query = (
    strings: TemplateStringsArray,
    ...interpolated: unknown[]
  ): Promise<unknown[]> => {
    const statement = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(statement);
    const failure = options.fail?.(statement);
    if (failure) return Promise.reject(failure);
    if (statement.startsWith('insert into public_verification_response (')) {
      return Promise.resolve(
        options.insertedResponse === false ? [] : [{ id: response.id }]
      );
    }
    if (
      statement.startsWith('insert into public_verification_response_evidence')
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
    if (statement.includes('from public_verification_response where')) {
      return Promise.resolve(options.responseRows ?? [responseRow()]);
    }
    if (statement.includes('from public_verification_response_evidence')) {
      return Promise.resolve(
        options.responseEvidenceRows ?? responseEvidenceRows()
      );
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(query, {
    begin: (callback: (tx: typeof query) => Promise<unknown>) => callback(query)
  }) as unknown as postgres.Sql;
  return { calls, sql };
}

const invalidStoredCases: [string, unknown, unknown[]][] = [
  [
    'requested ID mismatch',
    { ...responseRow(), id: `response:${'0'.repeat(64)}` },
    responseEvidenceRows().map((row) => ({
      ...row,
      response_id: `response:${'0'.repeat(64)}`
    }))
  ],
  [
    'count mismatch',
    { ...responseRow(), evidence_count: 1 },
    responseEvidenceRows()
  ],
  [
    'ordinal gap',
    responseRow(),
    responseEvidenceRows().map((row) => ({ ...row, ordinal: row.ordinal + 1 }))
  ],
  [
    'duplicate ordinal',
    responseRow(),
    responseEvidenceRows().map((row, index) => ({
      ...row,
      ordinal: index === 1 ? 0 : row.ordinal
    }))
  ],
  [
    'foreign evidence',
    responseRow(),
    responseEvidenceRows().map((row) => ({
      ...row,
      response_id: `response:${'f'.repeat(64)}`
    }))
  ],
  [
    'malformed evidence',
    responseRow(),
    responseEvidenceRows().map((row, index) =>
      index === 0 ? { ...row, evidence_id: 'invalid' } : row
    )
  ],
  [
    'evidence hash mismatch',
    responseRow(),
    responseEvidenceRows().map((row, index) =>
      index === 0 ? { ...row, evidence_hash: '0'.repeat(64) } : row
    )
  ],
  [
    'response hash mismatch',
    { ...responseRow(), evidence_hash: '0'.repeat(64) },
    responseEvidenceRows()
  ]
];

describe('public verification response persistence', () => {
  it.each([
    ['invalid_input', 'Public verification response input is invalid.'],
    ['finding_unavailable', 'Referenced public finding is unavailable.'],
    [
      'stored_record_conflict',
      'Stored public verification response conflicts with the request.'
    ],
    [
      'stored_record_invalid',
      'Stored public verification response is invalid.'
    ],
    [
      'persistence_unavailable',
      'Public verification response persistence is unavailable.'
    ]
  ] as const)('exposes only the bounded %s error', (code, message) => {
    expect(new PublicVerificationResponseRepositoryError(code)).toMatchObject({
      name: 'PublicVerificationResponseRepositoryError',
      code,
      message
    });
  });

  it('rejects malformed responses before parent or response SQL', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse({
        ...response,
        evidenceHash: '0'.repeat(64)
      })
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(recorded.calls).toEqual([]);
  });

  it.each([
    ['missing', []],
    ['malformed', [{ ...findingRow(), evidence_count: 2 }]]
  ])('rejects a %s parent before response writes', async (_case, rows) => {
    const recorded = recordingSql({ findingRows: rows });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).rejects.toMatchObject({ code: 'finding_unavailable' });
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_response')
      )
    ).toBe(false);
  });

  it('classifies parent transport failure as persistence unavailable', async () => {
    const recorded = recordingSql({
      fail: (statement) =>
        statement.includes('from public_verification_finding')
          ? new Error('parent-driver-secret')
          : undefined
    });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).rejects.toMatchObject({ code: 'persistence_unavailable' });
  });

  it('writes allowlisted columns and returns a deeply frozen response', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).resolves.toBeUndefined();
    const restored = await repository.getPublicFindingResponse(response.id);
    expect(restored).toEqual(response);
    expect(Object.isFrozen(restored)).toBe(true);
    expect(Object.isFrozen(restored?.evidence)).toBe(true);
    expect(restored?.evidence.every(Object.isFrozen)).toBe(true);
    expect(recorded.calls.join(' ')).not.toMatch(/private|payload|json/i);
  });

  it('accepts exact replay without inserting or repairing evidence', async () => {
    const recorded = recordingSql({ insertedResponse: false });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).resolves.toBeUndefined();
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_response_evidence')
      )
    ).toBe(false);
  });

  it('rejects partial replay without repair', async () => {
    const recorded = recordingSql({
      insertedResponse: false,
      responseEvidenceRows: responseEvidenceRows().slice(0, 1)
    });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).rejects.toMatchObject({ code: 'stored_record_conflict' });
    expect(
      recorded.calls.some((call) =>
        call.startsWith('insert into public_verification_response_evidence')
      )
    ).toBe(false);
  });

  it('returns undefined for a missing response without reading a parent', async () => {
    const recorded = recordingSql({ responseRows: [] });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.getPublicFindingResponse(response.id)
    ).resolves.toBeUndefined();
    expect(recorded.calls).toHaveLength(1);
  });

  it.each(invalidStoredCases)(
    'rejects stored %s without leaking row data',
    async (_case, row, rows) => {
      const recorded = recordingSql({
        responseRows: [row],
        responseEvidenceRows: rows
      });
      const repository = createPublicVerificationResponseRepository(
        recorded.sql
      );
      const error = await repository
        .getPublicFindingResponse(response.id)
        .catch((caught: unknown) => caught);
      expect(error).toMatchObject({
        code: 'stored_record_invalid',
        message: 'Stored public verification response is invalid.'
      });
      expect(error).not.toHaveProperty('cause');
    }
  );

  it('maps a missing or malformed parent on read to stored_record_invalid', async () => {
    for (const options of [
      { findingRows: [] },
      { findingRows: [{ ...findingRow(), evidence_count: 2 }] }
    ]) {
      const recorded = recordingSql(options);
      const repository = createPublicVerificationResponseRepository(
        recorded.sql
      );
      await expect(
        repository.getPublicFindingResponse(response.id)
      ).rejects.toMatchObject({ code: 'stored_record_invalid' });
    }
  });

  it.each(['save', 'read'] as const)(
    'collapses a forged exported SQL error on %s without leaking it',
    async (operation) => {
      const forged = new PublicVerificationResponseRepositoryError(
        'stored_record_conflict'
      );
      forged.message = 'forged-response-error-secret';
      const recorded = recordingSql({
        fail: (statement) => {
          const responseStatement = statement.includes(
            'public_verification_response'
          );
          return responseStatement ? forged : undefined;
        }
      });
      const repository = createPublicVerificationResponseRepository(
        recorded.sql
      );
      const error = await (
        operation === 'save'
          ? repository.savePublicFindingResponse(response)
          : repository.getPublicFindingResponse(response.id)
      ).catch((caught: unknown) => caught);
      expect(error).toMatchObject({ code: 'persistence_unavailable' });
      expect(String(error)).not.toContain('forged-response-error-secret');
      expect(error).not.toHaveProperty('cause');
    }
  );

  it('rejects an invalid requested ID before SQL', async () => {
    const recorded = recordingSql();
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.getPublicFindingResponse('invalid response')
    ).rejects.toMatchObject({ code: 'invalid_input' });
    expect(recorded.calls).toEqual([]);
  });

  it('rejects conflicting replay with the bounded conflict error', async () => {
    const recorded = recordingSql({
      insertedResponse: false,
      responseRows: [{ ...responseRow(), kind: 'acknowledgement' }]
    });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).rejects.toMatchObject({ code: 'stored_record_conflict' });
  });

  it('rejects a child collision and rolls the transaction classification to conflict', async () => {
    const recorded = recordingSql({ insertedEvidence: false });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await expect(
      repository.savePublicFindingResponse(response)
    ).rejects.toMatchObject({ code: 'stored_record_conflict' });
  });

  it('classifies parent read transport failure as persistence unavailable', async () => {
    const recorded = recordingSql({
      fail: (statement) =>
        statement.includes('from public_verification_finding')
          ? new Error('parent-read-secret')
          : undefined
    });
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    const error = await repository
      .getPublicFindingResponse(response.id)
      .catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'persistence_unavailable' });
    expect(String(error)).not.toContain('parent-read-secret');
    expect(error).not.toHaveProperty('cause');
  });

  it.each([
    [
      'parent evidence select during save',
      'parent-evidence-save-secret',
      'save',
      (statement: string) =>
        statement.includes('from public_verification_evidence')
    ],
    [
      'response evidence select during read',
      'response-evidence-read-secret',
      'read',
      (statement: string) =>
        statement.includes('from public_verification_response_evidence')
    ],
    [
      'response evidence reload during save',
      'response-evidence-save-secret',
      'save',
      (statement: string) =>
        statement.includes('from public_verification_response_evidence')
    ]
  ] as const)(
    'contains a %s transport failure',
    async (_case, secret, operation, shouldFail) => {
      const failure = new Error(secret);
      const recorded = recordingSql({
        fail: (statement) => (shouldFail(statement) ? failure : undefined)
      });
      const repository = createPublicVerificationResponseRepository(
        recorded.sql
      );
      const error = await (
        operation === 'save'
          ? repository.savePublicFindingResponse(response)
          : repository.getPublicFindingResponse(response.id)
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(PublicVerificationResponseRepositoryError);
      expect(error).not.toBe(failure);
      expect(error).toMatchObject({
        name: 'PublicVerificationResponseRepositoryError',
        code: 'persistence_unavailable',
        message: 'Public verification response persistence is unavailable.'
      });
      expect(String(error)).not.toContain(secret);
      expect(error).not.toHaveProperty('cause');
    }
  );

  it('does not retain caller-owned response references', async () => {
    const caller = {
      ...response,
      evidence: response.evidence.map((item) => ({ ...item }))
    };
    const recorded = recordingSql();
    const repository = createPublicVerificationResponseRepository(recorded.sql);
    await repository.savePublicFindingResponse(caller);
    caller.evidence.reverse();
    const firstEvidence = caller.evidence[0];
    expect(firstEvidence).toBeDefined();
    if (!firstEvidence) throw new Error('expected response evidence');
    firstEvidence.sourceRef = 'caller:mutated';
    await expect(
      repository.getPublicFindingResponse(response.id)
    ).resolves.toEqual(response);
  });
});
