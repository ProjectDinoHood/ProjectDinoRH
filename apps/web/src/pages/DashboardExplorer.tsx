import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import {
  Search,
  Hash,
  ExternalLink,
  ArrowUpRight,
  Building2,
  FileCheck2
} from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { Sparkline } from '@/components/dashboard/Sparkline';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import { shareViewFlow, verifyFlow } from '@/components/dashboard/processFlows';

const ORGS = [
  {
    name: 'Acme Custody',
    region: 'US · NY',
    records: 12483,
    verified: 98.2,
    series: 41
  },
  {
    name: 'Meridian Trust',
    region: 'UK · LON',
    records: 8194,
    verified: 97.4,
    series: 27
  },
  {
    name: 'Northwind Assets',
    region: 'SG',
    records: 6512,
    verified: 99.1,
    series: 22
  },
  {
    name: 'Kestrel Bank',
    region: 'CH · ZRH',
    records: 5820,
    verified: 96.7,
    series: 19
  },
  {
    name: 'Vertex Group',
    region: 'DE · FRA',
    records: 4211,
    verified: 95.9,
    series: 15
  },
  {
    name: 'Halcyon Registry',
    region: 'JP · TYO',
    records: 3980,
    verified: 98.8,
    series: 13
  }
];

const RECENT = [
  {
    hash: '0x9a4f83b1c210…de51',
    org: 'Acme Custody',
    type: 'record-set',
    ago: '12s'
  },
  {
    hash: '0xa1c5d29f0b41…7c02',
    org: 'Meridian Trust',
    type: 'evidence-hash',
    ago: '54s'
  },
  {
    hash: '0xbb2010ee45cf…9931',
    org: 'Northwind Assets',
    type: 'attestation',
    ago: '2m'
  },
  {
    hash: '0x4321fe98abcd…10aa',
    org: 'Kestrel Bank',
    type: 'correction',
    ago: '4m'
  }
];

