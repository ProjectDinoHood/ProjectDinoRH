import { z } from 'zod';
import { publicIdentifierSchema } from './manifests.js';

const hashSchema = z.string().regex(/^0x[a-f0-9]{64}$/);
const addressSchema = z
  .string()
  .regex(/^0x[a-f0-9]{40}$/)
  .refine((value) => value !== '0x0000000000000000000000000000000000000000');
const blockNumberSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/);
const amountSchema = z.string().regex(/^[1-9]\d{0,77}$/);

const comparedShape = {
  transactionHash: hashSchema,
  authorizationId: publicIdentifierSchema,
  recordkeeperRef: publicIdentifierSchema,
  asset: addressSchema,
  sender: addressSchema,
  recipient: addressSchema,
  amount: amountSchema
} as const;

const localSyntheticShape = {
  mode: z.literal('local_synthetic'),
  productionEnabled: z.literal(false)
} as const;

const finalizedTransferEffectSchema = z
  .object({
    ...comparedShape,
    blockNumber: blockNumberSchema,
    blockHash: hashSchema,
    chainId: z.literal(4663),
    ...localSyntheticShape
  })
  .strict();

export type FinalizedTransferEffect = Readonly<
  z.infer<typeof finalizedTransferEffectSchema>
>;

const transferRecordEffectSchema = z
  .object({ ...comparedShape, ...localSyntheticShape })
  .strict();

const comparedKeys = [
  'transactionHash',
  'authorizationId',
  'recordkeeperRef',
  'asset',
  'sender',
  'recipient',
  'amount'
] as const;

const outerKeys = ['onchainEffect', 'recordEffect'] as const;
const finalizedEffectKeys = [
  ...comparedKeys,
  'blockNumber',
  'blockHash',
  'chainId',
  'mode',
  'productionEnabled'
] as const;
const recordEffectKeys = [
  ...comparedKeys,
  'mode',
  'productionEnabled'
] as const;

function readExactDataRecord(
  value: unknown,
  expectedKeys: readonly string[]
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null) return;
  const prototype = Reflect.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return;
  const keys = Reflect.ownKeys(value);
  if (
    keys.length !== expectedKeys.length ||
    !keys.every((key) => typeof key === 'string' && expectedKeys.includes(key))
  ) {
    return;
  }

  const copy = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    if (typeof key !== 'string') return;
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (!descriptor?.enumerable || !('value' in descriptor)) return;
    copy[key] = descriptor.value;
  }
  return copy;
}

export type TransferRecordReconciliationResult = Readonly<{
  status: 'matched' | 'mismatched' | 'unavailable';
}>;

function result(
  status: TransferRecordReconciliationResult['status']
): TransferRecordReconciliationResult {
  return Object.freeze({ status });
}

export function reconcileTransferRecord(
  input: unknown
): TransferRecordReconciliationResult {
  try {
    const outer = readExactDataRecord(input, outerKeys);
    if (!outer) return result('unavailable');

    const onchainRecord = readExactDataRecord(
      outer.onchainEffect,
      finalizedEffectKeys
    );
    if (!onchainRecord || outer.recordEffect === null) {
      return result('unavailable');
    }
    const recordRecord = readExactDataRecord(
      outer.recordEffect,
      recordEffectKeys
    );
    if (!recordRecord) return result('unavailable');

    const onchainEffect =
      finalizedTransferEffectSchema.safeParse(onchainRecord);
    const recordEffect = transferRecordEffectSchema.safeParse(recordRecord);
    if (!onchainEffect.success || !recordEffect.success) {
      return result('unavailable');
    }

    structuredClone(outer.onchainEffect);
    structuredClone(outer.recordEffect);
    structuredClone(input);

    return result(
      comparedKeys.every(
        (key) => onchainEffect.data[key] === recordEffect.data[key]
      )
        ? 'matched'
        : 'mismatched'
    );
  } catch {
    return result('unavailable');
  }
}
