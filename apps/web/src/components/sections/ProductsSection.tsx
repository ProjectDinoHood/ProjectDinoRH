import React from 'react';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import proofRegistry from '@/assets/proof-registry.png.asset.json';
import publicExplorer from '@/assets/public-explorer.png.asset.json';

const products = [
  {
    title: 'Stock Token Directory - contracts, sources, freshness',
    body: 'A validated public directory exposes approved token contracts, symbols, decimals, source references, reference blocks, timestamps, and explicit data state. Unsupported or stale assets fail closed.',
    cta: 'Browse Stock Tokens',
    href: '/dashboard/records',
    align: 'left' as const
  },
  {
    title: 'Wallet View - holdings, eligibility, and receipts',
    body: 'A connected wallet can request validated holdings at the directory reference block, review eligibility as a separate state, and inspect bounded transaction receipts. Public directory reads require no wallet.',
    cta: 'Open wallet view',
    href: '/dashboard/verify',
    align: 'right' as const
  }
];

const ImagePanel: React.FC<{ src: string; alt: string }> = ({ src, alt }) => (
  <div className="relative w-full h-full min-h-[280px] bg-[#fbf5ee] overflow-hidden flex items-center justify-center">
    <img
      src={src}
      alt={alt}
      loading="lazy"
      className="w-full h-full object-contain p-4 md:p-8"
    />
  </div>
);

export const ProductsSection: React.FC = () => {
  return (
    <section id="hardware" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10 space-y-8">
        {products.map((p, i) => (
          <FadeInOnScroll key={p.title} delay={0.15 * i}>
            <div className="relative border border-[#333] overflow-hidden">
              <CornerMarkers color="text-[#555]" />
              <div className="grid lg:grid-cols-2 gap-0">
                <div
                  className={`p-8 lg:p-12 flex flex-col justify-center ${p.align === 'left' ? 'order-2 lg:order-1' : ''}`}
                >
                  <h3 className="text-2xl md:text-3xl lg:text-4xl font-bold text-white uppercase mb-4 leading-tight">
                    {p.title}
                  </h3>
                  <p
                    className={`${i === 0 ? 'text-white' : 'text-[#888]'} text-sm leading-relaxed mb-8 max-w-md`}
                  >
                    {p.body}
                  </p>
                  <div>
                    <OutlineButton href={p.href}>{p.cta}</OutlineButton>
                  </div>
                </div>
                <div
                  className={`relative aspect-[4/3] lg:aspect-auto overflow-hidden ${p.align === 'left' ? 'order-1 lg:order-2' : ''}`}
                >
                  {i === 0 ? (
                    <ImagePanel
                      src={proofRegistry.url}
                      alt="Pixel directory showing validated Stock Token contract data"
                    />
                  ) : (
                    <ImagePanel
                      src={publicExplorer.url}
                      alt="Pixel wallet view showing Stock Token holdings and receipts"
                    />
                  )}
                </div>
              </div>
            </div>
          </FadeInOnScroll>
        ))}
      </div>
    </section>
  );
};
