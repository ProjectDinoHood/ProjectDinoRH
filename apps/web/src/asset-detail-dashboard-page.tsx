import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpRight,
  Activity,
  BellRing,
  Blocks,
  Check,
  Clock3,
  Copy,
  Database,
  Download,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  X
} from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiClientError } from './api.js';
import type { DirectoryAssetObservation } from '@project-dino/contracts/directory';
import { directoryClient } from './directory-runtime.js';
import { enumLabel, formatDateTime, titleCase } from './display.js';
import {
  getReadProvider,
  verifyContractCodeHash,
  verifyErc20Decimals,
  verifyErc20Symbol,
  type EvidenceCheckId,
  type EvidenceCheckResult
} from './evidence-verification.js';
import { robinhoodStockTokenClient } from './robinhood-runtime.js';
import { publicMonitoringClient } from './public-monitoring-runtime.js';
import { uniswapAnalyticsClient } from './uniswap-analytics-runtime.js';
import { useI18n, type Locale } from './i18n';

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

function companyName(name: string) {
  return name.replace(/\s*•\s*Robinhood Token$/i, '');
}

function companyLogoUrl(symbol: string) {
  const domain = companyDomains[symbol.toUpperCase()];
  return domain ? `https://logos.hunter.io/${domain}` : null;
}

function shortHex(value: string) {
  return `${value.slice(0, 6)}…${value.slice(-4)}`;
}

const simplifiedChineseDirectoryReasons: Readonly<Record<string, string>> = {
  code_mismatch: '代码不匹配',
  contract_mismatch: '合约不匹配',
  exact_provider_agreement: '官方数据源与合约完全一致',
  expired: '已过期',
  identity_mismatch: '资产标识不匹配',
  malformed_decimals: '精度位数格式错误',
  metadata_mismatch: '元数据不匹配',
  missing_provider_entry: '数据源中缺少条目',
  noncanonical_reference: '非规范参考',
  provider_unavailable: '提供商不可用',
  proxy_ambiguous: '代理合约存在歧义',
  reference_mismatch: '参考区块不匹配',
  registry_replacement: '注册表条目已替换',
  unsupported_contract: '不支持的合约',
  unsupported_metadata: '不支持的元数据'
};

function directoryReasonLabel(reason: string, locale: Locale) {
  if (locale === 'zh-CN') {
    return simplifiedChineseDirectoryReasons[reason] ?? reason;
  }
  return reason === 'exact_provider_agreement'
    ? 'Official feed + contract match'
    : titleCase(reason);
}

function relativeTime(iso: string, now: number, locale: Locale) {
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return locale === 'zh-CN' ? '未知' : 'Unknown';
  const deltaSeconds = Math.round(Math.abs(now - target) / 1000);
  if (locale === 'zh-CN') {
    const suffix = target <= now ? '前' : '后';
    if (deltaSeconds < 60) return `${deltaSeconds} 秒${suffix}`;
    const minutes = Math.round(deltaSeconds / 60);
    if (minutes < 60) return `${minutes} 分钟${suffix}`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours < 48) {
      return `${hours} 小时${rest > 0 ? ` ${rest} 分钟` : ''}${suffix}`;
    }
    return `${Math.round(hours / 24)} 天${suffix}`;
  }
  const suffix = target <= now ? ' ago' : '';
  const prefix = target > now ? 'in ' : '';
  if (deltaSeconds < 60) return `${prefix}${deltaSeconds} s${suffix}`;
  const minutes = Math.round(deltaSeconds / 60);
  if (minutes < 60) return `${prefix}${minutes} min${suffix}`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 48) {
    return `${prefix}${hours} h${rest > 0 ? ` ${rest} min` : ''}${suffix}`;
  }
  return `${prefix}${Math.round(hours / 24)} d${suffix}`;
}

