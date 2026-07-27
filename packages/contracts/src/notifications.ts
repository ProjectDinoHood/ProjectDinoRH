/// <reference types="node" />

import { createHash } from 'node:crypto';
import { z } from 'zod';
import { operationalAlertSchema, type OperationalAlert } from './alerts.js';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

function canonicalJson(value: unknown): string {
  return JSON.stringify(value);
}

function sha256(value: unknown): string {
  return createHash('sha256')
    .update(canonicalJson(value), 'utf8')
    .digest('hex');
}

function deepFreeze<Value>(value: Value): Value {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

export const notificationEnvelopePayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: publicIdentifierSchema,
    alert: operationalAlertSchema,
    enqueuedAt: isoDateTimeSchema
  })
  .strict();

export const notificationEnvelopeSchema = notificationEnvelopePayloadSchema
  .extend({ payloadSha256: canonicalSha256Schema })
  .strict()
  .superRefine((envelope, context) => {
    const { payloadSha256, ...payload } = envelope;
    if (payloadSha256 !== sha256(payload)) {
      context.addIssue({
        code: 'custom',
        path: ['payloadSha256'],
        message: 'Notification envelope hash does not match its payload.'
      });
    }
  });

export const syntheticDeliveryReceiptSchema = z
  .object({
    notificationId: publicIdentifierSchema,
    status: z.literal('delivered'),
    deliveredAt: isoDateTimeSchema
  })
  .strict();

export type NotificationEnvelope = Readonly<
  z.infer<typeof notificationEnvelopeSchema>
>;
export type SyntheticDeliveryReceipt = Readonly<
  z.infer<typeof syntheticDeliveryReceiptSchema>
>;

export function notificationIdForAlert(alert: OperationalAlert): string {
  return `notification:${sha256(operationalAlertSchema.parse(alert))}`;
}

export function createNotificationEnvelope(input: {
  alert: OperationalAlert;
  enqueuedAt: string | Date;
}): NotificationEnvelope {
  const alert = operationalAlertSchema.parse(input.alert);
  const date =
    input.enqueuedAt instanceof Date
      ? input.enqueuedAt
      : new Date(input.enqueuedAt);
  if (!Number.isFinite(date.getTime())) {
    throw new Error('Notification enqueue time is invalid.');
  }
  const payload = notificationEnvelopePayloadSchema.parse({
    schemaVersion: 1,
    id: notificationIdForAlert(alert),
    alert,
    enqueuedAt: date.toISOString()
  });
  return deepFreeze(
    notificationEnvelopeSchema.parse({
      ...payload,
      payloadSha256: sha256(payload)
    })
  );
}
