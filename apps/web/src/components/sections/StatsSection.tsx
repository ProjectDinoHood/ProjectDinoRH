import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import ledgerChain from '@/assets/ledger-chain-transparent.png.asset.json';

export const StatsSection: React.FC = () => {
  return (
    <section id="metrics" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="text-center mb-12 lg:mb-16">
          <SectionLabel text="PRODUCT GUARANTEES" centered className="mb-4" />
          <h2 className="text-2xl md:text-3xl lg:text-[42px] font-bold leading-tight text-white uppercase max-w-3xl mx-auto">
            Public contracts in. Neutral venue quotes out. Every value is
            validated, and every transaction remains under wallet control.
          </h2>
        </FadeInOnScroll>

        {/* Image with Stats Overlay */}
        <FadeInOnScroll delay={0.2}>
          <div className="relative">
            <div className="group relative aspect-[16/9] sm:aspect-[16/8] lg:aspect-[21/9] overflow-hidden">
              {/* Unmask reveal — subtle monochrome scan on hover */}
              <div
                aria-hidden
                className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 ease-out group-hover:opacity-100"
              >
                {/* Faint grid lattice */}
                <div
                  className="absolute inset-0 opacity-40"
                  style={{
                    backgroundImage:
                      'linear-gradient(rgba(255,255,255,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.06) 1px, transparent 1px)',
                    backgroundSize: '32px 32px'
                  }}
                />
                {/* Scan line sweep */}
                <div
                  className="absolute inset-0 animate-ledger-scan"
                  style={{
                    background:
                      'linear-gradient(90deg, transparent 0%, transparent 45%, rgba(255,255,255,0.12) 49%, rgba(204,255,0,0.35) 50%, rgba(255,255,255,0.12) 51%, transparent 55%, transparent 100%)'
                  }}
                />
                {/* Vignette */}
                <div
                  className="absolute inset-0"
                  style={{
                    background:
                      'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.6) 100%)'
                  }}
                />
              </div>

              {/* Image */}
              <img
                src={ledgerChain.url}
                alt="Pixel chain illustrating validated public token data"
                className="relative z-10 absolute inset-0 w-full h-full object-contain p-4 md:p-8 transition-all duration-500 ease-out group-hover:scale-[1.02] group-hover:[filter:invert(1)_hue-rotate(180deg)_contrast(1.1)] will-change-transform"
                loading="lazy"
              />

              <CornerMarkers color="text-white/30" />
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
