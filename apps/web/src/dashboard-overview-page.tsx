import { useQuery } from '@tanstack/react-query';
import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getNetworkStatus } from './api.js';
import { directoryClient } from './directory-runtime.js';
import { robinhoodStockTokenClient } from './robinhood-runtime.js';
import { formatDateTime } from './display.js';

/* ------------------------------------------------------------------ */
/* Shared primitives                                                   */
/* ------------------------------------------------------------------ */

type Tone = 'ok' | 'warn' | 'off';

const toneColor: Record<Tone, string> = {
  ok: 'var(--dash-accent)',
  warn: '#f0b429',
  off: 'var(--dash-t3)'
};

function Dot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
      style={{ background: toneColor[tone] }}
    />
  );
}

function titleCase(value: string) {
  return value
    .replaceAll('_', ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}

function companyName(name: string) {
  const [head] = name.split('•');
  return head?.trim() || name;
}

function shortContract(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function Panel({
  title,
  count,
  action,
  children,
  className = ''
}: {
  title: string;
  count?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md ${className}`}
    >
      <div className="flex items-center justify-between gap-3 border-b border-[var(--dash-border-2)] px-4 py-3">
        <div className="flex items-center gap-2.5">
          <h3 className="text-sm font-semibold text-[var(--dash-text)]">
            {title}
          </h3>
          {count !== undefined ? (
            <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--dash-t2)]">
              {count}
            </span>
          ) : null}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function StatusRow({
  label,
  value,
  tone,
  testId
}: {
  label: string;
  value: string;
  tone: Tone;
  testId?: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <Dot tone={tone} />
      <span className="flex-1 text-[12.5px] text-[var(--dash-t2)]">
        {label}
      </span>
      <span
        className="font-mono text-[11px] tabular-nums text-[var(--dash-text)]"
        data-testid={testId}
      >
        {value}
      </span>
    </div>
  );
}

function StatePanel({ children }: { children: ReactNode }) {
  return (
    <div className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Live clock + trading-session engine (all derived from the clock)    */
/* ------------------------------------------------------------------ */

function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

type EtParts = {
  weekday: number; // 0 = Sunday
  minutes: number; // minutes since midnight ET
  clock: string; // HH:MM:SS
  dateLabel: string;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function getEtParts(now: Date): EtParts {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    hour12: false,
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? '';
  const hour = Number(get('hour')) % 24;
  const minute = Number(get('minute'));
  const second = get('second');
  return {
    weekday: Math.max(0, WEEKDAYS.indexOf(get('weekday'))),
    minutes: hour * 60 + minute,
    clock: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${second}`,
    dateLabel: `${get('weekday')} ${get('month')} ${get('day')}, ${get('year')}`
  };
}

const SEGMENTS = [
  { key: 'overnight-a', label: 'Overnight', from: 0, to: 240 },
  { key: 'pre', label: 'Pre-market', from: 240, to: 570 },
  { key: 'market', label: 'Market', from: 570, to: 960 },
  { key: 'after', label: 'After-hours', from: 960, to: 1200 },
  { key: 'overnight-b', label: 'Overnight', from: 1200, to: 1440 }
] as const;

function isClosed(weekday: number, minutes: number) {
  // 24/5 window: closes Fri 20:00 ET, reopens Sun 20:00 ET.
  if (weekday === 6) return true;
  if (weekday === 5 && minutes >= 1200) return true;
  if (weekday === 0 && minutes < 1200) return true;
  return false;
}

function minutesUntilSundayOpen(weekday: number, minutes: number) {
  if (weekday === 5) return 1440 - minutes + 1440 + 1200;
  if (weekday === 6) return 1440 - minutes + 1200;
  return 1200 - minutes; // Sunday before 20:00
}

function formatSpan(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, '0')}m`;
}

function sessionState(weekday: number, minutes: number) {
  if (isClosed(weekday, minutes)) {
    return {
      label: 'Closed',
      tone: 'off' as Tone,
      detail: `Overnight opens in ${formatSpan(minutesUntilSundayOpen(weekday, minutes))}`
    };
  }
  const segment =
    SEGMENTS.find((s) => minutes >= s.from && minutes < s.to) ?? SEGMENTS[0];
  const next = SEGMENTS.find((s) => s.from === segment.to);
  const nextLabel = next ? next.label : 'Overnight';
  return {
    label: segment.label,
    tone: (segment.key === 'market' ? 'ok' : 'warn') as Tone,
    detail: `${nextLabel} in ${formatSpan(segment.to - minutes)}`
  };
}

function relativeLabel(iso: string, now: Date) {
  const seconds = Math.max(
    0,
    Math.floor((now.getTime() - new Date(iso).getTime()) / 1000)
  );
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m ago`;
}

