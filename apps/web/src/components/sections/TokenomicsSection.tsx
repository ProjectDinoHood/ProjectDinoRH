import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { useI18n } from '@/i18n';

type Stat = {
  label: string;
  labelZh: string;
  value: string;
  valueZh: string;
  sub: string;
  subZh: string;
};

const stats: Stat[] = [
  {
    label: 'CUSTOMER ASSETS',
    labelZh: '客户资产',
    value: 'NEVER HELD',
    valueZh: '从不持有',
    sub: 'Funds remain in the user wallet or approved venue',
    subZh: '资金始终留在用户钱包或已配置允许的交易场所'
  },
  {
    label: 'PRIVATE KEYS',
    labelZh: '私钥',
    value: 'NEVER RECEIVED',
    valueZh: '从不接收',
    sub: 'The injected wallet retains signing authority',
    subZh: '注入式钱包始终保留签名权限'
  },
  {
    label: 'PROTOCOL FEE',
    labelZh: '协议费',
    value: 'NONE',
    valueZh: '无',
    sub: 'DINO does not add a routing or protocol charge',
    subZh: 'DINO 不收取路由费或协议费'
  },
  {
    label: 'ASSET WRAPPER',
    labelZh: '资产封装',
    value: 'NONE',
    valueZh: '无',
    sub: 'DINO does not mint, wrap, or lock Stock Tokens',
    subZh: 'DINO 不铸造、封装或锁定股票代币'
  },
  {
    label: 'STAKING',
    labelZh: '质押',
    value: 'NONE',
    valueZh: '无',
    sub: 'No yield, reward pool, or asset commitment',
    subZh: '不提供收益、奖励池或资产锁定安排'
  },
  {
    label: 'FINAL AUTHORITY',
    labelZh: '最终决定权',
    value: 'USER WALLET',
    valueZh: '用户钱包',
    sub: 'The customer reviews, signs, and broadcasts',
    subZh: '由客户审核、签名并广播'
  }
];

const distribution = [
  {
    name: 'DIRECTORY',
    nameZh: '目录',
    value: 'READ',
    valueZh: '读取',
    width: 18,
    color: 'bg-white'
  },
  {
    name: 'ELIGIBILITY',
    nameZh: '资格审核',
    value: 'EXTERNAL',
    valueZh: '外部完成',
    width: 18,
    color: 'bg-[#888]'
  },
  {
    name: 'DEX',
    nameZh: 'DEX',
    value: 'QUOTE',
    valueZh: '报价',
    width: 18,
    color: 'bg-[#666]'
  },
  {
    name: 'WALLET',
    nameZh: '钱包',
    value: 'SIGN',
    valueZh: '签名',
    width: 18,
    color: 'bg-[#3388ff]'
  },
  {
    name: 'DINO CUSTODY',
    nameZh: 'DINO 托管',
    value: 'NONE',
    valueZh: '无',
    width: 14,
    color: 'bg-[#444]'
  },
  {
    name: 'DINO FEES',
    nameZh: 'DINO 收费',
    value: 'NONE',
    valueZh: '无',
    width: 14,
    color: 'bg-[#333]'
  }
];

export const TokenomicsSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="tokenomics" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel
                text={text('PRODUCT BOUNDARY', '产品边界')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'No tokenomics layer. No DINO fee, wrapper, custody, or staking.',
                  '不设代币经济层。DINO 不收费、不封装、不托管，也不提供质押。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                {text(
                  'DINO is an interface and bounded transaction-request router. It does not create a new asset, pool customer funds, take a share of the swap, operate a vault, or promise yield. Network gas and venue-native costs remain external and visible to the wallet.',
                  'DINO 是一个界面和范围明确的交易请求路由器。它不创建新资产，不汇集客户资金，不从兑换中抽成，不运营金库，也不承诺收益。网络 Gas 费和交易场所自身费用均由外部产生，并会在钱包中显示。'
                )}
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Stats grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-12 lg:mb-16">
          {stats.map((stat, i) => (
            <FadeInOnScroll key={stat.label} delay={0.05 * i}>
              <div className="relative group border border-[#222] hover:border-[#444] transition-colors duration-300 p-6 h-full">
                <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-4">
                  {text(stat.label, stat.labelZh)}
                </div>
                <div className="text-xl md:text-2xl font-bold text-white uppercase leading-tight mb-2">
                  {text(stat.value, stat.valueZh)}
                </div>
                <p className="text-xs text-[#888] leading-relaxed">
                  {text(stat.sub, stat.subZh)}
                </p>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Distribution bar */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div>
                <div className="font-mono text-xs text-[#666] tracking-[0.2em] mb-2">
                  {text('AUTHORITY MAP', '权限分工')}
                </div>
                <h3 className="text-lg md:text-xl font-bold text-white uppercase leading-tight">
                  {text('Responsibilities stay separate', '各方职责相互独立')}
                </h3>
              </div>
              <div>
                <div className="flex h-3 w-full overflow-hidden border border-[#222] mb-6">
                  {distribution.map((d) => (
                    <div
                      key={d.name}
                      className={`${d.color} h-full`}
                      style={{ width: `${d.width}%` }}
                      title={text(d.name, d.nameZh)}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {distribution.map((d) => (
                    <div key={d.name} className="flex items-start gap-3">
                      <div
                        className={`${d.color} w-3 h-3 mt-1 flex-shrink-0`}
                      />
                      <div>
                        <div className="font-mono text-[10px] text-[#666] tracking-[0.15em]">
                          {text(d.name, d.nameZh)}
                        </div>
                        <div className="text-sm font-bold text-white">
                          {text(d.value, d.valueZh)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
