import type {
  DirectoryAssetObservation,
  ReceiptResponse,
  RobinhoodStockToken,
  TrackBActionPreflightRequest,
  TrackBActionPreflightResult,
  TrackBEligibilityStatus,
  TrackBGasPreflight,
  TrackBQuoteRequest,
  TrackBQuoteResult,
  TrackBQuoteSelection,
  TrackBTransactionPlan
} from '@project-dino/contracts';
import type { UniswapPermissionResult } from '@project-dino/contracts/uniswap-permissions';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDownUp,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  LockKeyhole,
  Route,
  Search,
  ShieldCheck,
  Wallet
} from 'lucide-react';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { directoryClient } from './directory-runtime.js';
import {
  economicFlowReducer,
  initialEconomicFlowState,
  supportedEconomicChainId,
  type EconomicFlowPhase
} from './economic-actions.js';
import {
  economicRuntimeForAsset,
  isEconomicAssetApproved
} from './economic-runtime.js';
import { buildNetworkFeePreflight } from './network-fee-preflight.js';
import { waitForFinalReceipt } from './receipt-polling.js';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from './components/ui/dialog.js';
import { Card } from './reference-ui/card.js';
import { robinhoodStockTokenClient } from './robinhood-runtime.js';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from './components/ui/select.js';
import {
  atomicTokenAmountToDecimal,
  decimalTokenAmountToAtomic,
  formatAtomicTokenAmount,
  formatIntegerAmount
} from './token-amount.js';
import {
  useWallet,
  type CanonicalWalletTransaction
} from './wallet-context.js';
import { uniswapPermissionClient } from './uniswap-permission-runtime.js';
import { useI18n } from './i18n.js';

type Translate = (english: string, simplifiedChinese: string) => string;

type TradeMarketRow = Readonly<{
  assetId: string;
  contractAddress: string;
  decimals: number | null;
  name: string;
  symbol: string;
  logoUrl: string;
  status: string;
  sessionLabel: string;
  officialFeed: boolean;
  uniswapEligible: boolean;
  unavailableLabel: string | null;
}>;

const companyDomains: Readonly<Record<string, string>> = {
  AAPL: 'apple.com',
  ABNB: 'airbnb.com',
  AMD: 'amd.com',
  AMZN: 'amazon.com',
  APLD: 'applieddigital.com',
  AVGO: 'broadcom.com',
  BAC: 'bankofamerica.com',
  CBRS: 'cerebras.ai',
  CCL: 'carnival.com',
  COIN: 'coinbase.com',
  CRWD: 'crowdstrike.com',
  DELL: 'dell.com',
  DIS: 'disney.com',
  FUTU: 'futuholdings.com',
  GOOG: 'google.com',
  GOOGL: 'google.com',
  HOOD: 'robinhood.com',
  IBM: 'ibm.com',
  INTC: 'intel.com',
  JPM: 'jpmorganchase.com',
  META: 'meta.com',
  MSFT: 'microsoft.com',
  MXL: 'maxlinear.com',
  NFLX: 'netflix.com',
  NNE: 'nanonuclearenergy.com',
  NU: 'nubank.com.br',
  NVDA: 'nvidia.com',
  ORCL: 'oracle.com',
  PLTR: 'palantir.com',
  QBTS: 'dwavesys.com',
  QQQ: 'invesco.com',
  RGTI: 'rigetti.com',
  SATS: 'echostar.com',
  SKHY: 'skhynix.com',
  SMCI: 'supermicro.com',
  SPCX: 'spacex.com',
  SPY: 'ssga.com',
  TSLA: 'tesla.com',
  TSM: 'tsmc.com',
  UBER: 'uber.com',
  WDAY: 'workday.com',
  WMT: 'walmart.com'
};
const liveUniswapTrading =
  import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live';

function companyName(name: string) {
  return name.replace(/\s*•\s*Robinhood Token$/i, '');
}

function companyLogoUrl(asset: RobinhoodStockToken) {
  const domain = companyDomains[asset.symbol.toUpperCase()];
  return domain ? `https://logos.hunter.io/${domain}` : asset.logoUrl;
}

