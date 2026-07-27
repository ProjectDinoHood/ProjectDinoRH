import { describe, expect, it } from 'vitest';
import {
  backupRestoreDrillSchema,
  backupRestoreDrillRequestSchema,
  backupRestoreDrillResultSchema,
  createBackupRestoreDrill,
  createOperationalAuditBatch,
  createOperationalIncident,
  createOperationalSloObservation,
  createRetentionPolicyProof,
  gateAOperationsConfigurationSchema,
  operationalNotificationDeliveryResultSchema,
  operationalAuditBatchSchema,
  operationalAuditAppendReceiptSchema,
  operationalAuditCursorSchema,
  operationalIncidentSchema,
  operationalSloObservationSchema
} from './operational-evidence.js';

describe('operational evidence contracts', () => {
  it('creates a bounded canonical audit batch', () => {
    const slo = createOperationalSloObservation({
      service: 'api',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: '2026-07-19T07:57:00.000Z'
    });
    const incident = createOperationalIncident({
      severity: 'high',
      state: 'open',
      openedAt: '2026-07-19T07:58:00.000Z'
    });
    const drill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'passed',
      verifiedAt: '2026-07-19T07:59:00.000Z'
    });
    const records = [
      { kind: 'backup_restore' as const, evidence: drill },
      { kind: 'slo' as const, evidence: slo },
      { kind: 'incident' as const, evidence: incident }
    ];

    const batch = createOperationalAuditBatch({
      previousBatchHash: null,
      exportedAt: '2026-07-19T08:00:00.000Z',
      records
    });
    const replay = createOperationalAuditBatch({
      previousBatchHash: null,
      exportedAt: '2026-07-19T08:00:00.000Z',
      records
    });
    const chained = createOperationalAuditBatch({
      previousBatchHash: 'a'.repeat(64),
      exportedAt: '2026-07-19T08:00:00.000Z',
      records
    });

    expect(batch).toMatchObject({
      schemaVersion: 1,
      previousBatchHash: null,
      exportedAt: '2026-07-19T08:00:00.000Z',
      records: [
        { kind: 'slo', evidence: slo },
        { kind: 'incident', evidence: incident },
        { kind: 'backup_restore', evidence: drill }
      ]
    });
    expect(batch.batchHash).toMatch(/^[a-f0-9]{64}$/);
    expect(replay.batchHash).toBe(batch.batchHash);
    expect(chained.batchHash).not.toBe(batch.batchHash);
    expect(Object.isFrozen(batch)).toBe(true);
    expect(Object.isFrozen(batch.records)).toBe(true);
  });

  it('orders audit ties by kind then ID and hashes every payload field', () => {
    const evidenceAt = '2026-07-19T07:57:00.000Z';
    const sloA = createOperationalSloObservation({
      service: 'api',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: evidenceAt
    });
    const sloB = createOperationalSloObservation({
      service: 'worker',
      outcome: 'missed',
      latencyBucket: 'over_5s',
      sampledAt: evidenceAt
    });
    const incident = createOperationalIncident({
      severity: 'high',
      state: 'open',
      openedAt: evidenceAt
    });
    const changedIncident = createOperationalIncident({
      severity: 'critical',
      state: 'open',
      openedAt: evidenceAt
    });
    const drill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'passed',
      verifiedAt: evidenceAt
    });
    const sortedSlos = [sloA, sloB].sort((left, right) =>
      left.id < right.id ? -1 : left.id > right.id ? 1 : 0
    );
    const batchInput = {
      previousBatchHash: null,
      exportedAt: '2026-07-19T08:00:00.000Z',
      records: [
        { kind: 'slo' as const, evidence: sortedSlos[1]! },
        { kind: 'incident' as const, evidence: incident },
        { kind: 'backup_restore' as const, evidence: drill },
        { kind: 'slo' as const, evidence: sortedSlos[0]! }
      ]
    };
    const batch = createOperationalAuditBatch(batchInput);

    expect(batch.records.map(({ kind }) => kind)).toEqual([
      'backup_restore',
      'incident',
      'slo',
      'slo'
    ]);
    expect(batch.records.slice(2).map(({ evidence }) => evidence.id)).toEqual(
      sortedSlos.map(({ id }) => id)
    );

    const changedExportTime = createOperationalAuditBatch({
      ...batchInput,
      exportedAt: '2026-07-19T08:01:00.000Z'
    });
    const changedRecord = createOperationalAuditBatch({
      ...batchInput,
      records: batchInput.records.map((record) =>
        record.kind === 'incident'
          ? { kind: 'incident' as const, evidence: changedIncident }
          : record
      )
    });
    expect(changedExportTime.batchHash).not.toBe(batch.batchHash);
    expect(changedRecord.batchHash).not.toBe(batch.batchHash);
  });

  it('rejects private or unbounded audit data', () => {
    const slo = createOperationalSloObservation({
      service: 'worker',
      outcome: 'met',
      latencyBucket: 'under_5s',
      sampledAt: '2026-07-19T07:57:00.000Z'
    });
    const drill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'passed',
      verifiedAt: '2026-07-19T07:59:00.000Z'
    });
    const validRecord = { kind: 'slo' as const, evidence: slo };
    const inputRecords = [
      { kind: 'backup_restore' as const, evidence: drill },
      validRecord
    ];
    const originalOrder = [...inputRecords];
    const validBatch = createOperationalAuditBatch({
      previousBatchHash: null,
      exportedAt: '2026-07-19T08:00:00.000Z',
      records: inputRecords
    });
    const validCursor = {
      kind: 'slo' as const,
      evidenceAt: slo.sampledAt,
      id: slo.id
    };

    expect(operationalAuditBatchSchema.parse(validBatch)).toEqual(validBatch);

    for (const record of [
      { ...validRecord, recipient: 'operator@example.test' },
      { ...validRecord, providerUrl: 'https://provider.invalid' }
    ]) {
      expect(() =>
        createOperationalAuditBatch({
          previousBatchHash: null,
          exportedAt: '2026-07-19T08:00:00.000Z',
          records: [record]
        })
      ).toThrow(/unrecognized key/i);
    }
    expect(() =>
      createOperationalAuditBatch({
        previousBatchHash: null,
        exportedAt: '2026-07-19T08:00:00.000Z',
        records: new Array(101).fill(validRecord)
      })
    ).toThrow();
    expect(() =>
      createOperationalAuditBatch({
        previousBatchHash: null,
        exportedAt: '2026-07-19T08:00:00.000Z',
        records: []
      })
    ).toThrow();
    expect(() =>
      operationalAuditBatchSchema.parse({
        ...validBatch,
        batchHash: '0'.repeat(64)
      })
    ).toThrow();
    expect(() =>
      operationalAuditCursorSchema.parse({
        ...validCursor,
        privateDetail: 'no'
      })
    ).toThrow(/unrecognized key/i);
    const receipt = {
      batchHash: validBatch.batchHash,
      status: 'appended' as const,
      appendedAt: '2026-07-19T08:01:00.000Z'
    };
    expect(operationalAuditAppendReceiptSchema.parse(receipt)).toEqual(receipt);
    for (const field of [
      'sinkName',
      'objectUrl',
      'requestId',
      'providerMessage'
    ]) {
      expect(() =>
        operationalAuditAppendReceiptSchema.parse({
          ...receipt,
          [field]: 'private'
        })
      ).toThrow(/unrecognized key/i);
    }
    expect(inputRecords).toEqual(originalOrder);
    expect(Object.isFrozen(validBatch.records[0])).toBe(true);
    expect(Object.isFrozen(validBatch.records[0]?.evidence)).toBe(true);
  });

  it('requires an explicit finite retention policy', () => {
    const retentionPolicy = {
      policyReference: 'policy:gate-a-operations-v1',
      windowsDays: {
        slo: 30,
        incident: 365,
        backupRestore: 90,
        notification: 30
      }
    };
    const proof = createRetentionPolicyProof({
      policy: retentionPolicy,
      evaluatedAt: '2026-07-19T08:00:00.000Z'
    });
    const laterProof = createRetentionPolicyProof({
      policy: retentionPolicy,
      evaluatedAt: '2026-07-19T08:01:00.000Z'
    });

    expect(proof).toMatchObject({
      policy: retentionPolicy,
      evaluatedAt: '2026-07-19T08:00:00.000Z'
    });
    expect(proof.policyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(laterProof.policyHash).toBe(proof.policyHash);
    expect(Object.isFrozen(proof)).toBe(true);
    expect(Object.isFrozen(proof.policy)).toBe(true);
    expect(Object.isFrozen(proof.policy.windowsDays)).toBe(true);

    const invalidPolicies: unknown[] = [
      {
        policyReference: retentionPolicy.policyReference,
        windowsDays: { slo: 30, incident: 365, backupRestore: 90 }
      },
      {
        ...retentionPolicy,
        windowsDays: { ...retentionPolicy.windowsDays, other: 7 }
      },
      { ...retentionPolicy, policyReference: '' },
      ...[0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1].map(
        (window) => ({
          ...retentionPolicy,
          windowsDays: { ...retentionPolicy.windowsDays, slo: window }
        })
      )
    ];

    for (const policy of invalidPolicies) {
      let clockAccessed = false;
      expect(() =>
        createRetentionPolicyProof({
          policy,
          get evaluatedAt() {
            clockAccessed = true;
            return '2026-07-19T08:00:00.000Z';
          }
        })
      ).toThrow();
      expect(clockAccessed).toBe(false);
    }
  });

  it('allows only bounded backup and notification results', () => {
    const request = {
      drillReference: 'drill-run:gate-a-001',
      rpoObjectiveSeconds: 900,
      rtoObjectiveSeconds: 1800,
      deadline: '2026-07-19T09:00:00.000Z'
    };
    const result = {
      drillReference: request.drillReference,
      backupOutcome: 'passed',
      restoreOutcome: 'passed',
      integrityOutcome: 'passed',
      achievedRpoSeconds: 600,
      achievedRtoSeconds: 1200,
      verifiedAt: '2026-07-19T08:30:00.000Z'
    };
    const notificationResult = {
      notificationId: 'notification:' + 'a'.repeat(64),
      status: 'retryable_failure',
      attemptedAt: '2026-07-19T08:31:00.000Z'
    };
    const retentionPolicy = {
      policyReference: 'policy:gate-a-operations-v1',
      windowsDays: {
        slo: 30,
        incident: 365,
        backupRestore: 90,
        notification: 30
      }
    };
    const configuration = {
      retentionPolicy,
      auditChainOriginHash: 'b'.repeat(64),
      auditPageLimit: 100,
      dependencyTimeoutMs: 5000,
      notificationMaxAttempts: 10,
      notificationRetryDelayMs: 60000
    };

    expect(backupRestoreDrillRequestSchema.parse(request)).toEqual(request);
    expect(backupRestoreDrillResultSchema.parse(result)).toEqual(result);
    expect(
      operationalNotificationDeliveryResultSchema.parse(notificationResult)
    ).toEqual(notificationResult);
    expect(gateAOperationsConfigurationSchema.parse(configuration)).toEqual(
      configuration
    );

    for (const reference of [
      'x'.repeat(161),
      'policy reference',
      'policy/reference',
      'policy\nreference'
    ]) {
      expect(() =>
        createRetentionPolicyProof({
          policy: { ...retentionPolicy, policyReference: reference },
          evaluatedAt: '2026-07-19T08:00:00.000Z'
        })
      ).toThrow();
      expect(() =>
        backupRestoreDrillRequestSchema.parse({
          ...request,
          drillReference: reference
        })
      ).toThrow();
      expect(() =>
        backupRestoreDrillResultSchema.parse({
          ...result,
          drillReference: reference
        })
      ).toThrow();
    }

    for (const [field, value] of [
      ['backupContent', 'private'],
      ['location', 'bucket/private'],
      ['command', 'restore --all'],
      ['recipient', 'operator@example.test'],
      ['provider', 'provider-name'],
      ['url', 'https://provider.invalid'],
      ['credential', 'private'],
      ['rawError', 'backend stack']
    ]) {
      expect(() =>
        backupRestoreDrillResultSchema.parse({
          ...result,
          [field as string]: value
        })
      ).toThrow(/unrecognized key/i);
      expect(() =>
        operationalNotificationDeliveryResultSchema.parse({
          ...notificationResult,
          [field as string]: value
        })
      ).toThrow(/unrecognized key/i);
    }

    expect(() =>
      backupRestoreDrillRequestSchema.parse({
        ...request,
        rpoObjectiveSeconds: -1
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillRequestSchema.parse({
        ...request,
        rtoObjectiveSeconds: Number.MAX_SAFE_INTEGER + 1
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillResultSchema.parse({
        ...result,
        achievedRpoSeconds: -1
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillResultSchema.parse({
        ...result,
        achievedRtoSeconds: Number.MAX_SAFE_INTEGER + 1
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillResultSchema.parse({
        ...result,
        achievedRpoSeconds: null
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillResultSchema.parse({
        ...result,
        achievedRtoSeconds: null
      })
    ).toThrow();
    expect(
      backupRestoreDrillResultSchema.parse({
        ...result,
        backupOutcome: 'failed',
        achievedRpoSeconds: null,
        achievedRtoSeconds: null
      })
    ).toMatchObject({
      backupOutcome: 'failed',
      achievedRpoSeconds: null,
      achievedRtoSeconds: null
    });
    for (const status of [
      'delivered',
      'retryable_failure',
      'terminal_failure'
    ] as const) {
      expect(
        operationalNotificationDeliveryResultSchema.parse({
          ...notificationResult,
          status
        }).status
      ).toBe(status);
    }
    expect(() =>
      operationalNotificationDeliveryResultSchema.parse({
        ...notificationResult,
        status: 'unknown'
      })
    ).toThrow();
    expect(() =>
      gateAOperationsConfigurationSchema.parse({
        ...configuration,
        auditPageLimit: 101
      })
    ).toThrow();
    expect(() =>
      gateAOperationsConfigurationSchema.parse({
        ...configuration,
        providerUrl: 'https://provider.invalid'
      })
    ).toThrow(/unrecognized key/i);

    const parsedRequest = backupRestoreDrillRequestSchema.parse(request);
    const parseResultAtOrchestrationSeam = (candidate: unknown) => {
      const parsed = backupRestoreDrillResultSchema.parse(candidate);
      if (parsed.drillReference !== parsedRequest.drillReference) {
        throw new TypeError('Drill result reference does not match request.');
      }
      return parsed;
    };
    expect(() =>
      parseResultAtOrchestrationSeam({
        ...result,
        drillReference: 'drill-run:gate-a-002'
      })
    ).toThrow('Drill result reference does not match request.');
  });

  it('enforces exact Gate A operations configuration numeric bounds', () => {
    const retentionPolicy = {
      policyReference: 'policy:gate-a-operations-v1',
      windowsDays: {
        slo: 30,
        incident: 365,
        backupRestore: 90,
        notification: 30
      }
    };
    const base = {
      retentionPolicy,
      auditChainOriginHash: 'b'.repeat(64),
      auditPageLimit: 50,
      dependencyTimeoutMs: 1000,
      notificationMaxAttempts: 5,
      notificationRetryDelayMs: 1000
    };
    const bounds = [
      ['auditPageLimit', 1, 100],
      ['dependencyTimeoutMs', 50, 5000],
      ['notificationMaxAttempts', 1, 10],
      ['notificationRetryDelayMs', 0, 60000]
    ] as const;

    for (const [field, minimum, maximum] of bounds) {
      expect(
        gateAOperationsConfigurationSchema.parse({
          ...base,
          [field]: minimum
        })[field]
      ).toBe(minimum);
      expect(
        gateAOperationsConfigurationSchema.parse({
          ...base,
          [field]: maximum
        })[field]
      ).toBe(maximum);
      expect(() =>
        gateAOperationsConfigurationSchema.parse({
          ...base,
          [field]: minimum - 1
        })
      ).toThrow();
      expect(() =>
        gateAOperationsConfigurationSchema.parse({
          ...base,
          [field]: maximum + 1
        })
      ).toThrow();
      expect(() =>
        gateAOperationsConfigurationSchema.parse({
          ...base,
          [field]: minimum + 0.5
        })
      ).toThrow();
    }
  });

  it('canonicalizes accepted offset timestamps before deriving evidence hashes', () => {
    expect(
      createOperationalSloObservation({
        service: 'api',
        outcome: 'met',
        latencyBucket: 'under_1s',
        sampledAt: '2026-07-17T05:30:00.000+05:30'
      }).sampledAt
    ).toBe('2026-07-17T00:00:00.000Z');
    expect(
      createOperationalIncident({
        severity: 'high',
        state: 'resolved',
        openedAt: '2026-07-17T05:30:00.000+05:30',
        resolvedAt: '2026-07-17T05:35:00.000+05:30'
      })
    ).toMatchObject({
      openedAt: '2026-07-17T00:00:00.000Z',
      resolvedAt: '2026-07-17T00:05:00.000Z'
    });
    expect(
      createBackupRestoreDrill({
        backupOutcome: 'passed',
        restoreOutcome: 'unavailable',
        verifiedAt: '2026-07-17T05:30:00.000+05:30'
      }).verifiedAt
    ).toBe('2026-07-17T00:00:00.000Z');

    const slo = createOperationalSloObservation({
      service: 'api',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: '2026-07-17T00:00:00.000Z'
    });
    expect(
      createOperationalAuditBatch({
        previousBatchHash: null,
        records: [{ kind: 'slo', evidence: slo }],
        exportedAt: '2026-07-17T05:30:00.000+05:30'
      }).exportedAt
    ).toBe('2026-07-17T00:00:00.000Z');
    expect(
      createOperationalAuditBatch({
        previousBatchHash: null,
        records: [{ kind: 'slo', evidence: slo }],
        exportedAt: new Date('2026-07-17T00:00:00.000Z')
      }).exportedAt
    ).toBe('2026-07-17T00:00:00.000Z');

    const policy = {
      policyReference: 'policy:gate-a-operations-v1',
      windowsDays: {
        slo: 30,
        incident: 365,
        backupRestore: 90,
        notification: 30
      }
    };
    expect(
      createRetentionPolicyProof({
        policy,
        evaluatedAt: '2026-07-17T05:30:00.000+05:30'
      }).evaluatedAt
    ).toBe('2026-07-17T00:00:00.000Z');
    expect(
      createRetentionPolicyProof({
        policy,
        evaluatedAt: new Date('2026-07-17T00:00:00.000Z')
      }).evaluatedAt
    ).toBe('2026-07-17T00:00:00.000Z');
  });

  it('rejects noncanonical timestamps at strict operations boundaries', () => {
    const offsetTimestamp = '2026-07-19T14:00:00.000+05:00';
    const slo = createOperationalSloObservation({
      service: 'api',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: '2026-07-19T09:00:00.000Z'
    });
    const strictTimestampCases = [
      [
        operationalAuditCursorSchema,
        { kind: 'slo', evidenceAt: offsetTimestamp, id: slo.id }
      ],
      [
        operationalAuditAppendReceiptSchema,
        {
          batchHash: 'a'.repeat(64),
          status: 'appended',
          appendedAt: offsetTimestamp
        }
      ],
      [
        backupRestoreDrillRequestSchema,
        {
          drillReference: 'drill-run:gate-a-001',
          rpoObjectiveSeconds: 900,
          rtoObjectiveSeconds: 1800,
          deadline: offsetTimestamp
        }
      ],
      [
        backupRestoreDrillResultSchema,
        {
          drillReference: 'drill-run:gate-a-001',
          backupOutcome: 'passed',
          restoreOutcome: 'passed',
          integrityOutcome: 'passed',
          achievedRpoSeconds: 600,
          achievedRtoSeconds: 1200,
          verifiedAt: offsetTimestamp
        }
      ],
      [
        operationalNotificationDeliveryResultSchema,
        {
          notificationId: 'notification:' + 'a'.repeat(64),
          status: 'delivered',
          attemptedAt: offsetTimestamp
        }
      ]
    ] as const;

    for (const [schema, value] of strictTimestampCases) {
      expect(() => schema.parse(value)).toThrow(
        'Operational evidence timestamps must be canonical UTC.'
      );
    }
    for (const notificationId of [
      'notification:' + 'a'.repeat(63),
      'notification:' + 'A'.repeat(64),
      'message:' + 'a'.repeat(64)
    ]) {
      expect(() =>
        operationalNotificationDeliveryResultSchema.parse({
          notificationId,
          status: 'delivered',
          attemptedAt: '2026-07-19T09:00:00.000Z'
        })
      ).toThrow();
    }
  });

  it('creates a frozen deterministic SLO observation', () => {
    const input = {
      service: 'api' as const,
      outcome: 'met' as const,
      latencyBucket: 'under_1s' as const,
      sampledAt: new Date('2026-07-17T00:00:00.000Z')
    };

    const first = createOperationalSloObservation(input);
    const second = createOperationalSloObservation({
      ...input,
      sampledAt: '2026-07-17T00:00:00.000Z'
    });

    expect(first).toEqual(second);
    expect(first.id).toMatch(/^slo:[a-f0-9]{64}$/);
    expect(first.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(first.sampledAt).toBe('2026-07-17T00:00:00.000Z');
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('creates a frozen deterministic operational incident', () => {
    const incident = createOperationalIncident({
      severity: 'high',
      state: 'resolved',
      openedAt: '2026-07-17T00:00:00.000Z',
      resolvedAt: new Date('2026-07-17T00:05:00.000Z')
    });

    expect(incident.id).toMatch(/^incident:[a-f0-9]{64}$/);
    expect(incident.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(incident.resolvedAt).toBe('2026-07-17T00:05:00.000Z');
    expect(Object.isFrozen(incident)).toBe(true);
  });

  it('creates a frozen deterministic backup and restore drill', () => {
    const drill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'unavailable',
      verifiedAt: new Date('2026-07-17T00:00:00.000Z')
    });

    expect(drill.id).toMatch(/^drill:[a-f0-9]{64}$/);
    expect(drill.evidenceHash).toMatch(/^[a-f0-9]{64}$/);
    expect(drill.verifiedAt).toBe('2026-07-17T00:00:00.000Z');
    expect(Object.isFrozen(drill)).toBe(true);
  });

  it.each([
    ['hostname', 'host.internal'],
    ['endpoint', 'https://internal.example'],
    ['secret', 'not-a-secret'],
    ['payload', { private: true }],
    ['narrative', 'private detail'],
    ['email', 'operator@example.test']
  ])('rejects prohibited SLO field %s', (field, value) => {
    expect(() =>
      createOperationalSloObservation({
        service: 'api',
        outcome: 'met',
        latencyBucket: 'under_1s',
        sampledAt: '2026-07-17T00:00:00.000Z',
        [field]: value
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects unknown incident and drill fields', () => {
    expect(() =>
      createOperationalIncident({
        severity: 'low',
        state: 'open',
        openedAt: '2026-07-17T00:00:00.000Z',
        account: 'account:private'
      })
    ).toThrow(/unrecognized key/i);
    expect(() =>
      createBackupRestoreDrill({
        backupOutcome: 'passed',
        restoreOutcome: 'passed',
        verifiedAt: '2026-07-17T00:00:00.000Z',
        credential: 'private'
      })
    ).toThrow(/unrecognized key/i);
  });

  it('rejects invalid incident lifecycle states directly', () => {
    expect(() =>
      operationalIncidentSchema.parse({
        ...createOperationalIncident({
          severity: 'high',
          state: 'open',
          openedAt: '2026-07-17T00:00:00.000Z'
        }),
        resolvedAt: '2026-07-17T00:05:00.000Z'
      })
    ).toThrow('Open incidents cannot have a resolution time.');
    expect(() =>
      operationalIncidentSchema.parse({
        ...createOperationalIncident({
          severity: 'high',
          state: 'resolved',
          openedAt: '2026-07-17T00:00:00.000Z',
          resolvedAt: '2026-07-17T00:05:00.000Z'
        }),
        resolvedAt: null
      })
    ).toThrow('Resolved incidents require a resolution time.');
  });

  it('rejects tampered SLO, incident, and drill hashes', () => {
    const slo = createOperationalSloObservation({
      service: 'api',
      outcome: 'met',
      latencyBucket: 'under_1s',
      sampledAt: '2026-07-17T00:00:00.000Z'
    });
    const incident = createOperationalIncident({
      severity: 'critical',
      state: 'open',
      openedAt: '2026-07-17T00:00:00.000Z'
    });
    const drill = createBackupRestoreDrill({
      backupOutcome: 'passed',
      restoreOutcome: 'failed',
      verifiedAt: '2026-07-17T00:00:00.000Z'
    });

    expect(() =>
      operationalSloObservationSchema.parse({
        ...slo,
        evidenceHash: '0'.repeat(64)
      })
    ).toThrow();
    expect(() =>
      operationalIncidentSchema.parse({
        ...incident,
        evidenceHash: '0'.repeat(64)
      })
    ).toThrow();
    expect(() =>
      backupRestoreDrillSchema.parse({ ...drill, evidenceHash: '0'.repeat(64) })
    ).toThrow();
  });
});
