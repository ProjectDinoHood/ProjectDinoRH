import {
  publicIdentifierSchema,
  unsignedDecimalStringSchema
} from '@project-dino/contracts';
import {
  decodeFunctionResult,
  encodeFunctionData,
  getAddress,
  keccak256,
  type Hex
} from 'viem';
import { z } from 'zod';
import type { UniswapV3TrackBReader } from './uniswap-v3-track-b-adapter.js';

const defaultTimeoutMs = 5_000;
const hexDataSchema = z.string().regex(/^0x(?:[a-fA-F0-9]{2})*$/);
const blockHashSchema = z.string().regex(/^0x[a-fA-F0-9]{64}$/);
const blockSchema = z
  .object({
    number: z.string().regex(/^0x[0-9a-fA-F]+$/),
    hash: blockHashSchema
  })
  .passthrough();
const providerSchema = z
  .object({
    operatorId: publicIdentifierSchema,
    origin: z
      .string()
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === 'https:' &&
          url.username === '' &&
          url.password === '' &&
          url.search === '' &&
          url.hash === ''
        );
      })
      .transform((value) => {
        const url = new URL(value);
        return url.pathname === '/' ? url.origin : url.toString();
      })
  })
  .strict();

export interface TrackBRpcProvider {
  operatorId: string;
  origin: string;
}

export type TrackBRpcTransport = (
  provider: Readonly<TrackBRpcProvider>,
  method: string,
  params: readonly unknown[],
  signal: AbortSignal
) => Promise<unknown>;

const factoryAbi = [
  {
    type: 'function',
    name: 'getPool',
    stateMutability: 'view',
    inputs: [
      { name: 'tokenA', type: 'address' },
      { name: 'tokenB', type: 'address' },
      { name: 'fee', type: 'uint24' }
    ],
    outputs: [{ name: 'pool', type: 'address' }]
  }
] as const;

const quoterAbi = [
  {
    type: 'function',
    name: 'quoteExactInputSingle',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'amountIn', type: 'uint256' },
          { name: 'fee', type: 'uint24' },
          { name: 'sqrtPriceLimitX96', type: 'uint160' }
        ]
      }
    ],
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'sqrtPriceX96After', type: 'uint160' },
      { name: 'initializedTicksCrossed', type: 'uint32' },
      { name: 'gasEstimate', type: 'uint256' }
    ]
  }
] as const;

const poolStateAbi = [
  {
    type: 'function',
    name: 'liquidity',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint128' }]
  },
  {
    type: 'function',
    name: 'slot0',
    stateMutability: 'view',
    inputs: [],
    outputs: [
      { name: 'sqrtPriceX96', type: 'uint160' },
      { name: 'tick', type: 'int24' },
      { name: 'observationIndex', type: 'uint16' },
      { name: 'observationCardinality', type: 'uint16' },
      { name: 'observationCardinalityNext', type: 'uint16' },
      { name: 'feeProtocol', type: 'uint8' },
      { name: 'unlocked', type: 'bool' }
    ]
  }
] as const;

function priceImpactBps(before: bigint, after: bigint): number {
  if (before <= 0n || after <= 0n) {
    throw new Error('Track B RPC returned an invalid pool price.');
  }
  const beforeSquared = before * before;
  const afterSquared = after * after;
  const difference =
    beforeSquared > afterSquared
      ? beforeSquared - afterSquared
      : afterSquared - beforeSquared;
  const bps = (difference * 10_000n) / beforeSquared;
  if (bps > 10_000n) return 10_000;
  return Number(bps);
}

function parseCode(value: unknown): Hex {
  const code = hexDataSchema.parse(value) as Hex;
  if (code === '0x') throw new Error('Track B RPC returned empty bytecode.');
  return code;
}

function blockTag(referenceBlock: string): Hex {
  const parsed = BigInt(unsignedDecimalStringSchema.parse(referenceBlock));
  return `0x${parsed.toString(16)}`;
}

type ParsedProvider = z.infer<typeof providerSchema>;

