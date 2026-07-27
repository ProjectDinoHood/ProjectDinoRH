import { z } from 'zod';
import { isoDateTimeSchema, publicIdentifierSchema } from './manifests.js';
import {
  transactionHashSchema,
  unsignedIntegerStringSchema
} from './receipts.js';

export const assetHistoryEventSchema = z
  .object({
    id: publicIdentifierSchema,
    assetId: publicIdentifierSchema,
    transactionHash: transactionHashSchema,
    blockNumber: unsignedIntegerStringSchema,
    logIndex: z.number().int().nonnegative(),
    eventName: publicIdentifierSchema,
    finality: z.literal('final'),
    observedAt: isoDateTimeSchema,
    finalizedAt: isoDateTimeSchema,
    source: z.literal('observed_onchain')
  })
  .strict();

export const assetHistoryResponseSchema = z
  .object({
    data: z.array(assetHistoryEventSchema).max(100),
    asOf: isoDateTimeSchema
  })
  .strict()
  .superRefine((response, context) => {
    const eventIds = new Set<string>();
    response.data.forEach((event, index) => {
      if (eventIds.has(event.id)) {
        context.addIssue({
          code: 'custom',
          path: ['data', index, 'id'],
          message: 'A public history response requires unique event IDs.'
        });
      }
      eventIds.add(event.id);
    });
  });

export type AssetHistoryEvent = z.infer<typeof assetHistoryEventSchema>;
export type AssetHistoryResponse = z.infer<typeof assetHistoryResponseSchema>;
