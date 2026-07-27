import {
  decodeFunctionData,
  encodeFunctionData,
  toFunctionSelector,
  type Hex
} from 'viem';
import {
  trackBRouterPolicySchema,
  type TrackBDexCalldataCodec,
  type TrackBSwapCallArguments
} from './track-b-router.js';

const address = (digit: string) => `0x${digit.repeat(40)}` as const;

const swapAAbi = [
  {
    type: 'function',
    name: 'swapExactInputA',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'tokenIn', type: 'address' },
      { name: 'tokenOut', type: 'address' },
      { name: 'exactInput', type: 'uint256' },
      { name: 'minimumOutput', type: 'uint256' },
      { name: 'recipient', type: 'address' },
      { name: 'refundRecipient', type: 'address' },
      { name: 'deadline', type: 'uint256' }
    ],
    outputs: []
  }
] as const;

export const localSyntheticTrackBPolicy = trackBRouterPolicySchema.parse({
  policyId: 'policy:local-synthetic-track-b:1',
  policyVersion: '1.0.0',
  assetId: 'asset:local-synthetic-stock:1',
  assetContract: address('1'),
  tokenIn: address('2'),
  tokenOut: address('1'),
  minimumInput: '10',
  maximumInput: '1000000',
  minimumSlippageBps: 1,
  maximumSlippageBps: 500,
  minimumDeadlineSeconds: 60,
  maximumDeadlineSeconds: 1800,
  eligibilityTtlSeconds: 600,
  quoteTtlSeconds: 30,
  allowanceTtlSeconds: 30,
  planTtlSeconds: 120,
  planStatusTtlSeconds: 900,
  retentionSeconds: 3600,
  gasFreshnessSeconds: 30,
  eligibilityRateLimitPerMinute: 10,
  planStatusRateLimitPerMinute: 30,
  sessionCookieSameSite: 'strict',
  sessionCookieSecure: true,
  csrfProtection: 'origin_and_session',
  refreshScope: 'same_browser_session',
  crossTabAccess: false,
  approvedVenues: [
    {
      venueId: 'venue:uniswap:v3:local-synthetic',
      adapterId: 'adapter:uniswap:v3:local-synthetic',
      router: address('3'),
      spender: address('4'),
      swapSelector: toFunctionSelector(
        'swapExactInputA(address,address,uint256,uint256,address,address,uint256)'
      )
    }
  ],
  schemaVersion: '1.0.0'
});

function deadlineSeconds(deadline: string) {
  const milliseconds = Date.parse(deadline);
  if (!Number.isSafeInteger(milliseconds) || milliseconds % 1000 !== 0) {
    throw new Error('Synthetic swap deadline must use whole seconds.');
  }
  return BigInt(milliseconds / 1000);
}

function codecForVenue(
  venueIndex: 0,
  abi: typeof swapAAbi
): TrackBDexCalldataCodec {
  const venue = localSyntheticTrackBPolicy.approvedVenues[venueIndex];
  if (venue === undefined) {
    throw new Error('Synthetic venue is unavailable.');
  }
  const functionName = 'swapExactInputA';
  return Object.freeze({
    venueId: venue.venueId,
    adapterId: venue.adapterId,
    decode(data: Hex): TrackBSwapCallArguments {
      const decoded = decodeFunctionData({ abi, data });
      if (decoded.functionName !== functionName) {
        throw new Error('Synthetic calldata uses the wrong venue function.');
      }
      const [
        tokenIn,
        tokenOut,
        exactInput,
        minimumOutput,
        recipient,
        refundRecipient,
        deadline
      ] = decoded.args;
      return {
        tokenIn,
        tokenOut,
        exactInput: exactInput.toString(10),
        minimumOutput: minimumOutput.toString(10),
        recipient,
        refundRecipient,
        deadline: new Date(Number(deadline) * 1000).toISOString()
      };
    },
    encode(arguments_: TrackBSwapCallArguments): Hex {
      return encodeFunctionData({
        abi,
        functionName,
        args: [
          arguments_.tokenIn as `0x${string}`,
          arguments_.tokenOut as `0x${string}`,
          BigInt(arguments_.exactInput),
          BigInt(arguments_.minimumOutput),
          arguments_.recipient as `0x${string}`,
          arguments_.refundRecipient as `0x${string}`,
          deadlineSeconds(arguments_.deadline)
        ]
      });
    }
  });
}

export function createLocalSyntheticTrackBDexCalldataCodec(
  venueId: string
): TrackBDexCalldataCodec {
  if (venueId === localSyntheticTrackBPolicy.approvedVenues[0]?.venueId) {
    return codecForVenue(0, swapAAbi);
  }
  throw new Error('Synthetic venue is not approved.');
}
