import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import heroVideo from '@/assets/hero-bg.mp4.asset.json';
import { useI18n } from '@/i18n';

export const HeroSection: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const { text } = useI18n();
  return (
    <section className="on-dark relative min-h-screen flex flex-col justify-between overflow-hidden bg-[#0a0a0a]">
      {/* Background - looping video */}
      <div className="absolute inset-0 z-0 overflow-hidden">
        <video
          src={heroVideo.url}
          poster="/images/hero-video-still.png"
          autoPlay={!reduceMotion}
          muted
          loop={!reduceMotion}
          playsInline
          preload="auto"
          className="absolute inset-0 w-full h-full object-cover"
        />
        {/* Legibility scrim */}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(0,0,0,0.55) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0.75) 100%)'
          }}
        />
        <div className="absolute inset-0 grain opacity-40" />
        {/* Decorative grid lines */}
        <svg
          className="absolute inset-0 w-full h-full opacity-[0.18]"
          xmlns="http://www.w3.org/2000/svg"
        >
          <line
            x1="50%"
            y1="0"
            x2="50%"
            y2="100%"
            stroke="#ffffff"
            strokeWidth="0.5"
          />
          <line
            x1="0"
            y1="30%"
            x2="100%"
            y2="70%"
            stroke="#ffffff"
            strokeWidth="0.5"
          />
          <line
            x1="0"
            y1="70%"
            x2="100%"
            y2="30%"
            stroke="#ffffff"
            strokeWidth="0.5"
          />
        </svg>
      </div>

      {/* Hero Content */}
      <div className="relative z-10 flex-1 flex items-center pt-24">
        <div className="max-w-[1400px] mx-auto px-6 lg:px-10 w-full">
          <div className="grid lg:grid-cols-2 gap-12 lg:gap-20 items-center">
            {/* Left - Headline */}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reduceMotion ? 0 : 0.8,
                delay: reduceMotion ? 0 : 0.2,
                ease: [0.25, 0.1, 0.25, 1]
              }}
            >
              <h1 className="text-4xl md:text-5xl lg:text-[64px] font-bold leading-[1.05] tracking-tight text-white uppercase drop-shadow-[0_4px_30px_rgba(0,0,0,0.7)]">
                {text(
                  'On-chain Stock Tokens. Existing DEX liquidity. Your wallet stays in control.',
                  '链上股票代币。使用现有 DEX 流动性。控制权始终在您的钱包中。'
                )}
              </h1>
            </motion.div>

            {/* Right - Description */}
            <motion.div
              initial={reduceMotion ? false : { opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{
                duration: reduceMotion ? 0 : 0.8,
                delay: reduceMotion ? 0 : 0.4,
                ease: [0.25, 0.1, 0.25, 1]
              }}
              className="lg:pl-10"
            >
              <p className="text-white/85 text-sm md:text-base leading-relaxed mb-8 max-w-md drop-shadow-[0_2px_20px_rgba(0,0,0,0.6)]">
                {text(
                  'Stock Tokens are on-chain tokens that track shares of publicly traded companies. DINO reads an approved directory of Robinhood Stock Token contracts, shows public eligibility state, and validates an approved direct on-chain liquidity pool. When production gates are active, a completed flow returns a bounded request for your wallet to review, sign, and broadcast. DINO never receives customer funds or private keys.',
                  '股票代币是旨在跟踪上市公司股票的链上代币，代币本身并不等同于标的股票。DINO 读取允许列表中的 Robinhood 股票代币合约目录，显示公开的资产交易条件状态，并验证已配置允许的链上直连流动性池。生产环境的各项启用门槛通过后，完整流程会生成一项范围明确的请求，交由您的钱包审核、签名并广播。DINO 永远不会接收客户资金或私钥。'
                )}
              </p>
              <div className="flex flex-wrap gap-3">
                <Link
                  to="/dashboard"
                  className="group inline-flex items-center gap-2 bg-white text-[#0a0a0a] px-5 py-3 text-sm font-bold tracking-[0.15em] uppercase hover:bg-[#ccff00] transition-colors duration-300 border border-white/40 rounded-full"
                >
                  {text('Explore Stock Tokens', '浏览股票代币')}
                  <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                </Link>
                <OutlineButton href="#about">
                  {text('Read the boundaries', '了解产品边界')}
                </OutlineButton>
              </div>
            </motion.div>
          </div>
        </div>
      </div>
    </section>
  );
};
