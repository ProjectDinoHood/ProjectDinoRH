import { z } from 'zod';
import {
  canonicalSha256Schema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';

export const operationsActorReferenceSchema = z
  .string()
  .regex(
    /^ops:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  );
export const operationsRequestIdSchema = z
  .string()
  .uuid()
  .refine(
    (value) =>
      value !== '00000000-0000-0000-0000-000000000000' &&
      value.toLowerCase() !== 'ffffffff-ffff-ffff-ffff-ffffffffffff',
    'Reserved UUIDs are not valid request identifiers.'
  );
export const alertVersionSchema = z.number().int().min(0).max(2_147_483_647);
export const expectedAlertVersionSchema = z
  .number()
  .int()
  .min(0)
  .max(2_147_483_646);
export const acknowledgementReasonFamilySchema = z.enum([
  'investigation_started',
  'mitigation_in_progress',
  'known_condition',
  'duplicate_alert'
]);

export const alertAcknowledgementRequestSchema = z
  .object({
    requestId: operationsRequestIdSchema,
    expectedVersion: expectedAlertVersionSchema,
    reasonFamily: acknowledgementReasonFamilySchema
  })
  .strict();

export const alertAcknowledgementCommandSchema =
  alertAcknowledgementRequestSchema.extend({
    alertId: publicIdentifierSchema,
    actorRef: operationsActorReferenceSchema,
    acknowledgedAt: isoDateTimeSchema
  });

export const alertAcknowledgementSchema = z
  .object({
    acknowledgementId: publicIdentifierSchema,
    alertId: publicIdentifierSchema,
    requestId: operationsRequestIdSchema,
    expectedVersion: expectedAlertVersionSchema,
    resultingVersion: alertVersionSchema,
    acknowledgedAt: isoDateTimeSchema,
    reasonFamily: acknowledgementReasonFamilySchema,
    actorRef: operationsActorReferenceSchema,
    inputHash: canonicalSha256Schema,
    beforeHash: canonicalSha256Schema,
    afterHash: canonicalSha256Schema,
    auditEventId: publicIdentifierSchema
  })
  .strict()
  .refine(
    (value) => value.resultingVersion === value.expectedVersion + 1,
    'Acknowledgement version must advance exactly once.'
  );

export const alertAcknowledgementResponseSchema = z
  .object({
    acknowledgementId: publicIdentifierSchema,
    alertId: publicIdentifierSchema,
    requestId: operationsRequestIdSchema,
    resultingVersion: alertVersionSchema,
    acknowledgedAt: isoDateTimeSchema,
    reasonFamily: acknowledgementReasonFamilySchema,
    auditEventId: publicIdentifierSchema
  })
  .strict();

export const auditEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: publicIdentifierSchema,
    actorRef: operationsActorReferenceSchema,
    action: z.literal('alert.acknowledged'),
    subjectType: z.literal('alert'),
    subjectId: publicIdentifierSchema,
    beforeHash: canonicalSha256Schema,
    afterHash: canonicalSha256Schema,
    outcome: z.literal('accepted'),
    requestId: operationsRequestIdSchema,
    occurredAt: isoDateTimeSchema
  })
  .strict();

export const operationsRateLimitPolicySchema = z
  .object({
    maxAttempts: z.literal(10).default(10),
    windowSeconds: z.literal(60).default(60)
  })
  .strict()
  .default({ maxAttempts: 10, windowSeconds: 60 });

export const operationsSecurityPolicySchema = z
  .object({
    notificationsEnabled: z.literal(false).default(false),
    rateLimit: operationsRateLimitPolicySchema,
    csp: z
      .literal(
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      )
      .default(
        "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
      )
  })
  .strict()
  .default({
    notificationsEnabled: false,
    rateLimit: { maxAttempts: 10, windowSeconds: 60 },
    csp: "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
  });

export type AlertAcknowledgementRequest = z.infer<
  typeof alertAcknowledgementRequestSchema
>;
export type AlertAcknowledgementCommand = z.infer<
  typeof alertAcknowledgementCommandSchema
>;
export type AlertAcknowledgement = z.infer<typeof alertAcknowledgementSchema>;
export type AlertAcknowledgementResponse = z.infer<
  typeof alertAcknowledgementResponseSchema
>;
export type AuditEvent = z.infer<typeof auditEventSchema>;
export type OperationsSecurityPolicy = z.infer<
  typeof operationsSecurityPolicySchema
>;
