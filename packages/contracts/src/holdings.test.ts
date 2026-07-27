import { describe, expect, it } from 'vitest';
import {
  holdingsProviderSnapshotSchema,
  holdingsReadRequestSchema
} from './holdings.js';
import { walletHoldingsResponseSchema } from './public.js';

const address = `0x${'1'.repeat(40)}`;
const contractAddress = `0x${'2'.repeat(40)}`;

const request = {
  address,
  chainId: 4663,
  blockNumber: '100',
  targets: [{ assetId: 'asset-a', symbol: 'ASA', contractAddress }]
};

describe('holdings read contracts', () => {
  it('accepts a bounded qualified read request', () => {
    expect(holdingsReadRequestSchema.parse(request)).toEqual(request);
  });

  it('rejects duplicate assets and contract addresses', () => {
    expect(() =>
      holdingsReadRequestSchema.parse({
        ...request,
        targets: [
          request.targets[0],
          { ...request.targets[0], symbol: 'OTHER' }
        ]
      })
    ).toThrow('Holdings targets must be unique.');
  });

  it('rejects oversized target lists', () => {
    expect(() =>
      holdingsReadRequestSchema.parse({
        ...request,
        targets: Array.from({ length: 101 }, (_, index) => ({
          assetId: `asset-${String(index)}`,
          symbol: `A${String(index)}`,
          contractAddress: `0x${index.toString(16).padStart(40, '0')}`
        }))
      })
    ).toThrow();
  });
});

describe('holdings provider evidence', () => {
  const snapshot = {
    providerId: 'provider-a',
    chainId: 4663,
    blockNumber: '100',
    blockHash: `0x${'a'.repeat(64)}`,
    checkedAt: '2026-07-15T00:00:00.000Z',
    assets: [
      {
        ...request.targets[0],
        balance: '2500000',
        decimals: 6
      }
    ]
  };

  it('accepts exact public balance evidence', () => {
    expect(holdingsProviderSnapshotSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('rejects malformed balances, blocks, and extra fields', () => {
    expect(() =>
      holdingsProviderSnapshotSchema.parse({
        ...snapshot,
        blockNumber: '0x64'
      })
    ).toThrow();
    expect(() =>
      holdingsProviderSnapshotSchema.parse({
        ...snapshot,
        assets: [{ ...snapshot.assets[0], balance: '-1' }]
      })
    ).toThrow();
    expect(() =>
      holdingsProviderSnapshotSchema.parse({ ...snapshot, owner: 'private' })
    ).toThrow();
  });
});

describe('qualified holdings response', () => {
  const holding = {
    assetId: 'asset-a',
    symbol: 'ASA',
    balance: '2500000',
    decimals: 6,
    blockNumber: '100',
    finality: 'final',
    source: 'observed_onchain'
  } as const;
  const response = {
    address,
    networkName: 'Robinhood Chain',
    chainId: 4663,
    blockNumber: '100',
    blockHash: `0x${'a'.repeat(64)}`,
    holdings: [holding],
    providerAgreement: 'agreed',
    qualified: true,
    observedAt: '2026-07-15T00:00:00.000Z'
  } as const;

  it('accepts only final qualified response evidence', () => {
    expect(walletHoldingsResponseSchema.parse(response)).toEqual(response);
  });

  it('rejects block mismatch, duplicates, and unqualified output', () => {
    expect(() =>
      walletHoldingsResponseSchema.parse({
        ...response,
        holdings: [{ ...holding, blockNumber: '99' }]
      })
    ).toThrow('Holding block does not match the qualified response block.');
    expect(() =>
      walletHoldingsResponseSchema.parse({
        ...response,
        holdings: [holding, holding]
      })
    ).toThrow('Holdings response contains a duplicate asset.');
    expect(() =>
      walletHoldingsResponseSchema.parse({ ...response, qualified: false })
    ).toThrow();
  });
});
