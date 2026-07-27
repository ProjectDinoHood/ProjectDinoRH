import { createHash } from 'node:crypto';
import {
  createDirectorySchemas,
  economicEnvironmentSchema,
  evmBytes32Schema,
  evmAddressSchema,
  publicIdentifierSchema,
  type EconomicEnvironment
} from '@project-dino/contracts';

export interface AssetDirectoryClassificationInput {
  environment: EconomicEnvironment;
  snapshots: readonly [unknown, unknown];
  expectedRegistry: {
    registryId: string;
    registryContract: string;
  };
  canonicalReferenceHash: string;
  now: string;
}

export type DirectoryCycleState =
  'processed' | 'incomplete' | 'conflicting' | 'stale' | 'unavailable';

const directoryStates = [
  'verified',
  'incomplete',
  'conflicting',
  'stale',
  'unavailable',
  'unsupported'
] as const;

function stableId(prefix: string, parts: readonly string[]): string {
  return `${prefix}:${createHash('sha256').update(parts.join('\0')).digest('hex')}`;
}

function sameText(left: string, right: string): boolean {
  return left === right;
}

function sameHex(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

export function classifyAssetDirectory(
  input: AssetDirectoryClassificationInput
) {
  const environment = economicEnvironmentSchema.parse(input.environment);
  const schemas = createDirectorySchemas(environment);
  const expectedRegistry = {
    registryId: publicIdentifierSchema.parse(input.expectedRegistry.registryId),
    registryContract: evmAddressSchema.parse(
      input.expectedRegistry.registryContract
    )
  };
  const canonicalReferenceHash = evmBytes32Schema.parse(
    input.canonicalReferenceHash
  );
  const now = Date.parse(input.now);
  if (!Number.isFinite(now)) {
    throw new Error('Directory classification time is invalid.');
  }
  const first = schemas.directoryProviderSnapshotSchema.parse(
    input.snapshots[0]
  );
  const second = schemas.directoryProviderSnapshotSchema.parse(
    input.snapshots[1]
  );
  if (
    Date.parse(first.observedAt) > now ||
    Date.parse(second.observedAt) > now
  ) {
    throw new Error('Directory provider evidence cannot be future-dated.');
  }
  const parsedSnapshots = [first, second].sort((left, right) =>
    left.providerId.localeCompare(right.providerId)
  );
  const parsedPrimary = parsedSnapshots[0]!;
  const parsedSecondary = parsedSnapshots[1]!;
  if (parsedPrimary.providerId === parsedSecondary.providerId) {
    throw new Error('Directory providers must be unique.');
  }
  const registryEvidenceConflicts =
    !sameText(parsedPrimary.registryId, expectedRegistry.registryId) ||
    !sameText(parsedSecondary.registryId, expectedRegistry.registryId) ||
    !sameHex(
      parsedPrimary.registryContract,
      expectedRegistry.registryContract
    ) ||
    !sameHex(
      parsedSecondary.registryContract,
      expectedRegistry.registryContract
    );
  if (first.status !== 'available' || second.status !== 'available') {
    const available =
      first.status === 'available'
        ? first
        : second.status === 'available'
          ? second
          : undefined;
    const counts = Object.fromEntries(
      directoryStates.map((state) => [state, 0])
    ) as Record<(typeof directoryStates)[number], number>;
    if (available === undefined) {
      return Object.freeze({
        state: 'unavailable' as const,
        counts: Object.freeze(counts),
        assets: Object.freeze([]),
        analytics: Object.freeze([])
      });
    }
    const referenceEvidenceConflicts = !sameHex(
      available.referenceHash,
      canonicalReferenceHash
    );
    const sourceIds = [first.providerId, second.providerId].sort() as [
      string,
      string
    ];
    const assets = available.entries.map((evidence) => {
      const state =
        evidence.status === 'unsupported'
          ? { state: 'unsupported' as const, reason: evidence.reason }
          : registryEvidenceConflicts
            ? {
                state: 'conflicting' as const,
                reason: 'identity_mismatch' as const
              }
            : referenceEvidenceConflicts
              ? {
                  state: 'unavailable' as const,
                  reason: 'noncanonical_reference' as const
                }
              : {
                  state: 'unavailable' as const,
                  reason: 'provider_unavailable' as const
                };
      return schemas.directoryAssetObservationSchema.parse({
        observationId: stableId('directory-observation', [
          environment,
          evidence.assetId,
          available.referenceBlock,
          available.referenceHash,
          state.state,
          state.reason
        ]),
        environment,
        chainId: schemas.chainId,
        registryId: expectedRegistry.registryId,
        registryEntryId: evidence.registryEntryId,
        assetId: evidence.assetId,
        contractAddress: evidence.contractAddress,
        codeHash: evidence.codeHash,
        name: evidence.name,
        symbol: evidence.symbol,
        decimals: evidence.status === 'candidate' ? evidence.decimals : null,
        ...state,
        sourceIds,
        referenceBlock: available.referenceBlock,
        referenceHash: available.referenceHash,
        observedAt: available.observedAt,
        expiresAt: available.expiresAt,
        economicallyEligible: false,
        schemaVersion: '1.0.0'
      });
    });
    assets.sort((left, right) => left.assetId.localeCompare(right.assetId));
    assets.forEach((asset) => {
      counts[asset.state] += 1;
    });
    const analytics = available.analytics.map((evidence) => {
      const reason = 'source_unavailable' as const;
      return schemas.directoryAnalyticsObservationSchema.parse({
        status: 'unavailable',
        analyticsId: stableId('directory-analytics-observation', [
          environment,
          evidence.analyticsId,
          available.referenceBlock,
          available.referenceHash,
          'unavailable',
          reason
        ]),
        assetId: evidence.assetId,
        kind: evidence.kind,
        methodologyId: evidence.methodologyId,
        reason,
        environment,
        chainId: schemas.chainId,
        sourceIds: [available.providerId],
        referenceBlock: available.referenceBlock,
        referenceHash: available.referenceHash,
        observedAt: available.observedAt,
        expiresAt: available.expiresAt,
        schemaVersion: '1.0.0'
      });
    });
    return Object.freeze({
      state: registryEvidenceConflicts
        ? ('conflicting' as const)
        : referenceEvidenceConflicts
          ? ('unavailable' as const)
          : counts.conflicting > 0
            ? ('conflicting' as const)
            : counts.unavailable > 0
              ? ('unavailable' as const)
              : ('incomplete' as const),
      counts: Object.freeze(counts),
      assets: Object.freeze(assets),
      analytics: Object.freeze(analytics)
    });
  }
  const snapshots = [first, second].sort((left, right) =>
    left.providerId.localeCompare(right.providerId)
  );
  const primary = snapshots[0]!;
  const secondary = snapshots[1]!;
  const providerReferenceConflict =
    !sameText(primary.referenceBlock, secondary.referenceBlock) ||
    !sameHex(primary.referenceHash, secondary.referenceHash);
  const noncanonicalReference =
    !providerReferenceConflict &&
    !sameHex(primary.referenceHash, canonicalReferenceHash);

  const primaryByEntry = new Map(
    primary.entries.map((entry) => [entry.registryEntryId, entry])
  );
  const secondaryByEntry = new Map(
    secondary.entries.map((entry) => [entry.registryEntryId, entry])
  );
  const sourceIds = [primary.providerId, secondary.providerId] as [
    string,
    string
  ];
  const observedAt =
    primary.observedAt >= secondary.observedAt
      ? primary.observedAt
      : secondary.observedAt;
  const expiresAt =
    primary.expiresAt <= secondary.expiresAt
      ? primary.expiresAt
      : secondary.expiresAt;
  const entryIds = [
    ...new Set([...primaryByEntry.keys(), ...secondaryByEntry.keys()])
  ];
  const assets = entryIds.map((registryEntryId) => {
    const left = primaryByEntry.get(registryEntryId);
    const right = secondaryByEntry.get(registryEntryId);
    const evidence = left ?? right;
    if (evidence === undefined) {
      throw new Error('Directory asset evidence is missing.');
    }
    let state:
      | { state: 'verified'; reason: 'exact_provider_agreement' }
      | { state: 'incomplete'; reason: 'missing_provider_entry' }
      | { state: 'stale'; reason: 'expired' }
      | { state: 'unavailable'; reason: 'noncanonical_reference' }
      | {
          state: 'unsupported';
          reason:
            | 'proxy_ambiguous'
            | 'malformed_decimals'
            | 'unsupported_contract'
            | 'unsupported_metadata';
        }
      | {
          state: 'conflicting';
          reason:
            | 'registry_replacement'
            | 'identity_mismatch'
            | 'contract_mismatch'
            | 'code_mismatch'
            | 'metadata_mismatch'
            | 'reference_mismatch';
        };
    const unsupported =
      left?.status === 'unsupported'
        ? left
        : right?.status === 'unsupported'
          ? right
          : undefined;
    if (unsupported !== undefined) {
      state = {
        state: 'unsupported',
        reason: unsupported.reason
      };
    } else if (registryEvidenceConflicts) {
      state = { state: 'conflicting', reason: 'identity_mismatch' };
    } else if (noncanonicalReference) {
      state = { state: 'unavailable', reason: 'noncanonical_reference' };
    } else if (providerReferenceConflict) {
      state = { state: 'conflicting', reason: 'reference_mismatch' };
    } else if (now >= Date.parse(expiresAt)) {
      state = { state: 'stale', reason: 'expired' };
    } else if (left === undefined || right === undefined) {
      state = { state: 'incomplete', reason: 'missing_provider_entry' };
    } else if (
      left.status !== 'candidate' ||
      right.status !== 'candidate' ||
      !sameText(left.assetId, right.assetId)
    ) {
      state = { state: 'conflicting', reason: 'registry_replacement' };
    } else if (!sameHex(left.contractAddress, right.contractAddress)) {
      state = { state: 'conflicting', reason: 'contract_mismatch' };
    } else if (!sameHex(left.codeHash, right.codeHash)) {
      state = { state: 'conflicting', reason: 'code_mismatch' };
    } else if (
      !sameText(left.name, right.name) ||
      !sameText(left.symbol, right.symbol) ||
      left.decimals !== right.decimals
    ) {
      state = { state: 'conflicting', reason: 'metadata_mismatch' };
    } else {
      state = { state: 'verified', reason: 'exact_provider_agreement' };
    }
    return schemas.directoryAssetObservationSchema.parse({
      observationId: stableId('directory-observation', [
        environment,
        evidence.assetId,
        primary.referenceBlock,
        primary.referenceHash,
        state.state,
        state.reason
      ]),
      environment,
      chainId: schemas.chainId,
      registryId: expectedRegistry.registryId,
      registryEntryId: evidence.registryEntryId,
      assetId: evidence.assetId,
      contractAddress: evidence.contractAddress,
      codeHash: evidence.codeHash,
      name: evidence.name,
      symbol: evidence.symbol,
      decimals: evidence.status === 'candidate' ? evidence.decimals : null,
      ...state,
      sourceIds,
      referenceBlock: primary.referenceBlock,
      referenceHash: primary.referenceHash,
      observedAt,
      expiresAt,
      economicallyEligible: false,
      schemaVersion: '1.0.0'
    });
  });
  assets.sort((left, right) => left.assetId.localeCompare(right.assetId));
  const analyticsKey = (candidate: {
    assetId: string;
    kind: string;
    methodologyId: string;
  }) => `${candidate.assetId}\0${candidate.kind}\0${candidate.methodologyId}`;
  const primaryAnalytics = new Map(
    primary.analytics.map((candidate) => [analyticsKey(candidate), candidate])
  );
  const secondaryAnalytics = new Map(
    secondary.analytics.map((candidate) => [analyticsKey(candidate), candidate])
  );
  const analytics = [
    ...new Set([...primaryAnalytics.keys(), ...secondaryAnalytics.keys()])
  ]
    .sort()
    .map((key) => {
      const left = primaryAnalytics.get(key);
      const right = secondaryAnalytics.get(key);
      const evidence = left ?? right;
      if (evidence === undefined) {
        throw new Error('Directory analytics evidence is missing.');
      }
      const closed = (
        reason: 'provider_disagreement' | 'source_unavailable' | 'stale'
      ) => ({
        status: 'unavailable' as const,
        analyticsId: evidence.analyticsId,
        assetId: evidence.assetId,
        kind: evidence.kind,
        methodologyId: evidence.methodologyId,
        reason
      });
      const classified =
        registryEvidenceConflicts || providerReferenceConflict
          ? closed('provider_disagreement')
          : noncanonicalReference
            ? closed('source_unavailable')
            : now >= Date.parse(expiresAt)
              ? closed('stale')
              : left === undefined || right === undefined
                ? closed('source_unavailable')
                : JSON.stringify(left) !== JSON.stringify(right)
                  ? closed('provider_disagreement')
                  : left;
      return schemas.directoryAnalyticsObservationSchema.parse({
        ...classified,
        analyticsId: stableId('directory-analytics-observation', [
          environment,
          evidence.analyticsId,
          primary.referenceBlock,
          primary.referenceHash,
          classified.status,
          classified.status === 'unavailable' ? classified.reason : 'available'
        ]),
        environment,
        chainId: schemas.chainId,
        sourceIds:
          left === undefined
            ? [secondary.providerId]
            : right === undefined
              ? [primary.providerId]
              : sourceIds,
        referenceBlock: primary.referenceBlock,
        referenceHash: primary.referenceHash,
        observedAt,
        expiresAt,
        schemaVersion: '1.0.0'
      });
    });
  const counts = Object.fromEntries(
    directoryStates.map((state) => [state, 0])
  ) as Record<(typeof directoryStates)[number], number>;
  assets.forEach((asset) => {
    counts[asset.state] += 1;
  });
  const state: DirectoryCycleState =
    registryEvidenceConflicts || providerReferenceConflict
      ? 'conflicting'
      : noncanonicalReference
        ? 'unavailable'
        : counts.unavailable > 0
          ? 'unavailable'
          : counts.conflicting > 0
            ? 'conflicting'
            : counts.stale > 0
              ? 'stale'
              : counts.incomplete > 0 || counts.unsupported > 0
                ? 'incomplete'
                : 'processed';

  return Object.freeze({
    state,
    counts: Object.freeze(counts),
    assets: Object.freeze(assets),
    analytics: Object.freeze(analytics)
  });
}
