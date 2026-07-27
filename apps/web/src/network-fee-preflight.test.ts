import { keccak256, toHex } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { TrackBGasPreflight } from '@project-dino/contracts';
import { buildNetworkFeePreflight } from './network-fee-preflight.js';

const wallet = '0x0000000000000000000000000000000000000001';
const request = {
  from: wallet,
  to: '0x0000000000000000000000000000000000000002',
  data: '0x12345678',
  value: '0x0'
} as const;
const common = {
  planId: `0x${'a'.repeat(64)}`,
  stepId: 'step:swap',
  walletRequest: request,
  account: wallet,
  chainId: 46630,
  blockNumber: '100',
  blockHash: `0x${'b'.repeat(64)}`,
  gasEstimate: '100000',
  baseFeePerGas: '10',
  maxPriorityFeePerGas: '2',
  policyId: 'policy:synthetic-track-b',
  policyVersion: '1.0.0',
  estimatedAt: '2026-07-21T12:00:05.000Z',
  expiresAt: '2026-07-21T12:00:30.000Z'
} as const;

describe('network fee preflight', () => {
  it('builds schema-validated EIP-1559 evidence bound to the exact request', () => {
    const parse = vi.fn((value: unknown) => value as TrackBGasPreflight);
    const result = buildNetworkFeePreflight({
      ...common,
      nativeBalance: '3000000',
      schema: { parse }
    });

    expect(result).toEqual({
      status: 'ready',
      planId: common.planId,
      stepId: common.stepId,
      requestHash: keccak256(toHex(JSON.stringify(request))),
      account: wallet,
      chainId: 46630,
      blockNumber: '100',
      blockHash: common.blockHash,
      gasEstimate: '100000',
      maxFeePerGas: '22',
      maxPriorityFeePerGas: '2',
      maxNativeCost: '2200000',
      nativeBalance: '3000000',
      feeSource: 'eip1559',
      estimatedAt: common.estimatedAt,
      expiresAt: common.expiresAt,
      policyId: common.policyId,
      policyVersion: '1.0.0',
      schemaVersion: '1.0.0'
    });
    expect(parse).toHaveBeenCalledOnce();
  });

  it('returns a schema-validated block when native balance is insufficient', () => {
    const parse = vi.fn((value: unknown) => value as TrackBGasPreflight);
    const result = buildNetworkFeePreflight({
      ...common,
      nativeBalance: '2199999',
      schema: { parse }
    });

    expect(result).toMatchObject({
      status: 'blocked',
      reason: 'insufficient_native_balance',
      observedAt: common.estimatedAt
    });
    expect(result).not.toHaveProperty('nativeBalance');
    expect(parse).toHaveBeenCalledOnce();
  });
});