export default function DashboardExplorer() {
  const run = useProcess();
  const [q, setQ] = useState('');
  return (
    <DashboardShell
      title="Record Explorer"
      eyebrow="[ PUBLIC LEDGER · READ-ONLY ]"
      subtitle="Search organization profiles, record sets, and evidence hashes. Every entry is an append-only anchor on Robinhood Chain."
      actions={
        <button
          onClick={() => run(shareViewFlow())}
          className="inline-flex items-center gap-2 bg-white text-[#0a0a0a] px-4 h-10 rounded-full text-xs font-bold tracking-widest uppercase hover:bg-[#ccff00] transition border border-white/30"
        >
          Share view <ExternalLink className="h-4 w-4" />
        </button>
      }
    >
      {/* Search + summary */}
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-8">
          <Card delay={0} className="min-h-[150px]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (q)
                  toast.info(`Explorer search: "${q}"`, {
                    description: 'Demo - no live matching.'
                  });
              }}
              className="flex items-center gap-3 border border-[#0a0a0a]/15 bg-white/70 rounded-full px-4 h-12"
            >
              <Search className="h-4 w-4 text-[#0a0a0a]/60" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by organization, series, tx hash, evidence CID…"
                className="flex-1 bg-transparent text-sm outline-none placeholder:text-[#0a0a0a]/40"
              />
              <button className="text-[10px] font-bold tracking-widest uppercase bg-[#0a0a0a] text-[#f5f3ee] px-3 h-8 rounded-full">
                Query
              </button>
            </form>
            <div className="mt-4 flex flex-wrap gap-2">
              {[
                'record-set',
                'evidence-hash',
                'attestation',
                'correction',
                'org-profile'
              ].map((t) => (
                <button
                  key={t}
                  onClick={() => toast.info(`Filter: ${t}`)}
                  className="text-[10px] font-mono uppercase tracking-widest border border-[#0a0a0a]/20 rounded-full px-3 py-1 hover:bg-[#0a0a0a] hover:text-[#f5f3ee] transition"
                >
                  {t}
                </button>
              ))}
            </div>
          </Card>
        </div>
        <div className="col-span-6 lg:col-span-2">
          <Card delay={0.05}>
            <div className="font-mono text-[10px] tracking-[0.25em] uppercase text-[#0a0a0a]/50">
              Orgs indexed
            </div>
            <div className="text-2xl font-bold mt-2">1,284</div>
            <div className="mt-3 h-8">
              <Sparkline data={[3, 5, 6, 7, 9, 12, 14, 18, 20, 24, 28, 30]} />
            </div>
          </Card>
        </div>
        <div className="col-span-6 lg:col-span-2">
          <Card delay={0.1}>
            <div className="font-mono text-[10px] tracking-[0.25em] uppercase text-[#0a0a0a]/50">
              Public records
            </div>
            <div className="text-2xl font-bold mt-2">4.82M</div>
            <div className="mt-3 h-8">
              <Sparkline
                data={[10, 14, 18, 22, 30, 35, 42, 55, 68, 80, 96, 120]}
              />
            </div>
          </Card>
        </div>
      </div>

      {/* Organizations directory */}
      <div className="grid grid-cols-12 gap-4 lg:gap-5 mt-5">
        <div className="col-span-12 lg:col-span-8">
          <Card
            delay={0.15}
            eyebrow="Participant directory"
            title="Submitting organizations"
            className="min-h-[420px]"
          >
            <div className="overflow-x-auto -mx-2">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
                    <th className="px-2 py-2">Organization</th>
                    <th className="px-2 py-2">Region</th>
                    <th className="px-2 py-2 text-right">Records</th>
                    <th className="px-2 py-2 text-right">Series</th>
                    <th className="px-2 py-2 text-right">Verified</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {ORGS.map((o, i) => (
                    <motion.tr
                      key={o.name}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.05 * i }}
                      className="border-t border-[#0a0a0a]/10 hover:bg-[#0a0a0a]/5"
                    >
                      <td className="px-2 py-3 font-bold uppercase tracking-wide">
                        <div className="flex items-center gap-2">
                          <Building2 className="h-4 w-4 text-[#0a0a0a]/60" />
                          {o.name}
                        </div>
                      </td>
                      <td className="px-2 py-3 font-mono text-xs text-[#0a0a0a]/70">
                        {o.region}
                      </td>
                      <td className="px-2 py-3 text-right font-mono">
                        {o.records.toLocaleString()}
                      </td>
                      <td className="px-2 py-3 text-right font-mono">
                        {o.series}
                      </td>
                      <td className="px-2 py-3 text-right font-mono">
                        {o.verified}%
                      </td>
                      <td className="px-2 py-3 text-right">
                        <button
                          onClick={() =>
                            run(
                              verifyFlow(
                                `org:${o.name.toLowerCase().replace(/\s+/g, '-')}`,
                                o.name
                              )
                            )
                          }
                          className="text-[10px] font-mono uppercase tracking-widest hover:underline inline-flex items-center gap-1"
                        >
                          Open <ArrowUpRight className="h-3 w-3" />
                        </button>
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-4 text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
              Directory only - ProjectDino does not certify org identity,
              licensing, or eligibility.
            </p>
          </Card>
        </div>

        <div className="col-span-12 lg:col-span-4 space-y-5">
          <Card
            delay={0.2}
            eyebrow="Anchoring feed"
            title="Just now"
            className="min-h-[200px]"
          >
            <div className="space-y-3">
              {RECENT.map((r, i) => (
                <motion.div
                  key={r.hash}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.1 + i * 0.05 }}
                  className="flex items-center justify-between gap-2 border border-[#0a0a0a]/10 rounded-xl px-3 py-2 bg-white/50"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1 font-mono text-xs truncate">
                      <Hash className="h-3 w-3 text-[#0a0a0a]/50" />
                      {r.hash}
                    </div>
                    <div className="text-[10px] uppercase tracking-widest text-[#0a0a0a]/60">
                      {r.org} · {r.type}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-[#0a0a0a]/50">
                    {r.ago}
                  </span>
                </motion.div>
              ))}
            </div>
          </Card>
          <Card
            delay={0.25}
            eyebrow="Boundary reminder"
            title="What anchoring proves"
          >
            <p className="text-sm text-[#0a0a0a]/70 leading-relaxed">
              An anchored record proves that specified data was submitted at a
              given time and has not been altered. It does not prove the
              underlying transaction was lawful, valid, complete, or correctly
              classified.
            </p>
            <div className="mt-4 inline-flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/60">
              <FileCheck2 className="h-3.5 w-3.5" /> Proof-only · Not a
              marketplace
            </div>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
