import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';

type Tier = {
  label: string;
  unit: string;
  price: string;
  meta: string;
  body: string;
};

const tiers: Tier[] = [
  {
    label: 'GET /DIRECTORY/ASSETS',
    unit: '/ LIST',
    price: 'PUBLIC',
    meta: 'VALIDATED · PAGINATED',
    body: 'Lists approved contract observations with explicit verified, incomplete, conflicting, stale, unavailable, and unsupported states.'
  },
  {
    label: 'POST /DIRECTORY/HOLDINGS',
    unit: '/ READ',
    price: 'PUBLIC',
    meta: 'ADDRESS · REFERENCE BLOCK',
    body: 'Reads bounded supported-token balances for one public address at the exact directory reference block. It creates no ownership or eligibility claim.'
  },
  {
    label: 'GET /RECEIPTS/:HASH',
    unit: '/ READ',
    price: 'PUBLIC',
    meta: 'SOURCE-LABELLED · BOUNDED',
    body: 'Returns validated finality, exact deltas, policy reference, and official-record comparison for one transaction hash.'
  },
  {
    label: 'POST /ACTIONS/PREFLIGHT',
    unit: '/ CHECK',
    price: 'SESSION',
    meta: 'DORMANT · FAIL-CLOSED',
    body: 'Checks public action readiness without quoting, planning, signing, or sending. It remains unavailable until protected session and release gates pass.'
  }
];

export const X402PricingSection: React.FC = () => {
  return (
    <section id="x402" className="relative py-24 lg:py-32 bg-black">
      <span id="api-pricing" className="absolute -top-24" />
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="BOUNDED API" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                Validated endpoints. No paid API, protocol fee, or signing
                service.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2 space-y-4">
              <p className="text-[#888] text-sm leading-relaxed">
                Public reads are strict and source-labelled. Protected checks
                require a bounded session. Transaction preparation is never a
                generic call or signing endpoint, and production remains
                disabled until independent release evidence passes.
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  'SCHEMA VALIDATED',
                  'NO API KEYS',
                  'NO PROTOCOL FEE',
                  'NO SIGNER'
                ].map((t) => (
                  <span
                    key={t}
                    className="font-mono text-[10px] text-[#888] tracking-[0.15em] border border-[#222] px-3 py-1.5"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Pricing grid */}
        <div className="border-t border-[#333]">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-0 lg:divide-x lg:divide-[#222]">
            {tiers.map((tier, i) => (
              <FadeInOnScroll key={tier.label} delay={0.08 * i}>
                <div className="relative group p-6 lg:p-8 border-b lg:border-b-0 border-[#222] h-full overflow-hidden hover-outline">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(10,10,10,0.10) 50%, transparent 70%)'
                    }}
                  />
                  <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                  <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-6">
                    {tier.label}
                    <span className="text-[#444]"> {tier.unit}</span>
                  </div>
                  <div className="text-3xl md:text-4xl font-bold text-white leading-none mb-2">
                    {tier.price}
                  </div>
                  <p className="font-mono text-[10px] text-[#3388ff] tracking-[0.15em] uppercase mb-5">
                    {tier.meta}
                  </p>
                  <p className="text-xs text-[#888] leading-relaxed">
                    {tier.body}
                  </p>
                </div>
              </FadeInOnScroll>
            ))}
          </div>
        </div>

        {/* Footer note */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                DISCLOSURE
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                Network gas and venue-native costs are external. DINO adds no
                protocol fee and never receives funds, private keys, arbitrary
                calldata, or transaction-signing authority.
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
