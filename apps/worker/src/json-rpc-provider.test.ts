import { describe, expect, it } from 'vitest';
import {
  JsonRpcObservationProvider,
  type JsonRpcHttpResponse,
  type JsonRpcTransport
} from './json-rpc-provider.js';

interface TransportCall {
  endpoint: string;
  init: RequestInit;
}

function response(body: unknown, ok = true): JsonRpcHttpResponse {
  return { ok, json: () => Promise.resolve(body) };
}

function queuedTransport(responses: JsonRpcHttpResponse[]): {
  calls: TransportCall[];
  transport: JsonRpcTransport;
} {
  const calls: TransportCall[] = [];
  return {
    calls,
    transport: (endpoint, init) => {
      calls.push({ endpoint, init });
      const next = responses.shift();
      if (!next) {
        return Promise.reject(new Error('Unexpected transport call.'));
      }
      return Promise.resolve(next);
    }
  };
}

function requestBody(call: TransportCall): Record<string, unknown> {
  if (typeof call.init.body !== 'string') {
    throw new Error('Request body is missing.');
  }
  return JSON.parse(call.init.body) as Record<string, unknown>;
}

describe('JSON-RPC observation provider', () => {
  it('reads chain and block quantities without precision loss', async () => {
    const queue = queuedTransport([
      response({ jsonrpc: '2.0', id: 1, result: '0x1237' }),
      response({ jsonrpc: '2.0', id: 2, result: '0x20000000000001' })
    ]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      clock: () => 1_000,
      transport: queue.transport
    });

    await expect(provider.readHead()).resolves.toEqual({
      chainId: 4663,
      latestBlock: 9_007_199_254_740_993n,
      checkedAt: 1_000
    });
    expect(requestBody(queue.calls[0]!)).toMatchObject({
      method: 'eth_chainId',
      params: []
    });
    expect(requestBody(queue.calls[1]!)).toMatchObject({
      method: 'eth_blockNumber',
      params: []
    });
  });

  it('requests a block with a canonical hexadecimal quantity', async () => {
    const blockHash = `0x${'a'.repeat(64)}`;
    const parentHash = `0x${'b'.repeat(64)}`;
    const queue = queuedTransport([
      response({
        jsonrpc: '2.0',
        id: 1,
        result: {
          number: '0x20000000000001',
          hash: blockHash,
          parentHash
        }
      })
    ]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'http://127.0.0.1:8545',
      clock: () => 2_000,
      transport: queue.transport
    });

    await expect(
      provider.readBlockHash(9_007_199_254_740_993n)
    ).resolves.toEqual({ blockHash, checkedAt: 2_000 });
    expect(requestBody(queue.calls[0]!)).toMatchObject({
      method: 'eth_getBlockByNumber',
      params: ['0x20000000000001', false]
    });
  });

  it('reads block-scoped runtime bytecode', async () => {
    const address = `0x${'1'.repeat(40)}`;
    const queue = queuedTransport([
      response({ jsonrpc: '2.0', id: 1, result: '0x6001600055' })
    ]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      clock: () => 3_000,
      transport: queue.transport
    });

    await expect(provider.readCode(address, 100n)).resolves.toEqual({
      bytecode: '0x6001600055',
      checkedAt: 3_000
    });
    expect(requestBody(queue.calls[0]!)).toMatchObject({
      method: 'eth_getCode',
      params: [address, '0x64']
    });
  });

  it('rejects invalid code requests and malformed bytecode', async () => {
    const address = `0x${'1'.repeat(40)}`;
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: queuedTransport([
        response({ jsonrpc: '2.0', id: 1, result: '0x123' })
      ]).transport
    });

    await expect(provider.readCode(address, 1n)).rejects.toThrow(
      'JSON-RPC runtime bytecode is invalid.'
    );
    await expect(provider.readCode('invalid', 1n)).rejects.toThrow(
      'Code address is invalid.'
    );
    await expect(provider.readCode(address, -1n)).rejects.toThrow(
      'Code block number cannot be negative.'
    );
  });

  it('reads bounded logs and sorts validated results deterministically', async () => {
    const address = `0x${'1'.repeat(40)}`;
    const blockHash = `0x${'a'.repeat(64)}`;
    const topic = `0x${'b'.repeat(64)}`;
    const laterTransaction = `0x${'2'.repeat(64)}`;
    const earlierTransaction = `0x${'1'.repeat(64)}`;
    const queue = queuedTransport([
      response({
        jsonrpc: '2.0',
        id: 1,
        result: [
          {
            address,
            blockNumber: '0x65',
            blockHash,
            transactionHash: laterTransaction,
            logIndex: '0x1',
            topics: [topic],
            data: '0x1234',
            removed: false
          },
          {
            address: address.toUpperCase().replace('0X', '0x'),
            blockNumber: '0x64',
            blockHash,
            transactionHash: earlierTransaction,
            logIndex: '0x0',
            topics: [],
            data: '0x',
            removed: false
          }
        ]
      })
    ]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: queue.transport
    });

    const logs = await provider.readLogs({
      addresses: [address],
      fromBlock: 100n,
      toBlock: 101n
    });
    expect(logs.map((log) => log.transactionHash)).toEqual([
      earlierTransaction,
      laterTransaction
    ]);
    expect(requestBody(queue.calls[0]!)).toMatchObject({
      method: 'eth_getLogs',
      params: [
        {
          address: [address],
          fromBlock: '0x64',
          toBlock: '0x65'
        }
      ]
    });
  });

  it('rejects unsafe log ranges, removed logs, and oversized results', async () => {
    const address = `0x${'1'.repeat(40)}`;
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: queuedTransport([]).transport
    });
    await expect(
      provider.readLogs({
        addresses: [address],
        fromBlock: 0n,
        toBlock: 2_000n
      })
    ).rejects.toThrow('Log block range exceeds the configured maximum.');

    const removedQueue = queuedTransport([
      response({
        jsonrpc: '2.0',
        id: 1,
        result: [
          {
            address,
            blockNumber: '0x1',
            blockHash: `0x${'a'.repeat(64)}`,
            transactionHash: `0x${'2'.repeat(64)}`,
            logIndex: '0x0',
            topics: [],
            data: '0x',
            removed: true
          }
        ]
      })
    ]);
    const removedProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: removedQueue.transport
    });
    await expect(
      removedProvider.readLogs({
        addresses: [address],
        fromBlock: 1n,
        toBlock: 1n
      })
    ).rejects.toThrow('Removed JSON-RPC log cannot be treated as canonical.');

    const oversizedProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: queuedTransport([
        response({
          jsonrpc: '2.0',
          id: 1,
          result: Array.from({ length: 10_001 }, () => null)
        })
      ]).transport
    });
    await expect(
      oversizedProvider.readLogs({
        addresses: [address],
        fromBlock: 1n,
        toBlock: 1n
      })
    ).rejects.toThrow('JSON-RPC log result exceeds the configured maximum.');
  });

  it('rejects a block response for a different height', async () => {
    const queue = queuedTransport([
      response({
        jsonrpc: '2.0',
        id: 1,
        result: {
          number: '0x2',
          hash: `0x${'a'.repeat(64)}`,
          parentHash: `0x${'b'.repeat(64)}`
        }
      })
    ]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: queue.transport
    });
    await expect(provider.readBlockHeader(1n)).rejects.toThrow(
      'Block response number does not match the request.'
    );
  });

  it('rejects RPC errors and mismatched response IDs', async () => {
    const errorQueue = queuedTransport([
      response({
        jsonrpc: '2.0',
        id: 1,
        error: { code: -32_000, message: 'failed' }
      }),
      response({ jsonrpc: '2.0', id: 2, result: '0x1' })
    ]);
    const errorProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: errorQueue.transport
    });
    await expect(errorProvider.readHead()).rejects.toThrow(
      'JSON-RPC provider returned an error.'
    );

    const mismatchQueue = queuedTransport([
      response({ jsonrpc: '2.0', id: 9, result: '0x1237' }),
      response({ jsonrpc: '2.0', id: 2, result: '0x1' })
    ]);
    const mismatchProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: mismatchQueue.transport
    });
    await expect(mismatchProvider.readHead()).rejects.toThrow(
      'JSON-RPC response does not match the request.'
    );
  });

  it('rejects non-canonical quantities and missing blocks', async () => {
    const quantityQueue = queuedTransport([
      response({ jsonrpc: '2.0', id: 1, result: '0x01237' }),
      response({ jsonrpc: '2.0', id: 2, result: '0x1' })
    ]);
    const quantityProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: quantityQueue.transport
    });
    await expect(quantityProvider.readHead()).rejects.toThrow(
      'JSON-RPC quantity is invalid.'
    );

    const blockQueue = queuedTransport([
      response({ jsonrpc: '2.0', id: 1, result: null })
    ]);
    const blockProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test',
      transport: blockQueue.transport
    });
    await expect(blockProvider.readBlockHash(1n)).rejects.toThrow(
      'JSON-RPC response is invalid.'
    );
  });

  it('rejects failed HTTP responses without exposing the endpoint', async () => {
    const queue = queuedTransport([response({}, false), response({})]);
    const provider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: 'https://rpc.example.test/private',
      transport: queue.transport
    });

    await expect(provider.readHead()).rejects.toThrow(
      'JSON-RPC request failed.'
    );

    const secret = 'https://rpc.example.test/token-secret';
    const failingTransport: JsonRpcTransport = () =>
      Promise.reject(new Error(secret));
    const failingProvider = new JsonRpcObservationProvider({
      id: 'primary',
      endpoint: secret,
      transport: failingTransport
    });
    const failure = await failingProvider
      .readHead()
      .catch((error: unknown) => String(error));
    expect(failure).toContain('JSON-RPC transport failed.');
    expect(failure).not.toContain('token-secret');
  });

  it('rejects URL credentials and unsupported protocols', () => {
    expect(
      () =>
        new JsonRpcObservationProvider({
          id: 'primary',
          endpoint: 'https://user:secret@rpc.example.test'
        })
    ).toThrow('RPC endpoint URL cannot contain credentials.');
    expect(
      () =>
        new JsonRpcObservationProvider({
          id: 'primary',
          endpoint: 'ws://rpc.example.test'
        })
    ).toThrow('RPC endpoint must use HTTP or HTTPS.');
    expect(
      () =>
        new JsonRpcObservationProvider({
          id: 'primary',
          endpoint: 'token-secret'
        })
    ).toThrow('RPC endpoint URL is invalid.');
  });
});
