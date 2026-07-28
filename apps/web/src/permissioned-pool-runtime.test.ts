import { describe, expect, it } from 'vitest';
import { decodeFunctionData } from 'viem';
import {
  buildHookDeploymentTransaction,
  buildInitializePoolTransaction,
  buildMintLiquidityTransaction,
  buildPermit2ApprovalTransaction,
  buildSetPermissionsTransaction,
  buildSwapTransaction,
  buildTokenApprovalTransaction,
  calculateFullRangeLiquidity,
  permissionedPoolAdmin,
  permissionedPoolCreate2Deployer,
  permissionedPoolHook,
  permissionedPoolHookSalt,
  permissionedPoolManager,
  permissionedPoolManagerAbi,
  permissionedPoolPermit2,
  permissionedPoolPositionManager,
  permissionedPoolUniversalRouter,
  permissionedPoolWeth,
  validatePermissionedPoolDeploymentConstants
} from './permissioned-pool-runtime.js';

const wallet = permissionedPoolAdmin;
const currentSqrtPrice = BigInt(
  '0x0000000000000000000000000000000000002a5bfeeca73f20e548f547f2c72a'
);

describe('permissioned pool runtime', () => {
  it('locks the hook address and pool id to the compiled deployment', () => {
    expect(validatePermissionedPoolDeploymentConstants()).toBeUndefined();
    expect(BigInt(permissionedPoolHook) & 0x3fffn).toBe(0x2880n);
  });

  it('builds the deterministic hook deployment for the ProjectDino admin', () => {
    const request = buildHookDeploymentTransaction(wallet);

    expect(request.to).toBe(permissionedPoolCreate2Deployer);
    expect(request.from).toBe(wallet);
    expect(request.data.startsWith(permissionedPoolHookSalt)).toBe(true);
    expect(request.data.length).toBeGreaterThan(8_000);
  });

  it('rejects hook deployment from a different wallet', () => {
    expect(() =>
      buildHookDeploymentTransaction(
        '0x0000000000000000000000000000000000000001'
      )
    ).toThrow('ProjectDino deployer wallet');
  });

  it('builds initialization at the observed v3 price', () => {
    const request = buildInitializePoolTransaction(wallet, currentSqrtPrice);
    const decoded = decodeFunctionData({
      abi: permissionedPoolManagerAbi,
      data: request.data
    });

    expect(request.to).toBe(permissionedPoolManager);
    expect(decoded.functionName).toBe('initialize');
    expect(decoded.args?.[1]).toBe(currentSqrtPrice);
  });

  it('builds separate swap and liquidity permissions', () => {
    const request = buildSetPermissionsTransaction(
      wallet,
      '0x0000000000000000000000000000000000000002',
      true,
      false
    );

    expect(request.to).toBe(permissionedPoolHook);
    expect(request.data.endsWith('1'.padStart(64, '0'))).toBe(true);
  });

  it('calculates nonzero full-range liquidity within uint128', () => {
    const liquidity = calculateFullRangeLiquidity(
      currentSqrtPrice,
      1_000_000_000_000_000n,
      150_000_000_000_000_000_000_000n
    );

    expect(liquidity).toBeGreaterThan(0n);
    expect(liquidity).toBeLessThan(1n << 128n);
  });

  it('builds both Permit2 approval layers for liquidity', () => {
    const tokenApproval = buildTokenApprovalTransaction(
      wallet,
      permissionedPoolWeth
    );
    const permit2Approval = buildPermit2ApprovalTransaction(
      wallet,
      permissionedPoolWeth,
      permissionedPoolPositionManager
    );

    expect(tokenApproval.to).toBe(permissionedPoolWeth);
    expect(permit2Approval.to).toBe(permissionedPoolPermit2);
  });

  it('builds bounded liquidity and swap transactions', () => {
    const deadline = 2_000_000_000n;
    const liquidity = buildMintLiquidityTransaction(wallet, {
      sqrtPriceX96: currentSqrtPrice,
      amount0Max: 1_000_000_000_000_000n,
      amount1Max: 150_000_000_000_000_000_000_000n,
      deadline
    });
    const swap = buildSwapTransaction(wallet, {
      zeroForOne: true,
      amountIn: 10_000_000_000_000n,
      amountOutMinimum: 1n,
      deadline
    });

    expect(liquidity.to).toBe(permissionedPoolPositionManager);
    expect(swap.to).toBe(permissionedPoolUniversalRouter);
    expect(liquidity.data).not.toBe('0x');
    expect(swap.data).not.toBe('0x');
  });
});
