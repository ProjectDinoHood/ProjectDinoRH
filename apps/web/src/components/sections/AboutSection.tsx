import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import aboutMagnifier from '@/assets/about-magnifier.png.asset.json';
import { useI18n } from '@/i18n';

export const AboutSection: React.FC = () => {
  const { text } = useI18n();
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
                alt={text('ProjectDino logo', 'ProjectDino 标志')}
                width={56}
                height={56}
                className="w-14 h-14 object-contain"
              />
            </div>
          </FadeInOnScroll>

          {/* Heading */}
          <FadeInOnScroll delay={0.1}>
            <div>
              <SectionLabel
                text={text('THESIS', '产品理念')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'DINO is the direct interface between Stock Token contracts, public asset conditions, and direct on-chain DEX pools.',
                  'DINO 是连接股票代币合约、公开可查的资产状态与链上 DEX 直连流动性池的直接界面。'
                )}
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
                {text(
                  "Stock Tokens are on-chain instruments linked to publicly traded shares; they are distinct from the underlying shares. The public directory shows which contract DINO observed and whether its data is current. Eligibility remains separate from directory inclusion. Venue comparison remains separate from transaction execution. The user's wallet is the only system that may sign and broadcast; DINO does not wrap assets, custody funds, or receive private keys.",
                  '股票代币是与上市公司股票挂钩的链上工具，与标的股票本身并不相同。公开目录显示 DINO 观测到的是哪个合约，以及相关数据是否仍然有效。用户交易资格与目录收录相互独立，交易场所比较也与交易执行相互独立。只有用户的钱包可以签名和广播交易；DINO 不封装资产、不托管资金，也不接收私钥。'
                )}
              </p>
              <OutlineButton href="/dashboard/records">
                {text('Browse the directory', '浏览目录')}
              </OutlineButton>
            </div>
          </FadeInOnScroll>

          {/* Right - Images */}
          <FadeInOnScroll delay={0.3} direction="left">
            <div className="relative flex gap-4">
              <div className="relative w-[60%] aspect-[4/3] overflow-hidden border border-[#333] bg-[#fbf5ee]">
                <img
                  src={aboutMagnifier.url}
                  alt={text(
                    'Pixel magnifier over rising bar chart',
                    '位于上升柱状图上方的像素风放大镜'
                  )}
                  className="absolute inset-0 w-full h-full object-contain p-2"
                  loading="lazy"
                />
                <CornerMarkers />
              </div>
              <div className="relative w-[40%] aspect-[4/3] overflow-hidden border border-[#333] mt-8">
                <div className="w-full h-full bg-[#ccff00] flex items-center justify-center relative overflow-hidden">
                  <img
                    src="/images/dino-logo.png"
                    alt={text('Pixel dino mascot', '像素风恐龙吉祥物')}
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
