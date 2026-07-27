import type {
  BlockEvidence,
  ObservationProviderPort,
  ProviderHead
} from './observation-coordinator.js';

export interface JsonRpcHttpResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

export type JsonRpcTransport = (
  endpoint: string,
  init: RequestInit
) => Promise<JsonRpcHttpResponse>;

export interface JsonRpcObservationProviderOptions {
  clock?: () => number;
  endpoint: string;
  id: string;
  timeoutMs?: number;
  transport?: JsonRpcTransport;
}

export interface BlockHeaderEvidence extends BlockEvidence {
  blockNumber: bigint;
  parentHash: string;
}

export interface JsonRpcObservedLog {
  address: string;
  blockHash: string;
  blockNumber: bigint;
  data: string;
  logIndex: number;
  topics: string[];
  transactionHash: string;
}

export interface RuntimeCodeEvidence {
  bytecode: string;
  checkedAt: number;
}

export interface ReadLogRangeInput {
  addresses: readonly string[];
  fromBlock: bigint;
  toBlock: bigint;
}

const quantityPattern = /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/;
const blockHashPattern = /^0x[a-fA-F0-9]{64}$/;
const addressPattern = /^0x[a-fA-F0-9]{40}$/;
const dataPattern = /^0x(?:[a-fA-F0-9]{2})*$/;
const maximumLogRange = 2_000n;
const maximumLogResults = 10_000;

function parseEndpoint(value: string): string {
  let endpoint: URL;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error('RPC endpoint URL is invalid.');
  }
  if (!['http:', 'https:'].includes(endpoint.protocol)) {
    throw new Error('RPC endpoint must use HTTP or HTTPS.');
  }
  if (endpoint.username || endpoint.password) {
    throw new Error('RPC endpoint URL cannot contain credentials.');
  }
  return endpoint.toString();
}

function parseQuantity(value: unknown): bigint {
  if (typeof value !== 'string' || !quantityPattern.test(value)) {
    throw new Error('JSON-RPC quantity is invalid.');
  }
  return BigInt(value);
}

function objectValue(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('JSON-RPC response is invalid.');
  }
  return value as Record<string, unknown>;
}

function blockHash(value: unknown, description: string): string {
  if (typeof value !== 'string' || !blockHashPattern.test(value)) {
    throw new Error(`${description} is invalid.`);
  }
  return value;
}

const defaultTransport: JsonRpcTransport = async (endpoint, init) =>
  fetch(endpoint, init);

export class JsonRpcObservationProvider implements ObservationProviderPort {
  readonly #clock: () => number;
  readonly #endpoint: string;
  readonly #timeoutMs: number;
  readonly #transport: JsonRpcTransport;
  #requestId = 0;
  public readonly id: string;

  public constructor(options: JsonRpcObservationProviderOptions) {
    const id = options.id.trim();
    if (!id) {
      throw new Error('Provider ID is required.');
    }
    const timeoutMs = options.timeoutMs ?? 5_000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
      throw new Error('RPC timeout must be a positive safe integer.');
    }

