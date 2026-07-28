import { transactionHashSchema } from '@project-dino/contracts/receipts';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Search } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  getReceipt,
  NetworkNotConfiguredError,
  ReceiptNotFoundError
} from './api.js';
import { enumLabel, formatDateTime } from './display.js';
import { useI18n } from './i18n';

function ReceiptPanel({
  eyebrow,
  title,
  children,
  className = ''
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md ${className}`}
    >
      <div className="border-b border-[var(--dash-border-2)] px-4 py-3 sm:px-5">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          {eyebrow}
        </div>
        <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
          {title}
        </h3>
      </div>
      <div className="px-4 py-4 sm:px-5">{children}</div>
    </div>
  );
}

export function ReceiptsDashboardPage() {
  const { locale, text } = useI18n();
  const [hash, setHash] = useState('');
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    setError(null);
  }, [locale]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = transactionHashSchema.safeParse(hash.trim());
    if (!parsed.success) {
      setError(
        text(
          'Enter a valid EVM transaction hash.',
          '请输入有效的 EVM 交易哈希。'
        )
      );
      return;
    }
    setError(null);
    void navigate(`/dashboard/audit?transaction=${parsed.data}`);
  }

  return (
    <ReceiptPanel
      className="mx-auto max-w-3xl"
      eyebrow={text('Public lookup', '公共查询')}
      title={text('Inspect a receipt', '查看交易凭证')}
    >
      <p className="text-[12.5px] leading-5 text-[var(--dash-t2)]">
        {text(
          'Read observed finality, exact deltas, policy references, and configured record comparison without granting transaction access.',
          '查看观测到的最终确认状态、精确变动量、策略引用和配置的记录核对结果，无需授予交易权限。'
        )}
      </p>
      <form className="mt-6" onSubmit={submit}>
        <label
          className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]"
          htmlFor="receipt-hash"
        >
          {text('Transaction hash', '交易哈希')}
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <div className="flex h-11 flex-1 items-center gap-2 rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4">
            <Search className="h-4 w-4 text-[var(--dash-t3)]" />
            <input
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t3)]"
              id="receipt-hash"
              onChange={(event) => setHash(event.target.value)}
              placeholder="0x…"
              spellCheck={false}
              value={hash}
            />
          </div>
          <button
            className="h-11 rounded-lg border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-6 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-accent)] transition-colors hover:bg-[var(--dash-hover)]"
            type="submit"
          >
            {text('Inspect', '查询')}
          </button>
        </div>
        {error ? (
          <p className="mb-0 mt-3 text-xs text-red-400" role="alert">
            {error}
          </p>
        ) : null}
      </form>
    </ReceiptPanel>
  );
}

export function ReceiptDetailDashboardPage() {
  const { locale, text } = useI18n();
  const [parameters] = useSearchParams();
  const transactionHash = parameters.get('transaction') ?? '';
  const receipt = useQuery({
    queryKey: ['receipt', transactionHash],
    queryFn: () => getReceipt(transactionHash),
    enabled: transactionHash.length > 0,
    retry: false
  });

  if (receipt.isPending)
    return (
      <ReceiptState>
        {text('Loading the public receipt…', '正在加载公共交易凭证…')}
      </ReceiptState>
    );
  if (receipt.error instanceof NetworkNotConfiguredError) {
    return (
      <ReceiptState>
        {text('No observation network is configured.', '尚未配置观测网络。')}
      </ReceiptState>
    );
  }
  if (receipt.error instanceof ReceiptNotFoundError) {
    return (
      <ReceiptState>
        {text(
          'No public receipt was found for this transaction.',
          '未找到此交易的公共交易凭证。'
        )}
      </ReceiptState>
    );
  }
  if (receipt.isError || !receipt.data) {
    return (
      <ReceiptState>
        {text('The public receipt is unavailable.', '公共交易凭证暂不可用。')}
      </ReceiptState>
    );
  }

  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
        to="/dashboard/audit"
      >
        <ArrowLeft className="h-4 w-4" /> {text('New lookup', '新建查询')}
      </Link>
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-5">
          <ReceiptPanel
            className="h-full"
            eyebrow={text('Transaction', '交易')}
            title={enumLabel(receipt.data.status, locale)}
          >
            <div className="break-all rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 font-mono text-[11px] text-[var(--dash-text)]">
              {receipt.data.transactionHash}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <ReceiptField
                label={text('Network', '网络')}
                value={receipt.data.network.name}
              />
              <ReceiptField
                label={text('Chain', '链')}
                value={String(receipt.data.network.chainId)}
              />
              <ReceiptField
                label={text('Block', '区块')}
                value={receipt.data.blockNumber ?? text('Pending', '待确认')}
              />
              <ReceiptField
                label={text('Record', '记录核对')}
                value={enumLabel(receipt.data.recordStatus, locale)}
              />
            </dl>
            <time
              className="mt-4 block font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]"
              dateTime={receipt.data.observedAt}
            >
              {text('Observed', '观测时间：')}{' '}
              {formatDateTime(receipt.data.observedAt, locale)}
            </time>
          </ReceiptPanel>
        </div>
        <div className="col-span-12 lg:col-span-7">
          <ReceiptPanel
            className="h-full"
            eyebrow={text('Exact deltas', '精确变动量')}
            title={text('Observed movement', '观测到的资产变动')}
          >
            <DeltaList
              empty={text(
                'No supported asset deltas were observed.',
                '未观测到受支持的资产变动。'
              )}
              rows={receipt.data.assetDeltas.map((delta) => ({
                key: `${delta.assetId}:${delta.walletAddress}`,
                label: delta.assetId,
                detail: delta.walletAddress,
                amount: delta.amount
              }))}
            />
            <div className="my-4 h-px bg-[var(--dash-border-2)]" />
            <DeltaList
              empty={text(
                'No supported payment deltas were observed.',
                '未观测到受支持的付款变动。'
              )}
              rows={receipt.data.paymentDeltas.map((delta) => ({
                key: `${delta.tokenAddress}:${delta.walletAddress}`,
                label: delta.tokenAddress,
                detail: delta.walletAddress,
                amount: delta.amount
              }))}
            />
          </ReceiptPanel>
        </div>
      </div>
    </>
  );
}

function ReceiptField({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] p-3">
      <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-2 break-words text-[13px] font-semibold text-[var(--dash-text)]">
        {value}
      </dd>
    </div>
  );
}

function DeltaList({
  rows,
  empty
}: {
  rows: Array<{ key: string; label: string; detail: string; amount: string }>;
  empty: string;
}) {
  if (rows.length === 0)
    return <p className="text-[12.5px] text-[var(--dash-t2)]">{empty}</p>;
  return (
    <div className="grid gap-2">
      {rows.map((row) => (
        <div
          className="flex items-center justify-between gap-4 rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-2.5"
          key={row.key}
        >
          <div className="min-w-0">
            <div className="truncate font-mono text-[11px] text-[var(--dash-text)]">
              {row.label}
            </div>
            <div className="mt-1 truncate font-mono text-[9px] text-[var(--dash-t3)]">
              {row.detail}
            </div>
          </div>
          <span className="font-mono text-sm font-semibold tabular-nums text-[var(--dash-text)]">
            {row.amount}
          </span>
        </div>
      ))}
    </div>
  );
}

function ReceiptState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-6 py-12 text-[13px] text-[var(--dash-t2)] backdrop-blur-md">
      {children}
    </div>
  );
}
