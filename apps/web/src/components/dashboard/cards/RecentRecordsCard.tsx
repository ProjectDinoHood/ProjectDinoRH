import React from 'react';
import { Card } from '../Card';
import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { toast } from 'sonner';

const records = [
  {
    hash: '0x9a4f…c210',
    org: 'Acme Custody Ltd.',
    ts: '04:22:11',
    status: 'ANCHORED' as const
  },
  {
    hash: '0xbb18…7d42',
    org: 'Meridian Trust',
    ts: '04:19:03',
    status: 'VERIFIED' as const
  },
  {
    hash: '0x71ac…09fe',
    org: 'Northwind Ops',
    ts: '04:12:56',
    status: 'PENDING' as const
  },
  {
    hash: '0x4d3c…e51b',
    org: 'Halcyon Advisors',
    ts: '04:07:22',
    status: 'FLAGGED' as const
  }
];

const statusStyle: Record<string, React.CSSProperties> = {
  ANCHORED: {
    backgroundColor: '#ccff00',
    color: '#0a0a0a',
    borderColor: '#0a0a0a',
    borderStyle: 'solid'
  },
  VERIFIED: {
    backgroundColor: '#0a0a0a',
    color: '#ccff00',
    borderColor: '#0a0a0a',
    borderStyle: 'solid'
  },
  PENDING: {
    backgroundColor: 'transparent',
    color: '#0a0a0a',
    borderColor: 'rgba(10,10,10,0.35)',
    borderStyle: 'solid'
  },
  FLAGGED: {
    backgroundColor: 'transparent',
    color: '#0a0a0a',
    borderColor: '#0a0a0a',
    borderStyle: 'dashed'
  }
};

export const RecentRecordsCard: React.FC = () => {
  return (
    <Card
      delay={0.35}
      eyebrow="Recent records"
      title="Latest anchors"
      className="min-h-[260px]"
    >
      <div className="divide-y divide-[#0a0a0a]/10 -mx-2">
        {records.map((r, i) => (
          <motion.button
            key={r.hash}
            onClick={() =>
              toast.info(`Opening ${r.hash}`, {
                description: `${r.org} · ${r.status.toLowerCase()} (demo)`
              })
            }
            initial={{ opacity: 0, x: -8 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.4 + i * 0.08 }}
            whileHover={{ x: 4 }}
            className="w-full flex items-center gap-3 px-2 py-3 text-left hover:bg-[#ccff00]/30 transition-colors group rounded-lg"
          >
            <div className="w-9 h-9 border border-[#0a0a0a] bg-[#ccff00] flex items-center justify-center flex-shrink-0 rounded-md">
              <img
                src="/images/dino-logo.png"
                alt=""
                className="w-7 h-7 object-contain"
              />
            </div>
            <div className="min-w-0 flex-1">
              <div className="font-mono text-xs text-[#0a0a0a] font-bold truncate">
                {r.hash}
              </div>
              <div className="text-[11px] text-[#0a0a0a]/60 truncate">
                {r.org} · {r.ts}
              </div>
            </div>
            <span
              className="font-mono text-[9px] tracking-[0.15em] uppercase border px-1.5 py-0.5"
              style={statusStyle[r.status]}
            >
              {r.status}
            </span>
            <ChevronRight className="h-4 w-4 text-[#0a0a0a]/40 group-hover:text-[#0a0a0a] transition-all group-hover:translate-x-1" />
          </motion.button>
        ))}
      </div>
    </Card>
  );
};
