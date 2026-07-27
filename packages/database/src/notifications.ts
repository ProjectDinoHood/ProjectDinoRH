import {
  createOperationalIncident,
  notificationEnvelopePayloadSchema,
  notificationEnvelopeSchema,
  operationalIncidentSchema,
  operationalNotificationDeliveryResultSchema,
  publicIdentifierSchema,
  type NotificationEnvelope,
  type OperationalIncident,
  type OperationalNotificationDeliveryResult
} from '@project-dino/contracts';
import type postgres from 'postgres';
import { z } from 'zod';

const timestampSchema = z
  .union([z.date(), z.string().datetime({ offset: true })])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export class OperationalNotificationClockError extends Error {
  public constructor() {
    super('Operational notification clock is invalid.');
    this.name = 'OperationalNotificationClockError';
  }
}

export class OperationalNotificationIncidentStoreError extends Error {
  public constructor() {
    super('Operational notification incident persistence failed.');
    this.name = 'OperationalNotificationIncidentStoreError';
  }
}

export type OperationalNotificationDeliveryPort = Readonly<{
  deliver(
    input: Readonly<{
      envelope: NotificationEnvelope;
      idempotencyKey: string;
      signal: AbortSignal;
    }>
  ): Promise<unknown>;
}>;

export type OperationalIncidentStorePort = Readonly<{
  storeIncident(input: OperationalIncident): Promise<OperationalIncident>;
}>;

const deliveryInputSchema = z
  .object({
    envelope: notificationEnvelopeSchema,
    delivery: z.custom<OperationalNotificationDeliveryPort>(
      (value) =>
        value !== null &&
        (typeof value === 'object' || typeof value === 'function') &&
        typeof (value as { deliver?: unknown }).deliver === 'function'
    ),
    incidents: z.custom<OperationalIncidentStorePort>(
      (value) =>
        value !== null &&
        (typeof value === 'object' || typeof value === 'function') &&
        typeof (value as { storeIncident?: unknown }).storeIncident ===
          'function'
    ),
    maxAttempts: z.number().int().min(1).max(10),
    retryDelayMs: z.number().int().min(0).max(60_000),
    timeoutMs: z.number().int().min(50).max(5_000),
    clock: z.custom<() => Date>((value) => typeof value === 'function'),
    delay: z.custom<(milliseconds: number) => Promise<void>>(
      (value) => typeof value === 'function'
    )
  })
  .strict();

const canonicalClockDateSchema = z
  .date()
  .refine((value) => !isNaN(value.getTime()));

export async function deliverOperationalNotification(
  input: Readonly<{
    envelope: NotificationEnvelope;
    delivery: OperationalNotificationDeliveryPort;
    incidents: OperationalIncidentStorePort;
    maxAttempts: number;
    retryDelayMs: number;
    timeoutMs: number;
    clock: () => Date;
    delay: (milliseconds: number) => Promise<void>;
  }>
): Promise<OperationalNotificationDeliveryResult> {
  const parsed = deliveryInputSchema.parse(input);
  const canonicalEnvelope = deepFreeze(parsed.envelope);
  const notificationId = canonicalEnvelope.id;
  const incidentSeverity =
    canonicalEnvelope.alert.severity === 'critical' ? 'critical' : 'low';
  const deliver = parsed.delivery.deliver.bind(parsed.delivery);
  const storeIncident = parsed.incidents.storeIncident.bind(parsed.incidents);
  const { clock, delay, maxAttempts, retryDelayMs, timeoutMs } = parsed;
  let finalResult: OperationalNotificationDeliveryResult | undefined;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let clockValue: unknown;
    try {
      clockValue = clock();
    } catch {
      throw new OperationalNotificationClockError();
    }
    const clockResult = canonicalClockDateSchema.safeParse(clockValue);
    if (!clockResult.success) throw new OperationalNotificationClockError();
    const attemptedAt = clockResult.data.toISOString();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let result: OperationalNotificationDeliveryResult | undefined;

    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('Operational notification delivery timed out.'));
        }, timeoutMs);
      });
      const delivery = Promise.resolve().then(() =>
        deliver({
          envelope: canonicalEnvelope,
          idempotencyKey: notificationId,
          signal: controller.signal
        })
      );
      delivery.catch(() => undefined);
      const dependencyResult =
        operationalNotificationDeliveryResultSchema.safeParse(
          await Promise.race([delivery, timeout])
        );
      if (
        dependencyResult.success &&
        dependencyResult.data.notificationId === notificationId
      ) {
        result = dependencyResult.data;
      }
    } catch {
      result = undefined;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }

    if (result?.status === 'delivered') return Object.freeze(result);
    if (result?.status === 'terminal_failure') {
      finalResult = result;
      break;
    }
    if (attempt === maxAttempts - 1) {
      finalResult = operationalNotificationDeliveryResultSchema.parse({
        notificationId,
        status: 'terminal_failure',
        attemptedAt
      });
      break;
    }
    try {
      await delay(retryDelayMs);
    } catch {
      // A failed delay cannot expand the attempt bound.
    }
  }

  if (finalResult === undefined)
    throw new Error('Notification attempt bound failed.');
  const incident = createOperationalIncident({
    severity: incidentSeverity,
    state: 'open',
    openedAt: canonicalEnvelope.enqueuedAt
  });
  try {
    const persisted = operationalIncidentSchema.safeParse(
      await storeIncident(incident)
    );
    if (
      !persisted.success ||
      JSON.stringify(persisted.data) !== JSON.stringify(incident)
    ) {
      throw new Error('Incident persistence result mismatch.');
    }
  } catch {
    throw new OperationalNotificationIncidentStoreError();
  }
  return Object.freeze(finalResult);
}

