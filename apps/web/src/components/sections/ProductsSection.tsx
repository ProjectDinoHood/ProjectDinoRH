import React from 'react';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import proofRegistry from '@/assets/proof-registry.png.asset.json';
import publicExplorer from '@/assets/public-explorer.png.asset.json';
import { useI18n } from '@/i18n';

const products = [
  {
    title: 'Stock Token Directory - contracts, sources, freshness',
    titleZh: '股票代币目录——合约、来源与时效性',
    body: 'A validated public directory exposes approved token contracts, symbols, decimals, source references, reference blocks, timestamps, and explicit data state. Unsupported or stale assets fail closed.',
    bodyZh:
      '经过验证的公开目录会展示允许列表中的代币合约、符号、小数位数、来源引用、参考区块、时间戳和明确的数据状态。不受支持或数据过期的资产将默认不可操作。',
    cta: 'Browse Stock Tokens',
    ctaZh: '浏览股票代币',
    href: '/dashboard/records',
    align: 'left' as const
  },
  {
    title: 'Wallet View - holdings, eligibility, and receipts',
    titleZh: '钱包视图——持仓、交易资格与交易凭证',
    body: 'A connected wallet can request validated holdings at the directory reference block, review eligibility as a separate state, and inspect bounded transaction receipts. Public directory reads require no wallet.',
    bodyZh:
      '已连接的钱包可以查询目录参考区块处经过验证的持仓，将交易资格作为独立状态查看，并检查范围明确的交易凭证。读取公开目录无需连接钱包。',
    cta: 'Open wallet view',
    ctaZh: '打开钱包视图',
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
  const { text } = useI18n();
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
                    {text(p.title, p.titleZh)}
                  </h3>
                  <p
                    className={`${i === 0 ? 'text-white' : 'text-[#888]'} text-sm leading-relaxed mb-8 max-w-md`}
                  >
                    {text(p.body, p.bodyZh)}
                  </p>
                  <div>
                    <OutlineButton href={p.href}>
                      {text(p.cta, p.ctaZh)}
                    </OutlineButton>
                  </div>
                </div>
                <div
                  className={`relative aspect-[4/3] lg:aspect-auto overflow-hidden ${p.align === 'left' ? 'order-1 lg:order-2' : ''}`}
                >
                  {i === 0 ? (
                    <ImagePanel
                      src={proofRegistry.url}
                      alt={text(
                        'Pixel directory showing validated Stock Token contract data',
                        '展示经验证股票代币合约数据的像素风目录'
                      )}
                    />
                  ) : (
                    <ImagePanel
                      src={publicExplorer.url}
                      alt={text(
                        'Pixel wallet view showing Stock Token holdings and receipts',
                        '展示股票代币持仓和交易凭证的像素风钱包视图'
                      )}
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
