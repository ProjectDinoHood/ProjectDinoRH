import {
  assetsResponseSchema,
  holdingsProviderSnapshotSchema,
  holdingsReadRequestSchema,
  networkStatusSchema,
  walletAddressSchema,
  walletHoldingsResponseSchema,
  type HoldingsProviderSnapshot,
  type WalletHoldingsResponse
} from '@project-dino/contracts';
import type { PublicStatePort, WalletObservationPort } from './ports.js';
import type { WalletReadProviderPort } from './wallet-rpc-provider.js';

export interface QualifiedWalletObservationOptions {
  clock?: () => number;
  maximumAssets?: number;
  providers: readonly [WalletReadProviderPort, WalletReadProviderPort];
  publicState: PublicStatePort;
  staleAfterMs?: number;
}

const unavailableMessage = 'Qualified wallet holdings are unavailable.';

function validateBound(value: number, maximum: number, description: string) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${description} is invalid.`);
  }
  return value;
}

function evidenceMap(snapshot: HoldingsProviderSnapshot) {
  return new Map(snapshot.assets.map((asset) => [asset.assetId, asset]));
}

function evidenceIsCurrent(value: string, now: number, staleAfterMs: number) {
  const checkedAt = Date.parse(value);
  return checkedAt <= now && now - checkedAt <= staleAfterMs;
}

export function createQualifiedWalletObservation(
  options: QualifiedWalletObservationOptions
): WalletObservationPort {
  const maximumAssets = validateBound(
    options.maximumAssets ?? 100,
    100,
    'Holdings asset limit'
  );
  const staleAfterMs = validateBound(
    options.staleAfterMs ?? 60_000,
    300_000,
    'Holdings stale interval'
  );
  const [primaryProvider, secondaryProvider] = options.providers;
  if (primaryProvider.id === secondaryProvider.id) {
    throw new Error('Holdings providers must be independent.');
  }
  const clock = options.clock ?? Date.now;

  return {
    getHoldings: async (addressInput): Promise<WalletHoldingsResponse> => {
      try {
        const address = walletAddressSchema.parse(addressInput).toLowerCase();
        const now = clock();
        if (!Number.isFinite(now) || now < 0) {
          throw new Error(unavailableMessage);
        }
        const [catalogInput, networkInput] = await Promise.all([
          options.publicState.listAssets(),
          options.publicState.getNetworkStatus()
        ]);
        const catalog = assetsResponseSchema.parse(catalogInput);
        const network = networkStatusSchema.parse(networkInput);
        if (
          !catalog.qualified ||
          catalog.data.length < 1 ||
          catalog.data.length > maximumAssets ||
          network.status !== 'healthy' ||
          network.providerAgreement !== 'agreed' ||
          network.networkName === null ||
          network.chainId === null ||
          network.latestObservedBlock === null ||
          !evidenceIsCurrent(network.checkedAt, now, staleAfterMs) ||
          catalog.data.some(
            (asset) =>
              asset.status !== 'observed' || asset.chainId !== network.chainId
          )
        ) {
          throw new Error(unavailableMessage);
        }
        const request = holdingsReadRequestSchema.parse({
          address,
          chainId: network.chainId,
          blockNumber: String(network.latestObservedBlock),
          targets: catalog.data.map((asset) => ({
            assetId: asset.id,
            symbol: asset.symbol,
            contractAddress: asset.contractAddress
          }))
        });
        const [primaryInput, secondaryInput] = await Promise.all([
          primaryProvider.read(request),
          secondaryProvider.read(request)
        ]);
        const primary = holdingsProviderSnapshotSchema.parse(primaryInput);
        const secondary = holdingsProviderSnapshotSchema.parse(secondaryInput);
        if (
          primary.providerId !== primaryProvider.id ||
          secondary.providerId !== secondaryProvider.id ||
          primary.chainId !== request.chainId ||
          secondary.chainId !== request.chainId ||
          primary.blockNumber !== request.blockNumber ||
          secondary.blockNumber !== request.blockNumber ||
          primary.blockHash.toLowerCase() !==
            secondary.blockHash.toLowerCase() ||
          !evidenceIsCurrent(primary.checkedAt, now, staleAfterMs) ||
          !evidenceIsCurrent(secondary.checkedAt, now, staleAfterMs) ||
          primary.assets.length !== request.targets.length ||
          secondary.assets.length !== request.targets.length
        ) {
          throw new Error(unavailableMessage);
        }
        const primaryAssets = evidenceMap(primary);
        const secondaryAssets = evidenceMap(secondary);
        const holdings = request.targets.flatMap((target) => {
          const primaryAsset = primaryAssets.get(target.assetId);
          const secondaryAsset = secondaryAssets.get(target.assetId);
          if (
            !primaryAsset ||
            !secondaryAsset ||
            primaryAsset.symbol !== target.symbol ||
            secondaryAsset.symbol !== target.symbol ||
            primaryAsset.contractAddress.toLowerCase() !==
              target.contractAddress.toLowerCase() ||
            secondaryAsset.contractAddress.toLowerCase() !==
              target.contractAddress.toLowerCase() ||
            primaryAsset.balance !== secondaryAsset.balance ||
            primaryAsset.decimals !== secondaryAsset.decimals
          ) {
            throw new Error(unavailableMessage);
          }
          if (primaryAsset.balance === '0') {
            return [];
          }
          return [
            {
              assetId: target.assetId,
              symbol: target.symbol,
              balance: primaryAsset.balance,
              decimals: primaryAsset.decimals,
              blockNumber: request.blockNumber,
              finality: 'final' as const,
              source: 'observed_onchain' as const
            }
          ];
        });

        return walletHoldingsResponseSchema.parse({
          address,
          networkName: network.networkName,
          chainId: network.chainId,
          blockNumber: request.blockNumber,
          blockHash: primary.blockHash.toLowerCase(),
          holdings,
          providerAgreement: 'agreed',
          qualified: true,
          observedAt: new Date(
            Math.max(
              Date.parse(primary.checkedAt),
              Date.parse(secondary.checkedAt)
            )
          ).toISOString()
        });
      } catch {
        throw new Error(unavailableMessage);
      }
    }
  };
}
