import type { AssetsResponse, NetworkStatus } from '@project-dino/contracts';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { getAssets, getNetworkStatus } from './api.js';
import { getObservationQualification } from './evidence-qualification.js';
import { EvidenceTime } from './evidence-time.js';
import { SourceLabelBadge, SourceLegend } from './source-label.js';

export function HomePage() {
  const assets = useQuery({ queryKey: ['assets'], queryFn: getAssets });
  const network = useQuery({
    queryKey: ['network'],
    queryFn: getNetworkStatus
  });

  return (
    <div className="space-y-12">
      <section className="grid gap-8 lg:grid-cols-[1fr_22rem] lg:items-end">
        <div>
          <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
            Network-agnostic intelligence
          </p>
          <h1 className="m-0 max-w-4xl text-4xl font-semibold leading-tight tracking-tight text-white sm:text-6xl">
            Inspect the evidence behind on-chain assets.
          </h1>
          <p className="mt-6 max-w-2xl text-lg leading-8 text-zinc-400">
            Explore contract identity, provenance, public documents, and
            operational state without handing over identity documents or assets.
          </p>
        </div>
        <NetworkCard data={network.data} pending={network.isPending} />
      </section>

      <SourceLegend />

      <section aria-labelledby="asset-heading">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2
              id="asset-heading"
              className="m-0 text-2xl font-semibold text-white"
            >
              Observed assets
            </h2>
            <p className="mb-0 mt-2 text-zinc-400">
              Facts are labelled by origin. A listing is not an approval or
              recommendation.
            </p>
          </div>
        </div>

        {assets.data ? (
          <CatalogObservationStatus
            asOf={assets.data.asOf}
            qualified={assets.data.qualified}
          />
        ) : null}

        {assets.isPending ? (
          <StatusPanel>Loading public observations...</StatusPanel>
        ) : null}
        {assets.isError ? (
          <StatusPanel>
            Public observations are temporarily unavailable.
          </StatusPanel>
        ) : null}
        {assets.data ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {assets.data.data.map((asset) => (
              <Link
                className="group rounded-2xl border border-white/10 bg-white/[0.035] p-6 no-underline transition hover:border-lime-300/40 hover:bg-white/[0.055]"
                key={asset.id}
                to={`/assets/${asset.id}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="m-0 text-sm text-zinc-500">{asset.symbol}</p>
                    <h3 className="mb-0 mt-2 text-xl font-semibold text-white">
                      {asset.name}
                    </h3>
                  </div>
                  <span className="rounded-full bg-lime-300/10 px-2.5 py-1 text-xs font-medium text-lime-300">
                    {asset.status}
                  </span>
                </div>
                <p className="mt-8 truncate font-mono text-xs text-zinc-500">
                  {asset.contractAddress}
                </p>
                <div className="mt-4">
                  {asset.facts[0] ? (
                    <SourceLabelBadge source={asset.facts[0].source} />
                  ) : null}
                </div>
              </Link>
            ))}
          </div>
        ) : null}
        {assets.data?.data.length === 0 ? (
          <StatusPanel>
            No network or asset manifest is configured. Observations remain
            unavailable until independent providers and an authorized asset
            manifest are configured.
          </StatusPanel>
        ) : null}
      </section>
    </div>
  );
}

function CatalogObservationStatus({
  asOf,
  qualified
}: Pick<AssetsResponse, 'asOf' | 'qualified'>) {
  const qualification = getObservationQualification(qualified);

  return (
    <section
      aria-labelledby="catalog-observation-heading"
      className="mb-6 rounded-2xl border border-white/10 bg-white/[0.035] p-5"
    >
      <h3
        id="catalog-observation-heading"
        className="m-0 text-lg font-medium text-white"
      >
        Catalog observation status
      </h3>
      <p className="mb-0 mt-3 font-medium text-white">{qualification.label}</p>
      <p className="mb-0 mt-2 text-sm leading-6 text-zinc-400">
        {qualification.description}
      </p>
      <p className="mb-0 mt-3">
        <EvidenceTime label="As of" value={asOf} />
      </p>
    </section>
  );
}

function NetworkCard({
  data,
  pending
}: {
  data: NetworkStatus | undefined;
  pending: boolean;
}) {
  return (
    <aside
      className="rounded-2xl border border-white/10 bg-black/25 p-5"
      aria-label="Network status"
    >
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm text-zinc-400">Network state</span>
        <span
          className="size-2.5 rounded-full bg-amber-300"
          aria-hidden="true"
        />
      </div>
      <p className="mb-0 mt-3 text-lg font-medium capitalize text-white">
        {pending ? 'Checking' : (data?.status ?? 'Unavailable')}
      </p>
      {data ? (
        <>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-zinc-500">Network</dt>
              <dd className="ml-0 mt-1 text-white">
                {data.networkName ?? 'Not configured'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Chain ID</dt>
              <dd className="ml-0 mt-1 text-white">
                {data.chainId?.toString() ?? 'Not configured'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Provider agreement</dt>
              <dd className="ml-0 mt-1 capitalize text-white">
                {data.providerAgreement}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Latest observed block</dt>
              <dd className="ml-0 mt-1 text-white">
                {data.latestObservedBlock?.toString() ?? 'Not observed'}
              </dd>
            </div>
          </dl>
          <p className="mb-0 mt-4">
            <EvidenceTime label="Checked" value={data.checkedAt} />
          </p>
        </>
      ) : null}
      <p className="mb-0 mt-4 text-xs leading-5 text-zinc-500">
        Transaction access is disabled. Provider agreement and observation
        qualification are reported separately.
      </p>
    </aside>
  );
}

function StatusPanel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="rounded-2xl border border-white/10 bg-white/[0.035] p-8 text-zinc-400"
      role="status"
    >
      {children}
    </div>
  );
}
