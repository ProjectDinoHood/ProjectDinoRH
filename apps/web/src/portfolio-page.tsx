import {
  transactionHashSchema,
  type WalletHoldingsResponse
} from '@project-dino/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { isAddress } from 'viem';
import { useNavigate } from 'react-router-dom';
import { getWalletHoldings, NetworkNotConfiguredError } from './api.js';
import {
  getObservationQualification,
  providerAgreementExplanations
} from './evidence-qualification.js';
import { EvidenceTime } from './evidence-time.js';
import { SourceLabelBadge } from './source-label.js';

export function PortfolioPage() {
  const navigate = useNavigate();
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [submittedAddress, setSubmittedAddress] = useState<string | null>(null);
  const [receiptHash, setReceiptHash] = useState('');
  const [receiptMessage, setReceiptMessage] = useState<string | null>(null);
  const holdings = useQuery({
    queryKey: ['wallet-holdings', submittedAddress],
    queryFn: () => getWalletHoldings(submittedAddress ?? ''),
    enabled: submittedAddress !== null,
    retry: false
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAddress(address)) {
      setSubmittedAddress(null);
      setMessage('Enter a valid EVM wallet address.');
      return;
    }
    setMessage(null);
    setSubmittedAddress(address);
  }

  function submitReceipt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const validHash = transactionHashSchema.safeParse(receiptHash);
    if (!validHash.success) {
      setReceiptMessage('Enter a valid EVM transaction hash.');
      return;
    }
    setReceiptMessage(null);
    void navigate(`/receipts/${validHash.data}`);
  }

  return (
    <section className="mx-auto max-w-3xl">
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
        Portfolio
      </p>
      <h1 className="text-4xl font-semibold text-white sm:text-5xl">
        Inspect a public wallet.
      </h1>
      <p className="max-w-2xl text-lg leading-8 text-zinc-400">
        Enter an address to inspect supported public holdings. PROJECT DINO does
        not request a wallet signature or connect the address to an identity.
      </p>
      <form
        className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5"
        onSubmit={submit}
      >
        <label
          className="block text-sm font-medium text-zinc-200"
          htmlFor="wallet-address"
        >
          Wallet address
        </label>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-white placeholder:text-zinc-600"
            id="wallet-address"
            inputMode="text"
            onChange={(event) => setAddress(event.target.value.trim())}
            placeholder="0x..."
            spellCheck="false"
            value={address}
          />
          <button
            className="rounded-xl bg-lime-300 px-5 py-3 font-semibold text-zinc-950 hover:bg-lime-200"
            type="submit"
          >
            Inspect address
          </button>
        </div>
        {message ? (
          <p className="mb-0 mt-4 text-sm text-zinc-300" role="status">
            {message}
          </p>
        ) : null}
        {submittedAddress && holdings.isPending ? (
          <p className="mb-0 mt-4 text-sm text-zinc-300" role="status">
            Checking configured observation providers...
          </p>
        ) : null}
        {holdings.error instanceof NetworkNotConfiguredError ? (
          <p className="mb-0 mt-4 text-sm text-amber-200" role="status">
            No observation network is configured. The address was validated but
            no holdings request was sent to an external provider.
          </p>
        ) : null}
        {holdings.isError &&
        !(holdings.error instanceof NetworkNotConfiguredError) ? (
          <p className="mb-0 mt-4 text-sm text-red-200" role="alert">
            Holdings are temporarily unavailable.
          </p>
        ) : null}
        {holdings.data ? <HoldingsResult data={holdings.data} /> : null}
      </form>

      <form
        className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-5"
        onSubmit={submitReceipt}
      >
        <h2 className="mt-0 text-xl text-white">Inspect a public receipt</h2>
        <p className="text-sm leading-6 text-zinc-400">
          Enter a transaction hash to view read-only finality, exact deltas,
          policy, and record-comparison evidence.
        </p>
        <label
          className="block text-sm font-medium text-zinc-200"
          htmlFor="transaction-hash"
        >
          Transaction hash
        </label>
        <div className="mt-3 flex flex-col gap-3 sm:flex-row">
          <input
            autoComplete="off"
            className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/30 px-4 py-3 text-white placeholder:text-zinc-600"
            id="transaction-hash"
            onChange={(event) => setReceiptHash(event.target.value.trim())}
            placeholder="0x..."
            spellCheck="false"
            value={receiptHash}
          />
          <button
            className="rounded-xl border border-white/15 px-5 py-3 font-semibold text-white hover:bg-white/10"
            type="submit"
          >
            Inspect receipt
          </button>
        </div>
        {receiptMessage ? (
          <p className="mb-0 mt-4 text-sm text-zinc-300" role="status">
            {receiptMessage}
          </p>
        ) : null}
      </form>
    </section>
  );
}

function HoldingsResult({ data }: { data: WalletHoldingsResponse }) {
  const qualification = getObservationQualification(data.qualified);

  return (
    <section
      aria-labelledby="observed-holdings-heading"
      className="mt-6 border-t border-white/10 pt-5"
    >
      <h2 id="observed-holdings-heading" className="text-xl text-white">
        Observed holdings
      </h2>
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-zinc-500">Public address</dt>
          <dd className="ml-0 mt-1 break-all font-mono text-xs">
            {data.address}
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">Network</dt>
          <dd className="ml-0 mt-1">
            {data.networkName} ({data.chainId})
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">Provider agreement</dt>
          <dd className="ml-0 mt-1">
            <span className="font-medium text-white">
              {data.providerAgreement}
            </span>
            <p className="mb-0 mt-1 text-zinc-400">
              {providerAgreementExplanations[data.providerAgreement]}
            </p>
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">Observation checks</dt>
          <dd className="ml-0 mt-1">
            <span className="font-medium text-white">
              {qualification.label}
            </span>
            <p className="mb-0 mt-1 text-zinc-400">
              {qualification.description}
            </p>
          </dd>
        </div>
        <div>
          <dt className="text-zinc-500">Qualified final block</dt>
          <dd className="ml-0 mt-1 font-mono text-xs">{data.blockNumber}</dd>
        </div>
        <div>
          <dt className="text-zinc-500">Block hash</dt>
          <dd className="ml-0 mt-1 break-all font-mono text-xs">
            {data.blockHash}
          </dd>
        </div>
      </dl>
      <p className="mb-0 mt-4">
        <EvidenceTime label="Observed" value={data.observedAt} />
      </p>
      <p className="text-sm text-zinc-400">
        {data.holdings.length} supported holdings observed on {data.networkName}
        .
      </p>
      <ul className="mt-4 grid list-none gap-3 p-0">
        {data.holdings.map((holding) => (
          <li
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-black/20 p-4"
            key={holding.assetId}
          >
            <span className="font-medium text-white">{holding.symbol}</span>
            <SourceLabelBadge source={holding.source} />
            <span className="font-mono text-sm text-zinc-300">
              {formatBalance(holding.balance, holding.decimals)}
            </span>
            <span className="w-full text-xs capitalize text-zinc-500">
              {holding.finality} at block {holding.blockNumber}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function formatBalance(balance: string, decimals: number): string {
  const padded = balance.padStart(decimals + 1, '0');
  const whole = padded.slice(0, -decimals || undefined);
  const fraction =
    decimals === 0 ? '' : padded.slice(-decimals).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}
