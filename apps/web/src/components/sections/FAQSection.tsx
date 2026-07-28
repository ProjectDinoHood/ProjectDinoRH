import React, { useState } from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

const faqs = [
  {
    q: 'What is a Stock Token?',
    qZh: '什么是股票代币？',
    a: 'A Stock Token is an on-chain instrument linked to a publicly traded share; it is distinct from the underlying share. The tokens are issued on Robinhood Chain; DINO only helps you discover and route trades against them, and never issues, wraps, or backs them.',
    aZh: '股票代币是与上市公司股票挂钩的链上工具，与标的股票本身并不相同。这些代币在 Robinhood Chain 上发行；DINO 只帮助用户发现这些代币并为相关交易提供路由，绝不负责发行、封装或为其提供资产支持。'
  },
  {
    q: 'What does DINO do?',
    qZh: 'DINO 的作用是什么？',
    a: 'DINO connects an injected EVM wallet, reads an approved directory of Robinhood Stock Token contracts, validates an approved direct on-chain liquidity pool, and prepares bounded transaction requests for the user wallet.',
    aZh: 'DINO 连接注入式 EVM 钱包，读取允许列表中的 Robinhood 股票代币合约目录，验证已配置允许的链上直连流动性池，并为用户钱包准备范围明确的交易请求。'
  },
  {
    q: 'Does DINO hold customer funds or private keys?',
    qZh: 'DINO 会持有客户资金或私钥吗？',
    a: 'No. DINO never receives a private key, seed phrase, or customer funds. The customer wallet retains signing and broadcast authority, and the DEX executes against its existing pool liquidity.',
    aZh: '不会。DINO 永远不会接收私钥、助记词或客户资金。客户钱包始终保留签名和广播权限，DEX 则使用现有流动性池执行交易。'
  },
  {
    q: 'Does a directory listing mean a token is tradeable?',
    qZh: '代币被目录收录就代表可以交易吗？',
    a: 'No. Directory inclusion, economic qualification, and user eligibility are three separate decisions. Missing, stale, conflicting, unavailable, or unsupported evidence prevents transaction preparation.',
    aZh: '不是。目录收录、交易条件审核和用户交易资格是三项相互独立的决定。如果证据缺失、过期、存在冲突、不可用或不受支持，系统将阻止交易准备。'
  },
  {
    q: 'How is a DEX route selected?',
    qZh: '如何选择 DEX 交易路径？',
    a: 'An approved direct on-chain liquidity pool returns one bounded quote. DINO validates the pool, liquidity, price impact, contracts, RPC agreement, and calldata. DINO is not the counterparty, signer, relay, or broadcaster.',
    aZh: '已配置允许的链上直连流动性池返回一项范围明确的报价。DINO 会验证流动性池、流动性、价格影响、合约、RPC 结果一致性和调用数据。DINO 不是交易对手方、签名方、中继方或广播方。'
  },
  {
    q: 'Does DINO charge a protocol fee or offer staking?',
    qZh: 'DINO 会收取协议费或提供质押服务吗？',
    a: 'No. DINO adds no protocol fee, wrapper, staking, fee-sharing, reward pool, or DINO-controlled asset lock. Network gas and venue-native costs remain external and are reviewed in the wallet.',
    aZh: '不会。DINO 不增加协议费，不提供资产封装、质押、费用分成或奖励池，也不设置由 DINO 控制的资产锁。网络 Gas 费和交易场所自身费用均由外部产生，并由用户在钱包中审核。'
  },
  {
    q: 'Why are some actions unavailable?',
    qZh: '为什么有些操作不可用？',
    a: 'Production capabilities are false by default. Exact token sources, DEX pools and router, RPC, release evidence, legal, privacy, security, testnet, audit, and activation approvals must pass their independent gates.',
    aZh: '生产功能默认关闭。具体的代币来源、DEX 流动性池与路由器、RPC、发布证据，以及法律、隐私、安全、测试网、审计和启用审批，都必须分别通过相应门槛。'
  },
  {
    q: 'Is any of this legal or investment advice?',
    qZh: '本网站提供法律或投资建议吗？',
    a: 'No. DINO is non-custodial routing software. Nothing on this site is legal, tax, accounting, or investment advice, and the interface does not determine whether a person may transact in a particular jurisdiction.',
    aZh: '不提供。DINO 是非托管路由软件。本网站的任何内容均不构成法律、税务、会计或投资建议，本界面也不判断任何个人是否可以在特定司法管辖区进行交易。'
  }
];

export const FAQSection: React.FC = () => {
  const { text } = useI18n();
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <SectionLabel text={text('FAQ', '常见问题')} />
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div>
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'What DINO does, what it never receives, and why every economic action fails closed.',
                  'DINO 会做什么、绝不会接收什么，以及为何所有交易操作都会在异常时默认拒绝。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Accordion */}
        <div className="grid lg:grid-cols-[1fr_2fr] gap-8 lg:gap-16">
          <div className="hidden lg:block" />
          <div className="border-t border-[#333]">
            {faqs.map((item, index) => {
              const isOpen = open === index;
              return (
                <FadeInOnScroll key={item.q} delay={0.05 * index}>
                  <div className="border-b border-[#333]">
                    <button
                      type="button"
                      onClick={() => setOpen(isOpen ? null : index)}
                      aria-expanded={isOpen}
                      className="w-full flex items-start justify-between gap-6 py-6 text-left group"
                    >
                      <div className="flex items-start gap-6 flex-1">
                        <span className="font-mono text-xs tracking-ultra-wide text-[#666] uppercase pt-1">
                          [ {String(index + 1).padStart(2, '0')} ]
                        </span>
                        <h3 className="text-base md:text-lg lg:text-xl font-bold uppercase text-white leading-tight group-hover:text-[#3388ff] transition-colors">
                          {text(item.q, item.qZh)}
                        </h3>
                      </div>
                      <span
                        className={cn(
                          'text-2xl text-[#666] leading-none pt-1 transition-transform duration-300',
                          isOpen && 'rotate-45 text-white'
                        )}
                      >
                        +
                      </span>
                    </button>
                    <div
                      className={cn(
                        'overflow-hidden transition-all duration-300 ease-out',
                        isOpen ? 'max-h-96 opacity-100' : 'max-h-0 opacity-0'
                      )}
                    >
                      <p className="text-sm text-[#888] leading-relaxed pl-0 lg:pl-[5.5rem] pr-10 pb-6 max-w-2xl">
                        {text(item.a, item.aZh)}
                      </p>
                    </div>
                  </div>
                </FadeInOnScroll>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
};