async function observeProvider(
  provider: ParsedProvider,
  input: Parameters<UniswapV3TrackBReader['quote']>[0],
  transport: TrackBRpcTransport,
  signal: AbortSignal
) {
  const tag = blockTag(input.referenceBlock);
  const chainId = z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/)
    .parse(await transport(provider, 'eth_chainId', [], signal));
  if (BigInt(chainId) !== BigInt(input.chainId)) {
    throw new Error('Track B RPC chain does not match.');
  }
  const block = blockSchema.parse(
    await transport(provider, 'eth_getBlockByNumber', [tag, false], signal)
  );
  if (BigInt(block.number) !== BigInt(input.referenceBlock)) {
    throw new Error('Track B RPC block does not match.');
  }
  const [factoryCode, quoterCode, routerCode, tokenInCode, tokenOutCode] =
    await Promise.all([
      transport(provider, 'eth_getCode', [input.factory, tag], signal).then(
        parseCode
      ),
      transport(provider, 'eth_getCode', [input.quoter, tag], signal).then(
        parseCode
      ),
      transport(provider, 'eth_getCode', [input.router, tag], signal).then(
        parseCode
      ),
      transport(provider, 'eth_getCode', [input.tokenIn, tag], signal).then(
        parseCode
      ),
      transport(provider, 'eth_getCode', [input.tokenOut, tag], signal).then(
        parseCode
      )
    ]);
  const poolCall = encodeFunctionData({
    abi: factoryAbi,
    functionName: 'getPool',
    args: [getAddress(input.tokenIn), getAddress(input.tokenOut), input.fee]
  });
  const encodedPool = hexDataSchema.parse(
    await transport(
      provider,
      'eth_call',
      [{ to: input.factory, data: poolCall }, tag],
      signal
    )
  ) as Hex;
  const resolvedPool = decodeFunctionResult({
    abi: factoryAbi,
    functionName: 'getPool',
    data: encodedPool
  });
  const liquidityCall = encodeFunctionData({
    abi: poolStateAbi,
    functionName: 'liquidity'
  });
  const slot0Call = encodeFunctionData({
    abi: poolStateAbi,
    functionName: 'slot0'
  });
  const quoteCall = encodeFunctionData({
    abi: quoterAbi,
    functionName: 'quoteExactInputSingle',
    args: [
      {
        tokenIn: getAddress(input.tokenIn),
        tokenOut: getAddress(input.tokenOut),
        amountIn: BigInt(input.exactInput),
        fee: input.fee,
        sqrtPriceLimitX96: 0n
      }
    ]
  });
  const [poolCode, encodedLiquidity, encodedSlot0, encodedQuote] =
    await Promise.all([
      transport(provider, 'eth_getCode', [resolvedPool, tag], signal).then(
        parseCode
      ),
      transport(
        provider,
        'eth_call',
        [{ to: resolvedPool, data: liquidityCall }, tag],
        signal
      ).then((value) => hexDataSchema.parse(value) as Hex),
      transport(
        provider,
        'eth_call',
        [{ to: resolvedPool, data: slot0Call }, tag],
        signal
      ).then((value) => hexDataSchema.parse(value) as Hex),
      transport(
        provider,
        'eth_call',
        [{ to: input.quoter, data: quoteCall }, tag],
        signal
      ).then((value) => hexDataSchema.parse(value) as Hex)
    ]);
  const liquidity = decodeFunctionResult({
    abi: poolStateAbi,
    functionName: 'liquidity',
    data: encodedLiquidity
  });
  const [sqrtPriceX96] = decodeFunctionResult({
    abi: poolStateAbi,
    functionName: 'slot0',
    data: encodedSlot0
  });
  const [amountOut, sqrtPriceX96After] = decodeFunctionResult({
    abi: quoterAbi,
    functionName: 'quoteExactInputSingle',
    data: encodedQuote
  });
  return Object.freeze({
    chainId: input.chainId,
    referenceBlock: input.referenceBlock,
    referenceBlockHash: block.hash.toLowerCase(),
    factoryCodeHash: keccak256(factoryCode),
    quoterCodeHash: keccak256(quoterCode),
    routerCodeHash: keccak256(routerCode),
    poolCodeHash: keccak256(poolCode),
    tokenInCodeHash: keccak256(tokenInCode),
    tokenOutCodeHash: keccak256(tokenOutCode),
    resolvedPool: getAddress(resolvedPool),
    amountOut: amountOut.toString(),
    liquidity: liquidity.toString(),
    priceImpactBps: priceImpactBps(sqrtPriceX96, sqrtPriceX96After)
  });
}

export function createUniswapV3RpcReader(
  providerInputs:
    | readonly [TrackBRpcProvider]
    | readonly [TrackBRpcProvider, TrackBRpcProvider],
  transport: TrackBRpcTransport,
  timeoutMs = defaultTimeoutMs
): UniswapV3TrackBReader {
  const providers = providerInputs.map((provider) =>
    providerSchema.parse(structuredClone(provider))
  ) as [ParsedProvider] | [ParsedProvider, ParsedProvider];
  if (
    providers.length === 2 &&
    (providers[0].operatorId.toLowerCase() ===
      providers[1].operatorId.toLowerCase() ||
      providers[0].origin === providers[1].origin)
  ) {
    throw new Error('Track B RPC providers must be independent.');
  }
  if (typeof transport !== 'function') {
    throw new Error('Track B RPC transport is invalid.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    throw new Error('Track B RPC timeout is invalid.');
  }
  return {
    async quote(input) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const observations = await Promise.all(
          providers.map((provider) =>
            observeProvider(provider, input, transport, controller.signal)
          )
        );
        if (
          observations.length === 2 &&
          JSON.stringify(observations[0]) !== JSON.stringify(observations[1])
        ) {
          throw new Error('Track B RPC providers disagree.');
        }
        const agreed = observations[0]!;
        return Object.freeze({
          chainId: agreed.chainId,
          referenceBlock: agreed.referenceBlock,
          factoryCodeHash: agreed.factoryCodeHash,
          quoterCodeHash: agreed.quoterCodeHash,
          routerCodeHash: agreed.routerCodeHash,
          poolCodeHash: agreed.poolCodeHash,
          tokenInCodeHash: agreed.tokenInCodeHash,
          tokenOutCodeHash: agreed.tokenOutCodeHash,
          resolvedPool: agreed.resolvedPool,
          amountOut: agreed.amountOut,
          liquidity: agreed.liquidity,
          priceImpactBps: agreed.priceImpactBps
        });
      } finally {
        clearTimeout(timeout);
      }
    }
  };
}

export function createUniswapV3DualRpcReader(
  providerInputs: readonly [TrackBRpcProvider, TrackBRpcProvider],
  transport: TrackBRpcTransport,
  timeoutMs = defaultTimeoutMs
): UniswapV3TrackBReader {
  return createUniswapV3RpcReader(providerInputs, transport, timeoutMs);
}
