import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Copy, Plus, Zap, Circle } from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { Sparkline } from '@/components/dashboard/Sparkline';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  generateKeyFlow,
  revokeKeyFlow,
  sendWebhookFlow,
  upgradeTierFlow
} from '@/components/dashboard/processFlows';

const endpoints = [
  {
    method: 'POST',
    path: '/records',
    price: '$0.01',
    desc: 'Submit a new record + evidence pack'
  },
  {
    method: 'GET',
    path: '/records/:id',
    price: 'free',
    desc: 'Fetch anchored record + Merkle proof'
  },
  {
    method: 'POST',
    path: '/verify',
    price: '$0.005',
    desc: 'Independent verification challenge'
  },
  {
    method: 'GET',
    path: '/audit/:id',
    price: '$0.02',
    desc: 'Signed audit bundle (PDF)'
  }
];

const keys = [
  {
    name: 'prod-webhook',
    prefix: 'sk_live_9a4f…c210',
    created: '2026-01-14',
    last: '3m ago'
  },
  {
    name: 'staging',
    prefix: 'sk_test_7c2b…a915',
    created: '2026-03-02',
    last: '2h ago'
  }
];

export default function DashboardAPI() {
  const run = useProcess();
  const [copied, setCopied] = useState('');
  const copy = (v: string) => {
    void navigator.clipboard?.writeText(v);
    setCopied(v);
    toast.success('Copied to clipboard');
    setTimeout(() => setCopied(''), 1200);
  };

  return (
    <DashboardShell
      title="API & Webhooks"
      eyebrow="[ DEVELOPER SURFACE ]"
      subtitle="Metered x402 endpoints, wallet-signed webhooks, and rate-limited keys."
      actions={
        <button
          onClick={() => run(generateKeyFlow('prod-key'))}
          className="inline-flex items-center gap-2 bg-[#0a0a0a] text-[#f5f3ee] px-4 h-10 text-xs font-bold uppercase tracking-widest border border-[#0a0a0a] hover:bg-[#ccff00] hover:text-[#0a0a0a] transition"
        >
          <Plus className="h-4 w-4" /> New key
        </button>
      }
    >
      {/* Traffic */}
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-8">
          <Card
            delay={0.05}
            eyebrow="Traffic (24h)"
            title="482.1k calls"
            className="min-h-[260px]"
          >
            <div className="flex items-center gap-2 mb-3 text-xs text-[#0a0a0a]/60">
              <Circle className="h-2 w-2 fill-[#0a0a0a]" /> 2xx 476.8k
              <Circle className="h-2 w-2 fill-[#0a0a0a]/40 ml-3" /> 4xx 5.1k
              <Circle className="h-2 w-2 fill-[#0a0a0a]/20 ml-3" /> 5xx 0.2k
            </div>
            <Sparkline
              data={[
                120, 180, 240, 220, 300, 340, 420, 380, 460, 500, 480, 520
              ]}
              height={140}
            />
          </Card>
        </div>
        <div className="col-span-12 lg:col-span-4">
          <Card
            delay={0.1}
            eyebrow="Rate limit"
            title="Tier: Pro"
            className="min-h-[260px]"
          >
            <div className="text-4xl font-bold">
              10k{' '}
              <span className="text-sm font-mono text-[#0a0a0a]/50">
                req/min
              </span>
            </div>
            <div className="mt-4 h-3 rounded-full bg-[#0a0a0a]/10 overflow-hidden">
              <motion.div
                initial={{ width: 0 }}
                animate={{ width: '62%' }}
                transition={{ duration: 1.2 }}
                className="h-full bg-[#ccff00] border-r-2 border-[#0a0a0a]"
              />
            </div>
            <div className="mt-2 text-xs text-[#0a0a0a]/60 flex justify-between">
              <span>6,214 used</span>
              <span>3,786 free</span>
            </div>
            <button
              onClick={() => run(upgradeTierFlow())}
              className="mt-4 w-full border border-[#0a0a0a] hover:bg-[#0a0a0a] hover:text-[#f5f3ee] py-2 text-xs font-bold uppercase tracking-widest transition"
            >
              Upgrade tier
            </button>
          </Card>
        </div>
      </div>

      {/* Endpoints */}
      <div className="mt-5">
        <Card delay={0.15} eyebrow="Endpoints" title="Pricing (x402)">
          <div className="divide-y divide-[#0a0a0a]/8">
            {endpoints.map((e, i) => (
              <motion.div
                key={e.path}
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: i * 0.05 }}
                className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 py-3"
              >
                <span className="inline-flex items-center gap-1 border border-[#0a0a0a] px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest bg-[#0a0a0a] text-[#f5f3ee] w-fit">
                  {e.method}
                </span>
                <code className="font-mono text-sm flex-1 truncate">
                  {e.path}
                </code>
                <span className="text-xs text-[#0a0a0a]/60 flex-1 hidden md:block">
                  {e.desc}
                </span>
                <span className="font-mono text-sm font-bold whitespace-nowrap">
                  {e.price}
                </span>
                <button
                  onClick={() => copy(`https://api.projectdino.xyz${e.path}`)}
                  className="inline-flex items-center gap-1 text-xs uppercase tracking-widest font-bold border border-[#0a0a0a]/20 hover:border-[#0a0a0a] px-3 h-8 rounded-full transition"
                >
                  <Copy className="h-3.5 w-3.5" />{' '}
                  {copied.endsWith(e.path) ? 'copied' : 'copy'}
                </button>
              </motion.div>
            ))}
          </div>
        </Card>
      </div>

      {/* Keys + webhooks */}
      <div className="grid grid-cols-12 gap-4 lg:gap-5 mt-5">
        <div className="col-span-12 lg:col-span-7">
          <Card delay={0.2} eyebrow="API keys" title="Active">
            <div className="space-y-2">
              {keys.map((k) => (
                <div
                  key={k.prefix}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border border-[#0a0a0a]/12 rounded-xl px-4 py-3"
                >
                  <div>
                    <div className="font-bold text-sm">{k.name}</div>
                    <div className="font-mono text-xs text-[#0a0a0a]/60">
                      {k.prefix}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                      last: {k.last}
                    </div>
                    <button
                      onClick={() => copy(k.prefix)}
                      className="text-xs uppercase tracking-widest font-bold border border-[#0a0a0a]/20 hover:border-[#0a0a0a] px-3 h-8 rounded-full transition"
                    >
                      Copy
                    </button>
                    <button
                      onClick={() => run(revokeKeyFlow(k.name))}
                      className="text-xs uppercase tracking-widest font-bold border border-[#0a0a0a] px-3 h-8 rounded-full hover:bg-[#0a0a0a] hover:text-[#f5f3ee] transition"
                    >
                      Revoke
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
        <div className="col-span-12 lg:col-span-5">
          <Card
            delay={0.25}
            eyebrow="Webhooks"
            title="Signed events"
            className="h-full"
          >
            <div className="space-y-2">
              {[
                'record.anchored',
                'verification.signed',
                'discrepancy.flagged',
                'payout.settled'
              ].map((ev, i) => (
                <label
                  key={ev}
                  className="flex items-center justify-between border border-[#0a0a0a]/12 rounded-lg px-3 py-2.5 cursor-pointer hover:border-[#0a0a0a]/40 transition"
                >
                  <code className="font-mono text-xs">{ev}</code>
                  <input
                    type="checkbox"
                    defaultChecked={i < 3}
                    className="accent-[#0a0a0a] w-4 h-4"
                    onChange={(e) =>
                      toast.info(`${ev}: ${e.target.checked ? 'on' : 'off'}`)
                    }
                  />
                </label>
              ))}
            </div>
            <button
              onClick={() => run(sendWebhookFlow('record.anchored'))}
              className="mt-4 w-full inline-flex items-center justify-center gap-2 border border-[#0a0a0a] hover:bg-[#0a0a0a] hover:text-[#f5f3ee] py-2 text-xs font-bold uppercase tracking-widest transition"
            >
              <Zap className="h-4 w-4" /> Send test event
            </button>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
