import {
  economicEnvironmentSchema,
  trackBRouterPolicySchema,
  type TrackBRouterPolicy,
  type TrackBRouterServices
} from '@project-dino/contracts';
import type { NetworkStatusPort, ReceiptObservationPort } from './ports.js';
import type {
  EconomicEligibilityCallbackAuthenticator,
  EconomicRouteOptions
} from './economic-routes.js';
import {
  createEconomicSessionManager,
  type EconomicSessionRandomBytes
} from './economic-session.js';

export type EconomicNodeEnvironment = 'development' | 'test' | 'production';

export type ColdEconomicRuntimeInput = Readonly<{
  mode: 'cold';
  nodeEnvironment: EconomicNodeEnvironment;
}>;

export type LocalSyntheticEconomicRuntimeInput = Readonly<{
  mode: 'local_synthetic';
  nodeEnvironment: EconomicNodeEnvironment;
  environment: 'testnet';
  policy: TrackBRouterPolicy;
  origin: string;
  services: TrackBRouterServices;
  callbackAuthenticator: EconomicEligibilityCallbackAuthenticator;
  clock?: () => Date;
  sessionRandomBytes?: EconomicSessionRandomBytes;
  maximumSessions?: number;
  dependencyTimeoutMs?: number;
}>;

type UniswapLiveEconomicRuntimeBase = Readonly<{
  mode: 'uniswap_live';
  nodeEnvironment: EconomicNodeEnvironment;
  environment: 'mainnet';
  origin: string;
  services: TrackBRouterServices;
  rpcProviderCount: 1 | 2;
  networkStatus?: NetworkStatusPort;
  callbackAuthenticator: EconomicEligibilityCallbackAuthenticator;
  clock?: () => Date;
  sessionRandomBytes?: EconomicSessionRandomBytes;
  maximumSessions?: number;
  dependencyTimeoutMs?: number;
}>;

export type UniswapLiveEconomicRuntimeInput = UniswapLiveEconomicRuntimeBase &
  (
    | Readonly<{
        policy: TrackBRouterPolicy;
        policies?: never;
      }>
    | Readonly<{
        policy?: never;
        policies: readonly TrackBRouterPolicy[];
      }>
  );

export type CreateEconomicRuntimeInput =
  | ColdEconomicRuntimeInput
  | LocalSyntheticEconomicRuntimeInput
  | UniswapLiveEconomicRuntimeInput;

export type EconomicRuntime =
  | Readonly<{ state: 'cold' }>
  | Readonly<{
      state: 'entry_and_exit';
      mode: 'local_synthetic' | 'uniswap_live';
      nodeEnvironment: EconomicNodeEnvironment;
      routes: EconomicRouteOptions;
      receiptObservation: ReceiptObservationPort;
      networkStatus?: NetworkStatusPort;
    }>;

function hasFunction(
  value: unknown,
  property: string
): value is Record<string, (...arguments_: never[]) => unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, property) === 'function'
  );
}

function requireCompleteServices(services: TrackBRouterServices): void {
  const complete =
    hasFunction(services?.directory, 'list') &&
    hasFunction(services.directory, 'detail') &&
    hasFunction(services.directory, 'holdings') &&
    hasFunction(services.eligibility, 'initiate') &&
    hasFunction(services.eligibility, 'status') &&
    hasFunction(services.eligibility, 'cancel') &&
    hasFunction(services.eligibility, 'consumeCallback') &&
    hasFunction(services.quotes, 'quote') &&
    hasFunction(services.allowance, 'observe') &&
    hasFunction(services.dexCalls, 'codec') &&
    hasFunction(services.dexCalls, 'buildSwap') &&
    hasFunction(services.preflight, 'preflight') &&
    hasFunction(services.plans, 'prepare') &&
    hasFunction(services.gas, 'preflight') &&
    hasFunction(services.planStatus, 'status') &&
    hasFunction(services.planStatus, 'cancel') &&
    hasFunction(services.receipts, 'getReceipt') &&
    hasFunction(services.release, 'getState');
  if (!complete) {
    throw new Error('Economic synthetic dependencies are incomplete.');
  }
}

