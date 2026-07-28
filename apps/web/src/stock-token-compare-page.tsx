import type {
  RobinhoodStockToken,
  UniswapAnalyticsResponse
} from '@project-dino/contracts';
import { useQueries, useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  RefreshCw,
  Search,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n, type Locale } from './i18n';
import { robinhoodStockTokenClient } from './robinhood-runtime.js';
import { uniswapAnalyticsClient } from './uniswap-analytics-runtime.js';

const REFRESH_INTERVAL_MS = 30_000;
const MAX_SELECTION = 4;
const preferredDefaultSymbols = ['AAPL', 'DELL', 'NVDA'] as const;
const seriesColors = ['#ccff00', '#63d8ff', '#ff9f5a', '#d8a7ff'] as const;

function numeric(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDecimal(
  value: number | string,
  locale: Locale,
  maximumFractionDigits = 4
) {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed)) return String(value);
  return new Intl.NumberFormat(locale, {
    maximumFractionDigits,
    minimumFractionDigits: 0,
    notation: Math.abs(parsed) >= 1_000_000 ? 'compact' : 'standard'
  }).format(parsed);
}

function latestDailyMove(data: UniswapAnalyticsResponse): number | null {
  const latest = data.daily.at(-1);
  const previous = data.daily.at(-2);
  if (!latest || !previous) return null;
  const latestPrice = numeric(latest.stockTokenPriceUsdG);
  const previousPrice = numeric(previous.stockTokenPriceUsdG);
  if (previousPrice <= 0) return null;
  return ((latestPrice - previousPrice) / previousPrice) * 100;
}

function windowUsdGVolume(data: UniswapAnalyticsResponse) {
  return data.daily.reduce(
    (total, point) => total + numeric(point.usdGVolume),
    0
  );
}

function windowSwaps(data: UniswapAnalyticsResponse) {
  return data.daily.reduce((total, point) => total + point.swapCount, 0);
}

function sourceLabel(
  source: UniswapAnalyticsResponse['source'],
  locale: Locale
) {
  if (source === 'dino_dual_rpc_index') {
    return locale === 'zh-CN' ? 'DINO 双 RPC 索引' : 'DINO dual-RPC index';
  }
  return locale === 'zh-CN' ? 'Uniswap v3 子图' : 'Uniswap v3 subgraph';
}

type Comparison = Readonly<{
  asset: RobinhoodStockToken;
  data?: UniswapAnalyticsResponse;
  error: boolean;
  loading: boolean;
}>;

function MetricCell({
  children,
  unavailable = false
}: {
  children: React.ReactNode;
  unavailable?: boolean;
}) {
  return (
    <td
      className={
        unavailable
          ? 'min-w-44 border-l border-[var(--dash-border-2)] px-4 py-3 text-right font-mono text-[11px] text-[var(--dash-t3)]'
          : 'min-w-44 border-l border-[var(--dash-border-2)] px-4 py-3 text-right font-mono text-[11px] font-semibold text-[var(--dash-text)]'
      }
    >
      {children}
    </td>
  );
}

