import { createHash } from 'node:crypto';
import {
  alertAcknowledgementCommandSchema,
  alertAcknowledgementSchema,
  acknowledgementReasonFamilySchema,
  alertSeveritySchema,
  alertVersionSchema,
  auditEventSchema,
  expectedAlertVersionSchema,
  isoDateTimeSchema,
  monitorTypeSchema,
  operationsActorReferenceSchema,
  publicIdentifierSchema,
  type AlertAcknowledgement,
  type AlertAcknowledgementCommand,
  type AuditEvent
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import { parsePersistedAlert, type PersistedAlert } from './alerts.js';

const alertProjectionDomain = 'project-dino:alert-projection:v1:';
const acknowledgementDomain = 'project-dino:alert-acknowledgement:v1:';

const alertProjectionSchema = z
  .object({
    alertId: publicIdentifierSchema,
    networkId: publicIdentifierSchema,
    assetId: publicIdentifierSchema.nullable(),
    type: monitorTypeSchema,
    severity: alertSeveritySchema,
    evidenceEventId: publicIdentifierSchema.nullable(),
    openedAt: isoDateTimeSchema,
    status: z.enum(['open', 'acknowledged', 'resolved']),
    version: alertVersionSchema,
    acknowledgedAt: isoDateTimeSchema.nullable()
  })
  .strict();

const acknowledgementFingerprintSchema = z
  .object({
    action: z.literal('alert.acknowledged'),
    actorRef: operationsActorReferenceSchema,
    alertId: publicIdentifierSchema,
    expectedVersion: expectedAlertVersionSchema,
    reasonFamily: acknowledgementReasonFamilySchema
  })
  .strict();

type AlertProjection = z.infer<typeof alertProjectionSchema>;
type AcknowledgementFingerprint = z.infer<
  typeof acknowledgementFingerprintSchema
>;

const returnedAlertIdSchema = z.object({ id: publicIdentifierSchema }).strict();

export class AlertNotFoundError extends Error {
  public constructor() {
    super('Alert was not found.');
    this.name = 'AlertNotFoundError';
  }
}

export class AcknowledgementConflictError extends Error {
  public constructor() {
    super('Acknowledgement request conflicts with persisted input.');
    this.name = 'AcknowledgementConflictError';
  }
}

export class StaleAlertVersionError extends Error {
  public constructor() {
    super('Alert is not open at the expected version.');
    this.name = 'StaleAlertVersionError';
  }
}

function canonicalize(value: unknown): string {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`)
    .join(',')}}`;
}

function sha256(domain: string, value: unknown): string {
  return createHash('sha256')
    .update(domain + canonicalize(value), 'utf8')
    .digest('hex');
}

export function hashAlertProjection(input: AlertProjection): string {
  return sha256(alertProjectionDomain, alertProjectionSchema.parse(input));
}

export function hashAcknowledgementInput(
  input: AcknowledgementFingerprint
): string {
  return sha256(
    acknowledgementDomain,
    acknowledgementFingerprintSchema.parse(input)
  );
}

function toAlertProjection(alert: PersistedAlert): AlertProjection {
  return {
    alertId: alert.id,
    networkId: alert.networkId,
    assetId: alert.assetId,
    type: alert.type,
    severity: alert.severity,
    evidenceEventId: alert.evidenceEventId,
    openedAt: alert.openedAt,
    status: alert.status,
    version: alert.version,
    acknowledgedAt: alert.acknowledgedAt
  };
}

async function findAcknowledgementByRequest(
  tx: postgres.TransactionSql,
  requestId: string
): Promise<AlertAcknowledgement | null> {
  const rows = await tx`
    select
      id as "acknowledgementId",
      alert_id as "alertId",
      request_id as "requestId",
      expected_version as "expectedVersion",
      resulting_version as "resultingVersion",
      to_char(
        acknowledged_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ) as "acknowledgedAt",
      reason_family as "reasonFamily",
      actor_ref as "actorRef",
      input_sha256 as "inputHash",
      before_sha256 as "beforeHash",
      after_sha256 as "afterHash",
      audit_event_id as "auditEventId"
    from alert_acknowledgement
    where request_id = ${requestId}
  `;
  return rows[0] ? alertAcknowledgementSchema.parse(rows[0]) : null;
}

async function findPersistedAlertForUpdate(
  tx: postgres.TransactionSql,
  alertId: string
): Promise<PersistedAlert | null> {
  const rows = await tx`
    select
      id,
      network_id,
      asset_id,
      type,
      severity,
      status,
      evidence_event_id,
      opened_at,
      acknowledged_at,
      resolved_at,
      version
    from alert
    where id = ${alertId}
    for update
  `;
  return rows[0] ? parsePersistedAlert(rows[0]) : null;
}

async function updateAlertProjection(
  tx: postgres.TransactionSql,
  alert: PersistedAlert,
  after: AlertProjection
): Promise<void> {
  const rows = await tx`
    update alert set
      status = ${after.status},
      version = ${after.version},
      acknowledged_at = ${after.acknowledgedAt}
    where id = ${alert.id}
      and status = 'open'
      and version = ${alert.version}
    returning id
  `;
  if (rows.length !== 1) {
    throw new StaleAlertVersionError();
  }
  returnedAlertIdSchema.parse(rows[0]);
}

async function insertAuditEvent(
  tx: postgres.TransactionSql,
  input: AuditEvent
): Promise<void> {
  const event = auditEventSchema.parse(input);
  await tx`
    insert into audit_event (
      id, schema_version, actor_ref, action, subject_type, subject_id,
      before_sha256, after_sha256, outcome, correlation_id, request_id,
      occurred_at
    ) values (
      ${event.id}, ${event.schemaVersion}, ${event.actorRef}, ${event.action},
      ${event.subjectType}, ${event.subjectId}, ${event.beforeHash},
      ${event.afterHash}, ${event.outcome}, ${event.requestId},
      ${event.requestId}, ${event.occurredAt}
    )
  `;
}

async function insertAcknowledgement(
  tx: postgres.TransactionSql,
  input: AlertAcknowledgement
): Promise<AlertAcknowledgement> {
  const acknowledgement = alertAcknowledgementSchema.parse(input);
  const rows = await tx`
    insert into alert_acknowledgement (
      id, alert_id, request_id, actor_ref, reason_family, expected_version,
      resulting_version, acknowledged_at, input_sha256, before_sha256,
      after_sha256, audit_event_id
    ) values (
      ${acknowledgement.acknowledgementId}, ${acknowledgement.alertId},
      ${acknowledgement.requestId}, ${acknowledgement.actorRef},
      ${acknowledgement.reasonFamily}, ${acknowledgement.expectedVersion},
      ${acknowledgement.resultingVersion}, ${acknowledgement.acknowledgedAt},
      ${acknowledgement.inputHash}, ${acknowledgement.beforeHash},
      ${acknowledgement.afterHash}, ${acknowledgement.auditEventId}
    ) returning
      id as "acknowledgementId",
      alert_id as "alertId",
      request_id as "requestId",
      expected_version as "expectedVersion",
      resulting_version as "resultingVersion",
      to_char(
        acknowledged_at at time zone 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'
      ) as "acknowledgedAt",
      reason_family as "reasonFamily",
      actor_ref as "actorRef",
      input_sha256 as "inputHash",
      before_sha256 as "beforeHash",
      after_sha256 as "afterHash",
      audit_event_id as "auditEventId"
  `;
  return alertAcknowledgementSchema.parse(rows[0]);
}

export class PostgresOperationsSecurityRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async acknowledge(
    input: AlertAcknowledgementCommand
  ): Promise<AlertAcknowledgement> {
    const command = alertAcknowledgementCommandSchema.parse(input);
    const canonicalRequestId = command.requestId.toLowerCase();
    const acknowledgementTime = new Date(command.acknowledgedAt);
    const canonicalAcknowledgedAt = acknowledgementTime.toISOString();
    return this.#sql.begin(async (tx) => {
      await tx`
        select pg_advisory_xact_lock(hashtextextended(${canonicalRequestId}, 0))
      `;
      const replay = await findAcknowledgementByRequest(tx, canonicalRequestId);
      const fingerprint = hashAcknowledgementInput({
        action: 'alert.acknowledged',
        actorRef: command.actorRef,
        alertId: command.alertId,
        expectedVersion: command.expectedVersion,
        reasonFamily: command.reasonFamily
      });
      if (replay) {
        if (replay.inputHash !== fingerprint) {
          throw new AcknowledgementConflictError();
        }
        return replay;
      }

      const alert = await findPersistedAlertForUpdate(tx, command.alertId);
      if (!alert) {
        throw new AlertNotFoundError();
      }
      if (
        alert.status !== 'open' ||
        alert.version !== command.expectedVersion
      ) {
        throw new StaleAlertVersionError();
      }
      if (acknowledgementTime.valueOf() < new Date(alert.openedAt).valueOf()) {
        throw new RangeError('Acknowledgement time predates the alert.');
      }

      const beforeHash = hashAlertProjection(toAlertProjection(alert));
      const resultingVersion = alert.version + 1;
      const after: AlertProjection = {
        ...toAlertProjection(alert),
        status: 'acknowledged',
        version: resultingVersion,
        acknowledgedAt: canonicalAcknowledgedAt
      };
      const afterHash = hashAlertProjection(after);
      const acknowledgementId = `ack:${canonicalRequestId}`;
      const auditEventId = `audit:${canonicalRequestId}`;

      await updateAlertProjection(tx, alert, after);
      await insertAuditEvent(tx, {
        schemaVersion: 1,
        id: auditEventId,
        actorRef: command.actorRef,
        action: 'alert.acknowledged',
        subjectType: 'alert',
        subjectId: alert.id,
        beforeHash,
        afterHash,
        outcome: 'accepted',
        requestId: canonicalRequestId,
        occurredAt: canonicalAcknowledgedAt
      });
      return insertAcknowledgement(tx, {
        acknowledgementId,
        alertId: alert.id,
        requestId: canonicalRequestId,
        actorRef: command.actorRef,
        reasonFamily: command.reasonFamily,
        expectedVersion: alert.version,
        resultingVersion,
        acknowledgedAt: canonicalAcknowledgedAt,
        inputHash: fingerprint,
        beforeHash,
        afterHash,
        auditEventId
      });
    });
  }
}

export interface OperationsSecurityRepositoryConnection {
  close(): Promise<void>;
  repository: PostgresOperationsSecurityRepository;
}

export function connectOperationsSecurityRepository(
  databaseUrl: string
): OperationsSecurityRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 2 });
  return {
    repository: new PostgresOperationsSecurityRepository(sql),
    close: async () => sql.end()
  };
}