    this.id = id;
    this.#endpoint = parseEndpoint(options.endpoint);
    this.#timeoutMs = timeoutMs;
    this.#clock = options.clock ?? Date.now;
    this.#transport = options.transport ?? defaultTransport;
  }

  public async readHead(): Promise<ProviderHead> {
    const [chainResult, blockResult] = await Promise.all([
      this.#call('eth_chainId', []),
      this.#call('eth_blockNumber', [])
    ]);
    const chainId = parseQuantity(chainResult);
    if (chainId > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Chain ID exceeds the safe integer range.');
    }

    return {
      chainId: Number(chainId),
      latestBlock: parseQuantity(blockResult),
      checkedAt: this.#clock()
    };
  }

  public async readBlockHash(blockNumber: bigint): Promise<BlockEvidence> {
    const header = await this.readBlockHeader(blockNumber);
    return { blockHash: header.blockHash, checkedAt: header.checkedAt };
  }

  public async readBlockHeader(
    blockNumber: bigint
  ): Promise<BlockHeaderEvidence> {
    if (blockNumber < 0n) {
      throw new Error('Block number cannot be negative.');
    }
    const result = objectValue(
      await this.#call('eth_getBlockByNumber', [
        `0x${blockNumber.toString(16)}`,
        false
      ])
    );
    const responseBlockNumber = parseQuantity(result.number);
    if (responseBlockNumber !== blockNumber) {
      throw new Error('Block response number does not match the request.');
    }

    return {
      blockNumber: responseBlockNumber,
      blockHash: blockHash(result.hash, 'Block hash'),
      parentHash: blockHash(result.parentHash, 'Parent hash'),
      checkedAt: this.#clock()
    };
  }

  public async readCode(
    contractAddress: string,
    blockNumber: bigint
  ): Promise<RuntimeCodeEvidence> {
    if (!addressPattern.test(contractAddress)) {
      throw new Error('Code address is invalid.');
    }
    if (blockNumber < 0n) {
      throw new Error('Code block number cannot be negative.');
    }
    const result = await this.#call('eth_getCode', [
      contractAddress,
      `0x${blockNumber.toString(16)}`
    ]);
    if (typeof result !== 'string' || !dataPattern.test(result)) {
      throw new Error('JSON-RPC runtime bytecode is invalid.');
    }
    return { bytecode: result, checkedAt: this.#clock() };
  }

  public async readLogs(
    input: ReadLogRangeInput
  ): Promise<JsonRpcObservedLog[]> {
    if (input.fromBlock < 0n || input.toBlock < input.fromBlock) {
      throw new Error('Log block range is invalid.');
    }
    if (input.toBlock - input.fromBlock + 1n > maximumLogRange) {
      throw new Error('Log block range exceeds the configured maximum.');
    }
    if (input.addresses.length < 1 || input.addresses.length > 100) {
      throw new Error('Log address count is invalid.');
    }
    const addresses = input.addresses.map((address) => {
      if (!addressPattern.test(address)) {
        throw new Error('Log address is invalid.');
      }
      return address;
    });
    const allowedAddresses = new Set(
      addresses.map((address) => address.toLowerCase())
    );
    if (allowedAddresses.size !== addresses.length) {
      throw new Error('Log addresses must be unique.');
    }

    const result = await this.#call('eth_getLogs', [
      {
        address: addresses,
        fromBlock: `0x${input.fromBlock.toString(16)}`,
        toBlock: `0x${input.toBlock.toString(16)}`
      }
    ]);
    if (!Array.isArray(result)) {
      throw new Error('JSON-RPC log result is invalid.');
    }
    if (result.length > maximumLogResults) {
      throw new Error('JSON-RPC log result exceeds the configured maximum.');
    }

    return result
      .map((value): JsonRpcObservedLog => {
        const log = objectValue(value);
        if (
          typeof log.address !== 'string' ||
          !addressPattern.test(log.address) ||
          !allowedAddresses.has(log.address.toLowerCase())
        ) {
          throw new Error('JSON-RPC log address is invalid.');
        }
        const logBlockNumber = parseQuantity(log.blockNumber);
        if (
          logBlockNumber < input.fromBlock ||
          logBlockNumber > input.toBlock
        ) {
          throw new Error('JSON-RPC log is outside the requested range.');
        }
        const logIndex = parseQuantity(log.logIndex);
        if (logIndex > BigInt(Number.MAX_SAFE_INTEGER)) {
          throw new Error('JSON-RPC log index exceeds the safe integer range.');
        }
        if (
          !Array.isArray(log.topics) ||
          log.topics.length > 4 ||
          !log.topics.every(
            (topic) => typeof topic === 'string' && blockHashPattern.test(topic)
          )
        ) {
          throw new Error('JSON-RPC log topics are invalid.');
        }
        if (typeof log.data !== 'string' || !dataPattern.test(log.data)) {
          throw new Error('JSON-RPC log data is invalid.');
        }
        if (log.removed !== false) {
          throw new Error(
            'Removed JSON-RPC log cannot be treated as canonical.'
          );
        }
        return {
          address: log.address,
          blockHash: blockHash(log.blockHash, 'JSON-RPC log block hash'),
          blockNumber: logBlockNumber,
          data: log.data,
          logIndex: Number(logIndex),
          topics: log.topics as string[],
          transactionHash: blockHash(
            log.transactionHash,
            'JSON-RPC log transaction hash'
          )
        };
      })
      .sort((left, right) => {
        if (left.blockNumber !== right.blockNumber) {
          return left.blockNumber < right.blockNumber ? -1 : 1;
        }
        if (left.logIndex !== right.logIndex) {
          return left.logIndex - right.logIndex;
        }
        return left.transactionHash
          .toLowerCase()
          .localeCompare(right.transactionHash.toLowerCase());
      });
  }

  async #call(method: string, params: readonly unknown[]): Promise<unknown> {
    const id = ++this.#requestId;
    let response: JsonRpcHttpResponse;
    try {
      response = await this.#transport(this.#endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(this.#timeoutMs)
      });
    } catch {
      throw new Error('JSON-RPC transport failed.');
    }
    if (!response.ok) {
      throw new Error('JSON-RPC request failed.');
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error('JSON-RPC response is invalid.');
    }
    const envelope = objectValue(body);
    if (envelope.jsonrpc !== '2.0' || envelope.id !== id) {
      throw new Error('JSON-RPC response does not match the request.');
    }
    if (envelope.error !== undefined) {
      throw new Error('JSON-RPC provider returned an error.');
    }
    if (!Object.hasOwn(envelope, 'result')) {
      throw new Error('JSON-RPC response has no result.');
    }
    return envelope.result;
  }
}
