import { describe, expect, it } from 'vitest';
import { operationalAlertSchema } from '@project-dino/contracts';
import {
  openAlertQuerySchema,
  parsePersistedAlert,
  connectAlertRepository,
  PostgresAlertRepository,
  sameAlertOccurrence
} from './alerts.js';

const openAlert = {
  id: 'alert:code:synthetic',
  networkId: 'network:synthetic',
  assetId: 'asset:synthetic',
  type: 'code' as const,
  severity: 'critical' as const,
  status: 'open' as const,
  evidenceEventId: 'event:synthetic:100:0',
  openedAt: '2026-07-14T00:00:10.000Z'
};

const acknowledgedRow = {
  id: openAlert.id,
  network_id: openAlert.networkId,
  asset_id: openAlert.assetId,
  type: openAlert.type,
  severity: openAlert.severity,
  status: 'acknowledged',
  evidence_event_id: openAlert.evidenceEventId,
  opened_at: openAlert.openedAt,
  acknowledged_at: '2026-07-14T00:01:10.000Z',
  resolved_at: null,
  version: 1
};

function repositoryReturning(row: Record<string, unknown>) {
  const calls: unknown[][] = [];
  const sql = {
    unsafe: (...input: unknown[]) => {
      calls.push(input);
      return Promise.resolve([row]);
    }
  } as unknown as ConstructorParameters<typeof PostgresAlertRepository>[0];

  return { calls, repository: new PostgresAlertRepository(sql) };
}

function repositoryWithPersistedConflict(row: Record<string, unknown>) {
  const sql = Object.assign(() => Promise.resolve([]), {
    begin: async (callback: (transaction: unknown) => Promise<unknown>) =>
      callback(sql),
    unsafe: () => Promise.resolve([row])
  }) as unknown as ConstructorParameters<typeof PostgresAlertRepository>[0];
  return new PostgresAlertRepository(sql);
}

function createRecordingSql(options: {
  alertInsert: Record<string, unknown>[];
  persistedAlert?: Record<string, unknown>[];
}) {
  const calls: string[] = [];
  const sql = Object.assign(
    (strings: TemplateStringsArray) => {
      const query = strings.join('?');
      calls.push(query);
      return Promise.resolve(
        query.includes('insert into alert') ? options.alertInsert : []
      );
    },
    {
      begin: async (callback: (transaction: unknown) => Promise<unknown>) =>
        callback(sql),
      unsafe: (query: string) => {
        if (
          query ===
          `\n  id,\n  network_id,\n  asset_id,\n  type,\n  severity,\n  status,\n  evidence_event_id,\n  opened_at,\n  acknowledged_at,\n  resolved_at,\n  version\n`
        ) {
          return query;
        }
        calls.push(query);
        return Promise.resolve(options.persistedAlert ?? []);
      }
    }
  ) as unknown as ConstructorParameters<typeof PostgresAlertRepository>[0];

  return { calls, sql };
}

describe('alert persistence query', () => {
  it('defaults to a bounded result set', () => {
    expect(openAlertQuerySchema.parse({})).toEqual({ limit: 100 });
  });

  it('accepts an optional asset filter and bounded limit', () => {
    expect(
      openAlertQuerySchema.parse({
        assetId: 'asset:synthetic',
        limit: 25
      })
    ).toMatchObject({ assetId: 'asset:synthetic', limit: 25 });
  });

  it('rejects invalid identifiers, unbounded limits, and extra fields', () => {
    expect(() =>
      openAlertQuerySchema.parse({ networkId: 'invalid network' })
    ).toThrow();
    expect(() =>
      openAlertQuerySchema.parse({ networkId: 'network:synthetic', limit: 201 })
    ).toThrow();
    expect(() =>
      openAlertQuerySchema.parse({
        networkId: 'network:synthetic',
        privateNote: 'not allowed'
      })
    ).toThrow();
  });

  it('parses acknowledged persisted rows without broadening public alerts', () => {
    const persisted = parsePersistedAlert(acknowledgedRow);

    expect(persisted).toMatchObject({ status: 'acknowledged', version: 1 });
    expect(() =>
      operationalAlertSchema.parse({
        ...openAlert,
        status: persisted.status
      })
    ).toThrow();
  });

  it('keeps public find-by-id queries open-only', async () => {
    const { calls, repository } = repositoryReturning({
      ...acknowledgedRow,
      status: 'open',
      acknowledged_at: null,
      version: 0
    });

    await expect(repository.findById(openAlert.id)).resolves.toEqual(openAlert);
    expect(calls[0]?.[0]).toContain("where id = $1 and status = 'open'");
  });

  it('compares alert occurrences without lifecycle state', () => {
    const acknowledgedPersistedAlert = parsePersistedAlert(acknowledgedRow);

    expect(sameAlertOccurrence(openAlert, acknowledgedPersistedAlert)).toBe(
      true
    );
  });

  it('keeps a monitoring replay unchanged after acknowledgement', async () => {
    const repository = repositoryWithPersistedConflict(acknowledgedRow);

    await expect(repository.store(openAlert)).resolves.toEqual({
      alert: openAlert,
      status: 'unchanged'
    });
  });

  it('exposes an outbox repository from an alert connection', () => {
    const connection = connectAlertRepository(
      'postgresql://postgres@127.0.0.1:5432/project_dino_test'
    );

    expect(connection.outbox).toBeDefined();
    void connection.close();
  });

  it('inserts the canonical outbox envelope in the alert transaction', async () => {
    const persistedAlertRow = {
      ...acknowledgedRow,
      status: 'open',
      acknowledged_at: null,
      resolved_at: null,
      version: 0
    };
    const { calls, sql } = createRecordingSql({
      alertInsert: [persistedAlertRow]
    });
    const repository = new PostgresAlertRepository(sql);

    await expect(repository.store(openAlert)).resolves.toEqual({
      alert: openAlert,
      status: 'inserted'
    });

    expect(calls).toEqual([
      expect.stringContaining('insert into alert'),
      expect.stringContaining('insert into notification_outbox')
    ]);
  });

  it('does not enqueue a second notification for an exact replay', async () => {
    const persistedAlertRow = {
      ...acknowledgedRow,
      status: 'open',
      acknowledged_at: null,
      resolved_at: null,
      version: 0
    };
    const { calls, sql } = createRecordingSql({
      alertInsert: [],
      persistedAlert: [persistedAlertRow]
    });

    await expect(
      new PostgresAlertRepository(sql).store(openAlert)
    ).resolves.toEqual({
      alert: openAlert,
      status: 'unchanged'
    });
    expect(calls.some((query) => query.includes('notification_outbox'))).toBe(
      false
    );
  });
});