function Panel({
  action,
  children,
  className = '',
  eyebrow,
  title
}: {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  eyebrow?: string;
  title?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md ${className}`}
    >
      {eyebrow || title || action ? (
        <div className="flex items-center justify-between gap-3 border-b border-[var(--dash-border-2)] px-4 py-3">
          <div className="min-w-0">
            {eyebrow ? (
              <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                {eyebrow}
              </div>
            ) : null}
            {title ? (
              <h3 className="text-sm font-semibold text-[var(--dash-text)]">
                {title}
              </h3>
            ) : null}
          </div>
          {action}
        </div>
      ) : null}
      <div className="p-4">{children}</div>
    </div>
  );
}

export function AssetDetailDashboardPage() {
  const [parameters] = useSearchParams();
  const assetId = parameters.get('asset') ?? '';
  return assetId ? <AssetDossier assetId={assetId} /> : <AssetPicker />;
}

function AssetPicker() {
  const { locale, text } = useI18n();
  const [query, setQuery] = useState('');
  const page = useQuery({
    queryKey: ['directory-picker'],
    queryFn: () => directoryClient.list({ limit: 60 }),
    retry: false
  });

  const normalizedQuery = query.trim().toLowerCase();
  const items = (page.data?.items ?? []).filter((item) =>
    normalizedQuery.length === 0
      ? true
      : [item.name, item.symbol, item.contractAddress].some((value) =>
          value.toLowerCase().includes(normalizedQuery)
        )
  );

  return (
    <>
      <Panel>
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="min-w-0 flex-1">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
              {text('Choose a Stock Token', '选择股票代币')}
            </div>
            <p className="mb-0 mt-2 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              {text(
                'Open a dossier of contract evidence for any Stock Token in the configured public directory.',
                '查看已配置公开目录中任意股票代币的合约证据档案。'
              )}
            </p>
          </div>
          <label className="flex h-10 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 lg:w-80">
            <Search className="h-4 w-4 text-[var(--dash-t3)]" />
            <span className="sr-only">
              {text(
                'Search the approved directory',
                '搜索允许列表中的公开目录'
              )}
            </span>
            <input
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)]"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={text(
                'Search company, symbol, or contract…',
                '搜索公司、代码或合约地址…'
              )}
              value={query}
            />
          </label>
        </div>
      </Panel>

      {page.isPending ? (
        <PageState>
          {text(
            'Loading the approved public directory…',
            '正在加载允许列表中的公开目录…'
          )}
        </PageState>
      ) : null}
      {page.isError ? (
        <PageState>
          <p className="m-0">
            {text('The public directory is unavailable.', '公共目录暂不可用。')}
          </p>
          <button
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
            onClick={() => void page.refetch()}
            type="button"
          >
            <RotateCcw className="h-3.5 w-3.5" /> {text('Retry', '重试')}
          </button>
        </PageState>
      ) : null}
      {page.data && items.length === 0 ? (
        <PageState>
          {text(
            'No approved directory observation matches this search.',
            '允许列表中的公开目录没有符合搜索条件的观测记录。'
          )}
        </PageState>
      ) : null}

      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3 lg:gap-5">
        {items.map((item) => (
          <div
            className="min-h-[150px] overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md transition-colors hover:bg-[var(--dash-hover)]"
            key={item.assetId}
          >
            <Link
              aria-label={text(
                `Open ${item.symbol} dossier`,
                `打开 ${item.symbol} 证据档案`
              )}
              className="group block p-4"
              to={`/dashboard/explorer?asset=${encodeURIComponent(item.assetId)}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                    {item.symbol} · {text('chain', '链')} {String(item.chainId)}
                  </div>
                  <h2 className="mb-0 mt-2 truncate text-base font-semibold leading-tight text-[var(--dash-text)]">
                    {companyName(item.name)}
                  </h2>
                </div>
                <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                  {enumLabel(item.state, locale)}
                </span>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="truncate font-mono text-[10px] text-[var(--dash-t3)]">
                  {shortHex(item.contractAddress)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors group-hover:text-[var(--dash-accent)]">
                  {text('Open dossier', '打开档案')}{' '}
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </span>
              </div>
            </Link>
          </div>
        ))}
      </div>
    </>
  );
}

function AssetDossier({ assetId }: { assetId: string }) {
  const { text } = useI18n();
  const asset = useQuery({
    queryKey: ['directory-asset', assetId],
    queryFn: () => directoryClient.detail(assetId),
    refetchInterval: 30_000,
    retry: false
  });
  const officialAsset = useQuery({
    queryKey: ['robinhood-stock-token', assetId],
    queryFn: () =>
      robinhoodStockTokenClient.list({
        query: assetId,
        limit: 1
      }),
    retry: false
  });
  const officialObservation = officialAsset.data?.items.find(
    (item) => item.assetId === assetId
  );
  const directoryMissing =
    asset.error instanceof ApiClientError && asset.error.family === 'not_found';

  if (asset.isPending) {
    return (
      <PageState>
        {text(
          'Loading validated contract evidence…',
          '正在加载经验证的合约证据…'
        )}
      </PageState>
    );
  }
  if (directoryMissing && officialObservation) {
    return (
      <OfficialAssetDetail
        asOf={officialAsset.data?.asOf ?? ''}
        sourceUrl={officialAsset.data?.sourceUrl ?? ''}
        token={officialObservation}
      />
    );
  }
  if (directoryMissing && officialAsset.isPending) {
    return (
      <PageState>
        {text(
          'Loading official Stock Token details…',
          '正在加载官方股票代币详情…'
        )}
      </PageState>
    );
  }
  if (directoryMissing && officialAsset.data) {
    return (
      <PageState>
        {text(
          'This Stock Token is not present in the official feed or the approved directory.',
          '官方数据源和允许列表中的公开目录均未找到此股票代币。'
        )}
      </PageState>
    );
  }
  if (directoryMissing) {
    return (
      <PageState>
        {text(
          'No approved directory observation was found.',
          '未找到允许列表中的公开目录观测记录。'
        )}
      </PageState>
    );
  }
  if (!asset.data) {
    return (
      <PageState>
        <p className="m-0">
          {text(
            'The public contract observation is unavailable.',
            '公共合约观测记录暂不可用。'
          )}
        </p>
        <button
          className="mt-4 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
          onClick={() => void asset.refetch()}
          type="button"
        >
          <RotateCcw className="h-3.5 w-3.5" /> {text('Retry', '重试')}
        </button>
      </PageState>
    );
  }

  return (
    <AssetDossierContent
      currentCheckFailed={asset.isError}
      currentCheckRunning={asset.isFetching}
      observation={asset.data}
      onRecheck={() => void asset.refetch()}
    />
  );
}

