import { describe, expect, it } from 'vitest';
import {
  nextLiquidityAction,
  nextSwapAction,
  poolPriceFromSqrtPriceX96
} from './permissioned-pool-view-model.js';

const baseSwap = {
  connected: true,
  correctChain: true,
  hasPermission: true,
  amountIn: 10_000_000_000_000n,
  tokenAllowance: 0n,
  routerAllowance: 0n,
  quoteReady: false,
  quoteLoading: false
} as const;

const baseLiquidity = {
  connected: true,
  correctChain: true,
  hasPermission: true,
  amount0: 1_000_000_000_000_000n,
  amount1: 150_000_000_000_000_000_000_000n,
  token0Allowance: 0n,
  token1Allowance: 0n,
  position0Allowance: 0n,
  position1Allowance: 0n
} as const;

describe('permissioned pool view model', () => {
  it('advances a swap through one visible action at a time', () => {
    expect(nextSwapAction({ ...baseSwap, connected: false })).toBe('connect');
    expect(nextSwapAction({ ...baseSwap, correctChain: false })).toBe(
      'switch_network'
    );
    expect(nextSwapAction({ ...baseSwap, hasPermission: false })).toBe(
      'permission_required'
    );
    expect(nextSwapAction(baseSwap)).toBe('approve_token');
    expect(
      nextSwapAction({
        ...baseSwap,
        tokenAllowance: baseSwap.amountIn
      })
    ).toBe('authorize_router');
    expect(
      nextSwapAction({
        ...baseSwap,
        tokenAllowance: baseSwap.amountIn,
        routerAllowance: baseSwap.amountIn,
        quoteLoading: true
      })
    ).toBe('quoting');
    expect(
      nextSwapAction({
        ...baseSwap,
        tokenAllowance: baseSwap.amountIn,
        routerAllowance: baseSwap.amountIn,
        quoteReady: true
      })
    ).toBe('swap');
  });

  it('advances liquidity through token and Permit2 approvals', () => {
    expect(nextLiquidityAction(baseLiquidity)).toBe('approve_token0');
    expect(
      nextLiquidityAction({
        ...baseLiquidity,
        token0Allowance: baseLiquidity.amount0
      })
    ).toBe('approve_token1');
    expect(
      nextLiquidityAction({
        ...baseLiquidity,
        token0Allowance: baseLiquidity.amount0,
        token1Allowance: baseLiquidity.amount1
      })
    ).toBe('authorize_token0');
    expect(
      nextLiquidityAction({
        ...baseLiquidity,
        token0Allowance: baseLiquidity.amount0,
        token1Allowance: baseLiquidity.amount1,
        position0Allowance: baseLiquidity.amount0
      })
    ).toBe('authorize_token1');
    expect(
      nextLiquidityAction({
        ...baseLiquidity,
        token0Allowance: baseLiquidity.amount0,
        token1Allowance: baseLiquidity.amount1,
        position0Allowance: baseLiquidity.amount0,
        position1Allowance: baseLiquidity.amount1
      })
    ).toBe('add_liquidity');
  });

  it('turns the v4 square-root price into DINO per WETH', () => {
    const price =
      poolPriceFromSqrtPriceX96(725_383_879_071_518_563_830_360_408_733_618n);

    expect(price).toBeGreaterThan(83_000_000);
    expect(price).toBeLessThan(84_000_000);
  });
});
