import { transactionHashSchema } from '@project-dino/contracts/receipts';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Search } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  getReceipt,
  NetworkNotConfiguredError,
  ReceiptNotFoundError
} from './api.js';
import { formatDateTime, titleCase } from './display.js';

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
  const [hash, setHash] = useState('');
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = transactionHashSchema.safeParse(hash.trim());
    if (!parsed.success) {
      setError('Enter a valid EVM transaction hash.');
      return;
    }
    setError(null);
    void navigate(`/dashboard/audit?transaction=${parsed.data}`);
  }

  return (
    <ReceiptPanel
      className="mx-auto max-w-3xl"
      eyebrow="Public lookup"
      title="Inspect a receipt"
    >
      <p className="text-[12.5px] leading-5 text-[var(--dash-t2)]">
        Read observed finality, exact deltas, policy references, and configured
        record comparison without granting transaction access.
      </p>
      <form className="mt-6" onSubmit={submit}>
        <label
          className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]"
          htmlFor="receipt-hash"
        >
          Transaction hash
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
            Inspect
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
  const [parameters] = useSearchParams();
  const transactionHash = parameters.get('transaction') ?? '';
  const receipt = useQuery({
    queryKey: ['receipt', transactionHash],
    queryFn: () => getReceipt(transactionHash),
    enabled: transactionHash.length > 0,
    retry: false
  });

  if (receipt.isPending)
    return <ReceiptState>Loading the public receipt…</ReceiptState>;
  if (receipt.error instanceof NetworkNotConfiguredError) {
    return <ReceiptState>No observation network is configured.</ReceiptState>;
  }
  if (receipt.error instanceof ReceiptNotFoundError) {
    return (
      <ReceiptState>
        No public receipt was found for this transaction.
      </ReceiptState>
    );
  }
  if (receipt.isError || !receipt.data) {
    return <ReceiptState>The public receipt is unavailable.</ReceiptState>;
  }

  return (
    <>
      <Link
        className="mb-5 inline-flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:text-[var(--dash-text)]"
        to="/dashboard/audit"
      >
        <ArrowLeft className="h-4 w-4" /> New lookup
      </Link>
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-5">
          <ReceiptPanel
            className="h-full"
            eyebrow="Transaction"
            title={titleCase(receipt.data.status)}
          >
            <div className="break-all rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 font-mono text-[11px] text-[var(--dash-text)]">
              {receipt.data.transactionHash}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <ReceiptField label="Network" value={receipt.data.network.name} />
              <ReceiptField
                label="Chain"
                value={String(receipt.data.network.chainId)}
              />
              <ReceiptField
                label="Block"
                value={receipt.data.blockNumber ?? 'Pending'}
              />
              <ReceiptField
                label="Record"
                value={titleCase(receipt.data.recordStatus)}
              />
            </dl>
            <time
              className="mt-4 block font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]"
              dateTime={receipt.data.observedAt}
            >
              Observed {formatDateTime(receipt.data.observedAt)}
            </time>
          </ReceiptPanel>
        </div>
        <div className="col-span-12 lg:col-span-7">
          <ReceiptPanel
            className="h-full"
            eyebrow="Exact deltas"
            title="Observed movement"
          >
            <DeltaList
              empty="No supported asset deltas were observed."
              rows={receipt.data.assetDeltas.map((delta) => ({
                key: `${delta.assetId}:${delta.walletAddress}`,
                label: delta.assetId,
                detail: delta.walletAddress,
                amount: delta.amount
              }))}
            />
            <div className="my-4 h-px bg-[var(--dash-border-2)]" />
            <DeltaList
              empty="No supported payment deltas were observed."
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
