import {
  createDirectorySchemas,
  createTrackBActionPreflightSchemas,
  economicEnvironmentSchema,
  economicReleaseStateObservationSchema,
  trackBRouterPolicySchema,
  type DirectoryAssetObservation,
  type EconomicEnvironment,
  type EconomicReleaseStateObservation,
  type EconomicReleaseStatePort,
  type TrackBActionObligations,
  type TrackBActionObligationPolicy,
  type TrackBActionPreflightPort,
  type TrackBActionPreflightRequest,
  type TrackBRouterPolicy,
  type TrackBSpendableBalanceObservation,
  type TrackBSpendableBalanceObserver
} from '@project-dino/contracts';

export interface TrackBPreflightDirectorySnapshotSource {
  getSnapshot(input: {
    environment: EconomicEnvironment;
    chainId: number;
    assetId: string;
    referenceBlockNumber: string;
    referenceBlockHash: string;
  }): Promise<unknown>;
}

export type EconomicActionPreflightFailureReason =
  'request_mismatch' | 'dependency_unavailable';

export class EconomicActionPreflightError extends Error {
  readonly reason: EconomicActionPreflightFailureReason;

  constructor(reason: EconomicActionPreflightFailureReason) {
    super('Economic action preflight is unavailable.');
    this.name = 'EconomicActionPreflightError';
    this.reason = reason;
  }
}

export interface CreateTrackBEconomicActionPreflightInput {
  environment: EconomicEnvironment;
  policy: unknown;
  directory: TrackBPreflightDirectorySnapshotSource;
  obligationPolicy: TrackBActionObligationPolicy;
  balanceObserver: TrackBSpendableBalanceObserver;
  releaseState: EconomicReleaseStatePort;
  now: () => Date;
  dependencyTimeoutMs: number;
}

function isSameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function isCurrentWindow(
  observedAt: string,
  expiresAt: string,
  checkedAt: number
): boolean {
  const observed = Date.parse(observedAt);
  const expires = Date.parse(expiresAt);
  return observed <= checkedAt && checkedAt < expires;
}

function hasBoundedWindow(
  observedAt: string,
  expiresAt: string,
  maximumSeconds: number
): boolean {
  const duration = Date.parse(expiresAt) - Date.parse(observedAt);
  return duration > 0 && duration <= maximumSeconds * 1000;
}

function requireTrustedTime(now: () => Date): {
  milliseconds: number;
  iso: string;
} {
  try {
    const instant = now();
    const milliseconds = instant.getTime();
    if (!Number.isFinite(milliseconds)) {
      throw new Error('invalid time');
    }
    return { milliseconds, iso: instant.toISOString() };
  } catch {
    throw new EconomicActionPreflightError('dependency_unavailable');
  }
}

function withTimeout<Value>(
  operation: () => Promise<Value>,
  timeoutMs: number
): Promise<Value> {
  return new Promise<Value>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('dependency timeout')),
      timeoutMs
    );
    Promise.resolve()
      .then(operation)
      .then(resolve, reject)
      .finally(() => clearTimeout(timer));
  });
}

function parseRequest(
  requestSchema: ReturnType<
    typeof createTrackBActionPreflightSchemas
  >['requestSchema'],
  input: unknown
): TrackBActionPreflightRequest {
  try {
    return requestSchema.parse(input);
  } catch {
    throw new EconomicActionPreflightError('request_mismatch');
  }
}

function evidenceExpiry(input: {
  checkedAt: number;
  maximumFreshnessSeconds: number;
  deadline: string;
  directoryExpiresAt: string;
  releaseExpiresAt: string;
  balanceExpiresAt?: string;
}): string {
  const bounds = [
    input.checkedAt + input.maximumFreshnessSeconds * 1000,
    Date.parse(input.deadline),
    Date.parse(input.directoryExpiresAt),
    Date.parse(input.releaseExpiresAt)
  ];
  if (input.balanceExpiresAt !== undefined) {
    bounds.push(Date.parse(input.balanceExpiresAt));
  }
  const expiresAt = Math.min(...bounds);
  if (!Number.isFinite(expiresAt) || expiresAt <= input.checkedAt) {
    throw new EconomicActionPreflightError('dependency_unavailable');
  }
  return new Date(expiresAt).toISOString();
}

function isExactBalanceObservation(
  observation: TrackBSpendableBalanceObservation,
  request: TrackBActionPreflightRequest,
  checkedAt: number,
  maximumFreshnessSeconds: number
): boolean {
  return (
    isSameAddress(observation.wallet, request.wallet) &&
    observation.chainId === request.chainId &&
    isSameAddress(observation.token, request.tokenIn) &&
    observation.blockNumber === request.referenceBlockNumber &&
    observation.blockHash.toLowerCase() ===
      request.referenceBlockHash.toLowerCase() &&
    isCurrentWindow(observation.observedAt, observation.expiresAt, checkedAt) &&
    hasBoundedWindow(
      observation.observedAt,
      observation.expiresAt,
      maximumFreshnessSeconds
    )
  );
}

