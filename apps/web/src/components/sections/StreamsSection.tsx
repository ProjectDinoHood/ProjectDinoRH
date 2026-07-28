import React from 'react';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';
import anchoringFees from '@/assets/anchoring-fees.png.asset.json';
import apiAccess from '@/assets/api-access.png.asset.json';
import verifierBounties from '@/assets/verifier-bounties.png.asset.json';
import { useI18n } from '@/i18n';

const images = [anchoringFees.url, apiAccess.url, verifierBounties.url];
const imageAlts = [
  [
    'Pixel-art flow representing approved public token contract sources',
    '展示允许列表中公开代币合约来源的像素风流程图'
  ],
  [
    'Pixel-art diagram of validated read-only API responses',
    '展示经验证只读 API 响应的像素风示意图'
  ],
  [
    'Pixel-art flow representing a direct on-chain liquidity pool quote',
    '展示链上直连流动性池报价的像素风流程图'
  ]
];

const articles = [
  {
    title: 'CONTRACT DIRECTORY - APPROVED PUBLIC SOURCES',
    titleZh: '合约目录——允许列表中的公开来源',
    body: 'DINO reads contract identity, metadata, source references, block evidence, and freshness from an approved public directory. Responses are schema-validated before display.',
    bodyZh:
      'DINO 从允许列表中的公开目录读取合约身份、元数据、来源引用、区块证据和时效性。所有响应都会在展示前通过数据结构验证。',
    titleColor: 'text-white',
    accent: 'ANCHOR',
    accentZh: '锚定'
  },
  {
    title: 'HOLDINGS + RECEIPTS - READ-ONLY OBSERVATIONS',
    titleZh: '持仓与交易凭证——只读观测结果',
    body: 'A connected public address can request bounded holdings at the directory reference block. Transaction receipts remain public, source-labelled, and independent of wallet authority.',
    bodyZh:
      '已连接的公开地址可以查询目录参考区块处范围受控的持仓数据。交易凭证保持公开并标明来源，且与钱包权限相互独立。',
    titleColor: 'text-[#3388ff]',
    accent: 'API',
    accentZh: 'API'
  },
  {
    title: 'ON-CHAIN DEX QUOTES - DIRECT POOLS',
    titleZh: '链上 DEX 报价——直连流动性池',
    body: 'An approved direct on-chain liquidity pool returns a bounded quote. DINO validates it under a fixed policy and returns exact requests for the user wallet to review. It does not become the counterparty.',
    bodyZh:
      '已配置允许的链上直连流动性池返回一项范围明确的报价。DINO 按照固定策略进行验证，并返回精确请求供用户钱包审核。DINO 不会成为交易对手方。',
    titleColor: 'text-white',
    accent: 'BOUNTY',
    accentZh: '悬赏'
  }
];

export const StreamsSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="streams" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="mb-12 lg:mb-16">
          <p className="text-sm text-[#888] leading-relaxed max-w-md">
            {text(
              'Three public data streams support the flow. None grants production activation, economic qualification, user eligibility, or signing authority on its own.',
              '三类公开数据流共同支持该流程，但任何一类都不能单独授予生产环境启用权限、证明资产满足交易条件、确定用户交易资格或授予签名权限。'
            )}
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
                      {text(article.title, article.titleZh)}
                    </h3>
                    <p className="text-sm text-[#888] leading-relaxed mb-6 max-w-md">
                      {text(article.body, article.bodyZh)}
                    </p>
                    <OutlineButton href="/dashboard">
                      {text('Open dashboard', '打开控制台')}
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
                      alt={text(imageAlts[index][0], imageAlts[index][1])}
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
