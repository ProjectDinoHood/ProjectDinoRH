import type {
  TrackBRpcProvider,
  TrackBRpcTransport
} from '@project-dino/observation';
import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  isAddress,
  keccak256,
  type Hex
} from 'viem';
import { z } from 'zod';

const hexDataSchema = z.string().regex(/^0x(?:[a-fA-F0-9]{2})*$/);
const quantitySchema = z.string().regex(/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/);
const hashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const blockSchema = z
  .object({ number: quantitySchema, hash: hashSchema })
  .passthrough();
const receiptSchema = z
  .object({
    transactionHash: hashSchema,
    blockNumber: quantitySchema,
    blockHash: hashSchema,
    status: z.union([z.literal('0x0'), z.literal('0x1')])
  })
  .passthrough();

const erc20Abi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }]
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' }
    ],
    outputs: [{ name: '', type: 'uint256' }]
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }]
  }
] as const;

export type UniswapLiveRpcTransport = TrackBRpcTransport;

export type UniswapLiveReferenceBlock = Readonly<{
  number: string;
  hash: `0x${string}`;
}>;

export type UniswapLiveReceiptObservation = Readonly<{
  transactionHash: `0x${string}`;
  blockNumber: string;
  blockHash: `0x${string}`;
  succeeded: boolean;
  canonical: boolean;
  confirmations: number;
}>;

export interface UniswapLiveChainReader {
  referenceBlock(): Promise<UniswapLiveReferenceBlock>;
  block(blockNumber: string): Promise<UniswapLiveReferenceBlock>;
  codeHash(address: string, blockNumber: string): Promise<`0x${string}`>;
  decimals(address: string, blockNumber: string): Promise<number>;
  balance(token: string, wallet: string, blockNumber: string): Promise<string>;
  allowance(
    token: string,
    wallet: string,
    spender: string,
    blockNumber: string
  ): Promise<string>;
  receipt(
    transactionHash: string,
    finalityConfirmations: number
  ): Promise<UniswapLiveReceiptObservation | null>;
}

function parseAddress(value: string): `0x${string}` {
  if (!isAddress(value, { strict: false })) {
    throw new Error('Track B RPC address is invalid.');
  }
  return getAddress(value);
}

function blockTag(value: string): Hex {
  if (!/^\d+$/.test(value)) {
    throw new Error('Track B RPC block number is invalid.');
  }
  return `0x${BigInt(value).toString(16)}`;
}

function same(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export const defaultUniswapLiveRpcTransport: UniswapLiveRpcTransport = async (
  provider,
  method,
  params,
  signal
) => {
  const response = await fetch(provider.origin, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    redirect: 'error',
    credentials: 'omit',
    signal
  });
  if (!response.ok) throw new Error('Track B RPC request failed.');
  const body: unknown = await response.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    Array.isArray(body) ||
    Reflect.get(body, 'jsonrpc') !== '2.0' ||
    Reflect.get(body, 'id') !== 1 ||
    !Object.hasOwn(body, 'result') ||
    Object.hasOwn(body, 'error')
  ) {
    throw new Error('Track B RPC response is invalid.');
  }
  return (body as Record<string, unknown>).result;
};

