import { encodeAbiParameters } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import {
  createUniswapLiveChainReader,
  type UniswapLiveRpcTransport
} from './uniswap-live-rpc.js';

const blockHash = `0x${'a'.repeat(64)}` as const;
const transactionHash = `0x${'b'.repeat(64)}` as const;
const token = `0x${'1'.repeat(40)}` as const;
const wallet = `0x${'2'.repeat(40)}` as const;
const spender = `0x${'3'.repeat(40)}` as const;
const providers = [
  { operatorId: 'operator:one', origin: 'https://one.example/v2/key' },
  { operatorId: 'operator:two', origin: 'https://two.example/rpc' }
] as const;

function transport(): UniswapLiveRpcTransport {
  return vi.fn<UniswapLiveRpcTransport>((provider, method, params) => {
    if (method === 'eth_chainId') return Promise.resolve('0x1237');
    if (method === 'eth_blockNumber') {
      return Promise.resolve(
        provider.operatorId === 'operator:one' ? '0x64' : '0x63'
      );
    }
    if (method === 'eth_getBlockByNumber') {
      return Promise.resolve({ number: params[0], hash: blockHash });
    }
    if (method === 'eth_getCode') return Promise.resolve('0x6001');
    if (method === 'eth_getTransactionReceipt') {
      return Promise.resolve({
        transactionHash,
        blockNumber: '0x62',
        blockHash,
        status: '0x1'
      });
    }
    if (method === 'eth_call') {
      const data = String((params[0] as { data: string }).data);
      if (data.startsWith('0x313ce567')) {
        return Promise.resolve(encodeAbiParameters([{ type: 'uint8' }], [6]));
      }
      return Promise.resolve(
        encodeAbiParameters([{ type: 'uint256' }], [1_000_000n])
      );
    }
    return Promise.reject(new Error('unexpected RPC method'));
  });
}

describe('Uniswap live consensus RPC reader', () => {
  it('uses the common block and returns agreed ERC-20 and receipt evidence', async () => {
    const reader = createUniswapLiveChainReader({
      providers,
      transport: transport()
    });

    await expect(reader.referenceBlock()).resolves.toEqual({
      number: '99',
      hash: blockHash
    });
    await expect(reader.balance(token, wallet, '99')).resolves.toBe('1000000');
    await expect(reader.allowance(token, wallet, spender, '99')).resolves.toBe(
      '1000000'
    );
    await expect(reader.decimals(token, '99')).resolves.toBe(6);
    await expect(reader.receipt(transactionHash, 2)).resolves.toMatchObject({
      transactionHash,
      blockNumber: '98',
      blockHash,
      succeeded: true,
      canonical: true,
      confirmations: 2
    });
  });

  it('fails closed when providers disagree', async () => {
    const base = transport();
    const reader = createUniswapLiveChainReader({
      providers,
      transport: (provider, method, params, signal) =>
        method === 'eth_getCode' && provider.operatorId === 'operator:two'
          ? Promise.resolve('0x6002')
          : base(provider, method, params, signal)
    });

    await expect(reader.codeHash(token, '99')).rejects.toThrow('disagree');
  });
});
