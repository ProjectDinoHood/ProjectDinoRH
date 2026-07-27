import {
  alertVersionSchema,
  createNotificationEnvelope,
  isoDateTimeSchema,
  operationalAlertSchema,
  publicIdentifierSchema,
  type OperationalAlert
} from '@project-dino/contracts';
import postgres from 'postgres';
import { z } from 'zod';
import { databaseUrlSchema } from './config.js';
import {
  insertNotificationOutbox,
  PostgresNotificationOutboxRepository
} from './notifications.js';

export const openAlertQuerySchema = z
  .object({
    networkId: publicIdentifierSchema.optional(),
    assetId: publicIdentifierSchema.optional(),
    limit: z.number().int().min(1).max(200).default(100)
  })
  .strict();

export interface OpenAlertQuery {
  assetId?: string;
  limit?: number;
  networkId?: string;
}

export interface AlertPersistenceResult {
  alert: OperationalAlert;
  status: 'inserted' | 'unchanged';
}

const timestampSchema = z
  .union([z.date(), isoDateTimeSchema])
  .transform((value) =>
    value instanceof Date ? value.toISOString() : new Date(value).toISOString()
  );

const persistedAlertRowSchema = z
  .object({
    id: operationalAlertSchema.shape.id,
    network_id: operationalAlertSchema.shape.networkId,
    asset_id: operationalAlertSchema.shape.assetId,
    type: operationalAlertSchema.shape.type,
    severity: operationalAlertSchema.shape.severity,
    status: z.enum(['open', 'acknowledged', 'resolved']),
    evidence_event_id: operationalAlertSchema.shape.evidenceEventId,
    opened_at: timestampSchema,
    acknowledged_at: timestampSchema.nullable(),
    resolved_at: timestampSchema.nullable(),
    version: alertVersionSchema
  })
  .strict();

export type PersistedAlert = {
  acknowledgedAt: string | null;
  assetId: string | null;
  evidenceEventId: string | null;
  id: string;
  networkId: string;
  openedAt: string;
  resolvedAt: string | null;
  severity: OperationalAlert['severity'];
  status: 'open' | 'acknowledged' | 'resolved';
  type: OperationalAlert['type'];
  version: number;
};

export function parsePersistedAlert(row: unknown): PersistedAlert {
  const parsed = persistedAlertRowSchema.parse(row);
  return {
    id: parsed.id,
    networkId: parsed.network_id,
    assetId: parsed.asset_id,
    type: parsed.type,
    severity: parsed.severity,
    status: parsed.status,
    evidenceEventId: parsed.evidence_event_id,
    openedAt: parsed.opened_at,
    acknowledgedAt: parsed.acknowledged_at,
    resolvedAt: parsed.resolved_at,
    version: parsed.version
  };
}

function parseRow(row: unknown): OperationalAlert {
  return toOperationalAlert(parsePersistedAlert(row));
}

function toOperationalAlert(alert: PersistedAlert): OperationalAlert {
  return operationalAlertSchema.parse({
    id: alert.id,
    networkId: alert.networkId,
    assetId: alert.assetId,
    type: alert.type,
    severity: alert.severity,
    status: alert.status,
    evidenceEventId: alert.evidenceEventId,
    openedAt: alert.openedAt
  });
}

export function sameAlertOccurrence(
  left: Pick<
    PersistedAlert,
    | 'id'
    | 'networkId'
    | 'assetId'
    | 'type'
    | 'severity'
    | 'evidenceEventId'
    | 'openedAt'
  >,
  right: Pick<
    PersistedAlert,
    | 'id'
    | 'networkId'
    | 'assetId'
    | 'type'
    | 'severity'
    | 'evidenceEventId'
    | 'openedAt'
  >
): boolean {
  return (
    left.id === right.id &&
    left.networkId === right.networkId &&
    left.assetId === right.assetId &&
    left.type === right.type &&
    left.severity === right.severity &&
    left.evidenceEventId === right.evidenceEventId &&
    left.openedAt === right.openedAt
  );
}

