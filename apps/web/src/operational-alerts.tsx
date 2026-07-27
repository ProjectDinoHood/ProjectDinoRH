import type { MonitorType, OperationalAlert } from '@project-dino/contracts';
import { EvidenceTime } from './evidence-time.js';
import { SourceLabelBadge } from './source-label.js';

const monitorLabels: Record<MonitorType, string> = {
  provider: 'Provider agreement',
  code: 'Contract code',
  role: 'Contract role',
  supply: 'Asset supply',
  pause: 'Pause state',
  policy: 'Transfer policy',
  document: 'Public document',
  source_conflict: 'Source conflict'
};

export function OperationalAlertCards({
  alerts
}: {
  alerts: readonly OperationalAlert[];
}) {
  return (
    <div className="grid gap-4">
      {alerts.map((alert) => (
        <article
          aria-label={`${alert.severity} ${monitorLabels[alert.type]} alert`}
          className="rounded-2xl border border-white/10 bg-white/[0.025] p-5"
          key={alert.id}
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="m-0 text-xs font-semibold uppercase tracking-[0.16em] text-amber-200">
                {alert.severity} operational alert
              </p>
              <h3 className="mb-0 mt-2 text-lg text-white">
                {monitorLabels[alert.type]}
              </h3>
            </div>
            <SourceLabelBadge source="derived_by_project_dino" />
          </div>
          <p className="mb-0 mt-4 text-sm leading-6 text-zinc-400">
            This alert records an operational condition from cited public
            inputs. It is not a legal or misconduct conclusion.
          </p>
          <dl className="mb-0 mt-5 grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-zinc-500">Network</dt>
              <dd className="ml-0 mt-1 break-all">{alert.networkId}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Scope</dt>
              <dd className="ml-0 mt-1 break-all">
                {alert.assetId ?? 'Network-level'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Evidence event</dt>
              <dd className="ml-0 mt-1 break-all">
                {alert.evidenceEventId ?? 'No chain event reference'}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Alert time</dt>
              <dd className="ml-0 mt-1">
                <EvidenceTime label="Opened" value={alert.openedAt} />
              </dd>
            </div>
          </dl>
        </article>
      ))}
    </div>
  );
}
