import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createPublicClient,
  defineChain,
  formatUnits,
  http,
  isAddress,
  parseUnits,
  type Address,
  type Hash
} from 'viem';
import {
  ArrowDown,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Info,
  LockKeyhole,
  RefreshCw,
  Settings2,
  ShieldCheck
} from 'lucide-react';
import { Line, LineChart, ResponsiveContainer, Tooltip, YAxis } from 'recharts';
import { toast } from 'sonner';
import { useWallet } from './wallet-context.js';
import {
  nextLiquidityAction,
  nextSwapAction,
  poolPriceFromSqrtPriceX96,
  type LiquidityAction,
  type SwapAction
} from './permissioned-pool-view-model.js';
import {
  buildHookDeploymentTransaction,
  buildInitializePoolTransaction,
  buildMintLiquidityTransaction,
  buildPermit2ApprovalTransaction,
  buildSetPermissionsTransaction,
  buildSwapTransaction,
  buildTokenApprovalTransaction,
  legacyV3PoolAbi,
  permissionedPoolAdmin,
  permissionedPoolChainId,
  permissionedPoolDino,
  permissionedPoolHook,
  permissionedPoolId,
  permissionedPoolLegacyV3Pool,
  permissionedPoolPermit2,
  permissionedPoolPositionManager,
  permissionedPoolQuoter,
  permissionedPoolQuoterAbi,
  permissionedPoolRpcUrl,
  permissionedPoolStateView,
  permissionedPoolStateViewAbi,
  permissionedPoolUniversalRouter,
  permissionedPoolWeth,
  permissionedPoolKey
} from './permissioned-pool-runtime.js';
import { dinoPermissionedPoolHookAbi } from './generated/dino-permissioned-pool-hook.js';

const robinhoodChain = defineChain({
  id: permissionedPoolChainId,
  name: 'Robinhood Chain',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: [permissionedPoolRpcUrl] }
  },
  blockExplorers: {
    default: {
      name: 'Robinhood Chain Explorer',
      url: 'https://robinhoodchain.blockscout.com'
    }
  }
});

const publicClient = createPublicClient({
  chain: robinhoodChain,
  transport: http(permissionedPoolRpcUrl)
});

const initialPoolSqrtPriceX96 = 729_010_798_466_876_154_840_561_061_202_628n;
const wethLogoUrl =
  'https://assets.coingecko.com/coins/images/2518/standard/weth.png';

const erc20AllowanceAbi = [
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' }
    ],
    outputs: [{ name: 'amount', type: 'uint256' }]
  }
] as const;

const erc721BalanceAbi = [
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'owner', type: 'address' }],
    outputs: [{ name: 'balance', type: 'uint256' }]
  }
] as const;

const permit2AllowanceAbi = [
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'token', type: 'address' },
      { name: 'spender', type: 'address' }
    ],
    outputs: [
      { name: 'amount', type: 'uint160' },
      { name: 'expiration', type: 'uint48' },
      { name: 'nonce', type: 'uint48' }
    ]
  }
] as const;

type PoolStatus = Readonly<{
  hookDeployed: boolean;
  initialized: boolean;
  sqrtPriceX96: bigint;
  liquidity: bigint;
  permissions: number;
  positionCount: bigint;
  wethBalance: bigint;
  dinoBalance: bigint;
  wethPermit2: bigint;
  dinoPermit2: bigint;
  wethPositionManager: bigint;
  dinoPositionManager: bigint;
  wethRouter: bigint;
}>;

const initialStatus: PoolStatus = {
  hookDeployed: false,
  initialized: false,
  sqrtPriceX96: 0n,
  liquidity: 0n,
  permissions: 0,
  positionCount: 0n,
  wethBalance: 0n,
  dinoBalance: 0n,
  wethPermit2: 0n,
  dinoPermit2: 0n,
  wethPositionManager: 0n,
  dinoPositionManager: 0n,
  wethRouter: 0n
};

type ActiveMode = 'swap' | 'liquidity';

function explorerAddress(address: string) {
  return `https://robinhoodchain.blockscout.com/address/${address}`;
}

