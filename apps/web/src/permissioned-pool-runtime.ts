import {
  concatHex,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  getCreate2Address,
  keccak256,
  maxUint256,
  type Address,
  type Hex
} from 'viem';
import {
  dinoPermissionedPoolHookAbi,
  dinoPermissionedPoolHookBytecode
} from './generated/dino-permissioned-pool-hook.js';
import type { CanonicalWalletTransaction } from './wallet-context.js';

export const permissionedPoolChainId = 4663;
export const permissionedPoolRpcUrl = 'https://rpc.mainnet.chain.robinhood.com';
export const permissionedPoolAdmin =
  '0xc43380781c8d6dba2ab2010793b402b7bb25e6b8' as const;
export const permissionedPoolManager =
  '0x8366a39cc670b4001a1121b8f6a443a643e40951' as const;
export const permissionedPoolPositionManager =
  '0x58daec3116aae6d93017baaea7749052e8a04fa7' as const;
export const permissionedPoolQuoter =
  '0x8dc178efb8111bb0973dd9d722ebeff267c98f94' as const;
export const permissionedPoolStateView =
  '0xf3334192d15450cdd385c8b70e03f9a6bd9e673b' as const;
export const permissionedPoolUniversalRouter =
  '0x8876789976decbfcbbbe364623c63652db8c0904' as const;
export const permissionedPoolPermit2 =
  '0x000000000022D473030F116dDEE9F6B43aC78BA3' as const;
export const permissionedPoolCreate2Deployer =
  '0x4e59b44847b379578588920cA78FbF26c0B4956C' as const;
export const permissionedPoolLegacyV3Pool =
  '0x68DEEf87191404cA5bdab2cF320AB4E3f5f5536a' as const;
export const permissionedPoolWeth =
  '0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73' as const;
export const permissionedPoolDino =
  '0x9007703f8ec6Eb698A12B94833B45a0cF9369490' as const;
export const permissionedPoolFee = 10_000;
export const permissionedPoolTickSpacing = 200;
export const permissionedPoolHook =
  '0x8a9B6a0a956D43caa0b17f6A0daE8E69d4aBE880' as const;
export const permissionedPoolHookSalt =
  '0x000000000000000000000000000000000000000000000000000000000000231d' as const;
export const permissionedPoolId =
  '0x698cd03ff7c2dd0f14b806b38c14321493b33cc1b7ad558b13eabfe4ea076aa6' as const;

const maxUint160 = (1n << 160n) - 1n;
const maxUint48 = Number((1n << 48n) - 1n);
const minSqrtPrice = 4_295_128_739n;
const maxSqrtPrice =
  1_461_446_703_485_210_103_287_273_052_203_988_822_378_723_970_342n;
const q96 = 1n << 96n;

export const permissionedPoolKey = Object.freeze({
  currency0: permissionedPoolWeth,
  currency1: permissionedPoolDino,
  fee: permissionedPoolFee,
  tickSpacing: permissionedPoolTickSpacing,
  hooks: permissionedPoolHook
});

const poolKeyAbiParameter = {
  type: 'tuple',
  components: [
    { name: 'currency0', type: 'address' },
    { name: 'currency1', type: 'address' },
    { name: 'fee', type: 'uint24' },
    { name: 'tickSpacing', type: 'int24' },
    { name: 'hooks', type: 'address' }
  ]
} as const;

export const permissionedPoolManagerAbi = [
  {
    type: 'function',
    name: 'initialize',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'key', ...poolKeyAbiParameter },
      { name: 'sqrtPriceX96', type: 'uint160' }
    ],
    outputs: [{ name: 'tick', type: 'int24' }]
  }
] as const;

export const permissionedPoolStateViewAbi = [
  {
    type: 'function',
    name: 'getSlot0',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'bytes32' }],
    outputs: [
      { name: 'sqrtPriceX96', type: 'uint160' },
      { name: 'tick', type: 'int24' },
      { name: 'protocolFee', type: 'uint24' },
      { name: 'lpFee', type: 'uint24' }
    ]
  },
  {
    type: 'function',
    name: 'getLiquidity',
    stateMutability: 'view',
    inputs: [{ name: 'poolId', type: 'bytes32' }],
    outputs: [{ name: 'liquidity', type: 'uint128' }]
  }
] as const;

