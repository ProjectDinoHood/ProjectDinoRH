import { createTrackBActionPreflightSchemas } from '@project-dino/contracts/action-preflight';
import { localSyntheticTrackBPolicy } from '@project-dino/contracts/local-synthetic-track-b';
import { describe, expect, it } from 'vitest';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const bytes32 = (character: string) => `0x${character.repeat(64)}` as const;
const schemas = createTrackBActionPreflightSchemas(
  'testnet',
  localSyntheticTrackBPolicy
);
const request = schemas.requestSchema.parse({
  actionId: bytes32('a'),
  wallet: address('7'),
  chainId: 46_630,
  action: 'swap',
  assetId: localSyntheticTrackBPolicy.assetId,
  tokenIn: localSyntheticTrackBPolicy.tokenIn,
  exactInput: '1000',
  requestFingerprint: bytes32('c'),
  selectionId: bytes32('d'),
  venueId: localSyntheticTrackBPolicy.approvedVenues[0].venueId,
  quoteId: 'quote:synthetic:a',
  slippageBps: 100,
  minimumOutput: '2475',
  deadline: '2026-07-21T12:10:00.000Z',
  referenceBlockNumber: '100',
  referenceBlockHash: bytes32('b'),
  policyId: localSyntheticTrackBPolicy.policyId,
  policyVersion: localSyntheticTrackBPolicy.policyVersion,
  schemaVersion: '1.0.0'
});
const response = {
  status: 'available',
  ...request,
  obligations: [
    {
      obligationId: 'obligation:input-token',
      assetId: localSyntheticTrackBPolicy.assetId,
      token: localSyntheticTrackBPolicy.tokenIn,
      amount: '1000',
      balanceKind: 'public_spendable',
      feeMode: 'not_applicable',
      schemaVersion: '1.0.0'
    }
  ],
  observations: [
    {
      wallet: request.wallet,
      chainId: 46_630,
      token: localSyntheticTrackBPolicy.tokenIn,
      spendableBalance: '2000',
      blockNumber: '100',
      blockHash: bytes32('b'),
      source: 'public_rpc',
      observedAt: '2026-07-21T12:00:00.000Z',
      expiresAt: '2026-07-21T12:00:30.000Z',
      schemaVersion: '1.0.0'
    }
  ],
  directorySnapshotId: 'directory:synthetic:1',
  economicReleaseId: 'release:synthetic:false:1',
  checkedAt: '2026-07-21T12:00:01.000Z',
  expiresAt: '2026-07-21T12:00:30.000Z',
  schemaVersion: '1.0.0'
} as const;

describe('browser action-preflight boundary', () => {
  it('accepts the exact sole-source obligation response', () => {
    expect(schemas.responseForRequestSchema(request).parse(response)).toEqual(
      response
    );
  });

  it('rejects missing, duplicate, wrong-token, and transaction-bearing responses', () => {
    const obligation = response.obligations[0];
    for (const candidate of [
      { ...response, obligations: [] },
      { ...response, obligations: [obligation, obligation] },
      {
        ...response,
        obligations: [{ ...obligation, token: address('9') }]
      },
      { ...response, transaction: { to: address('3'), value: '0x0' } }
    ]) {
      expect(
        schemas.responseForRequestSchema(request).safeParse(candidate).success
      ).toBe(false);
    }
  });
});
