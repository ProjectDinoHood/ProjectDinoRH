import { z } from 'zod';
import { publicIdentifierSchema } from './manifests.js';
import { receiptResponseSchema, type ReceiptResponse } from './receipts.js';
import {
  transferAuthorizationSchema,
  type TransferAuthorization
} from './transfer-authorization.js';
import type { FinalizedTransferEffect } from './transfer-record-reconciliation.js';

const blockNumberSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/);
const zeroAddress = '0x0000000000000000000000000000000000000000';
const assetContextSchema = z
  .object({
    assetId: publicIdentifierSchema,
    decimals: z.number().int().min(0).max(255)
  })
  .strict();

export type FinalizedTransferEffectResult =
  | Readonly<{ ok: true; effect: FinalizedTransferEffect }>
  | Readonly<{
      ok: false;
      error: Readonly<{
        family:
          | 'invalid_transfer_effect_request'
          | 'transfer_receipt_unavailable'
          | 'transfer_receipt_mismatch';
      }>;
    }>;

type FailureFamily = Extract<
  FinalizedTransferEffectResult,
  { ok: false }
>['error']['family'];

function failure(family: FailureFamily): FinalizedTransferEffectResult {
  return Object.freeze({
    ok: false as const,
    error: Object.freeze({ family })
  });
}

type AssetDelta = ReceiptResponse['assetDeltas'][number];

function sameAddress(left: string, right: string) {
  return left.toLowerCase() === right.toLowerCase();
}

function matchesDelta(
  delta: AssetDelta,
  expected: Readonly<{
    assetId: string;
    contractAddress: string;
    walletAddress: string;
    amount: string;
    decimals: number;
  }>
) {
  return (
    delta.assetId === expected.assetId &&
    sameAddress(delta.contractAddress, expected.contractAddress) &&
    sameAddress(delta.walletAddress, expected.walletAddress) &&
    delta.amount === expected.amount &&
    delta.decimals === expected.decimals
  );
}

function hasExactTransferDeltas(
  receipt: z.infer<typeof receiptResponseSchema>,
  authorization: TransferAuthorization,
  context: z.infer<typeof assetContextSchema>
) {
  if (receipt.assetDeltas.length !== 2 || receipt.paymentDeltas.length !== 0) {
    return false;
  }
  const sender = {
    assetId: context.assetId,
    contractAddress: authorization.asset,
    walletAddress: authorization.sender,
    amount: `-${authorization.amount}`,
    decimals: context.decimals
  };
  const recipient = {
    ...sender,
    walletAddress: authorization.recipient,
    amount: authorization.amount
  };
  const [first, second] = receipt.assetDeltas;
  return (
    (matchesDelta(first!, sender) && matchesDelta(second!, recipient)) ||
    (matchesDelta(first!, recipient) && matchesDelta(second!, sender))
  );
}

export function projectFinalizedTransferEffect(
  input: unknown
): FinalizedTransferEffectResult {
  let request: Readonly<{
    receipt: unknown;
    authorization: unknown;
    assetId: unknown;
    decimals: unknown;
  }>;
  let authorization: TransferAuthorization;
  let context: z.infer<typeof assetContextSchema>;
  try {
    const parsedRequest = z
      .object({
        receipt: z.unknown(),
        authorization: z.unknown(),
        assetId: z.unknown(),
        decimals: z.unknown()
      })
      .strict()
      .safeParse(input);
    if (!parsedRequest.success) {
      return failure('invalid_transfer_effect_request');
    }
    request = parsedRequest.data;
    const parsedAuthorization = transferAuthorizationSchema.safeParse(
      request.authorization
    );
    const parsedContext = assetContextSchema.safeParse({
      assetId: request.assetId,
      decimals: request.decimals
    });
    if (
      !parsedAuthorization.success ||
      !parsedContext.success ||
      [
        parsedAuthorization.data.asset,
        parsedAuthorization.data.sender,
        parsedAuthorization.data.recipient
      ].includes(zeroAddress)
    ) {
      return failure('invalid_transfer_effect_request');
    }
    authorization = parsedAuthorization.data;
    context = parsedContext.data;
  } catch {
    return failure('invalid_transfer_effect_request');
  }

  let receipt: z.infer<typeof receiptResponseSchema>;
  try {
    const parsedReceipt = receiptResponseSchema.safeParse(request.receipt);
    if (!parsedReceipt.success) return failure('transfer_receipt_unavailable');
    receipt = parsedReceipt.data;
    if (
      receipt.status !== 'final' ||
      receipt.blockNumber === null ||
      receipt.blockHash === null ||
      !blockNumberSchema.safeParse(receipt.blockNumber).success
    ) {
      return failure('transfer_receipt_unavailable');
    }
  } catch {
    return failure('transfer_receipt_unavailable');
  }

  try {
    if (
      receipt.recordStatus !== 'not_configured' ||
      receipt.policyReferenceId !== authorization.policyVersion ||
      !hasExactTransferDeltas(receipt, authorization, context)
    ) {
      return failure('transfer_receipt_mismatch');
    }
    const effect: FinalizedTransferEffect = Object.freeze({
      transactionHash: receipt.transactionHash.toLowerCase(),
      blockNumber: receipt.blockNumber,
      blockHash: receipt.blockHash.toLowerCase(),
      chainId: 4663 as const,
      authorizationId: authorization.authorizationId,
      recordkeeperRef: authorization.recordkeeperRef,
      asset: authorization.asset,
      sender: authorization.sender,
      recipient: authorization.recipient,
      amount: authorization.amount,
      mode: 'local_synthetic' as const,
      productionEnabled: false as const
    });
    return Object.freeze({ ok: true as const, effect });
  } catch {
    return failure('transfer_receipt_mismatch');
  }
}
