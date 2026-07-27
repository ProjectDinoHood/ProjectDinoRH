import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';

type Layer = {
  number: string;
  tag: string;
  title: string;
  body: string;
  stack: string[];
};

const layers: Layer[] = [
  {
    number: '01',
    tag: 'DIRECTORY',
    title: 'Approved contracts - public, sourced, fail-closed',
    body: 'The API reads an approved registry of Robinhood Stock Token contracts and validates every response before display. Inclusion, economic qualification, freshness, and conflict state remain explicit.',
    stack: [
      'TOKEN CONTRACT',
      'SOURCE IDS',
      'REFERENCE BLOCK',
      'FRESHNESS',
      'PUBLIC READ'
    ]
  },
  {
    number: '02',
    tag: 'SESSION',
    title: 'User wallet - connection and final authority',
    body: 'An injected EIP-1193 wallet exposes the selected account and chain. DINO may prepare a bounded transaction request, but the wallet alone controls approval, signing, and broadcast.',
    stack: [
      'USER CLICK',
      'EIP-1193',
      'LOCAL SESSION',
      'WALLET REVIEW',
      'NO KEY ACCESS'
    ]
  },
  {
    number: '03',
    tag: 'ROUTE',
    title: 'On-chain DEX - quoted and validated',
    body: 'An approved direct pool returns one bounded quote under the fixed policy. DINO does not become a counterparty, signer, relay, broadcaster, or custodian.',
    stack: [
      'ONE VENUE',
      'NEUTRAL POLICY',
      'FRESH QUOTE',
      'EXPLICIT CHOICE',
      'ZERO VALUE'
    ]
  }
];

export const ThreeLayerArchitectureSection: React.FC = () => {
  return (
    <section id="architecture" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="ARCHITECTURE" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                The directory informs. The DEX quotes. The wallet decides.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                Three layers, one product. Public sources establish what can be
                shown, approved on-chain DEX pools provide liquidity, and the
                customer wallet retains final authority. DINO keeps those
                responsibilities separate.
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Layers */}
        <div className="space-y-0">
          {layers.map((layer, i) => (
            <FadeInOnScroll key={layer.number} delay={0.05 * i}>
              <div className="border-t border-[#333] py-10 lg:py-14">
                <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
                  <div>
                    <div className="font-mono text-xs text-[#666] tracking-[0.2em] mb-2">
                      LAYER {layer.number} - {layer.tag}
                    </div>
                    <h3 className="text-lg md:text-xl font-bold text-white uppercase leading-tight">
                      {layer.title}
                    </h3>
                  </div>
                  <div>
                    <p className="text-sm md:text-base text-[#888] leading-relaxed mb-6 max-w-2xl">
                      {layer.body}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {layer.stack.map((s) => (
                        <span
                          key={s}
                          className="font-mono text-[10px] text-[#888] tracking-[0.15em] border border-[#222] px-3 py-1.5"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Footer thesis */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                BOUNDARY
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                Production providers, contracts, pools, routing policy, legal
                approval, and release evidence must all pass independent gates
                before this architecture can be activated for customers.
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
