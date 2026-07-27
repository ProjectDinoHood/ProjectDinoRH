import { useQuery } from '@tanstack/react-query';
import { getNetworkStatus, getOpenAlerts } from './api.js';
import {
  networkStatusExplanations,
  providerAgreementExplanations
} from './evidence-qualification.js';
import { EvidenceTime } from './evidence-time.js';
import { OperationalAlertCards } from './operational-alerts.js';

export function OpsPage() {
  const network = useQuery({
    queryKey: ['network'],
    queryFn: getNetworkStatus
  });
  const alerts = useQuery({
    queryKey: ['open-alerts'],
    queryFn: () => getOpenAlerts()
  });

  return (
    <section>
      <p className="text-sm font-semibold uppercase tracking-[0.2em] text-lime-300">
        Network
      </p>
      <h1 className="text-4xl font-semibold text-white sm:text-5xl">
        Observation health
      </h1>
      <p className="max-w-2xl text-zinc-400">
        Public operational state is qualified independently from issuer and
        partner declarations.
      </p>
      <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.035] p-6">
        {network.isPending ? (
          <p role="status">Checking network state...</p>
        ) : null}
        {network.isError ? (
          <p role="alert">Network state is unavailable.</p>
        ) : null}
        {network.data ? (
          <div>
            <dl className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              <Metric
                description={networkStatusExplanations[network.data.status]}
                label="Status"
                value={network.data.status}
              />
              <Metric
                label="Network"
                value={network.data.networkName ?? 'Not configured'}
              />
              <Metric
                label="Chain ID"
                value={network.data.chainId?.toString() ?? 'Not configured'}
              />
              <Metric
                description={
                  providerAgreementExplanations[network.data.providerAgreement]
                }
                label="Provider agreement"
                value={network.data.providerAgreement}
              />
              <Metric
                label="Latest observed block"
                value={
                  network.data.latestObservedBlock?.toString() ?? 'Not observed'
                }
              />
              <Metric label="Transaction access" value="Disabled" />
            </dl>
            <p className="mb-0 mt-6">
              <EvidenceTime label="Checked" value={network.data.checkedAt} />
            </p>
          </div>
        ) : null}
      </div>
      <section aria-labelledby="alerts-heading" className="mt-10">
        <h2 id="alerts-heading" className="text-2xl text-white">
          Operational alerts
        </h2>
        <p className="text-zinc-400">
          Open alerts report derived operational conditions from public inputs.
          They are not legal or misconduct conclusions.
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
            No open operational alerts were returned for this view.
          </p>
        ) : null}
        {alerts.data?.data.length ? (
          <OperationalAlertCards alerts={alerts.data.data} />
        ) : null}
      </section>
    </section>
  );
}

function Metric({
  description,
  label,
  value
}: {
  description?: string;
  label: string;
  value: string;
}) {
  return (
    <div>
      <dt className="text-sm text-zinc-500">{label}</dt>
      <dd className="ml-0 mt-2">
        <span className="font-medium capitalize text-white">{value}</span>
        {description ? (
          <p className="mb-0 mt-2 text-sm leading-6 text-zinc-400">
            {description}
          </p>
        ) : null}
      </dd>
    </div>
  );
}