export const legacyV3PoolAbi = [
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

export const permissionedPoolQuoterAbi = [
  {
    type: 'function',
    name: 'quoteExactInputSingle',
    stateMutability: 'nonpayable',
    inputs: [
      {
        name: 'params',
        type: 'tuple',
        components: [
          { name: 'poolKey', ...poolKeyAbiParameter },
          { name: 'zeroForOne', type: 'bool' },
          { name: 'exactAmount', type: 'uint128' },
          { name: 'hookData', type: 'bytes' }
        ]
      }
    ],
    outputs: [
      { name: 'amountOut', type: 'uint256' },
      { name: 'gasEstimate', type: 'uint256' }
    ]
  }
] as const;

const erc20ApproveAbi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' }
    ],
    outputs: [{ name: '', type: 'bool' }]
  }
] as const;

const permit2Abi = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'token', type: 'address' },
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint160' },
      { name: 'expiration', type: 'uint48' }
    ],
    outputs: []
  }
] as const;

const positionManagerAbi = [
  {
    type: 'function',
    name: 'modifyLiquidities',
    stateMutability: 'payable',
    inputs: [
      { name: 'unlockData', type: 'bytes' },
      { name: 'deadline', type: 'uint256' }
    ],
    outputs: []
  }
] as const;

const universalRouterAbi = [
  {
    type: 'function',
    name: 'execute',
    stateMutability: 'payable',
    inputs: [
      { name: 'commands', type: 'bytes' },
      { name: 'inputs', type: 'bytes[]' },
      { name: 'deadline', type: 'uint256' }
    ],
    outputs: []
  }
] as const;

function transaction(
  from: Address,
  to: Address,
  data: Hex
): CanonicalWalletTransaction {
  return { from, to, data, value: '0x0' };
}

function requireAdmin(from: Address) {
  if (from.toLowerCase() !== permissionedPoolAdmin.toLowerCase()) {
    throw new Error('Connect the ProjectDino deployer wallet to continue.');
  }
}

export function hookInitCode(): Hex {
  return encodeDeployData({
    abi: dinoPermissionedPoolHookAbi,
    bytecode: dinoPermissionedPoolHookBytecode,
    args: [
      permissionedPoolManager,
      permissionedPoolAdmin,
      permissionedPoolWeth,
      permissionedPoolDino,
      permissionedPoolUniversalRouter,
      permissionedPoolPositionManager,
      permissionedPoolQuoter
    ]
  });
}

export function validatePermissionedPoolDeploymentConstants() {
  const initCode = hookInitCode();
  const hookAddress = getCreate2Address({
    from: permissionedPoolCreate2Deployer,
    salt: permissionedPoolHookSalt,
    bytecodeHash: keccak256(initCode)
  });
  const poolId = keccak256(
    encodeAbiParameters(
      [
        { type: 'address' },
        { type: 'address' },
        { type: 'uint24' },
        { type: 'int24' },
        { type: 'address' }
      ],
      [
        permissionedPoolWeth,
        permissionedPoolDino,
        permissionedPoolFee,
        permissionedPoolTickSpacing,
        permissionedPoolHook
      ]
    )
  );
  if (
    hookAddress.toLowerCase() !== permissionedPoolHook.toLowerCase() ||
    (BigInt(hookAddress) & 0x3fffn) !== 0x2880n ||
    poolId !== permissionedPoolId
  ) {
    throw new Error('The permissioned pool deployment constants are invalid.');
  }
}

validatePermissionedPoolDeploymentConstants();

export function buildHookDeploymentTransaction(
  from: Address
): CanonicalWalletTransaction {
  requireAdmin(from);
  return transaction(
    from,
    permissionedPoolCreate2Deployer,
    concatHex([permissionedPoolHookSalt, hookInitCode()])
  );
}

export function buildInitializePoolTransaction(
  from: Address,
  sqrtPriceX96: bigint
): CanonicalWalletTransaction {
  requireAdmin(from);
  return transaction(
    from,
    permissionedPoolManager,
    encodeFunctionData({
      abi: permissionedPoolManagerAbi,
      functionName: 'initialize',
      args: [permissionedPoolKey, sqrtPriceX96]
    })
  );
}

export function buildSetPermissionsTransaction(
  from: Address,
  account: Address,
  swapAllowed: boolean,
  liquidityAllowed: boolean
): CanonicalWalletTransaction {
  requireAdmin(from);
  const permission = (swapAllowed ? 1 : 0) | (liquidityAllowed ? 2 : 0);
  return transaction(
    from,
    permissionedPoolHook,
    encodeFunctionData({
      abi: dinoPermissionedPoolHookAbi,
      functionName: 'setPermissions',
      args: [account, permission]
    })
  );
}

export function buildTokenApprovalTransaction(
  from: Address,
  token: Address
): CanonicalWalletTransaction {
  return transaction(
    from,
    token,
    encodeFunctionData({
      abi: erc20ApproveAbi,
      functionName: 'approve',
      args: [permissionedPoolPermit2, maxUint256]
    })
  );
}