type VerificationMap = Partial<
  Record<EvidenceCheckId, EvidenceCheckResult | 'pending'>
>;

function AssetDossierContent({
  currentCheckFailed,
  currentCheckRunning,
  observation,
  onRecheck
}: {
  currentCheckFailed: boolean;
  currentCheckRunning: boolean;
  observation: DirectoryAssetObservation;
  onRecheck: () => void;
}) {
  const { locale, text } = useI18n();
  const [verification, setVerification] = useState<VerificationMap>({});
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const network = useQuery({
    queryKey: ['public-monitoring-network'],
    queryFn: () => publicMonitoringClient.networkStatus(),
    refetchInterval: 30_000,
    retry: false
  });
  const analytics = useQuery({
    queryKey: ['uniswap-analytics', observation.assetId, 30],
    queryFn: () => uniswapAnalyticsClient.get(observation.assetId, 30),
    retry: false
  });
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const walletInstalled = useMemo(() => Boolean(getReadProvider()), []);
  const logoUrl = companyLogoUrl(observation.symbol);
  const expired = Date.parse(observation.expiresAt) <= now;

  async function runCheck(id: EvidenceCheckId) {
    const provider = getReadProvider();
    if (!provider) return;
    setVerification((current) => ({ ...current, [id]: 'pending' }));
    let result: EvidenceCheckResult;
    if (id === 'codeHash') {
      result = await verifyContractCodeHash(
        provider,
        observation.contractAddress,
        observation.codeHash,
        observation.chainId
      );
    } else if (id === 'decimals') {
      result =
        observation.decimals === null
          ? { status: 'unavailable', reason: 'unsupported_decimals' }
          : await verifyErc20Decimals(
              provider,
              observation.contractAddress,
              observation.decimals,
              observation.chainId
            );
    } else {
      result = await verifyErc20Symbol(
        provider,
        observation.contractAddress,
        observation.symbol,
        observation.chainId
      );
    }
    setVerification((current) => ({ ...current, [id]: result }));
  }

  async function runAllChecks() {
    await Promise.all(
      (['codeHash', 'decimals', 'symbol'] as const).map((id) => runCheck(id))
    );
  }

  async function copyContractAddress() {
    try {
      await navigator.clipboard.writeText(observation.contractAddress);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  function exportEvidenceBundle() {
    const bundle = {
      format: 'dino.evidence.bundle/1',
      exportedAt: new Date().toISOString(),
      observation,
      clientVerification: Object.fromEntries(
        Object.entries(verification).filter(([, value]) => value !== 'pending')
      )
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: 'application/json'
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `dino-evidence-${observation.assetId}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
        to="/dashboard/explorer"
      >
        <ArrowLeft className="h-4 w-4" />{' '}
        {text('Stock Token dossiers', '股票代币档案')}
      </Link>

      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 grid content-start gap-4 lg:col-span-8 lg:gap-5">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)]">
                  {logoUrl ? (
                    <img
                      alt={text(
                        `${companyName(observation.name)} logo`,
                        `${companyName(observation.name)} 标志`
                      )}
                      className="h-9 w-9 object-contain"
                      src={logoUrl}
                    />
                  ) : (
                    <span className="font-mono text-xs font-semibold uppercase text-[var(--dash-accent)]">
                      {observation.symbol.slice(0, 4)}
                    </span>
                  )}
                </span>
                <div className="min-w-0">
                  <h2 className="mb-0 truncate text-xl font-semibold leading-tight text-[var(--dash-text)]">
                    {companyName(observation.name)}
                  </h2>
                  <div className="mt-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                    {observation.symbol} · {text('Stock Token', '股票代币')} ·{' '}
                    {text('chain', '链')} {String(observation.chainId)}
                  </div>
                </div>
              </div>
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                {enumLabel(observation.state, locale)} ·{' '}
                {directoryReasonLabel(observation.reason, locale)}
              </span>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3 rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] px-4 py-3">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                {text('Contract', '合约')}
              </span>
              <span className="min-w-0 break-all font-mono text-[11px] tabular-nums text-[var(--dash-text)]">
                {observation.contractAddress}
              </span>
              <button
                className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
                onClick={() => void copyContractAddress()}
                type="button"
              >
                {copied ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
                {copied ? text('Copied', '已复制') : text('Copy', '复制')}
              </button>
            </div>
          </Panel>

          <Panel
            action={
              analytics.isError ? (
                <button
                  className="inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
                  onClick={() => void analytics.refetch()}
                  type="button"
                >
                  <RotateCcw className="h-3 w-3" /> {text('Retry', '重试')}
                </button>
              ) : null
            }
            eyebrow={text('Indexed market activity', '已索引的市场活动')}
            title={text(
              'Approved Uniswap pool · 30 days',
              '已配置允许的 Uniswap 流动性池 · 30 天'
            )}
          >
            {analytics.isPending ? (
              <p className="m-0 text-[12.5px] text-[var(--dash-t2)]">
                {text(
                  'Loading indexed pool history…',
                  '正在加载已索引的流动性池历史…'
                )}
              </p>
            ) : null}
            {analytics.isError ? (
              <div className="text-[12.5px] leading-5 text-[var(--dash-t2)]">
                {text(
                  'Historical analytics are not available yet. This does not affect live contract verification or transaction quoting.',
                  '历史分析数据暂不可用。这不会影响实时合约验证或交易报价。'
                )}
              </div>
            ) : null}
            {analytics.data ? <PoolAnalytics data={analytics.data} /> : null}
          </Panel>

          <Panel
            eyebrow={text('Eligibility ladder', '资格校验层级')}
            title={text('Three separate gates', '三项独立校验')}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <LadderStep
                detail={directoryReasonLabel(observation.reason, locale)}
                label={text('1 · Directory evidence', '1 · 目录证据')}
                satisfied={observation.state === 'verified'}
                value={enumLabel(observation.state, locale)}
              />
              <LadderStep
                detail={text('Fail-closed default', '默认拒绝')}
                label={text('2 · Economic qualification', '2 · 资产交易条件')}
                satisfied={observation.economicallyEligible}
                value={
                  observation.economicallyEligible
                    ? text('Granted', '已通过')
                    : text('Not granted', '未通过')
                }
              />
              <LadderStep
                detail={text(
                  'Decided per session in the trade flow',
                  '在交易流程中按会话判断'
                )}
                label={text('3 · Your eligibility', '3 · 您的交易资格')}
                satisfied={false}
                value={text('Not determined here', '此处不作判断')}
              />
            </div>
            <p className="mb-0 mt-4 text-[11.5px] leading-4 text-[var(--dash-t3)]">
              {text(
                'Passing one gate never implies the next. A verified contract is not automatically economically qualified, and neither state establishes whether a connected user may transact.',
                '通过一项校验并不代表自动通过下一项。合约通过验证并不意味着资产自动具备交易条件；这两种状态也都不能证明已连接的用户可以交易。'
              )}
            </p>
          </Panel>

          <Panel
            action={
              <button
                className="inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors enabled:hover:bg-[var(--dash-hover)] enabled:hover:text-[var(--dash-text)] disabled:opacity-45"
                disabled={!walletInstalled}
                onClick={() => void runAllChecks()}
                type="button"
              >
                <ShieldCheck className="h-3.5 w-3.5" />{' '}
                {text('Verify all', '全部验证')}
              </button>
            }
            eyebrow={text('Re-checkable claims', '可重新核验的声明')}
            title={text(
              'Verify with your own wallet RPC',
              '使用您自己的钱包 RPC 进行验证'
            )}
          >
            <p className="mt-0 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              {text(
                "Each check reads the chain through your injected wallet provider and compares the result to the directory claim locally in this browser. DINO's backend is not consulted.",
                '每项检查都会通过浏览器中注入的钱包提供商读取链上数据，并在本地与目录声明进行比对，不会查询 DINO 后端。'
              )}
            </p>
            <div className="mt-4 grid gap-3">
              <EvidenceCheckRow
                claimed={shortHex(observation.codeHash)}
                label={text('Contract bytecode hash', '合约字节码哈希')}
                onVerify={() => void runCheck('codeHash')}
                result={verification.codeHash}
                walletInstalled={walletInstalled}
              />
              <EvidenceCheckRow
                claimed={
                  observation.decimals === null
                    ? text('Unsupported', '不支持')
                    : String(observation.decimals)
                }
                label={text('ERC-20 decimals', 'ERC-20 精度位数')}
                onVerify={() => void runCheck('decimals')}
                result={verification.decimals}
                walletInstalled={walletInstalled}
              />
              <EvidenceCheckRow
                claimed={observation.symbol}
                label={text('ERC-20 symbol', 'ERC-20 代币符号')}
                onVerify={() => void runCheck('symbol')}
                result={verification.symbol}
                walletInstalled={walletInstalled}
              />
            </div>
            {walletInstalled ? null : (
              <p className="mb-0 mt-4 text-[11.5px] leading-4 text-[var(--dash-t3)]">
                {text(
                  'No injected wallet was detected, so these claims cannot be re-checked from this browser. Install an EVM wallet to run the checks; no account connection or signature is requested.',
                  '未检测到注入式钱包，因此无法在此浏览器中重新核验这些声明。安装 EVM 钱包后即可运行检查；无需连接账户或签名。'
                )}
              </p>
            )}
          </Panel>

          <Panel
            eyebrow={text('Attested evidence', '经认证的证据')}
            title={text('Directory observation', '目录观测记录')}
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <EvidenceField
                label={text('Asset ID', '资产 ID')}
                value={observation.assetId}
              />
              <EvidenceField
                label={text('Reference block', '参考区块')}
                value={observation.referenceBlock}
              />
              <EvidenceField
                label={text('Reference hash', '参考哈希')}
                value={observation.referenceHash}
              />
              <EvidenceField
                label={text('Code hash', '代码哈希')}
                value={observation.codeHash}
              />
            </dl>
            <div className="mt-5 rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] p-4">
              <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                {text(
                  'Approved source identifiers',
                  '允许列表中的数据源标识符'
                )}
              </div>
              <ul className="mb-0 mt-3 grid list-none gap-2 p-0 font-mono text-[11px] text-[var(--dash-t2)]">
                {observation.sourceIds.map((sourceId) => (
                  <li className="break-all" key={sourceId}>
                    {sourceId}
                  </li>
                ))}
              </ul>
            </div>
          </Panel>
        </div>

        <div className="col-span-12 grid content-start gap-4 lg:col-span-4 lg:gap-5">
          <Panel
            eyebrow={text('Continuous verification', '持续验证')}
            title={text('Live re-checks', '实时复核')}
          >
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)]">
                <Activity className="h-4 w-4 text-[var(--dash-accent)]" />
              </span>
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                  {text('Network observation', '网络观测')}
                </div>
                {network.isPending ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    {text(
                      'Checking independent providers…',
                      '正在检查独立提供商…'
                    )}
                  </div>
                ) : null}
                {network.isError ? (
                  <div
                    className="mt-1 text-[12.5px] text-amber-300"
                    role="alert"
                  >
                    {text(
                      'Unavailable — do not infer a clear state.',
                      '暂不可用——请勿据此推断状态正常。'
                    )}
                  </div>
                ) : null}
                {network.data ? (
                  <>
                    <div className="mt-1 text-[12.5px] font-semibold text-[var(--dash-text)]">
                      {network.data.status === 'healthy' &&
                      network.data.providerAgreement === 'agreed'
                        ? text(
                            'Independent RPC providers agree',
                            '独立 RPC 提供商结果一致'
                          )
                        : network.data.latestObservedBlock !== null
                          ? text(
                              'Live RPC · no independent comparison',
                              '实时 RPC · 未进行独立交叉比对'
                            )
                          : `${enumLabel(network.data.status, locale)} · ${enumLabel(network.data.providerAgreement, locale)}`}
                    </div>
                    <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--dash-t3)]">
                      {network.data.latestObservedBlock === null
                        ? text('No qualified block', '没有符合条件的区块')
                        : `${text('Block', '区块')} ${String(network.data.latestObservedBlock)}`}{' '}
                      ·{' '}
                      {locale === 'zh-CN'
                        ? `${relativeTime(network.data.checkedAt, now, locale)}检查`
                        : `checked ${relativeTime(network.data.checkedAt, now, locale)}`}
                    </div>
                  </>
                ) : null}
              </div>
            </div>

            <div className="my-4 h-px bg-[var(--dash-border-2)]" />

            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)]">
                <BellRing className="h-4 w-4 text-[var(--dash-t2)]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                  {text('Current asset verification', '当前资产验证')}
                </div>
                {currentCheckRunning ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    {text(
                      'Re-checking official feed and contract…',
                      '正在重新检查官方数据源和合约…'
                    )}
                  </div>
                ) : null}
                {currentCheckFailed ? (
                  <div
                    className="mt-1 text-[12.5px] text-amber-300"
                    role="alert"
                  >
                    {text(
                      'Current verification failed — prior evidence may be stale.',
                      '当前验证失败——先前证据可能已过期。'
                    )}
                  </div>
                ) : null}
                {!currentCheckRunning && !currentCheckFailed ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    {text(
                      'Official feed, contract code, and token decimals match.',
                      '官方数据源、合约代码和代币精度位数均匹配。'
                    )}
                  </div>
                ) : null}
                <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--dash-t3)]">
                  {text('Block', '区块')} {observation.referenceBlock} ·{' '}
                  {locale === 'zh-CN'
                    ? `${relativeTime(observation.observedAt, now, locale)}检查`
                    : `checked ${relativeTime(observation.observedAt, now, locale)}`}
                </div>
                <button
                  className="mt-3 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
                  onClick={onRecheck}
                  type="button"
                >
                  <RotateCcw className="h-3 w-3" />{' '}
                  {text('Re-check now', '立即复核')}
                </button>
              </div>
            </div>

            <p className="mb-0 mt-4 text-[10.5px] leading-4 text-[var(--dash-t3)]">
              {text(
                'Re-checks every 30 seconds while this page is open. It validates the official feed, expected contract code, token decimals, chain, and current block. This is not a background notification service or a legal-eligibility guarantee.',
                '此页面打开期间每 30 秒复核一次，检查官方数据源、预期合约代码、代币精度位数、链和当前区块。这不是后台通知服务，也不构成法律或交易资格保证。'
              )}
            </p>
          </Panel>
          <Panel>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                  {text('Evidence freshness', '证据时效')}
                </div>
                <div className="mt-2 font-mono text-lg font-semibold tabular-nums text-[var(--dash-text)]">
                  {relativeTime(observation.observedAt, now, locale)}
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--dash-t3)]">
                  {expired
                    ? text('Expired — treat as stale', '已过期——请视为陈旧证据')
                    : text(
                        `Expires ${relativeTime(observation.expiresAt, now, locale)}`,
                        `将在 ${relativeTime(observation.expiresAt, now, locale)}过期`
                      )}
                </div>
              </div>
              <Clock3 className="h-5 w-5 shrink-0 text-[var(--dash-t3)]" />
            </div>
          </Panel>
          <SummaryCard
            Icon={Database}
            label={text('Environment', '环境')}
            value={enumLabel(observation.environment, locale)}
          />
          <SummaryCard
            Icon={Blocks}
            label={text('Registry', '注册表')}
            value={observation.registryId}
          />
          <SummaryCard
            Icon={ShieldAlert}
            label={text('Observed at', '观测时间')}
            value={formatDateTime(observation.observedAt, locale)}
          />
          <Panel
            eyebrow={text('Portable proof', '可移植证明')}
            title={text('Evidence bundle', '证据包')}
          >
            <p className="mt-0 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              {text(
                'Download the observation and your local verification results as canonical JSON, re-checkable outside DINO entirely.',
                '将观测记录和本地验证结果下载为规范 JSON，可完全脱离 DINO 重新核验。'
              )}
            </p>
            <button
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
              onClick={exportEvidenceBundle}
              type="button"
            >
              <Download className="h-3.5 w-3.5" />{' '}
              {text('Export JSON', '导出 JSON')}
            </button>
          </Panel>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-hover)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)]">
        {text(
          'This page proves only what the approved directory observed, plus any checks you re-ran through your own wallet RPC. A verified contract is not automatically economically qualified, and neither state establishes whether a connected user is eligible.',
          '此页面仅证明允许列表中的公开目录所记录的观测内容，以及您通过自己的钱包 RPC 重新运行的检查结果。合约通过验证并不代表资产自动具备交易条件；这两种状态也都不能证明已连接的用户具备交易资格。'
        )}
      </div>
    </>
  );
}

type PoolAnalyticsData = Awaited<ReturnType<typeof uniswapAnalyticsClient.get>>;

function numeric(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compactDecimal(
  value: string,
  locale: Locale,
  maximumFractionDigits = 4
): string {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits,
    notation: Math.abs(parsed) >= 1_000_000 ? 'compact' : 'standard'
  }).format(parsed);
}

function PricePlot({
  data
}: {
  data: readonly PoolAnalyticsData['daily'][number][];
}) {
  const { date, locale, text } = useI18n();
  if (data.length < 2) return null;
  const width = 640;
  const height = 176;
  const inset = { top: 16, right: 16, bottom: 34, left: 58 };
  const plotWidth = width - inset.left - inset.right;
  const plotHeight = height - inset.top - inset.bottom;
  const values = data.map((point) => numeric(point.stockTokenPriceUsdG));
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const rawRange = maximum - minimum;
  const padding =
    rawRange === 0 ? Math.max(maximum * 0.01, 0.01) : rawRange * 0.08;
  const floor = Math.max(0, minimum - padding);
  const ceiling = maximum + padding;
  const range = ceiling - floor || 1;
  const firstTimestamp = data[0].periodStartUnix;
  const lastPoint = data.at(-1);
  if (!lastPoint) return null;
  const lastTimestamp = lastPoint.periodStartUnix;
  const timeRange = lastTimestamp - firstTimestamp || 1;
  const xForTimestamp = (timestamp: number) =>
    inset.left + ((timestamp - firstTimestamp) / timeRange) * plotWidth;
  const points = values
    .map((value, index) => {
      const x = xForTimestamp(data[index].periodStartUnix);
      const y = inset.top + plotHeight - ((value - floor) / range) * plotHeight;
      return `${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
  const yTicks = [ceiling, floor + range / 2, floor];
  const xTickIndexes = Array.from(
    new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])
  );
  const dateLabel = (timestamp: number) =>
    date(timestamp * 1000, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    });

  return (
    <svg
      aria-label={text(
        'Indexed 30-day Stock Token price trend in USDG',
        '以 USDG 计价的 30 天股票代币索引价格走势'
      )}
      className="mt-4 h-44 w-full overflow-visible"
      preserveAspectRatio="none"
      role="img"
      viewBox={`0 0 ${String(width)} ${String(height)}`}
    >
      <text
        fill="var(--dash-t3)"
        fontFamily="monospace"
        fontSize="9"
        x={inset.left}
        y="9"
      >
        {text(
          'DAILY VWAP · USDG PER TOKEN',
          '每日成交量加权平均价 · 每枚代币的 USDG 价格'
        )}
      </text>
      {yTicks.map((tick, index) => {
        const y = inset.top + (index / (yTicks.length - 1)) * plotHeight;
        return (
          <g key={tick}>
            <line
              stroke="var(--dash-border-2)"
              strokeDasharray="3 5"
              vectorEffect="non-scaling-stroke"
              x1={inset.left}
              x2={width - inset.right}
              y1={y}
              y2={y}
            />
            <text
              dominantBaseline="middle"
              fill="var(--dash-t3)"
              fontFamily="monospace"
              fontSize="9"
              textAnchor="end"
              x={inset.left - 8}
              y={y}
            >
              {compactDecimal(String(tick), locale, 2)}
            </text>
          </g>
        );
      })}
      <polyline
        fill="none"
        points={points}
        stroke="var(--dash-accent)"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.4"
        vectorEffect="non-scaling-stroke"
      />
      {data.map((point, index) => {
        const value = values[index];
        const x = xForTimestamp(point.periodStartUnix);
        const y =
          inset.top + plotHeight - ((value - floor) / range) * plotHeight;
        return (
          <circle
            cx={x}
            cy={y}
            fill="var(--dash-panel)"
            key={point.periodStartUnix}
            r="2.4"
            stroke="var(--dash-accent)"
            strokeWidth="1.2"
            vectorEffect="non-scaling-stroke"
          />
        );
      })}
      {xTickIndexes.map((index) => {
        const point = data[index];
        const x = xForTimestamp(point.periodStartUnix);
        return (
          <text
            fill="var(--dash-t3)"
            fontFamily="monospace"
            fontSize="9"
            key={point.periodStartUnix}
            textAnchor={
              index === 0
                ? 'start'
                : index === data.length - 1
                  ? 'end'
                  : 'middle'
            }
            x={x}
            y={height - 10}
          >
            {dateLabel(point.periodStartUnix)}
          </text>
        );
      })}
    </svg>
  );
}

function PoolAnalytics({ data }: { data: PoolAnalyticsData }) {
  const { locale, number, text } = useI18n();
  const windowUsdGVolume = data.daily.reduce(
    (total, point) => total + numeric(point.usdGVolume),
    0
  );
  const windowSwaps = data.daily.reduce(
    (total, point) => total + point.swapCount,
    0
  );
  return (
    <>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <AnalyticsFact
          label={text('Indexed pool price', '已索引的流动性池价格')}
          value={`${compactDecimal(data.current.stockTokenPriceUsdG, locale)} USDG`}
        />
        <AnalyticsFact
          label={text('30-day USDG volume', '30 天 USDG 成交量')}
          value={compactDecimal(String(windowUsdGVolume), locale, 2)}
        />
        <AnalyticsFact
          label={text('USDG currently locked', '当前锁定的 USDG')}
          value={compactDecimal(data.current.usdGLocked, locale, 2)}
        />
        <AnalyticsFact
          label={text('30-day pool swaps', '30 天流动性池兑换次数')}
          value={number(windowSwaps)}
        />
      </dl>
      <PricePlot data={data.daily} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dash-border-2)] pt-3 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        <span>
          {text('Indexed block', '索引区块')} {String(data.indexedBlock)} ·{' '}
          {text('fee tier', '费率档位')} {(data.feeTier / 10_000).toFixed(2)}%
        </span>
        <span>
          {data.source === 'dino_dual_rpc_index'
            ? text(
                'DINO dual-RPC index · historical only',
                'DINO 双 RPC 索引 · 仅供历史分析'
              )
            : text(
                'Historical index · not an executable quote',
                '历史索引 · 不是可执行报价'
              )}
        </span>
      </div>
    </>
  );
}

function AnalyticsFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] p-3">
      <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-2 font-mono text-[13px] font-semibold tabular-nums text-[var(--dash-text)]">
        {value}
      </dd>
    </div>
  );
}

type OfficialAsset = NonNullable<
  Awaited<ReturnType<typeof robinhoodStockTokenClient.list>>['items'][number]
>;

function OfficialAssetDetail({
  asOf,
  sourceUrl,
  token
}: {
  asOf: string;
  sourceUrl: string;
  token: OfficialAsset;
}) {
  const { locale, text } = useI18n();
  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
        to="/dashboard/explorer"
      >
        <ArrowLeft className="h-4 w-4" />{' '}
        {text('Stock Token dossiers', '股票代币档案')}
      </Link>

      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-8">
          <Panel
            eyebrow={`${token.symbol} · ${text('chain', '链')} ${String(token.chainId)}`}
            title={token.name}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                {enumLabel(token.status, locale)}
              </span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                {text(
                  'Official Robinhood feed · directory verification pending',
                  'Robinhood 官方数据源 · 等待目录验证'
                )}
              </span>
            </div>

            <dl className="mt-6 grid gap-3 sm:grid-cols-2">
              <EvidenceField
                label={text('Contract', '合约')}
                value={token.contractAddress}
              />
              <EvidenceField
                label={text('Asset ID', '资产 ID')}
                value={token.assetId}
              />
              <EvidenceField
                label={text('Current multiplier', '当前公司行动调整系数')}
                value={token.currentMultiplier}
              />
              <EvidenceField
                label={text('Pending multiplier', '待生效的公司行动调整系数')}
                value={
                  token.pendingMultiplier ?? text('None reported', '未报告')
                }
              />
              <EvidenceField
                label={text('Market session', '常规交易时段')}
                value={sessionStatus(token.tradingCapabilities?.market, locale)}
              />
              <EvidenceField
                label={text('Extended session', '盘前盘后时段')}
                value={sessionStatus(
                  token.tradingCapabilities?.extended,
                  locale
                )}
              />
              <EvidenceField
                label={text('Overnight session', '夜盘时段')}
                value={sessionStatus(
                  token.tradingCapabilities?.overnight,
                  locale
                )}
              />
              <EvidenceField
                label={text('Economic qualification', '资产交易条件')}
                value={text(
                  'Not established by feed listing',
                  '仅凭数据源收录无法确认'
                )}
              />
            </dl>

            {sourceUrl ? (
              <a
                className="mt-5 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-accent)] hover:underline"
                href={sourceUrl}
                rel="noreferrer"
                target="_blank"
              >
                {text(
                  'Open official Robinhood feed',
                  '打开 Robinhood 官方数据源'
                )}{' '}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ) : null}
          </Panel>
        </div>

        <div className="col-span-12 grid gap-4 lg:col-span-4 lg:gap-5">
          <SummaryCard
            Icon={Database}
            label={text('Source', '数据源')}
            value="Robinhood"
          />
          <SummaryCard
            Icon={Blocks}
            label={text('Chain', '链')}
            value={String(token.chainId)}
          />
          <SummaryCard
            Icon={TrendingUp}
            label={text('Feed status', '数据源状态')}
            value={enumLabel(token.status, locale)}
          />
          <SummaryCard
            Icon={Clock3}
            label={text('Feed checked', '数据源检查时间')}
            value={
              asOf
                ? formatDateTime(asOf, locale)
                : text('Unavailable', '不可用')
            }
          />
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-hover)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)]">
        {text(
          'This token is listed in Robinhood’s official feed, but DINO has not found an approved directory observation for it. Feed listing alone does not prove the contract through independent providers, establish DEX liquidity, or determine whether a connected user is eligible.',
          '此代币已收录于 Robinhood 官方数据源，但 DINO 尚未在允许列表中的公开目录找到对应观测记录。仅凭数据源收录无法通过独立提供商验证合约、确认 DEX 流动性或判断已连接用户的交易资格。'
        )}
      </div>
    </>
  );
}

