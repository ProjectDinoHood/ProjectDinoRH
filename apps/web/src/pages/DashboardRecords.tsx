import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { Hash, Download, ArrowUpRight, Search } from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { Sparkline } from '@/components/dashboard/Sparkline';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  anchorFlow,
  exportCsvFlow,
  verifyFlow
} from '@/components/dashboard/processFlows';

const ALL = Array.from({ length: 32 }).map((_, i) => {
  const orgs = [
    'Acme Custody',
    'Meridian Trust',
    'Northwind Assets',
    'Kestrel Bank',
    'Vertex Group'
  ];
  const status = ['anchored', 'pending', 'flagged'] as const;
  return {
    id: `0x${(0x9a4f83b1c210 + i * 17).toString(16)}…de${(51 + i) % 100}`,
    org: orgs[i % orgs.length],
    series: `TREASURY-2026Q${(i % 4) + 1}`,
    amount: `$${(120 + i * 13).toLocaleString()}k`,
    status: status[i % 3],
    ts: `04:${(10 + i) % 60}:11Z`
  };
});

const filters = ['all', 'anchored', 'pending', 'flagged'] as const;

export default function DashboardRecords() {
  const run = useProcess();
  const [filter, setFilter] = useState<(typeof filters)[number]>('all');
  const [q, setQ] = useState('');
  const rows = useMemo(
    () =>
      ALL.filter(
        (r) =>
          (filter === 'all' || r.status === filter) &&
          (q === '' ||
            r.org.toLowerCase().includes(q.toLowerCase()) ||
            r.id.includes(q))
      ),
    [filter, q]
  );

  return (
    <DashboardShell
      title="Records"
      eyebrow="[ RECORD LEDGER ]"
      subtitle="Every submission anchored on Robinhood Chain. Filter, inspect, and export cryptographic proof."
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => run(anchorFlow())}
            className="inline-flex items-center gap-2 bg-white text-[#0a0a0a] border border-white/20 px-4 h-10 rounded-full text-xs font-bold tracking-widest uppercase hover:bg-[#ccff00] transition"
          >
            Anchor record
          </button>
          <button
            onClick={() => run(exportCsvFlow(rows.length))}
            className="inline-flex items-center gap-2 border border-white/25 text-white px-4 h-10 rounded-full text-xs font-bold tracking-widest uppercase hover:bg-white/10 transition"
          >
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
      }
    >
      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 lg:gap-5 mb-5">
        {[
          {
            l: 'Total records',
            v: '2.4M',
            s: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 18]
          },
          {
            l: 'Anchored today',
            v: '48,213',
            s: [10, 15, 12, 18, 22, 25, 30, 28, 34, 40, 44, 52]
          },
          {
            l: 'Pending review',
            v: '124',
            s: [8, 10, 7, 12, 11, 9, 14, 15, 13, 17, 14, 16]
          },
          { l: 'Flagged (7d)', v: '9', s: [2, 1, 3, 1, 2, 4, 2, 3, 1, 2, 3, 2] }
        ].map((k, i) => (
          <Card key={k.l} delay={i * 0.05} className="min-h-[130px]">
            <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
              {k.l}
            </div>
            <div className="text-2xl font-bold mt-2">{k.v}</div>
            <div className="mt-2 h-8 -mx-1">
              <Sparkline data={k.s} height={40} />
            </div>
          </Card>
        ))}
      </div>

      {/* Filter bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 mb-4">
        <div className="flex items-center gap-2 flex-1 border border-[#0a0a0a]/15 bg-white/60 backdrop-blur rounded-full px-4 h-11">
          <Search className="h-4 w-4 text-[#0a0a0a]/50" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search org, hash, series…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-[#0a0a0a]/40"
          />
        </div>
        <div className="flex items-center gap-1 border border-[#0a0a0a]/15 bg-white/60 backdrop-blur rounded-full p-1">
          {filters.map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 h-9 text-[10px] uppercase tracking-widest font-bold rounded-full transition ${filter === f ? 'bg-[#0a0a0a] text-[#f5f3ee]' : 'text-[#0a0a0a]/60 hover:text-[#0a0a0a]'}`}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <Card delay={0.1}>
        <div className="overflow-x-auto -mx-5 lg:-mx-6">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
                <th className="text-left font-normal px-5 lg:px-6 py-2">
                  Hash
                </th>
                <th className="text-left font-normal px-3 py-2">Org</th>
                <th className="text-left font-normal px-3 py-2 hidden md:table-cell">
                  Series
                </th>
                <th className="text-right font-normal px-3 py-2 hidden sm:table-cell">
                  Amount
                </th>
                <th className="text-left font-normal px-3 py-2">Status</th>
                <th className="text-right font-normal px-5 lg:px-6 py-2">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 12).map((r, i) => (
                <motion.tr
                  key={r.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: i * 0.02 }}
                  className="border-t border-[#0a0a0a]/8 hover:bg-[#0a0a0a]/5 transition"
                >
                  <td className="px-5 lg:px-6 py-3 font-mono text-xs whitespace-nowrap">
                    <Hash className="inline h-3 w-3 mr-1" />
                    {r.id}
                  </td>
                  <td className="px-3 py-3 font-medium">{r.org}</td>
                  <td className="px-3 py-3 font-mono text-xs hidden md:table-cell">
                    {r.series}
                  </td>
                  <td className="px-3 py-3 text-right font-mono hidden sm:table-cell">
                    {r.amount}
                  </td>
                  <td className="px-3 py-3">
                    <span
                      className={`inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-widest border px-2 py-0.5 rounded-full ${
                        r.status === 'anchored'
                          ? 'border-[#0a0a0a]/40'
                          : r.status === 'flagged'
                            ? 'border-[#0a0a0a] bg-[#ccff00]'
                            : 'border-[#0a0a0a]/20 text-[#0a0a0a]/60'
                      }`}
                    >
                      <span className="w-1 h-1 rounded-full bg-[#0a0a0a]" />
                      {r.status}
                    </span>
                  </td>
                  <td className="px-5 lg:px-6 py-3 text-right">
                    <button
                      onClick={() => run(verifyFlow(r.id, r.org))}
                      className="inline-flex items-center gap-1 text-xs font-bold uppercase tracking-widest hover:underline"
                    >
                      Inspect <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 flex items-center justify-between text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50">
          <span>Showing 12 of {rows.length}</span>
          <button
            onClick={() => toast.info('Load more (demo)')}
            className="hover:text-[#0a0a0a]"
          >
            Load more →
          </button>
        </div>
      </Card>
    </DashboardShell>
  );
}
