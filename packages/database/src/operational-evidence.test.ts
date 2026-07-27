/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/only-throw-error, @typescript-eslint/prefer-promise-reject-errors, @typescript-eslint/require-await -- Test doubles preserve hostile values and inspect Vitest mock calls. */
import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import type postgres from 'postgres';
import {
  createBackupRestoreDrill,
  createNotificationEnvelope,
  createOperationalAuditBatch,
  createOperationalIncident,
  createOperationalSloObservation,
  operationalNotificationDeliveryResultSchema,
  type BackupRestoreDrillResult,
  type GateAOperationsConfiguration
} from '@project-dino/contracts';
import { SyntheticNotificationDeliveryAdapter } from '../../../apps/worker/src/synthetic-notification-adapter.js';
import {
  type BackupRestoreDrillPort,
  createGateAOperationsFactory,
  type OperationalAuditAppendPort,
  OperationalEvidenceReplayConflictError,
  PostgresOperationalEvidenceRepository
} from './operational-evidence.js';

const slo = createOperationalSloObservation({
  service: 'api',
  outcome: 'met',
  latencyBucket: 'under_1s',
  sampledAt: '2026-07-17T00:00:00.000Z'
});
const incident = createOperationalIncident({
  severity: 'high',
  state: 'resolved',
  openedAt: '2026-07-17T00:00:00.000Z',
  resolvedAt: '2026-07-17T00:05:00.000Z'
});
const drill = createBackupRestoreDrill({
  backupOutcome: 'passed',
  restoreOutcome: 'unavailable',
  verifiedAt: '2026-07-17T00:00:00.000Z'
});

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

const offsetSlo = (() => {
  const content = {
    service: 'api' as const,
    outcome: 'met' as const,
    latencyBucket: 'under_1s' as const,
    sampledAt: '2026-07-17T05:30:00.000+05:30'
  };
  const id = `slo:${sha256(content)}`;
  return { id, ...content, evidenceHash: sha256({ id, ...content }) };
})();

const offsetIncident = (() => {
  const content = {
    severity: 'high' as const,
    state: 'resolved' as const,
    openedAt: '2026-07-17T05:30:00.000+05:30',
    resolvedAt: '2026-07-17T05:35:00.000+05:30'
  };
  const id = `incident:${sha256(content)}`;
  return { id, ...content, evidenceHash: sha256({ id, ...content }) };
})();

const offsetDrill = (() => {
  const content = {
    backupOutcome: 'passed' as const,
    restoreOutcome: 'unavailable' as const,
    verifiedAt: '2026-07-17T05:30:00.000+05:30'
  };
  const id = `drill:${sha256(content)}`;
  return { id, ...content, evidenceHash: sha256({ id, ...content }) };
})();

type Rows = {
  slo?: readonly unknown[];
  incident?: readonly unknown[];
  drill?: readonly unknown[];
  audit?: readonly unknown[];
};

function rowFor(
  value: typeof slo | typeof incident | typeof drill
): Record<string, unknown> {
  if ('service' in value) {
    return {
      id: value.id,
      service: value.service,
      outcome: value.outcome,
      latency_bucket: value.latencyBucket,
      sampled_at: value.sampledAt,
      evidence_hash: value.evidenceHash
    };
  }
  if ('severity' in value) {
    return {
      id: value.id,
      severity: value.severity,
      state: value.state,
      opened_at: value.openedAt,
      resolved_at: value.resolvedAt,
      evidence_hash: value.evidenceHash
    };
  }
  return {
    id: value.id,
    backup_outcome: value.backupOutcome,
    restore_outcome: value.restoreOutcome,
    verified_at: value.verifiedAt,
    evidence_hash: value.evidenceHash
  };
}

function recordingSql(rows: Rows = {}) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  const transaction = (
    strings: TemplateStringsArray,
    ...interpolated: unknown[]
  ) => {
    const query = strings.join('?').replace(/\s+/g, ' ').trim();
    calls.push(query);
    values.push(interpolated);
    if (query.includes('insert into operational_slo_observation'))
      return Promise.resolve(rows.slo ? [] : [rowFor(slo)]);
    if (query.includes('insert into operational_incident'))
      return Promise.resolve(rows.incident ? [] : [rowFor(incident)]);
    if (query.includes('insert into backup_restore_drill'))
      return Promise.resolve(rows.drill ? [] : [rowFor(drill)]);
    if (query.includes('union all')) return Promise.resolve(rows.audit ?? []);
    if (query.includes('from operational_slo_observation'))
      return Promise.resolve(rows.slo ?? []);
    if (query.includes('from operational_incident'))
      return Promise.resolve(rows.incident ?? []);
    if (query.includes('from backup_restore_drill'))
      return Promise.resolve(rows.drill ?? []);
    return Promise.resolve([]);
  };
  const sql = Object.assign(transaction, {
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction)
  }) as unknown as postgres.Sql;
  return { calls, values, sql };
}

const operationsConfiguration: GateAOperationsConfiguration = {
  retentionPolicy: {
    policyReference: 'policy:gate-a-operations-v1',
    windowsDays: {
      slo: 30,
      incident: 365,
      backupRestore: 90,
      notification: 30
    }
  },
  auditChainOriginHash: 'b'.repeat(64),
  auditPageLimit: 25,
  dependencyTimeoutMs: 50,
  notificationMaxAttempts: 3,
  notificationRetryDelayMs: 10
};

function operationsFactoryInput() {
  return {
    configuration: operationsConfiguration,
    evidence: {
      readAuditPage: vi.fn(),
      storeIncident: vi.fn(),
      storeBackupRestoreDrill: vi.fn()
    },
    audit: { append: vi.fn() },
    backup: { run: vi.fn() },
    notifications: { deliver: vi.fn() },
    clock: vi.fn(() => new Date('2026-07-19T09:00:00.000Z')),
    delay: vi.fn(async () => undefined)
  };
}

