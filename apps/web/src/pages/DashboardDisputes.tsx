import React, { useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  MessageSquare
} from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { RingGauge } from '@/components/dashboard/RingGauge';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  disputeFlow,
  correctionFlow
} from '@/components/dashboard/processFlows';

type Dispute = {
  id: string;
  record: string;
  org: string;
  reason: string;
  raisedBy: string;
  status: 'open' | 'in-review' | 'corrected' | 'dismissed';
  age: string;
};

const DATA: Dispute[] = [
  {
    id: 'D-4821',
    record: '0x9a4f…de51',
    org: 'Acme Custody',
    reason: 'Timestamp mismatch vs source system',
    raisedBy: 'verifier-0x21a…',
    status: 'open',
    age: '4m'
  },
  {
    id: 'D-4820',
    record: '0xa1c5…7c02',
    org: 'Meridian Trust',
    reason: 'Evidence CID unreachable',
    raisedBy: 'verifier-0xd8c…',
    status: 'in-review',
    age: '18m'
  },
  {
    id: 'D-4818',
    record: '0xbb20…9931',
    org: 'Northwind Assets',
    reason: 'Missing counter-signature',
    raisedBy: 'verifier-0x88f…',
    status: 'in-review',
    age: '1h'
  },
  {
    id: 'D-4815',
    record: '0x4321…10aa',
    org: 'Kestrel Bank',
    reason: 'Amount does not reconcile',
    raisedBy: 'verifier-0x02b…',
    status: 'corrected',
    age: '3h'
  },
  {
    id: 'D-4810',
    record: '0x77aa…44cc',
    org: 'Vertex Group',
    reason: 'Duplicate submission',
    raisedBy: 'verifier-0x91e…',
    status: 'dismissed',
    age: '6h'
  },
  {
    id: 'D-4808',
    record: '0x5511…ff90',
    org: 'Halcyon Registry',
    reason: 'Hash re-org detected',
    raisedBy: 'verifier-0x14a…',
    status: 'open',
    age: '9h'
  }
];

const statusStyle: Record<Dispute['status'], string> = {
  open: 'bg-[#0a0a0a] text-[#f5f3ee]',
  'in-review': 'bg-white text-[#0a0a0a] border border-[#0a0a0a]',
  corrected: 'bg-[#ccff00] text-[#0a0a0a]',
  dismissed: 'bg-white/60 text-[#0a0a0a]/60 border border-[#0a0a0a]/20'
};

const filters = ['all', 'open', 'in-review', 'corrected', 'dismissed'] as const;

