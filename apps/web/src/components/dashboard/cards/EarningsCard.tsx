import React from 'react';
import { Card } from '../Card';
import { Sparkline } from '../Sparkline';
import { toast } from 'sonner';

export const EarningsCard: React.FC = () => {
  const data = [180, 220, 210, 260, 240, 320, 310, 360, 380, 420, 400, 450];
  return (
    <Card delay={0.1} variant="dark" className="min-h-[260px]">
      <div className="flex items-center gap-2 mb-4">
        <span
          className="text-[10px] font-mono tracking-[0.2em] uppercase border px-2 py-0.5 rounded-full"
          style={{
            color: '#ccff00',
            backgroundColor: 'rgba(204,255,0,0.10)',
            borderColor: 'rgba(204,255,0,0.4)'
          }}
        >
          +30% better
        </span>
      </div>
      <div
        className="font-mono text-[10px] tracking-[0.2em] uppercase mb-1"
        style={{ color: 'rgba(204,255,0,0.7)' }}
      >
        Verifier earnings
      </div>
      <div
        className="text-4xl lg:text-5xl font-bold leading-none mb-3"
        style={{ color: '#f5f3ee' }}
      >
        $450.<span style={{ color: '#ccff00' }}>00</span>
      </div>
      <div className="h-14 -mx-2">
        <Sparkline data={data} height={56} stroke="#ccff00" fill="#ccff00" />
      </div>
      <button
        onClick={() =>
          toast.success('Withdrawal queued', {
            description: '$450.00 USDC → 0x9a4f…c210 (demo).'
          })
        }
        className="mt-4 w-full transition px-4 h-11 text-xs font-bold tracking-[0.15em] uppercase rounded-full"
        style={{ backgroundColor: '#ccff00', color: '#0a0a0a' }}
      >
        Withdraw
      </button>
    </Card>
  );
};
