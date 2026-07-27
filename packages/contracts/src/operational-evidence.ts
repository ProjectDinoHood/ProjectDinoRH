/// <reference types="node" />

import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

const serviceSchema = z.enum(['api', 'database', 'worker']);
const outcomeSchema = z.enum(['met', 'missed', 'unavailable']);
const latencyBucketSchema = z.enum(['under_1s', 'under_5s', 'over_5s']);
const incidentSeveritySchema = z.enum(['low', 'high', 'critical']);
const incidentStateSchema = z.enum(['open', 'resolved']);
const drillOutcomeSchema = z.enum(['passed', 'failed', 'unavailable']);
const operationalEvidenceKindSchema = z.enum([
  'slo',
  'incident',
  'backup_restore'
]);

const dateInputSchema = z
  .union([isoDateTimeSchema, z.date()])
  .transform((value) => new Date(value).toISOString());

const canonicalTimestampSchema = isoDateTimeSchema.refine(
  (value) => value === new Date(value).toISOString(),
  'Operational evidence timestamps must be canonical UTC.'
);

const sloInputSchema = z
  .object({
    service: serviceSchema,
    outcome: outcomeSchema,
    latencyBucket: latencyBucketSchema,
    sampledAt: dateInputSchema
  })
  .strict();

const incidentInputSchema = z
  .object({
    severity: incidentSeveritySchema,
    state: incidentStateSchema,
    openedAt: dateInputSchema,
    resolvedAt: dateInputSchema.nullish()
  })
  .strict()
  .transform((value) => ({ ...value, resolvedAt: value.resolvedAt ?? null }))
  .superRefine((value, context) => {
    if (value.state === 'resolved' && value.resolvedAt === null) {
      context.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'Resolved incidents require a resolution time.'
      });
    }
    if (value.state === 'open' && value.resolvedAt !== null) {
      context.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'Open incidents cannot have a resolution time.'
      });
    }
  });

const drillInputSchema = z
  .object({
    backupOutcome: drillOutcomeSchema,
    restoreOutcome: drillOutcomeSchema,
    verifiedAt: dateInputSchema
  })
  .strict();

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(value), 'utf8')
    .digest('hex');
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const operationalSloObservationSchema = z
  .object({
    id: z.string().regex(/^slo:[a-f0-9]{64}$/),
    service: serviceSchema,
    outcome: outcomeSchema,
    latencyBucket: latencyBucketSchema,
    sampledAt: canonicalTimestampSchema,
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `slo:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'SLO ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'SLO evidence hash does not match its fields.'
      });
    }
  });

export const operationalIncidentSchema = z
  .object({
    id: z.string().regex(/^incident:[a-f0-9]{64}$/),
    severity: incidentSeveritySchema,
    state: incidentStateSchema,
    openedAt: canonicalTimestampSchema,
    resolvedAt: canonicalTimestampSchema.nullable(),
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `incident:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Incident ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Incident evidence hash does not match its fields.'
      });
    }
    if (value.state === 'resolved' && value.resolvedAt === null) {
      context.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'Resolved incidents require a resolution time.'
      });
    }
    if (value.state === 'open' && value.resolvedAt !== null) {
      context.addIssue({
        code: 'custom',
        path: ['resolvedAt'],
        message: 'Open incidents cannot have a resolution time.'
      });
    }
  });

export const backupRestoreDrillSchema = z
  .object({
    id: z.string().regex(/^drill:[a-f0-9]{64}$/),
    backupOutcome: drillOutcomeSchema,
    restoreOutcome: drillOutcomeSchema,
    verifiedAt: canonicalTimestampSchema,
    evidenceHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { id, evidenceHash, ...content } = value;
    if (id !== `drill:${sha256(content)}`) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Drill ID is invalid.'
      });
    }
    if (evidenceHash !== sha256({ id, ...content })) {
      context.addIssue({
        code: 'custom',
        path: ['evidenceHash'],
        message: 'Drill evidence hash does not match its fields.'
      });
    }
  });

export const operationalAuditRecordSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('slo'),
      evidence: operationalSloObservationSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal('incident'),
      evidence: operationalIncidentSchema
    })
    .strict(),
  z
    .object({
      kind: z.literal('backup_restore'),
      evidence: backupRestoreDrillSchema
    })
    .strict()
]);

