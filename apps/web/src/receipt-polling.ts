import type { ReceiptResponse } from '@project-dino/contracts/receipts';
import { getReceipt, ReceiptNotFoundError } from './api.js';

type Options = Readonly<{
  read?: typeof getReceipt;
  wait?: (milliseconds: number) => Promise<void>;
  intervalMs?: number;
  maximumAttempts?: number;
}>;

const defaultWait = (milliseconds: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

export async function waitForFinalReceipt(
  transactionHash: string,
  options: Options = {}
): Promise<ReceiptResponse> {
  const read = options.read ?? getReceipt;
  const wait = options.wait ?? defaultWait;
  const intervalMs = options.intervalMs ?? 2_000;
  const maximumAttempts = options.maximumAttempts ?? 90;
  if (
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 1 ||
    intervalMs > 30_000 ||
    !Number.isSafeInteger(maximumAttempts) ||
    maximumAttempts < 1 ||
    maximumAttempts > 600
  ) {
    throw new Error('Receipt polling policy is invalid.');
  }
  for (let attempt = 0; attempt < maximumAttempts; attempt += 1) {
    try {
      const receipt = await read(transactionHash);
      if (receipt.status !== 'pending') return receipt;
    } catch (error) {
      if (!(error instanceof ReceiptNotFoundError)) throw error;
    }
    if (attempt + 1 < maximumAttempts) await wait(intervalMs);
  }
  throw new Error('Transaction finality was not observed in time.');
}
