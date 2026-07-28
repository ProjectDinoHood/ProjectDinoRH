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
import { formatDateTime, titleCase } from './display.js';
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

function directoryReasonLabel(reason: string) {
  return reason === 'exact_provider_agreement'
    ? 'Official feed + contract match'
    : titleCase(reason);
}

function relativeTime(iso: string, now: number) {
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return 'Unknown';
  const deltaSeconds = Math.round(Math.abs(now - target) / 1000);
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
              Choose a Stock Token
            </div>
            <p className="mb-0 mt-2 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              Open a dossier of contract evidence for any tokenized equity in
              the approved public directory.
            </p>
          </div>
          <label className="flex h-10 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 lg:w-80">
            <Search className="h-4 w-4 text-[var(--dash-t3)]" />
            <span className="sr-only">Search the approved directory</span>
            <input
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)]"
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search company, symbol, or contract…"
              value={query}
            />
          </label>
        </div>
      </Panel>

      {page.isPending ? (
        <PageState>Loading the approved public directory…</PageState>
      ) : null}
      {page.isError ? (
        <PageState>
          <p className="m-0">The public directory is unavailable.</p>
          <button
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
            onClick={() => void page.refetch()}
            type="button"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Retry
          </button>
        </PageState>
      ) : null}
      {page.data && items.length === 0 ? (
        <PageState>
          No approved directory observation matches this search.
        </PageState>
      ) : null}

      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3 lg:gap-5">
        {items.map((item) => (
          <div
            className="min-h-[150px] overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md transition-colors hover:bg-[var(--dash-hover)]"
            key={item.assetId}
          >
            <Link
              aria-label={`Open ${item.symbol} dossier`}
              className="group block p-4"
              to={`/dashboard/explorer?asset=${encodeURIComponent(item.assetId)}`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                    {item.symbol} · chain {String(item.chainId)}
                  </div>
                  <h2 className="mb-0 mt-2 truncate text-base font-semibold leading-tight text-[var(--dash-text)]">
                    {companyName(item.name)}
                  </h2>
                </div>
                <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                  {item.state}
                </span>
              </div>
              <div className="mt-4 flex items-center justify-between gap-3">
                <span className="truncate font-mono text-[10px] text-[var(--dash-t3)]">
                  {shortHex(item.contractAddress)}
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors group-hover:text-[var(--dash-accent)]">
                  Open dossier <ArrowUpRight className="h-3.5 w-3.5" />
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
    return <PageState>Loading validated contract evidence…</PageState>;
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
    return <PageState>Loading official Stock Token details…</PageState>;
  }
  if (directoryMissing && officialAsset.data) {
    return (
      <PageState>
        This Stock Token is not present in the official feed or the approved
        directory.
      </PageState>
    );
  }
  if (directoryMissing) {
    return <PageState>No approved directory observation was found.</PageState>;
  }
  if (!asset.data) {
    return (
      <PageState>
        <p className="m-0">The public contract observation is unavailable.</p>
        <button
          className="mt-4 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
          onClick={() => void asset.refetch()}
          type="button"
        >
          <RotateCcw className="h-3.5 w-3.5" /> Retry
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
        <ArrowLeft className="h-4 w-4" /> Stock Token dossiers
      </Link>

      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 grid content-start gap-4 lg:col-span-8 lg:gap-5">
          <Panel>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex min-w-0 items-center gap-4">
                <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)]">
                  {logoUrl ? (
                    <img
                      alt={`${companyName(observation.name)} logo`}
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
                    {observation.symbol} · tokenized equity · chain{' '}
                    {String(observation.chainId)}
                  </div>
                </div>
              </div>
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                {observation.state} · {directoryReasonLabel(observation.reason)}
              </span>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-3 rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] px-4 py-3">
              <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                Contract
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
                {copied ? 'Copied' : 'Copy'}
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
                  <RotateCcw className="h-3 w-3" /> Retry
                </button>
              ) : null
            }
            eyebrow="Indexed market activity"
            title="Approved Uniswap pool · 30 days"
          >
            {analytics.isPending ? (
              <p className="m-0 text-[12.5px] text-[var(--dash-t2)]">
                Loading indexed pool history…
              </p>
            ) : null}
            {analytics.isError ? (
              <div className="text-[12.5px] leading-5 text-[var(--dash-t2)]">
                Historical analytics are not available yet. This does not affect
                live contract verification or transaction quoting.
              </div>
            ) : null}
            {analytics.data ? <PoolAnalytics data={analytics.data} /> : null}
          </Panel>

          <Panel eyebrow="Eligibility ladder" title="Three separate gates">
            <div className="grid gap-3 sm:grid-cols-3">
              <LadderStep
                detail={directoryReasonLabel(observation.reason)}
                label="1 · Directory evidence"
                satisfied={observation.state === 'verified'}
                value={titleCase(observation.state)}
              />
              <LadderStep
                detail="Fail-closed default"
                label="2 · Economic qualification"
                satisfied={observation.economicallyEligible}
                value={
                  observation.economicallyEligible ? 'Granted' : 'Not granted'
                }
              />
              <LadderStep
                detail="Decided per session in the trade flow"
                label="3 · Your eligibility"
                satisfied={false}
                value="Not determined here"
              />
            </div>
            <p className="mb-0 mt-4 text-[11.5px] leading-4 text-[var(--dash-t3)]">
              Passing one gate never implies the next. A verified contract is
              not automatically economically qualified, and neither state
              establishes whether a connected user may transact.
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
                <ShieldCheck className="h-3.5 w-3.5" /> Verify all
              </button>
            }
            eyebrow="Re-checkable claims"
            title="Verify with your own wallet RPC"
          >
            <p className="mt-0 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              Each check reads the chain through your injected wallet provider
              and compares the result to the directory claim locally in this
              browser. DINO&apos;s backend is not consulted.
            </p>
            <div className="mt-4 grid gap-3">
              <EvidenceCheckRow
                claimed={shortHex(observation.codeHash)}
                label="Contract bytecode hash"
                onVerify={() => void runCheck('codeHash')}
                result={verification.codeHash}
                walletInstalled={walletInstalled}
              />
              <EvidenceCheckRow
                claimed={
                  observation.decimals === null
                    ? 'Unsupported'
                    : String(observation.decimals)
                }
                label="ERC-20 decimals"
                onVerify={() => void runCheck('decimals')}
                result={verification.decimals}
                walletInstalled={walletInstalled}
              />
              <EvidenceCheckRow
                claimed={observation.symbol}
                label="ERC-20 symbol"
                onVerify={() => void runCheck('symbol')}
                result={verification.symbol}
                walletInstalled={walletInstalled}
              />
            </div>
            {walletInstalled ? null : (
              <p className="mb-0 mt-4 text-[11.5px] leading-4 text-[var(--dash-t3)]">
                No injected wallet was detected, so these claims cannot be
                re-checked from this browser. Install an EVM wallet to run the
                checks; no account connection or signature is requested.
              </p>
            )}
          </Panel>

          <Panel eyebrow="Attested evidence" title="Directory observation">
            <dl className="grid gap-3 sm:grid-cols-2">
              <EvidenceField label="Asset ID" value={observation.assetId} />
              <EvidenceField
                label="Reference block"
                value={observation.referenceBlock}
              />
              <EvidenceField
                label="Reference hash"
                value={observation.referenceHash}
              />
              <EvidenceField label="Code hash" value={observation.codeHash} />
            </dl>
            <div className="mt-5 rounded-md border border-[var(--dash-border-2)] bg-[var(--dash-hover)] p-4">
              <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                Approved source identifiers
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
          <Panel eyebrow="Continuous verification" title="Live re-checks">
            <div className="flex items-start gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)]">
                <Activity className="h-4 w-4 text-[var(--dash-accent)]" />
              </span>
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                  Network observation
                </div>
                {network.isPending ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    Checking independent providers…
                  </div>
                ) : null}
                {network.isError ? (
                  <div
                    className="mt-1 text-[12.5px] text-amber-300"
                    role="alert"
                  >
                    Unavailable — do not infer a clear state.
                  </div>
                ) : null}
                {network.data ? (
                  <>
                    <div className="mt-1 text-[12.5px] font-semibold text-[var(--dash-text)]">
                      {network.data.status === 'healthy' &&
                      network.data.providerAgreement === 'agreed'
                        ? 'Independent RPC providers agree'
                        : network.data.latestObservedBlock !== null
                          ? 'Live RPC · no independent comparison'
                          : `${titleCase(network.data.status)} · ${titleCase(network.data.providerAgreement)}`}
                    </div>
                    <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--dash-t3)]">
                      {network.data.latestObservedBlock === null
                        ? 'No qualified block'
                        : `Block ${String(network.data.latestObservedBlock)}`}{' '}
                      · checked {relativeTime(network.data.checkedAt, now)}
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
                  Current asset verification
                </div>
                {currentCheckRunning ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    Re-checking official feed and contract…
                  </div>
                ) : null}
                {currentCheckFailed ? (
                  <div
                    className="mt-1 text-[12.5px] text-amber-300"
                    role="alert"
                  >
                    Current verification failed — prior evidence may be stale.
                  </div>
                ) : null}
                {!currentCheckRunning && !currentCheckFailed ? (
                  <div className="mt-1 text-[12.5px] text-[var(--dash-t2)]">
                    Official feed, contract code, and token decimals match.
                  </div>
                ) : null}
                <div className="mt-1 font-mono text-[10px] tabular-nums text-[var(--dash-t3)]">
                  Block {observation.referenceBlock} · checked{' '}
                  {relativeTime(observation.observedAt, now)}
                </div>
                <button
                  className="mt-3 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] px-3 py-1.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
                  onClick={onRecheck}
                  type="button"
                >
                  <RotateCcw className="h-3 w-3" /> Re-check now
                </button>
              </div>
            </div>

            <p className="mb-0 mt-4 text-[10.5px] leading-4 text-[var(--dash-t3)]">
              Re-checks every 30 seconds while this page is open. It validates
              the official feed, expected contract code, token decimals, chain,
              and current block. This is not a background notification service
              or a legal-eligibility guarantee.
            </p>
          </Panel>
          <Panel>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                  Evidence freshness
                </div>
                <div className="mt-2 font-mono text-lg font-semibold tabular-nums text-[var(--dash-text)]">
                  {relativeTime(observation.observedAt, now)}
                </div>
                <div className="mt-1 text-[11.5px] text-[var(--dash-t3)]">
                  {expired
                    ? 'Expired — treat as stale'
                    : `Expires ${relativeTime(observation.expiresAt, now)}`}
                </div>
              </div>
              <Clock3 className="h-5 w-5 shrink-0 text-[var(--dash-t3)]" />
            </div>
          </Panel>
          <SummaryCard
            Icon={Database}
            label="Environment"
            value={titleCase(observation.environment)}
          />
          <SummaryCard
            Icon={Blocks}
            label="Registry"
            value={observation.registryId}
          />
          <SummaryCard
            Icon={ShieldAlert}
            label="Observed at"
            value={formatDateTime(observation.observedAt)}
          />
          <Panel eyebrow="Portable proof" title="Evidence bundle">
            <p className="mt-0 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              Download the observation and your local verification results as
              canonical JSON, re-checkable outside DINO entirely.
            </p>
            <button
              className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-md border border-[var(--dash-border)] px-4 py-2.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
              onClick={exportEvidenceBundle}
              type="button"
            >
              <Download className="h-3.5 w-3.5" /> Export JSON
            </button>
          </Panel>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-hover)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)]">
        This page proves only what the approved directory observed, plus any
        checks you re-ran through your own wallet RPC. A verified contract is
        not automatically economically qualified, and neither state establishes
        whether a connected user is eligible.
      </div>
    </>
  );
}