export function createUniswapLiveChainReader(
  input: Readonly<{
    providers:
      | readonly [TrackBRpcProvider]
      | readonly [TrackBRpcProvider, TrackBRpcProvider];
    transport?: UniswapLiveRpcTransport;
    timeoutMs?: number;
  }>
): UniswapLiveChainReader {
  const providers = input.providers.map((provider) => ({ ...provider })) as
    [TrackBRpcProvider] | [TrackBRpcProvider, TrackBRpcProvider];
  if (
    providers.length === 2 &&
    (providers[0].operatorId.toLowerCase() ===
      providers[1].operatorId.toLowerCase() ||
      providers[0].origin === providers[1].origin)
  ) {
    throw new Error('Track B RPC providers must be independent.');
  }
  const timeoutMs = input.timeoutMs ?? 5_000;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 250 ||
    timeoutMs > 30_000
  ) {
    throw new Error('Track B RPC timeout is invalid.');
  }
  const transport = input.transport ?? defaultUniswapLiveRpcTransport;

  const readProvider = async (
    provider: TrackBRpcProvider,
    method: string,
    params: readonly unknown[]
  ) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await transport(provider, method, params, controller.signal);
    } finally {
      clearTimeout(timer);
    }
  };

  const agreed = async (method: string, params: readonly unknown[]) => {
    const values = await Promise.all(
      providers.map((provider) => readProvider(provider, method, params))
    );
    if (values.length === 2 && !same(values[0], values[1])) {
      throw new Error('Track B RPC providers disagree.');
    }
    return values[0];
  };

  const requireChain = async () => {
    const value = quantitySchema.parse(await agreed('eth_chainId', []));
    if (BigInt(value) !== 4663n) {
      throw new Error('Track B RPC chain does not match.');
    }
  };

  const referenceBlock = async (): Promise<UniswapLiveReferenceBlock> => {
    await requireChain();
    const latest = await Promise.all(
      providers.map((provider) =>
        readProvider(provider, 'eth_blockNumber', []).then((value) =>
          quantitySchema.parse(value)
        )
      )
    );
    const number = latest
      .map(BigInt)
      .reduce((minimum, value) => (value < minimum ? value : minimum));
    return readBlock(number.toString());
  };

  const readBlock = async (
    referenceBlockNumber: string
  ): Promise<UniswapLiveReferenceBlock> => {
    await requireChain();
    const requested = BigInt(referenceBlockNumber);
    const block = blockSchema.parse(
      await agreed('eth_getBlockByNumber', [
        `0x${requested.toString(16)}`,
        false
      ])
    );
    if (BigInt(block.number) !== requested) {
      throw new Error('Track B RPC block does not match.');
    }
    return Object.freeze({
      number: requested.toString(),
      hash: block.hash.toLowerCase() as `0x${string}`
    });
  };

  const readCall = async (
    token: string,
    data: Hex,
    referenceBlockNumber: string
  ): Promise<Hex> => {
    await requireChain();
    return hexDataSchema.parse(
      await agreed('eth_call', [
        { to: parseAddress(token), data },
        blockTag(referenceBlockNumber)
      ])
    ) as Hex;
  };

  return Object.freeze({
    referenceBlock,
    block: readBlock,
    async codeHash(address: string, referenceBlockNumber: string) {
      await requireChain();
      const code = hexDataSchema.parse(
        await agreed('eth_getCode', [
          parseAddress(address),
          blockTag(referenceBlockNumber)
        ])
      ) as Hex;
      if (code === '0x')
        throw new Error('Track B RPC returned empty bytecode.');
      return keccak256(code);
    },
    async decimals(address: string, referenceBlockNumber: string) {
      const data = await readCall(
        address,
        encodeFunctionData({ abi: erc20Abi, functionName: 'decimals' }),
        referenceBlockNumber
      );
      return Number(
        decodeFunctionResult({ abi: erc20Abi, functionName: 'decimals', data })
      );
    },
    async balance(token: string, wallet: string, referenceBlockNumber: string) {
      const data = await readCall(
        token,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [parseAddress(wallet)]
        }),
        referenceBlockNumber
      );
      return decodeFunctionResult({
        abi: erc20Abi,
        functionName: 'balanceOf',
        data
      }).toString();
    },
    async allowance(
      token: string,
      wallet: string,
      spender: string,
      referenceBlockNumber: string
    ) {
      const data = await readCall(
        token,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: 'allowance',
          args: [parseAddress(wallet), parseAddress(spender)]
        }),
        referenceBlockNumber
      );
      return decodeFunctionResult({
        abi: erc20Abi,
        functionName: 'allowance',
        data
      }).toString();
    },
    async receipt(transactionHash: string, finalityConfirmations: number) {
      const parsedHash = hashSchema.parse(transactionHash);
      if (
        !Number.isSafeInteger(finalityConfirmations) ||
        finalityConfirmations < 1 ||
        finalityConfirmations > 10_000
      ) {
        throw new Error('Track B finality policy is invalid.');
      }
      await requireChain();
      const raw = await agreed('eth_getTransactionReceipt', [parsedHash]);
      if (raw === null) return null;
      const receipt = receiptSchema.parse(raw);
      if (receipt.transactionHash.toLowerCase() !== parsedHash.toLowerCase()) {
        throw new Error('Track B receipt does not match the request.');
      }
      const canonicalBlock = blockSchema.parse(
        await agreed('eth_getBlockByNumber', [receipt.blockNumber, false])
      );
      const latest = await referenceBlock();
      const blockNumber = BigInt(receipt.blockNumber);
      const confirmations =
        BigInt(latest.number) >= blockNumber
          ? BigInt(latest.number) - blockNumber + 1n
          : 0n;
      return Object.freeze({
        transactionHash: receipt.transactionHash.toLowerCase() as `0x${string}`,
        blockNumber: blockNumber.toString(),
        blockHash: receipt.blockHash.toLowerCase() as `0x${string}`,
        succeeded: receipt.status === '0x1',
        canonical:
          canonicalBlock.hash.toLowerCase() === receipt.blockHash.toLowerCase(),
        confirmations: Number(
          confirmations > BigInt(Number.MAX_SAFE_INTEGER)
            ? BigInt(Number.MAX_SAFE_INTEGER)
            : confirmations
        )
      });
    }
  });
}
