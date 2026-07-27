import {
  backupRestoreDrillRequestSchema,
  backupRestoreDrillResultSchema,
  backupRestoreDrillSchema,
  createBackupRestoreDrill,
  createOperationalAuditBatch,
  createRetentionPolicyProof,
  gateAOperationsConfigurationSchema,
  operationalAuditAppendReceiptSchema,
  operationalAuditCursorSchema,
  operationalAuditRecordSchema,
  operationalIncidentSchema,
  operationalSloObservationSchema,
  type BackupRestoreDrill,
  type BackupRestoreDrillRequest,
  type BackupRestoreDrillResult,
  type GateAOperationsConfiguration,
  type NotificationEnvelope,
  type OperationalAuditBatch,
  type OperationalAuditCursor,
  type OperationalAuditRecord,
  type OperationalIncident,
  type OperationalNotificationDeliveryResult,
  type RetentionPolicyProof,
  type OperationalSloObservation
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import {
  deliverOperationalNotification,
  type OperationalNotificationDeliveryPort
} from './notifications.js';

const timestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const sloRowSchema = z
  .object({
    id: operationalSloObservationSchema.shape.id,
    service: operationalSloObservationSchema.shape.service,
    outcome: operationalSloObservationSchema.shape.outcome,
    latency_bucket: operationalSloObservationSchema.shape.latencyBucket,
    sampled_at: timestampSchema,
    evidence_hash: operationalSloObservationSchema.shape.evidenceHash
  })
  .strict();

const incidentRowSchema = z
  .object({
    id: operationalIncidentSchema.shape.id,
    severity: operationalIncidentSchema.shape.severity,
    state: operationalIncidentSchema.shape.state,
    opened_at: timestampSchema,
    resolved_at: timestampSchema.nullable(),
    evidence_hash: operationalIncidentSchema.shape.evidenceHash
  })
  .strict();

const drillRowSchema = z
  .object({
    id: backupRestoreDrillSchema.shape.id,
    backup_outcome: backupRestoreDrillSchema.shape.backupOutcome,
    restore_outcome: backupRestoreDrillSchema.shape.restoreOutcome,
    verified_at: timestampSchema,
    evidence_hash: backupRestoreDrillSchema.shape.evidenceHash
  })
  .strict();

const auditRowSchema = z
  .object({
    kind: z.enum(['slo', 'incident', 'backup_restore']),
    evidence_at: timestampSchema,
    id: z.string().min(1).max(160),
    evidence: z.unknown()
  })
  .strict();

const auditSloEvidenceSchema = z
  .object({
    id: operationalSloObservationSchema.shape.id,
    service: operationalSloObservationSchema.shape.service,
    outcome: operationalSloObservationSchema.shape.outcome,
    latencyBucket: operationalSloObservationSchema.shape.latencyBucket,
    sampledAt: timestampSchema,
    evidenceHash: operationalSloObservationSchema.shape.evidenceHash
  })
  .strict();

const auditIncidentEvidenceSchema = z
  .object({
    id: operationalIncidentSchema.shape.id,
    severity: operationalIncidentSchema.shape.severity,
    state: operationalIncidentSchema.shape.state,
    openedAt: timestampSchema,
    resolvedAt: timestampSchema.nullable(),
    evidenceHash: operationalIncidentSchema.shape.evidenceHash
  })
  .strict();

const auditDrillEvidenceSchema = z
  .object({
    id: backupRestoreDrillSchema.shape.id,
    backupOutcome: backupRestoreDrillSchema.shape.backupOutcome,
    restoreOutcome: backupRestoreDrillSchema.shape.restoreOutcome,
    verifiedAt: timestampSchema,
    evidenceHash: backupRestoreDrillSchema.shape.evidenceHash
  })
  .strict();

const auditPageInputSchema = z
  .object({
    cursor: operationalAuditCursorSchema.nullable(),
    limit: z.number().int().min(1).max(100)
  })
  .strict();

const auditExportInputSchema = z
  .object({
    cursor: operationalAuditCursorSchema.nullable()
  })
  .strict();

const auditPageSchema = z
  .object({
    records: z.array(operationalAuditRecordSchema).max(100),
    nextCursor: operationalAuditCursorSchema.nullable()
  })
  .strict()
  .superRefine((page, context) => {
    for (let index = 1; index < page.records.length; index += 1) {
      if (
        compareAuditRecords(page.records[index - 1]!, page.records[index]!) >= 0
      ) {
        context.addIssue({
          code: 'custom',
          path: ['records', index],
          message: 'Audit page records must be strictly canonical ascending.'
        });
      }
    }
    const finalRecord = page.records.at(-1);
    if (finalRecord === undefined) {
      if (page.nextCursor !== null) {
        context.addIssue({
          code: 'custom',
          path: ['nextCursor'],
          message: 'An empty audit page cannot advance the cursor.'
        });
      }
      return;
    }
    const expected = {
      kind: finalRecord.kind,
      evidenceAt: auditRecordTimestamp(finalRecord),
      id: finalRecord.evidence.id
    };
    if (JSON.stringify(page.nextCursor) !== JSON.stringify(expected)) {
      context.addIssue({
        code: 'custom',
        path: ['nextCursor'],
        message: 'Audit page cursor must bind the final record.'
      });
    }
  });

const callableSchema = z.custom<(...args: never[]) => unknown>(
  (value) => typeof value === 'function'
);

function hasCallableMethods(
  value: unknown,
  methods: readonly string[]
): boolean {
  if (
    value === null ||
    (typeof value !== 'object' && typeof value !== 'function')
  ) {
    return false;
  }
  return methods.every(
    (method) =>
      typeof (value as Readonly<Record<string, unknown>>)[method] === 'function'
  );
}

const operationsEvidencePortSchema = z.custom((value) =>
  hasCallableMethods(value, [
    'readAuditPage',
    'storeIncident',
    'storeBackupRestoreDrill'
  ])
);
const operationsAuditPortSchema = z.custom((value) =>
  hasCallableMethods(value, ['append'])
);
const operationsBackupPortSchema = z.custom((value) =>
  hasCallableMethods(value, ['run'])
);
const operationsNotificationPortSchema = z.custom((value) =>
  hasCallableMethods(value, ['deliver'])
);

const operationsFactoryInputSchema = z
  .object({
    configuration: gateAOperationsConfigurationSchema,
    evidence: operationsEvidencePortSchema,
    audit: operationsAuditPortSchema,
    backup: operationsBackupPortSchema,
    notifications: operationsNotificationPortSchema,
    clock: callableSchema,
    delay: callableSchema
  })
  .strict();

const validClockDateSchema = z
  .date()
  .refine((value) => Number.isFinite(value.getTime()));

export type OperationalAuditPage = Readonly<{
  records: readonly OperationalAuditRecord[];
  nextCursor: OperationalAuditCursor | null;
}>;

export type OperationalEvidenceOperationsPort = Readonly<{
  readAuditPage(input: {
    cursor: OperationalAuditCursor | null;
    limit: number;
  }): Promise<OperationalAuditPage>;
  storeIncident(input: OperationalIncident): Promise<OperationalIncident>;
  storeBackupRestoreDrill(
    input: BackupRestoreDrill
  ): Promise<BackupRestoreDrill>;
}>;

export type OperationalAuditAppendPort = Readonly<{
  append(
    input: Readonly<{
      batch: OperationalAuditBatch;
      idempotencyKey: string;
      signal: AbortSignal;
    }>
  ): Promise<unknown>;
}>;

export type BackupRestoreDrillPort = Readonly<{
  run(
    input: Readonly<{
      request: BackupRestoreDrillRequest;
      signal: AbortSignal;
    }>
  ): Promise<unknown>;
}>;

export type GateAOperationsFactory = Readonly<{
  productionReady: false;
  createRetentionProof(): RetentionPolicyProof;
  exportAuditPage(
    input: Readonly<{
      cursor: OperationalAuditCursor | null;
    }>
  ): Promise<
    Readonly<{
      status: 'appended' | 'empty' | 'unavailable';
      batchHash: string | null;
      nextCursor: OperationalAuditCursor | null;
    }>
  >;
  runBackupRestoreDrill(
    request: BackupRestoreDrillRequest
  ): Promise<BackupRestoreDrillResult>;
  deliverNotification(
    envelope: NotificationEnvelope
  ): Promise<OperationalNotificationDeliveryResult>;
}>;

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

type BoundedDependencyResult =
  Readonly<{ success: true; value: unknown }> | Readonly<{ success: false }>;

async function invokeBoundedDependency(
  timeoutMs: number,
  operation: (signal: AbortSignal) => Promise<unknown>
): Promise<BoundedDependencyResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dependency = Promise.resolve().then(() => operation(controller.signal));
  dependency.catch(() => undefined);

  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('Operational dependency timed out.'));
      }, timeoutMs);
    });
    return Object.freeze({
      success: true as const,
      value: await Promise.race([dependency, timeout])
    });
  } catch {
    return Object.freeze({ success: false as const });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function parseSloRow(row: unknown): OperationalSloObservation {
  const value = sloRowSchema.parse(row);
  return deepFreeze(
    operationalSloObservationSchema.parse({
      id: value.id,
      service: value.service,
      outcome: value.outcome,
      latencyBucket: value.latency_bucket,
      sampledAt: value.sampled_at,
      evidenceHash: value.evidence_hash
    })
  );
}

function parseIncidentRow(row: unknown): OperationalIncident {
  const value = incidentRowSchema.parse(row);
  return deepFreeze(
    operationalIncidentSchema.parse({
      id: value.id,
      severity: value.severity,
      state: value.state,
      openedAt: value.opened_at,
      resolvedAt: value.resolved_at,
      evidenceHash: value.evidence_hash
    })
  );
}

function parseDrillRow(row: unknown): BackupRestoreDrill {
  const value = drillRowSchema.parse(row);
  return deepFreeze(
    backupRestoreDrillSchema.parse({
      id: value.id,
      backupOutcome: value.backup_outcome,
      restoreOutcome: value.restore_outcome,
      verifiedAt: value.verified_at,
      evidenceHash: value.evidence_hash
    })
  );
}

function sameEvidence(left: object, right: object): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function auditRecordTimestamp(record: OperationalAuditRecord): string {
  switch (record.kind) {
    case 'slo':
      return record.evidence.sampledAt;
    case 'incident':
      return record.evidence.openedAt;
    case 'backup_restore':
      return record.evidence.verifiedAt;
  }
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareAuditRecords(
  left: OperationalAuditRecord,
  right: OperationalAuditRecord
): number {
  return (
    compareText(auditRecordTimestamp(left), auditRecordTimestamp(right)) ||
    compareText(left.kind, right.kind) ||
    compareText(left.evidence.id, right.evidence.id)
  );
}

function sameCanonicalValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function parseAuditRecord(
  kind: 'slo' | 'incident' | 'backup_restore',
  evidence: unknown
): OperationalAuditRecord {
  switch (kind) {
    case 'slo':
      return operationalAuditRecordSchema.parse({
        kind,
        evidence: auditSloEvidenceSchema.parse(evidence)
      });
    case 'incident':
      return operationalAuditRecordSchema.parse({
        kind,
        evidence: auditIncidentEvidenceSchema.parse(evidence)
      });
    case 'backup_restore':
      return operationalAuditRecordSchema.parse({
        kind,
        evidence: auditDrillEvidenceSchema.parse(evidence)
      });
  }
}

export class OperationalEvidenceReplayConflictError extends Error {
  public constructor() {
    super('Operational evidence replay conflicts with persisted evidence.');
    this.name = 'OperationalEvidenceReplayConflictError';
  }
}

export function createGateAOperationsFactory(
  input: Readonly<{
    configuration: GateAOperationsConfiguration;
    evidence: OperationalEvidenceOperationsPort;
    audit: OperationalAuditAppendPort;
    backup: BackupRestoreDrillPort;
    notifications: OperationalNotificationDeliveryPort;
    clock: () => Date;
    delay: (milliseconds: number) => Promise<void>;
  }>
): GateAOperationsFactory {
  const parsed = operationsFactoryInputSchema.parse(input);
  const configuration = parsed.configuration;
  const clock = parsed.clock as () => Date;
  const delay = parsed.delay as (milliseconds: number) => Promise<void>;
  const readAuditPage = input.evidence.readAuditPage.bind(input.evidence);
  const appendAudit = input.audit.append.bind(input.audit);
  const runBackupRestore = input.backup.run.bind(input.backup);
  const storeBackupRestoreDrill = input.evidence.storeBackupRestoreDrill.bind(
    input.evidence
  );
  let acceptedAudit:
    | Readonly<{
        inputCursor: OperationalAuditCursor | null;
        batch: OperationalAuditBatch;
        receipt: Readonly<{
          batchHash: string;
          status: 'appended';
          appendedAt: string;
        }>;
        result: Readonly<{
          status: 'appended';
          batchHash: string;
          nextCursor: OperationalAuditCursor | null;
        }>;
      }>
    | undefined;
  let auditOperation = Promise.resolve();
  const auditUnavailable = deepFreeze({
    status: 'unavailable' as const,
    batchHash: null,
    nextCursor: null
  });

  return Object.freeze({
    productionReady: false as const,
    createRetentionProof: () => {
      const evaluatedAt = validClockDateSchema.parse(clock());
      return createRetentionPolicyProof({
        policy: configuration.retentionPolicy,
        evaluatedAt
      });
    },
    exportAuditPage: async (auditInput) => {
      const request = auditExportInputSchema.parse(auditInput);
      const previousAuditOperation = auditOperation;
      let completeAuditOperation!: () => void;
      auditOperation = new Promise<void>((resolve) => {
        completeAuditOperation = resolve;
      });
      await previousAuditOperation;
      try {
        if (
          acceptedAudit !== undefined &&
          sameCanonicalValue(request.cursor, acceptedAudit.inputCursor)
        ) {
          const replay = await invokeBoundedDependency(
            configuration.dependencyTimeoutMs,
            (signal) =>
              appendAudit({
                batch: acceptedAudit!.batch,
                idempotencyKey: acceptedAudit!.batch.batchHash,
                signal
              })
          );
          if (!replay.success) return auditUnavailable;
          const receipt = operationalAuditAppendReceiptSchema.safeParse(
            replay.value
          );
          return receipt.success &&
            sameCanonicalValue(receipt.data, acceptedAudit.receipt)
            ? acceptedAudit.result
            : auditUnavailable;
        }
        const expectedCursor = acceptedAudit?.result.nextCursor ?? null;
        if (!sameCanonicalValue(request.cursor, expectedCursor)) {
          return auditUnavailable;
        }
        const page = auditPageSchema.parse(
          await readAuditPage({
            cursor: request.cursor,
            limit: configuration.auditPageLimit
          })
        );
        if (page.records.length > configuration.auditPageLimit) {
          return auditUnavailable;
        }
        if (page.records.length === 0) {
          return deepFreeze({
            status: 'empty' as const,
            batchHash: null,
            nextCursor: null
          });
        }
        const exportedAt = auditRecordTimestamp(page.records.at(-1)!);
        const batch = createOperationalAuditBatch({
          previousBatchHash:
            acceptedAudit?.batch.batchHash ??
            configuration.auditChainOriginHash,
          exportedAt,
          records: page.records
        });
        const appended = await invokeBoundedDependency(
          configuration.dependencyTimeoutMs,
          (signal) =>
            appendAudit({
              batch,
              idempotencyKey: batch.batchHash,
              signal
            })
        );
        if (!appended.success) return auditUnavailable;
        const receipt = operationalAuditAppendReceiptSchema.safeParse(
          appended.value
        );
        if (!receipt.success || receipt.data.batchHash !== batch.batchHash) {
          return auditUnavailable;
        }
        const result = deepFreeze({
          status: 'appended' as const,
          batchHash: batch.batchHash,
          nextCursor: page.nextCursor
        });
        acceptedAudit = Object.freeze({
          inputCursor: deepFreeze(request.cursor),
          batch,
          receipt: deepFreeze(receipt.data),
          result
        });
        return result;
      } catch {
        return auditUnavailable;
      } finally {
        completeAuditOperation();
      }
    },
    runBackupRestoreDrill: async (drillInput) => {
      const request = deepFreeze(
        backupRestoreDrillRequestSchema.parse(drillInput)
      );
      const observedAt = validClockDateSchema.parse(clock()).toISOString();
      const unavailable = deepFreeze(
        backupRestoreDrillResultSchema.parse({
          drillReference: request.drillReference,
          backupOutcome: 'unavailable',
          restoreOutcome: 'unavailable',
          integrityOutcome: 'unavailable',
          achievedRpoSeconds: null,
          achievedRtoSeconds: null,
          verifiedAt: observedAt
        })
      );
      const dependency = await invokeBoundedDependency(
        configuration.dependencyTimeoutMs,
        (signal) => runBackupRestore({ request, signal })
      );
      let result: BackupRestoreDrillResult = unavailable;
      if (dependency.success) {
        const parsedResult = backupRestoreDrillResultSchema.safeParse(
          dependency.value
        );
        if (
          parsedResult.success &&
          parsedResult.data.drillReference === request.drillReference
        ) {
          const value = parsedResult.data;
          const dependencyPassed =
            value.backupOutcome === 'passed' &&
            value.restoreOutcome === 'passed' &&
            value.integrityOutcome === 'passed';
          const objectivesMet =
            dependencyPassed &&
            value.achievedRpoSeconds !== null &&
            value.achievedRpoSeconds <= request.rpoObjectiveSeconds &&
            value.achievedRtoSeconds !== null &&
            value.achievedRtoSeconds <= request.rtoObjectiveSeconds &&
            value.verifiedAt <= request.deadline;
          result = deepFreeze(
            backupRestoreDrillResultSchema.parse(
              dependencyPassed && !objectivesMet
                ? {
                    ...value,
                    backupOutcome: 'failed',
                    restoreOutcome: 'failed',
                    integrityOutcome: 'failed'
                  }
                : value
            )
          );
        }
      }
      const coarse = createBackupRestoreDrill({
        backupOutcome: result.backupOutcome,
        restoreOutcome: result.restoreOutcome,
        verifiedAt: result.verifiedAt
      });
      try {
        const persisted = backupRestoreDrillSchema.safeParse(
          await storeBackupRestoreDrill(coarse)
        );
        if (
          !persisted.success ||
          JSON.stringify(persisted.data) !== JSON.stringify(coarse)
        ) {
          return unavailable;
        }
      } catch {
        return unavailable;
      }
      return result;
    },
    deliverNotification: (envelope) =>
      deliverOperationalNotification({
        envelope,
        delivery: input.notifications,
        incidents: input.evidence,
        maxAttempts: configuration.notificationMaxAttempts,
        retryDelayMs: configuration.notificationRetryDelayMs,
        timeoutMs: configuration.dependencyTimeoutMs,
        clock,
        delay
      })
  });
}

export class PostgresOperationalEvidenceRepository {
  public constructor(private readonly sql: postgres.Sql) {}

  public async readAuditPage(input: {
    cursor: OperationalAuditCursor | null;
    limit: number;
  }): Promise<OperationalAuditPage> {
    const { cursor, limit } = auditPageInputSchema.parse(input);
    const rows = await this.sql`
      select kind, evidence_at, id, evidence
      from (
        select
          'slo' as kind,
          sampled_at as evidence_at,
          id,
          jsonb_build_object(
            'id', id,
            'service', service,
            'outcome', outcome,
            'latencyBucket', latency_bucket,
            'sampledAt', sampled_at,
            'evidenceHash', evidence_hash
          ) as evidence
        from operational_slo_observation
        union all
        select
          'incident' as kind,
          opened_at as evidence_at,
          id,
          jsonb_build_object(
            'id', id,
            'severity', severity,
            'state', state,
            'openedAt', opened_at,
            'resolvedAt', resolved_at,
            'evidenceHash', evidence_hash
          ) as evidence
        from operational_incident
        union all
        select
          'backup_restore' as kind,
          verified_at as evidence_at,
          id,
          jsonb_build_object(
            'id', id,
            'backupOutcome', backup_outcome,
            'restoreOutcome', restore_outcome,
            'verifiedAt', verified_at,
            'evidenceHash', evidence_hash
          ) as evidence
        from backup_restore_drill
      ) audit_evidence
      where (
        ${cursor?.evidenceAt ?? null}::timestamptz is null
        or (evidence_at, kind, id) > (
          ${cursor?.evidenceAt ?? null}::timestamptz,
          ${cursor?.kind ?? null}::text,
          ${cursor?.id ?? null}::text
        )
      )
      order by evidence_at, kind, id
      limit ${limit}
    `;
    const records = rows.map((row) => {
      const parsed = auditRowSchema.parse(row);
      const record = parseAuditRecord(parsed.kind, parsed.evidence);
      if (
        parsed.evidence_at !== auditRecordTimestamp(record) ||
        parsed.id !== record.evidence.id
      ) {
        throw new TypeError(
          'Operational audit row tuple does not match nested evidence.'
        );
      }
      return record;
    });
    const finalRecord = records.at(-1);
    return deepFreeze({
      records,
      nextCursor: finalRecord
        ? {
            kind: finalRecord.kind,
            evidenceAt: auditRecordTimestamp(finalRecord),
            id: finalRecord.evidence.id
          }
        : null
    });
  }

  public async findSloObservation(
    id: string
  ): Promise<OperationalSloObservation | null> {
    const evidenceId = operationalSloObservationSchema.shape.id.parse(id);
    const rows = await this.sql`
      select id, service, outcome, latency_bucket, sampled_at, evidence_hash
      from operational_slo_observation where id = ${evidenceId}
    `;
    return rows[0] ? parseSloRow(rows[0]) : null;
  }

  public async findIncident(id: string): Promise<OperationalIncident | null> {
    const evidenceId = operationalIncidentSchema.shape.id.parse(id);
    const rows = await this.sql`
      select id, severity, state, opened_at, resolved_at, evidence_hash
      from operational_incident where id = ${evidenceId}
    `;
    return rows[0] ? parseIncidentRow(rows[0]) : null;
  }

  public async findBackupRestoreDrill(
    id: string
  ): Promise<BackupRestoreDrill | null> {
    const evidenceId = backupRestoreDrillSchema.shape.id.parse(id);
    const rows = await this.sql`
      select id, backup_outcome, restore_outcome, verified_at, evidence_hash
      from backup_restore_drill where id = ${evidenceId}
    `;
    return rows[0] ? parseDrillRow(rows[0]) : null;
  }

  public async storeSloObservation(
    input: OperationalSloObservation
  ): Promise<OperationalSloObservation> {
    const evidence = operationalSloObservationSchema.parse(input);
    return this.sql.begin(async (tx) => {
      const inserted = await tx`
        insert into operational_slo_observation (
          id, service, outcome, latency_bucket, sampled_at, evidence_hash
        ) values (
          ${evidence.id}, ${evidence.service}, ${evidence.outcome},
          ${evidence.latencyBucket}, ${evidence.sampledAt}, ${evidence.evidenceHash}
        ) on conflict (id) do nothing
        returning id, service, outcome, latency_bucket, sampled_at, evidence_hash
      `;
      if (inserted[0]) return parseSloRow(inserted[0]);
      const rows = await tx`
        select id, service, outcome, latency_bucket, sampled_at, evidence_hash
        from operational_slo_observation where id = ${evidence.id}
      `;
      const retained = rows[0] ? parseSloRow(rows[0]) : null;
      if (!retained || !sameEvidence(retained, evidence)) {
        throw new OperationalEvidenceReplayConflictError();
      }
      return retained;
    });
  }

  public async storeIncident(
    input: OperationalIncident
  ): Promise<OperationalIncident> {
    const evidence = operationalIncidentSchema.parse(input);
    return this.sql.begin(async (tx) => {
      const inserted = await tx`
        insert into operational_incident (
          id, severity, state, opened_at, resolved_at, evidence_hash
        ) values (
          ${evidence.id}, ${evidence.severity}, ${evidence.state},
          ${evidence.openedAt}, ${evidence.resolvedAt}, ${evidence.evidenceHash}
        ) on conflict (id) do nothing
        returning id, severity, state, opened_at, resolved_at, evidence_hash
      `;
      if (inserted[0]) return parseIncidentRow(inserted[0]);
      const rows = await tx`
        select id, severity, state, opened_at, resolved_at, evidence_hash
        from operational_incident where id = ${evidence.id}
      `;
      const retained = rows[0] ? parseIncidentRow(rows[0]) : null;
      if (!retained || !sameEvidence(retained, evidence)) {
        throw new OperationalEvidenceReplayConflictError();
      }
      return retained;
    });
  }

  public async storeBackupRestoreDrill(
    input: BackupRestoreDrill
  ): Promise<BackupRestoreDrill> {
    const evidence = backupRestoreDrillSchema.parse(input);
    return this.sql.begin(async (tx) => {
      const inserted = await tx`
        insert into backup_restore_drill (
          id, backup_outcome, restore_outcome, verified_at, evidence_hash
        ) values (
          ${evidence.id}, ${evidence.backupOutcome}, ${evidence.restoreOutcome},
          ${evidence.verifiedAt}, ${evidence.evidenceHash}
        ) on conflict (id) do nothing
        returning id, backup_outcome, restore_outcome, verified_at, evidence_hash
      `;
      if (inserted[0]) return parseDrillRow(inserted[0]);
      const rows = await tx`
        select id, backup_outcome, restore_outcome, verified_at, evidence_hash
        from backup_restore_drill where id = ${evidence.id}
      `;
      const retained = rows[0] ? parseDrillRow(rows[0]) : null;
      if (!retained || !sameEvidence(retained, evidence)) {
        throw new OperationalEvidenceReplayConflictError();
      }
      return retained;
    });
  }
}

export function connectOperationalEvidenceRepository(databaseUrl: string): {
  repository: PostgresOperationalEvidenceRepository;
  close(): Promise<void>;
} {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl));
  return {
    repository: new PostgresOperationalEvidenceRepository(sql),
    close: () => sql.end()
  };
}
