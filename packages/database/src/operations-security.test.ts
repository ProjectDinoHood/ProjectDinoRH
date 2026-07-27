import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import type { AlertAcknowledgementCommand } from '@project-dino/contracts';
import {
  AcknowledgementConflictError,
  AlertNotFoundError,
  hashAcknowledgementInput,
  hashAlertProjection,
  PostgresOperationsSecurityRepository,
  StaleAlertVersionError
} from './operations-security.js';

const command: AlertAcknowledgementCommand = {
  alertId: 'alert:code:synthetic',
  actorRef: 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
  requestId: '018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
  expectedVersion: 0,
  reasonFamily: 'investigation_started',
  acknowledgedAt: '2026-07-14T00:01:10.000Z'
};

const persistedAcknowledgement = {
  acknowledgementId: 'ack:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
  alertId: command.alertId,
  requestId: command.requestId,
  expectedVersion: 0,
  resultingVersion: 1,
  acknowledgedAt: command.acknowledgedAt,
  reasonFamily: command.reasonFamily,
  actorRef: command.actorRef,
  inputHash: hashAcknowledgementInput({
    action: 'alert.acknowledged',
    actorRef: command.actorRef,
    alertId: command.alertId,
    expectedVersion: command.expectedVersion,
    reasonFamily: command.reasonFamily
  }),
  beforeHash: 'a'.repeat(64),
  afterHash: 'b'.repeat(64),
  auditEventId: 'audit:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a'
};

const persistedAcknowledgementRow = { ...persistedAcknowledgement };

function createRecordingSql(rowsByQuery: {
  acknowledgement: unknown[];
  advisory: unknown[];
  alert: unknown[];
  update?: unknown[];
}) {
  const calls: string[] = [];
  const values: unknown[][] = [];
  const transaction = (
    strings: TemplateStringsArray,
    ...interpolatedValues: unknown[]
  ) => {
    const sqlText = strings.join('?').replace(/\s+/g, ' ').trim();
    const normalizedSqlText = sqlText.toLowerCase();
    calls.push(sqlText);
    values.push(interpolatedValues);
    if (normalizedSqlText.includes('pg_advisory_xact_lock')) {
      return Promise.resolve(rowsByQuery.advisory);
    }
    if (
      normalizedSqlText.startsWith('select') &&
      normalizedSqlText.includes('from alert_acknowledgement')
    ) {
      return Promise.resolve(rowsByQuery.acknowledgement);
    }
    if (
      normalizedSqlText.startsWith('select') &&
      normalizedSqlText.includes('from alert')
    ) {
      return Promise.resolve(rowsByQuery.alert);
    }
    if (normalizedSqlText.startsWith('update alert')) {
      return Promise.resolve(
        rowsByQuery.update ?? [{ id: interpolatedValues[3] }]
      );
    }
    if (normalizedSqlText.startsWith('insert into audit_event')) {
      return Promise.resolve([]);
    }
    if (normalizedSqlText.startsWith('insert into alert_acknowledgement')) {
      return Promise.resolve([
        {
          acknowledgementId: interpolatedValues[0],
          alertId: interpolatedValues[1],
          requestId: interpolatedValues[2],
          actorRef: interpolatedValues[3],
          reasonFamily: interpolatedValues[4],
          expectedVersion: interpolatedValues[5],
          resultingVersion: interpolatedValues[6],
          acknowledgedAt: new Date(String(interpolatedValues[7])).toISOString(),
          inputHash: interpolatedValues[8],
          beforeHash: interpolatedValues[9],
          afterHash: interpolatedValues[10],
          auditEventId: interpolatedValues[11]
        }
      ]);
    }
    return Promise.resolve([]);
  };
  const sql = Object.assign(transaction, {
    begin: (callback: (tx: typeof transaction) => Promise<unknown>) =>
      callback(transaction)
  }) as unknown as postgres.Sql;

  return { calls, sql, values };
}

const persistedAlertRow = {
  id: command.alertId,
  network_id: 'rh-chain',
  asset_id: 'asset-a',
  type: 'code',
  severity: 'critical',
  status: 'open',
  evidence_event_id: 'event:synthetic:100:0',
  opened_at: '2026-07-14T00:00:10.000Z',
  acknowledged_at: null,
  resolved_at: null,
  version: command.expectedVersion
} as const;

