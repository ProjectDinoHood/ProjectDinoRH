import { useQuery } from '@tanstack/react-query';
import type {
  MaterialFact,
  MaterialFactCategory
} from '@project-dino/contracts';
import { Link, useParams } from 'react-router-dom';
import {
  AssetNotFoundError,
  getAsset,
  getAssetHistory,
  getDocuments,
  getOpenAlerts
} from './api.js';
import { assetStatusExplanations } from './evidence-qualification.js';
import { EvidenceTime } from './evidence-time.js';
import { OperationalAlertCards } from './operational-alerts.js';
import { SourceLabelBadge } from './source-label.js';

interface PassportSection {
  category: Exclude<MaterialFactCategory, 'other'>;
  emptyMessage: string;
  heading: string;
}

const passportSections: readonly PassportSection[] = [
  {
    category: 'issuer',
    heading: 'Issuer and responsible parties',
    emptyMessage:
      'Issuer and responsible-party evidence is unavailable for this asset.'
  },
  {
    category: 'contract',
    heading: 'Contract inspection',
    emptyMessage: 'No additional contract evidence is available for this asset.'
  },
  {
    category: 'role',
    heading: 'Contract roles',
    emptyMessage: 'Contract-role evidence is unavailable for this asset.'
  },
  {
    category: 'supply',
    heading: 'Supply',
    emptyMessage: 'Supply evidence is unavailable for this asset.'
  },
  {
    category: 'policy',
    heading: 'Transfer policy',
    emptyMessage: 'Transfer-policy evidence is unavailable for this asset.'
  },
  {
    category: 'official_record',
    heading: 'Official record source',
    emptyMessage:
      'Official-record source evidence is unavailable. Wallet quantity alone is not presented as the legal ownership record.'
  }
];

function MaterialFactCards({ facts }: { facts: readonly MaterialFact[] }) {
  return (
    <div className="grid gap-4">
      {facts.map((fact) => (
        <article
          className="rounded-2xl border border-white/10 p-5"
          key={`${fact.category}-${fact.label}-${fact.value}`}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="m-0 text-sm text-zinc-500">{fact.label}</p>
              <p className="mb-0 mt-2 break-all font-mono text-sm text-zinc-200">
                {fact.value}
              </p>
              <p className="mb-0 mt-3">
                <EvidenceTime label="Observed" value={fact.observedAt} />
              </p>
            </div>
            <SourceLabelBadge source={fact.source} />
          </div>
          {fact.reference ? (
            <a
              className="mt-4 inline-block text-sm text-lime-300"
              href={fact.reference}
              rel="noreferrer"
              target="_blank"
            >
              Open primary reference
            </a>
          ) : null}
        </article>
      ))}
    </div>
  );
}

