import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { useI18n } from '@/i18n';

type Layer = {
  number: string;
  tag: string;
  title: string;
  body: string;
  stack: string[];
};

export const ThreeLayerArchitectureSection: React.FC = () => {
  const { text } = useI18n();
  const layers: Layer[] = [
    {
      number: '01',
      tag: text('DIRECTORY', '目录'),
      title: text(
        'Approved contracts - public, sourced, fail-closed',
        '允许列表中的合约——公开、来源明确、异常时默认拒绝'
      ),
      body: text(
        'The API reads an approved registry of Robinhood Stock Token contracts and validates every response before display. Inclusion, economic qualification, freshness, and conflict state remain explicit.',
        'API 读取允许列表中的 Robinhood 股票代币合约注册表，并在展示前验证每项响应。目录收录、资产是否满足交易条件、数据时效性和冲突状态均会明确显示。'
      ),
      stack: [
        text('TOKEN CONTRACT', '代币合约'),
        text('SOURCE IDS', '来源标识'),
        text('REFERENCE BLOCK', '参考区块'),
        text('FRESHNESS', '时效性'),
        text('PUBLIC READ', '公开读取')
      ]
    },
    {
      number: '02',
      tag: text('SESSION', '会话'),
      title: text(
        'User wallet - connection and final authority',
        '用户钱包——负责连接并拥有最终决定权'
      ),
      body: text(
        'An injected EIP-1193 wallet exposes the selected account and chain. DINO may prepare a bounded transaction request, but the wallet alone controls approval, signing, and broadcast.',
        '注入式 EIP-1193 钱包提供所选账户和网络信息。DINO 可以准备范围明确的交易请求，但只有钱包能够控制授权、签名和广播。'
      ),
      stack: [
        text('USER CLICK', '用户点击'),
        'EIP-1193',
        text('LOCAL SESSION', '本地会话'),
        text('WALLET REVIEW', '钱包审核'),
        text('NO KEY ACCESS', '无私钥访问')
      ]
    },
    {
      number: '03',
      tag: text('ROUTE', '交易路径'),
      title: text(
        'On-chain DEX - quoted and validated',
        '链上 DEX——提供报价并接受验证'
      ),
      body: text(
        'An approved direct pool returns one bounded quote under the fixed policy. DINO does not become a counterparty, signer, relay, broadcaster, or custodian.',
        '已配置允许的直连流动性池按照固定策略返回一项范围明确的报价。DINO 不会成为交易对手方、签名方、中继方、广播方或托管方。'
      ),
      stack: [
        text('ONE VENUE', '单一交易场所'),
        text('NEUTRAL POLICY', '中立策略'),
        text('FRESH QUOTE', '最新报价'),
        text('EXPLICIT CHOICE', '明确选择'),
        text('ZERO VALUE', '零原生代币转账')
      ]
    }
  ];
  return (
    <section id="architecture" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel
                text={text('ARCHITECTURE', '架构')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'The directory informs. The DEX quotes. The wallet decides.',
                  '目录提供信息，DEX 提供报价，钱包作出决定。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                {text(
                  'Three layers, one product. Public sources establish what can be shown, approved on-chain DEX pools provide liquidity, and the customer wallet retains final authority. DINO keeps those responsibilities separate.',
                  '三层架构，共同组成一个产品。公开来源决定哪些内容可以展示，已配置允许的链上 DEX 流动性池提供流动性，客户钱包保留最终决定权。DINO 将这些职责明确分开。'
                )}
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Layers */}
        <div className="space-y-0">
          {layers.map((layer, i) => (
            <FadeInOnScroll key={layer.number} delay={0.05 * i}>
              <div className="border-t border-[#333] py-10 lg:py-14">
                <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
                  <div>
                    <div className="font-mono text-xs text-[#666] tracking-[0.2em] mb-2">
                      {text('LAYER', '层级')} {layer.number} - {layer.tag}
                    </div>
                    <h3 className="text-lg md:text-xl font-bold text-white uppercase leading-tight">
                      {layer.title}
                    </h3>
                  </div>
                  <div>
                    <p className="text-sm md:text-base text-[#888] leading-relaxed mb-6 max-w-2xl">
                      {layer.body}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {layer.stack.map((s) => (
                        <span
                          key={s}
                          className="font-mono text-[10px] text-[#888] tracking-[0.15em] border border-[#222] px-3 py-1.5"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </FadeInOnScroll>
          ))}
        </div>

        {/* Footer thesis */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                {text('BOUNDARY', '启用边界')}
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                {text(
                  'Production providers, contracts, pools, routing policy, legal approval, and release evidence must all pass independent gates before this architecture can be activated for customers.',
                  '生产环境提供商、合约、流动性池、路由策略、法律审批和发布证据都必须分别通过相应门槛，此架构才能面向客户启用。'
                )}
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
