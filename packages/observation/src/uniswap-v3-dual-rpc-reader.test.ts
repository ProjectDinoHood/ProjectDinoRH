import { encodeAbiParameters, getAddress, keccak256, type Hex } from 'viem';
import { describe, expect, it, vi } from 'vitest';
import type { UniswapV3TrackBReader } from './uniswap-v3-track-b-adapter.js';
import {
  createUniswapV3DualRpcReader,
  createUniswapV3RpcReader,
  type TrackBRpcTransport
} from './uniswap-v3-dual-rpc-reader.js';

const address = (character: string) => `0x${character.repeat(40)}` as const;
const blockHash = `0x${'a'.repeat(64)}` as const;
const factory = address('1');
const quoter = address('2');
const router = address('3');
const pool = address('4');
const tokenIn = address('5');
const tokenOut = address('6');
const codes = new Map<string, Hex>([
  [factory.toLowerCase(), '0x6001'],
  [quoter.toLowerCase(), '0x6002'],
  [router.toLowerCase(), '0x6003'],
  [pool.toLowerCase(), '0x6004'],
  [tokenIn.toLowerCase(), '0x6005'],
  [tokenOut.toLowerCase(), '0x6006']
]);

const input: Parameters<UniswapV3TrackBReader['quote']>[0] = {
  chainId: 4663,
  referenceBlock: '16097708',
  factory,
  quoter,
  router,
  pool,
  tokenIn,
  tokenOut,
  exactInput: '1000000',
  fee: 3000
};

function rpcTransport(amountOut = 2500n): TrackBRpcTransport {
  return vi.fn<TrackBRpcTransport>((_provider, method, params) => {
    if (method === 'eth_chainId') return Promise.resolve('0x1237');
    if (method === 'eth_getBlockByNumber') {
      return Promise.resolve({ number: '0xf5a1ac', hash: blockHash });
    }
    if (method === 'eth_getCode') {
      const requestedAddress = String(params[0]).toLowerCase();
      return Promise.resolve(codes.get(requestedAddress) ?? '0x');
    }
    if (method === 'eth_call') {
      const call = params[0] as { to: string };
      if (call.to.toLowerCase() === factory.toLowerCase()) {
        return Promise.resolve(
          encodeAbiParameters([{ type: 'address' }], [getAddress(pool)])
        );
      }
      if (call.to.toLowerCase() === quoter.toLowerCase()) {
        return Promise.resolve(
          encodeAbiParameters(
            [
              { type: 'uint256' },
              { type: 'uint160' },
              { type: 'uint32' },
              { type: 'uint256' }
            ],
            [amountOut, 990n, 2, 100000n]
          )
        );
      }
      if (call.to.toLowerCase() === pool.toLowerCase()) {
        const data = String((params[0] as { data: string }).data);
        if (data.startsWith('0x1a686502')) {
          return Promise.resolve(
            encodeAbiParameters([{ type: 'uint128' }], [5000000n])
          );
        }
        return Promise.resolve(
          encodeAbiParameters(
            [
              { type: 'uint160' },
              { type: 'int24' },
              { type: 'uint16' },
              { type: 'uint16' },
              { type: 'uint16' },
              { type: 'uint8' },
              { type: 'bool' }
            ],
            [1000n, 0, 0, 0, 0, 0, true]
          )
        );
      }
    }
    return Promise.reject(new Error('unexpected RPC request'));
  });
}

describe('Uniswap V3 exactly-two-provider reader', () => {
  it('allows one explicitly configured provider for local live evidence', async () => {
    const reader = createUniswapV3RpcReader(
      [{ operatorId: 'operator:local', origin: 'https://rpc.example' }],
      rpcTransport()
    );

    await expect(reader.quote(input)).resolves.toMatchObject({
      chainId: 4663,
      referenceBlock: input.referenceBlock,
      amountOut: '2500'
    });
  });

  it('returns only a byte-for-byte agreed common-block observation', async () => {
    const transport = rpcTransport();
    const reader = createUniswapV3DualRpcReader(
      [
        { operatorId: 'operator:primary', origin: 'https://rpc-one.example' },
        { operatorId: 'operator:secondary', origin: 'https://rpc-two.example' }
      ],
      transport
    );

    await expect(reader.quote(input)).resolves.toEqual({
      chainId: 4663,
      referenceBlock: input.referenceBlock,
      factoryCodeHash: keccak256(codes.get(factory.toLowerCase())!),
      quoterCodeHash: keccak256(codes.get(quoter.toLowerCase())!),
      routerCodeHash: keccak256(codes.get(router.toLowerCase())!),
      poolCodeHash: keccak256(codes.get(pool.toLowerCase())!),
      tokenInCodeHash: keccak256(codes.get(tokenIn.toLowerCase())!),
      tokenOutCodeHash: keccak256(codes.get(tokenOut.toLowerCase())!),
      resolvedPool: getAddress(pool),
      amountOut: '2500',
      liquidity: '5000000',
      priceImpactBps: 199
    });
    expect(transport).toHaveBeenCalled();
  });

  it('fails closed when the independent providers disagree', async () => {
    const first = rpcTransport(2500n);
    const second = rpcTransport(2501n);
    const transport: TrackBRpcTransport = (provider, method, params, signal) =>
      provider.operatorId === 'operator:primary'
        ? first(provider, method, params, signal)
        : second(provider, method, params, signal);
    const reader = createUniswapV3DualRpcReader(
      [
        { operatorId: 'operator:primary', origin: 'https://rpc-one.example' },
        { operatorId: 'operator:secondary', origin: 'https://rpc-two.example' }
      ],
      transport
    );

    await expect(reader.quote(input)).rejects.toThrow('disagree');
  });

  it('rejects duplicate providers before any RPC request', () => {
    const transport = rpcTransport();
    expect(() =>
      createUniswapV3DualRpcReader(
        [
          { operatorId: 'operator:same', origin: 'https://rpc.example' },
          { operatorId: 'operator:same', origin: 'https://rpc.example' }
        ],
        transport
      )
    ).toThrow();
    expect(transport).not.toHaveBeenCalled();
  });

  it('preserves provider-specific HTTPS paths used by production RPC endpoints', async () => {
    const transport = rpcTransport();
    const reader = createUniswapV3DualRpcReader(
      [
        {
          operatorId: 'operator:primary',
          origin: 'https://rpc-one.example/v2/provider-key'
        },
        {
          operatorId: 'operator:secondary',
          origin: 'https://rpc-two.example/robinhood/mainnet'
        }
      ],
      transport
    );

    await reader.quote(input);

    expect(transport).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: 'https://rpc-one.example/v2/provider-key'
      }),
      expect.any(String),
      expect.any(Array),
      expect.any(AbortSignal)
    );
  });
});
