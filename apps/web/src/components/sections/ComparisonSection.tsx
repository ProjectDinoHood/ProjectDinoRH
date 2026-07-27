import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';

type Cell = { mark: '✓' | '✗' | '~'; note?: string };
type Row = { capability: string; cells: [Cell, Cell, Cell, Cell] };

const competitors = [
  'DINO ROUTER',
  'CUSTODIAL APP',
  'SINGLE DEX UI',
  'BLOCK EXPLORER'
];

const rows: Row[] = [
  {
    capability: 'Approved public token directory',
    cells: [
      { mark: '✓', note: 'VALIDATED' },
      { mark: '~' },
      { mark: '~' },
      { mark: '~' }
    ]
  },
  {
    capability: 'Validated quote under a fixed policy',
    cells: [
      { mark: '✓', note: 'POLICY' },
      { mark: '~' },
      { mark: '✗' },
      { mark: '✗' }
    ]
  },
  {
    capability: 'User wallet signs and broadcasts',
    cells: [{ mark: '✓' }, { mark: '✗' }, { mark: '✓' }, { mark: '✗' }]
  },
  {
    capability: 'No custody of assets',
    cells: [
      { mark: '✓', note: 'BY DESIGN' },
      { mark: '✗' },
      { mark: '✓' },
      { mark: '✓' }
    ]
  },
  {
    capability: 'No private key access',
    cells: [
      { mark: '✓', note: 'BY DESIGN' },
      { mark: '~' },
      { mark: '✓' },
      { mark: '✓' }
    ]
  },
  {
    capability: 'Read-only holdings evidence',
    cells: [{ mark: '✓' }, { mark: '~' }, { mark: '~' }, { mark: '✓' }]
  },
  {
    capability: 'No added protocol fee',
    cells: [
      { mark: '✓', note: 'NONE' },
      { mark: '✗' },
      { mark: '~' },
      { mark: '✓' }
    ]
  }
];

const markStyle = (m: Cell['mark']) =>
  m === '✓' ? 'text-white' : m === '~' ? 'text-[#888]' : 'text-[#444]';

export const ComparisonSection: React.FC = () => {
  return (
    <section id="comparison" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="COMPETITIVE LANDSCAPE" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                A router can be useful without becoming a custodian.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                DINO combines an approved Stock Token directory, one bounded
                quote validated under a fixed venue policy, and wallet-owned
                execution. It keeps the final signature, broadcast, funds, and
                private keys outside the product boundary.
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Table */}
        <FadeInOnScroll delay={0.1}>
          <div
            aria-label="Non-custodial product comparison"
            className="border border-[#333] overflow-x-auto"
            role="region"
            tabIndex={0}
          >
            <div className="min-w-[720px]">
              {/* Header row */}
              <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] border-b border-[#333] bg-[#0a0a0a]">
                <div className="p-4 lg:p-5 font-mono text-[11px] text-[#666] tracking-[0.2em] uppercase">
                  CAPABILITY
                </div>
                {competitors.map((c, i) => (
                  <div
                    key={c}
                    className={cn(
                      'p-4 lg:p-5 font-mono text-[11px] tracking-[0.2em] uppercase text-center border-l border-[#222]',
                      i === 0 ? 'text-[#3388ff]' : 'text-[#666]'
                    )}
                  >
                    {c}
                  </div>
                ))}
              </div>

              {/* Body rows */}
              {rows.map((row, ri) => (
                <div
                  key={row.capability}
                  className={cn(
                    'group relative grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] overflow-hidden hover-outline',
                    ri !== rows.length - 1 && 'border-b border-[#222]'
                  )}
                >
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(255,255,255,0.18) 50%, transparent 70%)'
                    }}
                  />
                  <div className="relative p-4 lg:p-5 text-sm text-white">
                    {row.capability}
                  </div>
                  {row.cells.map((cell, ci) => (
                    <div
                      key={ci}
                      className="relative p-4 lg:p-5 border-l border-[#222] flex flex-col items-center justify-center gap-1"
                    >
                      <span
                        className={cn(
                          'text-lg leading-none',
                          markStyle(cell.mark)
                        )}
                      >
                        {cell.mark}
                      </span>
                      {cell.note && (
                        <span className="font-mono text-[9px] text-[#3388ff] tracking-[0.15em]">
                          {cell.note}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </FadeInOnScroll>

        {/* Legend */}
        <FadeInOnScroll delay={0.15}>
          <div className="mt-6 flex flex-wrap gap-6 font-mono text-[10px] text-[#666] tracking-[0.15em] uppercase">
            <span>
              <span className="text-white">✓</span> Native
            </span>
            <span>
              <span className="text-[#888]">~</span> Partial
            </span>
            <span>
              <span className="text-[#444]">✗</span> Not supported
            </span>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