export function createTrackBEconomicActionPreflight(
  input: CreateTrackBEconomicActionPreflightInput
): TrackBActionPreflightPort {
  const environment = economicEnvironmentSchema.parse(input.environment);
  const policy: TrackBRouterPolicy = trackBRouterPolicySchema.parse(
    input.policy
  );
  if (
    !Number.isSafeInteger(input.dependencyTimeoutMs) ||
    input.dependencyTimeoutMs < 1 ||
    input.dependencyTimeoutMs > 30_000
  ) {
    throw new Error('Economic action preflight timeout is invalid.');
  }
  const schemas = createTrackBActionPreflightSchemas(environment, policy);
  const directorySchemas = createDirectorySchemas(environment);

  return Object.freeze({
    async preflight(requestInput: TrackBActionPreflightRequest) {
      const request = parseRequest(schemas.requestSchema, requestInput);
      let obligations: TrackBActionObligations;
      let directorySnapshot: DirectoryAssetObservation;
      let release: EconomicReleaseStateObservation;

      try {
        const [rawObligations, rawDirectory, rawRelease] = await Promise.all([
          withTimeout(
            () => input.obligationPolicy.obligations(request),
            input.dependencyTimeoutMs
          ),
          withTimeout(
            () =>
              input.directory.getSnapshot({
                environment,
                chainId: schemas.chainId,
                assetId: request.assetId,
                referenceBlockNumber: request.referenceBlockNumber,
                referenceBlockHash: request.referenceBlockHash
              }),
            input.dependencyTimeoutMs
          ),
          withTimeout(
            () =>
              input.releaseState.getState({
                track: 'track_b',
                environment,
                chainId: schemas.chainId,
                policyId: policy.policyId,
                policyVersion: policy.policyVersion
              }),
            input.dependencyTimeoutMs
          )
        ]);
        obligations = schemas
          .obligationsForRequestSchema(request)
          .parse(rawObligations);
        directorySnapshot =
          directorySchemas.directoryAssetObservationSchema.parse(rawDirectory);
        release = economicReleaseStateObservationSchema.parse(rawRelease);
      } catch {
        throw new EconomicActionPreflightError('dependency_unavailable');
      }

      let rawBalance: unknown;
      let balanceReadSucceeded = true;
      try {
        rawBalance = await withTimeout(
          () =>
            input.balanceObserver.observe({
              wallet: request.wallet,
              chainId: request.chainId,
              token: request.tokenIn,
              blockNumber: request.referenceBlockNumber,
              blockHash: request.referenceBlockHash
            }),
          input.dependencyTimeoutMs
        );
      } catch {
        balanceReadSucceeded = false;
      }

      const time = requireTrustedTime(input.now);
      if (
        request.deadline === time.iso ||
        Date.parse(request.deadline) <= time.milliseconds ||
        directorySnapshot.environment !== environment ||
        directorySnapshot.chainId !== schemas.chainId ||
        directorySnapshot.assetId !== policy.assetId ||
        !isSameAddress(
          directorySnapshot.contractAddress,
          policy.assetContract
        ) ||
        directorySnapshot.referenceBlock !== request.referenceBlockNumber ||
        directorySnapshot.referenceHash.toLowerCase() !==
          request.referenceBlockHash.toLowerCase() ||
        directorySnapshot.state !== 'verified' ||
        directorySnapshot.reason !== 'exact_provider_agreement' ||
        !isCurrentWindow(
          directorySnapshot.observedAt,
          directorySnapshot.expiresAt,
          time.milliseconds
        ) ||
        release.track !== 'track_b' ||
        release.environment !== environment ||
        release.chainId !== schemas.chainId ||
        release.policyId !== policy.policyId ||
        release.policyVersion !== policy.policyVersion ||
        release.state.state !== 'entry_and_exit' ||
        !release.state.newEntryAllowed ||
        !isCurrentWindow(
          release.observedAt,
          release.expiresAt,
          time.milliseconds
        )
      ) {
        throw new EconomicActionPreflightError('dependency_unavailable');
      }

      const responseBase = {
        ...request,
        obligations,
        directorySnapshotId: directorySnapshot.observationId,
        economicReleaseId: release.releaseId,
        checkedAt: time.iso,
        schemaVersion: '1.0.0' as const
      };
      let observation: TrackBSpendableBalanceObservation | undefined;
      if (balanceReadSucceeded) {
        try {
          const parsed = schemas.balanceObservationSchema.parse(rawBalance);
          if (
            isExactBalanceObservation(
              parsed,
              request,
              time.milliseconds,
              policy.allowanceTtlSeconds
            )
          ) {
            observation = parsed;
          }
        } catch {
          observation = undefined;
        }
      }

      if (observation === undefined) {
        const response = {
          status: 'blocked' as const,
          reason: 'balance_unavailable' as const,
          ...responseBase,
          observations: [] as const,
          expiresAt: evidenceExpiry({
            checkedAt: time.milliseconds,
            maximumFreshnessSeconds: policy.allowanceTtlSeconds,
            deadline: request.deadline,
            directoryExpiresAt: directorySnapshot.expiresAt,
            releaseExpiresAt: release.expiresAt
          })
        };
        return schemas.responseForRequestSchema(request).parse(response);
      }

      const expiresAt = evidenceExpiry({
        checkedAt: time.milliseconds,
        maximumFreshnessSeconds: policy.allowanceTtlSeconds,
        deadline: request.deadline,
        directoryExpiresAt: directorySnapshot.expiresAt,
        releaseExpiresAt: release.expiresAt,
        balanceExpiresAt: observation.expiresAt
      });
      const sufficient =
        BigInt(observation.spendableBalance) >= BigInt(obligations[0].amount);
      const response = sufficient
        ? {
            status: 'available' as const,
            ...responseBase,
            observations: [observation] as const,
            expiresAt
          }
        : {
            status: 'blocked' as const,
            reason: 'insufficient_balance' as const,
            ...responseBase,
            observations: [observation] as const,
            expiresAt
          };
      return schemas.responseForRequestSchema(request).parse(response);
    }
  });
}
