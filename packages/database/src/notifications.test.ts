/* eslint-disable @typescript-eslint/no-unsafe-return, @typescript-eslint/only-throw-error, @typescript-eslint/require-await -- Test doubles preserve hostile values and Promise-shaped ports. */
import {
  createNotificationEnvelope,
  createOperationalIncident
} from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  deliverOperationalNotification,
  OperationalNotificationClockError,
  OperationalNotificationIncidentStoreError,
  parseNotificationOutboxRow
} from './notifications.js';
import { PostgresOperationalEvidenceRepository } from './operational-evidence.js';

const envelope = createNotificationEnvelope({
  alert: {
    id: 'alert:code:synthetic',
    networkId: 'network:synthetic',
    assetId: 'asset:synthetic',
    type: 'code',
    severity: 'critical',
    status: 'open',
    evidenceEventId: 'event:synthetic',
    openedAt: '2026-07-14T11:00:00.000Z'
  },
  enqueuedAt: '2026-07-17T00:00:00.000Z'
});

const row = {
  id: envelope.id,
  alert_id: envelope.alert.id,
  schema_version: envelope.schemaVersion,
  payload: {
    schemaVersion: envelope.schemaVersion,
    id: envelope.id,
    alert: envelope.alert,
    enqueuedAt: envelope.enqueuedAt
  },
  payload_sha256: envelope.payloadSha256,
  enqueued_at: new Date(envelope.enqueuedAt)
};

describe('notification outbox database adapter', () => {
  it('projects a valid persisted row into a canonical notification envelope', () => {
    expect(parseNotificationOutboxRow(row)).toEqual(envelope);
  });

  it('parses a JSONB payload returned as postgres.js text', () => {
    expect(
      parseNotificationOutboxRow({
        ...row,
        payload: JSON.stringify(row.payload)
      })
    ).toEqual(envelope);
  });

  it('rejects an outbox row whose payload hash or columns are forged', () => {
    expect(() =>
      parseNotificationOutboxRow({ ...row, private_note: 'no' })
    ).toThrow();
    expect(() =>
      parseNotificationOutboxRow({ ...row, payload_sha256: '0'.repeat(64) })
    ).toThrow();
    expect(() =>
      parseNotificationOutboxRow({
        ...row,
        alert_id: 'alert:code:other'
      })
    ).toThrow();
    expect(() =>
      parseNotificationOutboxRow({ ...row, payload: '{not json}' })
    ).toThrow();
    expect(() =>
      parseNotificationOutboxRow({
        ...row,
        payload: JSON.stringify({ ...row.payload, private_note: 'no' })
      })
    ).toThrow();
  });
});