export const operationalAuditCursorSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('slo'),
      evidenceAt: canonicalTimestampSchema,
      id: operationalSloObservationSchema.shape.id
    })
    .strict(),
  z
    .object({
      kind: z.literal('incident'),
      evidenceAt: canonicalTimestampSchema,
      id: operationalIncidentSchema.shape.id
    })
    .strict(),
  z
    .object({
      kind: z.literal('backup_restore'),
      evidenceAt: canonicalTimestampSchema,
      id: backupRestoreDrillSchema.shape.id
    })
    .strict()
]);

const operationalAuditBatchInputSchema = z
  .object({
    previousBatchHash: canonicalSha256Schema.nullable(),
    exportedAt: dateInputSchema,
    records: z.array(operationalAuditRecordSchema).min(1).max(100)
  })
  .strict();

export const operationalAuditBatchSchema = z
  .object({
    schemaVersion: z.literal(1),
    previousBatchHash: canonicalSha256Schema.nullable(),
    exportedAt: canonicalTimestampSchema,
    records: z.array(operationalAuditRecordSchema).min(1).max(100),
    batchHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    const { batchHash, ...content } = value;
    if (batchHash !== sha256(content)) {
      context.addIssue({
        code: 'custom',
        path: ['batchHash'],
        message: 'Audit batch hash does not match its fields.'
      });
    }
  });

export const operationalAuditAppendReceiptSchema = z
  .object({
    batchHash: canonicalSha256Schema,
    status: z.literal('appended'),
    appendedAt: canonicalTimestampSchema
  })
  .strict();

const retentionWindowDaysSchema = z
  .number()
  .int()
  .positive()
  .max(Number.MAX_SAFE_INTEGER);

export const retentionPolicySchema = z
  .object({
    policyReference: publicIdentifierSchema,
    windowsDays: z
      .object({
        slo: retentionWindowDaysSchema,
        incident: retentionWindowDaysSchema,
        backupRestore: retentionWindowDaysSchema,
        notification: retentionWindowDaysSchema
      })
      .strict()
  })
  .strict();

export const retentionPolicyProofSchema = z
  .object({
    policy: retentionPolicySchema,
    evaluatedAt: canonicalTimestampSchema,
    policyHash: canonicalSha256Schema
  })
  .strict()
  .superRefine((value, context) => {
    if (value.policyHash !== sha256(value.policy)) {
      context.addIssue({
        code: 'custom',
        path: ['policyHash'],
        message: 'Retention policy hash does not match the policy.'
      });
    }
  });

const nonnegativeSafeIntegerSchema = z
  .number()
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER);

export const backupRestoreDrillRequestSchema = z
  .object({
    drillReference: publicIdentifierSchema,
    rpoObjectiveSeconds: nonnegativeSafeIntegerSchema,
    rtoObjectiveSeconds: nonnegativeSafeIntegerSchema,
    deadline: canonicalTimestampSchema
  })
  .strict();

export const backupRestoreDrillResultSchema = z
  .object({
    drillReference: publicIdentifierSchema,
    backupOutcome: drillOutcomeSchema,
    restoreOutcome: drillOutcomeSchema,
    integrityOutcome: drillOutcomeSchema,
    achievedRpoSeconds: nonnegativeSafeIntegerSchema.nullable(),
    achievedRtoSeconds: nonnegativeSafeIntegerSchema.nullable(),
    verifiedAt: canonicalTimestampSchema
  })
  .strict()
  .superRefine((value, context) => {
    const passed =
      value.backupOutcome === 'passed' &&
      value.restoreOutcome === 'passed' &&
      value.integrityOutcome === 'passed';
    if (passed && value.achievedRpoSeconds === null) {
      context.addIssue({
        code: 'custom',
        path: ['achievedRpoSeconds'],
        message: 'Passing drills require an achieved RPO.'
      });
    }
    if (passed && value.achievedRtoSeconds === null) {
      context.addIssue({
        code: 'custom',
        path: ['achievedRtoSeconds'],
        message: 'Passing drills require an achieved RTO.'
      });
    }
  });

export const operationalNotificationDeliveryResultSchema = z
  .object({
    notificationId: z.string().regex(/^notification:[a-f0-9]{64}$/),
    status: z.enum(['delivered', 'retryable_failure', 'terminal_failure']),
    attemptedAt: canonicalTimestampSchema
  })
  .strict();