function sessionStatus(
  session:
    | Readonly<{
        whole: 'tradable' | 'untradable';
        fractional: 'tradable' | 'untradable';
      }>
    | null
    | undefined,
  locale: Locale
) {
  if (!session) return locale === 'zh-CN' ? '未报告' : 'Not reported';
  return locale === 'zh-CN'
    ? `整股：${enumLabel(session.whole, locale)} · 碎股：${enumLabel(session.fractional, locale)}`
    : `Whole: ${enumLabel(session.whole, locale)} · Fractional: ${enumLabel(session.fractional, locale)}`;
}

function LadderStep({
  detail,
  label,
  satisfied,
  value
}: {
  detail: string;
  label: string;
  satisfied: boolean;
  value: string;
}) {
  return (
    <div
      className={
        satisfied
          ? 'rounded-md border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] p-4'
          : 'rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] p-4'
      }
    >
      <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </div>
      <div
        className={
          satisfied
            ? 'mt-2 text-sm font-semibold text-[var(--dash-accent)]'
            : 'mt-2 text-sm font-semibold text-[var(--dash-t2)]'
        }
      >
        {value}
      </div>
      <div className="mt-1 text-[11px] leading-4 text-[var(--dash-t3)]">
        {detail}
      </div>
    </div>
  );
}