export default function DashboardDisputes() {
  const run = useProcess();
  const [f, setF] = useState<(typeof filters)[number]>('all');
  const rows = DATA.filter((d) => f === 'all' || d.status === f);

  return (
    <DashboardShell
      title="Disputes & Corrections"
      eyebrow="[ APPEND-ONLY CORRECTION TRAIL ]"
      subtitle="Verifiers flag inconsistencies. Submitting orgs respond with corrections. Every step is anchored - the original record is never overwritten."
      actions={
        <button
          onClick={() => run(disputeFlow())}
          className="inline-flex items-center gap-2 bg-white text-[#0a0a0a] px-4 h-10 rounded-full text-xs font-bold tracking-widest uppercase hover:bg-[#ccff00] transition border border-white/30"
        >
          Raise dispute <ArrowUpRight className="h-4 w-4" />
        </button>
      }
    >
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
        <div>
          <Card delay={0} eyebrow="Open">
            <div className="text-2xl sm:text-3xl font-bold">14</div>
            <div className="text-[11px] sm:text-xs text-[#0a0a0a]/60 mt-1 break-words">
              Awaiting first response
            </div>
          </Card>
        </div>
        <div>
          <Card delay={0.05} eyebrow="In review">
            <div className="text-2xl sm:text-3xl font-bold">7</div>
            <div className="text-[11px] sm:text-xs text-[#0a0a0a]/60 mt-1 break-words">
              Verifier ↔ org exchange
            </div>
          </Card>
        </div>
        <div>
          <Card delay={0.1} eyebrow="Corrected 7d">
            <div className="text-2xl sm:text-3xl font-bold">62</div>
            <div className="text-[11px] sm:text-xs text-[#0a0a0a]/60 mt-1 break-words">
              Anchored correction record
            </div>
          </Card>
        </div>
        <div>
          <Card delay={0.15} eyebrow="Median resolution">
            <div className="flex items-center gap-3 flex-wrap">
              <RingGauge
                value={0.72}
                display="4.1h"
                label="Time"
                color="#0a0a0a"
              />
              <div className="text-[11px] sm:text-xs text-[#0a0a0a]/60 min-w-0">
                from flag to
                <br />
                anchored correction
              </div>
            </div>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4 lg:gap-5 mt-4 sm:mt-5">
        <div className="col-span-12 lg:col-span-8">
          <Card
            delay={0.2}
            eyebrow="Correction trail"
            title="All disputes"
            className="min-h-[420px]"
          >
            <div className="flex flex-wrap gap-2 mb-4">
              {filters.map((x) => (
                <button
                  key={x}
                  onClick={() => setF(x)}
                  className={`text-[10px] font-mono uppercase tracking-widest rounded-full px-3 py-1 border transition ${f === x ? 'bg-[#0a0a0a] text-[#f5f3ee] border-[#0a0a0a]' : 'border-[#0a0a0a]/20 hover:border-[#0a0a0a]'}`}
                >
                  {x}
                </button>
              ))}
            </div>
            <div className="space-y-2">
              {rows.map((d, i) => (
                <motion.div
                  key={d.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.03 * i }}
                  className="flex flex-col md:grid md:grid-cols-12 md:items-center gap-2 md:gap-3 border border-[#0a0a0a]/10 rounded-xl px-3 py-3 bg-white/50 hover:bg-white/80 transition"
                >
                  {/* Mobile-first header row */}
                  <div className="flex items-center justify-between md:hidden">
                    <span className="font-mono text-[11px]">{d.id}</span>
                    <span
                      className={`inline-block text-[10px] font-mono uppercase tracking-widest rounded-full px-2 py-1 ${statusStyle[d.status]}`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <div className="hidden md:block md:col-span-2 font-mono text-xs truncate">
                    {d.id}
                  </div>
                  <div className="md:col-span-3 min-w-0">
                    <div className="font-bold text-sm uppercase tracking-wide truncate">
                      {d.org}
                    </div>
                    <div className="font-mono text-[10px] text-[#0a0a0a]/60 truncate">
                      {d.record}
                    </div>
                  </div>
                  <div className="md:col-span-4 text-[13px] md:text-sm text-[#0a0a0a]/80 break-words">
                    {d.reason}
                  </div>
                  <div className="hidden md:block md:col-span-2">
                    <span
                      className={`inline-block text-[10px] font-mono uppercase tracking-widest rounded-full px-2 py-1 ${statusStyle[d.status]}`}
                    >
                      {d.status}
                    </span>
                  </div>
                  <div className="flex md:block items-center justify-between md:col-span-1 md:text-right">
                    <button
                      onClick={() =>
                        run(
                          d.status === 'corrected'
                            ? correctionFlow(d.record)
                            : disputeFlow(d.record)
                        )
                      }
                      className="text-[10px] font-mono uppercase tracking-widest hover:underline"
                    >
                      Open →
                    </button>
                    <div className="font-mono text-[9px] text-[#0a0a0a]/40">
                      {d.age}
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
          </Card>
        </div>

        <div className="col-span-12 lg:col-span-4 space-y-4 sm:space-y-5">
          <Card
            delay={0.25}
            eyebrow="How it works"
            title="Flag → review → correct"
          >
            <ol className="space-y-3 text-[13px] sm:text-sm">
              <li className="flex gap-3">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-[#0a0a0a]/70" />
                <span className="min-w-0 break-words">
                  Verifier submits a flag with evidence pointer.
                </span>
              </li>
              <li className="flex gap-3">
                <MessageSquare className="h-4 w-4 mt-0.5 shrink-0 text-[#0a0a0a]/70" />
                <span className="min-w-0 break-words">
                  Organization responds - accept, contest, or supply new
                  evidence.
                </span>
              </li>
              <li className="flex gap-3">
                <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-[#0a0a0a]/70" />
                <span className="min-w-0 break-words">
                  A correction record anchors alongside the original. History is
                  preserved.
                </span>
              </li>
            </ol>
          </Card>
          <Card delay={0.3} eyebrow="Reminder" title="Not enforcement">
            <p className="text-[13px] sm:text-sm text-[#0a0a0a]/70 leading-relaxed break-words">
              Verifier work is data-quality signalling. ProjectDino does not
              adjudicate legal disputes or freeze underlying assets.
            </p>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