describe('operations security hashing', () => {
  it('hashes only the versioned allowlisted alert projection', () => {
    expect(
      hashAlertProjection({
        alertId: 'alert:code:synthetic',
        networkId: 'rh-chain',
        assetId: 'asset-a',
        type: 'code',
        severity: 'critical',
        evidenceEventId: 'event:synthetic:100:0',
        openedAt: '2026-07-14T00:00:10.000Z',
        status: 'open',
        version: 0,
        acknowledgedAt: null
      })
    ).toBe('33257acd6f88efc394dec5c45ee84b0ba809cd38c1e9293eea9cba17cf323dbc');
  });

  it('hashes the versioned acknowledgement fingerprint', () => {
    expect(
      hashAcknowledgementInput({
        action: 'alert.acknowledged',
        actorRef: 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
        alertId: 'alert:code:synthetic',
        expectedVersion: 0,
        reasonFamily: 'investigation_started'
      })
    ).toBe('7959671ded5b14a33962e3ebfea73719d5bf0c49405c50dd358310efa50b286e');
  });

  it('rejects acknowledgement fingerprint fields outside the allowlist', () => {
    const inputWithExtraField = {
      action: 'alert.acknowledged',
      actorRef: 'ops:018f6f4f-4e26-7e9a-9f3f-42f951c9f47a',
      alertId: 'alert:code:synthetic',
      expectedVersion: 0,
      reasonFamily: 'investigation_started',
      extra: 'not allowlisted'
    };

    expect(() =>
      hashAcknowledgementInput(
        inputWithExtraField as Parameters<typeof hashAcknowledgementInput>[0]
      )
    ).toThrow(/unrecognized key/i);
  });
});

