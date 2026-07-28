import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { useI18n } from '@/i18n';

type Platform = {
  audience: string;
  audienceZh: string;
  eyebrow: string;
  eyebrowZh: string;
  bullet1: string;
  bullet1Zh: string;
  bullet2: string;
  bullet2Zh: string;
  cta: string;
  ctaZh: string;
  href: string;
  external?: boolean;
};

const platforms: Platform[] = [
  {
    audience: 'EXPLORERS',
    audienceZh: '浏览者',
    eyebrow: 'PUBLIC DIRECTORY',
    eyebrowZh: '公开目录',
    bullet1: '· Browse approved contract observations',
    bullet1Zh: '· 浏览允许列表中的合约观测记录',
    bullet2: '· Inspect source and freshness state',
    bullet2Zh: '· 查看来源和数据时效性',
    cta: 'Browse Stock Tokens',
    ctaZh: '浏览股票代币',
    href: '/dashboard/records'
  },
  {
    audience: 'WALLET USERS',
    audienceZh: '钱包用户',
    eyebrow: 'PUBLIC HOLDINGS',
    eyebrowZh: '公开持仓',
    bullet1: '· Connect an injected EVM wallet',
    bullet1Zh: '· 连接注入式 EVM 钱包',
    bullet2: '· Read supported public balances',
    bullet2Zh: '· 读取受支持的公开余额',
    cta: 'Open wallet view',
    ctaZh: '打开钱包视图',
    href: '/dashboard/verify'
  },
  {
    audience: 'DEVELOPERS',
    audienceZh: '开发者',
    eyebrow: 'BOUNDED API',
    eyebrowZh: '范围受控 API',
    bullet1: '· Validated directory and receipts',
    bullet1Zh: '· 经过验证的目录和交易凭证',
    bullet2: '· Fail-closed action preflight',
    bullet2Zh: '· 异常时默认拒绝的操作预检',
    cta: 'Inspect API status',
    ctaZh: '查看 API 状态',
    href: '/dashboard/api'
  }
];

export const DownloadStripSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section
      id="download"
      className="relative py-16 lg:py-20 bg-black border-t border-[#222]"
    >
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="text-center mb-10 lg:mb-12">
          <SectionLabel
            text={text('GET STARTED', '开始使用')}
            centered
            className="mb-4"
          />
          <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase max-w-3xl mx-auto">
            {text(
              'Public reads first. Wallet authority only when needed.',
              '优先读取公开数据，仅在需要交易时才交由钱包确认。'
            )}
          </h2>
        </FadeInOnScroll>

        {/* Platform tiles */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
          {platforms.map((p, i) => (
            <FadeInOnScroll key={p.audience} delay={0.08 * i}>
              <div className="relative group border border-[#222] hover:border-[#444] transition-colors duration-300 p-6 lg:p-8 h-full flex flex-col">
                <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-4">
                  {text(p.eyebrow, p.eyebrowZh)}
                </div>
                <h3 className="text-2xl md:text-3xl font-bold text-white uppercase leading-tight mb-4">
                  {text(p.audience, p.audienceZh)}
                </h3>
                <ul className="text-xs text-[#888] space-y-1.5 mb-6 leading-relaxed">
                  <li>{text(p.bullet1, p.bullet1Zh)}</li>
                  <li>{text(p.bullet2, p.bullet2Zh)}</li>
                  <li>
                    {text(
                      '· No DINO custody or private-key access',
                      '· DINO 不托管资产，也无权访问私钥'
                    )}
                  </li>
                </ul>
                <div className="mt-auto">
                  <OutlineButton href={p.href} fullWidth>
                    {text(p.cta, p.ctaZh)}
                  </OutlineButton>
                </div>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Footer note */}
        <FadeInOnScroll delay={0.2}>
          <div className="border-t border-[#222] pt-6 flex flex-col sm:flex-row justify-between items-center gap-3 font-mono text-[10px] text-[#666] tracking-[0.15em] uppercase">
            <span>
              {text(
                'PUBLIC DIRECTORY · USER WALLET · ON-CHAIN DEX',
                '公开目录 · 用户钱包 · 链上 DEX'
              )}
            </span>
            <a
              href="mailto:hello@projectdino.xyz"
              className="text-[#888] hover:text-white transition-colors"
            >
              {text(
                'CONTACT: HELLO@PROJECTDINO.XYZ',
                '联系方式：HELLO@PROJECTDINO.XYZ'
              )}
            </a>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