type PoolAnalyticsData = Awaited<ReturnType<typeof uniswapAnalyticsClient.get>>;

function numeric(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function compactDecimal(value: string, maximumFractionDigits = 4): string {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return value;
  return new Intl.NumberFormat('en-US', {
    maximumFractionDigits,
    notation: Math.abs(parsed) >= 1_000_000 ? 'compact' : 'standard'
  }).format(parsed);
}

function PricePlot({
  data
}: {
  data: readonly PoolAnalyticsData['daily'][number][];
}) {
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
    new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC'
    }).format(new Date(timestamp * 1000));

  return (
    <svg
      aria-label="Indexed 30-day Stock Token price trend in USDG"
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
        DAILY VWAP · USDG PER TOKEN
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
              {compactDecimal(String(tick), 2)}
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
          label="Indexed pool price"
          value={`${compactDecimal(data.current.stockTokenPriceUsdG)} USDG`}
        />
        <AnalyticsFact
          label="30-day USDG volume"
          value={compactDecimal(String(windowUsdGVolume), 2)}
        />
        <AnalyticsFact
          label="USDG currently locked"
          value={compactDecimal(data.current.usdGLocked, 2)}
        />
        <AnalyticsFact
          label="30-day pool swaps"
          value={windowSwaps.toLocaleString('en-US')}
        />
      </dl>
      <PricePlot data={data.daily} />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--dash-border-2)] pt-3 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        <span>
          Indexed block {String(data.indexedBlock)} · fee tier{' '}
          {(data.feeTier / 10_000).toFixed(2)}%
        </span>
        <span>
          {data.source === 'dino_dual_rpc_index'
            ? 'DINO dual-RPC index · historical only'
            : 'Historical index · not an executable quote'}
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
  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
        to="/dashboard/explorer"
      >
        <ArrowLeft className="h-4 w-4" /> Stock Token dossiers
      </Link>

      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-8">
          <Panel
            eyebrow={`${token.symbol} · chain ${String(token.chainId)}`}
            title={token.name}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                {token.status}
              </span>
              <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                Official Robinhood feed · directory verification pending
              </span>
            </div>

            <dl className="mt-6 grid gap-3 sm:grid-cols-2">
              <EvidenceField label="Contract" value={token.contractAddress} />
              <EvidenceField label="Asset ID" value={token.assetId} />
              <EvidenceField
                label="Current multiplier"
                value={token.currentMultiplier}
              />
              <EvidenceField
                label="Pending multiplier"
                value={token.pendingMultiplier ?? 'None reported'}
              />
              <EvidenceField
                label="Market session"
                value={sessionStatus(token.tradingCapabilities?.market)}
              />
              <EvidenceField
                label="Extended session"
                value={sessionStatus(token.tradingCapabilities?.extended)}
              />
              <EvidenceField
                label="Overnight session"
                value={sessionStatus(token.tradingCapabilities?.overnight)}
              />
              <EvidenceField
                label="Economic qualification"
                value="Not established by feed listing"
              />
            </dl>

            {sourceUrl ? (
              <a
                className="mt-5 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-accent)] hover:underline"
                href={sourceUrl}
                rel="noreferrer"
                target="_blank"
              >
                Open official Robinhood feed{' '}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            ) : null}
          </Panel>
        </div>

        <div className="col-span-12 grid gap-4 lg:col-span-4 lg:gap-5">
          <SummaryCard Icon={Database} label="Source" value="Robinhood" />
          <SummaryCard
            Icon={Blocks}
            label="Chain"
            value={String(token.chainId)}
          />
          <SummaryCard
            Icon={TrendingUp}
            label="Feed status"
            value={titleCase(token.status)}
          />
          <SummaryCard
            Icon={Clock3}
            label="Feed checked"
            value={asOf ? formatDateTime(asOf) : 'Unavailable'}
          />
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-hover)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)]">
        This token is listed in Robinhood’s official feed, but DINO has not
        found an approved directory observation for it. Feed listing alone does
        not prove the contract through independent providers, establish DEX
        liquidity, or determine whether a connected user is eligible.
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
    | undefined
) {
  if (!session) return 'Not reported';
  return `Whole: ${titleCase(session.whole)} · Fractional: ${titleCase(session.fractional)}`;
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
        {result === 'pending' ? 'Checking…' : 'Verify'}
      </button>
    </div>
  );
}

function CheckOutcome({
  result
}: {
  result: EvidenceCheckResult | 'pending' | undefined;
}) {
  if (result === undefined || result === 'pending') return null;
  if (result.status === 'match') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-[var(--dash-accent)]">
        <Check className="h-3 w-3" /> Match
      </span>
    );
  }
  if (result.status === 'mismatch') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded border border-red-500/30 bg-red-500/15 px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-red-400"
        title={`Your RPC returned ${result.actual}`}
      >
        <X className="h-3 w-3" /> Mismatch
      </span>
    );
  }
  if (result.status === 'no_contract') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded border border-red-500/30 bg-red-500/15 px-2.5 py-1 font-mono text-[9px] font-semibold uppercase tracking-widest text-red-400">
        <X className="h-3 w-3" /> No contract code
      </span>
    );
  }
  if (result.status === 'wrong_chain') {
    return (
      <span className="inline-flex items-center rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
        Wallet on chain {String(result.walletChainId)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-2.5 py-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
      Unavailable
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
