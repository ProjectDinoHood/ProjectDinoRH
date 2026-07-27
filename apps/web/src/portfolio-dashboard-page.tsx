import { useQuery } from '@tanstack/react-query';
import { Link2, RotateCcw, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatUnits } from 'viem';
import { directoryChainId, directoryClient } from './directory-runtime.js';
import { formatDateTime } from './display.js';
import { shortAddress, useWallet } from './wallet-context.js';

function Panel({
  eyebrow,
  title,
  children,
  className = '',
  bodyClassName = ''
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md ${className}`}
    >
      <div className="shrink-0 border-b border-[var(--dash-border-2)] px-4 py-3">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          {eyebrow}
        </div>
        <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
          {title}
        </h3>
      </div>
      <div className={`min-h-0 flex-1 px-4 py-4 ${bodyClassName}`}>
        {children}
      </div>
    </div>
  );
}

export function PortfolioDashboardPage() {
  const wallet = useWallet();
  const directory = useQuery({
    queryKey: ['directory-holdings-targets'],
    queryFn: () => directoryClient.list({ limit: 100, states: ['verified'] }),
    retry: false
  });
  const directoryItems = directory.data?.items ?? [];
  const referenceBlocks = new Set(
    directoryItems.map((item) => item.referenceBlock)
  );
  const referenceBlock =
    referenceBlocks.size === 1 ? directoryItems[0]?.referenceBlock : undefined;
  const chainMatches = wallet.chainId === directoryChainId;
  const holdings = useQuery({
    queryKey: [
      'directory-holdings',
      wallet.address,
      wallet.chainId,
      referenceBlock,
      directoryItems.map((item) => item.assetId).join('|')
    ],
    queryFn: () =>
      directoryClient.holdings({
        address: wallet.address!,
        chainId: directoryChainId,
        blockNumber: referenceBlock!,
        targets: directoryItems.map((item) => ({
          assetId: item.assetId,
          symbol: item.symbol,
          contractAddress: item.contractAddress
        }))
      }),
    enabled:
      wallet.address !== null &&
      chainMatches &&
      directoryItems.length > 0 &&
      referenceBlock !== undefined,
    retry: false
  });

  if (!wallet.address) {
    return (
      <Panel
        className="mx-auto max-w-2xl"
        eyebrow="Public address"
        title="Connect a wallet"
      >
        <p className="text-[13px] leading-6 text-[var(--dash-t2)]">
          Connection shares only the selected public address and chain with this
          browser. DINO never requests a login signature, private key, or seed
          phrase.
        </p>
        <button
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-5 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-accent)] transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={wallet.connecting || !wallet.installed}
          onClick={() => void wallet.connect()}
          type="button"
        >
          <Wallet className="h-4 w-4" />
          {wallet.connecting
            ? 'Connecting…'
            : wallet.installed
              ? 'Connect injected wallet'
              : 'No wallet detected'}
        </button>
        {wallet.error ? (
          <p className="mb-0 mt-3 text-xs text-[#f0b429]" role="alert">
            {wallet.error}
          </p>
        ) : null}
      </Panel>
    );
  }

  return (
    <>
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-5">
          <Panel
            className="lg:h-[36rem]"
            eyebrow="Connected wallet"
            title={shortAddress(wallet.address)}
          >
            <div className="break-all rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 font-mono text-xs text-[var(--dash-t2)]">
              {wallet.address}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <WalletFact
                label="Wallet chain"
                value={String(wallet.chainId ?? 'Unknown')}
              />
              <WalletFact
                label="Required chain"
                value={String(directoryChainId)}
              />
              <WalletFact label="Custody" value="User wallet" />
              <WalletFact label="Eligibility" value="Not established" />
            </dl>
            <button
              className="mt-5 rounded-lg border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
              onClick={wallet.disconnect}
              type="button"
            >
              Disconnect locally
            </button>
            <p className="mb-0 mt-4 text-xs leading-5 text-[var(--dash-t3)]">
              DINO does not switch chains. Change network in your wallet, then
              the passive session will update.
            </p>
          </Panel>
        </div>

        <div className="col-span-12 lg:col-span-7">
          <Panel
            bodyClassName="flex flex-col"
            className="lg:h-[36rem]"
            eyebrow="Validated public read"
            title="Observed Stock Token holdings"
          >
            {!chainMatches ? (
              <HoldingsState>
                The connected wallet is not on testnet chain {directoryChainId}.
                No chain-switch request was sent.
              </HoldingsState>
            ) : null}
            {directory.isPending ? (
              <HoldingsState>Loading verified directory targets…</HoldingsState>
            ) : null}
            {directory.isError ? (
              <HoldingsState>
                <p className="m-0">The verified directory is unavailable.</p>
                <RetryButton retry={() => void directory.refetch()} />
              </HoldingsState>
            ) : null}
            {directory.data && directoryItems.length === 0 ? (
              <HoldingsState>
                No verified Stock Token targets are available. No holdings
                request was sent.
              </HoldingsState>
            ) : null}
            {directoryItems.length > 0 && referenceBlock === undefined ? (
              <HoldingsState>
                Directory targets do not share one reference block. Holdings
                fail closed.
              </HoldingsState>
            ) : null}
            {holdings.isPending && holdings.fetchStatus !== 'idle' ? (
              <HoldingsState>
                Reading the connected public address…
              </HoldingsState>
            ) : null}
            {holdings.isError ? (
              <HoldingsState>
                <p className="m-0">
                  Validated public holdings are unavailable.
                </p>
                <RetryButton retry={() => void holdings.refetch()} />
              </HoldingsState>
            ) : null}
            {holdings.data ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div
                  aria-label="Observed Stock Token holdings"
                  className="grid max-h-[28rem] gap-3 overflow-y-auto overscroll-contain pr-1 lg:max-h-none lg:min-h-0 lg:flex-1"
                  role="region"
                  tabIndex={0}
                >
                  {holdings.data.assets.map((holding) => (
                    <div
                      className="flex items-center justify-between gap-4 rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3"
                      key={holding.assetId}
                    >
                      <div>
                        <div className="text-sm font-bold uppercase text-[var(--dash-text)]">
                          {holding.symbol}
                        </div>
                        <div className="mt-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                          Reference block {holdings.data.blockNumber}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-lg font-bold tabular-nums text-[var(--dash-text)]">
                          {formatBalance(holding.balance, holding.decimals)}
                        </div>
                        <div className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                          Public onchain balance
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--dash-border-2)] pt-3 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                  <span>
                    Provider {holdings.data.providerId} · chain{' '}
                    {holdings.data.chainId}
                  </span>
                  <time dateTime={holdings.data.checkedAt}>
                    {formatDateTime(holdings.data.checkedAt)}
                  </time>
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)] backdrop-blur-md">
        <Link2 className="mr-2 inline h-4 w-4" />
        Holdings are public balance observations, not proof of beneficial
        ownership or user eligibility. DINO cannot move them.
      </div>
    </>
  );
}

function WalletFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] p-3">
      <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-2 font-mono text-[13px] font-semibold tabular-nums text-[var(--dash-text)]">
        {value}
      </dd>
    </div>
  );
}

function RetryButton({ retry }: { retry: () => void }) {
  return (
    <button
      className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
      onClick={retry}
      type="button"
    >
      <RotateCcw className="h-3.5 w-3.5" /> Retry
    </button>
  );
}

function HoldingsState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--dash-border-2)] bg-[var(--dash-hover)] px-4 py-6 text-[13px] leading-6 text-[var(--dash-t2)]">
      {children}
    </div>
  );
}

function formatBalance(value: string, decimals: number) {
  try {
    return formatUnits(BigInt(value), decimals);
  } catch {
    return value;
  }
}