function ComparisonTable({
  comparisons
}: {
  comparisons: readonly Comparison[];
}) {
  const { locale, number, text } = useI18n();

  const renderMetric = (
    comparison: Comparison,
    value: (data: UniswapAnalyticsResponse) => React.ReactNode
  ) =>
    comparison.data ? (
      value(comparison.data)
    ) : comparison.loading ? (
      <span>{text('Loading…', '加载中…')}</span>
    ) : (
      <span>{text('Unavailable', '暂无数据')}</span>
    );

  const rows = [
    {
      label: text('Indexed pool price', '已索引的流动性池价格'),
      hint: text('USDG per token', '每枚代币的 USDG 价格'),
      value: (data: UniswapAnalyticsResponse) =>
        `${formatDecimal(data.current.stockTokenPriceUsdG, locale)} USDG`
    },
    {
      label: text('Latest daily move', '最近一个交易日变动'),
      hint: text(
        'Latest two daily VWAP observations',
        '最近两个每日成交量加权平均价观测值'
      ),
      value: (data: UniswapAnalyticsResponse) => {
        const change = latestDailyMove(data);
        if (change === null) return text('Not enough history', '历史数据不足');
        const prefix = change > 0 ? '+' : '';
        return (
          <span
            className={
              change > 0
                ? 'text-[#9bcf00]'
                : change < 0
                  ? 'text-[#ff776d]'
                  : undefined
            }
          >
            {prefix}
            {formatDecimal(change, locale, 2)}%
          </span>
        );
      }
    },
    {
      label: text('30-day USDG volume', '30 天 USDG 成交量'),
      hint: text('Indexed swap volume', '已索引的兑换成交量'),
      value: (data: UniswapAnalyticsResponse) =>
        `${formatDecimal(windowUsdGVolume(data), locale, 2)} USDG`
    },
    {
      label: text('30-day swaps', '30 天兑换笔数'),
      hint: text(
        'Indexed transactions in this window',
        '此时间窗口内已索引的交易'
      ),
      value: (data: UniswapAnalyticsResponse) =>
        number(windowSwaps(data), { maximumFractionDigits: 0 })
    },
    {
      label: text('USDG locked', '池中锁定的 USDG'),
      hint: text('Current indexed pool balance', '当前已索引的流动性池余额'),
      value: (data: UniswapAnalyticsResponse) =>
        formatDecimal(data.current.usdGLocked, locale, 2)
    },
    {
      label: text('Stock Tokens locked', '池中锁定的股票代币'),
      hint: text('Current indexed pool balance', '当前已索引的流动性池余额'),
      value: (data: UniswapAnalyticsResponse) =>
        formatDecimal(data.current.stockTokenLocked, locale, 4)
    },
    {
      label: text('Pool fee tier', '流动性池费率档位'),
      hint: text('Configured Uniswap fee', 'Uniswap 配置费率'),
      value: (data: UniswapAnalyticsResponse) =>
        `${formatDecimal(data.feeTier / 10_000, locale, 2)}%`
    },
    {
      label: text('Indexed block', '索引区块'),
      hint: text('Finalized reference block', '已最终确认的参考区块'),
      value: (data: UniswapAnalyticsResponse) =>
        `#${number(data.indexedBlock, { maximumFractionDigits: 0 })}`
    }
  ] as const;

  return (
    <div className="overflow-x-auto rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
      <table className="w-full min-w-[700px] border-collapse">
        <thead>
          <tr className="border-b border-[var(--dash-border)]">
            <th className="sticky left-0 z-10 min-w-48 bg-[var(--dash-panel)] px-4 py-4 text-left font-mono text-[9px] uppercase tracking-[0.2em] text-[var(--dash-t3)] backdrop-blur-md">
              {text('Metric', '指标')}
            </th>
            {comparisons.map((comparison, index) => (
              <th
                className="min-w-44 border-l border-[var(--dash-border-2)] px-4 py-4 text-right"
                key={comparison.asset.assetId}
              >
                <div className="flex items-center justify-end gap-2">
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: seriesColors[index] }}
                  />
                  <span className="text-sm font-bold text-[var(--dash-text)]">
                    {comparison.asset.symbol}
                  </span>
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              className="border-b border-[var(--dash-border-2)] last:border-b-0"
              key={row.label}
            >
              <th className="sticky left-0 z-10 bg-[var(--dash-panel)] px-4 py-3 text-left backdrop-blur-md">
                <span className="block text-[11px] font-semibold text-[var(--dash-text)]">
                  {row.label}
                </span>
                <span className="mt-0.5 block font-mono text-[8px] uppercase tracking-wider text-[var(--dash-t3)]">
                  {row.hint}
                </span>
              </th>
              {comparisons.map((comparison) => (
                <MetricCell
                  key={comparison.asset.assetId}
                  unavailable={!comparison.data}
                >
                  {renderMetric(comparison, row.value)}
                </MetricCell>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NormalizedTrendChart({
  comparisons
}: {
  comparisons: readonly Comparison[];
}) {
  const { date, locale, text } = useI18n();
  const series = comparisons.flatMap((comparison, index) => {
    const points = comparison.data?.daily ?? [];
    const firstPrice = numeric(points[0]?.stockTokenPriceUsdG ?? '0');
    if (points.length < 2 || firstPrice <= 0) return [];
    return [
      {
        symbol: comparison.asset.symbol,
        color: seriesColors[index],
        points: points.map((point) => ({
          timestamp: point.periodStartUnix,
          value:
            ((numeric(point.stockTokenPriceUsdG) - firstPrice) / firstPrice) *
            100
        }))
      }
    ];
  });

  if (series.length === 0) {
    return (
      <div className="flex min-h-56 items-center justify-center rounded-xl border border-dashed border-[var(--dash-border)] bg-[var(--dash-panel)] px-6 text-center text-xs text-[var(--dash-t2)]">
        {text(
          'Price history will appear when at least one selected pool has two indexed daily observations.',
          '当至少一个所选流动性池拥有两个已索引的每日价格观测值时，此处将显示价格走势。'
        )}
      </div>
    );
  }

  const width = 900;
  const height = 300;
  const inset = { top: 28, right: 20, bottom: 42, left: 60 };
  const allPoints = series.flatMap((item) => item.points);
  const minTimestamp = Math.min(...allPoints.map((point) => point.timestamp));
  const maxTimestamp = Math.max(...allPoints.map((point) => point.timestamp));
  const rawMinimum = Math.min(...allPoints.map((point) => point.value));
  const rawMaximum = Math.max(...allPoints.map((point) => point.value));
  const rawRange = rawMaximum - rawMinimum;
  const padding = rawRange === 0 ? 1 : rawRange * 0.1;
  const minimum = rawMinimum - padding;
  const maximum = rawMaximum + padding;
  const valueRange = maximum - minimum || 1;
  const timeRange = maxTimestamp - minTimestamp || 1;
  const plotWidth = width - inset.left - inset.right;
  const plotHeight = height - inset.top - inset.bottom;
  const x = (timestamp: number) =>
    inset.left + ((timestamp - minTimestamp) / timeRange) * plotWidth;
  const y = (value: number) =>
    inset.top + plotHeight - ((value - minimum) / valueRange) * plotHeight;
  const yTicks = [maximum, minimum + valueRange / 2, minimum];
  const xTicks = [minTimestamp, minTimestamp + timeRange / 2, maxTimestamp];

  return (
    <div className="rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] p-4 backdrop-blur-md sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-[var(--dash-t3)]">
            {text('Relative performance', '相对表现')}
          </div>
          <h2 className="mb-0 mt-1 text-sm font-semibold text-[var(--dash-text)]">
            {text('Indexed daily price change', '已索引的每日价格变动')}
          </h2>
          <p className="mb-0 mt-1 text-[10px] leading-4 text-[var(--dash-t2)]">
            {text(
              'Each line starts at 0% on its first available observation so unlike prices can be compared.',
              '每条曲线均以首个可用观测值为 0%，便于比较价格水平不同的资产。'
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {series.map((item) => (
            <span
              className="inline-flex items-center gap-1.5 font-mono text-[9px] text-[var(--dash-t2)]"
              key={item.symbol}
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {item.symbol}
            </span>
          ))}
        </div>
      </div>
      <svg
        aria-label={text(
          'Normalized 30-day indexed price comparison',
          '标准化的 30 天已索引价格对比图'
        )}
        className="mt-4 h-[260px] w-full overflow-visible"
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${String(width)} ${String(height)}`}
      >
        {yTicks.map((tick, index) => {
          const tickY = inset.top + (index / 2) * plotHeight;
          return (
            <g key={tick}>
              <line
                stroke="var(--dash-border-2)"
                strokeDasharray="3 6"
                vectorEffect="non-scaling-stroke"
                x1={inset.left}
                x2={width - inset.right}
                y1={tickY}
                y2={tickY}
              />
              <text
                dominantBaseline="middle"
                fill="var(--dash-t3)"
                fontFamily="monospace"
                fontSize="9"
                textAnchor="end"
                x={inset.left - 9}
                y={tickY}
              >
                {tick > 0 ? '+' : ''}
                {formatDecimal(tick, locale, 1)}%
              </text>
            </g>
          );
        })}
        {minimum < 0 && maximum > 0 ? (
          <line
            stroke="var(--dash-t2)"
            strokeOpacity="0.35"
            vectorEffect="non-scaling-stroke"
            x1={inset.left}
            x2={width - inset.right}
            y1={y(0)}
            y2={y(0)}
          />
        ) : null}
        {series.map((item) => (
          <polyline
            fill="none"
            key={item.symbol}
            points={item.points
              .map(
                (point) =>
                  `${x(point.timestamp).toFixed(2)},${y(point.value).toFixed(2)}`
              )
              .join(' ')}
            stroke={item.color}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {xTicks.map((timestamp, index) => (
          <text
            fill="var(--dash-t3)"
            fontFamily="monospace"
            fontSize="9"
            key={timestamp}
            textAnchor={index === 0 ? 'start' : index === 2 ? 'end' : 'middle'}
            x={x(timestamp)}
            y={height - 10}
          >
            {date(timestamp * 1000, {
              month: 'short',
              day: 'numeric',
              timeZone: 'UTC'
            })}
          </text>
        ))}
      </svg>
    </div>
  );
}

export function StockTokenComparePage() {
  const { date, locale, text } = useI18n();
  const [search, setSearch] = useState('');
  const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([]);
  const [selectionMessage, setSelectionMessage] = useState<string | null>(null);
  const initialized = useRef(false);

  const assets = useQuery({
    queryKey: ['robinhood-stock-tokens', 'compare'],
    queryFn: () =>
      robinhoodStockTokenClient.list({ limit: 100, status: 'active' }),
    retry: false,
    staleTime: REFRESH_INTERVAL_MS,
    refetchInterval: REFRESH_INTERVAL_MS
  });

  useEffect(() => {
    if (initialized.current || !assets.data?.items.length) return;
    initialized.current = true;
    const preferred = preferredDefaultSymbols.flatMap((symbol) => {
      const asset = assets.data.items.find((item) => item.symbol === symbol);
      return asset ? [asset.assetId] : [];
    });
    const fallbacks = assets.data.items
      .filter((asset) => !preferred.includes(asset.assetId))
      .map((asset) => asset.assetId);
    setSelectedAssetIds(
      [...preferred, ...fallbacks].slice(
        0,
        Math.min(3, assets.data.items.length)
      )
    );
  }, [assets.data]);

  const selectedAssets = useMemo(() => {
    const byId = new Map(
      (assets.data?.items ?? []).map((asset) => [asset.assetId, asset])
    );
    return selectedAssetIds.flatMap((assetId) => {
      const asset = byId.get(assetId);
      return asset ? [asset] : [];
    });
  }, [assets.data?.items, selectedAssetIds]);

  const analytics = useQueries({
    queries: selectedAssets.map((asset) => ({
      queryKey: ['uniswap-analytics', asset.assetId, 30],
      queryFn: () => uniswapAnalyticsClient.get(asset.assetId, 30),
      retry: false,
      staleTime: 15_000,
      refetchInterval: REFRESH_INTERVAL_MS
    }))
  });

  const comparisons: Comparison[] = selectedAssets.map((asset, index) => ({
    asset,
    data: analytics[index]?.data,
    error: analytics[index]?.isError ?? false,
    loading: analytics[index]?.isLoading ?? true
  }));

  const visibleAssets = (assets.data?.items ?? []).filter((asset) => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) return true;
    return (
      asset.symbol.toLowerCase().includes(normalized) ||
      asset.name.toLowerCase().includes(normalized)
    );
  });

  const fetching =
    assets.isFetching || analytics.some((query) => query.isFetching);
  const latestClientUpdate = Math.max(
    assets.dataUpdatedAt,
    ...analytics.map((query) => query.dataUpdatedAt)
  );
  const unavailableCount = comparisons.filter(
    (comparison) => comparison.error
  ).length;

  function toggleAsset(assetId: string) {
    setSelectionMessage(null);
    setSelectedAssetIds((current) => {
      if (current.includes(assetId)) {
        const availableCount = assets.data?.items.length ?? 0;
        const minimum = Math.min(2, availableCount);
        if (current.length <= minimum) {
          setSelectionMessage(
            text(
              'Keep at least two assets selected for a comparison.',
              '请至少选择两项资产进行对比。'
            )
          );
          return current;
        }
        return current.filter((value) => value !== assetId);
      }
      if (current.length >= MAX_SELECTION) {
        setSelectionMessage(
          text(
            'You can compare up to four assets at once.',
            '一次最多可对比四项资产。'
          )
        );
        return current;
      }
      return [...current, assetId];
    });
  }

  async function refreshAll() {
    await Promise.all([
      assets.refetch(),
      ...analytics.map((query) => query.refetch())
    ]);
  }

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
        <div className="flex flex-col gap-3 border-b border-[var(--dash-border)] px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-[var(--dash-t3)]">
              {text('Asset selection', '选择资产')}
            </div>
            <p className="mb-0 mt-1 text-xs leading-5 text-[var(--dash-t2)]">
              {text(
                'Choose two to four active Stock Tokens.',
                '请选择两至四项处于活跃状态的股票代币。'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2 font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t2)]"
              role="status"
            >
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--dash-accent)] opacity-40" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--dash-accent)]" />
              </span>
              {text('Checks every 30 seconds', '每 30 秒检查一次')}
            </span>
            <button
              className="inline-flex h-9 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)] disabled:opacity-50"
              disabled={fetching}
              onClick={() => void refreshAll()}
              type="button"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${fetching ? 'animate-spin' : ''}`}
              />
              {text('Refresh now', '立即刷新')}
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5">
          <label className="flex h-10 items-center gap-2 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3">
            <Search className="h-3.5 w-3.5 text-[var(--dash-t3)]" />
            <span className="sr-only">
              {text('Search assets to compare', '搜索要对比的资产')}
            </span>
            <input
              className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)]"
              onChange={(event) => setSearch(event.target.value)}
              placeholder={text(
                'Search by company or symbol…',
                '按公司名称或代码搜索…'
              )}
              value={search}
            />
            {search ? (
              <button
                aria-label={text('Clear search', '清除搜索')}
                className="text-[var(--dash-t3)] hover:text-[var(--dash-text)]"
                onClick={() => setSearch('')}
                type="button"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </label>

          {assets.isLoading ? (
            <div
              className="mt-4 rounded-md border border-dashed border-[var(--dash-border)] px-4 py-8 text-center text-xs text-[var(--dash-t2)]"
              role="status"
            >
              {text(
                'Loading the official token directory…',
                '正在加载官方代币目录…'
              )}
            </div>
          ) : assets.isError ? (
            <div
              className="mt-4 flex items-start gap-3 rounded-md border border-[#ff776d]/30 bg-[#ff776d]/5 px-4 py-4 text-xs leading-5 text-[var(--dash-t2)]"
              role="alert"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#ff776d]" />
              {text(
                'The official Stock Token directory is unavailable, so DINO cannot build a comparison.',
                '官方股票代币目录暂不可用，因此 DINO 无法生成对比。'
              )}
            </div>
          ) : (
            <div className="mt-4 max-h-52 overflow-y-auto rounded-md border border-[var(--dash-border)] p-2">
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                {visibleAssets.map((asset) => {
                  const selected = selectedAssetIds.includes(asset.assetId);
                  return (
                    <button
                      aria-label={text(
                        `${selected ? 'Remove' : 'Select'} ${asset.symbol}`,
                        `${selected ? '移除' : '选择'} ${asset.symbol}`
                      )}
                      aria-pressed={selected}
                      className={
                        selected
                          ? 'flex min-w-0 items-center justify-between gap-3 rounded-md border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-3 py-2.5 text-left'
                          : 'flex min-w-0 items-center justify-between gap-3 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2.5 text-left transition-colors hover:border-[var(--dash-accent-border)]'
                      }
                      key={asset.assetId}
                      onClick={() => toggleAsset(asset.assetId)}
                      type="button"
                    >
                      <span className="min-w-0">
                        <strong className="block text-xs text-[var(--dash-text)]">
                          {asset.symbol}
                        </strong>
                        <span className="block truncate text-[9px] text-[var(--dash-t3)]">
                          {asset.name.replace(/\s*•\s*Robinhood Token$/i, '')}
                        </span>
                      </span>
                      <span
                        className={
                          selected
                            ? 'flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--dash-accent)] text-[#0a0a0a]'
                            : 'h-5 w-5 shrink-0 rounded-full border border-[var(--dash-border)]'
                        }
                      >
                        {selected ? <Check className="h-3 w-3" /> : null}
                      </span>
                    </button>
                  );
                })}
              </div>
              {visibleAssets.length === 0 ? (
                <p className="mb-0 px-3 py-6 text-center text-xs text-[var(--dash-t2)]">
                  {text(
                    'No matching active assets.',
                    '没有符合条件的活跃资产。'
                  )}
                </p>
              ) : null}
            </div>
          )}

          <div className="mt-3 flex min-h-5 items-center justify-between gap-3">
            <span className="font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t3)]">
              {text(
                `${selectedAssets.length} of ${MAX_SELECTION} selected`,
                `已选择 ${selectedAssets.length} 项，最多 ${MAX_SELECTION} 项`
              )}
            </span>
            {selectionMessage ? (
              <span
                className="text-right text-[10px] text-[#ff9f5a]"
                role="alert"
              >
                {selectionMessage}
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {selectedAssets.length > 0 ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {comparisons.map((comparison, index) => (
              <article
                className="flex min-h-32 flex-col rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] p-4 backdrop-blur-md"
                key={comparison.asset.assetId}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: seriesColors[index] }}
                      />
                      <h2 className="mb-0 text-lg font-bold text-[var(--dash-text)]">
                        {comparison.asset.symbol}
                      </h2>
                    </div>
                    <p className="mb-0 mt-1 line-clamp-1 text-[10px] text-[var(--dash-t2)]">
                      {comparison.asset.name.replace(
                        /\s*•\s*Robinhood Token$/i,
                        ''
                      )}
                    </p>
                  </div>
                  <Link
                    aria-label={text(
                      `Open ${comparison.asset.symbol} asset details`,
                      `打开 ${comparison.asset.symbol} 资产详情`
                    )}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--dash-border)] text-[var(--dash-t2)] hover:text-[var(--dash-text)]"
                    to={`/dashboard/explorer?asset=${encodeURIComponent(comparison.asset.assetId)}`}
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
                <div className="mt-auto pt-4">
                  {comparison.data ? (
                    <>
                      <strong className="block font-mono text-base text-[var(--dash-text)]">
                        {formatDecimal(
                          comparison.data.current.stockTokenPriceUsdG,
                          locale
                        )}{' '}
                        USDG
                      </strong>
                      <span className="mt-1 block font-mono text-[8px] uppercase tracking-wider text-[var(--dash-t3)]">
                        {text('Indexed pool price', '已索引的流动性池价格')}
                      </span>
                    </>
                  ) : comparison.loading ? (
                    <span className="text-xs text-[var(--dash-t2)]">
                      {text('Loading market data…', '正在加载市场数据…')}
                    </span>
                  ) : (
                    <span className="text-xs text-[#ff9f5a]">
                      {text('No indexed pool data', '暂无已索引的流动性池数据')}
                    </span>
                  )}
                </div>
              </article>
            ))}
          </div>

          <NormalizedTrendChart comparisons={comparisons} />
          <ComparisonTable comparisons={comparisons} />

          <section className="grid gap-3 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] p-4 text-[10px] leading-5 text-[var(--dash-t2)] backdrop-blur-md sm:grid-cols-2 sm:p-5">
            <div>
              <span className="block font-mono text-[8px] uppercase tracking-[0.18em] text-[var(--dash-t3)]">
                {text('Freshness', '数据时效')}
              </span>
              <span className="mt-1 block">
                {latestClientUpdate > 0
                  ? text(
                      `Checked ${date(latestClientUpdate, {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}.`,
                      `检查时间：${date(latestClientUpdate, {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit'
                      })}。`
                    )
                  : text('Waiting for the first check.', '正在等待首次检查。')}
                {unavailableCount > 0
                  ? text(
                      ` ${unavailableCount} selected market${unavailableCount === 1 ? '' : 's'} returned no current analytics.`,
                      ` ${unavailableCount} 个所选市场暂无分析数据。`
                    )
                  : ''}
              </span>
            </div>
            <div>
              <span className="block font-mono text-[8px] uppercase tracking-[0.18em] text-[var(--dash-t3)]">
                {text('Source boundary', '数据来源边界')}
              </span>
              <span className="mt-1 block">
                {comparisons
                  .flatMap((comparison) =>
                    comparison.data
                      ? [sourceLabel(comparison.data.source, locale)]
                      : []
                  )
                  .filter(
                    (value, index, values) => values.indexOf(value) === index
                  )
                  .join(' · ') || text('No source returned', '暂无数据来源')}
                {text('. ', '。')}
                {text(
                  'These are finalized historical observations, not executable quotes, forecasts, or recommendations.',
                  '这些数据是已最终确认的历史观测值，并非可执行报价、预测或投资建议。'
                )}
              </span>
            </div>
          </section>
        </>
      ) : null}
    </div>
  );
}
