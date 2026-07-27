import type {
  AssetsResponse,
  HoldingsProviderSnapshot,
  NetworkStatus
} from '@project-dino/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { PublicStatePort } from './ports.js';
import { createQualifiedWalletObservation } from './wallet-observation.js';
import type { WalletReadProviderPort } from './wallet-rpc-provider.js';

const now = Date.parse('2026-07-15T00:00:30.000Z');
const address = `0x${'1'.repeat(40)}`;
const blockHash = `0x${'a'.repeat(64)}`;
const assets: AssetsResponse = {
  data: [
    {
      id: 'asset-a',
      name: 'Asset A',
      symbol: 'ASA',
      chainId: 4663,
      contractAddress: `0x${'2'.repeat(40)}`,
      status: 'observed',
      facts: []
    },
    {
      id: 'asset-b',
      name: 'Asset B',
      symbol: 'ASB',
      chainId: 4663,
      contractAddress: `0x${'3'.repeat(40)}`,
      status: 'observed',
      facts: []
    }
  ],
  asOf: '2026-07-15T00:00:00.000Z',
  qualified: true
};
const network: NetworkStatus = {
  networkName: 'Robinhood Chain',
  chainId: 4663,
  status: 'healthy',
  latestObservedBlock: 100,
  providerAgreement: 'agreed',
  accessEnabled: false,
  checkedAt: '2026-07-15T00:00:00.000Z'
};

function publicState(
  catalog: AssetsResponse = assets,
  networkStatus: NetworkStatus = network
): PublicStatePort {
  return {
    findAsset: () => Promise.resolve(null),
    listAssets: () => Promise.resolve(catalog),
    getNetworkStatus: () => Promise.resolve(networkStatus)
  };
}

function snapshot(providerId: string): HoldingsProviderSnapshot {
  return {
    providerId,
    chainId: 4663,
    blockNumber: '100',
    blockHash,
    checkedAt: '2026-07-15T00:00:10.000Z',
    assets: [
      {
        assetId: 'asset-a',
        symbol: 'ASA',
        contractAddress: `0x${'2'.repeat(40)}`,
        balance: '2500000',
        decimals: 6
      },
      {
        assetId: 'asset-b',
        symbol: 'ASB',
        contractAddress: `0x${'3'.repeat(40)}`,
        balance: '0',
        decimals: 18
      }
    ]
  };
}

function provider(providerId: string, value = snapshot(providerId)) {
  return {
    id: providerId,
    read: vi.fn(() => Promise.resolve(value))
  } satisfies WalletReadProviderPort;
}

const disagreementCases: Array<[string, HoldingsProviderSnapshot]> = [
  [
    'block hash',
    { ...snapshot('provider-b'), blockHash: `0x${'b'.repeat(64)}` }
  ],
  [
    'balance',
    {
      ...snapshot('provider-b'),
      assets: [
        { ...snapshot('provider-b').assets[0]!, balance: '1' },
        snapshot('provider-b').assets[1]!
      ]
    }
  ],
  [
    'stale time',
    {
      ...snapshot('provider-b'),
      checkedAt: '2026-07-14T23:00:00.000Z'
    }
  ],
  ['wrong provider', { ...snapshot('provider-b'), providerId: 'provider-c' }]
];

describe('qualified wallet observation', () => {
  it('returns only non-zero holdings after exact provider agreement', async () => {
    const primary = provider('provider-a');
    const secondary = provider('provider-b');
    const observation = createQualifiedWalletObservation({
      clock: () => now,
      providers: [primary, secondary],
      publicState: publicState()
    });

    const mixedCaseAddress = `0x${address.slice(2).toUpperCase()}`;
    await expect(observation.getHoldings(mixedCaseAddress)).resolves.toEqual({
      address,
      networkName: 'Robinhood Chain',
      chainId: 4663,
      blockNumber: '100',
      blockHash,
      holdings: [
        {
          assetId: 'asset-a',
          symbol: 'ASA',
          balance: '2500000',
          decimals: 6,
          blockNumber: '100',
          finality: 'final',
          source: 'observed_onchain'
        }
      ],
      providerAgreement: 'agreed',
      qualified: true,
      observedAt: '2026-07-15T00:00:10.000Z'
    });
    expect(primary.read).toHaveBeenCalledWith({
      address,
      chainId: 4663,
      blockNumber: '100',
      targets: assets.data.map((asset) => ({
        assetId: asset.id,
        symbol: asset.symbol,
        contractAddress: asset.contractAddress
      }))
    });
    expect(secondary.read).toHaveBeenCalledOnce();
  });

  it('makes no provider request without current durable qualification', async () => {
    const primary = provider('provider-a');
    const secondary = provider('provider-b');
    const observation = createQualifiedWalletObservation({
      clock: () => now,
      providers: [primary, secondary],
      publicState: publicState({ ...assets, qualified: false })
    });

    await expect(observation.getHoldings(address)).rejects.toThrow(
      'Qualified wallet holdings are unavailable.'
    );
    expect(primary.read).not.toHaveBeenCalled();
    expect(secondary.read).not.toHaveBeenCalled();
  });

  it.each(disagreementCases)(
    'fails closed on provider %s disagreement',
    async (_name, secondarySnapshot) => {
      const observation = createQualifiedWalletObservation({
        clock: () => now,
        providers: [
          provider('provider-a'),
          provider('provider-b', secondarySnapshot)
        ],
        publicState: publicState()
      });

      await expect(observation.getHoldings(address)).rejects.toThrow(
        'Qualified wallet holdings are unavailable.'
      );
    }
  );

  it('requires two independent providers and bounded configuration', () => {
    expect(() =>
      createQualifiedWalletObservation({
        providers: [provider('provider-a'), provider('provider-a')],
        publicState: publicState()
      })
    ).toThrow('Holdings providers must be independent.');
    expect(() =>
      createQualifiedWalletObservation({
        maximumAssets: 101,
        providers: [provider('provider-a'), provider('provider-b')],
        publicState: publicState()
      })
    ).toThrow('Holdings asset limit is invalid.');
  });

  it('redacts provider failure details', async () => {
    const failed = provider('provider-a');
    failed.read.mockRejectedValue(new Error('private endpoint detail'));
    const observation = createQualifiedWalletObservation({
      clock: () => now,
      providers: [failed, provider('provider-b')],
      publicState: publicState()
    });

    await expect(observation.getHoldings(address)).rejects.toThrow(
      'Qualified wallet holdings are unavailable.'
    );
    await expect(observation.getHoldings(address)).rejects.not.toThrow(
      'private endpoint detail'
    );
  });
});