function explorerTransaction(hash: Hash) {
  return `https://robinhoodchain.blockscout.com/tx/${hash}`;
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function safeAmount(value: string) {
  try {
    return parseUnits(value, 18);
  } catch {
    return 0n;
  }
}

function formatTokenAmount(value: bigint, maximumFractionDigits = 6) {
  const numeric = Number(formatUnits(value, 18));
  if (!Number.isFinite(numeric)) return formatUnits(value, 18);
  return numeric.toLocaleString('en-US', {
    maximumFractionDigits,
    minimumFractionDigits: 0
  });
}

function formatPoolPrice(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return value.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

function formatPercent(value: number) {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString('en-US', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2
  })}%`;
}

function tokenLogo(symbol: 'DINO' | 'WETH') {
  return symbol === 'DINO' ? '/images/dino-logo.png' : wethLogoUrl;
}

function TokenIdentity({ symbol }: { symbol: 'DINO' | 'WETH' }) {
  return (
    <div className="flex min-w-[126px] items-center gap-3 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2.5">
      <img
        alt=""
        className="h-9 w-9 rounded-full object-contain"
        src={tokenLogo(symbol)}
      />
      <span>
        <strong className="block text-sm font-semibold text-[var(--dash-text)]">
          {symbol}
        </strong>
        <span className="block text-[10px] text-[var(--dash-t3)]">
          {symbol === 'DINO' ? 'ProjectDino' : 'Wrapped Ether'}
        </span>
      </span>
      <ChevronDown className="ml-auto h-3.5 w-3.5 text-[var(--dash-t3)]" />
    </div>
  );
}

function AmountPanel({
  balance,
  label,
  onChange,
  readOnly,
  symbol,
  value
}: {
  balance: bigint;
  label: string;
  onChange?: (value: string) => void;
  readOnly?: boolean;
  symbol: 'DINO' | 'WETH';
  value: string;
}) {
  return (
    <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 text-xs text-[var(--dash-t2)]">
        <span>{label}</span>
        <span>
          Balance: {formatTokenAmount(balance, symbol === 'DINO' ? 2 : 6)}
        </span>
      </div>
      <div className="mt-4 grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        {readOnly ? (
          <div className="min-w-0 text-3xl font-medium tabular-nums text-[var(--dash-text)] sm:text-4xl">
            {value}
          </div>
        ) : (
          <input
            aria-label={`${symbol} amount`}
            className="min-w-0 bg-transparent text-3xl font-medium tabular-nums text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)] sm:text-4xl"
            inputMode="decimal"
            onChange={(event) => onChange?.(event.currentTarget.value)}
            placeholder="0"
            value={value}
          />
        )}
        <TokenIdentity symbol={symbol} />
      </div>
      <div className="mt-3 text-xs text-[var(--dash-t3)]">
        {readOnly ? 'Estimated output' : 'Wallet-controlled input'}
      </div>
    </div>
  );
}

function PrimaryAction({
  children,
  disabled,
  onClick
}: {
  children: React.ReactNode;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      className="min-h-12 w-full border border-[#ccff00]/60 bg-[#ccff00] px-5 py-3 text-sm font-semibold text-black transition hover:bg-[#d8ff3f] disabled:cursor-not-allowed disabled:border-[var(--dash-border)] disabled:bg-[var(--dash-hover)] disabled:text-[var(--dash-t3)]"
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function DetailRow({
  label,
  value
}: {
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-[var(--dash-border-2)] py-3 last:border-0">
      <span className="text-xs text-[var(--dash-t2)]">{label}</span>
      <span className="text-right text-xs font-medium text-[var(--dash-text)]">
        {value}
      </span>
    </div>
  );
}

function swapActionLabel(action: SwapAction) {
  const labels: Record<SwapAction, string> = {
    connect: 'Connect wallet',
    switch_network: 'Switch to Robinhood Chain',
    permission_required: 'Wallet is not approved to trade',
    enter_amount: 'Enter an amount',
    approve_token: 'Approve WETH',
    authorize_router: 'Authorize WETH',
    quoting: 'Finding executable price…',
    swap: 'Swap WETH for DINO'
  };
  return labels[action];
}

function swapActionHelp(action: SwapAction) {
  const labels: Record<SwapAction, string> = {
    connect: 'Connect an EVM wallet to check pool access and balances.',
    switch_network: 'Open Robinhood Chain in your wallet before continuing.',
    permission_required:
      'This pool only accepts wallets approved by its on-chain hook.',
    enter_amount: 'Enter the WETH amount you want to trade.',
    approve_token:
      'One token approval lets Permit2 access WETH from this wallet.',
    authorize_router:
      'One wallet confirmation authorizes the Uniswap router to spend WETH.',
    quoting: 'Reading the executable price directly from the live v4 pool.',
    swap: 'Your wallet will show the final transaction before it is sent.'
  };
  return labels[action];
}

function liquidityActionLabel(
  action: LiquidityAction,
  hasExistingPosition: boolean
) {
  const labels: Record<LiquidityAction, string> = {
    connect: 'Connect wallet',
    switch_network: 'Switch to Robinhood Chain',
    permission_required: 'Wallet is not approved for liquidity',
    enter_amounts: 'Enter both token amounts',
    approve_token0: 'Approve WETH',
    approve_token1: 'Approve DINO',
    authorize_token0: 'Authorize WETH liquidity',
    authorize_token1: 'Authorize DINO liquidity',
    add_liquidity: hasExistingPosition
      ? 'Add another full-range position'
      : 'Add full-range liquidity'
  };
  return labels[action];
}

export function PermissionedPoolPage() {
  const wallet = useWallet();
  const quoteRequestId = useRef(0);
  const [mode, setMode] = useState<ActiveMode>('swap');
  const [status, setStatus] = useState(initialStatus);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [allowlistAddress, setAllowlistAddress] = useState('');
  const [allowSwap, setAllowSwap] = useState(true);
  const [allowLiquidity, setAllowLiquidity] = useState(true);
  const [wethAmount, setWethAmount] = useState('0.001');
  const [dinoAmount, setDinoAmount] = useState('150000');
  const [swapAmount, setSwapAmount] = useState('0.00001');
  const [quote, setQuote] = useState<bigint | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteRefreshNonce, setQuoteRefreshNonce] = useState(0);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [lastTransaction, setLastTransaction] = useState<{
    hash: Hash;
    label: string;
  } | null>(null);

  const isAdmin =
    wallet.address?.toLowerCase() === permissionedPoolAdmin.toLowerCase();
  const connected = wallet.address !== null;
  const correctChain = wallet.chainId === permissionedPoolChainId;
  const swapPermission = (status.permissions & 1) === 1;
  const liquidityPermission = (status.permissions & 2) === 2;

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [hookCode, legacy] = await Promise.all([
        publicClient.getBytecode({ address: permissionedPoolHook }),
        publicClient.readContract({
          address: permissionedPoolLegacyV3Pool,
          abi: legacyV3PoolAbi,
          functionName: 'slot0'
        })
      ]);
      const hookDeployed = Boolean(hookCode && hookCode !== '0x');
      let poolSqrtPrice = 0n;
      let liquidity = 0n;
      try {
        const [slot0, poolLiquidity] = await Promise.all([
          publicClient.readContract({
            address: permissionedPoolStateView,
            abi: permissionedPoolStateViewAbi,
            functionName: 'getSlot0',
            args: [permissionedPoolId]
          }),
          publicClient.readContract({
            address: permissionedPoolStateView,
            abi: permissionedPoolStateViewAbi,
            functionName: 'getLiquidity',
            args: [permissionedPoolId]
          })
        ]);
        poolSqrtPrice = slot0[0];
        liquidity = poolLiquidity;
      } catch {
        poolSqrtPrice = 0n;
      }

      if (!wallet.address) {
        setStatus({
          ...initialStatus,
          hookDeployed,
          initialized: poolSqrtPrice > 0n,
          sqrtPriceX96: poolSqrtPrice || legacy[0],
          liquidity
        });
        return;
      }

      const address = wallet.address;
      const permissionPromise = hookDeployed
        ? publicClient.readContract({
            address: permissionedPoolHook,
            abi: dinoPermissionedPoolHookAbi,
            functionName: 'permissions',
            args: [address]
          })
        : Promise.resolve(0);
      const [
        permissions,
        positionCount,
        wethBalance,
        dinoBalance,
        wethPermit2,
        dinoPermit2,
        wethPositionManager,
        dinoPositionManager,
        wethRouter
      ] = await Promise.all([
        permissionPromise,
        publicClient.readContract({
          address: permissionedPoolPositionManager,
          abi: erc721BalanceAbi,
          functionName: 'balanceOf',
          args: [address]
        }),
        wallet.getTokenBalance(permissionedPoolWeth, address),
        wallet.getTokenBalance(permissionedPoolDino, address),
        publicClient.readContract({
          address: permissionedPoolWeth,
          abi: erc20AllowanceAbi,
          functionName: 'allowance',
          args: [address, permissionedPoolPermit2]
        }),
        publicClient.readContract({
          address: permissionedPoolDino,
          abi: erc20AllowanceAbi,
          functionName: 'allowance',
          args: [address, permissionedPoolPermit2]
        }),
        publicClient.readContract({
          address: permissionedPoolPermit2,
          abi: permit2AllowanceAbi,
          functionName: 'allowance',
          args: [address, permissionedPoolWeth, permissionedPoolPositionManager]
        }),
        publicClient.readContract({
          address: permissionedPoolPermit2,
          abi: permit2AllowanceAbi,
          functionName: 'allowance',
          args: [address, permissionedPoolDino, permissionedPoolPositionManager]
        }),
        publicClient.readContract({
          address: permissionedPoolPermit2,
          abi: permit2AllowanceAbi,
          functionName: 'allowance',
          args: [address, permissionedPoolWeth, permissionedPoolUniversalRouter]
        })
      ]);

      setStatus({
        hookDeployed,
        initialized: poolSqrtPrice > 0n,
        sqrtPriceX96: poolSqrtPrice || legacy[0],
        liquidity,
        permissions: Number(permissions),
        positionCount,
        wethBalance: BigInt(wethBalance),
        dinoBalance: BigInt(dinoBalance),
        wethPermit2,
        dinoPermit2,
        wethPositionManager: wethPositionManager[0],
        dinoPositionManager: dinoPositionManager[0],
        wethRouter: wethRouter[0]
      });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : 'Pool status could not load.'
      );
    } finally {
      setLoading(false);
    }
  }, [wallet.address, wallet.getTokenBalance]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const parsedSwapAmount = useMemo(() => safeAmount(swapAmount), [swapAmount]);
  const parsedLiquidity = useMemo(
    () => ({
      weth: safeAmount(wethAmount),
      dino: safeAmount(dinoAmount)
    }),
    [dinoAmount, wethAmount]
  );

  useEffect(() => {
    const requestId = ++quoteRequestId.current;
    setQuote(null);
    setQuoteError(null);
    if (
      !wallet.address ||
      !correctChain ||
      !status.initialized ||
      status.liquidity === 0n ||
      !swapPermission ||
      parsedSwapAmount <= 0n ||
      parsedSwapAmount > (1n << 128n) - 1n
    ) {
      setQuoteLoading(false);
      return;
    }

    setQuoteLoading(true);
    const timeout = window.setTimeout(() => {
      void publicClient
        .simulateContract({
          account: wallet.address!,
          address: permissionedPoolQuoter,
          abi: permissionedPoolQuoterAbi,
          functionName: 'quoteExactInputSingle',
          args: [
            {
              poolKey: permissionedPoolKey,
              zeroForOne: true,
              exactAmount: parsedSwapAmount,
              hookData: '0x'
            }
          ]
        })
        .then((result) => {
          if (quoteRequestId.current !== requestId) return;
          setQuote(result.result[0]);
        })
        .catch((cause: unknown) => {
          if (quoteRequestId.current !== requestId) return;
          setQuoteError(
            cause instanceof Error
              ? cause.message
              : 'The pool could not return a price.'
          );
        })
        .finally(() => {
          if (quoteRequestId.current === requestId) setQuoteLoading(false);
        });
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [
    correctChain,
    parsedSwapAmount,
    quoteRefreshNonce,
    status.initialized,
    status.liquidity,
    swapPermission,
    wallet.address
  ]);

  const send = useCallback(
    async (
      label: string,
      build: () => ReturnType<typeof buildHookDeploymentTransaction>
    ) => {
      setPending(label);
      setError(null);
      try {
        const hash = await wallet.sendTransaction(build());
        toast.success(`${label} submitted`);
        const receipt = await publicClient.waitForTransactionReceipt({
          hash,
          confirmations: 1
        });
        if (receipt.status !== 'success') {
          throw new Error(`${label} reverted on-chain.`);
        }
        setLastTransaction({ hash, label });
        toast.success(`${label} confirmed`);
        await refresh();
        return hash;
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : `${label} did not complete.`
        );
        return null;
      } finally {
        setPending(null);
      }
    },
    [refresh, wallet]
  );

  const swapAction = nextSwapAction({
    connected,
    correctChain,
    hasPermission: swapPermission,
    amountIn: parsedSwapAmount,
    tokenAllowance: status.wethPermit2,
    routerAllowance: status.wethRouter,
    quoteReady: quote !== null,
    quoteLoading
  });
  const liquidityAction = nextLiquidityAction({
    connected,
    correctChain,
    hasPermission: liquidityPermission,
    amount0: parsedLiquidity.weth,
    amount1: parsedLiquidity.dino,
    token0Allowance: status.wethPermit2,
    token1Allowance: status.dinoPermit2,
    position0Allowance: status.wethPositionManager,
    position1Allowance: status.dinoPositionManager
  });

  const handleSwapAction = useCallback(() => {
    if (pending) return;
    if (swapAction === 'connect') {
      void wallet.connect();
      return;
    }
    if (swapAction === 'switch_network') {
      setPending('Switching network');
      setError(null);
      void wallet
        .switchChain(permissionedPoolChainId)
        .catch((cause: unknown) => {
          setError(
            cause instanceof Error
              ? cause.message
              : 'The wallet could not switch networks.'
          );
        })
        .finally(() => setPending(null));
      return;
    }
    if (!wallet.address) return;
    if (swapAction === 'approve_token') {
      void send('Approve WETH', () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolWeth)
      );
    } else if (swapAction === 'authorize_router') {
      void send('Authorize WETH trading', () =>
        buildPermit2ApprovalTransaction(
          wallet.address!,
          permissionedPoolWeth,
          permissionedPoolUniversalRouter
        )
      );
    } else if (swapAction === 'swap' && quote !== null) {
      void send('Swap WETH for DINO', () =>
        buildSwapTransaction(wallet.address!, {
          zeroForOne: true,
          amountIn: parsedSwapAmount,
          amountOutMinimum: (quote * 99n) / 100n,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 1_200)
        })
      );
    }
  }, [parsedSwapAmount, pending, quote, send, swapAction, wallet]);

  const handleLiquidityAction = useCallback(() => {
    if (pending) return;
    if (liquidityAction === 'connect') {
      void wallet.connect();
      return;
    }
    if (liquidityAction === 'switch_network') {
      setPending('Switching network');
      setError(null);
      void wallet
        .switchChain(permissionedPoolChainId)
        .catch((cause: unknown) => {
          setError(
            cause instanceof Error
              ? cause.message
              : 'The wallet could not switch networks.'
          );
        })
        .finally(() => setPending(null));
      return;
    }
    if (!wallet.address) return;
    if (liquidityAction === 'approve_token0') {
      void send('Approve WETH', () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolWeth)
      );
    } else if (liquidityAction === 'approve_token1') {
      void send('Approve DINO', () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolDino)
      );
    } else if (liquidityAction === 'authorize_token0') {
      void send('Authorize WETH liquidity', () =>
        buildPermit2ApprovalTransaction(
          wallet.address!,
          permissionedPoolWeth,
          permissionedPoolPositionManager
        )
      );
    } else if (liquidityAction === 'authorize_token1') {
      void send('Authorize DINO liquidity', () =>
        buildPermit2ApprovalTransaction(
          wallet.address!,
          permissionedPoolDino,
          permissionedPoolPositionManager
        )
      );
    } else if (liquidityAction === 'add_liquidity') {
      void send('Add full-range liquidity', () =>
        buildMintLiquidityTransaction(wallet.address!, {
          sqrtPriceX96: status.sqrtPriceX96,
          amount0Max: parsedLiquidity.weth,
          amount1Max: parsedLiquidity.dino,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 1_200)
        })
      );
    }
  }, [
    liquidityAction,
    parsedLiquidity,
    pending,
    send,
    status.sqrtPriceX96,
    wallet
  ]);

  const currentPrice = poolPriceFromSqrtPriceX96(status.sqrtPriceX96);
  const launchPrice = poolPriceFromSqrtPriceX96(initialPoolSqrtPriceX96);
  const priceChange =
    launchPrice > 0 ? ((currentPrice - launchPrice) / launchPrice) * 100 : 0;
  const impliedQuotePrice =
    quote !== null && parsedSwapAmount > 0n
      ? Number(formatUnits(quote, 18)) /
        Number(formatUnits(parsedSwapAmount, 18))
      : currentPrice;
  const expectedAfterFee =
    Number(formatUnits(parsedSwapAmount, 18)) * currentPrice * 0.99;
  const quotedOutput = quote === null ? 0 : Number(formatUnits(quote, 18));
  const priceImpact =
    expectedAfterFee > 0
      ? Math.max(0, (1 - quotedOutput / expectedAfterFee) * 100)
      : 0;
  const chartData = [
    { label: 'Launch', value: launchPrice },
    { label: 'Now', value: currentPrice || launchPrice }
  ];
  const busy = pending !== null;
  const swapDisabled =
    busy ||
    ['permission_required', 'enter_amount', 'quoting'].includes(swapAction);
  const liquidityDisabled =
    busy || ['permission_required', 'enter_amounts'].includes(liquidityAction);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button
          aria-expanded={advancedOpen}
          className="inline-flex min-h-10 items-center gap-2 border border-[var(--dash-border)] bg-[var(--dash-panel)] px-4 text-xs font-medium text-[var(--dash-text)] transition hover:bg-[var(--dash-hover)]"
          onClick={() => setAdvancedOpen((current) => !current)}
          type="button"
        >
          <Settings2 className="h-4 w-4 text-[var(--dash-t2)]" />
          Advanced details
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${
              advancedOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,0.98fr)_minmax(420px,0.92fr)]">
        <section className="overflow-hidden border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div
            aria-label="Pool action"
            className="flex border-b border-[var(--dash-border)]"
            role="tablist"
          >
            {(
              [
                ['swap', 'Swap'],
                ['liquidity', 'Provide liquidity']
              ] as const
            ).map(([value, label]) => (
              <button
                aria-selected={mode === value}
                className={`relative px-5 py-4 text-sm font-semibold transition ${
                  mode === value
                    ? 'text-[#ccff00]'
                    : 'text-[var(--dash-t2)] hover:text-[var(--dash-text)]'
                }`}
                key={value}
                onClick={() => setMode(value)}
                role="tab"
                type="button"
              >
                {label}
                {mode === value ? (
                  <span className="absolute inset-x-4 bottom-0 h-0.5 bg-[#ccff00]" />
                ) : null}
              </button>
            ))}
          </div>

          {mode === 'swap' ? (
            <div className="p-4 sm:p-5">
              <div className="relative space-y-2">
                <AmountPanel
                  balance={status.wethBalance}
                  label="You pay"
                  onChange={(value) => setSwapAmount(value)}
                  symbol="WETH"
                  value={swapAmount}
                />
                <button
                  aria-label="Swap direction"
                  className="absolute left-1/2 top-[calc(50%-22px)] z-10 flex h-11 w-11 -translate-x-1/2 items-center justify-center border border-[var(--dash-border)] bg-[#111216] text-[#ccff00]"
                  type="button"
                >
                  <ArrowDown className="h-4 w-4" />
                </button>
                <AmountPanel
                  balance={status.dinoBalance}
                  label="You receive"
                  readOnly
                  symbol="DINO"
                  value={
                    quote === null
                      ? quoteLoading
                        ? '…'
                        : '0'
                      : formatTokenAmount(quote, 4)
                  }
                />
              </div>

              <div className="mt-3 flex items-center justify-between gap-4 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 text-xs">
                <span className="text-[var(--dash-t2)]">
                  1 WETH = {formatPoolPrice(impliedQuotePrice)} DINO
                </span>
                <button
                  aria-label="Refresh quote"
                  className="text-[var(--dash-t3)] transition hover:text-[#ccff00]"
                  disabled={quoteLoading}
                  onClick={() => {
                    quoteRequestId.current += 1;
                    setQuoteRefreshNonce((value) => value + 1);
                  }}
                  type="button"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      quoteLoading ? 'animate-spin' : ''
                    }`}
                  />
                </button>
              </div>

              <div className="mt-4 flex items-center gap-3 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3">
                <ShieldCheck className="h-5 w-5 shrink-0 text-[#ccff00]" />
                <p className="m-0 text-xs text-[var(--dash-t2)]">
                  {!wallet.address
                    ? 'Connect a wallet to check permissioned pool access.'
                    : swapPermission
                      ? 'You’re eligible to trade in this permissioned pool.'
                      : 'This wallet is not currently approved to trade.'}
                </p>
              </div>

              <div className="mt-3">
                <PrimaryAction
                  disabled={swapDisabled}
                  onClick={handleSwapAction}
                >
                  {pending ?? swapActionLabel(swapAction)}
                </PrimaryAction>
                <p className="mb-0 mt-2 text-center text-[11px] leading-5 text-[var(--dash-t3)]">
                  {pending
                    ? 'Waiting for the wallet transaction to confirm.'
                    : swapActionHelp(swapAction)}
                </p>
              </div>

              <div className="mt-5 border-t border-[var(--dash-border)] pt-3">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  Transaction review
                </h3>
                <div className="mt-2">
                  <DetailRow
                    label="Minimum received"
                    value={
                      quote === null
                        ? '—'
                        : `${formatTokenAmount((quote * 99n) / 100n, 4)} DINO`
                    }
                  />
                  <DetailRow
                    label="Estimated price impact"
                    value={quote === null ? '—' : formatPercent(priceImpact)}
                  />
                  <DetailRow label="Pool fee" value="1.00%" />
                  <DetailRow label="Maximum slippage" value="1.00%" />
                  <DetailRow label="Route" value="WETH → DINO · Uniswap v4" />
                </div>
              </div>
            </div>
          ) : (
            <div className="p-4 sm:p-5">
              <div className="space-y-2">
                <AmountPanel
                  balance={status.wethBalance}
                  label="WETH maximum"
                  onChange={setWethAmount}
                  symbol="WETH"
                  value={wethAmount}
                />
                <AmountPanel
                  balance={status.dinoBalance}
                  label="DINO maximum"
                  onChange={setDinoAmount}
                  symbol="DINO"
                  value={dinoAmount}
                />
              </div>
              <div className="mt-4 flex items-start gap-3 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#ccff00]" />
                <p className="m-0 text-xs leading-5 text-[var(--dash-t2)]">
                  This creates a full-range v4 position. The amounts above are
                  maximums; Uniswap takes only the pool ratio required at the
                  current price.
                </p>
              </div>
              <div className="mt-3">
                <PrimaryAction
                  disabled={liquidityDisabled}
                  onClick={handleLiquidityAction}
                >
                  {pending ??
                    liquidityActionLabel(
                      liquidityAction,
                      status.positionCount > 0n
                    )}
                </PrimaryAction>
                <p className="mb-0 mt-2 text-center text-[11px] leading-5 text-[var(--dash-t3)]">
                  {status.positionCount > 0n
                    ? `This wallet already holds ${status.positionCount.toString()} v4 position${
                        status.positionCount === 1n ? '' : 's'
                      }.`
                    : 'Only wallets approved for liquidity can create a position.'}
                </p>
              </div>
              <div className="mt-5 border-t border-[var(--dash-border)] pt-3">
                <DetailRow label="Range" value="Full range" />
                <DetailRow label="Pool fee earned" value="1.00% per swap" />
                <DetailRow
                  label="Position custody"
                  value="Held by your wallet"
                />
              </div>
            </div>
          )}
        </section>

        <section className="border border-[var(--dash-border)] bg-[var(--dash-panel)] p-5 backdrop-blur-md sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <img
                  alt=""
                  className="h-9 w-9 rounded-full object-contain"
                  src="/images/dino-logo.png"
                />
                <span className="text-[var(--dash-t3)]">/</span>
                <img
                  alt=""
                  className="h-9 w-9 rounded-full object-contain"
                  src={wethLogoUrl}
                />
                <h2 className="m-0 text-xl font-semibold text-[var(--dash-text)]">
                  DINO / WETH
                </h2>
              </div>
              <p className="mb-0 mt-2 text-xs text-[var(--dash-t2)]">
                Uniswap v4 · Permissioned · Robinhood Chain
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-[var(--dash-t3)]">Pool fee</div>
              <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                1.00%
              </div>
            </div>
          </div>

          <div className="mt-5 grid gap-4 border-y border-[var(--dash-border)] py-5 sm:grid-cols-2">
            <div>
              <div className="text-xs text-[var(--dash-t3)]">Implied price</div>
              <div className="mt-2 text-lg font-semibold text-[var(--dash-text)]">
                1 WETH = {formatPoolPrice(currentPrice)} DINO
              </div>
              <div className="mt-1 text-xs text-[var(--dash-t2)]">
                {currentPrice > 0
                  ? `1 DINO = ${(1 / currentPrice).toExponential(3)} WETH`
                  : 'Pool price unavailable'}
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--dash-border)] sm:pl-5">
              <div className="text-xs text-[var(--dash-t3)]">
                Active liquidity
              </div>
              <div className="mt-2 flex items-center gap-2 text-lg font-semibold text-[var(--dash-text)]">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    status.liquidity > 0n ? 'bg-[#ccff00]' : 'bg-red-400'
                  }`}
                />
                {status.liquidity > 0n ? 'Available' : 'Not funded'}
              </div>
              <div className="mt-1 text-xs text-[var(--dash-t2)]">
                {status.initialized
                  ? 'Pool initialized and reading live'
                  : 'Pool setup is incomplete'}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="text-xs text-[var(--dash-t3)]">Pool price</div>
                <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                  {formatPoolPrice(currentPrice)} DINO per WETH
                </div>
              </div>
              <div
                className={`text-xs font-medium ${
                  priceChange <= 0 ? 'text-red-300' : 'text-[#ccff00]'
                }`}
              >
                {priceChange > 0 ? '+' : ''}
                {formatPercent(priceChange)} since launch
              </div>
            </div>
            <div className="mt-4 h-40 border-b border-[var(--dash-border)]">
              <ResponsiveContainer height="100%" width="100%">
                <LineChart
                  data={chartData}
                  margin={{ bottom: 16, left: 4, right: 4, top: 8 }}
                >
                  <YAxis domain={['dataMin', 'dataMax']} hide />
                  <Tooltip
                    contentStyle={{
                      background: '#111216',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: 0,
                      color: '#f5f3ee',
                      fontSize: 12
                    }}
                    formatter={(value) => [
                      `${formatPoolPrice(Number(value))} DINO`,
                      'Price'
                    ]}
                    labelStyle={{ color: 'rgba(245,243,238,0.55)' }}
                  />
                  <Line
                    dataKey="value"
                    dot={{ fill: '#ccff00', r: 3 }}
                    stroke="#ccff00"
                    strokeWidth={2}
                    type="monotone"
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="mt-2 flex justify-between text-[10px] uppercase tracking-wider text-[var(--dash-t3)]">
              <span>Launch</span>
              <span>Now</span>
            </div>
          </div>

          <div className="mt-6 border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
            <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
              Your liquidity position
            </h3>
            {wallet.address ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="text-xs text-[var(--dash-t3)]">
                    Position NFTs
                  </div>
                  <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                    {status.positionCount.toString()}
                  </div>
                </div>
                <div className="sm:border-l sm:border-[var(--dash-border)] sm:pl-4">
                  <div className="text-xs text-[var(--dash-t3)]">
                    Wallet access
                  </div>
                  <div className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
                    {status.permissions === 3
                      ? 'Trade and liquidity'
                      : status.permissions === 2
                        ? 'Liquidity only'
                        : status.permissions === 1
                          ? 'Trade only'
                          : 'Not approved'}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mb-0 mt-3 text-xs leading-5 text-[var(--dash-t2)]">
                Connect a wallet to view positions and on-chain permissions.
              </p>
            )}
            <a
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#ccff00] hover:underline"
              href={explorerAddress(permissionedPoolPositionManager)}
              rel="noreferrer"
              target="_blank"
            >
              View position manager
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </section>
      </div>

      {lastTransaction ? (
        <a
          className="flex items-center justify-between gap-4 border border-[#ccff00]/30 bg-[#ccff00]/5 px-4 py-3 text-xs text-[var(--dash-text)] transition hover:border-[#ccff00]/60"
          href={explorerTransaction(lastTransaction.hash)}
          rel="noreferrer"
          target="_blank"
        >
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#ccff00]" />
            {lastTransaction.label} confirmed
          </span>
          <span className="inline-flex items-center gap-1 text-[#ccff00]">
            View transaction
            <ExternalLink className="h-3.5 w-3.5" />
          </span>
        </a>
      ) : null}

      {error || quoteError ? (
        <div
          className="border border-red-400/35 bg-red-400/5 px-4 py-3 text-xs leading-5 text-red-100"
          role="alert"
        >
          {error ?? quoteError}
        </div>
      ) : null}

      {advancedOpen ? (
        <section className="border border-[var(--dash-border)] bg-[var(--dash-panel)] p-5 backdrop-blur-md sm:p-6">
          <div className="flex items-start gap-3">
            <LockKeyhole className="mt-0.5 h-5 w-5 text-[#ccff00]" />
            <div>
              <h2 className="m-0 text-base font-semibold text-[var(--dash-text)]">
                Advanced pool details
              </h2>
              <p className="mb-0 mt-1 text-xs leading-5 text-[var(--dash-t2)]">
                Technical references and operator controls. Regular swapping and
                liquidity actions do not require this section.
              </p>
            </div>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
              <DetailRow
                label="Permission hook"
                value={
                  <a
                    className="text-[#ccff00] hover:underline"
                    href={explorerAddress(permissionedPoolHook)}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {shortAddress(permissionedPoolHook)}
                  </a>
                }
              />
              <DetailRow
                label="Pool ID"
                value={shortAddress(permissionedPoolId)}
              />
              <DetailRow
                label="Hook state"
                value={status.hookDeployed ? 'Deployed' : 'Not deployed'}
              />
              <DetailRow
                label="Pool state"
                value={status.initialized ? 'Initialized' : 'Not initialized'}
              />
              <DetailRow
                label="Network"
                value={`Robinhood Chain · ${permissionedPoolChainId}`}
              />
            </div>

            {isAdmin ? (
              <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  Pool operator
                </h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <button
                    className="min-h-10 border border-[var(--dash-border)] px-3 text-xs text-[var(--dash-text)] disabled:text-[var(--dash-t3)]"
                    disabled={busy || status.hookDeployed}
                    onClick={() =>
                      void send('Deploy permission hook', () =>
                        buildHookDeploymentTransaction(wallet.address!)
                      )
                    }
                    type="button"
                  >
                    {status.hookDeployed ? 'Hook deployed' : 'Deploy hook'}
                  </button>
                  <button
                    className="min-h-10 border border-[var(--dash-border)] px-3 text-xs text-[var(--dash-text)] disabled:text-[var(--dash-t3)]"
                    disabled={
                      busy || !status.hookDeployed || status.initialized
                    }
                    onClick={() =>
                      void send('Initialize v4 pool', () =>
                        buildInitializePoolTransaction(
                          wallet.address!,
                          status.sqrtPriceX96
                        )
                      )
                    }
                    type="button"
                  >
                    {status.initialized
                      ? 'Pool initialized'
                      : 'Initialize pool'}
                  </button>
                </div>
                <label className="mt-4 block text-xs text-[var(--dash-t2)]">
                  Wallet to allow
                  <input
                    className="mt-2 h-10 w-full border border-[var(--dash-border)] bg-transparent px-3 font-mono text-xs text-[var(--dash-text)] outline-none focus:border-[#ccff00]"
                    onChange={(event) =>
                      setAllowlistAddress(event.currentTarget.value)
                    }
                    placeholder="0x wallet address"
                    value={allowlistAddress}
                  />
                </label>
                <div className="mt-3 flex flex-wrap gap-5 text-xs text-[var(--dash-t2)]">
                  <label className="flex items-center gap-2">
                    <input
                      checked={allowSwap}
                      onChange={(event) =>
                        setAllowSwap(event.currentTarget.checked)
                      }
                      type="checkbox"
                    />
                    Trade access
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      checked={allowLiquidity}
                      onChange={(event) =>
                        setAllowLiquidity(event.currentTarget.checked)
                      }
                      type="checkbox"
                    />
                    Liquidity access
                  </label>
                </div>
                <button
                  className="mt-4 min-h-10 w-full border border-[#ccff00]/45 bg-[#ccff00] px-3 text-xs font-semibold text-black disabled:border-[var(--dash-border)] disabled:bg-[var(--dash-hover)] disabled:text-[var(--dash-t3)]"
                  disabled={
                    busy || !status.hookDeployed || !isAddress(allowlistAddress)
                  }
                  onClick={() =>
                    void send('Update wallet permissions', () =>
                      buildSetPermissionsTransaction(
                        wallet.address!,
                        allowlistAddress as Address,
                        allowSwap,
                        allowLiquidity
                      )
                    )
                  }
                  type="button"
                >
                  Save wallet permissions
                </button>
              </div>
            ) : (
              <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  Permission model
                </h3>
                <p className="mb-0 mt-3 text-xs leading-5 text-[var(--dash-t2)]">
                  The hook independently checks trade and liquidity permission
                  bits for the wallet behind Uniswap’s trusted router or
                  position manager. ProjectDino never takes custody.
                </p>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {loading ? (
        <div className="fixed bottom-5 right-5 inline-flex items-center gap-2 border border-[var(--dash-border)] bg-[#111216] px-3 py-2 text-xs text-white shadow-xl">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#ccff00]" />
          Refreshing pool
        </div>
      ) : null}
    </div>
  );
}
