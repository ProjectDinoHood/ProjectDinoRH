import { z } from 'zod';
import { isoDateTimeSchema, publicIdentifierSchema } from './manifests.js';
import { unsignedIntegerStringSchema } from './receipts.js';

export const monitorTypes = [
  'provider',
  'code',
  'role',
  'supply',
  'pause',
  'policy',
  'document',
  'source_conflict'
] as const;

export const monitorTypeSchema = z.enum(monitorTypes);
export const alertSeveritySchema = z.enum(['warning', 'critical']);

export const expandedMonitorTypes = [
  'role',
  'supply',
  'pause',
  'policy',
  'document',
  'source_conflict'
] as const;

export const expandedMonitorTypeSchema = z.enum(expandedMonitorTypes);

export const expandedMonitoringEvidenceSchema = z
  .object({
    assetId: publicIdentifierSchema,
    blockNumber: unsignedIntegerStringSchema.nullable(),
    evidenceEventId: publicIdentifierSchema.nullable(),
    evidenceId: publicIdentifierSchema,
    expectedHash: z.string().regex(/^[a-f0-9]{64}$/),
    manifestId: publicIdentifierSchema,
    networkId: publicIdentifierSchema,
    observedAt: isoDateTimeSchema,
    observedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    type: expandedMonitorTypeSchema
  })
  .strict()
  .superRefine((evidence, context) => {
    if (evidence.observedHash === null && evidence.blockNumber !== null) {
      context.addIssue({
        code: 'custom',
        path: ['blockNumber'],
        message: 'Unavailable monitoring evidence cannot claim a block.'
      });
    }
    if (evidence.observedHash !== null && evidence.blockNumber === null) {
      context.addIssue({
        code: 'custom',
        path: ['blockNumber'],
        message: 'Observed monitoring evidence requires a block.'
      });
    }
  });

export const operationalAlertSchema = z
  .object({
    id: publicIdentifierSchema,
    networkId: publicIdentifierSchema,
    assetId: publicIdentifierSchema.nullable(),
    type: monitorTypeSchema,
    severity: alertSeveritySchema,
    status: z.literal('open'),
    evidenceEventId: publicIdentifierSchema.nullable(),
    openedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine((alert, context) => {
    if (alert.type !== 'provider' && alert.assetId === null) {
      context.addIssue({
        code: 'custom',
        path: ['assetId'],
        message: 'Asset alert requires an asset ID.'
      });
    }
  });

export const openAlertsResponseSchema = z
  .object({
    data: z.array(operationalAlertSchema).max(200),
    asOf: isoDateTimeSchema
  })
  .strict();

export type MonitorType = z.infer<typeof monitorTypeSchema>;
export type ExpandedMonitorType = z.infer<typeof expandedMonitorTypeSchema>;
export type ExpandedMonitoringEvidence = z.infer<
  typeof expandedMonitoringEvidenceSchema
>;
export type AlertSeverity = z.infer<typeof alertSeveritySchema>;
export type OperationalAlert = z.infer<typeof operationalAlertSchema>;
export type OpenAlertsResponse = z.infer<typeof openAlertsResponseSchema>;