export function buildPermit2ApprovalTransaction(
  from: Address,
  token: Address,
  spender: Address
): CanonicalWalletTransaction {
  return transaction(
    from,
    permissionedPoolPermit2,
    encodeFunctionData({
      abi: permit2Abi,
      functionName: 'approve',
      args: [token, spender, maxUint160, maxUint48]
    })
  );
}

export function calculateFullRangeLiquidity(
  sqrtPriceX96: bigint,
  amount0Max: bigint,
  amount1Max: bigint
): bigint {
  if (
    sqrtPriceX96 <= minSqrtPrice ||
    sqrtPriceX96 >= maxSqrtPrice ||
    amount0Max <= 0n ||
    amount1Max <= 0n
  ) {
    throw new Error('Liquidity inputs must be positive and in range.');
  }
  const liquidity0 =
    (amount0Max * maxSqrtPrice * sqrtPriceX96) /
    q96 /
    (maxSqrtPrice - sqrtPriceX96);
  const liquidity1 = (amount1Max * q96) / (sqrtPriceX96 - minSqrtPrice);
  const liquidity = (liquidity0 < liquidity1 ? liquidity0 : liquidity1) * 99n;
  const buffered = liquidity / 100n;
  if (buffered <= 0n || buffered > (1n << 128n) - 1n) {
    throw new Error('The liquidity amount is outside the supported range.');
  }
  return buffered;
}

export function buildMintLiquidityTransaction(
  from: Address,
  input: Readonly<{
    sqrtPriceX96: bigint;
    amount0Max: bigint;
    amount1Max: bigint;
    deadline: bigint;
  }>
): CanonicalWalletTransaction {
  const liquidity = calculateFullRangeLiquidity(
    input.sqrtPriceX96,
    input.amount0Max,
    input.amount1Max
  );
  const mintParameters = encodeAbiParameters(
    [
      poolKeyAbiParameter,
      { type: 'int24' },
      { type: 'int24' },
      { type: 'uint256' },
      { type: 'uint128' },
      { type: 'uint128' },
      { type: 'address' },
      { type: 'bytes' }
    ],
    [
      permissionedPoolKey,
      -887_200,
      887_200,
      liquidity,
      input.amount0Max,
      input.amount1Max,
      from,
      '0x'
    ]
  );
  const settlePairParameters = encodeAbiParameters(
    [{ type: 'address' }, { type: 'address' }],
    [permissionedPoolWeth, permissionedPoolDino]
  );
  const unlockData = encodeAbiParameters(
    [{ type: 'bytes' }, { type: 'bytes[]' }],
    ['0x020d', [mintParameters, settlePairParameters]]
  );
  return transaction(
    from,
    permissionedPoolPositionManager,
    encodeFunctionData({
      abi: positionManagerAbi,
      functionName: 'modifyLiquidities',
      args: [unlockData, input.deadline]
    })
  );
}

export function buildSwapTransaction(
  from: Address,
  input: Readonly<{
    zeroForOne: boolean;
    amountIn: bigint;
    amountOutMinimum: bigint;
    deadline: bigint;
  }>
): CanonicalWalletTransaction {
  const exactInputParameters = encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: [
          { name: 'poolKey', ...poolKeyAbiParameter },
          { name: 'zeroForOne', type: 'bool' },
          { name: 'amountIn', type: 'uint128' },
          { name: 'amountOutMinimum', type: 'uint128' },
          { name: 'minHopPriceX36', type: 'uint256' },
          { name: 'hookData', type: 'bytes' }
        ]
      }
    ],
    [
      {
        poolKey: permissionedPoolKey,
        zeroForOne: input.zeroForOne,
        amountIn: input.amountIn,
        amountOutMinimum: input.amountOutMinimum,
        minHopPriceX36: 0n,
        hookData: '0x'
      }
    ]
  );
  const inputCurrency = input.zeroForOne
    ? permissionedPoolWeth
    : permissionedPoolDino;
  const outputCurrency = input.zeroForOne
    ? permissionedPoolDino
    : permissionedPoolWeth;
  const settleParameters = encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }],
    [inputCurrency, input.amountIn]
  );
  const takeParameters = encodeAbiParameters(
    [{ type: 'address' }, { type: 'uint256' }],
    [outputCurrency, input.amountOutMinimum]
  );
  const v4Input = encodeAbiParameters(
    [{ type: 'bytes' }, { type: 'bytes[]' }],
    ['0x060c0f', [exactInputParameters, settleParameters, takeParameters]]
  );
  return transaction(
    from,
    permissionedPoolUniversalRouter,
    encodeFunctionData({
      abi: universalRouterAbi,
      functionName: 'execute',
      args: ['0x10', [v4Input], input.deadline]
    })
  );
}
