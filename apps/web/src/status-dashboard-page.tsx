import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Database,
  LockKeyhole,
  Radio,
  ShieldAlert
} from 'lucide-react';
import { getNetworkStatus, getOpenAlerts } from './api.js';
import { enumLabel, formatDateTime } from './display.js';
import { useI18n } from './i18n';

export function StatusDashboardPage() {
  const { locale, text } = useI18n();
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
              {text('Configured network', '已配置网络')}
            </div>
            <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
              {network.data?.networkName ?? text('Unavailable', '不可用')}
            </h3>
          </div>
          <div className="divide-y divide-[var(--dash-border-2)]">
            <StatusRow
              Icon={Activity}
              label={text('State', '状态')}
              value={
                network.data
                  ? enumLabel(network.data.status, locale)
                  : network.isError
                    ? text('Unavailable', '不可用')
                    : text('Checking', '检查中')
              }
            />
            <StatusRow
              Icon={Radio}
              label={text('Provider agreement', '提供商一致性')}
              value={
                network.data
                  ? enumLabel(network.data.providerAgreement, locale)
                  : text('Unknown', '未知')
              }
            />
            <StatusRow
              Icon={Database}
              label={text('Latest block', '最新区块')}
              value={
                network.data?.latestObservedBlock === null ||
                network.data?.latestObservedBlock === undefined
                  ? text('Unavailable', '不可用')
                  : String(network.data.latestObservedBlock)
              }
            />
            <StatusRow
              Icon={LockKeyhole}
              label={text('Transaction access', '交易权限')}
              value={text('Disabled', '已禁用')}
            />
          </div>
          {network.data ? (
            <time
              className="block border-t border-[var(--dash-border-2)] px-4 py-2.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]"
              dateTime={network.data.checkedAt}
            >
              {text('Checked', '检查时间：')}{' '}
              {formatDateTime(network.data.checkedAt, locale)}
            </time>
          ) : null}
        </div>
      </div>
      <div className="col-span-12 lg:col-span-7">
        <div className="overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="border-b border-[var(--dash-border-2)] px-4 py-3">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
              {text('Public monitoring', '公共监控')}
            </div>
            <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
              {text('Open alerts', '未关闭的警报')}
            </h3>
          </div>
          {alerts.isPending ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
              {text(
                'Loading configured monitoring state…',
                '正在加载已配置的监控状态…'
              )}
            </p>
          ) : null}
          {alerts.isError ? (
            <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
              {text('The alert store is not configured.', '尚未配置警报存储。')}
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
                    {enumLabel(alert.type, locale)}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
                    {alert.assetId ?? text('Network', '网络')} ·{' '}
                    {enumLabel(alert.severity, locale)} ·{' '}
                    {formatDateTime(alert.openedAt, locale)}
                  </div>
                </div>
              </div>
            ))}
            {alerts.data?.data.length === 0 ? (
              <p className="px-4 py-8 text-center text-[13px] text-[var(--dash-t3)]">
                {text(
                  'No open alerts were returned.',
                  '当前没有未关闭的警报。'
                )}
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
