import type { TrackBGasPreflight } from '@project-dino/contracts';
import { keccak256, toHex } from 'viem';
import type { CanonicalWalletTransaction } from './wallet-context.js';

type GasPreflightSchema = {
  parse: (value: unknown) => TrackBGasPreflight;
};

type NetworkFeePreflightInput = Readonly<{
  schema: GasPreflightSchema;
  planId: string;
  stepId: string;
  walletRequest: CanonicalWalletTransaction;
  account: `0x${string}`;
  chainId: number;
  blockNumber: string;
  blockHash: `0x${string}`;
  gasEstimate: string;
  baseFeePerGas: string;
  maxPriorityFeePerGas: string;
  nativeBalance: string;
  policyId: string;
  policyVersion: string;
  estimatedAt: string;
  expiresAt: string;
}>;

function decimal(value: string, field: string) {
  if (!/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new Error(`Invalid ${field} for network fee preflight.`);
  }
  return BigInt(value);
}

export function buildNetworkFeePreflight(
  input: NetworkFeePreflightInput
): TrackBGasPreflight {
  const gasEstimate = decimal(input.gasEstimate, 'gas estimate');
  const baseFeePerGas = decimal(input.baseFeePerGas, 'base fee');
  const maxPriorityFeePerGas = decimal(
    input.maxPriorityFeePerGas,
    'priority fee'
  );
  const nativeBalance = decimal(input.nativeBalance, 'native balance');
  const maxFeePerGas = baseFeePerGas * 2n + maxPriorityFeePerGas;
  const maxNativeCost = gasEstimate * maxFeePerGas;
  const requestHash = keccak256(toHex(JSON.stringify(input.walletRequest)));
  const binding = {
    planId: input.planId,
    stepId: input.stepId,
    requestHash,
    account: input.account,
    chainId: input.chainId,
    policyId: input.policyId,
    policyVersion: input.policyVersion,
    schemaVersion: '1.0.0'
  } as const;

  if (nativeBalance < maxNativeCost) {
    return input.schema.parse({
      status: 'blocked',
      ...binding,
      reason: 'insufficient_native_balance',
      observedAt: input.estimatedAt
    });
  }

  return input.schema.parse({
    status: 'ready',
    ...binding,
    blockNumber: input.blockNumber,
    blockHash: input.blockHash,
    gasEstimate: gasEstimate.toString(10),
    maxFeePerGas: maxFeePerGas.toString(10),
    maxPriorityFeePerGas: maxPriorityFeePerGas.toString(10),
    maxNativeCost: maxNativeCost.toString(10),
    nativeBalance: nativeBalance.toString(10),
    feeSource: 'eip1559',
    estimatedAt: input.estimatedAt,
    expiresAt: input.expiresAt
  });
}
