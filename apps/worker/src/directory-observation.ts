import {
  createDirectorySchemas,
  economicChainIdByEnvironment,
  economicEnvironmentSchema,
  evmBytes32Schema,
  evmAddressSchema,
  publicIdentifierSchema,
  type DirectoryAnalyticsObservation,
  type DirectoryAssetObservation,
  type DirectoryProviderSnapshot,
  type EconomicEnvironment
} from '@project-dino/contracts';
import { classifyAssetDirectory } from '@project-dino/observation';

export interface DirectoryProviderPort {
  readonly providerId: string;
  observeDirectory(): Promise<unknown>;
}

export interface DirectoryCanonicalBlockPort {
  resolveCanonicalHash(referenceBlock: string): Promise<string | undefined>;
}

export interface DirectoryObservationRepositoryPort {
  recordDirectoryCycle(
    assets: readonly DirectoryAssetObservation[],
    analytics: readonly DirectoryAnalyticsObservation[]
  ): Promise<'recorded' | 'unchanged'>;
}

export interface DirectoryObservationInput {
  environment: EconomicEnvironment;
  providers: readonly [DirectoryProviderPort, DirectoryProviderPort];
  expectedRegistry: {
    registryId: string;
    registryContract: string;
  };
  canonicalBlocks: DirectoryCanonicalBlockPort;
  repository: DirectoryObservationRepositoryPort;
  timeoutMs: number;
  now(): string;
}

const emptyCounts = () => ({
  verified: 0,
  incomplete: 0,
  conflicting: 0,
  stale: 0,
  unavailable: 0,
  unsupported: 0
});

function unavailableResult(
  reason: 'not_configured' | 'invalid_configuration' | 'observation_unavailable'
) {
  return Object.freeze({
    state: 'unavailable' as const,
    reason,
    counts: Object.freeze(emptyCounts()),
    persisted: false as const
  });
}

async function observeWithTimeout(
  provider: DirectoryProviderPort,
  timeoutMs: number
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(() => provider.observeDirectory()),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      })
    ]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

export async function runDirectoryObservation(
  input?: DirectoryObservationInput
) {
  if (input === undefined) {
    return unavailableResult('not_configured');
  }
  let environment: EconomicEnvironment;
  let registryId: string;
  let registryContract: string;
  let now: string;
  let providerIds: [string, string];
  try {
    environment = economicEnvironmentSchema.parse(input.environment);
    registryId = publicIdentifierSchema.parse(
      input.expectedRegistry.registryId
    );
    registryContract = evmAddressSchema.parse(
      input.expectedRegistry.registryContract
    );
    providerIds = [
      publicIdentifierSchema.parse(input.providers[0].providerId),
      publicIdentifierSchema.parse(input.providers[1].providerId)
    ];
    now = new Date(input.now()).toISOString();
    if (
      !Number.isSafeInteger(input.timeoutMs) ||
      input.timeoutMs < 1 ||
      input.timeoutMs > 30_000 ||
      providerIds[0] === providerIds[1]
    ) {
      return unavailableResult('invalid_configuration');
    }
  } catch {
    return unavailableResult('invalid_configuration');
  }

  const schemas = createDirectorySchemas(environment);
  const settled = await Promise.allSettled(
    input.providers.map((provider) =>
      observeWithTimeout(provider, input.timeoutMs)
    )
  );
  const snapshots: DirectoryProviderSnapshot[] = [];
  for (const [index, result] of settled.entries()) {
    const providerId = providerIds[index]!;
    if (result.status === 'rejected') {
      snapshots.push(
        schemas.directoryProviderSnapshotSchema.parse({
          status: 'unavailable',
          providerId,
          environment,
          chainId: economicChainIdByEnvironment[environment],
          registryId,
          registryContract,
          observedAt: now,
          reason: 'unavailable'
        })
      );
      continue;
    }
    try {
      const snapshot = schemas.directoryProviderSnapshotSchema.parse(
        result.value
      );
      if (snapshot.providerId !== providerId) {
        return unavailableResult('observation_unavailable');
      }
      snapshots.push(snapshot);
    } catch {
      return unavailableResult('observation_unavailable');
    }
  }

  const available = snapshots.find(
    (snapshot) => snapshot.status === 'available'
  );
  let canonicalReferenceHash = `0x${'0'.repeat(64)}`;
  if (available !== undefined) {
    try {
      const referenceBlock = publicIdentifierSchema.parse(
        available.referenceBlock
      );
      const resolved =
        await input.canonicalBlocks.resolveCanonicalHash(referenceBlock);
      canonicalReferenceHash = evmBytes32Schema.parse(resolved);
    } catch {
      return unavailableResult('observation_unavailable');
    }
  }

  let cycle: ReturnType<typeof classifyAssetDirectory>;
  try {
    cycle = classifyAssetDirectory({
      environment,
      snapshots: snapshots as [
        DirectoryProviderSnapshot,
        DirectoryProviderSnapshot
      ],
      expectedRegistry: { registryId, registryContract },
      canonicalReferenceHash,
      now
    });
  } catch {
    return unavailableResult('observation_unavailable');
  }

  try {
    await input.repository.recordDirectoryCycle(cycle.assets, cycle.analytics);
  } catch {
    return unavailableResult('observation_unavailable');
  }
  return Object.freeze({
    state: cycle.state,
    counts: cycle.counts,
    persisted: true as const
  });
}
