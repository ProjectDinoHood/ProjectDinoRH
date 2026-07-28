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
import { useI18n } from './i18n.js';

type Translate = (english: string, simplifiedChinese: string) => string;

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

function formatTokenAmount(
  value: bigint,
  maximumFractionDigits = 6,
  locale = 'en'
) {
  const numeric = Number(formatUnits(value, 18));
  if (!Number.isFinite(numeric)) return formatUnits(value, 18);
  return numeric.toLocaleString(locale, {
    maximumFractionDigits,
    minimumFractionDigits: 0
  });
}

function formatPoolPrice(value: number, locale = 'en') {
  if (!Number.isFinite(value) || value <= 0) return '—';
  return value.toLocaleString(locale, { maximumFractionDigits: 0 });
}

function formatPercent(value: number, locale = 'en') {
  if (!Number.isFinite(value)) return '—';
  return `${value.toLocaleString(locale, {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2
  })}%`;
}

function tokenLogo(symbol: 'DINO' | 'WETH') {
  return symbol === 'DINO' ? '/images/dino-logo.png' : wethLogoUrl;
}

function TokenIdentity({ symbol }: { symbol: 'DINO' | 'WETH' }) {
  const { text } = useI18n();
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
          {symbol === 'DINO'
            ? 'ProjectDino'
            : text('Wrapped Ether', '封装以太币')}
        </span>
      </span>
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
  const { locale, text } = useI18n();
  return (
    <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 text-xs text-[var(--dash-t2)]">
        <span>{label}</span>
        <span>
          {text('Balance:', '余额：')}{' '}
          {formatTokenAmount(balance, symbol === 'DINO' ? 2 : 6, locale)}
        </span>
      </div>
      <div className="mt-4 grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        {readOnly ? (
          <div className="min-w-0 text-3xl font-medium tabular-nums text-[var(--dash-text)] sm:text-4xl">
            {value}
          </div>
        ) : (
          <input
            aria-label={text(`${symbol} amount`, `${symbol} 数量`)}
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
        {readOnly
          ? text('Estimated output', '预计输出')
          : text('Wallet-controlled input', '由钱包控制的输入')}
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

function swapActionLabel(action: SwapAction, text: Translate) {
  const labels: Record<SwapAction, string> = {
    connect: text('Connect wallet', '连接钱包'),
    switch_network: text('Switch to Robinhood Chain', '切换至 Robinhood Chain'),
    permission_required: text(
      'Wallet is not approved to trade',
      '此钱包未获交易权限'
    ),
    enter_amount: text('Enter an amount', '输入金额'),
    approve_token: text('Approve WETH', '授权 WETH'),
    authorize_router: text('Authorize WETH', '授予 WETH 使用权限'),
    quoting: text('Finding executable price…', '正在查找可执行价格…'),
    swap: text('Swap WETH for DINO', '使用 WETH 兑换 DINO')
  };
  return labels[action];
}

function swapActionHelp(action: SwapAction, text: Translate) {
  const labels: Record<SwapAction, string> = {
    connect: text(
      'Connect an EVM wallet to check pool access and balances.',
      '连接 EVM 钱包以检查流动性池访问权限和余额。'
    ),
    switch_network: text(
      'Open Robinhood Chain in your wallet before continuing.',
      '继续前，请在钱包中切换至 Robinhood Chain。'
    ),
    permission_required: text(
      'This pool only accepts wallets approved by its on-chain hook.',
      '此流动性池仅接受已通过链上 Hook 授权的钱包。'
    ),
    enter_amount: text(
      'Enter the WETH amount you want to trade.',
      '输入您要交易的 WETH 数量。'
    ),
    approve_token: text(
      'One token approval lets Permit2 access WETH from this wallet.',
      '一次代币授权即可允许 Permit2 使用此钱包中的 WETH。'
    ),
    authorize_router: text(
      'One wallet confirmation authorizes the Uniswap router to spend WETH.',
      '一次钱包确认即可授权 Uniswap 路由合约使用 WETH。'
    ),
    quoting: text(
      'Reading the executable price directly from the live v4 pool.',
      '正在直接从实时 v4 流动性池读取可执行价格。'
    ),
    swap: text(
      'Your wallet will show the final transaction before it is sent.',
      '发送前，您的钱包会显示最终交易内容。'
    )
  };
  return labels[action];
}

function liquidityActionLabel(
  action: LiquidityAction,
  hasExistingPosition: boolean,
  text: Translate
) {
  const labels: Record<LiquidityAction, string> = {
    connect: text('Connect wallet', '连接钱包'),
    switch_network: text('Switch to Robinhood Chain', '切换至 Robinhood Chain'),
    permission_required: text(
      'Wallet is not approved for liquidity',
      '此钱包未获流动性操作权限'
    ),
    enter_amounts: text('Enter both token amounts', '输入两种代币的数量'),
    approve_token0: text('Approve WETH', '授权 WETH'),
    approve_token1: text('Approve DINO', '授权 DINO'),
    authorize_token0: text(
      'Authorize WETH liquidity',
      '授予 WETH 流动性使用权限'
    ),
    authorize_token1: text(
      'Authorize DINO liquidity',
      '授予 DINO 流动性使用权限'
    ),
    add_liquidity: hasExistingPosition
      ? text('Add another full-range position', '再添加一个全价格区间头寸')
      : text('Add full-range liquidity', '添加全价格区间流动性')
  };
  return labels[action];
}

function localizedPoolError(cause: unknown, text: Translate) {
  if (cause instanceof Error && /[\u3400-\u9fff]/u.test(cause.message)) {
    return cause.message;
  }
  const message = cause instanceof Error ? cause.message : '';
  const known: Record<string, string> = {
    'Pool status could not load.': text(
      'Pool status could not load.',
      '无法加载流动性池状态。'
    ),
    'The pool could not return a price.': text(
      'The pool could not return a price.',
      '流动性池无法返回价格。'
    ),
    'The wallet could not switch networks.': text(
      'The wallet could not switch networks.',
      '钱包无法切换网络。'
    ),
    'Network switch was declined.': text(
      'Network switch was declined.',
      '用户拒绝了网络切换。'
    ),
    'Transaction submission was declined.': text(
      'Transaction submission was declined.',
      '用户拒绝了交易提交。'
    ),
    'Connect the ProjectDino deployer wallet to continue.': text(
      'Connect the ProjectDino deployer wallet to continue.',
      '请连接 ProjectDino 部署钱包后继续。'
    ),
    'The permissioned pool deployment constants are invalid.': text(
      'The permissioned pool deployment constants are invalid.',
      '权限控制型流动性池的部署常量无效。'
    ),
    'Liquidity inputs must be positive and in range.': text(
      'Liquidity inputs must be positive and in range.',
      '流动性输入必须为正数且在有效范围内。'
    ),
    'The liquidity amount is outside the supported range.': text(
      'The liquidity amount is outside the supported range.',
      '流动性数量超出支持范围。'
    )
  };
  if (known[message]) return known[message];
  console.error(cause);
  return text(
    'The pool action could not be completed. Try again.',
    '流动性池操作暂时无法完成，请重试。'
  );
}

export function PermissionedPoolPage() {
  const { locale, text } = useI18n();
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

  useEffect(() => {
    setError(null);
    setQuoteError(null);
    setLastTransaction(null);
  }, [locale]);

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
      setError(localizedPoolError(cause, text));
    } finally {
      setLoading(false);
    }
  }, [text, wallet.address, wallet.getTokenBalance]);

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
          setQuoteError(localizedPoolError(cause, text));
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
    text,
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
        toast.success(text(`${label} submitted`, `${label} 已提交`));
        const receipt = await publicClient.waitForTransactionReceipt({
          hash,
          confirmations: 1
        });
        if (receipt.status !== 'success') {
          throw new Error(
            text(`${label} reverted on-chain.`, `${label} 在链上执行失败。`)
          );
        }
        setLastTransaction({ hash, label });
        toast.success(text(`${label} confirmed`, `${label} 已确认`));
        await refresh();
        return hash;
      } catch (cause) {
        setError(
          cause instanceof Error && /[\u3400-\u9fff]/u.test(cause.message)
            ? cause.message
            : localizedPoolError(cause, text)
        );
        return null;
      } finally {
        setPending(null);
      }
    },
    [refresh, text, wallet]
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
      setPending(text('Switching network', '正在切换网络'));
      setError(null);
      void wallet
        .switchChain(permissionedPoolChainId)
        .catch((cause: unknown) => {
          setError(localizedPoolError(cause, text));
        })
        .finally(() => setPending(null));
      return;
    }
    if (!wallet.address) return;
    if (swapAction === 'approve_token') {
      void send(text('Approve WETH', '授权 WETH'), () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolWeth)
      );
    } else if (swapAction === 'authorize_router') {
      void send(text('Authorize WETH trading', '授予 WETH 交易使用权限'), () =>
        buildPermit2ApprovalTransaction(
          wallet.address!,
          permissionedPoolWeth,
          permissionedPoolUniversalRouter
        )
      );
    } else if (swapAction === 'swap' && quote !== null) {
      void send(text('Swap WETH for DINO', '使用 WETH 兑换 DINO'), () =>
        buildSwapTransaction(wallet.address!, {
          zeroForOne: true,
          amountIn: parsedSwapAmount,
          amountOutMinimum: (quote * 99n) / 100n,
          deadline: BigInt(Math.floor(Date.now() / 1000) + 1_200)
        })
      );
    }
  }, [parsedSwapAmount, pending, quote, send, swapAction, text, wallet]);

  const handleLiquidityAction = useCallback(() => {
    if (pending) return;
    if (liquidityAction === 'connect') {
      void wallet.connect();
      return;
    }
    if (liquidityAction === 'switch_network') {
      setPending(text('Switching network', '正在切换网络'));
      setError(null);
      void wallet
        .switchChain(permissionedPoolChainId)
        .catch((cause: unknown) => {
          setError(localizedPoolError(cause, text));
        })
        .finally(() => setPending(null));
      return;
    }
    if (!wallet.address) return;
    if (liquidityAction === 'approve_token0') {
      void send(text('Approve WETH', '授权 WETH'), () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolWeth)
      );
    } else if (liquidityAction === 'approve_token1') {
      void send(text('Approve DINO', '授权 DINO'), () =>
        buildTokenApprovalTransaction(wallet.address!, permissionedPoolDino)
      );
    } else if (liquidityAction === 'authorize_token0') {
      void send(
        text('Authorize WETH liquidity', '授予 WETH 流动性使用权限'),
        () =>
          buildPermit2ApprovalTransaction(
            wallet.address!,
            permissionedPoolWeth,
            permissionedPoolPositionManager
          )
      );
    } else if (liquidityAction === 'authorize_token1') {
      void send(
        text('Authorize DINO liquidity', '授予 DINO 流动性使用权限'),
        () =>
          buildPermit2ApprovalTransaction(
            wallet.address!,
            permissionedPoolDino,
            permissionedPoolPositionManager
          )
      );
    } else if (liquidityAction === 'add_liquidity') {
      void send(text('Add full-range liquidity', '添加全价格区间流动性'), () =>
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
    text,
    wallet
  ]);

  const currentPrice = poolPriceFromSqrtPriceX96(status.sqrtPriceX96);
  const launchPrice = poolPriceFromSqrtPriceX96(initialPoolSqrtPriceX96);
  const hasLivePrice = currentPrice > 0;
  const priceChange =
    hasLivePrice && launchPrice > 0
      ? ((currentPrice - launchPrice) / launchPrice) * 100
      : null;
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
    { label: text('Launch', '上线时'), value: launchPrice },
    { label: text('Now', '当前'), value: currentPrice || launchPrice }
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
          {text('Advanced details', '高级详情')}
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
            aria-label={text('Pool action', '流动性池操作')}
            className="flex border-b border-[var(--dash-border)]"
            role="tablist"
          >
            {(
              [
                ['swap', text('Swap', '兑换')],
                ['liquidity', text('Provide liquidity', '提供流动性')]
              ] as const
            ).map(([value, label]) => (
              <button
                aria-controls={`pool-${value}-panel`}
                aria-selected={mode === value}
                className={`relative px-5 py-4 text-sm font-semibold transition ${
                  mode === value
                    ? 'text-[#ccff00]'
                    : 'text-[var(--dash-t2)] hover:text-[var(--dash-text)]'
                }`}
                key={value}
                onClick={() => setMode(value)}
                role="tab"
                id={`pool-${value}-tab`}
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
            <div
              aria-labelledby="pool-swap-tab"
              className="p-4 sm:p-5"
              id="pool-swap-panel"
              role="tabpanel"
            >
              <div className="relative space-y-2">
                <AmountPanel
                  balance={status.wethBalance}
                  label={text('You pay', '您支付')}
                  onChange={(value) => setSwapAmount(value)}
                  symbol="WETH"
                  value={swapAmount}
                />
                <div
                  aria-label={text('WETH to DINO', 'WETH 兑换为 DINO')}
                  className="absolute left-1/2 top-[calc(50%-22px)] z-10 flex h-11 w-11 -translate-x-1/2 items-center justify-center border border-[var(--dash-border)] bg-[#111216] text-[#ccff00]"
                  role="img"
                >
                  <ArrowDown className="h-4 w-4" />
                </div>
                <AmountPanel
                  balance={status.dinoBalance}
                  label={text('You receive', '您将收到')}
                  readOnly
                  symbol="DINO"
                  value={
                    quote === null
                      ? quoteLoading
                        ? '…'
                        : '0'
                      : formatTokenAmount(quote, 4, locale)
                  }
                />
              </div>

              <div className="mt-3 flex items-center justify-between gap-4 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 text-xs">
                <span className="text-[var(--dash-t2)]">
                  1 WETH = {formatPoolPrice(impliedQuotePrice, locale)} DINO
                </span>
                <button
                  aria-label={text('Refresh quote', '刷新报价')}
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
                    ? text(
                        'Connect a wallet to check permissioned pool access.',
                        '连接钱包以检查权限控制型流动性池的访问权限。'
                      )
                    : swapPermission
                      ? text(
                          'This wallet is authorized to trade in the permissioned pool.',
                          '此钱包已获链上授权，可在该权限控制型流动性池中交易。'
                        )
                      : text(
                          'This wallet is not currently approved to trade.',
                          '此钱包目前未获链上交易授权。'
                        )}
                </p>
              </div>

              <div className="mt-3">
                <PrimaryAction
                  disabled={swapDisabled}
                  onClick={handleSwapAction}
                >
                  {pending
                    ? text('Transaction in progress…', '交易处理中…')
                    : swapActionLabel(swapAction, text)}
                </PrimaryAction>
                <p className="mb-0 mt-2 text-center text-[11px] leading-5 text-[var(--dash-t3)]">
                  {pending
                    ? text(
                        'Waiting for the wallet transaction to confirm.',
                        '正在等待钱包交易确认。'
                      )
                    : swapActionHelp(swapAction, text)}
                </p>
              </div>

              <div className="mt-5 border-t border-[var(--dash-border)] pt-3">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  {text('Transaction review', '交易核对')}
                </h3>
                <div className="mt-2">
                  <DetailRow
                    label={text('Minimum received', '最少收到')}
                    value={
                      quote === null
                        ? '—'
                        : `${formatTokenAmount(
                            (quote * 99n) / 100n,
                            4,
                            locale
                          )} DINO`
                    }
                  />
                  <DetailRow
                    label={text('Estimated price impact', '预计价格影响')}
                    value={
                      quote === null ? '—' : formatPercent(priceImpact, locale)
                    }
                  />
                  <DetailRow
                    label={text('Pool fee', '流动性池手续费')}
                    value="1.00%"
                  />
                  <DetailRow
                    label={text('Maximum slippage', '最大滑点')}
                    value="1.00%"
                  />
                  <DetailRow
                    label={text('Route', '路径')}
                    value="WETH → DINO · Uniswap v4"
                  />
                </div>
              </div>
            </div>
          ) : (
            <div
              aria-labelledby="pool-liquidity-tab"
              className="p-4 sm:p-5"
              id="pool-liquidity-panel"
              role="tabpanel"
            >
              <div className="space-y-2">
                <AmountPanel
                  balance={status.wethBalance}
                  label={text('WETH maximum', 'WETH 最大数量')}
                  onChange={setWethAmount}
                  symbol="WETH"
                  value={wethAmount}
                />
                <AmountPanel
                  balance={status.dinoBalance}
                  label={text('DINO maximum', 'DINO 最大数量')}
                  onChange={setDinoAmount}
                  symbol="DINO"
                  value={dinoAmount}
                />
              </div>
              <div className="mt-4 flex items-start gap-3 border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#ccff00]" />
                <p className="m-0 text-xs leading-5 text-[var(--dash-t2)]">
                  {text(
                    'This creates a full-range v4 position. The amounts above are maximums; Uniswap takes only the pool ratio required at the current price.',
                    '此操作会创建一个 v4 全价格区间头寸。以上金额均为上限；Uniswap 只会按当前价格和流动性池比例使用所需数量。'
                  )}
                </p>
              </div>
              <div className="mt-3">
                <PrimaryAction
                  disabled={liquidityDisabled}
                  onClick={handleLiquidityAction}
                >
                  {pending
                    ? text('Transaction in progress…', '交易处理中…')
                    : liquidityActionLabel(
                        liquidityAction,
                        status.positionCount > 0n,
                        text
                      )}
                </PrimaryAction>
                <p className="mb-0 mt-2 text-center text-[11px] leading-5 text-[var(--dash-t3)]">
                  {status.positionCount > 0n
                    ? text(
                        `This wallet already holds ${status.positionCount.toString()} v4 position${
                          status.positionCount === 1n ? '' : 's'
                        }.`,
                        `此钱包已持有 ${status.positionCount.toString()} 个 v4 头寸。`
                      )
                    : text(
                        'Only wallets approved for liquidity can create a position.',
                        '只有获准提供流动性的钱包才能创建头寸。'
                      )}
                </p>
              </div>
              <div className="mt-5 border-t border-[var(--dash-border)] pt-3">
                <DetailRow
                  label={text('Range', '价格区间')}
                  value={text('Full range', '全价格区间')}
                />
                <DetailRow
                  label={text('Pool fee tier', '流动性池费率档位')}
                  value="1.00%"
                />
                <DetailRow
                  label={text('LP fee allocation', 'LP 手续费分配')}
                  value={text(
                    'Proportional to active liquidity',
                    '按活跃流动性份额分配'
                  )}
                />
                <DetailRow
                  label={text('Position custody', '头寸托管方式')}
                  value={text('Held by your wallet', '由您的钱包持有')}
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
                {text(
                  'Uniswap v4 · Permissioned · Robinhood Chain',
                  'Uniswap v4 · 权限控制型 · Robinhood Chain'
                )}
              </p>
            </div>
            <div className="text-right">
              <div className="text-xs text-[var(--dash-t3)]">
                {text('Pool fee', '流动性池手续费')}
              </div>
              <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                1.00%
              </div>
            </div>
          </div>

          <div className="mt-5 grid gap-4 border-y border-[var(--dash-border)] py-5 sm:grid-cols-2">
            <div>
              <div className="text-xs text-[var(--dash-t3)]">
                {text('Implied price', '隐含价格')}
              </div>
              <div className="mt-2 text-lg font-semibold text-[var(--dash-text)]">
                1 WETH = {formatPoolPrice(currentPrice, locale)} DINO
              </div>
              <div className="mt-1 text-xs text-[var(--dash-t2)]">
                {currentPrice > 0
                  ? `1 DINO = ${(1 / currentPrice).toExponential(3)} WETH`
                  : text('Pool price unavailable', '流动性池价格不可用')}
              </div>
            </div>
            <div className="sm:border-l sm:border-[var(--dash-border)] sm:pl-5">
              <div className="text-xs text-[var(--dash-t3)]">
                {text('Active liquidity', '活跃流动性')}
              </div>
              <div className="mt-2 flex items-center gap-2 text-lg font-semibold text-[var(--dash-text)]">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    status.liquidity > 0n ? 'bg-[#ccff00]' : 'bg-red-400'
                  }`}
                />
                {status.liquidity > 0n
                  ? text('Available', '可用')
                  : text('Not funded', '尚未注入资金')}
              </div>
              <div className="mt-1 text-xs text-[var(--dash-t2)]">
                {status.initialized
                  ? text(
                      'Pool initialized and reading live',
                      '流动性池已初始化，正在读取实时数据'
                    )
                  : text('Pool setup is incomplete', '流动性池设置尚未完成')}
              </div>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <div className="text-xs text-[var(--dash-t3)]">
                  {text('Pool price', '流动性池价格')}
                </div>
                <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                  {text(
                    `${formatPoolPrice(currentPrice, locale)} DINO per WETH`,
                    `每 WETH ${formatPoolPrice(currentPrice, locale)} DINO`
                  )}
                </div>
              </div>
              <div
                className={`text-xs font-medium ${
                  priceChange === null
                    ? 'text-[var(--dash-t3)]'
                    : priceChange <= 0
                      ? 'text-red-300'
                      : 'text-[#ccff00]'
                }`}
              >
                {priceChange === null
                  ? text('Change unavailable', '涨跌幅不可用')
                  : text(
                      `${priceChange > 0 ? '+' : ''}${formatPercent(priceChange, locale)} since launch`,
                      `自上线以来 ${priceChange > 0 ? '+' : ''}${formatPercent(priceChange, locale)}`
                    )}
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
                      `${formatPoolPrice(Number(value), locale)} DINO`,
                      text('Price', '价格')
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
              <span>{text('Launch', '上线时')}</span>
              <span>{text('Now', '当前')}</span>
            </div>
          </div>

          <div className="mt-6 border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
            <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
              {text('Your liquidity position', '您的流动性头寸')}
            </h3>
            {wallet.address ? (
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="text-xs text-[var(--dash-t3)]">
                    {text('Position NFTs', '头寸 NFT')}
                  </div>
                  <div className="mt-1 text-lg font-semibold text-[var(--dash-text)]">
                    {status.positionCount.toString()}
                  </div>
                </div>
                <div className="sm:border-l sm:border-[var(--dash-border)] sm:pl-4">
                  <div className="text-xs text-[var(--dash-t3)]">
                    {text('Wallet access', '钱包权限')}
                  </div>
                  <div className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
                    {status.permissions === 3
                      ? text('Trade and liquidity', '交易和流动性')
                      : status.permissions === 2
                        ? text('Liquidity only', '仅流动性')
                        : status.permissions === 1
                          ? text('Trade only', '仅交易')
                          : text('Not approved', '未获链上交易授权')}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mb-0 mt-3 text-xs leading-5 text-[var(--dash-t2)]">
                {text(
                  'Connect a wallet to view positions and on-chain permissions.',
                  '连接钱包以查看头寸和链上权限。'
                )}
              </p>
            )}
            <a
              className="mt-4 inline-flex items-center gap-1.5 text-xs font-medium text-[#ccff00] hover:underline"
              href={explorerAddress(permissionedPoolPositionManager)}
              rel="noreferrer"
              target="_blank"
            >
              {text('View position manager', '查看头寸管理合约')}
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
            {text(
              `${lastTransaction.label} confirmed`,
              `${lastTransaction.label} 已确认`
            )}
          </span>
          <span className="inline-flex items-center gap-1 text-[#ccff00]">
            {text('View transaction', '查看交易')}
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
                {text('Advanced pool details', '流动性池高级详情')}
              </h2>
              <p className="mb-0 mt-1 text-xs leading-5 text-[var(--dash-t2)]">
                {text(
                  'Technical references and operator controls. Regular swapping and liquidity actions do not require this section.',
                  '此处包含技术参考信息和运营方控制项。常规兑换和流动性操作无需使用此部分。'
                )}
              </p>
            </div>
          </div>

          <div className="mt-5 grid gap-5 lg:grid-cols-2">
            <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
              <DetailRow
                label={text('Permission hook', '权限 Hook')}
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
                label={text('Pool ID', '流动性池 ID')}
                value={shortAddress(permissionedPoolId)}
              />
              <DetailRow
                label={text('Hook state', 'Hook 状态')}
                value={
                  status.hookDeployed
                    ? text('Deployed', '已部署')
                    : text('Not deployed', '未部署')
                }
              />
              <DetailRow
                label={text('Pool state', '流动性池状态')}
                value={
                  status.initialized
                    ? text('Initialized', '已初始化')
                    : text('Not initialized', '未初始化')
                }
              />
              <DetailRow
                label={text('Network', '网络')}
                value={`Robinhood Chain · ${permissionedPoolChainId}`}
              />
            </div>

            {isAdmin ? (
              <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  {text('Pool operator', '流动性池运营方')}
                </h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <button
                    className="min-h-10 border border-[var(--dash-border)] px-3 text-xs text-[var(--dash-text)] disabled:text-[var(--dash-t3)]"
                    disabled={busy || status.hookDeployed}
                    onClick={() =>
                      void send(
                        text('Deploy permission hook', '部署权限 Hook'),
                        () => buildHookDeploymentTransaction(wallet.address!)
                      )
                    }
                    type="button"
                  >
                    {status.hookDeployed
                      ? text('Hook deployed', 'Hook 已部署')
                      : text('Deploy hook', '部署 Hook')}
                  </button>
                  <button
                    className="min-h-10 border border-[var(--dash-border)] px-3 text-xs text-[var(--dash-text)] disabled:text-[var(--dash-t3)]"
                    disabled={
                      busy || !status.hookDeployed || status.initialized
                    }
                    onClick={() =>
                      void send(
                        text('Initialize v4 pool', '初始化 v4 流动性池'),
                        () =>
                          buildInitializePoolTransaction(
                            wallet.address!,
                            status.sqrtPriceX96
                          )
                      )
                    }
                    type="button"
                  >
                    {status.initialized
                      ? text('Pool initialized', '流动性池已初始化')
                      : text('Initialize pool', '初始化流动性池')}
                  </button>
                </div>
                <label className="mt-4 block text-xs text-[var(--dash-t2)]">
                  {text('Wallet to allow', '要授权的钱包')}
                  <input
                    className="mt-2 h-10 w-full border border-[var(--dash-border)] bg-transparent px-3 font-mono text-xs text-[var(--dash-text)] outline-none focus:border-[#ccff00]"
                    onChange={(event) =>
                      setAllowlistAddress(event.currentTarget.value)
                    }
                    placeholder={text('0x wallet address', '0x 钱包地址')}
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
                    {text('Trade access', '交易权限')}
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      checked={allowLiquidity}
                      onChange={(event) =>
                        setAllowLiquidity(event.currentTarget.checked)
                      }
                      type="checkbox"
                    />
                    {text('Liquidity access', '流动性权限')}
                  </label>
                </div>
                <button
                  className="mt-4 min-h-10 w-full border border-[#ccff00]/45 bg-[#ccff00] px-3 text-xs font-semibold text-black disabled:border-[var(--dash-border)] disabled:bg-[var(--dash-hover)] disabled:text-[var(--dash-t3)]"
                  disabled={
                    busy || !status.hookDeployed || !isAddress(allowlistAddress)
                  }
                  onClick={() =>
                    void send(
                      text('Update wallet permissions', '更新钱包权限'),
                      () =>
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
                  {text('Save wallet permissions', '保存钱包权限')}
                </button>
              </div>
            ) : (
              <div className="border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4">
                <h3 className="m-0 text-sm font-semibold text-[var(--dash-text)]">
                  {text('Permission model', '权限模型')}
                </h3>
                <p className="mb-0 mt-3 text-xs leading-5 text-[var(--dash-t2)]">
                  {text(
                    'The hook independently checks trade and liquidity permission bits for the wallet behind Uniswap’s trusted router or position manager. ProjectDino never takes custody.',
                    '该 Hook 会独立检查通过 Uniswap 可信路由合约或头寸管理合约操作的钱包所对应的交易和流动性权限位。ProjectDino 绝不托管资产。'
                  )}
                </p>
              </div>
            )}
          </div>
        </section>
      ) : null}

      {loading ? (
        <div className="fixed bottom-5 right-5 inline-flex items-center gap-2 border border-[var(--dash-border)] bg-[#111216] px-3 py-2 text-xs text-white shadow-xl">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#ccff00]" />
          {text('Refreshing pool', '正在刷新流动性池')}
        </div>
      ) : null}
    </div>
  );
}
