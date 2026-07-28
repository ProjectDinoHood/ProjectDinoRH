import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';

type Stat = { label: string; value: string; sub: string };

const stats: Stat[] = [
  {
    label: 'CUSTOMER ASSETS',
    value: 'NEVER HELD',
    sub: 'Funds remain in the user wallet or approved venue'
  },
  {
    label: 'PRIVATE KEYS',
    value: 'NEVER RECEIVED',
    sub: 'The injected wallet retains signing authority'
  },
  {
    label: 'PROTOCOL FEE',
    value: 'NONE',
    sub: 'DINO does not add a routing or protocol charge'
  },
  {
    label: 'ASSET WRAPPER',
    value: 'NONE',
    sub: 'DINO does not mint, wrap, or lock Stock Tokens'
  },
  {
    label: 'STAKING',
    value: 'NONE',
    sub: 'No yield, reward pool, or asset commitment'
  },
  {
    label: 'FINAL AUTHORITY',
    value: 'USER WALLET',
    sub: 'The customer reviews, signs, and broadcasts'
  }
];

const distribution = [
  { name: 'DIRECTORY', value: 'READ', width: 18, color: 'bg-white' },
  { name: 'ELIGIBILITY', value: 'EXTERNAL', width: 18, color: 'bg-[#888]' },
  { name: 'DEX', value: 'QUOTE', width: 18, color: 'bg-[#666]' },
  { name: 'WALLET', value: 'SIGN', width: 18, color: 'bg-[#3388ff]' },
  { name: 'DINO CUSTODY', value: 'NONE', width: 14, color: 'bg-[#444]' },
  { name: 'DINO FEES', value: 'NONE', width: 14, color: 'bg-[#333]' }
];

export const TokenomicsSection: React.FC = () => {
  return (
    <section id="tokenomics" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="PRODUCT BOUNDARY" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                No tokenomics layer. No DINO fee, wrapper, custody, or staking.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                DINO is an interface and bounded transaction-request router. It
                does not create a new asset, pool customer funds, take a share
                of the swap, operate a vault, or promise yield. Network gas and
                venue-native costs remain external and visible to the wallet.
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Stats grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-12 lg:mb-16">
          {stats.map((stat, i) => (
            <FadeInOnScroll key={stat.label} delay={0.05 * i}>
              <div className="relative group border border-[#222] hover:border-[#444] transition-colors duration-300 p-6 h-full">
                <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-4">
                  {stat.label}
                </div>
                <div className="text-xl md:text-2xl font-bold text-white uppercase leading-tight mb-2">
                  {stat.value}
                </div>
                <p className="text-xs text-[#888] leading-relaxed">
                  {stat.sub}
                </p>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Distribution bar */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div>
                <div className="font-mono text-xs text-[#666] tracking-[0.2em] mb-2">
                  AUTHORITY MAP
                </div>
                <h3 className="text-lg md:text-xl font-bold text-white uppercase leading-tight">
                  Responsibilities stay separate
                </h3>
              </div>
              <div>
                <div className="flex h-3 w-full overflow-hidden border border-[#222] mb-6">
                  {distribution.map((d) => (
                    <div
                      key={d.name}
                      className={`${d.color} h-full`}
                      style={{ width: `${d.width}%` }}
                      title={d.name}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {distribution.map((d) => (
                    <div key={d.name} className="flex items-start gap-3">
                      <div
                        className={`${d.color} w-3 h-3 mt-1 flex-shrink-0`}
                      />
                      <div>
                        <div className="font-mono text-[10px] text-[#666] tracking-[0.15em]">
                          {d.name}
                        </div>
                        <div className="text-sm font-bold text-white">
                          {d.value}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
