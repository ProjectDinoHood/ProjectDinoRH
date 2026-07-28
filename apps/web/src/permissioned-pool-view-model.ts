export type SwapAction =
  | 'connect'
  | 'switch_network'
  | 'permission_required'
  | 'enter_amount'
  | 'approve_token'
  | 'authorize_router'
  | 'quoting'
  | 'swap';

export type LiquidityAction =
  | 'connect'
  | 'switch_network'
  | 'permission_required'
  | 'enter_amounts'
  | 'approve_token0'
  | 'approve_token1'
  | 'authorize_token0'
  | 'authorize_token1'
  | 'add_liquidity';

export function nextSwapAction(
  input: Readonly<{
    connected: boolean;
    correctChain: boolean;
    hasPermission: boolean;
    amountIn: bigint;
    tokenAllowance: bigint;
    routerAllowance: bigint;
    quoteReady: boolean;
    quoteLoading: boolean;
  }>
): SwapAction {
  if (!input.connected) return 'connect';
  if (!input.correctChain) return 'switch_network';
  if (!input.hasPermission) return 'permission_required';
  if (input.amountIn <= 0n) return 'enter_amount';
  if (input.tokenAllowance < input.amountIn) return 'approve_token';
  if (input.routerAllowance < input.amountIn) return 'authorize_router';
  if (input.quoteLoading || !input.quoteReady) return 'quoting';
  return 'swap';
}

export function nextLiquidityAction(
  input: Readonly<{
    connected: boolean;
    correctChain: boolean;
    hasPermission: boolean;
    amount0: bigint;
    amount1: bigint;
    token0Allowance: bigint;
    token1Allowance: bigint;
    position0Allowance: bigint;
    position1Allowance: bigint;
  }>
): LiquidityAction {
  if (!input.connected) return 'connect';
  if (!input.correctChain) return 'switch_network';
  if (!input.hasPermission) return 'permission_required';
  if (input.amount0 <= 0n || input.amount1 <= 0n) return 'enter_amounts';
  if (input.token0Allowance < input.amount0) return 'approve_token0';
  if (input.token1Allowance < input.amount1) return 'approve_token1';
  if (input.position0Allowance < input.amount0) return 'authorize_token0';
  if (input.position1Allowance < input.amount1) return 'authorize_token1';
  return 'add_liquidity';
}

export function poolPriceFromSqrtPriceX96(sqrtPriceX96: bigint) {
  if (sqrtPriceX96 <= 0n) return 0;
  const ratio = Number(sqrtPriceX96) / 2 ** 96;
  return ratio * ratio;
}
