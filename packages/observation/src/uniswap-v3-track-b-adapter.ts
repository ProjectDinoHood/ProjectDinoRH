import {
  deriveTrackBMinimumOutput,
  type TrackBDexCalldataCodec,
  type TrackBQuoteRequest
} from '@project-dino/contracts/track-b-router';
import {
  evmBytes32Schema,
  unsignedDecimalStringSchema
} from '@project-dino/contracts/economic';
import { publicIdentifierSchema } from '@project-dino/contracts/manifests';
import {
  decodeFunctionData,
  encodeFunctionData,
  getAddress,
  isAddress,
  keccak256,
  toHex,
  type Hex
} from 'viem';
import { z } from 'zod';
import type {
  TrackBVenueQuoteAdapterPort,
  TrackBVenueQuoteContext
} from './venue-quote-adapters.js';

const addressSchema = z
  .string()
  .refine((value) => isAddress(value, { strict: false }))
  .transform((value) => getAddress(value));

const configSchema = z
  .object({
    venueId: publicIdentifierSchema,
    adapterId: publicIdentifierSchema,
    chainId: z.literal(4663),
    factory: addressSchema,
    factoryCodeHash: evmBytes32Schema,
    quoter: addressSchema,
    quoterCodeHash: evmBytes32Schema,
    router: addressSchema,
    routerCodeHash: evmBytes32Schema,
    pool: addressSchema,
    poolCodeHash: evmBytes32Schema,
    stockToken: addressSchema,
    stockTokenCodeHash: evmBytes32Schema,
    usdG: addressSchema,
    usdGCodeHash: evmBytes32Schema,
    fee: z.union([
      z.literal(100),
      z.literal(500),
      z.literal(3000),
      z.literal(10000)
    ]),
    minimumLiquidity: unsignedDecimalStringSchema.refine(
      (value) => BigInt(value) > 0n
    ),
    maximumPriceImpactBps: z.number().int().min(1).max(5000)
  })
  .strict()
  .superRefine((value, context) => {
    const infrastructure = [
      value.factory,
      value.quoter,
      value.router,
      value.pool
    ].map((item) => item.toLowerCase());
    if (
      new Set(infrastructure).size !== infrastructure.length ||
      value.stockToken.toLowerCase() === value.usdG.toLowerCase()
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Uniswap V3 binding addresses conflict.'
      });
    }
  });

const readerResultSchema = z
  .object({
    chainId: z.literal(4663),
    referenceBlock: unsignedDecimalStringSchema,
    factoryCodeHash: evmBytes32Schema,
    quoterCodeHash: evmBytes32Schema,
    routerCodeHash: evmBytes32Schema,
    poolCodeHash: evmBytes32Schema,
    tokenInCodeHash: evmBytes32Schema,
    tokenOutCodeHash: evmBytes32Schema,
    resolvedPool: addressSchema,
    amountOut: unsignedDecimalStringSchema,
    liquidity: unsignedDecimalStringSchema,
    priceImpactBps: z.number().int().min(0).max(10_000)
  })
  .strict();

export interface UniswapV3TrackBConfig {
  venueId: string;
  adapterId: string;
  chainId: 4663;
  factory: `0x${string}`;
  factoryCodeHash: `0x${string}`;
  quoter: `0x${string}`;
  quoterCodeHash: `0x${string}`;
  router: `0x${string}`;
  routerCodeHash: `0x${string}`;
  pool: `0x${string}`;
  poolCodeHash: `0x${string}`;
  stockToken: `0x${string}`;
  stockTokenCodeHash: `0x${string}`;
  usdG: `0x${string}`;
  usdGCodeHash: `0x${string}`;
  fee: 100 | 500 | 3000 | 10000;
  minimumLiquidity: string;
  maximumPriceImpactBps: number;
}

export interface UniswapV3TrackBReader {
  quote(
    input: Readonly<{
      chainId: 4663;
      referenceBlock: string;
      factory: `0x${string}`;
      quoter: `0x${string}`;
      router: `0x${string}`;
      pool: `0x${string}`;
      tokenIn: string;
      tokenOut: string;
      exactInput: string;
      fee: 100 | 500 | 3000 | 10000;
    }>
  ): Promise<{
    chainId: number;
    referenceBlock: string;
    factoryCodeHash: string;
    quoterCodeHash: string;
    routerCodeHash: string;
    poolCodeHash: string;
    tokenInCodeHash: string;
    tokenOutCodeHash: string;
    resolvedPool: string;
    amountOut: string;
    liquidity: string;
    priceImpactBps: number;
  }>;
}

