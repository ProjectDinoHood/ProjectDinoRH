import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Database,
  LockKeyhole,
  Radio,
  ShieldAlert
} from 'lucide-react';
import { getNetworkStatus, getOpenAlerts } from './api.js';
import { formatDateTime, titleCase } from './display.js';

export function StatusDashboardPage() {
  const network = useQuery({
    queryKey: ['network'],
    queryFn: getNetworkStatus
  });
  const alerts = useQuery({
    queryKey: ['alerts'],
    queryFn: () => getOpenAlerts(),
    retry: false
  });

  return (
    <div className="grid grid-cols-12 gap-4 lg:gap-5">
      <div className="col-span-12 lg:col-span-5">
        <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="border-b border-[var(--dash-border-2)] px-4 py-3">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
              Configured network
            </div>
            <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
              {network.data?.networkName ?? 'Unavailable'}
            </h3>
          </div>
          <div className="divide-y divide-[var(--dash-border-2)]">
            <StatusRow
              Icon={Activity}
              label="State"
              value={
                network.data
                  ? titleCase(network.data.status)
                  : network.isError
                    ? 'Unavailable'
                    : 'Checking'
              }
            />
            <StatusRow
              Icon={Radio}
              label="Provider agreement"
              value={
                network.data
                  ? titleCase(network.data.providerAgreement)
                  : 'Unknown'
              }
            />
            <StatusRow
              Icon={Database}
              label="Latest block"
              value={
                network.data?.latestObservedBlock === null ||
                network.data?.latestObservedBlock === undefined
                  ? 'Unavailable'
                  : String(network.data.latestObservedBlock)
              }
            />
            <StatusRow
              Icon={LockKeyhole}
              label="Transaction access"
              value="Disabled"
            />
          </div>
          {network.data ? (
            <time
              className="block border-t border-[var(--dash-border-2)] px-4 py-2.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]"
              dateTime={network.data.checkedAt}
            >
              Checked {formatDateTime(network.data.checkedAt)}
            </time>
          ) : null}
        </div>
      </div>
      <div className="col-span-12 lg:col-span-7">
        <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="border-b border-[var(--dash-border-2)] px-4 py-3">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
              Public monitoring
            </div>
            <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
              Open alerts
            </h3>
          </div>
          {alerts.isPending ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
              Loading configured monitoring state…
            </p>
          ) : null}
          {alerts.isError ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
              The alert store is not configured.
            </p>
          ) : null}
          <div className="divide-y divide-[var(--dash-border-2)]">
            {alerts.data?.data.map((alert) => (
              <div
                className="flex items-start gap-3 px-4 py-2.5"
                key={alert.id}
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#f0b429]" />
                <div className="min-w-0 flex-1">
                  <div className="text-[12.5px] font-medium text-[var(--dash-text)]">
                    {titleCase(alert.type)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                    {alert.assetId ?? 'Network'} · {alert.severity} ·{' '}
                    {formatDateTime(alert.openedAt)}
                  </div>
                </div>
              </div>
            ))}
            {alerts.data?.data.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
                No open alerts were returned.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusRow({
  Icon,
  label,
  value
}: {
  Icon: typeof Activity;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <Icon className="h-4 w-4 shrink-0 text-[var(--dash-t3)]" />
      <span className="flex-1 text-[12.5px] text-[var(--dash-t2)]">
        {label}
      </span>
      <strong className="font-mono text-[11px] font-medium tabular-nums text-[var(--dash-text)]">
        {value}
      </strong>
    </div>
  );
}
