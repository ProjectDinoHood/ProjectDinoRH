import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import aboutMagnifier from '@/assets/about-magnifier.png.asset.json';

export const AboutSection: React.FC = () => {
  return (
    <section id="about" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Top Row: Logo + Heading */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          {/* Logo Icon */}
          <FadeInOnScroll>
            <div className="flex items-start">
              <img
                src="/images/dino-logo.png"
                alt="ProjectDino logo"
                width={56}
                height={56}
                className="w-14 h-14 object-contain"
              />
            </div>
          </FadeInOnScroll>

          {/* Heading */}
          <FadeInOnScroll delay={0.1}>
            <div>
              <SectionLabel text="THESIS" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                DINO is the direct interface between tokenized real-world
                equities, public market eligibility, and direct on-chain DEX
                pools.
              </h2>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Bottom Row: Text + Images */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16">
          {/* Left - Text */}
          <FadeInOnScroll delay={0.2}>
            <div className="max-w-md">
              <p className="text-[#888] text-sm leading-relaxed mb-8">
                Stock Tokens are on-chain tokens that track shares of publicly
                traded companies — real-world equities brought on-chain. The
                public directory proves which contract was observed and whether
                its data is current. Eligibility remains separate from directory
                inclusion. Venue comparison remains separate from transaction
                execution. The user&apos;s wallet is the only system that may
                sign and broadcast; DINO does not wrap assets, custody funds, or
                receive private keys.
              </p>
              <OutlineButton href="/dashboard/records">
                Browse the directory
              </OutlineButton>
            </div>
          </FadeInOnScroll>

          {/* Right - Images */}
          <FadeInOnScroll delay={0.3} direction="left">
            <div className="relative flex gap-4">
              <div className="relative w-[60%] aspect-[4/3] overflow-hidden border border-[#333] bg-[#fbf5ee]">
                <img
                  src={aboutMagnifier.url}
                  alt="Pixel magnifier over rising bar chart"
                  className="absolute inset-0 w-full h-full object-contain p-2"
                  loading="lazy"
                />
                <CornerMarkers />
              </div>
              <div className="relative w-[40%] aspect-[4/3] overflow-hidden border border-[#333] mt-8">
                <div className="w-full h-full bg-[#ccff00] flex items-center justify-center relative overflow-hidden">
                  <img
                    src="/images/dino-logo.png"
                    alt="Pixel dino mascot"
                    className="w-[65%] h-[65%] object-contain"
                  />
                </div>
                <CornerMarkers />
              </div>
            </div>
          </FadeInOnScroll>
        </div>
      </div>
    </section>
  );
};