describe('Gate A operations factory', () => {
  it('creates only a false-readiness operations factory', () => {
    const input = operationsFactoryInput();
    const factory = createGateAOperationsFactory(input);

    expect(factory.productionReady).toBe(false);
    expect(Object.isFrozen(factory)).toBe(true);
    expect(input.clock).not.toHaveBeenCalled();
    expect(input.delay).not.toHaveBeenCalled();
    expect(input.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(input.evidence.storeIncident).not.toHaveBeenCalled();
    expect(input.evidence.storeBackupRestoreDrill).not.toHaveBeenCalled();
    expect(input.audit.append).not.toHaveBeenCalled();
    expect(input.backup.run).not.toHaveBeenCalled();
    expect(input.notifications.deliver).not.toHaveBeenCalled();

    const statefulInput = operationsFactoryInput();
    const statefulEvidence = { ...statefulInput.evidence, state: new Map() };
    const statefulAudit = { ...statefulInput.audit, state: new Map() };
    const statefulBackup = { ...statefulInput.backup, state: new Map() };
    const statefulNotifications = {
      ...statefulInput.notifications,
      state: new Map()
    };
    const statefulFactory = createGateAOperationsFactory({
      ...statefulInput,
      evidence: statefulEvidence,
      audit: statefulAudit,
      backup: statefulBackup,
      notifications: statefulNotifications
    });
    expect(statefulFactory.productionReady).toBe(false);

    expect(factory.createRetentionProof()).toStrictEqual({
      policy: operationsConfiguration.retentionPolicy,
      evaluatedAt: '2026-07-19T09:00:00.000Z',
      policyHash:
        '1553a8d0f677eb26643d37fd043180a573c7a4f8c5dba631d5eb5105a8dfd627'
    });
    expect(input.clock).toHaveBeenCalledTimes(1);
    expect(input.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(input.evidence.storeIncident).not.toHaveBeenCalled();
    expect(input.evidence.storeBackupRestoreDrill).not.toHaveBeenCalled();

    const invalidClockInput = operationsFactoryInput();
    invalidClockInput.clock.mockReturnValue(new Date(Number.NaN));
    expect(() =>
      createGateAOperationsFactory(invalidClockInput).createRetentionProof()
    ).toThrow();
    expect(invalidClockInput.clock).toHaveBeenCalledTimes(1);
    expect(invalidClockInput.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(invalidClockInput.evidence.storeIncident).not.toHaveBeenCalled();
    expect(
      invalidClockInput.evidence.storeBackupRestoreDrill
    ).not.toHaveBeenCalled();

    const invalidInputs: unknown[] = [
      { ...input, configuration: undefined },
      {
        ...input,
        configuration: {
          ...operationsConfiguration,
          auditPageLimit: 0
        }
      },
      {
        ...input,
        configuration: {
          ...operationsConfiguration,
          dependencyTimeoutMs: 49
        }
      },
      {
        ...input,
        configuration: {
          ...operationsConfiguration,
          notificationMaxAttempts: 0
        }
      },
      {
        ...input,
        configuration: {
          ...operationsConfiguration,
          notificationRetryDelayMs: -1
        }
      },
      {
        ...input,
        configuration: {
          ...operationsConfiguration,
          retentionPolicy: {
            ...operationsConfiguration.retentionPolicy,
            policyReference: ''
          }
        }
      },
      { ...input, evidence: undefined },
      { ...input, evidence: { ...input.evidence, readAuditPage: true } },
      { ...input, evidence: { ...input.evidence, storeIncident: true } },
      {
        ...input,
        evidence: { ...input.evidence, storeBackupRestoreDrill: true }
      },
      { ...input, audit: undefined },
      { ...input, audit: { append: true } },
      { ...input, backup: undefined },
      { ...input, backup: { run: true } },
      { ...input, notifications: undefined },
      { ...input, notifications: { deliver: true } },
      { ...input, clock: true },
      { ...input, delay: true },
      { ...input, unexpected: true }
    ];

    for (const invalid of invalidInputs) {
      expect(() =>
        createGateAOperationsFactory(invalid as typeof input)
      ).toThrow();
    }
    expect(input.clock).toHaveBeenCalledTimes(1);
    expect(input.delay).not.toHaveBeenCalled();
    expect(input.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(input.evidence.storeIncident).not.toHaveBeenCalled();
    expect(input.evidence.storeBackupRestoreDrill).not.toHaveBeenCalled();
    expect(input.audit.append).not.toHaveBeenCalled();
    expect(input.backup.run).not.toHaveBeenCalled();
    expect(input.notifications.deliver).not.toHaveBeenCalled();
  });

  it('appends one hash-bound audit page or fails closed', async () => {
    const exportedAt = slo.sampledAt;
    const nextCursor = {
      kind: 'slo' as const,
      evidenceAt: slo.sampledAt,
      id: slo.id
    };
    const records = [{ kind: 'slo' as const, evidence: slo }];
    const batch = createOperationalAuditBatch({
      previousBatchHash: operationsConfiguration.auditChainOriginHash,
      exportedAt,
      records
    });
    const input = operationsFactoryInput();
    input.clock
      .mockReturnValueOnce(new Date('2026-07-19T09:00:00.000Z'))
      .mockReturnValueOnce(new Date('2026-07-19T09:00:01.000Z'));
    input.evidence.readAuditPage.mockResolvedValue({ records, nextCursor });
    input.audit.append.mockImplementation(async (appendInput) => {
      expect(appendInput).toStrictEqual({
        batch,
        idempotencyKey: batch.batchHash,
        signal: expect.any(AbortSignal)
      });
      return {
        batchHash: batch.batchHash,
        status: 'appended',
        appendedAt: exportedAt
      };
    });
    const factory = createGateAOperationsFactory(input);

    const first = await factory.exportAuditPage({ cursor: null });
    const replay = await factory.exportAuditPage({ cursor: null });

    expect(first).toStrictEqual({
      status: 'appended',
      batchHash: batch.batchHash,
      nextCursor
    });
    expect(replay).toStrictEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(input.evidence.readAuditPage).toHaveBeenCalledTimes(1);
    expect(input.evidence.readAuditPage).toHaveBeenNthCalledWith(1, {
      cursor: null,
      limit: operationsConfiguration.auditPageLimit
    });
    expect(input.audit.append).toHaveBeenCalledTimes(2);
    expect(input.clock).not.toHaveBeenCalled();

    vi.useFakeTimers();
    try {
      const statefulInput = operationsFactoryInput();
      statefulInput.evidence.readAuditPage.mockResolvedValue({
        records,
        nextCursor
      });
      const statefulAudit: OperationalAuditAppendPort & {
        appendCalls: number;
      } = {
        appendCalls: 0,
        async append(appendInput) {
          this.appendCalls += 1;
          return {
            batchHash: appendInput.batch.batchHash,
            status: 'appended',
            appendedAt: exportedAt
          };
        }
      };
      await expect(
        createGateAOperationsFactory({
          ...statefulInput,
          audit: statefulAudit
        }).exportAuditPage({ cursor: null })
      ).resolves.toMatchObject({ status: 'appended' });
      expect(statefulAudit.appendCalls).toBe(1);
      expect(vi.getTimerCount()).toBe(0);

      const rejectedInput = operationsFactoryInput();
      rejectedInput.evidence.readAuditPage.mockResolvedValue({
        records,
        nextCursor
      });
      rejectedInput.audit.append.mockRejectedValue('private rejection');
      await expect(
        createGateAOperationsFactory(rejectedInput).exportAuditPage({
          cursor: null
        })
      ).resolves.toStrictEqual({
        status: 'unavailable',
        batchHash: null,
        nextCursor: null
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }

    const emptyInput = operationsFactoryInput();
    emptyInput.evidence.readAuditPage.mockResolvedValue({
      records: [],
      nextCursor: null
    });
    await expect(
      createGateAOperationsFactory(emptyInput).exportAuditPage({ cursor: null })
    ).resolves.toStrictEqual({
      status: 'empty',
      batchHash: null,
      nextCursor: null
    });
    expect(emptyInput.audit.append).not.toHaveBeenCalled();
    expect(emptyInput.clock).not.toHaveBeenCalled();

    const invalidInput = operationsFactoryInput();
    const invalidFactory = createGateAOperationsFactory(invalidInput) as {
      exportAuditPage(input: unknown): Promise<unknown>;
    };
    for (const value of [
      { cursor: 'invalid' },
      { cursor: null, previousBatchHash: 'invalid' },
      { cursor: null, privateDetail: true }
    ]) {
      await expect(invalidFactory.exportAuditPage(value)).rejects.toThrow();
    }
    expect(invalidInput.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(invalidInput.audit.append).not.toHaveBeenCalled();
    expect(invalidInput.clock).not.toHaveBeenCalled();

    const unavailable = Object.freeze({
      status: 'unavailable' as const,
      batchHash: null,
      nextCursor: null
    });
    const failureCases: readonly unknown[] = [
      {
        batchHash: batch.batchHash,
        status: 'appended',
        appendedAt: exportedAt,
        providerDetail: 'private'
      },
      {
        batchHash: 'f'.repeat(64),
        status: 'appended',
        appendedAt: exportedAt
      },
      { status: 'appended' },
      { credential: 'secret', providerUrl: 'https://provider.invalid' }
    ];
    for (const dependencyValue of failureCases) {
      const failedInput = operationsFactoryInput();
      failedInput.evidence.readAuditPage.mockResolvedValue({
        records,
        nextCursor
      });
      failedInput.audit.append.mockResolvedValue(dependencyValue);
      await expect(
        createGateAOperationsFactory(failedInput).exportAuditPage({
          cursor: null
        })
      ).resolves.toStrictEqual(unavailable);
    }

    for (const dependencyFailure of [
      () => {
        throw {
          credential: 'secret',
          providerUrl: 'https://provider.invalid'
        };
      },
      () => Promise.reject('private dependency failure')
    ]) {
      const failedInput = operationsFactoryInput();
      failedInput.evidence.readAuditPage.mockResolvedValue({
        records,
        nextCursor
      });
      failedInput.audit.append.mockImplementation(dependencyFailure);
      await expect(
        createGateAOperationsFactory(failedInput).exportAuditPage({
          cursor: null
        })
      ).resolves.toStrictEqual(unavailable);
    }

    const malformedPageInput = operationsFactoryInput();
    malformedPageInput.evidence.readAuditPage.mockResolvedValue({
      records,
      nextCursor,
      privateDetail: 'no'
    });
    await expect(
      createGateAOperationsFactory(malformedPageInput).exportAuditPage({
        cursor: null
      })
    ).resolves.toStrictEqual(unavailable);
    expect(malformedPageInput.audit.append).not.toHaveBeenCalled();
    expect(malformedPageInput.clock).not.toHaveBeenCalled();

    vi.useFakeTimers();
    try {
      let settleLate: ((value: unknown) => void) | undefined;
      const timeoutInput = operationsFactoryInput();
      timeoutInput.evidence.readAuditPage.mockResolvedValue({
        records,
        nextCursor
      });
      timeoutInput.audit.append.mockImplementation(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((resolve) => {
            settleLate = resolve;
            expect(signal.aborted).toBe(false);
          })
      );
      const timed = createGateAOperationsFactory(timeoutInput).exportAuditPage({
        cursor: null
      });
      await vi.advanceTimersByTimeAsync(
        operationsConfiguration.dependencyTimeoutMs
      );
      await expect(timed).resolves.toStrictEqual(unavailable);
      const appendSignal = timeoutInput.audit.append.mock.calls[0]![0].signal;
      expect(appendSignal.aborted).toBe(true);
      settleLate?.({
        batchHash: batch.batchHash,
        status: 'appended',
        appendedAt: exportedAt
      });
      await vi.runAllTimersAsync();
      expect(timeoutInput.audit.append).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('owns audit chain continuity and exact receipt replay', async () => {
    const laterIncident = createOperationalIncident({
      severity: 'critical',
      state: 'open',
      openedAt: '2026-07-17T00:01:00.000Z'
    });
    const firstRecords = [{ kind: 'slo' as const, evidence: slo }];
    const firstCursor = {
      kind: 'slo' as const,
      evidenceAt: slo.sampledAt,
      id: slo.id
    };
    const secondRecords = [
      { kind: 'incident' as const, evidence: laterIncident }
    ];
    const secondCursor = {
      kind: 'incident' as const,
      evidenceAt: laterIncident.openedAt,
      id: laterIncident.id
    };
    const expectedFirstBatch = createOperationalAuditBatch({
      previousBatchHash: operationsConfiguration.auditChainOriginHash,
      exportedAt: slo.sampledAt,
      records: firstRecords
    });
    const expectedSecondBatch = createOperationalAuditBatch({
      previousBatchHash: expectedFirstBatch.batchHash,
      exportedAt: laterIncident.openedAt,
      records: secondRecords
    });
    const input = operationsFactoryInput();
    input.evidence.readAuditPage.mockImplementation(async ({ cursor }) =>
      cursor === null
        ? { records: firstRecords, nextCursor: firstCursor }
        : { records: secondRecords, nextCursor: secondCursor }
    );
    input.audit.append.mockImplementation(async ({ batch }) => ({
      batchHash: batch.batchHash,
      status: 'appended',
      appendedAt:
        batch.batchHash === expectedFirstBatch.batchHash
          ? '2026-07-19T09:00:00.000Z'
          : '2026-07-19T09:01:00.000Z'
    }));
    const factory = createGateAOperationsFactory(input);

    const first = await factory.exportAuditPage({ cursor: null });
    const firstReplay = await factory.exportAuditPage({ cursor: null });
    const second = await factory.exportAuditPage({ cursor: firstCursor });
    const secondReplay = await factory.exportAuditPage({ cursor: firstCursor });

    expect(firstReplay).toStrictEqual(first);
    expect(secondReplay).toStrictEqual(second);
    expect(input.evidence.readAuditPage).toHaveBeenCalledTimes(2);
    expect(input.audit.append.mock.calls.map(([call]) => call.batch)).toEqual([
      expectedFirstBatch,
      expectedFirstBatch,
      expectedSecondBatch,
      expectedSecondBatch
    ]);
    expect(
      input.audit.append.mock.calls.map(([call]) => call.idempotencyKey)
    ).toEqual([
      expectedFirstBatch.batchHash,
      expectedFirstBatch.batchHash,
      expectedSecondBatch.batchHash,
      expectedSecondBatch.batchHash
    ]);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(first.nextCursor)).toBe(true);
    expect(Reflect.set(first.nextCursor!, 'id', 'slo:forged')).toBe(false);

    await expect(factory.exportAuditPage({ cursor: null })).resolves.toEqual({
      status: 'unavailable',
      batchHash: null,
      nextCursor: null
    });
    expect(input.evidence.readAuditPage).toHaveBeenCalledTimes(2);
    expect(input.audit.append).toHaveBeenCalledTimes(4);

    const receiptMismatchInput = operationsFactoryInput();
    receiptMismatchInput.evidence.readAuditPage.mockResolvedValue({
      records: firstRecords,
      nextCursor: firstCursor
    });
    receiptMismatchInput.audit.append
      .mockResolvedValueOnce({
        batchHash: expectedFirstBatch.batchHash,
        status: 'appended',
        appendedAt: '2026-07-19T09:00:00.000Z'
      })
      .mockResolvedValueOnce({
        batchHash: expectedFirstBatch.batchHash,
        status: 'appended',
        appendedAt: '2026-07-19T09:00:01.000Z'
      });
    const receiptMismatchFactory =
      createGateAOperationsFactory(receiptMismatchInput);
    await expect(
      receiptMismatchFactory.exportAuditPage({ cursor: null })
    ).resolves.toMatchObject({ status: 'appended' });
    await expect(
      receiptMismatchFactory.exportAuditPage({ cursor: null })
    ).resolves.toEqual({
      status: 'unavailable',
      batchHash: null,
      nextCursor: null
    });
  });

  it('rejects unsorted and duplicate audit pages before append', async () => {
    const laterIncident = createOperationalIncident({
      severity: 'critical',
      state: 'open',
      openedAt: '2026-07-17T00:01:00.000Z'
    });
    const laterRecord = {
      kind: 'incident' as const,
      evidence: laterIncident
    };
    const earlierRecord = { kind: 'slo' as const, evidence: slo };
    const cases = [
      {
        records: [laterRecord, earlierRecord],
        nextCursor: {
          kind: earlierRecord.kind,
          evidenceAt: slo.sampledAt,
          id: slo.id
        }
      },
      {
        records: [earlierRecord, earlierRecord],
        nextCursor: {
          kind: earlierRecord.kind,
          evidenceAt: slo.sampledAt,
          id: slo.id
        }
      }
    ];

    for (const page of cases) {
      const input = operationsFactoryInput();
      input.evidence.readAuditPage.mockResolvedValue(page);
      await expect(
        createGateAOperationsFactory(input).exportAuditPage({ cursor: null })
      ).resolves.toEqual({
        status: 'unavailable',
        batchHash: null,
        nextCursor: null
      });
      expect(input.audit.append).not.toHaveBeenCalled();
    }
  });

  it('serializes concurrent exact audit replay', async () => {
    const records = [{ kind: 'slo' as const, evidence: slo }];
    const nextCursor = {
      kind: 'slo' as const,
      evidenceAt: slo.sampledAt,
      id: slo.id
    };
    const input = operationsFactoryInput();
    input.evidence.readAuditPage.mockResolvedValue({ records, nextCursor });
    input.audit.append.mockImplementation(async ({ batch }) => ({
      batchHash: batch.batchHash,
      status: 'appended',
      appendedAt: '2026-07-19T09:00:00.000Z'
    }));
    const factory = createGateAOperationsFactory(input);

    const [first, replay] = await Promise.all([
      factory.exportAuditPage({ cursor: null }),
      factory.exportAuditPage({ cursor: null })
    ]);

    expect(replay).toStrictEqual(first);
    expect(input.evidence.readAuditPage).toHaveBeenCalledTimes(1);
    expect(input.audit.append).toHaveBeenCalledTimes(2);
    expect(input.audit.append.mock.calls[1]![0].batch).toBe(
      input.audit.append.mock.calls[0]![0].batch
    );
  });

  it('records only verified bounded backup restore results', async () => {
    const request = {
      drillReference: 'drill-run:gate-a-001',
      rpoObjectiveSeconds: 900,
      rtoObjectiveSeconds: 1800,
      deadline: '2026-07-19T10:00:00.000Z'
    };
    const verifiedAt = '2026-07-19T09:30:00.000Z';
    const passed = {
      drillReference: request.drillReference,
      backupOutcome: 'passed' as const,
      restoreOutcome: 'passed' as const,
      integrityOutcome: 'passed' as const,
      achievedRpoSeconds: 600,
      achievedRtoSeconds: 1200,
      verifiedAt
    };
    const coarsePassed = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'passed',
      verifiedAt
    });
    const input = operationsFactoryInput();
    input.backup.run.mockImplementation(async (runInput) => {
      expect(runInput).toStrictEqual({
        request,
        signal: expect.any(AbortSignal)
      });
      return passed;
    });
    input.evidence.storeBackupRestoreDrill.mockImplementation(async (value) => {
      expect(value).toStrictEqual(coarsePassed);
      expect(value).not.toHaveProperty('achievedRpoSeconds');
      expect(value).not.toHaveProperty('achievedRtoSeconds');
      expect(value).not.toHaveProperty('integrityOutcome');
      return value;
    });

    const result =
      await createGateAOperationsFactory(input).runBackupRestoreDrill(request);

    expect(result).toStrictEqual(passed);
    expect(Object.isFrozen(result)).toBe(true);
    expect(input.backup.run).toHaveBeenCalledTimes(1);
    expect(input.evidence.storeBackupRestoreDrill).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      const statefulInput = operationsFactoryInput();
      statefulInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      const statefulBackup: BackupRestoreDrillPort & { runCalls: number } = {
        runCalls: 0,
        async run() {
          this.runCalls += 1;
          return passed;
        }
      };
      await expect(
        createGateAOperationsFactory({
          ...statefulInput,
          backup: statefulBackup
        }).runBackupRestoreDrill(request)
      ).resolves.toStrictEqual(passed);
      expect(statefulBackup.runCalls).toBe(1);
      expect(vi.getTimerCount()).toBe(0);

      const mutationResults: boolean[] = [];
      let capturedRequest: typeof request | undefined;
      const hostileInput = operationsFactoryInput();
      hostileInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      const hostileBackup: BackupRestoreDrillPort & { runCalls: number } = {
        runCalls: 0,
        async run({ request: dependencyRequest }) {
          this.runCalls += 1;
          capturedRequest = dependencyRequest;
          expect(Object.isFrozen(dependencyRequest)).toBe(true);
          mutationResults.push(
            Reflect.set(
              dependencyRequest,
              'drillReference',
              'drill-run:attacker'
            ),
            Reflect.set(dependencyRequest, 'rpoObjectiveSeconds', 9_999),
            Reflect.set(dependencyRequest, 'rtoObjectiveSeconds', 9_999),
            Reflect.set(
              dependencyRequest,
              'deadline',
              '2026-07-19T11:00:00.000Z'
            )
          );
          queueMicrotask(() => {
            mutationResults.push(
              Reflect.set(dependencyRequest, 'rpoObjectiveSeconds', 99_999),
              Reflect.set(dependencyRequest, 'rtoObjectiveSeconds', 99_999)
            );
          });
          setTimeout(() => {
            mutationResults.push(
              Reflect.set(
                dependencyRequest,
                'deadline',
                '2026-07-20T00:00:00.000Z'
              )
            );
          }, 1);
          return {
            ...passed,
            drillReference: dependencyRequest.drillReference,
            achievedRpoSeconds: request.rpoObjectiveSeconds + 1,
            achievedRtoSeconds: request.rtoObjectiveSeconds + 1,
            verifiedAt: '2026-07-19T10:00:00.001Z'
          };
        }
      };
      const hostileResult = await createGateAOperationsFactory({
        ...hostileInput,
        backup: hostileBackup
      }).runBackupRestoreDrill(request);
      expect(hostileResult).toStrictEqual({
        ...passed,
        backupOutcome: 'failed',
        restoreOutcome: 'failed',
        integrityOutcome: 'failed',
        achievedRpoSeconds: request.rpoObjectiveSeconds + 1,
        achievedRtoSeconds: request.rtoObjectiveSeconds + 1,
        verifiedAt: '2026-07-19T10:00:00.001Z'
      });
      expect(hostileBackup.runCalls).toBe(1);
      await vi.runAllTimersAsync();
      expect(mutationResults).toStrictEqual([
        false,
        false,
        false,
        false,
        false,
        false,
        false
      ]);
      expect(capturedRequest).toStrictEqual(request);
      expect(vi.getTimerCount()).toBe(0);

      const rejectedInput = operationsFactoryInput();
      rejectedInput.backup.run.mockRejectedValue('private rejection');
      rejectedInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      await expect(
        createGateAOperationsFactory(rejectedInput).runBackupRestoreDrill(
          request
        )
      ).resolves.toMatchObject({
        backupOutcome: 'unavailable',
        restoreOutcome: 'unavailable',
        integrityOutcome: 'unavailable'
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }

    const invalidInput = operationsFactoryInput();
    const invalidFactory = createGateAOperationsFactory(invalidInput) as {
      runBackupRestoreDrill(input: unknown): Promise<unknown>;
    };
    for (const invalidRequest of [
      { ...request, drillReference: '' },
      { ...request, rpoObjectiveSeconds: -1 },
      { ...request, deadline: '2026-07-19T15:00:00.000+05:00' },
      { ...request, privateDetail: true }
    ]) {
      await expect(
        invalidFactory.runBackupRestoreDrill(invalidRequest)
      ).rejects.toThrow();
    }
    expect(invalidInput.clock).not.toHaveBeenCalled();
    expect(invalidInput.backup.run).not.toHaveBeenCalled();
    expect(
      invalidInput.evidence.storeBackupRestoreDrill
    ).not.toHaveBeenCalled();

    const unavailableAtClock = {
      drillReference: request.drillReference,
      backupOutcome: 'unavailable' as const,
      restoreOutcome: 'unavailable' as const,
      integrityOutcome: 'unavailable' as const,
      achievedRpoSeconds: null,
      achievedRtoSeconds: null,
      verifiedAt: '2026-07-19T09:00:00.000Z'
    };
    const cases: readonly Readonly<{
      dependency: unknown;
      expected: BackupRestoreDrillResult;
    }>[] = [
      {
        dependency: {
          ...passed,
          privateDetail: { credential: 'secret' }
        },
        expected: unavailableAtClock
      },
      {
        dependency: { ...passed, drillReference: 'drill-run:other' },
        expected: unavailableAtClock
      },
      {
        dependency: { status: 'passed', providerUrl: 'private' },
        expected: unavailableAtClock
      },
      {
        dependency: {
          ...passed,
          achievedRpoSeconds: request.rpoObjectiveSeconds + 1
        },
        expected: {
          ...passed,
          backupOutcome: 'failed',
          restoreOutcome: 'failed',
          integrityOutcome: 'failed',
          achievedRpoSeconds: request.rpoObjectiveSeconds + 1
        }
      },
      {
        dependency: {
          ...passed,
          achievedRtoSeconds: request.rtoObjectiveSeconds + 1
        },
        expected: {
          ...passed,
          backupOutcome: 'failed',
          restoreOutcome: 'failed',
          integrityOutcome: 'failed',
          achievedRtoSeconds: request.rtoObjectiveSeconds + 1
        }
      },
      {
        dependency: { ...passed, verifiedAt: '2026-07-19T10:00:00.001Z' },
        expected: {
          ...passed,
          backupOutcome: 'failed',
          restoreOutcome: 'failed',
          integrityOutcome: 'failed',
          verifiedAt: '2026-07-19T10:00:00.001Z'
        }
      },
      {
        dependency: {
          ...passed,
          backupOutcome: 'unavailable',
          restoreOutcome: 'unavailable',
          integrityOutcome: 'unavailable',
          achievedRpoSeconds: null,
          achievedRtoSeconds: null
        },
        expected: {
          ...passed,
          backupOutcome: 'unavailable',
          restoreOutcome: 'unavailable',
          integrityOutcome: 'unavailable',
          achievedRpoSeconds: null,
          achievedRtoSeconds: null
        }
      }
    ];
    for (const testCase of cases) {
      const caseInput = operationsFactoryInput();
      caseInput.backup.run.mockResolvedValue(testCase.dependency);
      caseInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      const caseResult =
        await createGateAOperationsFactory(caseInput).runBackupRestoreDrill(
          request
        );
      expect(caseResult).toStrictEqual(testCase.expected);
      expect(Object.isFrozen(caseResult)).toBe(true);
      expect(caseInput.backup.run).toHaveBeenCalledTimes(1);
      expect(caseInput.evidence.storeBackupRestoreDrill).toHaveBeenCalledTimes(
        1
      );
      const stored =
        caseInput.evidence.storeBackupRestoreDrill.mock.calls[0]![0];
      expect(stored).not.toHaveProperty('achievedRpoSeconds');
      expect(stored).not.toHaveProperty('achievedRtoSeconds');
      expect(stored).not.toHaveProperty('integrityOutcome');
      expect(JSON.stringify(caseResult)).not.toMatch(
        /credential|provider|private/i
      );
    }

    for (const failure of [
      () => {
        throw { credential: 'secret', providerUrl: 'private' };
      },
      () => Promise.reject('private dependency failure')
    ]) {
      const failedInput = operationsFactoryInput();
      failedInput.backup.run.mockImplementation(failure);
      failedInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      await expect(
        createGateAOperationsFactory(failedInput).runBackupRestoreDrill(request)
      ).resolves.toStrictEqual(unavailableAtClock);
      expect(
        failedInput.evidence.storeBackupRestoreDrill
      ).toHaveBeenCalledTimes(1);
    }

    const persistenceFailure = operationsFactoryInput();
    persistenceFailure.backup.run.mockResolvedValue(passed);
    persistenceFailure.evidence.storeBackupRestoreDrill.mockRejectedValue({
      credential: 'secret',
      backupContents: 'private'
    });
    await expect(
      createGateAOperationsFactory(persistenceFailure).runBackupRestoreDrill(
        request
      )
    ).resolves.toStrictEqual(unavailableAtClock);

    vi.useFakeTimers();
    try {
      let settleLate: ((value: unknown) => void) | undefined;
      const timeoutInput = operationsFactoryInput();
      timeoutInput.backup.run.mockImplementation(
        ({ signal }: { signal: AbortSignal }) =>
          new Promise((resolve) => {
            settleLate = resolve;
            expect(signal.aborted).toBe(false);
          })
      );
      timeoutInput.evidence.storeBackupRestoreDrill.mockImplementation(
        async (value) => value
      );
      const timed =
        createGateAOperationsFactory(timeoutInput).runBackupRestoreDrill(
          request
        );
      await vi.advanceTimersByTimeAsync(
        operationsConfiguration.dependencyTimeoutMs
      );
      await expect(timed).resolves.toStrictEqual(unavailableAtClock);
      const signal = timeoutInput.backup.run.mock.calls[0]![0].signal;
      expect(signal.aborted).toBe(true);
      settleLate?.(passed);
      await vi.runAllTimersAsync();
      expect(timeoutInput.backup.run).toHaveBeenCalledTimes(1);
      expect(
        timeoutInput.evidence.storeBackupRestoreDrill
      ).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('delegates notification delivery and rejects synthetic receipts', async () => {
    const attemptedAt = '2026-07-19T09:00:00.000Z';
    const envelope = createNotificationEnvelope({
      alert: {
        id: 'alert:code:gate-a-operations',
        networkId: 'network:synthetic',
        assetId: 'asset:synthetic',
        type: 'code',
        severity: 'critical',
        status: 'open',
        evidenceEventId: 'event:gate-a-operations',
        openedAt: '2026-07-19T08:55:00.000Z'
      },
      enqueuedAt: '2026-07-19T08:56:00.000Z'
    });
    const input = operationsFactoryInput();
    input.notifications.deliver.mockImplementation(async (deliveryInput) => {
      expect(deliveryInput).toStrictEqual({
        envelope,
        idempotencyKey: envelope.id,
        signal: expect.any(AbortSignal)
      });
      return {
        notificationId: envelope.id,
        status: 'delivered',
        attemptedAt
      };
    });

    await expect(
      createGateAOperationsFactory(input).deliverNotification(envelope)
    ).resolves.toStrictEqual({
      notificationId: envelope.id,
      status: 'delivered',
      attemptedAt
    });
    expect(input.notifications.deliver).toHaveBeenCalledTimes(1);
    expect(input.clock).toHaveBeenCalledTimes(1);
    expect(input.delay).not.toHaveBeenCalled();
    expect(input.evidence.storeIncident).not.toHaveBeenCalled();
    expect(input.evidence.readAuditPage).not.toHaveBeenCalled();
    expect(input.evidence.storeBackupRestoreDrill).not.toHaveBeenCalled();
    expect(input.audit.append).not.toHaveBeenCalled();
    expect(input.backup.run).not.toHaveBeenCalled();

    const invalidInput = operationsFactoryInput();
    await expect(
      (
        createGateAOperationsFactory(invalidInput) as {
          deliverNotification(input: unknown): Promise<unknown>;
        }
      ).deliverNotification({ ...envelope, privateRecipient: 'no' })
    ).rejects.toThrow();
    expect(invalidInput.clock).not.toHaveBeenCalled();
    expect(invalidInput.notifications.deliver).not.toHaveBeenCalled();
    expect(invalidInput.evidence.storeIncident).not.toHaveBeenCalled();

    const synthetic = new SyntheticNotificationDeliveryAdapter({
      clock: () => new Date(attemptedAt)
    });
    const syntheticReceipt = await synthetic.deliver(envelope);
    expect(syntheticReceipt).toStrictEqual({
      notificationId: envelope.id,
      status: 'delivered',
      deliveredAt: attemptedAt
    });
    expect(
      operationalNotificationDeliveryResultSchema.safeParse(syntheticReceipt)
        .success
    ).toBe(false);
    expect(syntheticReceipt).not.toHaveProperty('attemptedAt');
  });
});

describe('operational evidence persistence', () => {
  it('reads one deterministic bounded audit page', async () => {
    const auditRows = [
      {
        kind: 'backup_restore',
        evidence_at: new Date(drill.verifiedAt),
        id: drill.id,
        evidence: drill
      },
      {
        kind: 'incident',
        evidence_at: incident.openedAt,
        id: incident.id,
        evidence: incident
      },
      {
        kind: 'slo',
        evidence_at: slo.sampledAt,
        id: slo.id,
        evidence: slo
      }
    ];
    const recorded = recordingSql({ audit: auditRows });
    const repository = new PostgresOperationalEvidenceRepository(recorded.sql);

    const page = await repository.readAuditPage({ cursor: null, limit: 3 });
    expect(page).toEqual({
      records: [
        { kind: 'backup_restore', evidence: drill },
        { kind: 'incident', evidence: incident },
        { kind: 'slo', evidence: slo }
      ],
      nextCursor: {
        kind: 'slo',
        evidenceAt: slo.sampledAt,
        id: slo.id
      }
    });
    expect(Object.isFrozen(page)).toBe(true);
    expect(Object.isFrozen(page.records)).toBe(true);
    expect(Object.isFrozen(page.nextCursor)).toBe(true);
    expect(recorded.calls).toHaveLength(1);
    expect(recorded.calls[0]).toContain('union all');
    expect(recorded.calls[0]).toContain('order by evidence_at, kind, id');
    expect(recorded.calls[0]).toContain('limit');
    expect(recorded.calls[0]).not.toMatch(/select\s+\*/i);
    expect(recorded.calls[0]).not.toMatch(
      /private|payload|recipient|url|raw[_ -]?error/i
    );
    expect(recorded.values[0]).toContain(3);
  });

  it('normalizes PostgreSQL JSON audit timestamps before strict projection', async () => {
    const postgresTimestamp = (value: string) =>
      value.replace('.000Z', '+00:00');
    const auditRows = [
      {
        kind: 'backup_restore',
        evidence_at: new Date(drill.verifiedAt),
        id: drill.id,
        evidence: {
          ...drill,
          verifiedAt: postgresTimestamp(drill.verifiedAt)
        }
      },
      {
        kind: 'incident',
        evidence_at: new Date(incident.openedAt),
        id: incident.id,
        evidence: {
          ...incident,
          openedAt: postgresTimestamp(incident.openedAt),
          resolvedAt: postgresTimestamp(incident.resolvedAt!)
        }
      },
      {
        kind: 'slo',
        evidence_at: new Date(slo.sampledAt),
        id: slo.id,
        evidence: {
          ...slo,
          sampledAt: postgresTimestamp(slo.sampledAt)
        }
      }
    ];
    const recorded = recordingSql({ audit: auditRows });
    const repository = new PostgresOperationalEvidenceRepository(recorded.sql);

    await expect(
      repository.readAuditPage({ cursor: null, limit: 3 })
    ).resolves.toEqual({
      records: [
        { kind: 'backup_restore', evidence: drill },
        { kind: 'incident', evidence: incident },
        { kind: 'slo', evidence: slo }
      ],
      nextCursor: {
        kind: 'slo',
        evidenceAt: slo.sampledAt,
        id: slo.id
      }
    });
  });

  it('binds a validated exclusive audit cursor tuple', async () => {
    const cursor = {
      kind: 'incident' as const,
      evidenceAt: incident.openedAt,
      id: incident.id
    };
    const recorded = recordingSql({ audit: [] });
    const repository = new PostgresOperationalEvidenceRepository(recorded.sql);

    await repository.readAuditPage({ cursor, limit: 2 });

    expect(recorded.calls[0]).toContain(
      'or (evidence_at, kind, id) > ( ?::timestamptz, ?::text, ?::text )'
    );
    expect(recorded.values[0]).toEqual([
      cursor.evidenceAt,
      cursor.evidenceAt,
      cursor.kind,
      cursor.id,
      2
    ]);
  });

  it('rejects invalid audit pagination before SQL', async () => {
    const invalidInputs = [
      { cursor: 'not-a-cursor', limit: 1 },
      {
        cursor: {
          kind: 'slo',
          evidenceAt: slo.sampledAt,
          id: slo.id,
          privateDetail: 'no'
        },
        limit: 1
      },
      {
        cursor: {
          kind: 'slo',
          evidenceAt: '2026-07-17T05:30:00.000+05:30',
          id: slo.id
        },
        limit: 1
      },
      {
        cursor: {
          kind: 'slo',
          evidenceAt: slo.sampledAt,
          id: incident.id
        },
        limit: 1
      },
      {
        cursor: {
          kind: 'slo',
          evidenceAt: slo.sampledAt,
          id: `slo:${'a'.repeat(161)}`
        },
        limit: 1
      },
      { cursor: null, limit: 0 },
      { cursor: null, limit: 101 },
      { cursor: null, limit: 1.5 },
      { cursor: null, limit: Number.NaN },
      { cursor: null, limit: Number.POSITIVE_INFINITY }
    ];

    for (const input of invalidInputs) {
      const recorded = recordingSql();
      const repository = new PostgresOperationalEvidenceRepository(
        recorded.sql
      ) as unknown as {
        readAuditPage(input: unknown): Promise<unknown>;
      };
      await expect(repository.readAuditPage(input)).rejects.toThrow();
      expect(recorded.calls).toEqual([]);
    }

    for (const row of [
      {
        kind: 'slo',
        evidence_at: '2026-07-17T00:00:01.000Z',
        id: slo.id,
        evidence: slo
      },
      {
        kind: 'slo',
        evidence_at: slo.sampledAt,
        id: incident.id,
        evidence: slo
      }
    ]) {
      const recorded = recordingSql({ audit: [row] });
      const repository = new PostgresOperationalEvidenceRepository(
        recorded.sql
      );
      await expect(
        repository.readAuditPage({ cursor: null, limit: 1 })
      ).rejects.toThrow();
      expect(recorded.calls).toHaveLength(1);
    }

    const empty = recordingSql({ audit: [] });
    const repository = new PostgresOperationalEvidenceRepository(empty.sql);
    await expect(
      repository.readAuditPage({ cursor: null, limit: 1 })
    ).resolves.toEqual({ records: [], nextCursor: null });
  });

  it('uses the bounded replay-conflict error', () => {
    expect(new OperationalEvidenceReplayConflictError()).toMatchObject({
      name: 'OperationalEvidenceReplayConflictError',
      message: 'Operational evidence replay conflicts with persisted evidence.'
    });
  });

  it.each([
    ['SLO', 'storeSloObservation', slo, 'operational_slo_observation'],
    ['incident', 'storeIncident', incident, 'operational_incident'],
    ['drill', 'storeBackupRestoreDrill', drill, 'backup_restore_drill']
  ] as const)(
    'validates complete %s input before SQL and writes only allowlisted columns',
    async (_kind, method, value, table) => {
      const invalid = {
        ...value,
        privateDetail: { email: 'operator@example.test' }
      };
      const invalidSql = recordingSql();
      const invalidRepository = new PostgresOperationalEvidenceRepository(
        invalidSql.sql
      );
      const invalidStore = invalidRepository as unknown as Record<
        string,
        (input: unknown) => Promise<unknown>
      >;
      await expect(invalidStore[method]!(invalid)).rejects.toThrow(
        /unrecognized key/i
      );
      expect(invalidSql.calls).toEqual([]);

      const recorded = recordingSql();
      const repository = new PostgresOperationalEvidenceRepository(
        recorded.sql
      );
      const store = repository as unknown as Record<
        string,
        (input: unknown) => Promise<unknown>
      >;
      await expect(store[method]!(value)).resolves.toEqual(value);
      expect(recorded.calls).toHaveLength(1);
      expect(recorded.calls[0]).toContain(`insert into ${table}`);
      expect(recorded.calls[0]).toContain('on conflict (id) do nothing');
      expect(recorded.calls[0]).not.toMatch(/private|payload|json/i);
    }
  );

  it.each([
    ['SLO', 'storeSloObservation', offsetSlo],
    ['incident', 'storeIncident', offsetIncident],
    ['drill', 'storeBackupRestoreDrill', offsetDrill]
  ] as const)(
    'rejects self-consistent offset-form %s evidence before SQL',
    async (_kind, method, value) => {
      const recorded = recordingSql();
      const repository = new PostgresOperationalEvidenceRepository(
        recorded.sql
      ) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
      await expect(repository[method]!(value)).rejects.toThrow(
        'Operational evidence timestamps must be canonical UTC.'
      );
      expect(recorded.calls).toEqual([]);
    }
  );

  it.each([
    [
      'SLO',
      'storeSloObservation',
      slo,
      { slo: [rowFor(slo)] },
      'operational_slo_observation'
    ],
    [
      'incident',
      'storeIncident',
      incident,
      { incident: [rowFor(incident)] },
      'operational_incident'
    ],
    [
      'drill',
      'storeBackupRestoreDrill',
      drill,
      { drill: [rowFor(drill)] },
      'backup_restore_drill'
    ]
  ] as const)(
    'returns the frozen retained %s on exact replay',
    async (_kind, method, value, rows, table) => {
      const recorded = recordingSql(rows);
      const repository = new PostgresOperationalEvidenceRepository(
        recorded.sql
      );
      const store = repository as unknown as Record<
        string,
        (input: unknown) => Promise<unknown>
      >;
      await expect(store[method]!(value)).resolves.toEqual(value);
      expect(recorded.calls).toHaveLength(2);
      expect(recorded.calls[0]).toContain('on conflict (id) do nothing');
      expect(recorded.calls[1]).toContain(`from ${table}`);
      await expect(store[method]!(value)).resolves.toEqual(value);
      expect(Object.isFrozen(await store[method]!(value))).toBe(true);
    }
  );

  it.each([
    [
      'SLO',
      'storeSloObservation',
      'findSloObservation',
      createOperationalSloObservation({
        service: 'api',
        outcome: 'met',
        latencyBucket: 'under_1s',
        sampledAt: '2026-07-17T05:30:00.000+05:30'
      }),
      { slo: [rowFor(slo)] }
    ],
    [
      'incident',
      'storeIncident',
      'findIncident',
      createOperationalIncident({
        severity: 'high',
        state: 'resolved',
        openedAt: '2026-07-17T05:30:00.000+05:30',
        resolvedAt: '2026-07-17T05:35:00.000+05:30'
      }),
      { incident: [rowFor(incident)] }
    ],
    [
      'drill',
      'storeBackupRestoreDrill',
      'findBackupRestoreDrill',
      createBackupRestoreDrill({
        backupOutcome: 'passed',
        restoreOutcome: 'unavailable',
        verifiedAt: '2026-07-17T05:30:00.000+05:30'
      }),
      { drill: [rowFor(drill)] }
    ]
  ] as const)(
    'stores, finds, and exactly replays canonical %s evidence from offset timestamps',
    async (_kind, storeMethod, findMethod, value, rows) => {
      const writer = recordingSql();
      const writerRepository = new PostgresOperationalEvidenceRepository(
        writer.sql
      ) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
      await expect(writerRepository[storeMethod]!(value)).resolves.toEqual(
        value
      );
      expect(writer.calls[0]).toContain('insert into');

      const reader = recordingSql(rows);
      const repository = new PostgresOperationalEvidenceRepository(
        reader.sql
      ) as unknown as Record<string, (input: unknown) => Promise<unknown>>;
      await expect(repository[findMethod]!(value.id)).resolves.toEqual(value);
      await expect(repository[storeMethod]!(value)).resolves.toEqual(value);
      expect(reader.calls).toHaveLength(3);
    }
  );

  it.each([
    ['unknown column', { ...rowFor(slo), private_detail: 'no' }],
    ['mismatched ID/hash', { ...rowFor(slo), evidence_hash: 'f'.repeat(64) }],
    ['malformed timestamp', { ...rowFor(slo), sampled_at: 'not-a-timestamp' }],
    [
      'private-shaped JSON',
      { ...rowFor(slo), sampled_at: { email: 'operator@example.test' } }
    ]
  ])('rejects persisted SLO data with %s', async (_reason, row) => {
    const repository = new PostgresOperationalEvidenceRepository(
      recordingSql({ slo: [row] }).sql
    );
    await expect(repository.findSloObservation(slo.id)).rejects.toThrow();
  });
});
