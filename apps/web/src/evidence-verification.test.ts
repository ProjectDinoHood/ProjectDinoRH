import { describe, expect, it } from 'vitest';
import { keccak256 } from 'viem';
import {
  verifyContractCodeHash,
  verifyErc20Decimals,
  verifyErc20Symbol,
  type ReadProvider
} from './evidence-verification.js';

const contractAddress = `0x${'a'.repeat(40)}`;
const chainIdHex = '0xb626';
const chainId = 46_630;
const bytecode = '0x6001600101' as const;
const bytecodeHash = keccak256(bytecode);

function providerFor(
  responses: Readonly<Record<string, unknown>>
): ReadProvider {
  return {
    request: ({ method, params }) => {
      if (method === 'eth_call') {
        const [call] = params as [{ data: string }];
        const response = responses[call.data];
        if (response instanceof Error) return Promise.reject(response);
        return Promise.resolve(response);
      }
      const response = responses[method];
      if (response instanceof Error) return Promise.reject(response);
      return Promise.resolve(response);
    }
  };
}

const decimalsCallData = '0x313ce567';
const symbolCallData = '0x95d89b41';

function encodedUint(value: number) {
  return `0x${value.toString(16).padStart(64, '0')}`;
}

function encodedString(value: string) {
  const bytes = new TextEncoder().encode(value);
  const hex = Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
  const offset = '20'.padStart(64, '0');
  const length = bytes.length.toString(16).padStart(64, '0');
  const data = hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
  return `0x${offset}${length}${data}`;
}

describe('evidence verification against the wallet RPC', () => {
  it('confirms a matching contract bytecode hash', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      eth_getCode: bytecode
    });
    const result = await verifyContractCodeHash(
      provider,
      contractAddress,
      bytecodeHash,
      chainId
    );
    expect(result).toEqual({ status: 'match', actual: bytecodeHash });
  });

  it('reports a bytecode hash mismatch with the locally computed hash', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      eth_getCode: '0x6002600201'
    });
    const result = await verifyContractCodeHash(
      provider,
      contractAddress,
      bytecodeHash,
      chainId
    );
    expect(result.status).toBe('mismatch');
    if (result.status === 'mismatch') {
      expect(result.actual).toBe(keccak256('0x6002600201'));
    }
  });

  it('fails closed when no contract code exists at the address', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      eth_getCode: '0x'
    });
    const result = await verifyContractCodeHash(
      provider,
      contractAddress,
      bytecodeHash,
      chainId
    );
    expect(result).toEqual({ status: 'no_contract' });
  });

  it('refuses to verify against the wrong chain', async () => {
    const provider = providerFor({
      eth_chainId: '0x1',
      eth_getCode: bytecode
    });
    const result = await verifyContractCodeHash(
      provider,
      contractAddress,
      bytecodeHash,
      chainId
    );
    expect(result).toEqual({ status: 'wrong_chain', walletChainId: 1 });
  });

  it('reports the RPC as unavailable instead of throwing', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      eth_getCode: new Error('rpc down')
    });
    const result = await verifyContractCodeHash(
      provider,
      contractAddress,
      bytecodeHash,
      chainId
    );
    expect(result).toEqual({ status: 'unavailable', reason: 'rpc_error' });
  });

  it('confirms matching ERC-20 decimals', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      [decimalsCallData]: encodedUint(18)
    });
    const result = await verifyErc20Decimals(
      provider,
      contractAddress,
      18,
      chainId
    );
    expect(result).toEqual({ status: 'match', actual: '18' });
  });

  it('reports mismatched ERC-20 decimals', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      [decimalsCallData]: encodedUint(6)
    });
    const result = await verifyErc20Decimals(
      provider,
      contractAddress,
      18,
      chainId
    );
    expect(result).toEqual({ status: 'mismatch', actual: '6' });
  });

  it('treats an empty decimals response as unavailable', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      [decimalsCallData]: '0x'
    });
    const result = await verifyErc20Decimals(
      provider,
      contractAddress,
      18,
      chainId
    );
    expect(result).toEqual({ status: 'unavailable', reason: 'empty_response' });
  });

  it('confirms a matching ERC-20 symbol', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      [symbolCallData]: encodedString('AAPL')
    });
    const result = await verifyErc20Symbol(
      provider,
      contractAddress,
      'AAPL',
      chainId
    );
    expect(result).toEqual({ status: 'match', actual: 'AAPL' });
  });

  it('reports a mismatched ERC-20 symbol', async () => {
    const provider = providerFor({
      eth_chainId: chainIdHex,
      [symbolCallData]: encodedString('FAKE')
    });
    const result = await verifyErc20Symbol(
      provider,
      contractAddress,
      'AAPL',
      chainId
    );
    expect(result).toEqual({ status: 'mismatch', actual: 'FAKE' });
  });
});
