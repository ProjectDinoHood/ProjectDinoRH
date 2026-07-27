import { z } from 'zod';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema
} from './manifests.js';
import { walletAddressSchema } from './public.js';

const blockNumberSchema = z.string().regex(/^\d+$/);
const blockHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);

export const holdingsReadTargetSchema = z
  .object({
    assetId: publicIdentifierSchema,
    symbol: z.string().min(1).max(24),
    contractAddress: evmAddressSchema
  })
  .strict();

export const holdingsReadRequestSchema = z
  .object({
    address: walletAddressSchema,
    chainId: z.number().int().positive(),
    blockNumber: blockNumberSchema,
    targets: z.array(holdingsReadTargetSchema).min(1).max(100)
  })
  .strict()
  .superRefine((request, context) => {
    const assetIds = new Set<string>();
    const addresses = new Set<string>();
    request.targets.forEach((target, index) => {
      const address = target.contractAddress.toLowerCase();
      if (assetIds.has(target.assetId) || addresses.has(address)) {
        context.addIssue({
          code: 'custom',
          path: ['targets', index],
          message: 'Holdings targets must be unique.'
        });
      }
      assetIds.add(target.assetId);
      addresses.add(address);
    });
  });

export const holdingsAssetEvidenceSchema = holdingsReadTargetSchema
  .extend({
    balance: z.string().regex(/^\d+$/),
    decimals: z.number().int().min(0).max(255)
  })
  .strict();

export const holdingsProviderSnapshotSchema = z
  .object({
    providerId: publicIdentifierSchema,
    chainId: z.number().int().positive(),
    blockNumber: blockNumberSchema,
    blockHash: blockHashSchema,
    checkedAt: isoDateTimeSchema,
    assets: z.array(holdingsAssetEvidenceSchema).min(1).max(100)
  })
  .strict()
  .superRefine((snapshot, context) => {
    const assetIds = new Set<string>();
    snapshot.assets.forEach((asset, index) => {
      if (assetIds.has(asset.assetId)) {
        context.addIssue({
          code: 'custom',
          path: ['assets', index, 'assetId'],
          message: 'Holdings evidence contains a duplicate asset.'
        });
      }
      assetIds.add(asset.assetId);
    });
  });

export type HoldingsReadRequest = z.infer<typeof holdingsReadRequestSchema>;
export type HoldingsProviderSnapshot = z.infer<
  typeof holdingsProviderSnapshotSchema
>;
