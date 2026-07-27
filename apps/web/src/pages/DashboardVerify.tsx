import React, { useState } from 'react';
import {
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Hash,
  FileText
} from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { RingGauge } from '@/components/dashboard/RingGauge';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import {
  verifyFlow,
  disputeFlow,
  inspectEvidenceFlow
} from '@/components/dashboard/processFlows';

const queue = [
  {
    id: '0x9a4f…c210',
    org: 'Acme Custody',
    evidence: 4,
    bounty: '420 DINO',
    risk: 'low'
  },
  {
    id: '0x7c2b…a915',
    org: 'Meridian Trust',
    evidence: 6,
    bounty: '680 DINO',
    risk: 'medium'
  },
  {
    id: '0x3ed1…b782',
    org: 'Northwind Assets',
    evidence: 3,
    bounty: '310 DINO',
    risk: 'low'
  },
  {
    id: '0x5f81…d044',
    org: 'Kestrel Bank',
    evidence: 8,
    bounty: '1,240 DINO',
    risk: 'high'
  }
];

export default function DashboardVerify() {
  const run = useProcess();
  const [active, setActive] = useState(queue[0]);

  return (
    <DashboardShell
      title="Verify"
      eyebrow="[ VERIFIER WORKSPACE ]"
      subtitle="Review submitted evidence, sign off findings, or flag discrepancies. Bounty escrow releases on consensus."
    >
      {/* Stat row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 lg:gap-5 mb-5">
        <Card delay={0}>
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
            Assigned
          </div>
          <div className="text-2xl font-bold mt-1">18</div>
        </Card>
        <Card delay={0.05}>
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
            Signed off (7d)
          </div>
          <div className="text-2xl font-bold mt-1">124</div>
        </Card>
        <Card delay={0.1}>
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
            Flagged (7d)
          </div>
          <div className="text-2xl font-bold mt-1">6</div>
        </Card>
        <Card delay={0.15}>
          <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50">
            Reputation
          </div>
          <div className="text-2xl font-bold mt-1">A+</div>
        </Card>
      </div>

      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        {/* Queue */}
        <div className="col-span-12 lg:col-span-4">
          <Card delay={0.1} eyebrow="Queue" title="Awaiting review">
            <div className="space-y-2 -mx-1">
              {queue.map((q) => (
                <button
                  key={q.id}
                  onClick={() => setActive(q)}
                  className={`w-full text-left rounded-xl border p-3 transition ${active.id === q.id ? 'border-[#0a0a0a] bg-[#ccff00]/20' : 'border-[#0a0a0a]/12 hover:border-[#0a0a0a]/40'}`}
                >
                  <div className="flex items-center justify-between">
                    <div className="font-bold text-sm">{q.org}</div>
                    <span
                      className={`text-[9px] font-mono uppercase tracking-widest border px-1.5 py-0.5 rounded ${
                        q.risk === 'high'
                          ? 'border-[#0a0a0a] bg-[#0a0a0a] text-[#f5f3ee]'
                          : q.risk === 'medium'
                            ? 'border-[#0a0a0a]/60'
                            : 'border-[#0a0a0a]/20 text-[#0a0a0a]/60'
                      }`}
                    >
                      {q.risk}
                    </span>
                  </div>
                  <div className="font-mono text-xs mt-1 text-[#0a0a0a]/70">
                    {q.id}
                  </div>
                  <div className="mt-2 flex items-center justify-between text-[10px] text-[#0a0a0a]/60">
                    <span>{q.evidence} evidence</span>
                    <span className="font-bold text-[#0a0a0a]">{q.bounty}</span>
                  </div>
                </button>
              ))}
            </div>
          </Card>
        </div>

        {/* Review pane */}
        <div className="col-span-12 lg:col-span-8">
          <Card
            delay={0.15}
            eyebrow={active.id}
            title={active.org}
            className="min-h-[500px]"
          >
            <div className="grid md:grid-cols-2 gap-6 mt-2">
              <div>
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50 mb-2">
                  Evidence pack
                </div>
                <div className="space-y-2">
                  {Array.from({ length: active.evidence }).map((_, i) => (
                    <button
                      key={i}
                      onClick={() =>
                        run(inspectEvidenceFlow(`evidence-${i + 1}.pdf`))
                      }
                      className="w-full flex items-center gap-2 border border-[#0a0a0a]/12 hover:border-[#0a0a0a] rounded-lg px-3 py-2 text-sm text-left transition"
                    >
                      <FileText className="h-4 w-4 text-[#0a0a0a]/60" />
                      <span className="flex-1 font-mono text-xs">
                        evidence-{i + 1}.pdf
                      </span>
                      <span className="text-[9px] font-mono text-[#0a0a0a]/50">
                        SHA256 ✓
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="font-mono text-[10px] uppercase tracking-widest text-[#0a0a0a]/50 mb-2">
                  Confidence
                </div>
                <div className="flex items-center gap-4">
                  <RingGauge
                    value={
                      active.risk === 'high'
                        ? 0.62
                        : active.risk === 'medium'
                          ? 0.84
                          : 0.96
                    }
                    display={
                      active.risk === 'high'
                        ? '62%'
                        : active.risk === 'medium'
                          ? '84%'
                          : '96%'
                    }
                    label="Match"
                    color="#0a0a0a"
                  />
                  <div className="space-y-1 text-xs text-[#0a0a0a]/70">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Signature valid
                    </div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Timestamp
                      anchored
                    </div>
                    <div className="flex items-center gap-2">
                      {active.risk === 'high' ? (
                        <AlertTriangle className="h-3.5 w-3.5" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}{' '}
                      Cross-source match
                    </div>
                    <div className="flex items-center gap-2">
                      <Hash className="h-3.5 w-3.5" /> Merkle proof
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-[#0a0a0a]/10 flex flex-col sm:flex-row gap-2 sm:gap-3">
              <button
                onClick={() => run(verifyFlow(active.id, active.org))}
                className="flex-1 inline-flex items-center justify-center gap-2 bg-[#0a0a0a] text-[#f5f3ee] px-4 h-11 text-xs font-bold tracking-widest uppercase hover:bg-[#ccff00] hover:text-[#0a0a0a] border border-[#0a0a0a] transition"
              >
                <ShieldCheck className="h-4 w-4" /> Sign off
              </button>
              <button
                onClick={() => run(disputeFlow(active.id))}
                className="flex-1 inline-flex items-center justify-center gap-2 bg-transparent border border-[#0a0a0a] px-4 h-11 text-xs font-bold tracking-widest uppercase hover:bg-[#0a0a0a] hover:text-[#f5f3ee] transition"
              >
                <XCircle className="h-4 w-4" /> Flag discrepancy
              </button>
            </div>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
