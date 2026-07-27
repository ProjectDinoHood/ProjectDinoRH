import type { ReceiptResponse } from '@project-dino/contracts';
import { transactionHashSchema } from '@project-dino/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import {
  getReceipt,
  NetworkNotConfiguredError,
  ReceiptNotFoundError
} from './api.js';
import { EvidenceTime } from './evidence-time.js';
import { SourceLabelBadge } from './source-label.js';

const transactionStatusExplanations: Record<ReceiptResponse['status'], string> =
  {
    pending: 'The transaction has not reached final observed status.',
    final: 'The transaction is recorded in the stated observed block.',
    failed: 'The observed transaction did not complete successfully.',
    orphaned: 'The previously observed block is no longer canonical.'
  };

const recordStatusExplanations: Record<
  ReceiptResponse['recordStatus'],
  string
> = {
  not_configured:
    'No official-record comparison source is configured for this receipt.',
  pending: 'Official-record comparison is pending.',
  matched:
    'The configured record source matched this receipt for the stated scope and time. This is not an ownership determination.',
  mismatched:
    'The chain receipt and configured record source disagree. The mismatch remains unresolved.',
  unavailable:
    'The configured official-record comparison source is unavailable.'
};

export function ReceiptPage() {
  const { transactionHash = '' } = useParams();
  const validHash = transactionHashSchema.safeParse(transactionHash);
  const receipt = useQuery({
    queryKey: ['receipt', transactionHash],
    queryFn: () => getReceipt(transactionHash),
    enabled: validHash.success,
    retry: false
  });

  return (
    <article className="mx-auto max-w-4xl space-y-8">
      <header>
        <Link className="text-sm text-zinc-400" to="/portfolio">
          Back to Portfolio
        </Link>
        <p className="mb-2 mt-6 text-sm font-semibold uppercase tracking-[0.18em] text-lime-300">
          Public receipt
        </p>
        <h1 className="m-0 text-4xl font-semibold text-white sm:text-5xl">
          Transaction evidence
        </h1>
        <p className="mt-4 max-w-3xl text-zinc-400">
          Read-only chain evidence. This view does not submit a transaction or
          determine legal ownership.
        </p>
      </header>

      {!validHash.success ? (
        <p
          className="rounded-2xl border border-amber-300/30 bg-amber-300/5 p-5 text-amber-100"
          role="alert"
        >
          The receipt URL does not contain a valid EVM transaction hash.
        </p>
      ) : null}
      {validHash.success && receipt.isPending ? (
        <p role="status">Loading public transaction receipt...</p>
      ) : null}
      {receipt.error instanceof NetworkNotConfiguredError ? (
        <p className="text-amber-200" role="status">
          No observation network is configured for receipt lookup.
        </p>
      ) : null}
      {receipt.error instanceof ReceiptNotFoundError ? (
        <p className="text-zinc-300" role="status">
          No public receipt was found for this transaction hash.
        </p>
      ) : null}
      {receipt.isError &&
      !(receipt.error instanceof NetworkNotConfiguredError) &&
      !(receipt.error instanceof ReceiptNotFoundError) ? (
        <p className="text-red-200" role="alert">
          The public receipt is temporarily unavailable.
        </p>
      ) : null}
      {receipt.data ? <ReceiptDetails receipt={receipt.data} /> : null}
    </article>
  );
}

function ReceiptDetails({ receipt }: { receipt: ReceiptResponse }) {
  return (
    <section aria-labelledby="receipt-details-heading" className="space-y-8">
      <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h2 id="receipt-details-heading" className="m-0 text-2xl text-white">
            Receipt details
          </h2>
          <SourceLabelBadge source={receipt.source} />
        </div>
        <dl className="mt-6 grid gap-5 text-sm sm:grid-cols-2">
          <ReceiptField
            label="Transaction hash"
            value={receipt.transactionHash}
          />
          <ReceiptField
            label="Network"
            value={`${receipt.network.name} (${String(receipt.network.chainId)})`}
          />
          <ReceiptField label="Status" value={receipt.status} />
          <ReceiptField
            label="Block number"
            value={receipt.blockNumber ?? 'Not finalized'}
          />
          <ReceiptField
            label="Block hash"
            value={receipt.blockHash ?? 'Not finalized'}
          />
          <ReceiptField
            label="Policy reference"
            value={receipt.policyReferenceId ?? 'Not provided'}
          />
        </dl>
        <p className="mb-0 mt-5 text-sm text-zinc-400">
          {transactionStatusExplanations[receipt.status]}
        </p>
        <p className="mb-0 mt-3">
          <EvidenceTime label="Observed" value={receipt.observedAt} />
        </p>
      </div>

      <section aria-labelledby="record-status-heading">
        <h2 id="record-status-heading" className="text-2xl text-white">
          Official-record comparison
        </h2>
        <p className="capitalize text-white">
          {receipt.recordStatus.replace('_', ' ')}
        </p>
        <p className="text-zinc-400">
          {recordStatusExplanations[receipt.recordStatus]}
        </p>
      </section>

      <DeltaList
        heading="Asset deltas"
        items={receipt.assetDeltas.map((delta) => ({
          key: `${delta.assetId}:${delta.walletAddress}`,
          title: delta.assetId,
          addressLabel: 'Contract',
          address: delta.contractAddress,
          walletAddress: delta.walletAddress,
          amount: delta.amount,
          decimals: delta.decimals
        }))}
      />
      <DeltaList
        heading="Payment deltas"
        items={receipt.paymentDeltas.map((delta) => ({
          key: `${delta.tokenAddress}:${delta.walletAddress}`,
          title: 'Payment token',
          addressLabel: 'Token',
          address: delta.tokenAddress,
          walletAddress: delta.walletAddress,
          amount: delta.amount,
          decimals: delta.decimals
        }))}
      />
    </section>
  );
}

function ReceiptField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="ml-0 mt-1 break-all font-mono text-xs">{value}</dd>
    </div>
  );
}

interface DeltaItem {
  address: string;
  addressLabel: string;
  amount: string;
  decimals: number;
  key: string;
  title: string;
  walletAddress: string;
}

function DeltaList({
  heading,
  items
}: {
  heading: string;
  items: DeltaItem[];
}) {
  const headingId = `${heading.toLowerCase().replace(' ', '-')}-heading`;
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-2xl text-white">
        {heading}
      </h2>
      {items.length === 0 ? (
        <p className="rounded-2xl border border-white/10 p-5 text-zinc-400">
          No {heading.toLowerCase()} were observed.
        </p>
      ) : (
        <ul className="grid list-none gap-4 p-0">
          {items.map((item) => (
            <li
              className="rounded-2xl border border-white/10 p-5"
              key={item.key}
            >
              <h3 className="m-0 text-lg text-white">{item.title}</h3>
              <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
                <ReceiptField label={item.addressLabel} value={item.address} />
                <ReceiptField label="Wallet" value={item.walletAddress} />
                <ReceiptField label="Exact atomic delta" value={item.amount} />
                <ReceiptField
                  label="Declared decimals"
                  value={String(item.decimals)}
                />
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