const selection = `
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
`;

export class PostgresAlertRepository {
  readonly #sql: postgres.Sql;

  public constructor(sql: postgres.Sql) {
    this.#sql = sql;
  }

  public async findById(id: string): Promise<OperationalAlert | null> {
    const validId = publicIdentifierSchema.parse(id);
    const rows = await this.#sql.unsafe(
      `select ${selection} from alert where id = $1 and status = 'open' limit 1`,
      [validId]
    );
    return rows[0] ? parseRow(rows[0]) : null;
  }

  public async findPersistedById(id: string): Promise<PersistedAlert | null> {
    const validId = publicIdentifierSchema.parse(id);
    const rows = await this.#sql.unsafe(
      `select ${selection} from alert where id = $1 limit 1`,
      [validId]
    );
    return rows[0] ? parsePersistedAlert(rows[0]) : null;
  }

  public async store(input: OperationalAlert): Promise<AlertPersistenceResult> {
    const alert = operationalAlertSchema.parse(input);
    return this.#sql.begin(async (transaction) => {
      const rows = await transaction`
      insert into alert (
        id, network_id, asset_id, type, severity, status,
        evidence_event_id, opened_at
      ) select
        ${alert.id}, ${alert.networkId}, ${alert.assetId}, ${alert.type},
        ${alert.severity}, ${alert.status}, ${alert.evidenceEventId},
        ${alert.openedAt}
      where (
        cast(${alert.assetId} as text) is null
        or exists (
          select 1 from asset
          where id = ${alert.assetId} and network_id = ${alert.networkId}
        )
      ) and (
        cast(${alert.evidenceEventId} as text) is null
        or exists (
          select 1 from chain_event
          where id = ${alert.evidenceEventId}
            and network_id = ${alert.networkId}
            and asset_id is not distinct from ${alert.assetId}
        )
      )
      on conflict (id) do nothing
      returning ${transaction.unsafe(selection)}
    `;
      if (rows[0]) {
        const inserted = parseRow(rows[0]);
        await insertNotificationOutbox(
          transaction as unknown as postgres.Sql,
          createNotificationEnvelope({
            alert: inserted,
            enqueuedAt: inserted.openedAt
          })
        );
        return { alert: inserted, status: 'inserted' };
      }

      const currentRows = await transaction.unsafe(
        `select ${selection} from alert where id = $1 limit 1`,
        [alert.id]
      );
      const current = currentRows[0]
        ? parsePersistedAlert(currentRows[0])
        : null;
      if (!current) {
        throw new Error('Alert provenance does not match public records.');
      }
      if (!sameAlertOccurrence(current, alert)) {
        throw new Error('Alert replay conflicts with persisted evidence.');
      }
      return { alert, status: 'unchanged' };
    });
  }

  public async listOpen(input: OpenAlertQuery): Promise<OperationalAlert[]> {
    const query = openAlertQuerySchema.parse(input);
    const networkFilter = query.networkId
      ? this.#sql`and network_id = ${query.networkId}`
      : this.#sql``;
    const assetFilter = query.assetId
      ? this.#sql`and asset_id = ${query.assetId}`
      : this.#sql``;
    const rows = await this.#sql`
      select ${this.#sql.unsafe(selection)}
      from alert
      where status = 'open'
        ${networkFilter}
        ${assetFilter}
      order by
        case severity when 'critical' then 0 else 1 end,
        opened_at desc,
        network_id asc,
        id asc
      limit ${query.limit}
    `;
    return rows.map(parseRow);
  }
}

export interface AlertRepositoryConnection {
  close(): Promise<void>;
  outbox: PostgresNotificationOutboxRepository;
  repository: PostgresAlertRepository;
}

export function connectAlertRepository(
  databaseUrl: string
): AlertRepositoryConnection {
  const sql = postgres(databaseUrlSchema.parse(databaseUrl), { max: 1 });
  return {
    repository: new PostgresAlertRepository(sql),
    outbox: new PostgresNotificationOutboxRepository(sql),
    close: async () => sql.end()
  };
}
