import { describe, expect, it, vi } from 'vitest';
import {
  WalletRpcProvider,
  type WalletRpcTransport
} from './wallet-rpc-provider.js';

const address = `0x${'1'.repeat(40)}`;
const contractAddress = `0x${'2'.repeat(40)}`;
const blockHash = `0x${'a'.repeat(64)}`;
const input = {
  address,
  chainId: 4663,
  blockNumber: '100',
  targets: [{ assetId: 'asset-a', symbol: 'ASA', contractAddress }]
};

function word(value: bigint): string {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

function requestBody(init: RequestInit): string {
  if (typeof init.body !== 'string') {
    throw new Error('Expected a JSON string request body.');
  }
  return init.body;
}

function batchResponse(init: RequestInit) {
  const calls = JSON.parse(requestBody(init)) as Array<{
    id: number;
    method: string;
  }>;
  return calls
    .map((call) => {
      if (call.method === 'eth_chainId') {
        return { jsonrpc: '2.0', id: call.id, result: '0x1237' };
      }
      if (call.method === 'eth_getBlockByNumber') {
        return {
          jsonrpc: '2.0',
          id: call.id,
          result: { number: '0x64', hash: blockHash }
        };
      }
      return {
        jsonrpc: '2.0',
        id: call.id,
        result: call.id % 2 === 1 ? word(2_500_000n) : word(6n)
      };
    })
    .reverse();
}

function successfulTransport() {
  return vi.fn<WalletRpcTransport>((_endpoint, init) =>
    Promise.resolve({
      ok: true,
      json: () => Promise.resolve(batchResponse(init))
    })
  );
}

describe('wallet RPC provider', () => {
  it('reads one bounded batch at the requested block', async () => {
    const transport = successfulTransport();
    const provider = new WalletRpcProvider({
      id: 'provider-a',
      endpoint: 'https://rpc.example.test',
      clock: () => Date.parse('2026-07-15T00:00:00.000Z'),
      transport
    });

    await expect(provider.read(input)).resolves.toEqual({
      providerId: 'provider-a',
      chainId: 4663,
      blockNumber: '100',
      blockHash,
      checkedAt: '2026-07-15T00:00:00.000Z',
      assets: [
        {
          ...input.targets[0],
          balance: '2500000',
          decimals: 6
        }
      ]
    });
    expect(transport).toHaveBeenCalledOnce();
    const init = transport.mock.calls[0]?.[1];
    if (!init) {
      throw new Error('Expected one wallet RPC request.');
    }
    const calls = JSON.parse(requestBody(init)) as Array<{
      method: string;
      params: unknown[];
    }>;
    expect(calls).toHaveLength(4);
    expect(calls.map((call) => call.method)).toEqual([
      'eth_chainId',
      'eth_getBlockByNumber',
      'eth_call',
      'eth_call'
    ]);
    expect(calls[2]?.params).toEqual([
      {
        to: contractAddress,
        data: `0x70a08231${address.slice(2).padStart(64, '0')}`
      },
      '0x64'
    ]);
  });

  it('retries transport failure only within the configured bound', async () => {
    const transport = successfulTransport();
    transport.mockRejectedValueOnce(new Error('private provider failure'));
    const provider = new WalletRpcProvider({
      id: 'provider-a',
      endpoint: 'https://rpc.example.test',
      maximumAttempts: 2,
      transport
    });

    await expect(provider.read(input)).resolves.toMatchObject({
      providerId: 'provider-a'
    });
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it('fails closed on malformed, incomplete, or conflicting evidence', async () => {
    const cases: unknown[] = [
      [],
      [
        { jsonrpc: '2.0', id: 1, result: '0x1237' },
        {
          jsonrpc: '2.0',
          id: 2,
          result: { number: '0x65', hash: blockHash }
        },
        { jsonrpc: '2.0', id: 3, result: word(1n) },
        { jsonrpc: '2.0', id: 4, result: word(6n) }
      ],
      [
        { jsonrpc: '2.0', id: 1, result: '0x1237' },
        {
          jsonrpc: '2.0',
          id: 2,
          result: { number: '0x64', hash: blockHash }
        },
        { jsonrpc: '2.0', id: 3, result: '0x01' },
        { jsonrpc: '2.0', id: 4, result: word(6n) }
      ]
    ];

    for (const body of cases) {
      const provider = new WalletRpcProvider({
        id: 'provider-a',
        endpoint: 'https://rpc.example.test',
        transport: () =>
          Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
      });
      await expect(provider.read(input)).rejects.toThrow(/Wallet RPC/);
    }
  });

  it('rejects credentials and unbounded attempts before making requests', () => {
    expect(
      () =>
        new WalletRpcProvider({
          id: 'provider-a',
          endpoint: 'https://user:secret@rpc.example.test'
        })
    ).toThrow('Wallet RPC endpoint cannot contain credentials.');
    expect(
      () =>
        new WalletRpcProvider({
          id: 'provider-a',
          endpoint: 'https://rpc.example.test',
          maximumAttempts: 3
        })
    ).toThrow('Wallet RPC attempt count is invalid.');
  });
});
