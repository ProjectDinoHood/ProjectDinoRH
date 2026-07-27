import { z } from 'zod';
import {
  evmAddressSchema,
  isoDateTimeSchema,
  publicIdentifierSchema,
  targetNetworkSchema
} from './manifests.js';

export const transactionHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);

export const signedIntegerStringSchema = z.string().regex(/^-?\d+$/);
export const unsignedIntegerStringSchema = z.string().regex(/^\d+$/);

export const assetDeltaSchema = z
  .object({
    assetId: publicIdentifierSchema,
    contractAddress: evmAddressSchema,
    walletAddress: evmAddressSchema,
    amount: signedIntegerStringSchema,
    decimals: z.number().int().min(0).max(255)
  })
  .strict();

export const paymentDeltaSchema = z
  .object({
    tokenAddress: evmAddressSchema,
    walletAddress: evmAddressSchema,
    amount: signedIntegerStringSchema,
    decimals: z.number().int().min(0).max(255)
  })
  .strict();

export const receiptResponseSchema = z
  .object({
    transactionHash: transactionHashSchema,
    network: targetNetworkSchema,
    status: z.enum(['pending', 'final', 'failed', 'orphaned']),
    blockNumber: unsignedIntegerStringSchema.nullable(),
    blockHash: transactionHashSchema.nullable(),
    assetDeltas: z.array(assetDeltaSchema).max(1000),
    paymentDeltas: z.array(paymentDeltaSchema).max(1000),
    policyReferenceId: publicIdentifierSchema.nullable(),
    recordStatus: z.enum([
      'not_configured',
      'pending',
      'matched',
      'mismatched',
      'unavailable'
    ]),
    source: z.literal('observed_onchain'),
    observedAt: isoDateTimeSchema
  })
  .strict()
  .superRefine((receipt, context) => {
    const hasBlockNumber = receipt.blockNumber !== null;
    const hasBlockHash = receipt.blockHash !== null;
    if (hasBlockNumber !== hasBlockHash) {
      context.addIssue({
        code: 'custom',
        message: 'Block number and hash must be provided together.'
      });
    }
    if (
      ['final', 'orphaned'].includes(receipt.status) &&
      (!hasBlockNumber || !hasBlockHash)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Final and orphaned receipts require a block reference.'
      });
    }
  });

export type ReceiptResponse = z.infer<typeof receiptResponseSchema>;
