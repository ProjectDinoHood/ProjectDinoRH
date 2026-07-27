import React, { useState } from 'react';
import { toast } from 'sonner';
import { Wallet, User, Bell, Building2, LogOut } from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  saveProfileFlow,
  withdrawFlow,
  changeWalletFlow,
  updateNotificationsFlow,
  switchTierFlow,
  enable2faFlow,
  signOutFlow
} from '@/components/dashboard/processFlows';

export default function DashboardSettings() {
  const run = useProcess();
  const [org, setOrg] = useState('Acme Custody Ltd.');
  const [email, setEmail] = useState('verifier@acme.io');
  const [notif, setNotif] = useState({
    record: true,
    discrepancy: true,
    payout: true,
    digest: false
  });
  const [tier, setTier] = useState(2);
  const [twoFA, setTwoFA] = useState(true);
  const tiers = ['Viewer', 'Verifier', 'Authorized', 'Organization'];

  return (
    <DashboardShell
      title="Settings"
      eyebrow="[ ORG & PROFILE ]"
      subtitle="Organisation identity, verifier profile, payout wallet, and notification routing."
      actions={
        <button
          onClick={() => run(saveProfileFlow(org))}
          className="inline-flex items-center gap-2 bg-[#0a0a0a] text-[#f5f3ee] px-4 h-10 text-xs font-bold tracking-widest uppercase border border-[#0a0a0a] hover:bg-[#ccff00] hover:text-[#0a0a0a] transition"
        >
          Save changes
        </button>
      }
    >
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        {/* Org */}
        <div className="col-span-12 lg:col-span-8">
          <Card
            delay={0.05}
            eyebrow="Organisation"
            title={
              <>
                <Building2 className="inline h-5 w-5 mr-1 -mt-1" /> Profile
              </>
            }
          >
            <div className="grid sm:grid-cols-2 gap-4">
              <label className="block">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                  Org name
                </span>
                <input
                  value={org}
                  onChange={(e) => setOrg(e.target.value)}
                  className="mt-1 w-full border border-[#0a0a0a]/20 bg-white/60 rounded-lg h-11 px-3 text-sm focus:outline-none focus:border-[#0a0a0a]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                  Jurisdiction
                </span>
                <select className="mt-1 w-full border border-[#0a0a0a]/20 bg-white/60 rounded-lg h-11 px-3 text-sm">
                  <option>United States (Delaware)</option>
                  <option>United Kingdom</option>
                  <option>Singapore</option>
                  <option>European Union</option>
                </select>
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                  Verifier email
                </span>
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="mt-1 w-full border border-[#0a0a0a]/20 bg-white/60 rounded-lg h-11 px-3 text-sm focus:outline-none focus:border-[#0a0a0a]"
                />
              </label>
              <label className="block sm:col-span-2">
                <span className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                  Tier
                </span>
                <div className="mt-1 grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {tiers.map((t, i) => (
                    <button
                      key={t}
                      onClick={() => {
                        setTier(i);
                        run(switchTierFlow(t));
                      }}
                      className={`h-11 border text-xs font-bold uppercase tracking-widest transition ${i === tier ? 'bg-[#0a0a0a] text-[#f5f3ee] border-[#0a0a0a]' : 'border-[#0a0a0a]/20 hover:border-[#0a0a0a]'}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </label>
            </div>
          </Card>
        </div>

        {/* Wallet */}
        <div className="col-span-12 lg:col-span-4">
          <Card
            delay={0.1}
            eyebrow="Payout wallet"
            title={
              <>
                <Wallet className="inline h-5 w-5 mr-1 -mt-1" /> DINO
              </>
            }
            className="h-full"
          >
            <div className="font-mono text-xs text-[#0a0a0a]/70 break-all">
              0x9a4f83b1c210…de51
            </div>
            <div className="mt-4 text-3xl font-bold">
              2,481{' '}
              <span className="text-sm font-mono text-[#0a0a0a]/50">DINO</span>
            </div>
            <div className="text-xs text-[#0a0a0a]/60">≈ $1,240.50 USDC</div>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => run(withdrawFlow('2,481 DINO'))}
                className="w-full h-10 bg-[#0a0a0a] text-[#f5f3ee] border border-[#0a0a0a] text-xs font-bold uppercase tracking-widest hover:bg-[#ccff00] hover:text-[#0a0a0a] transition"
              >
                Withdraw
              </button>
              <button
                onClick={() => run(changeWalletFlow())}
                className="w-full h-10 border border-[#0a0a0a]/20 hover:border-[#0a0a0a] text-xs font-bold uppercase tracking-widest transition"
              >
                Change wallet
              </button>
            </div>
          </Card>
        </div>

        {/* Notifications */}
        <div className="col-span-12 lg:col-span-7">
          <Card
            delay={0.15}
            eyebrow="Notifications"
            title={
              <>
                <Bell className="inline h-5 w-5 mr-1 -mt-1" /> Routing
              </>
            }
          >
            <div className="space-y-2">
              {(
                [
                  ['record', 'New records assigned to me'],
                  ['discrepancy', 'Discrepancy raised on my sign-offs'],
                  ['payout', 'Payouts settled to wallet'],
                  ['digest', 'Weekly verifier digest']
                ] as const
              ).map(([k, l]) => (
                <label
                  key={k}
                  className="flex items-center justify-between border border-[#0a0a0a]/12 rounded-xl px-4 py-3 cursor-pointer hover:border-[#0a0a0a]/40 transition"
                >
                  <span className="text-sm">{l}</span>
                  <input
                    type="checkbox"
                    checked={notif[k]}
                    onChange={(e) => {
                      const next = { ...notif, [k]: e.target.checked };
                      setNotif(next);
                      const count = Object.values(next).filter(Boolean).length;
                      run(updateNotificationsFlow(count));
                    }}
                    className="w-5 h-5 accent-[#0a0a0a]"
                  />
                </label>
              ))}
            </div>
          </Card>
        </div>

        {/* Danger */}
        <div className="col-span-12 lg:col-span-5">
          <Card
            delay={0.2}
            eyebrow="Session"
            title={
              <>
                <User className="inline h-5 w-5 mr-1 -mt-1" /> Access
              </>
            }
            className="h-full"
          >
            <div className="space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#0a0a0a]/60">Signed in as</span>
                <span className="font-mono text-xs">{email}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-[#0a0a0a]/60">2FA</span>
                <button
                  onClick={() => {
                    if (twoFA) {
                      setTwoFA(false);
                      toast.warning('2FA disabled');
                    } else {
                      setTwoFA(true);
                      run(enable2faFlow());
                    }
                  }}
                  className={`text-xs uppercase tracking-widest font-bold px-3 h-8 rounded-full border transition ${twoFA ? 'border-[#0a0a0a] bg-[#0a0a0a] text-[#f5f3ee]' : 'border-[#0a0a0a]/20 hover:border-[#0a0a0a]'}`}
                >
                  {twoFA ? 'Enabled' : 'Disabled'}
                </button>
              </div>
              <button
                onClick={() => run(signOutFlow())}
                className="mt-4 w-full inline-flex items-center justify-center gap-2 border border-[#0a0a0a] hover:bg-[#0a0a0a] hover:text-[#f5f3ee] py-2.5 text-xs font-bold uppercase tracking-widest transition"
              >
                <LogOut className="h-4 w-4" /> Sign out of all devices
              </button>
            </div>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
