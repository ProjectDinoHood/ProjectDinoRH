import { getAddress, isAddress } from 'viem';
import { z } from 'zod';

export const ROBINHOOD_STOCK_TOKEN_ASSETS_URL =
  'https://api.robinhood.com/rhj/assets' as const;
export const ROBINHOOD_CHAIN_MAINNET_ID = 4663 as const;

const maximumAssets = 500;
const defaultTimeoutMs = 5_000;
const bytes32Schema = z.string().regex(/^0x[a-f0-9]{64}$/);
const multiplierSchema = z
  .string()
  .regex(/^\d+\.\d{18}$/)
  .refine((value) => BigInt(value.replace('.', '')) > 0n, {
    message: 'Stock Token multiplier must be positive.'
  });
const addressSchema = z
  .string()
  .refine((value) => isAddress(value, { strict: false }))
  .transform((value) => getAddress(value));

const deploymentSchema = z
  .object({
    contractAddress: addressSchema,
    chainId: z.number().int().positive()
  })
  .strict();

const tradingStatusSchema = z.enum([
  'TRADING_STATUS_TRADABLE',
  'TRADING_STATUS_UNTRADABLE'
]);

const tradingSessionSchema = z
  .object({
    whole: tradingStatusSchema,
    fractional: tradingStatusSchema
  })
  .strict();

const tradingCapabilitiesSchema = z
  .object({
    market: tradingSessionSchema,
    extended: tradingSessionSchema,
    overnight: tradingSessionSchema
  })
  .strict();

const assetSchema = z
  .object({
    id: bytes32Schema,
    tokenSymbol: z.string().min(1).max(24),
    tokenName: z.string().min(1).max(120),
    deployments: z.array(deploymentSchema).min(1).max(8),
    currentMultiplier: multiplierSchema,
    pendingMultiplier: z.union([z.literal(''), multiplierSchema]),
    pendingMultiplierEffectiveTime: z.iso.datetime().optional(),
    logoUrl: z.string().url(),
    tradingCapabilities: tradingCapabilitiesSchema.nullish(),
    status: z.enum([
      'ASSET_STATUS_UNSPECIFIED',
      'ASSET_STATUS_ACTIVE',
      'ASSET_STATUS_INACTIVE'
    ])
  })
  .strict();

const responseSchema = z
  .object({ assets: z.array(assetSchema).max(maximumAssets) })
  .strict();

export interface RobinhoodStockTokenSourceAsset {
  assetId: string;
  contractAddress: `0x${string}`;
  name: string;
  symbol: string;
  currentMultiplier: string;
  pendingMultiplier: string | null;
  logoUrl: string;
  status: 'active' | 'inactive' | 'unspecified';
  tradingCapabilities: Readonly<{
    market: Readonly<{
      whole: 'tradable' | 'untradable';
      fractional: 'tradable' | 'untradable';
    }>;
    extended: Readonly<{
      whole: 'tradable' | 'untradable';
      fractional: 'tradable' | 'untradable';
    }>;
    overnight: Readonly<{
      whole: 'tradable' | 'untradable';
      fractional: 'tradable' | 'untradable';
    }>;
  }> | null;
}

export interface RobinhoodStockTokenSourceResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export type RobinhoodStockTokenSourceTransport = (
  url: string,
  init: Readonly<{
    method: 'GET';
    redirect: 'error';
    credentials: 'omit';
    cache: 'no-store';
    headers: Readonly<{ accept: 'application/json' }>;
    signal: AbortSignal;
  }>
) => Promise<RobinhoodStockTokenSourceResponse>;

function statusLabel(
  status:
    'ASSET_STATUS_UNSPECIFIED' | 'ASSET_STATUS_ACTIVE' | 'ASSET_STATUS_INACTIVE'
): RobinhoodStockTokenSourceAsset['status'] {
  if (status === 'ASSET_STATUS_ACTIVE') return 'active';
  if (status === 'ASSET_STATUS_INACTIVE') return 'inactive';
  return 'unspecified';
}

function tradingStatusLabel(
  status: 'TRADING_STATUS_TRADABLE' | 'TRADING_STATUS_UNTRADABLE'
): 'tradable' | 'untradable' {
  return status === 'TRADING_STATUS_TRADABLE' ? 'tradable' : 'untradable';
}

