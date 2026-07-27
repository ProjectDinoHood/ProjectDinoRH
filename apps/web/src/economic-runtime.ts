import { createTrackBActionPreflightSchemas } from '@project-dino/contracts/action-preflight';
import type { TrackBRouterPolicy } from '@project-dino/contracts';
import {
  createLocalSyntheticTrackBDexCalldataCodec,
  localSyntheticTrackBPolicy
} from '@project-dino/contracts/local-synthetic-track-b';
import {
  createTrackBRouterSchemas,
  type TrackBDexCalldataCodec
} from '@project-dino/contracts/track-b-router';
import { approvedStockTokenUniswapMarkets } from '@project-dino/observation/approved-stock-token-uniswap-registry';
import {
  createUniswapV3TrackBSwapCodec,
  type UniswapV3TrackBConfig
} from '@project-dino/observation/uniswap-v3-track-b-adapter';
import {
  createActionPreflightClient,
  createEconomicFlowClient,
  createEconomicPlanClient,
  type ActionPreflightClient,
  type EconomicFlowClient,
  type EconomicPlanClient
} from './api.js';

const uniswapLive = import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live';
const environment = uniswapLive ? ('mainnet' as const) : ('testnet' as const);
const tabSessionKey = uniswapLive
  ? 'dino.uniswap-live.tab-session'
  : 'dino.local-synthetic.tab-session';

function getTabSessionToken() {
  try {
    return sessionStorage.getItem(tabSessionKey) ?? undefined;
  } catch {
    return undefined;
  }
}

function saveTabSessionToken(token: string) {
  sessionStorage.setItem(tabSessionKey, token);
}

export type WebEconomicMarketRuntime = Readonly<{
  policy: TrackBRouterPolicy;
  config?: UniswapV3TrackBConfig;
  inputTokenDecimals: number;
  schemas: ReturnType<typeof createTrackBRouterSchemas>;
  preflightSchemas: ReturnType<typeof createTrackBActionPreflightSchemas>;
  flowClient: EconomicFlowClient;
  preflightClient: ActionPreflightClient;
  calldataCodec(venueId: string): TrackBDexCalldataCodec;
  planClientForVenue(venueId: string): EconomicPlanClient;
}>;

function createMarketRuntime(input: {
  policy: TrackBRouterPolicy;
  config?: UniswapV3TrackBConfig;
  inputTokenDecimals: number;
}): WebEconomicMarketRuntime {
  const schemas = createTrackBRouterSchemas(environment, input.policy);
  const preflightSchemas = createTrackBActionPreflightSchemas(
    environment,
    input.policy
  );
  const flowClient = createEconomicFlowClient({
    schemas,
    getTabSessionToken,
    saveTabSessionToken
  });
  const preflightClient = createActionPreflightClient({
    schemas: preflightSchemas,
    getTabSessionToken
  });
  const calldataCodec = (venueId: string) => {
    if (input.config !== undefined) {
      if (venueId !== input.config.venueId) {
        throw new Error('The selected on-chain venue is not approved.');
      }
      return createUniswapV3TrackBSwapCodec(input.config);
    }
    return createLocalSyntheticTrackBDexCalldataCodec(venueId);
  };
  return Object.freeze({
    policy: input.policy,
    ...(input.config === undefined ? {} : { config: input.config }),
    inputTokenDecimals: input.inputTokenDecimals,
    schemas,
    preflightSchemas,
    flowClient,
    preflightClient,
    calldataCodec,
    planClientForVenue(venueId: string) {
      return createEconomicPlanClient({
        schemas,
        preflightSchemas,
        calldataCodec: calldataCodec(venueId),
        getTabSessionToken
      });
    }
  });
}

const marketRuntimes = new Map<string, WebEconomicMarketRuntime>(
  (uniswapLive
    ? approvedStockTokenUniswapMarkets.map((market) => ({
        assetId: market.assetId,
        runtime: createMarketRuntime({
          policy: market.policy,
          config: market.config,
          inputTokenDecimals: market.poolBinding.usdGDecimals
        })
      }))
    : [
        {
          assetId: localSyntheticTrackBPolicy.assetId,
          runtime: createMarketRuntime({
            policy: localSyntheticTrackBPolicy,
            inputTokenDecimals: 0
          })
        }
      ]
  ).map(({ assetId, runtime }) => [assetId.toLowerCase(), runtime])
);

export function economicRuntimeForAsset(
  assetId: string
): WebEconomicMarketRuntime | undefined {
  return marketRuntimes.get(assetId.toLowerCase());
}

export function isEconomicAssetApproved(assetId: string): boolean {
  return marketRuntimes.has(assetId.toLowerCase());
}

const defaultRuntime = marketRuntimes.values().next()
  .value as WebEconomicMarketRuntime;

export const economicPolicy = defaultRuntime.policy;
export const economicRouterSchemas = defaultRuntime.schemas;
export const economicPreflightSchemas = defaultRuntime.preflightSchemas;
export const economicFlowClient = defaultRuntime.flowClient;

export function economicCalldataCodec(venueId: string) {
  return defaultRuntime.calldataCodec(venueId);
}

export const economicPreflightClient = defaultRuntime.preflightClient;

export function economicPlanClientForVenue(venueId: string) {
  return defaultRuntime.planClientForVenue(venueId);
}
