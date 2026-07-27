import React from 'react';
import { Card } from '../Card';
import { BarChart } from '../BarChart';

const data = [
  { label: 'M', value: 62 },
  { label: 'T', value: 74 },
  { label: 'W', value: 58 },
  { label: 'T', value: 88 },
  { label: 'F', value: 71 },
  { label: 'S', value: 127, highlight: true },
  { label: 'S', value: 43 }
];

export const WeeklySubmissionsCard: React.FC = () => {
  return (
    <Card
      delay={0.2}
      eyebrow="Weekly submissions"
      title="This week"
      className="min-h-[260px]"
    >
      <div className="text-3xl font-bold text-[#0a0a0a] leading-none mb-4">
        523{' '}
        <span className="font-mono text-[11px] text-[#0a0a0a]/50 uppercase tracking-wider">
          records
        </span>
      </div>
      <div className="mt-2">
        <BarChart data={data} height={130} />
      </div>
    </Card>
  );
};