describe('operational notification delivery', () => {
  it('delivers with the immutable notification idempotency key', async () => {
    const attemptedAt = '2026-07-19T01:00:00.000Z';
    const keys: string[] = [];
    const delivery = {
      deliver: vi.fn(
        async (input: {
          envelope: typeof envelope;
          idempotencyKey: string;
          signal: AbortSignal;
        }) => {
          keys.push(input.idempotencyKey);
          expect(input.envelope).toStrictEqual(envelope);
          expect(input.idempotencyKey).toBe(input.envelope.id);
          expect(input.signal).toBeInstanceOf(AbortSignal);
          return {
            notificationId: input.envelope.id,
            status: 'delivered',
            attemptedAt
          };
        }
      )
    };
    const incidents = { storeIncident: vi.fn() };
    const input = {
      envelope,
      delivery,
      incidents,
      maxAttempts: 3,
      retryDelayMs: 10,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: vi.fn(async () => undefined)
    };

    const first = await deliverOperationalNotification(input);
    const second = await deliverOperationalNotification(input);

    expect(first).toStrictEqual({
      notificationId: envelope.id,
      status: 'delivered',
      attemptedAt
    });
    expect(second).toStrictEqual(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(delivery.deliver).toHaveBeenCalledTimes(2);
    expect(keys).toStrictEqual([envelope.id, envelope.id]);
    expect(incidents.storeIncident).not.toHaveBeenCalled();
  });

  it('accepts stable provider replay across an advancing invocation clock', async () => {
    const providerAttemptedAt = '2026-07-19T01:00:00.000Z';
    const clock = vi
      .fn()
      .mockReturnValueOnce(new Date('2026-07-19T02:00:00.000Z'))
      .mockReturnValueOnce(new Date('2026-07-19T03:00:00.000Z'));
    const delivery = {
      deliver: vi.fn(async () => ({
        notificationId: envelope.id,
        status: 'delivered',
        attemptedAt: providerAttemptedAt
      }))
    };
    const incidents = { storeIncident: vi.fn() };
    const input = {
      envelope,
      delivery,
      incidents,
      maxAttempts: 1,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock,
      delay: vi.fn(async () => undefined)
    };

    const first = await deliverOperationalNotification(input);
    const replay = await deliverOperationalNotification(input);

    expect(replay).toStrictEqual(first);
    expect(first).toStrictEqual({
      notificationId: envelope.id,
      status: 'delivered',
      attemptedAt: providerAttemptedAt
    });
    expect(clock).toHaveBeenCalledTimes(2);
    expect(delivery.deliver).toHaveBeenCalledTimes(2);
    expect(incidents.storeIncident).not.toHaveBeenCalled();
  });

  it('deduplicates repeated terminal incident identity and verifies persistence', async () => {
    const providerAttemptedAt = '2026-07-19T01:30:00.000Z';
    const expectedIncident = createOperationalIncident({
      severity: 'critical',
      state: 'open',
      openedAt: envelope.enqueuedAt
    });
    const clock = vi
      .fn()
      .mockReturnValueOnce(new Date('2026-07-19T02:00:00.000Z'))
      .mockReturnValueOnce(new Date('2026-07-19T03:00:00.000Z'));
    const delivery = {
      deliver: vi.fn(async () => ({
        notificationId: envelope.id,
        status: 'terminal_failure',
        attemptedAt: providerAttemptedAt
      }))
    };
    const persisted: unknown[] = [];
    const incidents = {
      storeIncident: vi.fn(async (incident) => {
        persisted.push(incident);
        return incident;
      })
    };
    const input = {
      envelope,
      delivery,
      incidents,
      maxAttempts: 1,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock,
      delay: vi.fn(async () => undefined)
    };

    const first = await deliverOperationalNotification(input);
    const replay = await deliverOperationalNotification(input);

    expect(replay).toStrictEqual(first);
    expect(first.attemptedAt).toBe(providerAttemptedAt);
    expect(persisted).toStrictEqual([expectedIncident, expectedIncident]);
    expect(incidents.storeIncident).toHaveBeenCalledTimes(2);

    await expect(
      deliverOperationalNotification({
        ...input,
        clock: () => new Date('2026-07-19T04:00:00.000Z'),
        incidents: {
          storeIncident: vi.fn(async () =>
            createOperationalIncident({
              severity: 'low',
              state: 'open',
              openedAt: envelope.enqueuedAt
            })
          )
        }
      })
    ).rejects.toBeInstanceOf(OperationalNotificationIncidentStoreError);
  });

  it('bounds retries and opens one redacted incident', async () => {
    const attemptedAt = '2026-07-19T02:00:00.000Z';

    const runSequence = async (
      outcomes: readonly (
        'retryable_failure' | 'terminal_failure' | 'delivered' | 'throw'
      )[],
      expected: Readonly<{
        status: 'delivered' | 'terminal_failure';
        calls: number;
        delays: number;
        incidents: number;
      }>,
      value = envelope
    ) => {
      const keys: string[] = [];
      let index = 0;
      const delivery = {
        deliver: vi.fn(async (input: { idempotencyKey: string }) => {
          keys.push(input.idempotencyKey);
          const outcome = outcomes[index++];
          if (outcome === 'throw') {
            throw {
              credential: 'secret',
              url: 'https://provider.invalid/private',
              recipient: 'operator@example.invalid',
              body: { private: true },
              stack: 'backend stack'
            };
          }
          return {
            notificationId: value.id,
            status: outcome,
            attemptedAt
          };
        })
      };
      const stored: unknown[] = [];
      const incidents = {
        storeIncident: vi.fn(async (incident) => {
          stored.push(incident);
          return incident;
        })
      };
      const delay = vi.fn(async () => undefined);

      const result = await deliverOperationalNotification({
        envelope: value,
        delivery,
        incidents,
        maxAttempts: 3,
        retryDelayMs: 7,
        timeoutMs: 50,
        clock: () => new Date(attemptedAt),
        delay
      });

      expect(result.status).toBe(expected.status);
      expect(result.notificationId).toBe(value.id);
      expect(result.attemptedAt).toBe(attemptedAt);
      expect(Object.isFrozen(result)).toBe(true);
      expect(delivery.deliver).toHaveBeenCalledTimes(expected.calls);
      expect(keys).toStrictEqual(Array(expected.calls).fill(value.id));
      expect(delay).toHaveBeenCalledTimes(expected.delays);
      if (expected.delays > 0) expect(delay).toHaveBeenCalledWith(7);
      expect(incidents.storeIncident).toHaveBeenCalledTimes(expected.incidents);
      for (const incident of stored)
        expect(Object.isFrozen(incident)).toBe(true);
      return stored;
    };

    await runSequence(['retryable_failure', 'retryable_failure', 'delivered'], {
      status: 'delivered',
      calls: 3,
      delays: 2,
      incidents: 0
    });
    const exhausted = await runSequence(
      ['retryable_failure', 'retryable_failure', 'retryable_failure'],
      { status: 'terminal_failure', calls: 3, delays: 2, incidents: 1 }
    );
    const terminal = await runSequence(['terminal_failure'], {
      status: 'terminal_failure',
      calls: 1,
      delays: 0,
      incidents: 1
    });
    await runSequence(['throw', 'delivered'], {
      status: 'delivered',
      calls: 2,
      delays: 1,
      incidents: 0
    });

    const warningEnvelope = createNotificationEnvelope({
      alert: { ...envelope.alert, severity: 'warning' },
      enqueuedAt: envelope.enqueuedAt
    });
    const warningTerminal = await runSequence(
      ['terminal_failure'],
      { status: 'terminal_failure', calls: 1, delays: 0, incidents: 1 },
      warningEnvelope
    );
    expect(exhausted).toStrictEqual([
      createOperationalIncident({
        severity: 'critical',
        state: 'open',
        openedAt: envelope.enqueuedAt
      })
    ]);
    expect(terminal).toStrictEqual(exhausted);
    expect(warningTerminal).toStrictEqual([
      createOperationalIncident({
        severity: 'low',
        state: 'open',
        openedAt: warningEnvelope.enqueuedAt
      })
    ]);

    let lateSettlements = 0;
    const timeoutKeys: string[] = [];
    const timeoutDelivery = {
      deliver: vi.fn(
        async (input: {
          envelope: typeof envelope;
          idempotencyKey: string;
          signal: AbortSignal;
        }) =>
          new Promise((resolve) => {
            timeoutKeys.push(input.idempotencyKey);
            input.signal.addEventListener('abort', () => {
              setTimeout(() => {
                lateSettlements += 1;
                resolve({
                  notificationId: input.envelope.id,
                  status: 'delivered',
                  attemptedAt
                });
              }, 1);
            });
          })
      )
    };
    const timeoutIncidents = {
      storeIncident: vi.fn(async (incident) => incident)
    };
    const timeoutDelay = vi.fn(async () => undefined);
    const timeoutResult = await deliverOperationalNotification({
      envelope,
      delivery: timeoutDelivery,
      incidents: timeoutIncidents,
      maxAttempts: 3,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: timeoutDelay
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(timeoutResult.status).toBe('terminal_failure');
    expect(timeoutDelivery.deliver).toHaveBeenCalledTimes(3);
    expect(timeoutKeys).toStrictEqual(Array(3).fill(envelope.id));
    expect(timeoutDelay).toHaveBeenCalledTimes(2);
    expect(timeoutIncidents.storeIncident).toHaveBeenCalledTimes(1);
    expect(lateSettlements).toBe(3);
    expect(JSON.stringify(exhausted)).not.toMatch(
      /notification|recipient|provider|url|credential|secret|backend/i
    );

    const rejectedDelay = vi.fn().mockRejectedValue({ credential: 'secret' });
    const retryThenDelivered = vi
      .fn()
      .mockResolvedValueOnce({
        notificationId: envelope.id,
        status: 'retryable_failure',
        attemptedAt
      })
      .mockResolvedValueOnce({
        notificationId: envelope.id,
        status: 'delivered',
        attemptedAt
      });
    const delayedResult = await deliverOperationalNotification({
      envelope,
      delivery: { deliver: retryThenDelivered },
      incidents: { storeIncident: vi.fn() },
      maxAttempts: 2,
      retryDelayMs: 7,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: rejectedDelay
    });
    expect(delayedResult.status).toBe('delivered');
    expect(rejectedDelay).toHaveBeenCalledTimes(1);
    expect(retryThenDelivered).toHaveBeenCalledTimes(2);
  });

  it('contains dependency failures and private detail', async () => {
    const attemptedAt = '2026-07-19T03:00:00.000Z';
    const clock = vi.fn(() => new Date(attemptedAt));
    const delivery = { deliver: vi.fn() };
    const incidents = { storeIncident: vi.fn() };
    const delay = vi.fn(async () => undefined);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const validInput = {
      envelope,
      delivery,
      incidents,
      maxAttempts: 3,
      retryDelayMs: 7,
      timeoutMs: 50,
      clock,
      delay
    };
    const invalidConfigurations = [
      { maxAttempts: 0 },
      { maxAttempts: 11 },
      { maxAttempts: 1.5 },
      { retryDelayMs: -1 },
      { retryDelayMs: 60_001 },
      { retryDelayMs: 1.5 },
      { timeoutMs: 49 },
      { timeoutMs: 5_001 },
      { timeoutMs: 50.5 }
    ];

    try {
      for (const invalid of [
        ...invalidConfigurations.map((configuration) => ({
          ...validInput,
          ...configuration
        })),
        {
          ...validInput,
          envelope: {
            ...envelope,
            privateRecipient: 'operator@example.invalid'
          }
        }
      ]) {
        await expect(deliverOperationalNotification(invalid)).rejects.toThrow();
      }

      expect(clock).not.toHaveBeenCalled();
      expect(timer).not.toHaveBeenCalled();
      expect(delivery.deliver).not.toHaveBeenCalled();
      expect(delay).not.toHaveBeenCalled();
      expect(incidents.storeIncident).not.toHaveBeenCalled();

      const privateClockFailure = {
        credential: 'clock-secret',
        url: 'https://clock.invalid/private',
        recipient: 'operator@example.invalid',
        body: { private: true },
        stack: 'clock backend stack'
      };
      await expect(
        deliverOperationalNotification({
          ...validInput,
          maxAttempts: 1,
          clock: () => {
            throw privateClockFailure;
          }
        })
      ).rejects.toBeInstanceOf(OperationalNotificationClockError);
      await expect(
        deliverOperationalNotification({
          ...validInput,
          maxAttempts: 1,
          clock: () => new Date(Number.NaN)
        })
      ).rejects.toBeInstanceOf(OperationalNotificationClockError);
      expect(timer).not.toHaveBeenCalled();
      expect(delivery.deliver).not.toHaveBeenCalled();
      expect(incidents.storeIncident).not.toHaveBeenCalled();
    } finally {
      timer.mockRestore();
    }

    const privateFailure = {
      credential: 'delivery-secret',
      url: 'https://provider.invalid/private',
      recipient: 'operator@example.invalid',
      body: { private: true },
      stack: 'delivery backend stack'
    };
    const privateDelivery = {
      deliver: vi
        .fn()
        .mockRejectedValueOnce(privateFailure)
        .mockResolvedValueOnce({
          notificationId: 'notification:' + '0'.repeat(64),
          status: 'delivered',
          attemptedAt
        })
        .mockResolvedValueOnce({
          notificationId: envelope.id,
          status: 'delivered',
          attemptedAt,
          backend: privateFailure
        })
        .mockResolvedValueOnce({
          notificationId: envelope.id,
          status: 'delivered',
          attemptedAt: '2026-07-19T03:00:01.000Z'
        })
    };
    let storedIncident: unknown;
    const privateIncidents = {
      storeIncident: vi.fn(async (incident) => {
        storedIncident = incident;
        return incident;
      })
    };
    const result = await deliverOperationalNotification({
      ...validInput,
      delivery: privateDelivery,
      incidents: privateIncidents,
      maxAttempts: 4
    });

    expect(result).toStrictEqual({
      notificationId: envelope.id,
      status: 'delivered',
      attemptedAt: '2026-07-19T03:00:01.000Z'
    });
    expect(privateDelivery.deliver).toHaveBeenCalledTimes(4);
    expect(privateIncidents.storeIncident).not.toHaveBeenCalled();
    expect(JSON.stringify({ result, storedIncident })).not.toMatch(
      /credential|secret|https|recipient|body|backend|stack/i
    );

    await expect(
      deliverOperationalNotification({
        ...validInput,
        maxAttempts: 1,
        delivery: {
          deliver: vi.fn(async () => ({
            notificationId: envelope.id,
            status: 'terminal_failure',
            attemptedAt
          }))
        },
        incidents: {
          storeIncident: vi.fn(async () => {
            throw privateFailure;
          })
        }
      })
    ).rejects.toBeInstanceOf(OperationalNotificationIncidentStoreError);
  });

  it('contains immediate and late hostile envelope mutation', async () => {
    const attemptedAt = '2026-07-19T04:00:00.000Z';
    const canonicalId = envelope.id;
    const forgedId = `notification:${'1'.repeat(64)}`;
    const attempts: { id: string; key: string; severity: string }[] = [];
    const mutationResults: boolean[] = [];
    const stored: unknown[] = [];
    let attempt = 0;
    const delivery = {
      deliver: vi.fn(
        async (input: {
          envelope: typeof envelope;
          idempotencyKey: string;
          signal: AbortSignal;
        }) => {
          attempts.push({
            id: input.envelope.id,
            key: input.idempotencyKey,
            severity: input.envelope.alert.severity
          });
          attempt += 1;
          if (attempt === 1) {
            mutationResults.push(Reflect.set(input.envelope, 'id', forgedId));
            mutationResults.push(
              Reflect.set(input.envelope.alert, 'severity', 'warning')
            );
          } else {
            await new Promise<void>((resolve) => {
              input.signal.addEventListener('abort', () => {
                setTimeout(() => {
                  mutationResults.push(
                    Reflect.set(input.envelope, 'id', forgedId)
                  );
                  mutationResults.push(
                    Reflect.set(input.envelope.alert, 'severity', 'warning')
                  );
                  resolve();
                }, 1);
              });
            });
          }
          return {
            notificationId: canonicalId,
            status: 'retryable_failure',
            attemptedAt
          };
        }
      )
    };
    const result = await deliverOperationalNotification({
      envelope,
      delivery,
      incidents: {
        storeIncident: vi.fn(async (incident) => {
          stored.push(incident);
          return incident;
        })
      },
      maxAttempts: 2,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: async () => undefined
    });
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(mutationResults).toStrictEqual([false, false, false, false]);
    expect(attempts).toStrictEqual([
      { id: canonicalId, key: canonicalId, severity: 'critical' },
      { id: canonicalId, key: canonicalId, severity: 'critical' }
    ]);
    expect(result).toStrictEqual({
      notificationId: canonicalId,
      status: 'terminal_failure',
      attemptedAt
    });
    expect(stored).toStrictEqual([
      createOperationalIncident({
        severity: 'critical',
        state: 'open',
        openedAt: envelope.enqueuedAt
      })
    ]);
  });

  it('preserves stateful port members and method receivers', async () => {
    const attemptedAt = '2026-07-19T05:00:00.000Z';
    class StatefulDelivery {
      public calls = 0;
      public readonly providerState = 'retained';

      public async deliver(input: { envelope: typeof envelope }) {
        this.calls += 1;
        return {
          notificationId: input.envelope.id,
          status: 'delivered',
          attemptedAt
        };
      }
    }
    const statefulDelivery = new StatefulDelivery();
    await deliverOperationalNotification({
      envelope,
      delivery: statefulDelivery,
      incidents: { storeIncident: vi.fn() },
      maxAttempts: 1,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: async () => undefined
    });
    expect(statefulDelivery.calls).toBe(1);
    expect(statefulDelivery.providerState).toBe('retained');

    const repository = Object.create(
      PostgresOperationalEvidenceRepository.prototype
    ) as PostgresOperationalEvidenceRepository;
    const storeIncident = vi
      .spyOn(repository, 'storeIncident')
      .mockImplementation(async function (
        this: PostgresOperationalEvidenceRepository,
        incident
      ) {
        expect(this).toBe(repository);
        return incident;
      });
    await deliverOperationalNotification({
      envelope,
      delivery: {
        deliver: vi.fn(async () => ({
          notificationId: envelope.id,
          status: 'terminal_failure',
          attemptedAt
        }))
      },
      incidents: repository,
      maxAttempts: 1,
      retryDelayMs: 0,
      timeoutMs: 50,
      clock: () => new Date(attemptedAt),
      delay: async () => undefined
    });
    expect(storeIncident).toHaveBeenCalledTimes(1);
  });

  it('cleans every attempt timer and observes late timeout rejection', async () => {
    vi.useFakeTimers();
    const attemptedAt = '2026-07-19T06:00:00.000Z';
    const clearTimer = vi.spyOn(globalThis, 'clearTimeout');
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const incidents = {
      storeIncident: vi.fn(async (incident) => incident)
    };
    const run = async (deliver: () => Promise<unknown>) =>
      deliverOperationalNotification({
        envelope,
        delivery: { deliver },
        incidents,
        maxAttempts: 1,
        retryDelayMs: 0,
        timeoutMs: 50,
        clock: () => new Date(attemptedAt),
        delay: async () => undefined
      });

    try {
      await run(async () => ({
        notificationId: envelope.id,
        status: 'delivered',
        attemptedAt
      }));
      expect(vi.getTimerCount()).toBe(0);

      await run(async () => {
        throw new Error('contained');
      });
      expect(vi.getTimerCount()).toBe(0);

      await run(async () => ({ malformed: true }));
      expect(vi.getTimerCount()).toBe(0);

      const timeout = run(
        async () =>
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('late rejection')), 75);
          })
      );
      await vi.advanceTimersByTimeAsync(50);
      await timeout;
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(25);
      await Promise.resolve();

      expect(vi.getTimerCount()).toBe(0);
      expect(unhandled).not.toHaveBeenCalled();
      expect(clearTimer).toHaveBeenCalledTimes(4);
    } finally {
      process.off('unhandledRejection', unhandled);
      clearTimer.mockRestore();
      vi.useRealTimers();
    }
  });
});
