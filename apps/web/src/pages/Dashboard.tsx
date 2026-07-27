import React from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  ShieldCheck,
  Database,
  Code2,
  Activity
} from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { RingGauge } from '@/components/dashboard/RingGauge';
import { Sparkline } from '@/components/dashboard/Sparkline';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  anchorFlow,
  exportAuditFlow
} from '@/components/dashboard/processFlows';

const kpis = [
  {
    label: 'Records anchored (24h)',
    value: '48,213',
    delta: '+12.4%',
    spark: [12, 18, 14, 22, 30, 26, 34, 40, 38, 46, 52, 58]
  },
  {
    label: 'Verifier findings',
    value: '312',
    delta: '+3.8%',
    spark: [4, 6, 5, 8, 7, 9, 12, 10, 14, 13, 16, 18]
  },
  {
    label: 'Chain uptime',
    value: '99.982%',
    delta: '30d',
    spark: [
      98, 99, 99, 99.5, 99.8, 99.7, 99.9, 99.9, 99.95, 99.98, 99.98, 99.98
    ]
  },
  {
    label: 'DINO points paid',
    value: '1.28M',
    delta: 'week',
    spark: [10, 20, 18, 25, 30, 42, 55, 60, 72, 88, 96, 128]
  }
];

const quickLinks = [
  {
    to: '/dashboard/records',
    label: 'Records',
    desc: 'Browse anchored submissions',
    Icon: Database
  },
  {
    to: '/dashboard/verify',
    label: 'Verify',
    desc: 'Open the verifier workspace',
    Icon: ShieldCheck
  },
  {
    to: '/dashboard/api',
    label: 'API',
    desc: 'Endpoints, keys, webhooks',
    Icon: Code2
  },
  {
    to: '/dashboard/settings',
    label: 'Settings',
    desc: 'Org profile & payouts',
    Icon: Activity
  }
];

export default function Dashboard() {
  const run = useProcess();
  return (
    <DashboardShell
      title="Overview"
      subtitle="A snapshot only - jump into Records, Verify, API, or Settings for the full surface."
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => run(anchorFlow())}
            className="inline-flex items-center gap-2 bg-white text-[#0a0a0a] border border-white/20 px-4 h-10 rounded-full text-xs font-bold tracking-[0.15em] uppercase hover:bg-[#ccff00] transition"
          >
            Anchor record <ArrowUpRight className="h-4 w-4" />
          </button>
          <button
            onClick={() => run(exportAuditFlow())}
            className="inline-flex items-center gap-2 bg-transparent text-white border border-white/25 px-4 h-10 rounded-full text-xs font-bold tracking-[0.15em] uppercase hover:bg-white/10 transition"
          >
            Export audit <ArrowUpRight className="h-4 w-4" />
          </button>
        </div>
      }
    >
      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 lg:gap-5">
        {kpis.map((k, i) => (
          <Card key={k.label} delay={i * 0.05} className="min-h-[150px]">
            <div className="font-mono text-[10px] tracking-[0.25em] uppercase text-[#0a0a0a]/50">
              {k.label}
            </div>
            <div className="mt-3 flex items-end justify-between gap-3">
              <div className="text-2xl lg:text-3xl font-bold text-[#0a0a0a]">
                {k.value}
              </div>
              <span className="text-[10px] font-mono uppercase tracking-wider border border-[#0a0a0a]/30 px-2 py-0.5 rounded-full text-[#0a0a0a]/70">
                {k.delta}
              </span>
            </div>
            <div className="mt-3 h-10 -mx-1">
              <Sparkline data={k.spark} />
            </div>
          </Card>
        ))}
      </div>

      {/* Health + quick nav */}
      <div className="grid grid-cols-12 gap-4 lg:gap-5 mt-5">
        <div className="col-span-12 lg:col-span-4">
          <Card
            delay={0.1}
            eyebrow="Chain health"
            title="Live"
            className="min-h-[280px]"
          >
            <div className="flex items-center gap-6">
              <RingGauge
                value={0.9998}
                display="99.98%"
                label="Uptime"
                color="#0a0a0a"
              />
              <div className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[#0a0a0a]/60">Peers</span>
                  <span className="font-mono">184 / 190</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[#0a0a0a]/60">Block time</span>
                  <span className="font-mono">2.04s</span>
                </div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-[#0a0a0a]/60">Last finality</span>
                  <span className="font-mono">12s ago</span>
                </div>
              </div>
            </div>
            <Link
              to="/dashboard/api"
              className="mt-6 inline-flex items-center gap-1 text-xs font-bold tracking-widest uppercase hover:underline"
            >
              API metrics <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </Card>
        </div>
        <div className="col-span-12 lg:col-span-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 lg:gap-5 h-full">
            {quickLinks.map((q, i) => (
              <Link key={q.to} to={q.to} className="group h-full">
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.15 + i * 0.05 }}
                  whileHover={{ y: -3 }}
                  className="h-full rounded-[24px] border border-[#0a0a0a]/12 bg-white/60 backdrop-blur-xl p-5 lg:p-6 flex flex-col justify-between transition group-hover:border-[#0a0a0a]"
                >
                  <div>
                    <q.Icon className="h-5 w-5 text-[#0a0a0a]/70 group-hover:text-[#0a0a0a]" />
                    <div className="text-lg font-bold uppercase mt-3">
                      {q.label}
                    </div>
                    <div className="text-xs text-[#0a0a0a]/60 mt-1">
                      {q.desc}
                    </div>
                  </div>
                  <div className="flex items-center justify-end mt-4 text-[10px] font-mono tracking-widest uppercase text-[#0a0a0a]/50 group-hover:text-[#0a0a0a]">
                    Open{' '}
                    <ArrowUpRight className="h-3.5 w-3.5 ml-1 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                  </div>
                </motion.div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </DashboardShell>
  );
}
