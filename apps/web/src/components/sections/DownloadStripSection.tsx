import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { OutlineButton } from '@/components/shared/OutlineButton';

type Platform = {
  audience: string;
  eyebrow: string;
  bullet1: string;
  bullet2: string;
  cta: string;
  href: string;
  external?: boolean;
};

const platforms: Platform[] = [
  {
    audience: 'EXPLORERS',
    eyebrow: 'PUBLIC DIRECTORY',
    bullet1: '· Browse approved contract observations',
    bullet2: '· Inspect source and freshness state',
    cta: 'Browse Stock Tokens',
    href: '/dashboard/records'
  },
  {
    audience: 'WALLET USERS',
    eyebrow: 'PUBLIC HOLDINGS',
    bullet1: '· Connect an injected EVM wallet',
    bullet2: '· Read supported public balances',
    cta: 'Open wallet view',
    href: '/dashboard/verify'
  },
  {
    audience: 'DEVELOPERS',
    eyebrow: 'BOUNDED API',
    bullet1: '· Validated directory and receipts',
    bullet2: '· Fail-closed action preflight',
    cta: 'Inspect API status',
    href: '/dashboard/api'
  }
];

export const DownloadStripSection: React.FC = () => {
  return (
    <section
      id="download"
      className="relative py-16 lg:py-20 bg-black border-t border-[#222]"
    >
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="text-center mb-10 lg:mb-12">
          <SectionLabel text="GET STARTED" centered className="mb-4" />
          <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase max-w-3xl mx-auto">
            Public reads first. Wallet authority only when needed.
          </h2>
        </FadeInOnScroll>

        {/* Platform tiles */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
          {platforms.map((p, i) => (
            <FadeInOnScroll key={p.audience} delay={0.08 * i}>
              <div className="relative group border border-[#222] hover:border-[#444] transition-colors duration-300 p-6 lg:p-8 h-full flex flex-col">
                <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-4">
                  {p.eyebrow}
                </div>
                <h3 className="text-2xl md:text-3xl font-bold text-white uppercase leading-tight mb-4">
                  {p.audience}
                </h3>
                <ul className="text-xs text-[#888] space-y-1.5 mb-6 leading-relaxed">
                  <li>{p.bullet1}</li>
                  <li>{p.bullet2}</li>
                  <li>· No DINO custody or private-key access</li>
                </ul>
                <div className="mt-auto">
                  <OutlineButton href={p.href} fullWidth>
                    {p.cta}
                  </OutlineButton>
                </div>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Footer note */}
        <FadeInOnScroll delay={0.2}>
          <div className="border-t border-[#222] pt-6 flex flex-col sm:flex-row justify-between items-center gap-3 font-mono text-[10px] text-[#666] tracking-[0.15em] uppercase">
            <span>PUBLIC DIRECTORY · USER WALLET · ON-CHAIN DEX</span>
            <a
              href="mailto:hello@projectdino.xyz"
              className="text-[#888] hover:text-white transition-colors"
            >
              CONTACT: HELLO@PROJECTDINO.XYZ
            </a>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
