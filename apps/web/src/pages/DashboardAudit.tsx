import React from 'react';
import { motion } from 'framer-motion';
import { FileClock, Download, Hash, Shield, Link2 } from 'lucide-react';
import { DashboardShell } from '@/components/dashboard/DashboardShell';
import { Card } from '@/components/dashboard/Card';
import { Sparkline } from '@/components/dashboard/Sparkline';
import { BarChart } from '@/components/dashboard/BarChart';
import { useProcess } from '@/components/dashboard/ProcessDialog';
import { exportAuditFlow } from '@/components/dashboard/processFlows';

type EventT =
  | 'submission'
  | 'revision'
  | 'evidence'
  | 'attestation'
  | 'correction'
  | 'access';

const COLORS: Record<EventT, string> = {
  submission: 'bg-[#0a0a0a] text-[#f5f3ee]',
  revision: 'bg-white border border-[#0a0a0a]/40 text-[#0a0a0a]',
  evidence: 'bg-[#ccff00] text-[#0a0a0a]',
  attestation: 'bg-[#0a0a0a] text-[#f5f3ee]',
  correction: 'bg-white border border-[#0a0a0a] text-[#0a0a0a]',
  access: 'bg-white/60 border border-[#0a0a0a]/20 text-[#0a0a0a]/70'
};

const EVENTS: {
  t: string;
  type: EventT;
  hash: string;
  actor: string;
  note: string;
}[] = [
  {
    t: '04:12:11Z',
    type: 'submission',
    hash: '0x9a4f…de51',
    actor: 'org:acme-custody',
    note: 'RecordSeries TREASURY-2026Q3 · 42 rows'
  },
  {
    t: '04:12:11Z',
    type: 'evidence',
    hash: 'bafkrei…w3q4',
    actor: 'org:acme-custody',
    note: 'Evidence CID pinned · sha256 verified'
  },
  {
    t: '04:12:12Z',
    type: 'attestation',
    hash: '0x9a4f…de51',
    actor: 'signer:0x77ab…9021',
    note: 'Ed25519 attestation attached'
  },
  {
    t: '04:14:08Z',
    type: 'access',
    hash: '-',
    actor: 'viewer:0x22bc…',
    note: 'Read-only fetch via /records/:id'
  },
  {
    t: '04:18:45Z',
    type: 'revision',
    hash: '0xa1c5…7c02',
    actor: 'org:meridian-trust',
    note: 'Field `settled_at` amended · reason logged'
  },
  {
    t: '04:19:12Z',
    type: 'correction',
    hash: '0xa1c5…7c02',
    actor: 'org:meridian-trust',
    note: 'Correction record anchored, original preserved'
  },
  {
    t: '04:22:44Z',
    type: 'submission',
    hash: '0xbb20…9931',
    actor: 'org:northwind-assets',
    note: 'RecordSeries CUSTODY-BATCH-812'
  },
  {
    t: '04:24:01Z',
    type: 'attestation',
    hash: '0xbb20…9931',
    actor: 'verifier:0x88f4…',
    note: 'Independent verifier attestation added'
  }
];

export default function DashboardAudit() {
  const run = useProcess();
  return (
    <DashboardShell
      title="Audit Trail"
      eyebrow="[ APPEND-ONLY · PROVENANCE ]"
      subtitle="Every submission, revision, evidence pin, attestation, correction, and access lives here. Nothing is deleted - only added."
      actions={
        <button
          onClick={() => run(exportAuditFlow())}
          className="inline-flex items-center gap-2 bg-white text-[#0a0a0a] px-4 h-10 rounded-full text-xs font-bold tracking-widest uppercase hover:bg-[#ccff00] transition border border-white/30"
        >
          Export signed report <Download className="h-4 w-4" />
        </button>
      }
    >
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-4">
          <Card delay={0} eyebrow="Immutable events (24h)" title="1,208,441">
            <div className="mt-2 h-14">
              <Sparkline
                data={[
                  100, 140, 210, 260, 320, 400, 520, 610, 730, 840, 990, 1208
                ]}
              />
            </div>
            <div className="mt-3 flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/60">
              <Shield className="h-3.5 w-3.5" /> Append-only · never rewritten
            </div>
          </Card>
        </div>
        <div className="col-span-12 lg:col-span-4">
          <Card delay={0.05} eyebrow="Event mix (24h)" title="By type">
            <BarChart
              data={[
                { label: 'Submit', value: 480 },
                { label: 'Evidence', value: 320 },
                { label: 'Attest', value: 245 },
                { label: 'Access', value: 120 },
                { label: 'Revise', value: 38 },
                { label: 'Correct', value: 24 }
              ]}
            />
          </Card>
        </div>
        <div className="col-span-12 lg:col-span-4">
          <Card
            delay={0.1}
            eyebrow="Chain of custody"
            title="Latest merkle root"
          >
            <div className="font-mono text-xs break-all leading-relaxed bg-white/70 border border-[#0a0a0a]/10 rounded-xl p-3">
              0xf0a1c3b8a29e4d6a17b0e5cc44a7d9c1e2b3a4f5061728394a5b6c7d8e9f01a2b
            </div>
            <div className="mt-3 flex items-center gap-2 text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/60">
              <Link2 className="h-3.5 w-3.5" /> Rooted every 60s · Robinhood
              Chain
            </div>
          </Card>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-4 lg:gap-5 mt-5">
        <div className="col-span-12">
          <Card
            delay={0.15}
            eyebrow="Provenance stream"
            title="Live audit log"
            className="min-h-[420px]"
          >
            <div className="relative">
              <div className="absolute left-[13px] top-1 bottom-1 w-px bg-[#0a0a0a]/15" />
              <div className="space-y-3">
                {EVENTS.map((e, i) => (
                  <motion.div
                    key={i}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.03 * i }}
                    className="relative pl-10"
                  >
                    <span className="absolute left-[7px] top-3 w-3.5 h-3.5 rounded-full bg-[#0a0a0a] ring-4 ring-white/70" />
                    <div className="border border-[#0a0a0a]/10 bg-white/60 rounded-xl px-4 py-3 flex flex-wrap items-center gap-3">
                      <span className="font-mono text-[10px] text-[#0a0a0a]/50 w-20">
                        {e.t}
                      </span>
                      <span
                        className={`text-[10px] font-mono uppercase tracking-widest rounded-full px-2 py-0.5 ${COLORS[e.type]}`}
                      >
                        {e.type}
                      </span>
                      <span className="font-mono text-xs text-[#0a0a0a]/80 flex items-center gap-1">
                        <Hash className="h-3 w-3 text-[#0a0a0a]/50" />
                        {e.hash}
                      </span>
                      <span className="font-mono text-[10px] text-[#0a0a0a]/60">
                        {e.actor}
                      </span>
                      <span className="text-sm text-[#0a0a0a]/80 flex-1 min-w-[240px]">
                        {e.note}
                      </span>
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>
            <p className="mt-6 text-[10px] font-mono uppercase tracking-widest text-[#0a0a0a]/50 flex items-center gap-2">
              <FileClock className="h-3.5 w-3.5" /> This trail describes what
              was submitted, not whether the underlying transaction was lawful.
            </p>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
