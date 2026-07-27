import { createNotificationEnvelope } from '@project-dino/contracts';
import { describe, expect, it } from 'vitest';
import { SyntheticNotificationDeliveryAdapter } from './synthetic-notification-adapter.js';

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

describe('synthetic notification delivery adapter', () => {
  it('delivers one canonical envelope once and returns the same receipt on replay', async () => {
    const adapter = new SyntheticNotificationDeliveryAdapter({
      clock: () => new Date('2026-07-17T01:00:00.000Z')
    });

    const first = await adapter.deliver(envelope);
    const replay = await adapter.deliver(structuredClone(envelope));

    expect(first).toEqual(replay);
    expect(first).toEqual({
      notificationId: envelope.id,
      status: 'delivered',
      deliveredAt: '2026-07-17T01:00:00.000Z'
    });
    expect(Object.isFrozen(first)).toBe(true);
  });

  it('rejects forged or hostile envelopes without retaining a receipt', async () => {
    const adapter = new SyntheticNotificationDeliveryAdapter();

    await expect(
      adapter.deliver({ ...envelope, payloadSha256: '0'.repeat(64) })
    ).rejects.toThrow();

    expect(adapter.deliveries()).toEqual([]);
  });

  it('rejects invalid delivery clock data without retaining a receipt', async () => {
    const adapter = new SyntheticNotificationDeliveryAdapter({
      clock: () => new Date('invalid')
    });

    await expect(adapter.deliver(envelope)).rejects.toThrow(
      'Synthetic notification delivery time is invalid.'
    );

    expect(adapter.deliveries()).toEqual([]);
  });

  it('preserves a clock rejection value without retaining a receipt', async () => {
    const adapter = new SyntheticNotificationDeliveryAdapter({
      clock: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- Tests native rejection semantics.
        throw 'synthetic clock failure';
      }
    });

    await expect(adapter.deliver(envelope)).rejects.toBe(
      'synthetic clock failure'
    );

    expect(adapter.deliveries()).toEqual([]);
  });
});
