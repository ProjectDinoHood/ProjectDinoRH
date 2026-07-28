import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { useI18n } from '@/i18n';

type Step = {
  number: string;
  title: string;
  caption: string;
  body: string;
};

export const HowItWorksSection: React.FC = () => {
  const { text } = useI18n();
  const steps: Step[] = [
    {
      number: '01',
      title: text('Connect Wallet', '连接钱包'),
      caption: text(
        'User initiated · no signature',
        '由用户主动发起 · 无需签名'
      ),
      body: text(
        'Connect an injected EVM wallet from a deliberate click. DINO reads the selected account and chain only; it never asks for a login signature or a private key.',
        '用户点击后连接注入式 EVM 钱包。DINO 只读取所选账户和网络，绝不会要求登录签名或私钥。'
      )
    },
    {
      number: '02',
      title: text('Choose a Stock Token', '选择股票代币'),
      caption: text('Approved public contracts', '允许列表中的公开合约'),
      body: text(
        'Review Stock Tokens linked to publicly traded shares in the validated directory. Contract provenance, freshness, economic qualification, and user eligibility are shown as separate states.',
        '从经过验证的目录中查看与上市公司股票挂钩的股票代币。合约来源、数据时效性、资产是否满足交易条件和用户交易资格会分别显示。'
      )
    },
    {
      number: '03',
      title: text('Review the Route', '审核交易路径'),
      caption: text('Wallet signs and broadcasts', '由钱包签名并广播'),
      body: text(
        'DINO validates a direct live on-chain quote and prepares bounded approval and swap requests. The wallet shows each transaction and broadcasts it directly when the customer accepts.',
        'DINO 验证实时的链上直连报价，并准备范围明确的授权与兑换请求。钱包会展示每笔交易，并在客户确认后直接广播。'
      )
    }
  ];
  return (
    <section id="how-it-works" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel
                text={text('HOW IT WORKS', '运作方式')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'Three clear steps. No custody handoff.',
                  '三个清晰步骤，全程无需移交托管权。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                {text(
                  'The interface keeps discovery, eligibility, quoting, and wallet execution distinct. Missing or stale dependencies fail closed instead of being presented as live.',
                  '该界面将资产发现、资格审核、报价和钱包执行明确分开。必要依赖缺失或过期时，系统会默认拒绝操作，而不会将其显示为可用。'
                )}
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Steps */}
        <div className="border-t border-[#333]">
          <div className="grid lg:grid-cols-3 gap-0 lg:divide-x lg:divide-[#222]">
            {steps.map((step, index) => (
              <FadeInOnScroll key={step.number} delay={0.1 * index}>
                <div className="relative group p-6 lg:p-10 border-b lg:border-b-0 border-[#222] h-full overflow-hidden hover-outline">
                  {/* shimmer sweep on hover */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(255,255,255,0.18) 50%, transparent 70%)'
                    }}
                  />
                  <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                  <div className="relative font-mono text-xs text-[#666] tracking-[0.2em] mb-6">
                    {text('STEP', '步骤')} {step.number}
                  </div>
                  <h3 className="relative text-xl md:text-2xl font-bold text-white uppercase leading-tight mb-2">
                    {step.title}
                  </h3>
                  <p className="relative font-mono text-[11px] text-[#3388ff] tracking-[0.15em] uppercase mb-5">
                    {step.caption}
                  </p>
                  <p className="relative text-sm text-[#888] leading-relaxed max-w-sm">
                    {step.body}
                  </p>
                </div>
              </FadeInOnScroll>
            ))}
          </div>
        </div>

        {/* Footer thesis */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14 mt-0">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                {text('PRODUCT BOUNDARY', '产品边界')}
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                {text(
                  'DINO does not issue or wrap Stock Tokens, hold customer funds, store private keys, collect protocol fees, stake assets, or route through a DINO-controlled asset-locking contract.',
                  'DINO 不发行或封装股票代币，不持有客户资金，不存储私钥，不收取协议费，不质押资产，也不会通过由 DINO 控制的资产锁定合约进行路由。'
                )}
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
