import React from 'react';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';
import anchoringFees from '@/assets/anchoring-fees.png.asset.json';
import apiAccess from '@/assets/api-access.png.asset.json';
import verifierBounties from '@/assets/verifier-bounties.png.asset.json';

const images = [anchoringFees.url, apiAccess.url, verifierBounties.url];
const imageAlts = [
  'Pixel-art flow representing approved public token contract sources',
  'Pixel-art diagram of validated read-only API responses',
  'Pixel-art flow representing a direct on-chain liquidity pool quote'
];

const articles = [
  {
    title: 'CONTRACT DIRECTORY - APPROVED PUBLIC SOURCES',
    body: 'DINO reads contract identity, metadata, source references, block evidence, and freshness from an approved public directory. Responses are schema-validated before display.',
    titleColor: 'text-white',
    accent: 'ANCHOR'
  },
  {
    title: 'HOLDINGS + RECEIPTS - READ-ONLY OBSERVATIONS',
    body: 'A connected public address can request bounded holdings at the directory reference block. Transaction receipts remain public, source-labelled, and independent of wallet authority.',
    titleColor: 'text-[#3388ff]',
    accent: 'API'
  },
  {
    title: 'ON-CHAIN DEX QUOTES - DIRECT POOLS',
    body: 'An approved direct on-chain liquidity pool returns a bounded quote. DINO validates it under a fixed policy and returns exact requests for the user wallet to review. It does not become the counterparty.',
    titleColor: 'text-white',
    accent: 'BOUNTY'
  }
];

export const StreamsSection: React.FC = () => {
  return (
    <section id="streams" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="mb-12 lg:mb-16">
          <p className="text-sm text-[#888] leading-relaxed max-w-md">
            Three public data streams support the flow. None grants production
            activation, economic qualification, user eligibility, or signing
            authority on its own.
          </p>
        </FadeInOnScroll>

        {/* Articles */}
        <div className="space-y-0">
          {articles.map((article, index) => (
            <FadeInOnScroll key={article.title} delay={0.1 * index}>
              <article className="border-t border-[#333] py-8 lg:py-12">
                <div
                  className={cn(
                    'grid lg:grid-cols-2 gap-8 lg:gap-16 items-center',
                    index % 2 === 1 && 'lg:direction-rtl'
                  )}
                >
                  {/* Text */}
                  <div className={cn(index % 2 === 1 && 'lg:order-2')}>
                    <h3
                      className={cn(
                        'text-lg md:text-xl lg:text-2xl font-bold uppercase mb-4 leading-tight',
                        article.titleColor
                      )}
                    >
                      {article.title}
                    </h3>
                    <p className="text-sm text-[#888] leading-relaxed mb-6 max-w-md">
                      {article.body}
                    </p>
                    <OutlineButton href="/dashboard">
                      Open dashboard
                    </OutlineButton>
                  </div>

                  {/* Image */}
                  <div
                    className={cn(
                      'relative aspect-[16/9] overflow-hidden bg-[#fbf5ee] flex items-center justify-center',
                      index % 2 === 1 && 'lg:order-1'
                    )}
                  >
                    <img
                      src={images[index]}
                      alt={imageAlts[index]}
                      className="absolute inset-0 w-full h-full object-contain p-4 md:p-8"
                      loading="lazy"
                    />
                  </div>
                </div>
              </article>
            </FadeInOnScroll>
          ))}
        </div>
      </div>
    </section>
  );
};
