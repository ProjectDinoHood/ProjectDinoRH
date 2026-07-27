import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';

type Step = {
  number: string;
  title: string;
  caption: string;
  body: string;
};

const steps: Step[] = [
  {
    number: '01',
    title: 'Connect Wallet',
    caption: 'User initiated · no signature',
    body: 'Connect an injected EVM wallet from a deliberate click. DINO reads the selected account and chain only; it never asks for a login signature or a private key.'
  },
  {
    number: '02',
    title: 'Choose a Stock Token',
    caption: 'Approved public contracts',
    body: 'Review tokenized real-world equities from the validated directory. Contract provenance, freshness, economic qualification, and user eligibility are shown as separate states.'
  },
  {
    number: '03',
    title: 'Review the Route',
    caption: 'Wallet signs and broadcasts',
    body: 'DINO validates a direct live on-chain quote and prepares bounded approval and swap requests. The wallet shows each transaction and broadcasts it directly when the customer accepts.'
  }
];

export const HowItWorksSection: React.FC = () => {
  return (
    <section id="how-it-works" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="HOW IT WORKS" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                Three clear steps. No custody handoff.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                The interface keeps discovery, eligibility, quoting, and wallet
                execution distinct. Missing or stale dependencies fail closed
                instead of being presented as live.
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Steps */}
        <div className="border-t border-[#333]">
          <div className="grid lg:grid-cols-3 gap-0 lg:divide-x lg:divide-[#222]">
            {steps.map((step, index) => (
              <FadeInOnScroll key={step.number} delay={0.1 * index}>
                <div className="relative group p-6 lg:p-10 border-b lg:border-b-0 border-[#222] h-full overflow-hidden hover-outline">
                  {/* shimmer sweep on hover */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(255,255,255,0.18) 50%, transparent 70%)'
                    }}
                  />
                  <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                  <div className="relative font-mono text-xs text-[#666] tracking-[0.2em] mb-6">
                    STEP {step.number}
                  </div>
                  <h3 className="relative text-xl md:text-2xl font-bold text-white uppercase leading-tight mb-2">
                    {step.title}
                  </h3>
                  <p className="relative font-mono text-[11px] text-[#3388ff] tracking-[0.15em] uppercase mb-5">
                    {step.caption}
                  </p>
                  <p className="relative text-sm text-[#888] leading-relaxed max-w-sm">
                    {step.body}
                  </p>
                </div>
              </FadeInOnScroll>
            ))}
          </div>
        </div>

        {/* Footer thesis */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14 mt-0">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                PRODUCT BOUNDARY
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                DINO does not issue or wrap Stock Tokens, hold customer funds,
                store private keys, collect protocol fees, stake assets, or
                route through a DINO-controlled asset-locking contract.
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
