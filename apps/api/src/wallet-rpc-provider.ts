import {
  holdingsProviderSnapshotSchema,
  holdingsReadRequestSchema,
  publicIdentifierSchema,
  type HoldingsProviderSnapshot,
  type HoldingsReadRequest
} from '@project-dino/contracts';

export interface WalletRpcHttpResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

export type WalletRpcTransport = (
  endpoint: string,
  init: RequestInit
) => Promise<WalletRpcHttpResponse>;

export interface WalletReadProviderPort {
  readonly id: string;
  read(input: HoldingsReadRequest): Promise<HoldingsProviderSnapshot>;
}

export interface WalletRpcProviderOptions {
  clock?: () => number;
  endpoint: string;
  id: string;
  maximumAttempts?: number;
  timeoutMs?: number;
  transport?: WalletRpcTransport;
}

interface RpcCall {
  id: number;
  jsonrpc: '2.0';
  method: string;
  params: readonly unknown[];
}

const quantityPattern = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/;
const blockHashPattern = /^0x[a-fA-F0-9]{64}$/;
const abiWordPattern = /^0x[a-fA-F0-9]{64}$/;
const balanceOfSelector = '70a08231';
const decimalsSelector = '0x313ce567';
const defaultTransport: WalletRpcTransport = async (endpoint, init) =>
  fetch(endpoint, init);

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('Wallet RPC response is invalid.');
  }
  return value as Record<string, unknown>;
}

function parseEndpoint(value: string): string {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error('Wallet RPC endpoint URL is invalid.');
  }
  if (!['http:', 'https:'].includes(endpoint.protocol)) {
    throw new Error('Wallet RPC endpoint must use HTTP or HTTPS.');
  }
  if (endpoint.username || endpoint.password) {
    throw new Error('Wallet RPC endpoint cannot contain credentials.');
  }
  return endpoint.toString();
}

function parseQuantity(value: unknown, description: string): bigint {
  if (typeof value !== 'string' || !quantityPattern.test(value)) {
    throw new Error(`${description} is invalid.`);
  }
  return BigInt(value);
}

function parseWord(value: unknown, description: string): bigint {
  if (typeof value !== 'string' || !abiWordPattern.test(value)) {
    throw new Error(`${description} is invalid.`);
  }
  return BigInt(value);
}

function encodeBalanceOf(address: string): string {
  return `0x${balanceOfSelector}${address.slice(2).padStart(64, '0')}`;
}

export class WalletRpcProvider implements WalletReadProviderPort {
  readonly #clock: () => number;
  readonly #endpoint: string;
  readonly #maximumAttempts: number;
  readonly #timeoutMs: number;
  readonly #transport: WalletRpcTransport;
  public readonly id: string;

  public constructor(options: WalletRpcProviderOptions) {
    this.id = publicIdentifierSchema.parse(options.id);
    this.#endpoint = parseEndpoint(options.endpoint);
    this.#clock = options.clock ?? Date.now;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
    this.#maximumAttempts = options.maximumAttempts ?? 1;
    this.#transport = options.transport ?? defaultTransport;
    if (
      !Number.isSafeInteger(this.#timeoutMs) ||
      this.#timeoutMs < 1 ||
      this.#timeoutMs > 30_000
    ) {
      throw new Error('Wallet RPC timeout is invalid.');
    }
    if (
      !Number.isSafeInteger(this.#maximumAttempts) ||
      this.#maximumAttempts < 1 ||
      this.#maximumAttempts > 2
    ) {
      throw new Error('Wallet RPC attempt count is invalid.');
    }
  }

  public async read(
    input: HoldingsReadRequest
  ): Promise<HoldingsProviderSnapshot> {
    const request = holdingsReadRequestSchema.parse(input);
    const targets = [...request.targets].sort((left, right) =>
      left.assetId.localeCompare(right.assetId)
    );
    const blockTag = `0x${BigInt(request.blockNumber).toString(16)}`;
    const calls: RpcCall[] = [
      { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'eth_getBlockByNumber',
        params: [blockTag, false]
      }
    ];
    targets.forEach((target, index) => {
      calls.push(
        {
          jsonrpc: '2.0',
          id: 3 + index * 2,
          method: 'eth_call',
          params: [
            {
              to: target.contractAddress,
              data: encodeBalanceOf(request.address)
            },
            blockTag
          ]
        },
        {
          jsonrpc: '2.0',
          id: 4 + index * 2,
          method: 'eth_call',
          params: [
            { to: target.contractAddress, data: decimalsSelector },
            blockTag
          ]
        }
      );
    });

    const results = await this.#batch(calls);
    const chainId = parseQuantity(results.get(1), 'Wallet RPC chain ID');
    if (chainId > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Wallet RPC chain ID exceeds the safe range.');
    }
    const header = objectValue(results.get(2));
    if (
      parseQuantity(header.number, 'Wallet RPC block number') !==
      BigInt(request.blockNumber)
    ) {
      throw new Error('Wallet RPC block does not match the request.');
    }
    if (
      typeof header.hash !== 'string' ||
      !blockHashPattern.test(header.hash)
    ) {
      throw new Error('Wallet RPC block hash is invalid.');
    }
    const checkedAt = this.#clock();
    if (!Number.isFinite(checkedAt) || checkedAt < 0) {
      throw new Error('Wallet RPC check time is invalid.');
    }

    return holdingsProviderSnapshotSchema.parse({
      providerId: this.id,
      chainId: Number(chainId),
      blockNumber: request.blockNumber,
      blockHash: header.hash,
      checkedAt: new Date(checkedAt).toISOString(),
      assets: targets.map((target, index) => {
        const balance = parseWord(
          results.get(3 + index * 2),
          'Wallet RPC balance'
        );
        const decimals = parseWord(
          results.get(4 + index * 2),
          'Wallet RPC decimals'
        );
        if (decimals > 255n) {
          throw new Error('Wallet RPC decimals are invalid.');
        }
        return {
          ...target,
          balance: balance.toString(),
          decimals: Number(decimals)
        };
      })
    });
  }

  async #batch(calls: readonly RpcCall[]): Promise<Map<number, unknown>> {
    let body: unknown;
    for (let attempt = 1; attempt <= this.#maximumAttempts; attempt += 1) {
      try {
        const response = await this.#transport(this.#endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(calls),
          signal: AbortSignal.timeout(this.#timeoutMs)
        });
        if (!response.ok) {
          throw new Error('Wallet RPC request failed.');
        }
        body = await response.json();
        break;
      } catch {
        if (attempt === this.#maximumAttempts) {
          throw new Error('Wallet RPC transport failed.');
        }
      }
    }
    if (!Array.isArray(body) || body.length !== calls.length) {
      throw new Error('Wallet RPC batch response is invalid.');
    }
    const expectedIds = new Set(calls.map((call) => call.id));
    const results = new Map<number, unknown>();
    for (const value of body) {
      const envelope = objectValue(value);
      if (
        envelope.jsonrpc !== '2.0' ||
        !Number.isSafeInteger(envelope.id) ||
        !expectedIds.has(envelope.id as number) ||
        results.has(envelope.id as number) ||
        envelope.error !== undefined ||
        !Object.hasOwn(envelope, 'result')
      ) {
        throw new Error('Wallet RPC batch response is invalid.');
      }
      results.set(envelope.id as number, envelope.result);
    }
    return results;
  }
}