function normalizeTradingCapabilities(
  capabilities: z.infer<typeof tradingCapabilitiesSchema> | null | undefined
): RobinhoodStockTokenSourceAsset['tradingCapabilities'] {
  if (!capabilities) return null;
  return Object.freeze({
    market: Object.freeze({
      whole: tradingStatusLabel(capabilities.market.whole),
      fractional: tradingStatusLabel(capabilities.market.fractional)
    }),
    extended: Object.freeze({
      whole: tradingStatusLabel(capabilities.extended.whole),
      fractional: tradingStatusLabel(capabilities.extended.fractional)
    }),
    overnight: Object.freeze({
      whole: tradingStatusLabel(capabilities.overnight.whole),
      fractional: tradingStatusLabel(capabilities.overnight.fractional)
    })
  });
}

export function parseRobinhoodStockTokenAssets(
  input: unknown
): readonly Readonly<RobinhoodStockTokenSourceAsset>[] {
  const parsed = responseSchema.parse(structuredClone(input));
  const assetIds = new Set<string>();
  const mainnetContracts = new Set<string>();
  const result = parsed.assets.map((asset) => {
    if (assetIds.has(asset.id)) {
      throw new Error('Robinhood Stock Token source contains a duplicate ID.');
    }
    assetIds.add(asset.id);
    const deployments = asset.deployments.filter(
      (deployment) => deployment.chainId === ROBINHOOD_CHAIN_MAINNET_ID
    );
    if (deployments.length !== 1) {
      throw new Error(
        'Robinhood Stock Token source must contain one mainnet deployment.'
      );
    }
    const contractAddress = deployments[0]!.contractAddress;
    const normalizedContract = contractAddress.toLowerCase();
    if (mainnetContracts.has(normalizedContract)) {
      throw new Error(
        'Robinhood Stock Token source contains a duplicate mainnet contract.'
      );
    }
    mainnetContracts.add(normalizedContract);
    return Object.freeze({
      assetId: asset.id,
      contractAddress,
      name: asset.tokenName,
      symbol: asset.tokenSymbol,
      currentMultiplier: asset.currentMultiplier,
      pendingMultiplier:
        asset.pendingMultiplier === '' ? null : asset.pendingMultiplier,
      logoUrl: asset.logoUrl,
      status: statusLabel(asset.status),
      tradingCapabilities: normalizeTradingCapabilities(
        asset.tradingCapabilities
      )
    });
  });
  result.sort((left, right) => left.assetId.localeCompare(right.assetId));
  return Object.freeze(result);
}

const defaultTransport: RobinhoodStockTokenSourceTransport = async (
  url,
  init
) => fetch(url, init);

export class RobinhoodStockTokenSource {
  readonly #transport: RobinhoodStockTokenSourceTransport;
  readonly #timeoutMs: number;

  constructor(
    options: Readonly<{
      transport?: RobinhoodStockTokenSourceTransport;
      timeoutMs?: number;
    }> = {}
  ) {
    const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    if (
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 30_000
    ) {
      throw new Error('Robinhood Stock Token source timeout is invalid.');
    }
    this.#transport = options.transport ?? defaultTransport;
    this.#timeoutMs = timeoutMs;
  }

  async list(): Promise<readonly Readonly<RobinhoodStockTokenSourceAsset>[]> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.#timeoutMs);
    try {
      const response = await this.#transport(ROBINHOOD_STOCK_TOKEN_ASSETS_URL, {
        method: 'GET',
        redirect: 'error',
        credentials: 'omit',
        cache: 'no-store',
        headers: { accept: 'application/json' },
        signal: controller.signal
      });
      if (!response.ok) {
        throw new Error(
          `Robinhood Stock Token source returned HTTP ${response.status}.`
        );
      }
      if (response.url !== ROBINHOOD_STOCK_TOKEN_ASSETS_URL) {
        throw new Error('Robinhood Stock Token source changed origin.');
      }
      const contentType = response.headers.get('content-type');
      if (contentType?.split(';', 1)[0]?.trim() !== 'application/json') {
        throw new Error('Robinhood Stock Token source returned non-JSON data.');
      }
      return parseRobinhoodStockTokenAssets(await response.json());
    } finally {
      clearTimeout(timeout);
    }
  }
}