/* ------------------------------------------------------------------ */
/* Hero: session clock + 24h timeline                                  */
/* ------------------------------------------------------------------ */

function SessionHero({
  tokenTotal,
  feedAsOf,
  networkValue,
  networkTone
}: {
  tokenTotal: string;
  feedAsOf: string | undefined;
  networkValue: string;
  networkTone: Tone;
}) {
  const now = useNow(1000);
  const et = getEtParts(now);
  const closed = isClosed(et.weekday, et.minutes);
  const state = sessionState(et.weekday, et.minutes);
  const needle = (et.minutes / 1440) * 100;

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
      <div className="flex flex-col gap-5 px-4 pt-4 sm:px-5 sm:pt-5 lg:flex-row lg:items-start lg:justify-between">
        {/* Clock */}
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--dash-t3)]">
            Session clock · New York
          </div>
          <div className="mt-1.5 flex items-baseline gap-3">
            <span className="font-mono text-[40px] font-semibold leading-none tabular-nums tracking-tight text-[var(--dash-text)] sm:text-[46px]">
              {et.clock}
            </span>
            <span className="hidden font-mono text-[11px] text-[var(--dash-t3)] sm:inline">
              ET
            </span>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <Dot tone={state.tone} />
            <span className="text-[13px] font-medium text-[var(--dash-text)]">
              {state.label}
            </span>
            <span className="text-[12px] text-[var(--dash-t3)]">
              · {state.detail}
            </span>
          </div>
          <div className="mt-1 font-mono text-[10.5px] text-[var(--dash-t3)]">
            {et.dateLabel}
          </div>
        </div>

        {/* Right stats */}
        <div className="grid grid-cols-3 gap-2.5 lg:w-[380px]">
          <HeroStat label="Tokens" value={tokenTotal} />
          <HeroStat
            label="Feed"
            value={feedAsOf ? relativeLabel(feedAsOf, now) : '—'}
            title={feedAsOf ? formatDateTime(feedAsOf) : undefined}
          />
          <HeroStat
            label="Network"
            tone={networkTone}
            value={networkValue}
            testId="network-state"
          />
        </div>
      </div>

      {/* 24h timeline */}
      <div className="px-4 pb-4 pt-5 sm:px-5 sm:pb-5">
        <div className="relative">
          <div
            className={`flex h-[10px] w-full overflow-hidden rounded-full ${closed ? 'opacity-50' : ''}`}
          >
            {SEGMENTS.map((segment) => {
              const width = ((segment.to - segment.from) / 1440) * 100;
              const active =
                !closed &&
                et.minutes >= segment.from &&
                et.minutes < segment.to;
              const market = segment.key === 'market';
              return (
                <div
                  key={segment.key}
                  style={{
                    width: `${width}%`,
                    background: active
                      ? 'var(--dash-accent)'
                      : market
                        ? 'color-mix(in srgb, var(--dash-accent) 22%, transparent)'
                        : 'var(--dash-hover)'
                  }}
                  className="h-full border-r border-[var(--dash-surface)] last:border-r-0"
                />
              );
            })}
          </div>
          {/* Needle */}
          <div
            className="absolute -top-[5px] h-[20px] w-[2px] rounded-full transition-[left] duration-1000"
            style={{
              left: `${needle}%`,
              background: closed ? 'var(--dash-t3)' : 'var(--dash-accent)',
              boxShadow: closed
                ? 'none'
                : '0 0 10px color-mix(in srgb, var(--dash-accent) 85%, transparent)'
            }}
          />
        </div>
        <div className="mt-2 hidden md:flex">
          {SEGMENTS.map((segment) => (
            <span
              key={segment.key}
              style={{
                width: `${((segment.to - segment.from) / 1440) * 100}%`
              }}
              className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--dash-t3)]"
            >
              {segment.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function HeroStat({
  label,
  value,
  tone,
  testId,
  title
}: {
  label: string;
  value: string;
  tone?: Tone;
  testId?: string;
  title?: string;
}) {
  return (
    <div
      className="rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2.5"
      title={title}
    >
      <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--dash-t3)]">
        {tone ? <Dot tone={tone} /> : null}
        {label}
      </div>
      <div
        className="mt-1 truncate font-mono text-[13px] font-semibold tabular-nums text-[var(--dash-text)]"
        data-testid={testId}
      >
        {value}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Order route — animated flow diagram                                 */
/* ------------------------------------------------------------------ */

function RouteNode({
  label,
  sub,
  tone
}: {
  label: string;
  sub: string;
  tone: Tone;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2.5 rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-2">
      <Dot tone={tone} />
      <div>
        <div className="text-[12px] font-semibold leading-none text-[var(--dash-text)]">
          {label}
        </div>
        <div className="mt-1 font-mono text-[9px] leading-none text-[var(--dash-t3)]">
          {sub}
        </div>
      </div>
    </div>
  );
}

function RouteTrack({ live }: { live: boolean }) {
  return (
    <div className="relative h-px min-w-[24px] flex-1 bg-[var(--dash-border)]">
      {live ? (
        <>
          <span
            className="dash-route-pulse absolute -top-[1.5px] h-[4px] w-[4px] rounded-full bg-[var(--dash-accent)]"
            style={{
              boxShadow:
                '0 0 6px color-mix(in srgb, var(--dash-accent) 85%, transparent)'
            }}
          />
          <span
            className="dash-route-pulse absolute -top-[1.5px] h-[4px] w-[4px] rounded-full bg-[var(--dash-accent)]"
            style={{
              boxShadow:
                '0 0 6px color-mix(in srgb, var(--dash-accent) 85%, transparent)',
              animationDelay: '1.3s'
            }}
          />
        </>
      ) : null}
    </div>
  );
}

function RouteGate({ open }: { open: boolean }) {
  return (
    <div
      className="flex shrink-0 flex-col items-center gap-1"
      title={
        open
          ? 'Execution gate open'
          : 'Execution gate — fail-closed until every production gate passes'
      }
    >
      <div
        className="flex h-8 w-8 items-center justify-center rounded-md border transition-colors"
        style={{
          borderColor: open
            ? 'color-mix(in srgb, var(--dash-accent) 50%, transparent)'
            : 'color-mix(in srgb, #f0b429 45%, transparent)'
        }}
      >
        <div
          className="flex items-center transition-all"
          style={{ gap: open ? '8px' : '2px' }}
        >
          <span
            className="h-3.5 w-[2px] rounded-full"
            style={{ background: open ? 'var(--dash-accent)' : '#f0b429' }}
          />
          <span
            className="h-3.5 w-[2px] rounded-full"
            style={{ background: open ? 'var(--dash-accent)' : '#f0b429' }}
          />
        </div>
      </div>
      <span className="font-mono text-[8.5px] uppercase tracking-[0.12em] text-[var(--dash-t3)]">
        gate
      </span>
    </div>
  );
}

function OrderRoute({
  accessEnabled,
  chainId
}: {
  accessEnabled: boolean | undefined;
  chainId: number | undefined;
}) {
  const open = accessEnabled === true;
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
      <div className="flex items-center justify-between gap-3 border-b border-[var(--dash-border-2)] px-4 py-3 sm:px-5">
        <h3 className="text-sm font-semibold text-[var(--dash-text)]">
          Order route
        </h3>
        <span
          className="font-mono text-[10px] uppercase tracking-[0.12em]"
          style={{ color: open ? 'var(--dash-accent)' : 'var(--dash-t3)' }}
        >
          {open ? 'Live' : 'Fail-closed until every gate passes'}
        </span>
      </div>
      <div className="overflow-x-auto px-4 py-4 sm:px-5">
        <div className="flex min-w-[720px] items-center gap-3">
          <RouteNode
            label="Your wallet"
            sub="self-custody · you sign"
            tone="ok"
          />
          <RouteTrack live />
          <RouteNode label="DINO router" sub="validates · bounds" tone="ok" />
          <RouteTrack live />
          <RouteGate open={open} />
          <RouteTrack live={open} />
          <RouteNode
            label="Liquidity pool"
            sub="direct on-chain quote"
            tone={open ? 'ok' : 'off'}
          />
          <RouteTrack live={open} />
          <RouteNode
            label="Robinhood Chain"
            sub={chainId ? `settlement · ${chainId}` : 'settlement'}
            tone={open ? 'ok' : 'off'}
          />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Robinhood Chain live telemetry (public Blockscout API)              */
/* ------------------------------------------------------------------ */

const EXPLORER_BASE = 'https://robinhoodchain.blockscout.com';

type BsStats = {
  average_block_time?: number;
  transactions_today?: string;
  gas_prices?: { fast?: number; average?: number } | null;
};

type BsBlock = {
  height: number;
  timestamp: string;
  transactions_count?: number | null;
  transaction_count?: number | null;
};

type BsTx = {
  hash: string;
  method?: string | null;
  timestamp: string;
  status?: string | null;
  value?: string | null;
  exchange_rate?: string | null;
  transaction_types?: string[] | null;
  from?: { hash?: string | null; name?: string | null } | null;
  to?: { hash?: string | null; name?: string | null } | null;
};

const METHOD_LABELS: Record<string, string> = {
  approve: 'Token approval',
  transfer: 'Token transfer',
  transferFrom: 'Token transfer',
  multicall: 'Swap · multicall',
  swap: 'Swap',
  execute: 'Execute order',
  mint: 'Mint',
  deposit: 'Deposit',
  withdraw: 'Withdraw'
};

function txTitle(tx: BsTx, resolvedTarget?: string | null) {
  const method = tx.method && !tx.method.startsWith('0x') ? tx.method : null;
  const types = tx.transaction_types ?? [];
  const base = method
    ? (METHOD_LABELS[method] ?? `${method}()`)
    : types.includes('token_transfer')
      ? 'Token transfer'
      : types.includes('coin_transfer')
        ? 'ETH transfer'
        : types.includes('contract_creation')
          ? 'Contract deployed'
          : 'Contract call';
  const target =
    resolvedTarget ||
    tx.to?.name ||
    (tx.to?.hash ? shortContract(tx.to.hash) : null);
  return target ? `${base} → ${target}` : base;
}

function weiToEth(wei?: string | null) {
  if (!wei) return 0;
  const numeric = Number(wei);
  return Number.isFinite(numeric) ? numeric / 1e18 : 0;
}

function formatEthAmount(eth: number) {
  if (eth === 0) return '0 ETH';
  if (eth < 0.0001) return '<0.0001 ETH';
  if (eth < 1) return `${eth.toFixed(4)} ETH`;
  if (eth < 1000) return `${eth.toFixed(3)} ETH`;
  return `${Math.round(eth).toLocaleString()} ETH`;
}

function formatUsdAmount(usd: number) {
  if (usd >= 1000) return `$${Math.round(usd).toLocaleString()}`;
  if (usd >= 0.01) return `$${usd.toFixed(2)}`;
  return '<$0.01';
}

async function fetchExplorerJson<T>(path: string): Promise<T> {
  const response = await fetch(`${EXPLORER_BASE}/api/v2${path}`);
  if (!response.ok) throw new Error(`explorer_${String(response.status)}`);
  return (await response.json()) as T;
}

function LiveBadge({ on }: { on: boolean }) {
  return (
    <span
      className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.12em]"
      style={{ color: on ? 'var(--dash-accent)' : 'var(--dash-t3)' }}
    >
      <Dot tone={on ? 'ok' : 'off'} /> live
    </span>
  );
}

function blockTxCount(block: BsBlock) {
  return block.transactions_count ?? block.transaction_count ?? 0;
}

function ChainPulse({
  stats,
  blocks,
  error
}: {
  stats: BsStats | undefined;
  blocks: BsBlock[] | undefined;
  error: boolean;
}) {
  const series = (blocks ?? []).slice(0, 40).reverse();
  const counts = series.map(blockTxCount);
  const n = counts.length;
  const latest = series.at(-1);
  const max = Math.max(...counts, 1);

  let cadence: string | undefined;
  const firstTs = series[0]?.timestamp;
  const lastTs = series[n - 1]?.timestamp;
  if (n >= 2 && firstTs && lastTs) {
    const ms = Math.max(
      0,
      (new Date(lastTs).getTime() - new Date(firstTs).getTime()) / (n - 1)
    );
    cadence = ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;
  }

  const width = 100;
  const height = 34;
  const points = counts.map((count, index) => {
    const x = n === 1 ? 0 : (index / (n - 1)) * width;
    const y = height - 3 - (count / max) * (height - 9);
    return [x, y] as const;
  });
  const line = points
    .map(
      ([x, y], index) =>
        `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`
    )
    .join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  const tip = points.at(-1);

  return (
    <Panel action={<LiveBadge on={n > 0} />} title="Chain pulse">
      {n === 0 ? (
        <StatePanel>
          {error ? 'Chain telemetry is unavailable.' : 'Listening for blocks…'}
        </StatePanel>
      ) : (
        <>
          <div className="flex items-end justify-between gap-4 px-4 pt-3">
            <div>
              <div className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--dash-t3)]">
                Block height
              </div>
              <div className="mt-1 font-mono text-[22px] font-semibold leading-none tabular-nums text-[var(--dash-text)]">
                {latest ? latest.height.toLocaleString() : '—'}
              </div>
            </div>
            <div className="pb-0.5 text-right font-mono text-[9.5px] text-[var(--dash-t3)]">
              txs per block · last {n} blocks
            </div>
          </div>
          <div className="px-4 pb-1 pt-3">
            <svg
              aria-hidden="true"
              className="h-[84px] w-full"
              preserveAspectRatio="none"
              viewBox={`0 0 ${width} ${height}`}
            >
              <path d={area} fill="var(--dash-accent-dim)" />
              <path
                d={line}
                fill="none"
                stroke="var(--dash-accent)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              {tip ? (
                <circle
                  cx={tip[0]}
                  cy={tip[1]}
                  fill="var(--dash-accent)"
                  r="1.4"
                />
              ) : null}
            </svg>
          </div>
          <div className="grid grid-cols-3 divide-x divide-[var(--dash-border-2)] border-t border-[var(--dash-border-2)]">
            <PulseStat label="Block cadence" value={cadence ?? '—'} />
            <PulseStat
              label="Txs today"
              value={
                stats?.transactions_today
                  ? Number(stats.transactions_today).toLocaleString()
                  : '—'
              }
            />
            <PulseStat
              label="Gas · fast"
              value={
                stats?.gas_prices?.fast === undefined ||
                stats.gas_prices?.fast === null
                  ? '—'
                  : `${String(stats.gas_prices.fast)} gwei`
              }
            />
          </div>
        </>
      )}
    </Panel>
  );
}

function PulseStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-4 py-2.5">
      <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--dash-t3)]">
        {label}
      </div>
      <div className="mt-1 truncate font-mono text-[12px] font-semibold tabular-nums text-[var(--dash-text)]">
        {value}
      </div>
    </div>
  );
}

function ChainActivity({
  txs,
  error,
  tokenIndex
}: {
  txs: BsTx[] | undefined;
  error: boolean;
  tokenIndex: Map<string, string>;
}) {
  const now = useNow(1000);
  // Hide per-block ArbOS system transactions — real, but pure chain noise.
  const rows = (txs ?? [])
    .filter((tx) => tx.to?.name !== 'ArbOS' && tx.method !== 'startBlock')
    .slice(0, 6);
  return (
    <Panel
      action={
        <span className="flex items-center gap-2">
          <span className="rounded border border-[var(--dash-border)] bg-[var(--dash-hover)] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t2)]">
            Robinhood Chain
          </span>
          <LiveBadge on={rows.length > 0} />
        </span>
      }
      title="Chain activity"
    >
      {rows.length === 0 ? (
        <StatePanel>
          {error
            ? 'Chain activity is unavailable.'
            : 'Listening for transactions…'}
        </StatePanel>
      ) : null}
      <div className="divide-y divide-[var(--dash-border-2)]">
        {rows.map((tx) => {
          const eth = weiToEth(tx.value);
          const rate = Number(tx.exchange_rate);
          const usd =
            eth > 0 && Number.isFinite(rate) && rate > 0 ? eth * rate : null;
          const age = relativeLabel(tx.timestamp, now);
          return (
            <a
              className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--dash-hover)]"
              href={`${EXPLORER_BASE}/tx/${tx.hash}`}
              key={tx.hash}
              rel="noreferrer"
              target="_blank"
            >
              <Dot tone={tx.status === 'ok' ? 'ok' : 'warn'} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium text-[var(--dash-text)]">
                  {txTitle(
                    tx,
                    tx.to?.hash
                      ? (tokenIndex.get(tx.to.hash.toLowerCase()) ?? null)
                      : null
                  )}
                </span>
                <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--dash-t3)]">
                  {tx.hash.slice(0, 10)}…{tx.hash.slice(-6)}
                  {tx.from?.hash
                    ? ` · from ${shortContract(tx.from.hash)}`
                    : ''}
                </span>
              </span>
              <span className="shrink-0 text-right">
                <span
                  className="block font-mono text-[11px] tabular-nums"
                  style={{
                    color: eth > 0 ? 'var(--dash-text)' : 'var(--dash-t3)'
                  }}
                >
                  {eth === 0 &&
                  (tx.transaction_types ?? []).includes('token_transfer')
                    ? 'tokens'
                    : formatEthAmount(eth)}
                </span>
                <span className="mt-0.5 block font-mono text-[9.5px] tabular-nums text-[var(--dash-t3)]">
                  {usd ? `${formatUsdAmount(usd)} · ${age}` : age}
                </span>
              </span>
            </a>
          );
        })}
      </div>
      {rows.length > 0 ? (
        <div className="border-t border-[var(--dash-border-2)] px-4 py-2 font-mono text-[10px] text-[var(--dash-t3)]">
          Robinhood Chain · public explorer data
        </div>
      ) : null}
    </Panel>
  );
}