function EvidenceCheckRow({
  claimed,
  label,
  onVerify,
  result,
  walletInstalled
}: {
  claimed: string;
  label: string;
  onVerify: () => void;
  result: EvidenceCheckResult | 'pending' | undefined;
  walletInstalled: boolean;
}) {
  const { text } = useI18n();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          {label}
        </div>
        <div className="mt-1 break-all font-mono text-[11px] tabular-nums text-[var(--dash-text)]">
          {claimed}
        </div>
      </div>
      <CheckOutcome result={result} />
      <button
        className="inline-flex items-center rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors enabled:hover:bg-[var(--dash-hover)] enabled:hover:text-[var(--dash-text)] disabled:opacity-45"
        disabled={!walletInstalled || result === 'pending'}
        onClick={onVerify}
        type="button"
      >
        {result === 'pending'
          ? text('Checking…', '检查中…')
          : text('Verify', '验证')}
      </button>
    </div>
  );
}

function CheckOutcome({
  result
}: {
  result: EvidenceCheckResult | 'pending' | undefined;
}) {
  const { text } = useI18n();
  if (result === undefined || result === 'pending') return null;
  if (result.status === 'match') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-[var(--dash-accent)]">
        <Check className="h-3 w-3" /> {text('Match', '匹配')}
      </span>
    );
  }
  if (result.status === 'mismatch') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded border border-red-500/30 bg-red-500/15 px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-red-400"
        title={text(
          `Your RPC returned ${result.actual}`,
          `您的 RPC 返回了 ${result.actual}`
        )}
      >
        <X className="h-3 w-3" /> {text('Mismatch', '不匹配')}
      </span>
    );
  }
  if (result.status === 'no_contract') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-red-500/30 bg-red-500/15 px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-red-400">
        <X className="h-3 w-3" /> {text('No contract code', '未找到合约代码')}
      </span>
    );
  }
  if (result.status === 'wrong_chain') {
    return (
      <span className="inline-flex items-center rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
        {text('Wallet on chain', '钱包当前位于链')}{' '}
        {String(result.walletChainId)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
      {text('Unavailable', '不可用')}
    </span>
  );
}

function EvidenceField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] p-4">
      <dt className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-2 break-all font-mono text-[11px] text-[var(--dash-text)]">
        {value}
      </dd>
    </div>
  );
}

function SummaryCard({
  Icon,
  label,
  value
}: {
  Icon: typeof Database;
  label: string;
  value: string;
}) {
  return (
    <Panel>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
            {label}
          </div>
          <div className="mt-2 break-words font-mono text-[13px] font-semibold tabular-nums text-[var(--dash-text)]">
            {value}
          </div>
        </div>
        <Icon className="h-5 w-5 shrink-0 text-[var(--dash-t3)]" />
      </div>
    </Panel>
  );
}

function PageState({ children }: { children: ReactNode }) {
  return (
    <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-6 py-12 text-[13px] text-[var(--dash-t2)] backdrop-blur-md">
      {children}
    </div>
  );
}