const exactInputSingleAbi = [
  {
    type: 'function',
    name: 'exactInputSingle',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'tokenIn', type: 'address' },
          { name: 'tokenOut', type: 'address' },
          { name: 'fee', type: 'uint24' },
          { name: 'recipient', type: 'address' },
          { name: 'amountIn', type: 'uint256' },
          { name: 'amountOutMinimum', type: 'uint256' },
          { name: 'sqrtPriceLimitX96', type: 'uint160' }
        ]
      }
    ],
    outputs: [{ name: 'amountOut', type: 'uint256' }]
  }
] as const;

const deadlineMulticallAbi = [
  {
    type: 'function',
    name: 'multicall',
    stateMutability: 'payable',
    inputs: [
      { name: 'deadline', type: 'uint256' },
      { name: 'data', type: 'bytes[]' }
    ],
    outputs: [{ name: 'results', type: 'bytes[]' }]
  }
] as const;

function sameHex(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function requireConfiguredPair(
  config: z.infer<typeof configSchema>,
  tokenIn: string,
  tokenOut: string
): void {
  const pair = new Set([tokenIn.toLowerCase(), tokenOut.toLowerCase()]);
  if (
    pair.size !== 2 ||
    !pair.has(config.stockToken.toLowerCase()) ||
    !pair.has(config.usdG.toLowerCase())
  ) {
    throw new Error('Uniswap V3 request pair is not configured.');
  }
}

function deadlineSeconds(deadline: string): bigint {
  const milliseconds = Date.parse(deadline);
  if (
    !Number.isSafeInteger(milliseconds) ||
    milliseconds <= 0 ||
    milliseconds % 1000 !== 0
  ) {
    throw new Error('Uniswap V3 deadline is not second-aligned.');
  }
  return BigInt(milliseconds / 1000);
}

function calculateVenueFee(exactInput: string, fee: number): string {
  const numerator = BigInt(exactInput) * BigInt(fee);
  return ((numerator + 999_999n) / 1_000_000n).toString();
}

export function createUniswapV3TrackBQuoteAdapter(
  configInput: UniswapV3TrackBConfig,
  reader: UniswapV3TrackBReader
): TrackBVenueQuoteAdapterPort {
  const config = configSchema.parse(structuredClone(configInput));
  if (typeof reader?.quote !== 'function') {
    throw new Error('Uniswap V3 quote reader is invalid.');
  }
  return {
    venueId: config.venueId,
    adapterId: config.adapterId,
    async quote(request: TrackBQuoteRequest, context: TrackBVenueQuoteContext) {
      if (request.chainId !== config.chainId) {
        throw new Error('Uniswap V3 request chain is not configured.');
      }
      requireConfiguredPair(config, request.tokenIn, request.tokenOut);
      const rawResult = await reader.quote({
        chainId: config.chainId,
        referenceBlock: context.comparisonReferenceBlock,
        factory: config.factory,
        quoter: config.quoter,
        router: config.router,
        pool: config.pool,
        tokenIn: request.tokenIn,
        tokenOut: request.tokenOut,
        exactInput: request.exactInput,
        fee: config.fee
      });
      const result = readerResultSchema.parse(structuredClone(rawResult));
      const tokenInCodeHash = sameHex(request.tokenIn, config.stockToken)
        ? config.stockTokenCodeHash
        : config.usdGCodeHash;
      const tokenOutCodeHash = sameHex(request.tokenOut, config.stockToken)
        ? config.stockTokenCodeHash
        : config.usdGCodeHash;
      if (
        result.referenceBlock !== context.comparisonReferenceBlock ||
        !sameHex(result.factoryCodeHash, config.factoryCodeHash) ||
        !sameHex(result.quoterCodeHash, config.quoterCodeHash) ||
        !sameHex(result.routerCodeHash, config.routerCodeHash) ||
        !sameHex(result.poolCodeHash, config.poolCodeHash) ||
        !sameHex(result.tokenInCodeHash, tokenInCodeHash) ||
        !sameHex(result.tokenOutCodeHash, tokenOutCodeHash) ||
        !sameHex(result.resolvedPool, config.pool)
      ) {
        throw new Error('Uniswap V3 observed binding does not match policy.');
      }
      if (
        result.amountOut === '0' ||
        BigInt(result.liquidity) < BigInt(config.minimumLiquidity)
      ) {
        return {
          status: 'unavailable' as const,
          venueId: config.venueId,
          requestFingerprint: context.requestFingerprint,
          chainId: config.chainId,
          tokenIn: request.tokenIn,
          tokenOut: request.tokenOut,
          exactInput: request.exactInput,
          reason: 'insufficient_liquidity' as const,
          referenceBlock: context.comparisonReferenceBlock,
          observedAt: context.comparisonObservedAt,
          expiresAt: context.comparisonExpiresAt,
          schemaVersion: '1.0.0' as const
        };
      }
      if (result.priceImpactBps > config.maximumPriceImpactBps) {
        return {
          status: 'unavailable' as const,
          venueId: config.venueId,
          requestFingerprint: context.requestFingerprint,
          chainId: config.chainId,
          tokenIn: request.tokenIn,
          tokenOut: request.tokenOut,
          exactInput: request.exactInput,
          reason: 'excessive_price_impact' as const,
          referenceBlock: context.comparisonReferenceBlock,
          observedAt: context.comparisonObservedAt,
          expiresAt: context.comparisonExpiresAt,
          schemaVersion: '1.0.0' as const
        };
      }
      const quoteHash = keccak256(
        toHex(
          JSON.stringify({
            requestFingerprint: context.requestFingerprint,
            pool: config.pool,
            fee: config.fee,
            referenceBlock: result.referenceBlock,
            amountOut: result.amountOut,
            liquidity: result.liquidity,
            priceImpactBps: result.priceImpactBps
          })
        )
      );
      return {
        status: 'available' as const,
        venueId: config.venueId,
        requestFingerprint: context.requestFingerprint,
        quoteId: `quote:uniswap:v3:${quoteHash.slice(2)}`,
        adapterId: config.adapterId,
        router: config.router,
        spender: config.router,
        chainId: config.chainId,
        tokenIn: request.tokenIn,
        tokenOut: request.tokenOut,
        exactInput: request.exactInput,
        expectedOutput: result.amountOut,
        minimumOutput: deriveTrackBMinimumOutput(
          result.amountOut,
          request.slippageBps
        ),
        venueFee: {
          assetContract: request.tokenIn,
          amount: calculateVenueFee(request.exactInput, config.fee)
        },
        amountBasis: 'net_output_after_venue_fee' as const,
        referenceBlock: context.comparisonReferenceBlock,
        observedAt: context.comparisonObservedAt,
        expiresAt: context.comparisonExpiresAt,
        schemaVersion: '1.0.0' as const
      };
    }
  };
}

export function createUniswapV3TrackBSwapCodec(
  configInput: UniswapV3TrackBConfig
): TrackBDexCalldataCodec {
  const config = configSchema.parse(structuredClone(configInput));
  return {
    venueId: config.venueId,
    adapterId: config.adapterId,
    encode(arguments_) {
      requireConfiguredPair(config, arguments_.tokenIn, arguments_.tokenOut);
      if (
        arguments_.recipient.toLowerCase() !==
        arguments_.refundRecipient.toLowerCase()
      ) {
        throw new Error('Uniswap V3 refund recipient must be the recipient.');
      }
      const inner = encodeFunctionData({
        abi: exactInputSingleAbi,
        functionName: 'exactInputSingle',
        args: [
          {
            tokenIn: getAddress(arguments_.tokenIn),
            tokenOut: getAddress(arguments_.tokenOut),
            fee: config.fee,
            recipient: getAddress(arguments_.recipient),
            amountIn: BigInt(arguments_.exactInput),
            amountOutMinimum: BigInt(arguments_.minimumOutput),
            sqrtPriceLimitX96: 0n
          }
        ]
      });
      return encodeFunctionData({
        abi: deadlineMulticallAbi,
        functionName: 'multicall',
        args: [deadlineSeconds(arguments_.deadline), [inner]]
      });
    },
    decode(data: Hex) {
      const outer = decodeFunctionData({ abi: deadlineMulticallAbi, data });
      if (outer.functionName !== 'multicall') {
        throw new Error('Uniswap V3 calldata selector is invalid.');
      }
      const [deadline, calls] = outer.args;
      if (calls.length !== 1) {
        throw new Error('Uniswap V3 calldata must contain exactly one action.');
      }
      const inner = decodeFunctionData({
        abi: exactInputSingleAbi,
        data: calls[0]!
      });
      if (inner.functionName !== 'exactInputSingle') {
        throw new Error('Uniswap V3 inner selector is invalid.');
      }
      const [params] = inner.args;
      requireConfiguredPair(config, params.tokenIn, params.tokenOut);
      if (params.fee !== config.fee || params.sqrtPriceLimitX96 !== 0n) {
        throw new Error('Uniswap V3 pool or price limit is not configured.');
      }
      const deadlineMilliseconds = deadline * 1000n;
      if (deadlineMilliseconds > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error('Uniswap V3 deadline is out of range.');
      }
      return Object.freeze({
        tokenIn: getAddress(params.tokenIn),
        tokenOut: getAddress(params.tokenOut),
        exactInput: params.amountIn.toString(),
        minimumOutput: params.amountOutMinimum.toString(),
        recipient: getAddress(params.recipient),
        refundRecipient: getAddress(params.recipient),
        deadline: new Date(Number(deadlineMilliseconds)).toISOString()
      });
    }
  };
}