export function createEconomicRuntime(
  input: CreateEconomicRuntimeInput
): EconomicRuntime {
  if (input.mode === 'cold') {
    return Object.freeze({ state: 'cold' as const });
  }
  if (
    input.mode === 'local_synthetic' &&
    input.nodeEnvironment === 'production'
  ) {
    throw new Error(
      'Local synthetic economic runtime is unavailable in production.'
    );
  }
  const environment = economicEnvironmentSchema.parse(input.environment);
  if (input.mode === 'local_synthetic' && environment !== 'testnet') {
    throw new Error('Local synthetic economic runtime requires testnet.');
  }
  const policyInputs =
    input.mode === 'uniswap_live' && 'policies' in input
      ? input.policies
      : [input.policy];
  if (policyInputs === undefined || policyInputs.length === 0) {
    throw new Error('Economic runtime requires at least one policy.');
  }
  const policies = policyInputs.map((policy) =>
    trackBRouterPolicySchema.parse(policy)
  );
  const policy = policies[0]!;
  const policyAssets = new Set<string>();
  for (const candidate of policies) {
    const assetId = candidate.assetId.toLowerCase();
    if (
      policyAssets.has(assetId) ||
      candidate.policyId !== policy.policyId ||
      candidate.policyVersion !== policy.policyVersion ||
      candidate.eligibilityTtlSeconds !== policy.eligibilityTtlSeconds ||
      candidate.planStatusTtlSeconds !== policy.planStatusTtlSeconds ||
      candidate.eligibilityRateLimitPerMinute !==
        policy.eligibilityRateLimitPerMinute ||
      candidate.planStatusRateLimitPerMinute !==
        policy.planStatusRateLimitPerMinute
    ) {
      throw new Error('Economic runtime policies are inconsistent.');
    }
    policyAssets.add(assetId);
  }
  if (input.mode === 'uniswap_live') {
    for (const candidate of policies) {
      const venue = candidate.approvedVenues[0];
      if (
        environment !== 'mainnet' ||
        venue.venueId !== 'venue:uniswap:v3' ||
        venue.adapterId !== 'adapter:uniswap:v3:direct' ||
        venue.router.toLowerCase() !== venue.spender.toLowerCase() ||
        venue.swapSelector.toLowerCase() !== '0x5ae401dc' ||
        (input.rpcProviderCount !== 1 && input.rpcProviderCount !== 2)
      ) {
        throw new Error('Uniswap live economic runtime binding is invalid.');
      }
    }
  }
  requireCompleteServices(input.services);
  if (!hasFunction(input.callbackAuthenticator, 'authenticate')) {
    throw new Error('Economic synthetic dependencies are incomplete.');
  }
  const clock = input.clock ?? (() => new Date());
  const sessions = createEconomicSessionManager({
    origin: input.origin,
    eligibilityTtlSeconds: policy.eligibilityTtlSeconds,
    planStatusTtlSeconds: policy.planStatusTtlSeconds,
    clock,
    ...(input.sessionRandomBytes === undefined
      ? {}
      : { randomBytes: input.sessionRandomBytes }),
    ...(input.maximumSessions === undefined
      ? {}
      : { maximumSessions: input.maximumSessions })
  });
  const routes: EconomicRouteOptions = Object.freeze({
    environment,
    policy,
    policies: Object.freeze(policies),
    services: input.services,
    sessions,
    callbackAuthenticator: input.callbackAuthenticator,
    allowedOrigins: Object.freeze([input.origin]),
    clock,
    ...(input.dependencyTimeoutMs === undefined
      ? {}
      : { dependencyTimeoutMs: input.dependencyTimeoutMs })
  });
  return Object.freeze({
    state: 'entry_and_exit' as const,
    mode: input.mode,
    nodeEnvironment: input.nodeEnvironment,
    routes,
    receiptObservation: input.services.receipts,
    ...(input.mode === 'uniswap_live' && input.networkStatus
      ? { networkStatus: input.networkStatus }
      : {})
  });
}
