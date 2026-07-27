import { LockKeyhole, Radio, Wallet } from 'lucide-react';

const boundaries = [
  {
    Icon: Wallet,
    label: 'Wallet authority',
    value: 'User controlled',
    detail: 'Project Dino never receives a private key or seed phrase.'
  },
  {
    Icon: Radio,
    label: 'Economic adapters',
    value: 'Unavailable',
    detail: 'No production registry, eligibility provider, or DEX is bound.'
  },
  {
    Icon: LockKeyhole,
    label: 'Transaction prompts',
    value: 'Disabled',
    detail: 'Phase 5 cannot request a signature or transaction.'
  }
] as const;

export function SettingsDashboardPage() {
  return (
    <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
      <div className="border-b border-[var(--dash-border-2)] px-4 py-3">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          Product boundary
        </div>
        <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
          Safety settings
        </h3>
      </div>
      <div className="divide-y divide-[var(--dash-border-2)]">
        {boundaries.map(({ Icon, label, value, detail }) => (
          <section className="px-4 py-3.5" key={label}>
            <div className="flex items-center gap-3">
              <Icon className="h-4 w-4 shrink-0 text-[var(--dash-t3)]" />
              <h2 className="m-0 flex-1 text-[13px] font-medium text-[var(--dash-text)]">
                {label}
              </h2>
              <strong className="font-mono text-[10px] font-medium uppercase tracking-widest text-[var(--dash-text)]">
                {value}
              </strong>
            </div>
            <p className="mb-0 mt-2 text-[12.5px] leading-5 text-[var(--dash-t2)]">
              {detail}
            </p>
          </section>
        ))}
      </div>
    </div>
  );
}
