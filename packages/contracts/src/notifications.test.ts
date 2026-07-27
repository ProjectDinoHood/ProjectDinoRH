import { describe, expect, it } from 'vitest';
import {
  createNotificationEnvelope,
  notificationEnvelopeSchema,
  notificationIdForAlert,
  syntheticDeliveryReceiptSchema
} from './notifications.js';

const alert = {
  id: 'alert:code:synthetic',
  networkId: 'network:synthetic',
  assetId: 'asset:synthetic',
  type: 'code' as const,
  severity: 'critical' as const,
  status: 'open' as const,
  evidenceEventId: 'event:synthetic',
  openedAt: '2026-07-14T11:00:00.000Z'
};

describe('notification contracts', () => {
  it('creates a stable public envelope and hash from one alert', () => {
    const envelope = createNotificationEnvelope({
      alert,
      enqueuedAt: '2026-07-17T00:00:00.000Z'
    });

    expect(envelope).toMatchObject({
      schemaVersion: 1,
      id: notificationIdForAlert(alert),
      alert,
      enqueuedAt: '2026-07-17T00:00:00.000Z'
    });
    expect(envelope.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.isFrozen(envelope)).toBe(true);
    expect(Object.isFrozen(envelope.alert)).toBe(true);
  });

  it('rejects extra, private, malformed, and forged envelope fields', () => {
    const envelope = createNotificationEnvelope({
      alert,
      enqueuedAt: '2026-07-17T00:00:00.000Z'
    });

    expect(() =>
      notificationEnvelopeSchema.parse({
        ...envelope,
        recipient: 'person@example.test'
      })
    ).toThrow(/unrecognized key/i);
    expect(() =>
      notificationEnvelopeSchema.parse({
        ...envelope,
        payloadSha256: '0'.repeat(64)
      })
    ).toThrow();
  });

  it('allows only public synthetic delivery receipts', () => {
    const receipt = {
      notificationId: notificationIdForAlert(alert),
      status: 'delivered' as const,
      deliveredAt: '2026-07-17T01:00:00.000Z'
    };

    expect(syntheticDeliveryReceiptSchema.parse(receipt)).toEqual(receipt);
    expect(() =>
      syntheticDeliveryReceiptSchema.parse({
        ...receipt,
        recipient: 'person@example.test'
      })
    ).toThrow(/unrecognized key/i);
  });
});