function shortContract(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function tradableSessions(asset: RobinhoodStockToken, text: Translate) {
  if (asset.tradingCapabilities === null) {
    return text('Sessions unavailable', '交易时段不可用');
  }
  const sessions = [
    asset.tradingCapabilities.market.whole === 'tradable'
      ? text('Market', '常规交易时段')
      : null,
    asset.tradingCapabilities.extended.whole === 'tradable'
      ? text('Extended', '盘前盘后时段')
      : null,
    asset.tradingCapabilities.overnight.whole === 'tradable'
      ? text('Overnight', '夜盘时段')
      : null
  ].filter((session): session is string => session !== null);
  return sessions.length === 0
    ? text('Not tradable', '暂不可交易')
    : sessions.join(' · ');
}

function approvedMarketRow(
  asset: DirectoryAssetObservation,
  feedAsset: RobinhoodStockToken | undefined,
  text: Translate
): TradeMarketRow {
  const corporateActionPending =
    feedAsset !== undefined && feedAsset.pendingMultiplier !== null;
  const uniswapEligible =
    isEconomicAssetApproved(asset.assetId) && !corporateActionPending;
  return {
    assetId: asset.assetId,
    contractAddress: asset.contractAddress,
    decimals: asset.decimals,
    name: feedAsset?.name ?? asset.name,
    symbol: feedAsset?.symbol ?? asset.symbol,
    logoUrl: feedAsset ? companyLogoUrl(feedAsset) : '/images/dino-logo.png',
    status: feedAsset?.status ?? asset.state,
    sessionLabel: feedAsset
      ? tradableSessions(feedAsset, text)
      : text('Approved test pair', '允许列表中的测试交易对'),
    officialFeed: feedAsset !== undefined,
    uniswapEligible,
    unavailableLabel: corporateActionPending
      ? text('Corporate action pending', '存在待处理的公司行动')
      : uniswapEligible
        ? null
        : text('No approved liquidity pool', '暂无允许列表中的流动性池')
  };
}

function currentInstant() {
  const date = new Date();
  date.setMilliseconds(0);
  return date.toISOString();
}

function addSeconds(instant: string, seconds: number) {
  return new Date(Date.parse(instant) + seconds * 1000).toISOString();
}

function randomBytes32(): `0x${string}` {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `0x${Array.from(bytes, (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('')}`;
}

function localizedStatus(value: string, text: Translate) {
  const labels: Record<string, string> = {
    active: text('active', '活跃'),
    inactive: text('inactive', '非活跃'),
    unspecified: text('unspecified', '未说明'),
    eligible: text('eligible', '符合资格'),
    ineligible: text('ineligible', '不符合资格'),
    unavailable: text('unavailable', '不可用'),
    pending: text('pending', '等待处理'),
    cancelled: text('cancelled', '已取消'),
    expired: text('expired', '已过期'),
    verified: text('verified', '已验证')
  };
  return labels[value] ?? value;
}

function localizedQuoteReason(value: string, text: Translate) {
  const labels: Record<string, string> = {
    timeout: text('Request timed out', '请求超时'),
    stale: text('Quote is stale', '报价已过期'),
    invalid_response: text('Invalid response', '返回结果无效'),
    provider_disagreement: text('Providers disagree', '数据提供方结果不一致'),
    insufficient_liquidity: text('Insufficient liquidity', '流动性不足'),
    excessive_price_impact: text('Excessive price impact', '价格影响过高'),
    venue_unavailable: text('Venue unavailable', '交易场所不可用'),
    unsupported_pair: text('Unsupported pair', '不支持此交易对'),
    quote_expired: text('Quote expired', '报价已过期')
  };
  return labels[value] ?? text('Quote unavailable', '报价不可用');
}

function safeMessage(cause: unknown, text: Translate) {
  if (!(cause instanceof Error)) {
    console.error(cause);
    return text('The economic service is unavailable.', '交易服务暂不可用。');
  }
  if (/[\u3400-\u9fff]/u.test(cause.message)) return cause.message;
  if (cause.message.trimStart().startsWith('[')) {
    return text(
      'The prepared transaction failed current validation.',
      '已准备的交易未通过当前验证。'
    );
  }
  const known: Record<string, string> = {
    'The transaction plan is no longer available.': text(
      'The transaction plan is no longer available.',
      '此交易方案已失效。'
    ),
    'The next transaction step is unavailable.': text(
      'The next transaction step is unavailable.',
      '下一交易步骤不可用。'
    ),
    'Native-token balance cannot cover the estimated fee.': text(
      'Native-token balance cannot cover the estimated fee.',
      '原生代币余额不足以支付预估网络费用。'
    ),
    'Transaction submission was declined.': text(
      'Transaction submission was declined.',
      '用户拒绝了交易提交。'
    ),
    'The selected on-chain venue is not approved.': text(
      'The selected on-chain venue is not approved.',
      '所选链上交易场所不在允许列表中。'
    ),
    'Transaction finality was not observed in time.': text(
      'Transaction finality was not observed in time.',
      '未能在规定时间内确认交易最终状态。'
    ),
    'Receipt polling policy is invalid.': text(
      'Receipt polling policy is invalid.',
      '交易凭证轮询设置无效。'
    ),
    'The wallet could not estimate this transaction.': text(
      'The wallet could not estimate this transaction.',
      '钱包无法估算此交易。'
    ),
    'The wallet could not provide current fee inputs.': text(
      'The wallet could not provide current fee inputs.',
      '钱包无法提供当前费用数据。'
    ),
    'The wallet could not submit this transaction.': text(
      'The wallet could not submit this transaction.',
      '钱包无法提交此交易。'
    ),
    'Connect the wallet before continuing.': text(
      'Connect the wallet before continuing.',
      '请先连接钱包再继续。'
    )
  };
  if (known[cause.message]) return known[cause.message];
  console.error(cause);
  return text(
    'The transaction could not be completed. Try again.',
    '交易暂时无法完成，请重试。'
  );
}

function canonicalTransaction(
  value: Readonly<{ from: string; to: string; data: string; value: string }>
): CanonicalWalletTransaction {
  return value as CanonicalWalletTransaction;
}

export function TradePage() {
  const { locale, text } = useI18n();
  const wallet = useWallet();
  const [flow, dispatch] = useReducer(
    economicFlowReducer,
    initialEconomicFlowState
  );
  const [error, setError] = useState<string | null>(null);
  const [slippage, setSlippage] = useState('50');
  const [deadlineMinutes, setDeadlineMinutes] = useState('10');
  const [eligibility, setEligibility] =
    useState<TrackBEligibilityStatus | null>(null);
  const [poolPermissions, setPoolPermissions] = useState<
    readonly UniswapPermissionResult[] | null
  >(null);
  const [permissionChecking, setPermissionChecking] = useState(false);
  const [quoteRequest, setQuoteRequest] = useState<TrackBQuoteRequest | null>(
    null
  );
  const [quoteResult, setQuoteResult] = useState<TrackBQuoteResult | null>(
    null
  );
  const [selection, setSelection] = useState<TrackBQuoteSelection | null>(null);
  const [preflightRequest, setPreflightRequest] =
    useState<TrackBActionPreflightRequest | null>(null);
  const [preflightResult, setPreflightResult] =
    useState<TrackBActionPreflightResult | null>(null);
  const [plan, setPlan] = useState<TrackBTransactionPlan | null>(null);
  const [activeStepIndex, setActiveStepIndex] = useState(0);
  const [gas, setGas] = useState<TrackBGasPreflight | null>(null);
  const [walletRequest, setWalletRequest] =
    useState<CanonicalWalletTransaction | null>(null);
  const [receipt, setReceipt] = useState<ReceiptResponse | null>(null);
  const [receiptStepIndex, setReceiptStepIndex] = useState(0);
  const [preparingNextStep, setPreparingNextStep] = useState(false);
  const [marketQuery, setMarketQuery] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [tradeDialogOpen, setTradeDialogOpen] = useState(false);
  const [selectedMarketAssetId, setSelectedMarketAssetId] = useState<
    string | null
  >(null);
  const handoffRef = useRef<string | null>(null);

  useEffect(() => {
    setError(null);
  }, [locale]);
  const busy =
    preparingNextStep ||
    permissionChecking ||
    ['eligibility_pending', 'quotes_pending', 'wallet_prompted'].includes(
      flow.phase
    );
  const assets = useQuery({
    queryKey: ['directory-assets-trade-readiness'],
    queryFn: () => directoryClient.list({ limit: 100, states: ['verified'] }),
    retry: false
  });
  const market = useQuery({
    queryKey: ['robinhood-stock-tokens-trade-market'],
    queryFn: () =>
      robinhoodStockTokenClient.list({ limit: 100, status: 'active' }),
    retry: false
  });
  const soleAsset =
    assets.data?.items.length === 1 ? assets.data.items[0] : undefined;
  const marketRows = useMemo(() => {
    const feedItems = market.data?.items ?? [];
    const feedByAssetId = new Map(
      feedItems.map((asset) => [asset.assetId, asset])
    );
    const approvedRows = (assets.data?.items ?? []).map((asset) =>
      approvedMarketRow(asset, feedByAssetId.get(asset.assetId), text)
    );
    const approvedAssetIds = new Set(
      approvedRows.map((asset) => asset.assetId)
    );
    const feedRows = feedItems
      .filter((asset) => !approvedAssetIds.has(asset.assetId))
      .map((asset): TradeMarketRow => ({
        assetId: asset.assetId,
        contractAddress: asset.contractAddress,
        decimals: null,
        name: asset.name,
        symbol: asset.symbol,
        logoUrl: companyLogoUrl(asset),
        status: asset.status,
        sessionLabel: tradableSessions(asset, text),
        officialFeed: true,
        uniswapEligible: false,
        unavailableLabel:
          asset.pendingMultiplier === null
            ? text('No approved liquidity pool', '暂无允许列表中的流动性池')
            : text('Corporate action pending', '存在待处理的公司行动')
      }));
    return [...approvedRows, ...feedRows];
  }, [assets.data?.items, market.data?.items, text]);
  const filteredMarketRows = useMemo(() => {
    const query = marketQuery.trim().toLowerCase();
    if (!query) return marketRows;
    return marketRows.filter((asset) =>
      [asset.name, asset.symbol, asset.contractAddress].some((value) =>
        value.toLowerCase().includes(query)
      )
    );
  }, [marketQuery, marketRows]);
  const selectedMarketAsset =
    marketRows.find((asset) => asset.assetId === selectedMarketAssetId) ??
    marketRows.find((asset) => asset.uniswapEligible) ??
    marketRows[0];
  const selectedAsset = useMemo(
    () =>
      assets.data?.items.find(
        (asset) => asset.assetId === (selectedMarketAssetId ?? flow.assetId)
      ) ?? soleAsset,
    [assets.data, flow.assetId, selectedMarketAssetId, soleAsset]
  );
  const economicRuntime =
    selectedMarketAsset === undefined
      ? undefined
      : economicRuntimeForAsset(selectedMarketAsset.assetId);
  const economicPolicy = economicRuntime?.policy;
  const inputTokenDecimals = economicRuntime?.inputTokenDecimals ?? 6;
  const outputTokenDecimals =
    selectedAsset?.decimals ?? selectedMarketAsset?.decimals ?? 18;
  const outputTokenSymbol =
    selectedAsset?.symbol ??
    selectedMarketAsset?.symbol ??
    text('Stock Token', '股票代币');
  const inputTokenBalance = useQuery({
    queryKey: [
      'wallet-input-token-balance',
      wallet.address,
      wallet.chainId,
      economicPolicy?.tokenIn
    ],
    queryFn: () => {
      if (wallet.address === null || economicPolicy === undefined) {
        throw new Error(
          text(
            'The USDG balance request is unavailable.',
            '无法查询 USDG 余额。'
          )
        );
      }
      return wallet.getTokenBalance(economicPolicy.tokenIn, wallet.address);
    },
    enabled:
      tradeDialogOpen &&
      wallet.address !== null &&
      wallet.chainId === supportedEconomicChainId &&
      economicPolicy !== undefined,
    retry: false,
    staleTime: 5_000,
    refetchInterval: 15_000
  });
  const inputTokenBalanceAmount =
    inputTokenBalance.data === undefined
      ? null
      : readableAmount(
          inputTokenBalance.data,
          inputTokenDecimals,
          'USDG',
          8,
          text
        );

  useEffect(() => {
    dispatch({
      type: 'wallet_changed',
      address: wallet.address,
      chainId: wallet.chainId
    });
    setError(null);
    setEligibility(null);
    setPoolPermissions(null);
    setPermissionChecking(false);
    setQuoteRequest(null);
    setQuoteResult(null);
    setSelection(null);
    setPreflightRequest(null);
    setPreflightResult(null);
    setPlan(null);
    setActiveStepIndex(0);
    setGas(null);
    setWalletRequest(null);
    setReceipt(null);
    setReceiptStepIndex(0);
    setPreparingNextStep(false);
    setAmountInput('');
  }, [wallet.address, wallet.chainId]);

  const clearAfterEligibility = () => {
    setQuoteRequest(null);
    setQuoteResult(null);
    setSelection(null);
    setPreflightRequest(null);
    setPreflightResult(null);
    setPlan(null);
    setActiveStepIndex(0);
    setGas(null);
    setWalletRequest(null);
    setReceipt(null);
    setReceiptStepIndex(0);
    setPreparingNextStep(false);
  };

  const invalidateEligibility = () => {
    const handoffId = handoffRef.current;
    handoffRef.current = null;
    const venueId = economicPolicy?.approvedVenues[0]?.venueId;
    if (handoffId !== null && economicRuntime !== undefined && venueId) {
      void economicRuntime
        .planClientForVenue(venueId)
        .cancelEligibility(handoffId)
        .catch(() => undefined);
    }
    setEligibility(null);
    clearAfterEligibility();
  };

  const updateAmount = (displayAmount: string, exactInput: string) => {
    invalidateEligibility();
    setAmountInput(displayAmount);
    if (
      selectedMarketAsset?.uniswapEligible &&
      flow.assetId !== selectedMarketAsset.assetId
    ) {
      dispatch({
        type: 'asset_selected',
        assetId: selectedMarketAsset.assetId
      });
    }
    dispatch({ type: 'amount_changed', exactInput });
    setError(null);
  };

  const selectMarketAsset = (asset: TradeMarketRow) => {
    setSelectedMarketAssetId(asset.assetId);
    invalidateEligibility();
    setPoolPermissions(null);
    if (asset.uniswapEligible) {
      dispatch({ type: 'asset_selected', assetId: asset.assetId });
      setTradeDialogOpen(true);
    }
    setError(null);
  };

  const amountValid = (() => {
    if (economicPolicy === undefined) return false;
    if (!/^[1-9]\d*$/.test(flow.exactInput)) return false;
    const amount = BigInt(flow.exactInput);
    return (
      amount >= BigInt(economicPolicy.minimumInput) &&
      amount <= BigInt(economicPolicy.maximumInput)
    );
  })();
  const quoteParametersValid = (() => {
    if (economicPolicy === undefined) return false;
    if (!/^\d+$/.test(slippage) || !/^[1-9]\d*$/.test(deadlineMinutes)) {
      return false;
    }
    const slippageBps = Number(slippage);
    const deadlineSeconds = Number(deadlineMinutes) * 60;
    return (
      Number.isSafeInteger(slippageBps) &&
      slippageBps >= economicPolicy.minimumSlippageBps &&
      slippageBps <= economicPolicy.maximumSlippageBps &&
      Number.isSafeInteger(deadlineSeconds) &&
      deadlineSeconds >= economicPolicy.minimumDeadlineSeconds &&
      deadlineSeconds <= economicPolicy.maximumDeadlineSeconds
    );
  })();

  const startEligibility = async (): Promise<Extract<
    TrackBEligibilityStatus,
    { status: 'eligible' }
  > | null> => {
    const runtime = economicRuntime;
    const policy = runtime?.policy;
    if (
      runtime === undefined ||
      policy === undefined ||
      wallet.address === null ||
      wallet.chainId !== supportedEconomicChainId ||
      selectedAsset === undefined ||
      selectedAsset.assetId !== policy.assetId ||
      !amountValid
    ) {
      setError(
        text(
          'Choose the verified Stock Token and enter a valid amount.',
          '请选择已验证的股票代币并输入有效金额。'
        )
      );
      return null;
    }
    dispatch({ type: 'eligibility_requested' });
    setError(null);
    try {
      const initiation =
        runtime.schemas.eligibilityInitiationRequestSchema.parse({
          wallet: wallet.address,
          chainId: wallet.chainId,
          action: 'swap',
          assetId: selectedAsset.assetId,
          assetContract: selectedAsset.contractAddress,
          tokenIn: policy.tokenIn,
          tokenOut: selectedAsset.contractAddress,
          exactInput: flow.exactInput,
          returnPath: '/dashboard/disputes',
          policyId: policy.policyId,
          policyVersion: policy.policyVersion,
          schemaVersion: '1.0.0'
        });
      const handoff = await runtime.flowClient.initiateEligibility(initiation);
      handoffRef.current = handoff.handoffId;
      const result = await runtime.flowClient.getEligibility(handoff.handoffId);
      if (result.status !== 'eligible') {
        throw new Error(
          text(
            `Market availability is ${result.status}.`,
            `当前市场可用状态：${localizedStatus(result.status, text)}。`
          )
        );
      }
      setEligibility(result);
      dispatch({
        type: 'eligibility_resolved',
        eligibility: {
          status: 'eligible',
          eligibilityId: result.eligibilityId
        }
      });
      return result;
    } catch (cause) {
      setError(safeMessage(cause, text));
      dispatch({ type: 'amount_changed', exactInput: flow.exactInput });
      return null;
    }
  };

  const requestQuotes = async (
    eligibleInput: Extract<
      TrackBEligibilityStatus,
      { status: 'eligible' }
    > | null = eligibility?.status === 'eligible' ? eligibility : null
  ) => {
    const runtime = economicRuntime;
    const policy = runtime?.policy;
    if (
      runtime === undefined ||
      policy === undefined ||
      eligibleInput === null ||
      wallet.address === null ||
      !quoteParametersValid
    ) {
      setError(
        text(
          'Enter slippage basis points and a deadline from 1–30 minutes.',
          '请输入滑点基点，并将交易截止时间设为 1 至 30 分钟。'
        )
      );
      return;
    }
    dispatch({ type: 'quotes_requested' });
    setError(null);
    try {
      const requestedAt = currentInstant();
      const request = runtime.schemas.quoteRequestSchema.parse({
        eligibilityId: eligibleInput.eligibilityId,
        wallet: wallet.address,
        chainId: supportedEconomicChainId,
        action: 'swap',
        assetId: eligibleInput.assetId,
        assetContract: eligibleInput.assetContract,
        tokenIn: eligibleInput.tokenIn,
        tokenOut: eligibleInput.tokenOut,
        exactInput: eligibleInput.exactInput,
        slippageBps: Number(slippage),
        requestedAt,
        deadline: addSeconds(requestedAt, Number(deadlineMinutes) * 60),
        policyId: policy.policyId,
        policyVersion: policy.policyVersion,
        schemaVersion: '1.0.0'
      });
      const result = await runtime.flowClient.getQuotes(request);
      setQuoteRequest(request);
      setQuoteResult(result);
      dispatch({
        type: 'quotes_resolved',
        quotes: result.quotes.map((quote) => ({
          venueId: quote.venueId,
          status: quote.status
        }))
      });
      const uniswapQuote = result.quotes[0];
      if (uniswapQuote?.status === 'available') {
        const nextSelection = runtime.schemas
          .quoteSelectionForResultSchema(request, result)
          .parse({
            selectionId: randomBytes32(),
            requestFingerprint: result.requestFingerprint,
            venueId: uniswapQuote.venueId,
            quoteId: uniswapQuote.quoteId,
            selectedAt: new Date().toISOString(),
            policyId: policy.policyId,
            policyVersion: policy.policyVersion,
            schemaVersion: '1.0.0'
          });
        setSelection(nextSelection);
        dispatch({ type: 'venue_selected', venueId: uniswapQuote.venueId });
      }
    } catch (cause) {
      setError(safeMessage(cause, text));
      dispatch({ type: 'quotes_resolved', quotes: [] });
    }
  };

  const checkPoolPermission = async () => {
    const policy = economicPolicy;
    if (
      policy === undefined ||
      wallet.address === null ||
      wallet.chainId !== supportedEconomicChainId
    ) {
      setError(
        text(
          'Connect a wallet on Robinhood Chain to check pool access.',
          '请连接 Robinhood Chain 上的钱包以检查流动性池访问权限。'
        )
      );
      return false;
    }

    if (!liveUniswapTrading) {
      setPoolPermissions([]);
      return true;
    }

    setPermissionChecking(true);
    setError(null);
    try {
      const tokens = [policy.tokenIn, policy.tokenOut].filter(
        (token, index, values) =>
          values.findIndex(
            (candidate) => candidate.toLowerCase() === token.toLowerCase()
          ) === index
      );
      const response = await uniswapPermissionClient.check({
        walletAddress: wallet.address,
        tokens,
        chainId: wallet.chainId
      });
      setPoolPermissions(response.results);
      const blocked = response.results.find(
        (result) => result.isPermissioned && !result.isAllowlisted
      );
      if (blocked) {
        setError(
          text(
            `${blocked.issuer} on-chain authorization is required before this wallet can use the permissioned pool.`,
            `此钱包必须先获得 ${blocked.issuer} 的链上授权，才能使用该权限控制型流动性池。`
          )
        );
        return false;
      }
      return true;
    } catch (cause) {
      setError(safeMessage(cause, text));
      return false;
    } finally {
      setPermissionChecking(false);
    }
  };

  const startQuoteFlow = async () => {
    const permissionGranted = await checkPoolPermission();
    if (!permissionGranted) return;
    const eligibleResult = await startEligibility();
    if (eligibleResult !== null) {
      await requestQuotes(eligibleResult);
    }
  };

  const checkObligations = async () => {
    const runtime = economicRuntime;
    const policy = runtime?.policy;
    if (
      runtime === undefined ||
      policy === undefined ||
      wallet.address === null ||
      quoteRequest === null ||
      quoteResult === null ||
      selection === null
    ) {
      return;
    }
    const selectedQuote = quoteResult.quotes.find(
      (quote) => quote.venueId === selection.venueId
    );
    if (selectedQuote?.status !== 'available') return;
    setError(null);
    try {
      const reference = await wallet.getBlockReference();
      const request = runtime.preflightSchemas.requestSchema.parse({
        actionId: randomBytes32(),
        wallet: wallet.address,
        chainId: supportedEconomicChainId,
        action: 'swap',
        assetId: quoteRequest.assetId,
        tokenIn: quoteRequest.tokenIn,
        exactInput: quoteRequest.exactInput,
        requestFingerprint: quoteResult.requestFingerprint,
        selectionId: selection.selectionId,
        venueId: selection.venueId,
        quoteId: selection.quoteId,
        slippageBps: quoteRequest.slippageBps,
        minimumOutput: selectedQuote.minimumOutput,
        deadline: quoteRequest.deadline,
        referenceBlockNumber: reference.blockNumber,
        referenceBlockHash: reference.blockHash,
        policyId: policy.policyId,
        policyVersion: policy.policyVersion,
        schemaVersion: '1.0.0'
      });
      const result = await runtime.preflightClient.preflight(request);
      if (result.status !== 'available') {
        if (result.reason === 'insufficient_balance') {
          const required = readableAmount(
            result.obligations[0]?.amount ?? request.exactInput,
            inputTokenDecimals,
            'USDG',
            8,
            text
          );
          const available =
            result.observations[0] === undefined
              ? null
              : readableAmount(
                  result.observations[0].spendableBalance,
                  inputTokenDecimals,
                  'USDG',
                  8,
                  text
                );
          throw new Error(
            available === null
              ? text(
                  `This trade requires ${required.compactLabel}, but the wallet does not have enough USDG. Reduce the amount and get a fresh quote.`,
                  `此交易需要 ${required.compactLabel}，但钱包中的 USDG 不足。请减少金额并重新获取报价。`
                )
              : text(
                  `This trade requires ${required.compactLabel}, but the wallet has ${available.compactLabel} available. Reduce the amount and get a fresh quote.`,
                  `此交易需要 ${required.compactLabel}，但钱包当前只有 ${available.compactLabel} 可用。请减少金额并重新获取报价。`
                )
          );
        }
        throw new Error(
          text(
            'DINO could not read the wallet’s current USDG balance. Try the obligation check again.',
            'DINO 无法读取钱包当前的 USDG 余额。请重新核查支付要求。'
          )
        );
      }
      setPreflightRequest(request);
      setPreflightResult(result);
      dispatch({
        type: 'preflight_resolved',
        preflight: { status: 'available' }
      });
    } catch (cause) {
      setError(safeMessage(cause, text));
    }
  };

  const prepareTransaction = async () => {
    const runtime = economicRuntime;
    if (
      runtime === undefined ||
      quoteRequest === null ||
      quoteResult === null ||
      selection === null ||
      preflightRequest === null ||
      preflightResult === null
    ) {
      return;
    }
    setError(null);
    try {
      const prepared = await runtime
        .planClientForVenue(selection.venueId)
        .prepareTransaction({
          quoteRequest,
          quoteResult,
          selection,
          preflightRequest,
          preflightResult
        });
      setPlan(prepared);
      setActiveStepIndex(0);
      dispatch({
        type: 'plan_prepared',
        plan: {
          planId: prepared.planId,
          steps: prepared.steps.map((step) => step.stepId)
        }
      });
    } catch (cause) {
      setError(safeMessage(cause, text));
    }
  };

  const buildNetworkFeeForStep = async (stepIndex: number) => {
    const runtime = economicRuntime;
    const policy = runtime?.policy;
    if (
      runtime === undefined ||
      policy === undefined ||
      wallet.address === null ||
      quoteRequest === null ||
      quoteResult === null ||
      selection === null ||
      preflightRequest === null ||
      preflightResult === null ||
      plan === null
    ) {
      throw new Error(
        text(
          'The transaction plan is no longer available.',
          '此交易方案已失效。'
        )
      );
    }
    const step = plan.steps[stepIndex];
    if (step === undefined) {
      throw new Error(
        text(
          'The next transaction step is unavailable.',
          '下一交易步骤不可用。'
        )
      );
    }
    const allowanceObservation =
      runtime.schemas.allowanceObservationSchema.parse({
        ...plan.allowanceReference,
        policyId: policy.policyId,
        policyVersion: policy.policyVersion,
        schemaVersion: '1.0.0'
      });
    const context = {
      quoteRequest,
      quoteResult,
      selection,
      preflightRequest,
      preflightResult,
      allowanceObservation,
      plan,
      stepId: step.stepId
    };
    const codec = runtime.calldataCodec(selection.venueId);
    const exactContext = { ...context, calldataCodec: codec };
    const request = canonicalTransaction(
      runtime.preflightSchemas.walletRequestForPlanStep(exactContext)
    );
    const [gasEstimate, fee, nativeBalance] = await Promise.all([
      wallet.estimateGas(request),
      wallet.getFeeInputs(),
      wallet.getBalance(wallet.address)
    ]);
    const estimatedAt = new Date().toISOString();
    const expiresAt = new Date(
      Math.min(
        Date.parse(plan.expiresAt),
        Date.parse(addSeconds(estimatedAt, policy.gasFreshnessSeconds))
      )
    ).toISOString();
    const evidence = buildNetworkFeePreflight({
      schema:
        runtime.preflightSchemas.gasPreflightForPlanStepSchema(exactContext),
      planId: plan.planId,
      stepId: step.stepId,
      walletRequest: request,
      account: wallet.address,
      chainId: supportedEconomicChainId,
      blockNumber: fee.blockNumber,
      blockHash: fee.blockHash,
      gasEstimate,
      baseFeePerGas: fee.baseFeePerGas,
      maxPriorityFeePerGas: fee.maxPriorityFeePerGas,
      nativeBalance,
      policyId: policy.policyId,
      policyVersion: policy.policyVersion,
      estimatedAt,
      expiresAt
    });
    if (evidence.status !== 'ready') {
      throw new Error(
        text(
          'Native-token balance cannot cover the estimated fee.',
          '原生代币余额不足以支付预估网络费用。'
        )
      );
    }
    return { evidence, request };
  };

  const estimateNetworkFee = async () => {
    setError(null);
    try {
      const { evidence, request } =
        await buildNetworkFeeForStep(activeStepIndex);
      setWalletRequest(request);
      setGas(evidence);
      dispatch({ type: 'gas_resolved', gas: { status: 'ready' } });
    } catch (cause) {
      setError(safeMessage(cause, text));
    }
  };

  const submitTransaction = async () => {
    if (walletRequest === null) return;
    dispatch({ type: 'wallet_prompted' });
    setError(null);
    try {
      const transactionHash = await wallet.sendTransaction(walletRequest);
      dispatch({ type: 'transaction_submitted', transactionHash });
      const observed = await waitForFinalReceipt(transactionHash);
      setReceipt(observed);
      setReceiptStepIndex(activeStepIndex);
      void inputTokenBalance.refetch();
      dispatch({
        type: 'receipt_resolved',
        status:
          observed.status === 'pending' ? 'pending_finality' : observed.status
      });
      const nextStepIndex = activeStepIndex + 1;
      if (
        observed.status === 'final' &&
        plan !== null &&
        nextStepIndex < plan.steps.length
      ) {
        setActiveStepIndex(nextStepIndex);
        setGas(null);
        setWalletRequest(null);
        dispatch({ type: 'next_step_ready' });
        setPreparingNextStep(true);
        try {
          const { evidence, request } =
            await buildNetworkFeeForStep(nextStepIndex);
          setWalletRequest(request);
          setGas(evidence);
          dispatch({ type: 'gas_resolved', gas: { status: 'ready' } });
        } catch (cause) {
          setError(
            text(
              `Token approval finalized. ${safeMessage(cause, text)} Select “Estimate swap network fee” to try again.`,
              `代币授权已最终确认。${safeMessage(cause, text)} 请选择“预估兑换网络费用”重试。`
            )
          );
        } finally {
          setPreparingNextStep(false);
        }
      }
    } catch (cause) {
      const message = safeMessage(cause, text);
      setError(message);
      dispatch({
        type:
          message ===
          text('Transaction submission was declined.', '用户拒绝了交易提交。')
            ? 'wallet_rejected'
            : 'submission_unknown'
      });
    }
  };

  const primary = (() => {
    if (flow.phase === 'asset_ready') {
      return {
        label: text('Get on-chain quote', '获取链上报价'),
        action: startQuoteFlow
      };
    }
    if (flow.phase === 'eligible') {
      return {
        label: text('Get on-chain quote', '获取链上报价'),
        action: requestQuotes
      };
    }
    if (flow.phase === 'venue_selected') {
      return {
        label: text('Check exact obligation', '核查精确支付金额'),
        action: checkObligations
      };
    }
    if (flow.phase === 'preflight_ready') {
      return {
        label: text('Prepare transaction', '准备交易'),
        action: prepareTransaction
      };
    }
    if (flow.phase === 'plan_prepared') {
      return {
        label:
          activeStepIndex > 0
            ? text('Estimate swap network fee', '预估兑换网络费用')
            : text('Estimate network fee', '预估网络费用'),
        action: estimateNetworkFee
      };
    }
    if (flow.phase === 'review') {
      return {
        label: text('I reviewed this transaction', '我已核对此交易'),
        action: () => dispatch({ type: 'review_confirmed' })
      };
    }
    if (flow.phase === 'ready_to_send') {
      return {
        label: text('Send in wallet', '在钱包中发送'),
        action: submitTransaction
      };
    }
    return null;
  })();

  const fallbackLabel =
    flow.phase === 'disconnected'
      ? text('Trading unavailable', '暂无法交易')
      : flow.phase === 'connected_wrong_chain'
        ? text('Switch network in your wallet', '请在钱包中切换网络')
        : permissionChecking
          ? text('Checking pool permissions', '正在检查流动性池权限')
          : flow.phase === 'eligibility_pending'
            ? text('Checking market availability', '正在检查市场可用性')
            : flow.phase === 'quotes_pending'
              ? text('Loading on-chain quote', '正在加载链上报价')
              : flow.phase === 'quotes_ready'
                ? text('on-chain quote ready', '链上报价已就绪')
                : flow.phase === 'wallet_prompted'
                  ? text('Confirm in wallet', '请在钱包中确认')
                  : flow.phase === 'final'
                    ? text('Transaction final', '交易已最终确认')
                    : flow.phase === 'submitted' ||
                        flow.phase === 'pending_finality'
                      ? text('Waiting for finality', '正在等待最终确认')
                      : text('Enter trade details', '输入交易详情');
  const primaryDisabled =
    primary === null ||
    busy ||
    selectedMarketAsset?.uniswapEligible !== true ||
    (flow.phase === 'asset_ready' && !amountValid) ||
    (flow.phase === 'eligible' && !quoteParametersValid);
  const tradeStep = tradeProgressIndex(
    flow.phase,
    activeStepIndex,
    plan?.steps.length ?? 1
  );
  const tradeButtonLabel =
    flow.phase === 'final'
      ? text('View completed trade', '查看已完成的交易')
      : tradeStep > 0
        ? text('Resume guided trade', '继续引导式交易')
        : text('Start guided trade', '开始引导式交易');
  const blockedPermission = poolPermissions?.find(
    (
      result
    ): result is Extract<
      UniswapPermissionResult,
      { isPermissioned: true; isAllowlisted: false }
    > => result.isPermissioned && !result.isAllowlisted
  );
  const permissionLabel = permissionChecking
    ? text('Checking wallet', '正在检查钱包')
    : blockedPermission
      ? text('Wallet access required', '需要钱包访问权限')
      : poolPermissions?.some((result) => result.isPermissioned)
        ? text('Wallet access granted', '钱包已获链上访问权限')
        : poolPermissions
          ? text('Standard Uniswap v3', '标准 Uniswap v3')
          : text('Checked before quote', '报价前检查');

  return (
    <div className="grid grid-cols-12 items-start gap-4 lg:gap-5">
      <section className="col-span-12 lg:col-span-7">
        <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="flex flex-col gap-3 border-b border-[var(--dash-border-2)] px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <h3 className="text-sm font-semibold text-white">
                {text('Stock token market', '股票代币市场')}
              </h3>
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--dash-t2)]">
                {market.data?.total ?? marketRows.length}
              </span>
            </div>
            <label className="flex h-9 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 transition focus-within:border-[var(--dash-border)] sm:w-72">
              <Search className="h-3.5 w-3.5 text-white/40" />
              <span className="sr-only">
                {text('Search stock tokens', '搜索股票代币')}
              </span>
              <input
                aria-label={text('Search stock tokens', '搜索股票代币')}
                className="min-w-0 flex-1 bg-transparent text-[13px] text-white outline-none placeholder:text-[var(--dash-t3)]"
                onChange={(event) => setMarketQuery(event.target.value)}
                placeholder={text(
                  'Search company, symbol, or contract',
                  '搜索公司、代码或合约地址'
                )}
                type="search"
                value={marketQuery}
              />
            </label>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_128px] gap-4 border-b border-[var(--dash-border-2)] px-4 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--dash-t3)]">
            <span>{text('Token', '代币')}</span>
            <span className="text-right">{text('Session', '交易时段')}</span>
          </div>

          <div className="max-h-[560px] divide-y divide-[var(--dash-border-2)] overflow-y-auto">
            {filteredMarketRows.map((asset) => {
              const selected = selectedMarketAsset?.assetId === asset.assetId;
              return (
                <button
                  aria-label={text(
                    `Select ${asset.symbol}`,
                    `选择 ${asset.symbol}`
                  )}
                  aria-pressed={selected}
                  className={`relative grid w-full grid-cols-[minmax(0,1fr)_128px] items-center gap-4 px-4 py-2.5 text-left transition-colors ${
                    selected
                      ? 'bg-[var(--dash-accent-bg)] before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-[var(--dash-accent)]'
                      : 'hover:bg-[var(--dash-hover)]'
                  }`}
                  key={asset.assetId}
                  onClick={() => selectMarketAsset(asset)}
                  type="button"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#ffffff] p-1">
                      <img
                        alt={text(
                          `${companyName(asset.name)} logo`,
                          `${companyName(asset.name)} 标志`
                        )}
                        className="h-full w-full object-contain"
                        onError={(event) => {
                          event.currentTarget.src = '/images/dino-logo.png';
                        }}
                        src={asset.logoUrl}
                      />
                    </span>
                    <span className="min-w-0">
                      <strong className="block truncate text-[13px] font-medium text-white">
                        {companyName(asset.name)}
                      </strong>
                      <span className="mt-0.5 block truncate font-mono text-[10px] text-white/40">
                        {asset.symbol} · {shortContract(asset.contractAddress)}
                      </span>
                    </span>
                  </span>
                  <span className="text-right">
                    <span className="block text-[12px] text-white/70">
                      {asset.sessionLabel}
                    </span>
                    <span className="mt-0.5 block font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t3)]">
                      {asset.officialFeed
                        ? `RH ${localizedStatus(asset.status, text)}`
                        : localizedStatus(asset.status, text)}
                    </span>
                  </span>
                </button>
              );
            })}
            {market.isPending && marketRows.length === 0 ? (
              <MarketState>
                {text(
                  'Loading Robinhood’s live token feed…',
                  '正在加载 Robinhood 实时代币数据…'
                )}
              </MarketState>
            ) : null}
            {market.isError && marketRows.length === 0 ? (
              <MarketState>
                {text(
                  'Robinhood’s live token feed is currently unavailable.',
                  'Robinhood 实时代币数据暂不可用。'
                )}
              </MarketState>
            ) : null}
            {!market.isPending &&
            filteredMarketRows.length === 0 &&
            marketRows.length > 0 ? (
              <MarketState>
                {text(
                  'No stock token matches this search.',
                  '未找到符合搜索条件的股票代币。'
                )}
              </MarketState>
            ) : null}
          </div>
        </div>
      </section>

      <aside className="col-span-12 lg:col-span-5 lg:sticky lg:top-24">
        <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="p-5 lg:p-6">
            {selectedMarketAsset ? (
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[#ffffff] p-2">
                  <img
                    alt={text(
                      `${companyName(selectedMarketAsset.name)} logo`,
                      `${companyName(selectedMarketAsset.name)} 标志`
                    )}
                    className="h-full w-full object-contain"
                    onError={(event) => {
                      event.currentTarget.src = '/images/dino-logo.png';
                    }}
                    src={selectedMarketAsset.logoUrl}
                  />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[9px] uppercase tracking-[0.18em] text-white/40">
                    {text('Guided token purchase', '引导式代币购买')}
                  </div>
                  <h3 className="mb-0 mt-1 truncate text-lg font-semibold tracking-tight text-white">
                    {text('Buy', '购买')} {selectedMarketAsset.symbol}
                  </h3>
                  <p className="mb-0 mt-2 text-xs leading-5 text-[var(--dash-t2)]">
                    {text(
                      'Complete each check in a focused window. Your progress stays here if you close it.',
                      '请在此窗口中逐项完成检查。关闭窗口后，进度仍会保留。'
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <h3 className="m-0 text-lg font-semibold tracking-tight text-white">
                {text('Choose a stock token', '选择股票代币')}
              </h3>
            )}

            <div className="mt-5 flex items-center justify-between gap-3 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3">
              <span className="text-xs font-medium text-[var(--dash-t2)]">
                {text('Current progress', '当前进度')}
              </span>
              <strong className="font-mono text-[10px] uppercase tracking-wider text-white">
                {text(
                  `Step ${tradeStep + 1} of 5`,
                  `第 ${tradeStep + 1} 步，共 5 步`
                )}
              </strong>
            </div>

            <button
              className="mt-4 h-11 w-full rounded-md bg-[#ccff00] text-xs font-semibold tracking-wide text-[#0a0a0a] transition hover:bg-[#d6ff33] disabled:cursor-not-allowed disabled:bg-[var(--dash-hover)] disabled:text-white/40"
              disabled={selectedMarketAsset?.uniswapEligible !== true}
              onClick={() => setTradeDialogOpen(true)}
              type="button"
            >
              {selectedMarketAsset?.uniswapEligible
                ? tradeButtonLabel
                : (selectedMarketAsset?.unavailableLabel ??
                  text(
                    'No approved liquidity pool',
                    '暂无允许列表中的流动性池'
                  ))}
            </button>
          </div>
        </div>

        <div className="mt-4 border border-[var(--dash-border)] bg-[var(--dash-panel)] p-5 backdrop-blur-md">
          <div className="flex items-start gap-3">
            <LockKeyhole className="mt-0.5 h-5 w-5 shrink-0 text-[#ccff00]" />
            <div>
              <h3 className="m-0 text-sm font-semibold text-white">
                {text('Permissioned Pools', '权限控制型流动性池')}
              </h3>
              <p className="mb-0 mt-2 text-xs leading-5 text-[var(--dash-t2)]">
                {text(
                  'Wallet access is checked before every quote. When an issuer launches a compatible Uniswap v4 pool, authorized wallets can swap or provide liquidity and receive their proportional share of pool fees.',
                  '每次报价前都会检查钱包访问权限。发行方上线兼容的 Uniswap v4 流动性池后，已获授权的钱包可进行兑换或提供流动性，并按其流动性份额获得相应的手续费。'
                )}
              </p>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 border-t border-[var(--dash-border-2)] pt-3">
            <span className="font-mono text-[10px] uppercase tracking-wider text-[var(--dash-t3)]">
              {text('Selected route', '所选路径')}
            </span>
            <strong className="text-right text-xs font-medium text-white">
              {permissionLabel}
            </strong>
          </div>
        </div>

        <Dialog onOpenChange={setTradeDialogOpen} open={tradeDialogOpen}>
          <DialogContent className="!flex h-[calc(100dvh-1.5rem)] max-h-[52rem] w-[calc(100vw-1.5rem)] !max-w-3xl flex-col gap-0 overflow-hidden rounded-[24px] border border-[#0a0a0a]/12 bg-white/60 p-0 text-[#0a0a0a] shadow-[0_1px_0_rgba(255,255,255,0.6)_inset,0_28px_90px_rgba(0,0,0,0.32)] backdrop-blur-xl [&>button]:right-5 [&>button]:top-5 [&>button]:z-20 [&>button]:rounded-full [&>button]:border [&>button]:border-[#0a0a0a]/15 [&>button]:bg-white/80 [&>button]:p-2 [&>button]:opacity-100 [&>button]:hover:bg-[#ccff00]">
            <div className="shrink-0 border-b border-[#0a0a0a]/12 bg-white/35 px-5 pb-4 pt-5 pr-16 sm:px-7 sm:pb-5 sm:pt-6 sm:pr-16">
              <div className="font-mono text-[9px] uppercase tracking-[0.25em] text-[#0a0a0a]/45">
                {text(
                  'Guided purchase · progress saved',
                  '引导式购买 · 进度已保存'
                )}
              </div>
              <DialogTitle className="mb-0 mt-1 text-xl font-bold uppercase tracking-tight text-[#0a0a0a] sm:text-2xl">
                {text('Buy', '购买')}{' '}
                {selectedMarketAsset?.symbol ?? text('stock token', '股票代币')}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {text(
                  'Review the amount, quote, safety checks, exact wallet request, and final receipt for this non-custodial trade.',
                  '审核这笔非托管交易的金额、报价、安全检查、精确钱包请求和最终交易凭证。'
                )}
              </DialogDescription>
              <TradeProgress currentStep={tradeStep} />
            </div>

            <div
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#f5f3ee]/55 p-3 sm:p-5"
              data-testid="trade-dialog-scroll-region"
            >
              <Card className="!h-auto !overflow-visible !p-0" delay={0.08}>
                <div className="border-b border-[#0a0a0a]/12 p-5 lg:p-6">
                  {selectedMarketAsset ? (
                    <>
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#0a0a0a]/12 bg-[#ffffff] p-2">
                            <img
                              alt={text(
                                `${companyName(selectedMarketAsset.name)} logo`,
                                `${companyName(selectedMarketAsset.name)} 标志`
                              )}
                              className="h-full w-full object-contain"
                              onError={(event) => {
                                event.currentTarget.src =
                                  '/images/dino-logo.png';
                              }}
                              src={selectedMarketAsset.logoUrl}
                            />
                          </span>
                          <div className="min-w-0">
                            <strong className="block truncate text-base text-[#0a0a0a]">
                              {companyName(selectedMarketAsset.name)}
                            </strong>
                            <span className="mt-1 block font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
                              {selectedMarketAsset.symbol} ·{' '}
                              {text('Stock Token', '股票代币')}
                            </span>
                          </div>
                        </div>
                        <span className="rounded-full border border-[#0a0a0a]/15 px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-[#0a0a0a]/55">
                          Robinhood
                        </span>
                      </div>
                      <h3 className="mb-0 mt-5 text-xl font-bold uppercase tracking-tight text-[#0a0a0a]">
                        {text('Swap USDG for', '使用 USDG 兑换')}{' '}
                        {selectedMarketAsset.symbol}
                      </h3>
                      <p className="mb-0 mt-2 text-xs leading-5 text-[#0a0a0a]/60">
                        {text(
                          'Your wallet reviews and broadcasts every transaction.',
                          '每笔交易均由您的钱包核对并广播。'
                        )}
                      </p>
                    </>
                  ) : (
                    <h3 className="m-0 text-xl font-bold uppercase tracking-tight text-[#0a0a0a]">
                      {text('Choose a stock token', '选择股票代币')}
                    </h3>
                  )}
                </div>

                <div className="grid gap-4 p-5 lg:p-6">
                  {selectedMarketAsset &&
                  !selectedMarketAsset.uniswapEligible ? (
                    <div className="flex items-start gap-3 rounded-xl border border-[#0a0a0a]/12 bg-white/55 px-4 py-3">
                      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#0a0a0a]/60" />
                      <div>
                        <strong className="block text-xs text-[#0a0a0a]">
                          {selectedMarketAsset.unavailableLabel ??
                            text(
                              'No approved liquidity pool',
                              '暂无允许列表中的流动性池'
                            )}
                        </strong>
                        <span className="mt-1 block text-xs leading-5 text-[#0a0a0a]/55">
                          {text(
                            'This token is visible from Robinhood’s feed but cannot be swapped through DINO yet.',
                            '此代币已出现在 Robinhood 数据中，但目前还不能通过 DINO 兑换。'
                          )}
                        </span>
                      </div>
                    </div>
                  ) : null}

                  <div className="rounded-2xl border border-[#0a0a0a]/15 bg-white/60 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#0a0a0a]/50"
                        htmlFor="trade-amount"
                      >
                        {text('You pay', '您支付')}
                      </label>
                      <div className="flex items-center gap-2">
                        <span
                          className="font-mono text-[10px] text-[#0a0a0a]/55"
                          title={inputTokenBalanceAmount?.exactLabel}
                        >
                          {wallet.address === null
                            ? text(
                                'Connect wallet to see balance',
                                '连接钱包以查看余额'
                              )
                            : wallet.chainId !== supportedEconomicChainId
                              ? text(
                                  'Switch network to see balance',
                                  '切换网络以查看余额'
                                )
                              : inputTokenBalance.isPending
                                ? text('Balance: checking…', '余额：正在查询…')
                                : inputTokenBalanceAmount
                                  ? text(
                                      `Balance: ${inputTokenBalanceAmount.compactLabel}`,
                                      `余额：${inputTokenBalanceAmount.compactLabel}`
                                    )
                                  : text('Balance unavailable', '无法获取余额')}
                        </span>
                        <button
                          aria-label={text(
                            'Use maximum USDG balance',
                            '使用可用的最大 USDG 余额'
                          )}
                          className="rounded-full border border-[#0a0a0a]/15 px-2 py-1 font-mono text-[9px] font-bold uppercase tracking-wider transition hover:border-[#0a0a0a] hover:bg-[#ccff00]/35 disabled:cursor-not-allowed disabled:opacity-35"
                          disabled={
                            inputTokenBalance.data === undefined ||
                            inputTokenBalance.data === '0' ||
                            economicRuntime === undefined
                          }
                          onClick={() => {
                            if (
                              inputTokenBalance.data === undefined ||
                              economicRuntime === undefined
                            ) {
                              return;
                            }
                            const exactInput =
                              BigInt(inputTokenBalance.data) >
                              BigInt(economicRuntime.policy.maximumInput)
                                ? economicRuntime.policy.maximumInput
                                : inputTokenBalance.data;
                            const displayAmount = atomicTokenAmountToDecimal(
                              exactInput,
                              economicRuntime.inputTokenDecimals
                            );
                            if (displayAmount !== null) {
                              updateAmount(displayAmount, exactInput);
                            }
                          }}
                          type="button"
                        >
                          {text('Max', '最大')}
                        </button>
                      </div>
                    </div>
                    <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
                      <input
                        className="min-w-0 bg-transparent text-2xl font-bold outline-none placeholder:text-[#0a0a0a]/25"
                        disabled={
                          selectedMarketAsset?.uniswapEligible !== true ||
                          !wallet.address ||
                          wallet.chainId !== supportedEconomicChainId
                        }
                        id="trade-amount"
                        inputMode="decimal"
                        onChange={(event) => {
                          updateAmount(
                            event.target.value,
                            economicRuntime === undefined
                              ? ''
                              : (decimalTokenAmountToAtomic(
                                  event.target.value,
                                  economicRuntime.inputTokenDecimals
                                ) ?? '')
                          );
                        }}
                        placeholder={
                          selectedMarketAsset?.uniswapEligible !== true
                            ? text('Pool required', '需要流动性池')
                            : wallet.address
                              ? text('Amount in USDG', 'USDG 金额')
                              : text('Connect wallet first', '请先连接钱包')
                        }
                        value={amountInput}
                      />
                      <span className="rounded-full border border-[#0a0a0a]/20 px-3 py-2 text-center text-xs font-bold uppercase tracking-wider">
                        USDG
                      </span>
                    </div>
                  </div>

                  <div className="mx-auto -my-1 flex h-10 w-10 items-center justify-center rounded-full border border-[#0a0a0a]/20 bg-white/80">
                    <ArrowDownUp className="h-4 w-4" />
                  </div>

                  <div className="rounded-2xl border border-[#0a0a0a]/15 bg-white/60 p-4">
                    <label
                      className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#0a0a0a]/50"
                      htmlFor="trade-asset"
                    >
                      {text('You receive', '您将收到')}
                    </label>
                    <Select
                      disabled={
                        selectedMarketAsset?.uniswapEligible !== true ||
                        !wallet.address ||
                        wallet.chainId !== supportedEconomicChainId ||
                        !assets.data
                      }
                      onValueChange={(assetId) => {
                        invalidateEligibility();
                        const asset = marketRows.find(
                          (candidate) => candidate.assetId === assetId
                        );
                        if (asset) setSelectedMarketAssetId(asset.assetId);
                        dispatch({ type: 'asset_selected', assetId });
                        setError(null);
                      }}
                      value={
                        selectedMarketAsset?.uniswapEligible
                          ? selectedMarketAsset.assetId
                          : undefined
                      }
                    >
                      <SelectTrigger
                        aria-label={text('You receive', '您将收到')}
                        className="mt-3 h-14 w-full rounded-xl border-[#0a0a0a]/18 bg-white/75 px-4 text-left text-[#0a0a0a] shadow-none transition hover:border-[#0a0a0a]/35 focus:ring-[#0a0a0a]/25 focus:ring-offset-0 disabled:bg-white/35 [&>svg]:h-5 [&>svg]:w-5 [&>svg]:text-[#0a0a0a]/60"
                        id="trade-asset"
                      >
                        <SelectValue
                          placeholder={
                            selectedMarketAsset?.uniswapEligible === false
                              ? text(
                                  'No approved liquidity pool',
                                  '暂无允许列表中的流动性池'
                                )
                              : text(
                                  'Choose a verified Stock Token',
                                  '选择已验证的股票代币'
                                )
                          }
                        >
                          {selectedMarketAsset?.uniswapEligible ? (
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="flex h-8 w-12 shrink-0 items-center justify-center rounded-lg border border-[#0a0a0a]/12 bg-[#ccff00]/25 font-mono text-[10px] font-bold uppercase">
                                {selectedMarketAsset.symbol.slice(0, 5)}
                              </span>
                              <span className="min-w-0">
                                <strong className="block truncate text-sm">
                                  {companyName(selectedMarketAsset.name)}
                                </strong>
                                <span className="mt-0.5 block truncate font-mono text-[9px] font-normal uppercase tracking-wider text-[#0a0a0a]/50">
                                  {selectedMarketAsset.symbol} ·{' '}
                                  {text(
                                    'verified stock token',
                                    '已验证的股票代币'
                                  )}
                                </span>
                              </span>
                            </span>
                          ) : undefined}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent
                        className="z-[70] max-h-80 rounded-2xl border-[#0a0a0a]/18 bg-[#f4f1e8] p-1 text-[#0a0a0a] shadow-[0_20px_60px_rgba(0,0,0,0.28)]"
                        position="popper"
                      >
                        {assets.data?.items.map((asset) => (
                          <SelectItem
                            className="rounded-xl py-3 pl-9 pr-3 text-[#0a0a0a] data-[state=checked]:bg-[#ccff00]/25 data-[state=checked]:font-semibold focus:bg-white/80 focus:text-[#0a0a0a]"
                            key={asset.assetId}
                            value={asset.assetId}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <span className="flex h-8 w-10 shrink-0 items-center justify-center rounded-lg border border-[#0a0a0a]/12 bg-white/75 font-mono text-[10px] font-bold uppercase">
                                {asset.symbol.slice(0, 5)}
                              </span>
                              <span className="min-w-0">
                                <strong className="block truncate text-sm">
                                  {asset.symbol}
                                </strong>
                                <span className="mt-0.5 block truncate text-[11px] font-normal text-[#0a0a0a]/55">
                                  {companyName(asset.name)}
                                </span>
                              </span>
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {quoteResult?.quotes[0]?.status === 'available' ? (
                      <div className="mt-3 flex items-center justify-between gap-3 text-xs text-[#0a0a0a]/60">
                        <span>{text('Estimated output', '预计收到')}</span>
                        <TokenAmount
                          atomic={quoteResult.quotes[0].expectedOutput}
                          decimals={outputTokenDecimals}
                          symbol={outputTokenSymbol}
                        />
                      </div>
                    ) : null}
                  </div>

                  <div className="grid gap-3 xl:grid-cols-2">
                    <LabeledInput
                      helper={
                        /^\d+$/.test(slippage)
                          ? text(
                              `${slippage} bps = ${formatBasisPoints(slippage)}%. This is the maximum quote movement you accept.`,
                              `${slippage} 个基点 = ${formatBasisPoints(slippage)}%。这是您可接受的最大报价变动。`
                            )
                          : text(
                              'Controls how far the execution may move from the displayed quote.',
                              '控制实际成交价格最多可偏离当前显示报价多少。'
                            )
                      }
                      label={text('Slippage tolerance', '滑点容差')}
                      onChange={(value) => {
                        setSlippage(value);
                        clearAfterEligibility();
                        dispatch({ type: 'quote_parameters_changed' });
                        setError(null);
                      }}
                      placeholder="1–500"
                      value={slippage}
                    />
                    <LabeledInput
                      helper={text(
                        'The transaction must execute before this wallet-signed deadline.',
                        '交易必须在钱包签署的截止时间前执行。'
                      )}
                      label={text(
                        'Transaction deadline (minutes)',
                        '交易截止时间（分钟）'
                      )}
                      onChange={(value) => {
                        setDeadlineMinutes(value);
                        clearAfterEligibility();
                        dispatch({ type: 'quote_parameters_changed' });
                        setError(null);
                      }}
                      placeholder="1–30"
                      value={deadlineMinutes}
                    />
                  </div>

                  {quoteResult ? (
                    <div className="grid gap-3">
                      {quoteResult.quotes.map((quote) => (
                        <VenueOption
                          inputDecimals={inputTokenDecimals}
                          inputSymbol="USDG"
                          key={quote.venueId}
                          outputDecimals={outputTokenDecimals}
                          outputSymbol={outputTokenSymbol}
                          quote={quote}
                        />
                      ))}
                    </div>
                  ) : null}

                  {preflightResult?.status === 'available' ? (
                    <ObligationSummary
                      decimals={inputTokenDecimals}
                      preflight={preflightResult}
                      symbol="USDG"
                    />
                  ) : null}

                  {plan && gas?.status === 'ready' && walletRequest ? (
                    <TransactionReview
                      activeStepIndex={activeStepIndex}
                      gas={gas}
                      inputDecimals={inputTokenDecimals}
                      inputSymbol="USDG"
                      outputDecimals={outputTokenDecimals}
                      outputSymbol={outputTokenSymbol}
                      plan={plan}
                      request={walletRequest}
                    />
                  ) : null}

                  {receipt ? (
                    <div className="rounded-xl border border-[#0a0a0a]/15 bg-[#0a0a0a] px-4 py-4 text-[#f5f3ee]">
                      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#f5f3ee]/60">
                        {text(
                          `Completed transaction · Step ${receiptStepIndex + 1} of ${plan?.steps.length ?? 1}`,
                          `已完成的交易 · 第 ${receiptStepIndex + 1} 步，共 ${plan?.steps.length ?? 1} 步`
                        )}
                      </div>
                      <h3 className="mb-0 mt-2 text-lg font-bold capitalize">
                        {receiptStatusLabel(receipt.status, text)}
                        {plan?.steps[receiptStepIndex]?.kind === 'swap'
                          ? text(' · Swap', ' · 兑换')
                          : text(' · Token approval', ' · 代币授权')}
                      </h3>
                      <p className="mb-0 mt-1 text-xs leading-5 text-[#f5f3ee]/65">
                        {receipt.status === 'final' &&
                        receiptStepIndex + 1 < (plan?.steps.length ?? 1)
                          ? text(
                              'The spending approval finalized on-chain. DINO is preparing the actual swap for your review; MetaMask will require a second confirmation.',
                              '支出授权已在链上最终确认。DINO 正在准备实际兑换供您核对；MetaMask 将要求第二次确认。'
                            )
                          : text(
                              'DINO observed the submitted transaction on-chain. The wallet remained in control throughout.',
                              'DINO 已在链上观测到提交的交易。整个过程中，控制权始终在您的钱包中。'
                            )}
                      </p>
                      <a
                        className="mt-3 inline-flex font-mono text-[10px] text-[#4a6600] underline decoration-[#4a6600]/40 underline-offset-4"
                        href={`https://robinhoodchain.blockscout.com/tx/${receipt.transactionHash}`}
                        rel="noreferrer"
                        target="_blank"
                        title={receipt.transactionHash}
                      >
                        {text(
                          `View ${shortContract(receipt.transactionHash)} on explorer`,
                          `在区块浏览器中查看 ${shortContract(receipt.transactionHash)}`
                        )}
                      </a>
                    </div>
                  ) : null}

                  {error ? (
                    <p
                      className="m-0 rounded-xl border border-[#0a0a0a]/15 bg-white/60 px-4 py-3 text-xs leading-5 text-[#0a0a0a]/70"
                      role="alert"
                    >
                      {error}
                    </p>
                  ) : null}

                  {blockedPermission ? (
                    <a
                      className="text-xs font-semibold text-[#405600] underline decoration-[#405600]/40 underline-offset-4"
                      href={blockedPermission.kycUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {text(
                        `Request wallet access from ${blockedPermission.issuer}`,
                        `前往 ${blockedPermission.issuer} 申请钱包授权`
                      )}
                    </a>
                  ) : null}

                  <button
                    className="h-12 w-full rounded-full border border-[#0a0a0a] bg-[#0a0a0a] text-xs font-bold uppercase tracking-[0.18em] text-[#f5f3ee] transition hover:bg-[#222] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={primaryDisabled}
                    onClick={() => void primary?.action()}
                    type="button"
                  >
                    {preparingNextStep
                      ? text(
                          'Preparing swap for review',
                          '正在准备兑换供您核对'
                        )
                      : (primary?.label ?? fallbackLabel)}
                  </button>

                  <div className="grid gap-2 border-t border-[#0a0a0a]/10 pt-4">
                    <GateRow
                      Icon={Wallet}
                      label={text('Wallet connection', '钱包连接')}
                      value={
                        wallet.address
                          ? text('Connected', '已连接')
                          : text('Not connected', '未连接')
                      }
                    />
                    <GateRow
                      Icon={ShieldCheck}
                      label={text(
                        'Verified directory entries',
                        '已验证的目录条目'
                      )}
                      value={
                        assets.data
                          ? String(assets.data.items.length)
                          : assets.isError
                            ? text('Unavailable', '不可用')
                            : text('Checking', '正在检查')
                      }
                    />
                    <GateRow
                      Icon={LockKeyhole}
                      label={text(
                        'Uniswap pool permissions',
                        'Uniswap 流动性池权限'
                      )}
                      value={permissionLabel}
                    />
                    <GateRow
                      Icon={ShieldCheck}
                      label={text('Market availability', '市场可用性')}
                      value={
                        eligibility?.status === 'eligible'
                          ? text('Available', '可用')
                          : wallet.address
                            ? text('Required', '需要完成')
                            : text('Unavailable', '不可用')
                      }
                    />
                    <GateRow
                      Icon={Route}
                      label={text('DEX quote API', 'DEX 报价 API')}
                      value={
                        quoteResult
                          ? text('on-chain DEX', '链上 DEX')
                          : wallet.address
                            ? text('Required', '需要完成')
                            : text('Unavailable', '不可用')
                      }
                    />
                    <GateRow
                      Icon={ArrowDownUp}
                      label={text('Wallet transaction', '钱包交易')}
                      value={
                        (receipt
                          ? receiptStatusLabel(receipt.status, text)
                          : undefined) ??
                        (plan
                          ? text('Prepared', '已准备')
                          : wallet.address
                            ? text('Required', '需要完成')
                            : text('Unavailable', '不可用'))
                      }
                    />
                  </div>

                  <p className="mb-0 text-xs leading-5 text-[#0a0a0a]/55">
                    {text(
                      'DINO returns a bounded transaction for your wallet. It never holds funds, private keys, or wallet signatures.',
                      'DINO 向您的钱包返回一笔范围明确的交易。DINO 永远不会保管资金、私钥或钱包签名。'
                    )}
                  </p>
                  <div className="rounded-xl border border-[#0a0a0a]/12 bg-white/55 px-4 py-3 font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/60">
                    {text('Network:', '网络：')}{' '}
                    {wallet.chainId === supportedEconomicChainId
                      ? 'Robinhood Chain'
                      : wallet.chainId
                        ? text(
                            `Unsupported chain ${wallet.chainId}`,
                            `不支持的网络 ${wallet.chainId}`
                          )
                        : text('Connect wallet', '连接钱包')}
                  </div>
                </div>
              </Card>
            </div>
          </DialogContent>
        </Dialog>
      </aside>
    </div>
  );
}

function tradeProgressIndex(
  phase: EconomicFlowPhase,
  activeStepIndex: number,
  planStepCount: number
) {
  if (
    [
      'submitted',
      'pending_finality',
      'final',
      'failed',
      'replaced',
      'dropped_cancelled',
      'orphaned'
    ].includes(phase)
  ) {
    return activeStepIndex + 1 < planStepCount ? 3 : 4;
  }
  if (
    [
      'review',
      'ready_to_send',
      'wallet_prompted',
      'wallet_rejected',
      'submission_unknown'
    ].includes(phase)
  ) {
    return 3;
  }
  if (
    phase === 'plan_prepared' &&
    activeStepIndex > 0 &&
    activeStepIndex < planStepCount
  ) {
    return 3;
  }
  if (['venue_selected', 'preflight_ready', 'plan_prepared'].includes(phase)) {
    return 2;
  }
  if (
    [
      'eligible',
      'quotes_pending',
      'quotes_unavailable',
      'quotes_ready'
    ].includes(phase)
  ) {
    return 1;
  }
  return 0;
}

function TradeProgress({ currentStep }: { currentStep: number }) {
  const { text } = useI18n();
  const tradeSteps = [
    text('Amount', '金额'),
    text('Quote', '报价'),
    text('Checks', '检查'),
    text('Wallet', '钱包'),
    text('Receipt', '凭证')
  ];
  return (
    <ol
      aria-label={text('Trade progress', '交易进度')}
      className="mt-4 flex gap-2 overflow-x-auto pb-1"
    >
      {tradeSteps.map((step, index) => {
        const complete = index < currentStep;
        const active = index === currentStep;
        return (
          <li
            aria-current={active ? 'step' : undefined}
            className={`flex min-w-fit flex-1 items-center gap-2 rounded-full border px-3 py-2 ${
              active
                ? 'border-[#0a0a0a] bg-[#ccff00]/30 text-[#0a0a0a]'
                : complete
                  ? 'border-[#5d7800]/30 bg-[#ccff00]/15 text-[#435600]'
                  : 'border-[#0a0a0a]/10 bg-white/45 text-[#0a0a0a]/40'
            }`}
            key={step}
          >
            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[9px] font-bold ${
                active || complete
                  ? 'bg-[#0a0a0a] text-[#ccff00]'
                  : 'bg-[#0a0a0a]/8 text-[#0a0a0a]/45'
              }`}
            >
              {complete ? (
                <Check aria-hidden="true" className="h-3 w-3" />
              ) : (
                index + 1
              )}
            </span>
            <span className="font-mono text-[9px] font-bold uppercase tracking-wider">
              {step}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function MarketState({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-6 py-12 text-center text-sm text-[var(--dash-t3)]">
      {children}
    </div>
  );
}

function LabeledInput({
  helper,
  label,
  onChange,
  placeholder,
  value
}: {
  helper?: string;
  label: string;
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  return (
    <label className="rounded-xl border border-[#0a0a0a]/12 bg-white/55 px-4 py-3">
      <span className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/55">
        {label}
      </span>
      <input
        className="mt-2 block w-full bg-transparent text-sm font-bold outline-none placeholder:text-[#0a0a0a]/30"
        inputMode="numeric"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      {helper ? (
        <span className="mt-2 block text-[10px] leading-4 text-[#0a0a0a]/50">
          {helper}
        </span>
      ) : null}
    </label>
  );
}

function VenueOption({
  inputDecimals,
  inputSymbol,
  outputDecimals,
  outputSymbol,
  quote
}: {
  inputDecimals: number;
  inputSymbol: string;
  outputDecimals: number;
  outputSymbol: string;
  quote: TrackBQuoteResult['quotes'][number];
}) {
  const { date, number, text } = useI18n();
  const feePercent =
    quote.status === 'available' && BigInt(quote.exactInput) > 0n
      ? number(
          (Number(quote.venueFee.amount) / Number(quote.exactInput)) * 100,
          { maximumFractionDigits: 4 }
        )
      : null;
  return (
    <div className="rounded-xl border border-[#0a0a0a]/15 bg-white/60 p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/55">
          {text('on-chain DEX', '链上 DEX')}
        </span>
      </div>
      {quote.status === 'available' ? (
        <>
          <div className="mt-3">
            <div className="text-[10px] uppercase tracking-wider text-[#0a0a0a]/45">
              {text('Estimated amount received', '预计收到数量')}
            </div>
            <div className="mt-1 text-lg font-bold text-[#0a0a0a]">
              <TokenAmount
                atomic={quote.expectedOutput}
                decimals={outputDecimals}
                symbol={outputSymbol}
              />
            </div>
          </div>
          <dl className="mb-0 mt-4 grid gap-3 text-xs text-[#0a0a0a]/65 sm:grid-cols-3">
            <QuoteFact
              detail={text(
                'Your transaction will reject below this amount.',
                '如果实际收到数量低于此值，交易将失败。'
              )}
              label={text('Minimum received', '最少收到')}
              value={
                <TokenAmount
                  atomic={quote.minimumOutput}
                  decimals={outputDecimals}
                  symbol={outputSymbol}
                />
              }
            />
            <QuoteFact
              detail={
                feePercent === null
                  ? text(
                      'Charged by the selected pool.',
                      '由所选流动性池收取。'
                    )
                  : text(
                      `${feePercent}% of the input amount. DINO adds no protocol fee.`,
                      `输入金额的 ${feePercent}%。DINO 不收取协议费。`
                    )
              }
              label={text('Pool fee', '流动性池手续费')}
              value={
                <TokenAmount
                  atomic={quote.venueFee.amount}
                  decimals={inputDecimals}
                  symbol={inputSymbol}
                />
              }
            />
            <QuoteFact
              detail={text(
                'Request a new quote after this time.',
                '超过此时间后请重新获取报价。'
              )}
              label={text('Quote valid until', '报价有效期至')}
              value={date(quote.expiresAt, {
                hour: 'numeric',
                minute: '2-digit',
                second: '2-digit'
              })}
            />
          </dl>
        </>
      ) : (
        <p className="mb-0 mt-3 text-xs capitalize text-[#0a0a0a]/60">
          {localizedQuoteReason(quote.reason, text)}
        </p>
      )}
    </div>
  );
}

function QuoteFact({
  detail,
  label,
  value
}: {
  detail: string;
  label: string;
  value: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-[#0a0a0a]/8 bg-white/45 p-3">
      <dt className="font-mono text-[9px] uppercase tracking-wider text-[#0a0a0a]/45">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-1 font-semibold text-[#0a0a0a]">{value}</dd>
      <dd className="mb-0 ml-0 mt-1 text-[10px] leading-4 text-[#0a0a0a]/50">
        {detail}
      </dd>
    </div>
  );
}

function ObligationSummary({
  decimals,
  preflight,
  symbol
}: {
  decimals: number;
  preflight: Extract<TrackBActionPreflightResult, { status: 'available' }>;
  symbol: string;
}) {
  const { text } = useI18n();
  const obligation = preflight.obligations[0];
  const observation = preflight.observations[0];
  if (obligation === undefined || observation === undefined) return null;
  const required = readableAmount(obligation.amount, decimals, symbol, 8, text);
  const available = readableAmount(
    observation.spendableBalance,
    decimals,
    symbol,
    8,
    text
  );
  return (
    <div className="rounded-xl border border-[#0a0a0a]/12 bg-white/55 px-4 py-3">
      <div className="flex items-center gap-2 text-xs font-bold text-[#0a0a0a]">
        <CheckCircle2 className="h-4 w-4 text-emerald-700" />
        {text('Wallet can cover this trade', '钱包余额足以完成此交易')}
      </div>
      <div className="mt-2 grid gap-1 text-xs leading-5 text-[#0a0a0a]/65 sm:grid-cols-2">
        <span>
          {text('Required:', '所需金额：')}{' '}
          <strong>{required.compactLabel}</strong>
        </span>
        <span>
          {text('Available:', '可用金额：')}{' '}
          <strong>{available.compactLabel}</strong>
        </span>
      </div>
      <p className="mb-0 mt-2 text-[10px] leading-4 text-[#0a0a0a]/50">
        {text(
          `Read from your public wallet at block ${formatIntegerAmount(observation.blockNumber)}. This is a balance check, not a charge. DINO adds no protocol fee.`,
          `数据读取自区块 ${formatIntegerAmount(observation.blockNumber)} 时您钱包的公开链上余额。这只是余额检查，并不会扣款。DINO 不收取协议费。`
        )}
      </p>
    </div>
  );
}

function TokenAmount({
  atomic,
  decimals,
  significantFractionDigits = 8,
  symbol
}: {
  atomic: string;
  decimals: number;
  significantFractionDigits?: number;
  symbol: string;
}) {
  const { text } = useI18n();
  const amount = readableAmount(
    atomic,
    decimals,
    symbol,
    significantFractionDigits,
    text
  );
  return (
    <span className="font-semibold text-[#0a0a0a]" title={amount.exactLabel}>
      {amount.compactLabel}
    </span>
  );
}

function readableAmount(
  atomic: string,
  decimals: number,
  symbol: string,
  significantFractionDigits = 8,
  text?: Translate
) {
  const formatted = formatAtomicTokenAmount(
    atomic,
    decimals,
    significantFractionDigits
  );
  if (formatted === null) {
    const baseUnits = `${atomic} ${symbol} base units`;
    return {
      compactLabel: text
        ? text(baseUnits, `${atomic} ${symbol} 最小单位`)
        : baseUnits,
      exactLabel: text
        ? text(baseUnits, `${atomic} ${symbol} 最小单位`)
        : baseUnits
    };
  }
  return {
    compactLabel: `${formatted.compact} ${symbol}`,
    exactLabel: `${formatted.exact} ${symbol}`
  };
}

function formatBasisPoints(value: string) {
  const basisPoints = Number(value);
  if (!Number.isSafeInteger(basisPoints)) return value;
  return (basisPoints / 100)
    .toLocaleString('en-US', { maximumFractionDigits: 2 })
    .replace(/^-0$/, '0');
}

function receiptStatusLabel(
  status: ReceiptResponse['status'],
  text: Translate
) {
  const labels: Record<ReceiptResponse['status'], string> = {
    failed: text('Transaction failed', '交易失败'),
    final: text('Transaction finalized', '交易已最终确认'),
    orphaned: text('Receipt orphaned', '交易凭证因链重组失效'),
    pending: text('Confirmation pending', '等待确认')
  };
  return labels[status];
}

function TransactionReview({
  activeStepIndex,
  gas,
  inputDecimals,
  inputSymbol,
  outputDecimals,
  outputSymbol,
  plan,
  request
}: {
  activeStepIndex: number;
  gas: Extract<TrackBGasPreflight, { status: 'ready' }>;
  inputDecimals: number;
  inputSymbol: string;
  outputDecimals: number;
  outputSymbol: string;
  plan: TrackBTransactionPlan;
  request: CanonicalWalletTransaction;
}) {
  const { number, text } = useI18n();
  const step = plan.steps[activeStepIndex];
  if (step === undefined) return null;
  const exactInput = readableAmount(
    plan.exactInput,
    inputDecimals,
    inputSymbol,
    8,
    text
  );
  const minimumOutput = readableAmount(
    plan.minimumOutput,
    outputDecimals,
    outputSymbol,
    8,
    text
  );
  const maximumFee = readableAmount(gas.maxNativeCost, 18, 'ETH', 6, text);
  const nativeBalance = readableAmount(gas.nativeBalance, 18, 'ETH', 8, text);
  const feeCoverage =
    BigInt(gas.maxNativeCost) > 0n
      ? Number((BigInt(gas.nativeBalance) * 10n) / BigInt(gas.maxNativeCost)) /
        10
      : null;
  const isSwap = step.kind === 'swap';
  return (
    <div className="rounded-2xl border border-[#0a0a0a]/15 bg-white/60 p-4">
      <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#0a0a0a]/50">
        {text('Review before opening MetaMask', '打开 MetaMask 前请核对')}
      </div>
      <div className="mt-3 rounded-xl border border-[#0a0a0a]/10 bg-[#ccff00]/20 px-4 py-3 text-sm leading-6 text-[#0a0a0a]/75">
        <strong className="text-[#0a0a0a]">
          {isSwap
            ? text('What this transaction does: ', '此交易将执行：')
            : text('Permission requested: ', '请求的授权：')}
        </strong>
        {isSwap
          ? text(
              `Swaps exactly ${exactInput.compactLabel} for at least ${minimumOutput.compactLabel}. Tokens and any refund return to your wallet.`,
              `使用恰好 ${exactInput.compactLabel} 兑换至少 ${minimumOutput.compactLabel}。收到的代币及任何退款都会返回您的钱包。`
            )
          : text(
              `Allows the approved on-chain DEX router to spend exactly ${exactInput.compactLabel}. This step does not perform the swap.`,
              `允许已配置的链上 DEX 路由合约使用恰好 ${exactInput.compactLabel}。此步骤不会执行兑换。`
            )}
      </div>
      <div className="mt-4 grid gap-3 text-xs text-[#0a0a0a]/65">
        <ReviewRow
          detail={
            isSwap ? text('swap', '兑换') : text('token approval', '代币授权')
          }
          label={text('Step', '步骤')}
          value={text(
            `${activeStepIndex + 1} of ${plan.steps.length} · ${
              isSwap ? 'Swap' : 'Token approval'
            }`,
            `第 ${activeStepIndex + 1} 步，共 ${plan.steps.length} 步 · ${
              isSwap ? '兑换' : '代币授权'
            }`
          )}
        />
        <ReviewRow
          copyLabel={text('From address', '发送地址')}
          copyValue={request.from}
          detail={text(
            'The public account MetaMask will submit this transaction from.',
            'MetaMask 将从此公开账户提交交易。'
          )}
          label={text('From', '发送方')}
          mono
          value={text(
            `Your wallet · ${shortContract(request.from)}`,
            `您的钱包 · ${shortContract(request.from)}`
          )}
        />
        <ReviewRow
          copyLabel={text('Contract address', '合约地址')}
          copyValue={request.to}
          detail={
            isSwap
              ? text(
                  'The approved on-chain DEX router that receives the swap instructions.',
                  '接收兑换指令的已配置链上 DEX 路由合约。'
                )
              : text(
                  `The ${inputSymbol} token contract that receives this approval.`,
                  `接收此授权的 ${inputSymbol} 代币合约。`
                )
          }
          label={text('Contract', '合约')}
          mono
          value={`${
            isSwap
              ? text(
                  'Approved on-chain DEX router',
                  '已配置的链上 DEX 路由合约'
                )
              : text(`${inputSymbol} token`, `${inputSymbol} 代币`)
          } · ${shortContract(request.to)}`}
        />
        <ReviewRow
          detail={text(
            'No native ETH is transferred. ETH is used only for gas.',
            '不会转移原生 ETH。ETH 仅用于支付 Gas。'
          )}
          label={text('Native value', '原生代币转账金额')}
          value="0 ETH"
        />
        <ReviewRow
          detail={plan.venueId}
          label={text('Venue', '交易场所')}
          value={text('on-chain DEX', '链上 DEX')}
        />
        <ReviewRow
          detail={text(
            `Exact atomic amount: ${plan.exactInput}`,
            `精确最小单位数量：${plan.exactInput}`
          )}
          label={text('You spend', '您将支付')}
          value={exactInput.compactLabel}
        />
        <ReviewRow
          detail={text(
            `Exact floor: ${minimumOutput.exactLabel}`,
            `精确最低数量：${minimumOutput.exactLabel}`
          )}
          label={text('You receive at least', '您至少收到')}
          value={minimumOutput.compactLabel}
        />
        <ReviewRow
          copyLabel={text('Recipient address', '接收地址')}
          copyValue={plan.recipient}
          detail={text(
            'The public account that receives the output tokens.',
            '接收输出代币的公开账户。'
          )}
          label={text('Recipient', '接收方')}
          mono
          value={text(
            `Your wallet · ${shortContract(plan.recipient)}`,
            `您的钱包 · ${shortContract(plan.recipient)}`
          )}
        />
        <ReviewRow
          detail={step.calldataHash}
          label={text('Transaction fingerprint', '交易指纹')}
          mono
          value={shortContract(step.calldataHash)}
        />
        <ReviewRow
          detail={text(
            'A simulation-based estimate of computation required.',
            '基于模拟计算得出的运算量估计。'
          )}
          label={text('Estimated gas', '预估 Gas')}
          value={text(
            `${formatIntegerAmount(gas.gasEstimate)} gas units`,
            `${formatIntegerAmount(gas.gasEstimate)} Gas 单位`
          )}
        />
        <ReviewRow
          detail={text(
            'A conservative ceiling. MetaMask determines the final network fee.',
            '保守估算的费用上限。最终网络费用由 MetaMask 确定。'
          )}
          label={text('Maximum network fee', '最高网络费用')}
          value={maximumFee.compactLabel}
        />
        <ReviewRow
          detail={
            feeCoverage === null
              ? text('Connected wallet gas balance.', '已连接钱包的 Gas 余额。')
              : text(
                  `Covers about ${number(feeCoverage, {
                    maximumFractionDigits: 1
                  })}× this maximum estimate.`,
                  `约可支付此最高估算费用的 ${number(feeCoverage, {
                    maximumFractionDigits: 1
                  })} 倍。`
                )
          }
          label={text('Gas balance', 'Gas 余额')}
          value={nativeBalance.compactLabel}
        />
      </div>
      <p className="mb-0 mt-3 text-xs leading-5 text-[#0a0a0a]/55">
        {text(
          'DINO sends the reviewed contract, calldata, recipient, and zero native value to MetaMask without adding a nonce or fee. MetaMask controls the final network fee and submission.',
          'DINO 会将已核对的合约、调用数据、接收方和零原生代币转账金额发送给 MetaMask，不会添加 nonce 或费用字段。最终网络费用及交易提交均由 MetaMask 控制。'
        )}
      </p>
    </div>
  );
}

function ReviewRow({
  copyLabel,
  copyValue,
  detail,
  label,
  mono = false,
  value
}: {
  copyLabel?: string;
  copyValue?: string;
  detail?: string;
  label: string;
  mono?: boolean;
  value: string;
}) {
  return (
    <div className="grid gap-1 border-b border-[#0a0a0a]/8 pb-3 last:border-0 last:pb-0 sm:grid-cols-[10rem_1fr]">
      <strong className="text-[#0a0a0a]">{label}</strong>
      <div>
        {copyValue && copyLabel ? (
          <CopyableReviewValue
            copyLabel={copyLabel}
            copyValue={copyValue}
            mono={mono}
            value={value}
          />
        ) : (
          <div
            className={`break-words font-semibold text-[#0a0a0a] ${
              mono ? 'font-mono text-[11px]' : ''
            }`}
          >
            {value}
          </div>
        )}
        {detail ? (
          <div className="mt-1 text-[10px] leading-4 text-[#0a0a0a]/50">
            {detail}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function CopyableReviewValue({
  copyLabel,
  copyValue,
  mono,
  value
}: {
  copyLabel: string;
  copyValue: string;
  mono: boolean;
  value: string;
}) {
  const { text } = useI18n();
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle'
  );

  async function copyToClipboard() {
    try {
      await navigator.clipboard.writeText(copyValue);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  }

  return (
    <button
      aria-label={text(`Copy ${copyLabel}`, `复制${copyLabel}`)}
      className="group flex w-full max-w-xl items-center justify-between gap-3 rounded-lg border border-[#0a0a0a]/12 bg-white/70 px-3 py-2 text-left transition hover:border-[#0a0a0a]/30 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a0a0a]"
      onClick={() => void copyToClipboard()}
      title={text(`Copy full ${copyLabel}`, `复制完整${copyLabel}`)}
      type="button"
    >
      <span
        className={`min-w-0 break-words font-semibold text-[#0a0a0a] ${
          mono ? 'font-mono text-[11px]' : ''
        }`}
      >
        {value}
      </span>
      <span
        aria-live="polite"
        className="flex shrink-0 items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-[#0a0a0a]/55"
      >
        {copyState === 'copied' ? (
          <>
            <Check aria-hidden="true" className="h-3.5 w-3.5" />
            {text('Copied', '已复制')}
          </>
        ) : (
          <>
            <Copy aria-hidden="true" className="h-3.5 w-3.5" />
            {copyState === 'failed'
              ? text('Copy failed', '复制失败')
              : text('Copy', '复制')}
          </>
        )}
      </span>
    </button>
  );
}

function GateRow({
  Icon,
  label,
  value
}: {
  Icon: typeof Wallet;
  label: string;
  value: string;
}) {
  return (
    <p className="m-0 flex items-center gap-3 rounded-xl border border-[#0a0a0a]/12 bg-white/55 px-4 py-3">
      <Icon className="h-4 w-4 shrink-0 text-[#0a0a0a]/70" />
      <span className="flex-1 text-xs text-[#0a0a0a]/65">{label}</span>
      <strong className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]">
        {value}
      </strong>
    </p>
  );
}