export function AssetPage() {
  const { assetId = '' } = useParams();
  const asset = useQuery({
    queryKey: ['asset', assetId],
    queryFn: () => getAsset(assetId),
    enabled: assetId.length > 0
  });
  const documents = useQuery({
    queryKey: ['asset-documents', assetId],
    queryFn: () => getDocuments(assetId),
    enabled: assetId.length > 0
  });
  const alerts = useQuery({
    queryKey: ['asset-alerts', assetId],
    queryFn: () => getOpenAlerts(assetId),
    enabled: assetId.length > 0
  });
  const history = useQuery({
    queryKey: ['asset-history', assetId],
    queryFn: () => getAssetHistory(assetId),
    enabled: assetId.length > 0
  });

  if (asset.isPending) {
    return <p role="status">Loading asset evidence...</p>;
  }
  if (asset.isError) {
    const notFound = asset.error instanceof AssetNotFoundError;
    return (
      <div>
        <h1>
          {notFound ? 'Asset not found' : 'Asset temporarily unavailable'}
        </h1>
        <p>
          {notFound
            ? 'This asset is not in the supported public manifest.'
            : 'Passport evidence could not be loaded. Do not infer that the asset was removed or is unsupported.'}
        </p>
        <Link to="/">Return to Explore</Link>
      </div>
    );
  }

  return (
    <article className="space-y-10">
      <header>
        <Link className="text-sm text-zinc-400" to="/">
          Back to Explore
        </Link>
        <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="mb-2 text-sm font-semibold uppercase tracking-[0.18em] text-lime-300">
              {asset.data.symbol}
            </p>
            <h1 className="m-0 text-4xl font-semibold text-white sm:text-5xl">
              {asset.data.name}
            </h1>
          </div>
          <section
            aria-labelledby="asset-status-heading"
            className="max-w-md rounded-2xl border border-white/10 bg-white/[0.035] p-4"
          >
            <h2 id="asset-status-heading" className="m-0 text-sm text-zinc-500">
              Asset status
            </h2>
            <p className="mb-0 mt-2 font-medium capitalize text-white">
              {asset.data.status}
            </p>
            <p className="mb-0 mt-2 text-sm leading-6 text-zinc-400">
              {assetStatusExplanations[asset.data.status]}
            </p>
          </section>
        </div>
      </header>

      {passportSections.map((section) => {
        const facts = asset.data.facts.filter(
          (fact) => fact.category === section.category
        );
        const headingId = `passport-${section.category}-heading`;

        return (
          <section aria-labelledby={headingId} key={section.category}>
            <h2 id={headingId} className="text-2xl text-white">
              {section.heading}
            </h2>
            {section.category === 'contract' ? (
              <dl className="mb-5 grid gap-5 rounded-2xl border border-white/10 bg-white/[0.035] p-6 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-zinc-500">Network</dt>
                  <dd className="ml-0 mt-1">
                    Configured EVM network ({asset.data.chainId})
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-zinc-500">Contract</dt>
                  <dd className="ml-0 mt-1 break-all font-mono text-sm">
                    {asset.data.contractAddress}
                  </dd>
                </div>
              </dl>
            ) : null}
            {facts.length === 0 ? (
              <p className="rounded-2xl border border-white/10 p-5 text-zinc-400">
                {section.emptyMessage}
              </p>
            ) : (
              <MaterialFactCards facts={facts} />
            )}
          </section>
        );
      })}

      {asset.data.facts.some((fact) => fact.category === 'other') ? (
        <section aria-labelledby="passport-other-heading">
          <h2 id="passport-other-heading" className="text-2xl text-white">
            Additional evidence
          </h2>
          <MaterialFactCards
            facts={asset.data.facts.filter((fact) => fact.category === 'other')}
          />
        </section>
      ) : null}

      <section aria-labelledby="evidence-export-heading">
        <h2 id="evidence-export-heading" className="text-2xl text-white">
          Public evidence export
        </h2>
        <p className="text-zinc-400">
          Download one bounded JSON snapshot of the public Passport, documents,
          open alerts, and finalized activity. The export is unavailable unless
          every public evidence source can be read.
        </p>
        <a
          className="inline-block text-sm font-medium text-lime-300"
          download="project-dino-passport-evidence.json"
          href={`/api/assets/${encodeURIComponent(asset.data.id)}/evidence-export`}
        >
          Download JSON evidence export
        </a>
      </section>

      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="text-2xl text-white">
          Finalized activity
        </h2>
        <p className="text-zinc-400">
          Finalized public events are shown in reverse block order. They do not
          establish legal ownership or official record status.
        </p>
        {history.data ? (
          <p className="mb-0 mt-3">
            <EvidenceTime label="As of" value={history.data.asOf} />
          </p>
        ) : null}
        {history.isPending ? (
          <p role="status">Loading finalized public activity...</p>
        ) : null}
        {history.isError ? (
          <p className="text-amber-200" role="alert">
            Finalized activity is unavailable. Do not infer that no events
            occurred.
          </p>
        ) : null}
        {history.data?.data.length === 0 ? (
          <p className="rounded-2xl border border-white/10 p-5 text-zinc-400">
            No finalized public events were returned for this asset.
          </p>
        ) : null}
        {history.data?.data.length ? (
          <div className="grid gap-4">
            {history.data.data.map((event) => (
              <article
                aria-label={`${event.eventName} finalized event`}
                className="rounded-2xl border border-white/10 p-5"
                key={event.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="m-0 text-lg text-white">
                      {event.eventName}
                    </h3>
                    <p className="mb-0 mt-2 text-sm text-zinc-500">
                      Block {event.blockNumber} · Log {event.logIndex}
                    </p>
                  </div>
                  <SourceLabelBadge source={event.source} />
                </div>
                <p className="mb-0 mt-4 break-all font-mono text-xs text-zinc-400">
                  {event.transactionHash}
                </p>
                <p className="mb-0 mt-3">
                  <EvidenceTime label="Finalized" value={event.finalizedAt} />
                </p>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="documents-heading">
        <h2 id="documents-heading" className="text-2xl text-white">
          Public documents
        </h2>
        <p className="text-zinc-400">
          Document links are published with provenance and integrity metadata.
          PROJECT DINO does not treat publication as approval.
        </p>
        {documents.data ? (
          <p className="mb-0 mt-3">
            <EvidenceTime label="As of" value={documents.data.asOf} />
          </p>
        ) : null}
        {documents.isPending ? (
          <p role="status">Loading authorized public documents...</p>
        ) : null}
        {documents.isError ? (
          <p className="text-amber-200" role="alert">
            Public documents are temporarily unavailable.
          </p>
        ) : null}
        {documents.data?.data.length === 0 ? (
          <p className="rounded-2xl border border-white/10 p-5 text-zinc-400">
            No authorized public documents are available for this asset.
          </p>
        ) : null}
        {documents.data ? (
          <div className="grid gap-4">
            {documents.data.data.map((document) => (
              <article
                className="rounded-2xl border border-white/10 p-5"
                key={document.id}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="m-0 text-lg text-white">{document.title}</h3>
                    <p className="mb-0 mt-2 text-sm text-zinc-500">
                      Version {document.version} · Published by{' '}
                      {document.publisher}
                    </p>
                    <p className="mb-0 mt-2">
                      <EvidenceTime
                        label="Published"
                        value={document.publishedAt}
                      />
                    </p>
                  </div>
                  <SourceLabelBadge source={document.source} />
                </div>
                <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-zinc-500">SHA-256</dt>
                    <dd className="ml-0 mt-1 break-all font-mono text-xs">
                      {document.sha256}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-zinc-500">
                      Publication rights evidence
                    </dt>
                    <dd className="ml-0 mt-1">{document.rightsEvidenceId}</dd>
                  </div>
                </dl>
                <a
                  className="mt-5 inline-block text-sm font-medium text-lime-300"
                  href={document.url}
                  rel="noreferrer"
                  target="_blank"
                >
                  Open public document
                </a>
              </article>
            ))}
          </div>
        ) : null}
      </section>

      <section aria-labelledby="alerts-heading">
        <h2 id="alerts-heading" className="text-2xl text-white">
          Operational alerts
        </h2>
        <p className="text-zinc-400">
          Open alerts report derived operational conditions from public inputs.
          They do not determine ownership, eligibility, or legal status.
        </p>
        {alerts.data ? (
          <p className="mb-0 mt-3">
            <EvidenceTime label="As of" value={alerts.data.asOf} />
          </p>
        ) : null}
        {alerts.isPending ? (
          <p role="status">Loading open operational alerts...</p>
        ) : null}
        {alerts.isError ? (
          <p className="text-amber-200" role="alert">
            Operational alerts are unavailable. Do not infer a clear state.
          </p>
        ) : null}
        {alerts.data?.data.length === 0 ? (
          <p className="rounded-2xl border border-white/10 p-5 text-zinc-400">
            No open operational alerts were returned for this asset.
          </p>
        ) : null}
        {alerts.data?.data.length ? (
          <OperationalAlertCards alerts={alerts.data.data} />
        ) : null}
      </section>
    </article>
  );
}