const persistedNotificationPayloadSchema = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}, notificationEnvelopePayloadSchema);

const persistedNotificationOutboxRowSchema = z
  .object({
    id: notificationEnvelopePayloadSchema.shape.id,
    alert_id: notificationEnvelopePayloadSchema.shape.alert.shape.id,
    schema_version: z.literal(1),
    payload: persistedNotificationPayloadSchema,
    payload_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    enqueued_at: timestampSchema
  })
  .strict()
  .superRefine((row, context) => {
    if (row.id !== row.payload.id) {
      context.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'Outbox row id must match the payload id.'
      });
    }
    if (row.alert_id !== row.payload.alert.id) {
      context.addIssue({
        code: 'custom',
        path: ['alert_id'],
        message: 'Outbox alert id must match the payload alert id.'
      });
    }
    if (row.schema_version !== row.payload.schemaVersion) {
      context.addIssue({
        code: 'custom',
        path: ['schema_version'],
        message: 'Outbox schema version must match the payload schema version.'
      });
    }
  });

export function parseNotificationOutboxRow(row: unknown): NotificationEnvelope {
  const parsed = persistedNotificationOutboxRowSchema.parse(row);
  return notificationEnvelopeSchema.parse({
    ...parsed.payload,
    payloadSha256: parsed.payload_sha256,
    enqueuedAt: parsed.enqueued_at
  });
}

export async function insertNotificationOutbox(
  sql: postgres.Sql,
  envelope: NotificationEnvelope
): Promise<void> {
  const value = notificationEnvelopeSchema.parse(envelope);
  await sql`
    insert into notification_outbox (
      id, alert_id, schema_version, payload, payload_sha256, enqueued_at
    ) values (
      ${value.id}, ${value.alert.id}, ${value.schemaVersion},
      ${JSON.stringify({
        schemaVersion: value.schemaVersion,
        id: value.id,
        alert: value.alert,
        enqueuedAt: value.enqueuedAt
      })}::jsonb,
      ${value.payloadSha256}, ${value.enqueuedAt}
    )
  `;
}

export class PostgresNotificationOutboxRepository {
  public constructor(private readonly sql: postgres.Sql) {}

  public async findByAlertId(
    alertId: string
  ): Promise<NotificationEnvelope | null> {
    const id = publicIdentifierSchema.parse(alertId);
    const rows = await this.sql.unsafe(
      'select id, alert_id, schema_version, payload, payload_sha256, enqueued_at from notification_outbox where alert_id = $1 limit 1',
      [id]
    );
    return rows[0] ? parseNotificationOutboxRow(rows[0]) : null;
  }
}
