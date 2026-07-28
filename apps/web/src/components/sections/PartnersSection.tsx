import React from 'react';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { useI18n } from '@/i18n';

const partners = [
  { name: 'Official Token Sources', zh: '官方代币来源', icon: 'circle' },
  { name: 'Approved RPC', zh: '已配置的 RPC', icon: 'dots' },
  { name: 'on-chain DEX', zh: '链上 DEX', icon: 'waves' },
  {
    name: 'Direct Stock/USDG Pools',
    zh: '股票代币/USDG 直连流动性池',
    icon: 'sun'
  },
  {
    name: 'Eligibility Provider',
    zh: '资格服务提供商',
    icon: 'lightning'
  },
  { name: 'Injected Wallet', zh: '注入式钱包', icon: 'square' },
  { name: 'Block Explorer', zh: '区块浏览器', icon: 'star' },
  { name: 'Release Evidence', zh: '发布证据', icon: 'dna' }
];

const PartnerIcon: React.FC<{ type: string }> = ({ type }) => {
  switch (type) {
    case 'circle':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v8M8 12h8" />
        </svg>
      );
    case 'dots':
      return (
        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="4" cy="12" r="2" />
          <circle cx="12" cy="12" r="2" />
          <circle cx="20" cy="12" r="2" />
        </svg>
      );
    case 'lightning':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
        </svg>
      );
    case 'waves':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M2 12c2-3 4-3 6 0s4 3 6 0 4-3 6 0 4 3 6 0" />
        </svg>
      );
    case 'sun':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
        </svg>
      );
    case 'dna':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M2 15c2-4 6-6 10-6s8 2 10 6M2 9c2 4 6 6 10 6s8-2 10-6" />
        </svg>
      );
    case 'square':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <path d="M3 9h18M9 3v18" />
        </svg>
      );
    case 'star':
      return (
        <svg
          className="h-5 w-5"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M12 2l2.4 7.4H22l-6 4.6 2.4 7.4-6.4-4.6-6.4 4.6 2.4-7.4-6-4.6h7.6z" />
        </svg>
      );
    default:
      return null;
  }
};

export const PartnersSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="partners" className="relative py-16 lg:py-24 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        <div className="grid lg:grid-cols-[1fr_2fr] gap-8 lg:gap-16 items-center">
          {/* Left - Logo + Text */}
          <FadeInOnScroll>
            <div className="flex items-start gap-4">
              <img
                src="/images/dino-logo.png"
                alt={text('ProjectDino logo', 'ProjectDino 标志')}
                width={40}
                height={40}
                className="w-10 h-10 object-contain flex-shrink-0 mt-1"
              />
              <p className="text-sm text-[#888] leading-relaxed">
                {text(
                  'These are required integration roles, not claims of a live partnership. Only providers, pools, token contracts, RPC endpoints, and release evidence independently reviewed and configured by DINO may be enabled.',
                  '这些是必需的集成角色，并不代表已经建立正式合作。只有经过 DINO 独立审查并配置的提供商、流动性池、代币合约、RPC 端点和发布证据才可能启用。'
                )}
              </p>
            </div>
          </FadeInOnScroll>

          {/* Right - Partner Logos */}
          <FadeInOnScroll delay={0.2} direction="left">
            <div className="flex flex-wrap items-center gap-x-8 gap-y-4 lg:gap-x-10">
              {partners.map((partner, index) => (
                <div
                  key={`${partner.name}-${index}`}
                  className="flex items-center gap-2 text-white/70 hover:text-white transition-colors duration-300"
                >
                  <PartnerIcon type={partner.icon} />
                  <span className="text-sm font-medium tracking-wide">
                    {text(partner.name, partner.zh)}
                  </span>
                </div>
              ))}
            </div>
          </FadeInOnScroll>
        </div>
      </div>
    </section>
  );
};