describe('alert acknowledgement persistence', () => {
  it('serializes the request before reading replay state', async () => {
    const { calls, sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(repository.acknowledge(command)).rejects.toBeInstanceOf(
      AlertNotFoundError
    );

    expect(calls[0]).toContain('pg_advisory_xact_lock');
    expect(calls[1]).toContain('from alert_acknowledgement');
    expect(calls[2]).toContain('from alert');
  });

  it('returns an exact persisted replay before reading the alert', async () => {
    const { calls, sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [persistedAcknowledgementRow],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(
      repository.acknowledge({
        ...command,
        acknowledgedAt: '2026-07-14T00:01:11.000Z'
      })
    ).resolves.toEqual(persistedAcknowledgement);
    expect(calls.some((sqlText) => /from alert\b/.test(sqlText))).toBe(false);
  });

  it('returns a lowercase persisted replay for an uppercase request ID before alert access', async () => {
    const canonicalRequestId = command.requestId;
    const { calls, sql, values } = createRecordingSql({
      advisory: [],
      acknowledgement: [persistedAcknowledgementRow],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(
      repository.acknowledge({
        ...command,
        requestId: canonicalRequestId.toUpperCase(),
        acknowledgedAt: '2026-07-14T00:01:11.000Z'
      })
    ).resolves.toEqual(persistedAcknowledgement);

    expect(calls).toEqual([
      expect.stringContaining('pg_advisory_xact_lock'),
      expect.stringContaining('from alert_acknowledgement')
    ]);
    expect(values).toEqual([[canonicalRequestId], [canonicalRequestId]]);
    expect(
      calls.some(
        (sqlText) =>
          /from alert\b/.test(sqlText) ||
          sqlText.startsWith('update alert') ||
          sqlText.startsWith('insert into')
      )
    ).toBe(false);
  });

  it('rejects a replay whose input fingerprint differs', async () => {
    const { sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [
        { ...persistedAcknowledgementRow, inputHash: 'c'.repeat(64) }
      ],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(repository.acknowledge(command)).rejects.toBeInstanceOf(
      AcknowledgementConflictError
    );
  });

  it('rejects an invalid command before beginning a transaction', async () => {
    const { calls, sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    const commandWithExtraField = { ...command, reason: 'private detail' };
    await expect(
      repository.acknowledge(
        commandWithExtraField as AlertAcknowledgementCommand
      )
    ).rejects.toThrow(/unrecognized key/i);
    expect(calls).toEqual([]);
  });

  it('rejects a replay row with extra fields', async () => {
    const { sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [{ ...persistedAcknowledgementRow, privateNote: 'no' }],
      alert: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(repository.acknowledge(command)).rejects.toThrow(
      /unrecognized key/i
    );
  });

  it('canonicalizes uppercase request IDs for the full transaction flow', async () => {
    const canonicalRequestId = command.requestId;
    const { calls, sql, values } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: [persistedAlertRow]
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    const acknowledgement = await repository.acknowledge({
      ...command,
      requestId: canonicalRequestId.toUpperCase()
    });

    expect(acknowledgement).toMatchObject({
      acknowledgementId: `ack:${canonicalRequestId}`,
      auditEventId: `audit:${canonicalRequestId}`,
      requestId: canonicalRequestId
    });

    const advisoryCall = calls.findIndex((sqlText) =>
      sqlText.includes('pg_advisory_xact_lock')
    );
    const replayCall = calls.findIndex((sqlText) =>
      sqlText.includes('from alert_acknowledgement')
    );
    const auditCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into audit_event')
    );
    const acknowledgementCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into alert_acknowledgement')
    );

    expect(values[advisoryCall]).toEqual([canonicalRequestId]);
    expect(values[replayCall]).toEqual([canonicalRequestId]);
    expect(values[auditCall]?.[0]).toBe(`audit:${canonicalRequestId}`);
    expect(values[auditCall]?.[9]).toBe(canonicalRequestId);
    expect(values[auditCall]?.[10]).toBe(canonicalRequestId);
    expect(values[acknowledgementCall]?.[0]).toBe(`ack:${canonicalRequestId}`);
    expect(values[acknowledgementCall]?.[2]).toBe(canonicalRequestId);
    expect(calls).toEqual([
      expect.stringContaining('select pg_advisory_xact_lock'),
      expect.stringContaining('from alert_acknowledgement'),
      expect.stringContaining('from alert'),
      expect.stringContaining('update alert'),
      expect.stringContaining('insert into audit_event'),
      expect.stringContaining('insert into alert_acknowledgement')
    ]);
    expect(calls[acknowledgementCall]).toContain(
      'returning id as "acknowledgementId", alert_id as "alertId", request_id as "requestId", expected_version as "expectedVersion", resulting_version as "resultingVersion", to_char( acknowledged_at at time zone \'UTC\', \'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"\' ) as "acknowledgedAt", reason_family as "reasonFamily", actor_ref as "actorRef", input_sha256 as "inputHash", before_sha256 as "beforeHash", after_sha256 as "afterHash", audit_event_id as "auditEventId"'
    );
  });

  it('canonicalizes an offset acknowledgement timestamp throughout the transaction', async () => {
    const { calls, sql, values } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: [persistedAlertRow]
    });
    const repository = new PostgresOperationsSecurityRepository(sql);
    const acknowledgedAt = '2026-07-14T00:01:10.120Z';
    const acknowledgement = await repository.acknowledge({
      ...command,
      acknowledgedAt: '2026-07-14T05:31:10.120+05:30'
    });
    const afterHash = hashAlertProjection({
      alertId: persistedAlertRow.id,
      networkId: persistedAlertRow.network_id,
      assetId: persistedAlertRow.asset_id,
      type: persistedAlertRow.type,
      severity: persistedAlertRow.severity,
      evidenceEventId: persistedAlertRow.evidence_event_id,
      openedAt: persistedAlertRow.opened_at,
      status: 'acknowledged',
      version: 1,
      acknowledgedAt
    });
    const auditCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into audit_event')
    );
    const acknowledgementCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into alert_acknowledgement')
    );
    const updateCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('update alert')
    );

    expect(acknowledgement.acknowledgedAt).toBe(acknowledgedAt);
    expect(values[updateCall]?.[2]).toBe(acknowledgedAt);
    expect(values[auditCall]?.[7]).toBe(afterHash);
    expect(values[auditCall]?.[11]).toBe(acknowledgedAt);
    expect(values[acknowledgementCall]?.[7]).toBe(acknowledgedAt);
    expect(values[acknowledgementCall]?.[10]).toBe(afterHash);
  });

  it('rejects an offset acknowledgement timestamp whose instant predates the alert', async () => {
    const { calls, sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: [persistedAlertRow]
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(
      repository.acknowledge({
        ...command,
        acknowledgedAt: '2026-07-14T04:00:09.000+04:00'
      })
    ).rejects.toThrow('Acknowledgement time predates the alert.');

    expect(calls.some((sqlText) => sqlText.startsWith('update alert'))).toBe(
      false
    );
    expect(
      calls.some((sqlText) => sqlText.startsWith('insert into audit_event'))
    ).toBe(false);
    expect(
      calls.some((sqlText) =>
        sqlText.startsWith('insert into alert_acknowledgement')
      )
    ).toBe(false);
  });

  it('canonicalizes finer-than-millisecond acknowledgement input before persistence and return', async () => {
    const { calls, sql, values } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: [persistedAlertRow]
    });
    const repository = new PostgresOperationsSecurityRepository(sql);
    const acknowledgedAt = '2026-07-14T00:01:10.123Z';
    const acknowledgement = await repository.acknowledge({
      ...command,
      acknowledgedAt: '2026-07-14T00:01:10.123456Z'
    });
    const updateCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('update alert')
    );
    const auditCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into audit_event')
    );
    const acknowledgementCall = calls.findIndex((sqlText) =>
      sqlText.startsWith('insert into alert_acknowledgement')
    );

    expect(acknowledgement.acknowledgedAt).toBe(acknowledgedAt);
    expect(values[updateCall]?.[2]).toBe(acknowledgedAt);
    expect(values[auditCall]?.[11]).toBe(acknowledgedAt);
    expect(values[acknowledgementCall]?.[7]).toBe(acknowledgedAt);
  });

  it('throws on a zero-row guarded update without writing audit or acknowledgement rows', async () => {
    const { calls, sql } = createRecordingSql({
      advisory: [],
      acknowledgement: [],
      alert: [persistedAlertRow],
      update: []
    });
    const repository = new PostgresOperationsSecurityRepository(sql);

    await expect(repository.acknowledge(command)).rejects.toBeInstanceOf(
      StaleAlertVersionError
    );

    expect(
      calls.some((sqlText) => sqlText.startsWith('insert into audit_event'))
    ).toBe(false);
    expect(
      calls.some((sqlText) =>
        sqlText.startsWith('insert into alert_acknowledgement')
      )
    ).toBe(false);
  });
});
