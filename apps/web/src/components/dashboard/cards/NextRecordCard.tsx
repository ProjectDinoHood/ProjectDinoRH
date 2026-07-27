import React from 'react';
import { Card } from '../Card';
import { toast } from 'sonner';
import { ArrowUpRight, Hash } from 'lucide-react';

export const NextRecordCard: React.FC = () => {
  return (
    <Card delay={0.05} eyebrow="Next record" className="min-h-[260px]">
      <div className="flex items-start gap-4 mb-6">
        <div className="w-14 h-14 border border-[#0a0a0a] bg-[#ccff00] flex items-center justify-center flex-shrink-0 rounded-xl">
          <img
            src="/images/dino-logo.png"
            alt=""
            className="w-11 h-11 object-contain"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold uppercase text-[#0a0a0a] text-base truncate">
            Acme Custody Ltd.
          </div>
          <div className="flex items-center gap-1 mt-1 text-xs text-[#0a0a0a]/60">
            <span className="w-1 h-1 rounded-full bg-[#0a0a0a]" />
            <span>4.9 verifier trust · 230 records</span>
          </div>
        </div>
      </div>
      <div className="border-t border-[#0a0a0a]/10 pt-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-mono text-[#0a0a0a]/70">
          <Hash className="h-3.5 w-3.5" />
          <span className="truncate">0x9a4f83b1c210…de51</span>
        </div>
        <div className="text-[11px] font-mono text-[#0a0a0a]/50 uppercase tracking-wider">
          Series · TREASURY-2026Q3 · 04:22:11Z
        </div>
      </div>
      <button
        onClick={() =>
          toast.success('Verification opened', {
            description:
              'Record 0x9a4f…c210 loaded in the review workspace (demo).'
          })
        }
        className="mt-5 w-full inline-flex items-center justify-between gap-2 border border-[#0a0a0a] bg-transparent hover:bg-[#0a0a0a] hover:text-[#f5f3ee] px-4 h-11 text-xs font-bold tracking-[0.15em] uppercase text-[#0a0a0a] transition rounded-full"
      >
        <span>Open verification</span>
        <ArrowUpRight className="h-4 w-4" />
      </button>
    </Card>
  );
};