export const gateAOperationsConfigurationSchema = z
  .object({
    retentionPolicy: retentionPolicySchema,
    auditChainOriginHash: canonicalSha256Schema,
    auditPageLimit: z.number().int().min(1).max(100),
    dependencyTimeoutMs: z.number().int().min(50).max(5000),
    notificationMaxAttempts: z.number().int().min(1).max(10),
    notificationRetryDelayMs: z.number().int().min(0).max(60000)
  })
  .strict();

export type OperationalSloObservation = Readonly<
  z.infer<typeof operationalSloObservationSchema>
>;
export type OperationalIncident = Readonly<
  z.infer<typeof operationalIncidentSchema>
>;
export type BackupRestoreDrill = Readonly<
  z.infer<typeof backupRestoreDrillSchema>
>;
export type OperationalAuditRecord = Readonly<
  z.infer<typeof operationalAuditRecordSchema>
>;
export type OperationalAuditCursor = Readonly<
  z.infer<typeof operationalAuditCursorSchema>
>;
export type OperationalAuditBatch = Readonly<{
  schemaVersion: 1;
  previousBatchHash: string | null;
  exportedAt: string;
  records: readonly OperationalAuditRecord[];
  batchHash: string;
}>;
export type OperationalAuditAppendReceipt = Readonly<
  z.infer<typeof operationalAuditAppendReceiptSchema>
>;
export type RetentionPolicy = Readonly<z.infer<typeof retentionPolicySchema>>;
export type RetentionPolicyProof = Readonly<
  z.infer<typeof retentionPolicyProofSchema>
>;
export type BackupRestoreDrillRequest = Readonly<
  z.infer<typeof backupRestoreDrillRequestSchema>
>;
export type BackupRestoreDrillResult = Readonly<
  z.infer<typeof backupRestoreDrillResultSchema>
>;
export type OperationalNotificationDeliveryResult = Readonly<
  z.infer<typeof operationalNotificationDeliveryResultSchema>
>;
export type GateAOperationsConfiguration = Readonly<
  z.infer<typeof gateAOperationsConfigurationSchema>
>;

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

export function createOperationalAuditBatch(
  input: unknown
): OperationalAuditBatch {
  const parsed = operationalAuditBatchInputSchema.parse(input);
  const records = [...parsed.records].sort((left, right) => {
    return (
      compareText(auditRecordTimestamp(left), auditRecordTimestamp(right)) ||
      compareText(
        operationalEvidenceKindSchema.parse(left.kind),
        operationalEvidenceKindSchema.parse(right.kind)
      ) ||
      compareText(left.evidence.id, right.evidence.id)
    );
  });
  const content = {
    schemaVersion: 1 as const,
    previousBatchHash: parsed.previousBatchHash,
    exportedAt: parsed.exportedAt,
    records
  };
  return deepFreeze(
    operationalAuditBatchSchema.parse({
      ...content,
      batchHash: sha256(content)
    })
  );
}

export function createRetentionPolicyProof(
  input: unknown
): RetentionPolicyProof {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Retention policy proof input must be an object.');
  }
  const keys = Object.keys(input).sort();
  if (keys.length !== 2 || keys[0] !== 'evaluatedAt' || keys[1] !== 'policy') {
    throw new TypeError('Retention policy proof input has invalid fields.');
  }
  const record = input as Record<string, unknown>;
  const policy = retentionPolicySchema.parse(record.policy);
  const evaluatedAt = dateInputSchema.parse(record.evaluatedAt);
  return deepFreeze(
    retentionPolicyProofSchema.parse({
      policy,
      evaluatedAt,
      policyHash: sha256(policy)
    })
  );
}

export function createOperationalSloObservation(
  input: unknown
): OperationalSloObservation {
  const content = sloInputSchema.parse(input);
  const id = `slo:${sha256(content)}`;
  return deepFreeze(
    operationalSloObservationSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createOperationalIncident(input: unknown): OperationalIncident {
  const content = incidentInputSchema.parse(input);
  const id = `incident:${sha256(content)}`;
  return deepFreeze(
    operationalIncidentSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}

export function createBackupRestoreDrill(input: unknown): BackupRestoreDrill {
  const content = drillInputSchema.parse(input);
  const id = `drill:${sha256(content)}`;
  return deepFreeze(
    backupRestoreDrillSchema.parse({
      id,
      ...content,
      evidenceHash: sha256({ id, ...content })
    })
  );
}
