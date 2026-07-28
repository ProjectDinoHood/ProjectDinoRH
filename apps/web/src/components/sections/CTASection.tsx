import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { useI18n } from '@/i18n';

export const CTASection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section
      id="cta"
      className="relative py-24 lg:py-32 bg-black overflow-hidden"
    >
      {/* Decorative Lines */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        xmlns="http://www.w3.org/2000/svg"
        preserveAspectRatio="none"
      >
        <line
          x1="0"
          y1="100%"
          x2="50%"
          y2="0"
          stroke="white"
          strokeWidth="0.5"
          opacity="0.15"
        />
        <line
          x1="100%"
          y1="100%"
          x2="50%"
          y2="0"
          stroke="white"
          strokeWidth="0.5"
          opacity="0.15"
        />
        <line
          x1="0"
          y1="0"
          x2="50%"
          y2="100%"
          stroke="white"
          strokeWidth="0.5"
          opacity="0.1"
        />
        <line
          x1="100%"
          y1="0"
          x2="50%"
          y2="100%"
          stroke="white"
          strokeWidth="0.5"
          opacity="0.1"
        />
      </svg>

      <div className="relative max-w-[1400px] mx-auto px-6 lg:px-10">
        <div className="grid lg:grid-cols-2 gap-12 lg:gap-20 items-center">
          {/* Left - Label */}
          <FadeInOnScroll>
            <SectionLabel text={text('LAUNCH', '开始使用')} />
          </FadeInOnScroll>

          {/* Right - Content */}
          <FadeInOnScroll delay={0.2}>
            <div>
              <h2 className="text-3xl md:text-4xl lg:text-5xl font-bold text-white uppercase leading-tight mb-6">
                {text(
                  'Connect. Quote. Review in your wallet.',
                  '连接钱包，获取报价，并在钱包中审核。'
                )}
              </h2>
              <p className="text-[#888] text-sm leading-relaxed mb-8 max-w-lg">
                {text(
                  'Explore configured Stock Token contracts and transparent product boundaries now. When a route is available, your wallet reviews and submits every request; missing or stale dependencies fail closed.',
                  '立即浏览已配置的股票代币合约和透明的产品边界。当交易路径可用时，每项请求都由您的钱包审核并提交；依赖项缺失或过期时，系统会默认拒绝操作。'
                )}
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/dashboard"
                  className="group inline-flex items-center gap-2 bg-[#ccff00] text-[#0a0a0a] px-5 py-3 text-sm font-bold tracking-[0.15em] uppercase hover:bg-[#0a0a0a] hover:text-[#f5f3ee] transition-colors duration-300 border border-[#0a0a0a]"
                >
                  {text('Launch dashboard', '打开控制台')}
                  <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </Link>
              </div>
            </div>
          </FadeInOnScroll>
        </div>
      </div>
    </section>
  );
};
