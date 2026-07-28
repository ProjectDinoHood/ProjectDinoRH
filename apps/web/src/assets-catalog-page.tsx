import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, RotateCcw, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { enumLabel, formatDateTime } from './display.js';
import { useI18n } from './i18n';
import { robinhoodStockTokenClient } from './robinhood-runtime.js';

const states = ['all', 'active', 'inactive', 'unspecified'] as const;

type DirectoryStateFilter = (typeof states)[number];

function stateFromUrl(value: string | null): DirectoryStateFilter {
  return states.includes(value as DirectoryStateFilter)
    ? (value as DirectoryStateFilter)
    : 'all';
}

export function AssetsCatalogPage() {
  const { locale, number, text } = useI18n();
  const [parameters, setParameters] = useSearchParams();
  const query = parameters.get('q')?.trim() ?? '';
  const state = stateFromUrl(parameters.get('status'));
  const afterAssetId = parameters.get('after') ?? undefined;
  const assets = useQuery({
    queryKey: ['robinhood-stock-tokens', query, state, afterAssetId],
    queryFn: () =>
      robinhoodStockTokenClient.list({
        limit: 24,
        ...(query ? { query } : {}),
        status: state,
        ...(afterAssetId ? { afterAssetId } : {})
      }),
    retry: false
  });

  function updateParameters(updates: Record<string, string | undefined>) {
    const next = new URLSearchParams(parameters);
    Object.entries(updates).forEach(([key, value]) => {
      if (value) next.set(key, value);
      else next.delete(key);
    });
    setParameters(next, { replace: true });
  }

  return (
    <>
      <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
        <div className="flex flex-col gap-3 px-4 py-3 lg:flex-row lg:items-center">
          <label className="flex h-9 flex-1 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3">
            <Search className="h-3.5 w-3.5 text-[var(--dash-t3)]" />
            <span className="sr-only">
              {text('Search Robinhood Stock Tokens', '搜索 Robinhood 股票代币')}
            </span>
            <input
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)]"
              onChange={(event) =>
                updateParameters({
                  q: event.target.value || undefined,
                  after: undefined
                })
              }
              placeholder={text(
                'Search token, symbol, or contract…',
                '搜索代币、代码或合约地址…'
              )}
              value={query}
            />
          </label>
          <div
            aria-label={text('Robinhood feed status', 'Robinhood 数据源状态')}
            className="flex max-w-full gap-1 overflow-x-auto rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] p-1"
          >
            {states.map((option) => (
              <button
                aria-pressed={state === option}
                className={
                  state === option
                    ? 'h-7 whitespace-nowrap rounded border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-3 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-accent)]'
                    : 'h-7 whitespace-nowrap rounded border border-transparent px-3 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]'
                }
                key={option}
                onClick={() =>
                  updateParameters({
                    status: option === 'all' ? undefined : option,
                    after: undefined
                  })
                }
                type="button"
              >
                {option === 'all'
                  ? text('all', '全部')
                  : enumLabel(option, locale)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-3 lg:gap-5">
        {assets.data?.items.map((asset) => (
          <div
            className="flex min-h-[260px] flex-col overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] p-4 backdrop-blur-md transition-colors hover:bg-[var(--dash-hover)] sm:p-5"
            key={asset.assetId}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-[var(--dash-t3)]">
                  {asset.symbol} · {text('chain', '链')} {asset.chainId}
                </div>
                <h2 className="mb-0 mt-3 text-xl font-bold uppercase leading-tight text-[var(--dash-text)]">
                  {asset.name}
                </h2>
              </div>
              <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-2 py-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t2)]">
                {enumLabel(asset.status, locale)}
              </span>
            </div>
            <div className="mt-7 break-all rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2 font-mono text-[10px] text-[var(--dash-t2)]">
              {asset.contractAddress}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-xs">
              <div>
                <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                  {text('Official source', '官方数据源')}
                </dt>
                <dd className="mb-0 ml-0 mt-1 font-semibold text-[var(--dash-text)]">
                  Robinhood
                </dd>
              </div>
              <div>
                <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                  {text('Economic qualification', '资产交易条件')}
                </dt>
                <dd className="mb-0 ml-0 mt-1 font-semibold text-[var(--dash-text)]">
                  {text('Not evaluated', '尚未评估')}
                </dd>
              </div>
            </dl>
            <div className="mt-auto flex items-end justify-between gap-4 pt-5">
              <time
                className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]"
                dateTime={assets.data.asOf}
              >
                {formatDateTime(assets.data.asOf, locale)}
              </time>
              <a
                aria-label={text(
                  'Open Robinhood official Stock Token feed',
                  '打开 Robinhood 官方股票代币数据源'
                )}
                className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-accent)] hover:underline"
                href={assets.data.sourceUrl}
                rel="noreferrer"
                target="_blank"
              >
                {text('Official Robinhood feed', 'Robinhood 官方数据源')}{' '}
                <ArrowUpRight className="h-3.5 w-3.5" />
              </a>
            </div>
          </div>
        ))}
      </div>

      {assets.isPending ? (
        <CatalogState>
          {text(
            'Loading Robinhood’s official live feed…',
            '正在加载 Robinhood 官方实时数据…'
          )}
        </CatalogState>
      ) : null}
      {assets.isError ? (
        <CatalogState>
          <p className="m-0">
            {text(
              'Robinhood’s official Stock Token feed is unavailable.',
              'Robinhood 官方股票代币数据暂不可用。'
            )}
          </p>
          <button
            className="mt-4 inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-2 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-text)] transition-colors hover:border-[var(--dash-accent-border)]"
            onClick={() => void assets.refetch()}
            type="button"
          >
            <RotateCcw className="h-3.5 w-3.5" /> {text('Retry', '重试')}
          </button>
        </CatalogState>
      ) : null}
      {assets.data?.items.length === 0 ? (
        <CatalogState>
          {text(
            'No Robinhood Stock Token matches this search. No token is being presented as DEX-eligible until its liquidity pool checks pass.',
            '没有符合搜索条件的 Robinhood 股票代币。流动性池检查通过前，任何代币都不会被标记为符合 DEX 交易条件。'
          )}
        </CatalogState>
      ) : null}

      {assets.data ? (
        <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-4 py-3 text-xs text-[var(--dash-t2)] backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
          <span>
            {text(
              `${number(assets.data.total)} matching Stock Tokens from Robinhood’s official live feed. DEX eligibility is evaluated separately.`,
              `Robinhood 官方实时数据中有 ${number(assets.data.total)} 个匹配的股票代币。DEX 交易条件将单独评估。`
            )}
          </span>
          <div className="flex items-center gap-4">
            <time
              className="font-mono text-[10px] text-[var(--dash-t3)]"
              dateTime={assets.data.asOf}
            >
              {formatDateTime(assets.data.asOf, locale)}
            </time>
            {assets.data.nextAfterAssetId ? (
              <button
                className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-accent)] transition-colors hover:underline"
                onClick={() =>
                  updateParameters({
                    after: assets.data?.nextAfterAssetId ?? undefined
                  })
                }
                type="button"
              >
                {text('Next', '下一页')} <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

function CatalogState({ children }: { children: ReactNode }) {
  return (
    <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-6 py-10 text-sm leading-6 text-[var(--dash-t2)] backdrop-blur-md">
      {children}
    </div>
  );
}