/* ------------------------------------------------------------------ */
/* Token board                                                         */
/* ------------------------------------------------------------------ */

function SessionLetters({
  capabilities
}: {
  capabilities:
    | {
        market: { whole: string };
        extended: { whole: string };
        overnight: { whole: string };
      }
    | null
    | undefined;
}) {
  const items = [
    { letter: 'M', on: capabilities?.market?.whole === 'tradable' },
    { letter: 'E', on: capabilities?.extended?.whole === 'tradable' },
    { letter: 'O', on: capabilities?.overnight?.whole === 'tradable' }
  ];
  return (
    <span className="font-mono text-[10px] tracking-[0.2em]">
      {items.map((item) => (
        <span
          key={item.letter}
          style={{ color: item.on ? 'var(--dash-accent)' : 'var(--dash-t3)' }}
        >
          {item.letter}
        </span>
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

export function DashboardOverviewPage() {
  const assets = useQuery({
    queryKey: ['directory-assets-overview'],
    queryFn: () => directoryClient.list({ limit: 24 }),
    retry: false
  });
  const feed = useQuery({
    queryKey: ['overview-stock-tokens'],
    queryFn: () => robinhoodStockTokenClient.list({ limit: 100 }),
    retry: false
  });
  const network = useQuery({
    queryKey: ['network'],
    queryFn: getNetworkStatus
  });
  const chainStats = useQuery({
    queryKey: ['chain-stats'],
    queryFn: () => fetchExplorerJson<BsStats>('/stats'),
    refetchInterval: 30_000,
    retry: false
  });
  const chainBlocks = useQuery({
    queryKey: ['chain-blocks'],
    queryFn: async () => {
      const data = await fetchExplorerJson<{ items?: BsBlock[] } | BsBlock[]>(
        '/blocks'
      );
      return Array.isArray(data) ? data : (data.items ?? []);
    },
    refetchInterval: 6_000,
    retry: false
  });
  const chainTxs = useQuery({
    queryKey: ['chain-activity'],
    queryFn: async () => {
      const data = await fetchExplorerJson<{ items?: BsTx[] } | BsTx[]>(
        '/main-page/transactions'
      );
      return Array.isArray(data) ? data : (data.items ?? []);
    },
    refetchInterval: 6_000,
    retry: false
  });

  const observedCount = assets.data?.items.length;
  const verifiedCount = assets.data?.items.filter(
    (asset) => asset.state === 'verified'
  ).length;

  const tokens = feed.data?.items ?? [];
  const tokenTotal = feed.data?.total ?? tokens.length;
  const pendingActions = tokens.filter(
    (token) => token.pendingMultiplier !== null
  ).length;
  const chainId = tokens[0]?.chainId;
  // Resolve tx destinations to listed stock tokens by contract address.
  const tokenIndex = new Map(
    tokens.map((token) => [
      token.contractAddress.toLowerCase(),
      `${token.symbol} · ${companyName(token.name)}`
    ])
  );

  const networkValue = network.data
    ? titleCase(network.data.status)
    : network.isError
      ? 'Unavailable'
      : 'Checking';
  const networkTone: Tone =
    network.data?.status === 'healthy'
      ? 'ok'
      : network.isError
        ? 'off'
        : 'warn';
  const accessEnabled = network.data?.accessEnabled;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      <SessionHero
        feedAsOf={feed.data?.asOf}
        networkTone={networkTone}
        networkValue={networkValue}
        tokenTotal={feed.data ? tokenTotal.toLocaleString() : '—'}
      />

      <OrderRoute accessEnabled={accessEnabled} chainId={chainId} />

      <div className="grid grid-cols-12 items-stretch gap-4 lg:gap-5">
        {/* Token board */}
        <section className="col-span-12 flex lg:col-span-7">
          <Panel
            className="h-full w-full"
            count={feed.data ? tokenTotal.toLocaleString() : undefined}
            title="Token board"
            action={
              <Link
                className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
                to="/dashboard/disputes"
              >
                Trade <ArrowUpRight className="h-3 w-3" />
              </Link>
            }
          >
            <div className="grid grid-cols-[minmax(0,1fr)_64px_72px] gap-3 border-b border-[var(--dash-border-2)] px-4 py-2 font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--dash-t3)]">
              <span>Token</span>
              <span className="text-right">Sessions</span>
              <span className="text-right">Status</span>
            </div>
            {feed.isPending ? (
              <StatePanel>Loading the live token feed…</StatePanel>
            ) : null}
            {feed.isError ? (
              <StatePanel>The live token feed is unavailable.</StatePanel>
            ) : null}
            <div className="divide-y divide-[var(--dash-border-2)]">
              {tokens.slice(0, 8).map((token) => (
                <Link
                  className="grid grid-cols-[minmax(0,1fr)_64px_72px] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[var(--dash-hover)]"
                  key={token.assetId}
                  to={`/dashboard/explorer?asset=${encodeURIComponent(token.assetId)}`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] font-mono text-[10px] font-semibold text-[var(--dash-accent)]">
                      {token.symbol.slice(0, 3)}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-[var(--dash-text)]">
                        {companyName(token.name)}
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--dash-t3)]">
                        {token.symbol} · {shortContract(token.contractAddress)}
                      </span>
                    </span>
                  </span>
                  <span className="text-right">
                    <SessionLetters capabilities={token.tradingCapabilities} />
                  </span>
                  <span className="text-right font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t3)]">
                    {token.status}
                  </span>
                </Link>
              ))}
            </div>

            {/* Catalog matrix — every listed token, one dot each */}
            {tokens.length > 0 ? (
              <div className="border-t border-[var(--dash-border-2)] px-4 py-3">
                <div className="flex flex-wrap gap-[3px]">
                  {tokens.map((token) => (
                    <Link
                      aria-label={`${token.symbol} — ${companyName(token.name)}`}
                      className="h-[6px] w-[6px] rounded-[1.5px] transition-transform hover:scale-[1.8]"
                      key={token.assetId}
                      style={{
                        background:
                          token.status === 'active'
                            ? 'color-mix(in srgb, var(--dash-accent) 78%, transparent)'
                            : 'var(--dash-t3)'
                      }}
                      title={`${token.symbol} · ${companyName(token.name)}`}
                      to={`/dashboard/explorer?asset=${encodeURIComponent(token.assetId)}`}
                    />
                  ))}
                </div>
                <div className="mt-2.5 flex items-center justify-between font-mono text-[10px] text-[var(--dash-t3)]">
                  <span>
                    Every listed token · {tokenTotal} total ·{' '}
                    {tokens.filter((t) => t.status === 'active').length} active
                  </span>
                  {feed.data ? (
                    <span>schema v{feed.data.schemaVersion}</span>
                  ) : null}
                </div>
              </div>
            ) : null}
          </Panel>
        </section>

        {/* Right stack */}
        <div className="col-span-12 flex flex-col gap-4 lg:col-span-5 lg:gap-5">
          <ChainPulse
            blocks={chainBlocks.data}
            error={chainBlocks.isError}
            stats={chainStats.data}
          />

          <Panel
            title="Chain & gates"
            action={
              <a
                className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
                href="https://robinhoodchain.blockscout.com"
                rel="noreferrer"
                target="_blank"
              >
                Explorer <ArrowUpRight className="h-3 w-3" />
              </a>
            }
          >
            <div className="divide-y divide-[var(--dash-border-2)]">
              <StatusRow
                label="Chain ID"
                tone={chainId ? 'ok' : 'off'}
                value={chainId ? String(chainId) : '—'}
              />
              <StatusRow
                label="Directory entries"
                testId="observed-contract-count"
                tone={observedCount !== undefined ? 'ok' : 'off'}
                value={
                  observedCount === undefined ? '—' : String(observedCount)
                }
              />
              <StatusRow
                label="Verified entries"
                testId="catalog-checks"
                tone={verifiedCount ? 'ok' : 'off'}
                value={
                  verifiedCount === undefined ? '—' : String(verifiedCount)
                }
              />
              <StatusRow
                label="Provider agreement"
                tone={
                  network.data?.providerAgreement === 'agreed' ? 'ok' : 'warn'
                }
                value={
                  network.data
                    ? titleCase(network.data.providerAgreement)
                    : 'Unknown'
                }
              />
              <StatusRow
                label="Backend observed block"
                tone={network.data?.latestObservedBlock ? 'ok' : 'off'}
                value={
                  network.data?.latestObservedBlock === null ||
                  network.data?.latestObservedBlock === undefined
                    ? 'Unavailable'
                    : String(network.data.latestObservedBlock)
                }
              />
              <StatusRow
                label="Corporate actions"
                tone={pendingActions > 0 ? 'warn' : 'ok'}
                value={feed.data ? `${pendingActions} pending` : 'Unavailable'}
              />
              <StatusRow
                label="Execution gate"
                testId="transaction-access"
                tone={accessEnabled ? 'ok' : 'off'}
                value={accessEnabled ? 'Enabled' : 'Disabled'}
              />
            </div>
            <p className="mb-0 border-t border-[var(--dash-border-2)] px-4 py-3 text-[11.5px] leading-4 text-[var(--dash-t3)]">
              Wallet connection does not imply user eligibility, asset approval,
              or permission to trade.
            </p>
          </Panel>
        </div>

        <section className="col-span-12">
          <ChainActivity
            error={chainTxs.isError}
            tokenIndex={tokenIndex}
            txs={chainTxs.data}
          />
        </section>

        <section className="col-span-12">
          <Panel
            count={observedCount}
            title="Directory observations"
            action={
              <Link
                className="inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.12em] text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
                to="/dashboard/records"
              >
                View all <ArrowUpRight className="h-3 w-3" />
              </Link>
            }
          >
            {assets.isPending ? (
              <StatePanel>Loading the public catalog…</StatePanel>
            ) : null}
            {assets.isError ? (
              <StatePanel>The public catalog is unavailable.</StatePanel>
            ) : null}
            {assets.data?.items.length === 0 ? (
              <StatePanel>
                No approved directory observations are available.
              </StatePanel>
            ) : null}
            <div className="divide-y divide-[var(--dash-border-2)]">
              {assets.data?.items.slice(0, 4).map((asset) => (
                <Link
                  aria-label={`${asset.name} ${asset.symbol}`}
                  className="flex items-center gap-4 px-4 py-2.5 transition-colors hover:bg-[var(--dash-hover)]"
                  key={asset.assetId}
                  to={`/dashboard/explorer?asset=${encodeURIComponent(asset.assetId)}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium text-[var(--dash-text)]">
                      {asset.name}
                    </span>
                    <span className="mt-0.5 block truncate font-mono text-[10px] text-[var(--dash-t3)]">
                      {asset.symbol} · {shortContract(asset.contractAddress)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-[var(--dash-t2)]">
                    <Dot tone={asset.state === 'verified' ? 'ok' : 'warn'} />
                    {asset.state}
                  </span>
                </Link>
              ))}
            </div>
          </Panel>
        </section>
      </div>
    </div>
  );
}
