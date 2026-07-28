import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { useI18n } from '@/i18n';

type Tier = {
  label: string;
  unit: string;
  unitZh: string;
  price: string;
  priceZh: string;
  meta: string;
  metaZh: string;
  body: string;
  bodyZh: string;
};

const tiers: Tier[] = [
  {
    label: 'GET /DIRECTORY/ASSETS',
    unit: '/ LIST',
    unitZh: '/ 列表',
    price: 'PUBLIC',
    priceZh: '公开',
    meta: 'VALIDATED · PAGINATED',
    metaZh: '已验证 · 分页返回',
    body: 'Lists approved contract observations with explicit verified, incomplete, conflicting, stale, unavailable, and unsupported states.',
    bodyZh:
      '列出允许列表中的合约观测记录，并明确标注已验证、不完整、存在冲突、已过期、不可用和不受支持等状态。'
  },
  {
    label: 'POST /DIRECTORY/HOLDINGS',
    unit: '/ READ',
    unitZh: '/ 读取',
    price: 'PUBLIC',
    priceZh: '公开',
    meta: 'ADDRESS · REFERENCE BLOCK',
    metaZh: '地址 · 参考区块',
    body: 'Reads bounded supported-token balances for one public address at the exact directory reference block. It creates no ownership or eligibility claim.',
    bodyZh:
      '在目录指定的准确参考区块读取某一公开地址的受支持代币余额。该结果不构成所有权或交易资格声明。'
  },
  {
    label: 'GET /RECEIPTS/:HASH',
    unit: '/ READ',
    unitZh: '/ 读取',
    price: 'PUBLIC',
    priceZh: '公开',
    meta: 'SOURCE-LABELLED · BOUNDED',
    metaZh: '标明来源 · 范围明确',
    body: 'Returns validated finality, exact deltas, policy reference, and official-record comparison for one transaction hash.',
    bodyZh:
      '针对一个交易哈希返回经过验证的最终确认状态、精确余额变化、策略引用和官方记录比对。'
  },
  {
    label: 'POST /ACTIONS/PREFLIGHT',
    unit: '/ CHECK',
    unitZh: '/ 检查',
    price: 'SESSION',
    priceZh: '会话',
    meta: 'GATED · FAIL-CLOSED',
    metaZh: '受门槛控制 · 异常时默认拒绝',
    body: 'Checks public action readiness without quoting, planning, signing, or sending. Availability is determined by the protected session and current release gates.',
    bodyZh:
      '检查公开操作是否就绪，但不进行报价、交易规划、签名或发送。可用性由受保护会话和当前发布门槛共同决定。'
  }
];

export const X402PricingSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="x402" className="relative py-24 lg:py-32 bg-black">
      <span id="api-pricing" className="absolute -top-24" />
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel
                text={text('BOUNDED API', '范围受控 API')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'Validated endpoints. No paid API, protocol fee, or signing service.',
                  '经过验证的端点。不设付费 API、协议费或签名服务。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2 space-y-4">
              <p className="text-[#888] text-sm leading-relaxed">
                {text(
                  'Public reads are strict and source-labelled. Protected checks require a bounded session. Transaction preparation is never a generic call or signing endpoint, and availability always fails closed against current release evidence.',
                  '公开读取遵循严格规则并标明来源。受保护的检查需要使用范围受控的会话。交易准备绝不是通用调用或签名端点；系统始终根据当前发布证据判断可用性，并在异常时默认拒绝操作。'
                )}
              </p>
              <div className="flex flex-wrap gap-2">
                {[
                  ['SCHEMA VALIDATED', '数据结构已验证'],
                  ['NO API KEYS', '无需 API 密钥'],
                  ['NO PROTOCOL FEE', '无协议费'],
                  ['NO SIGNER', '无签名服务']
                ].map(([en, zh]) => (
                  <span
                    key={en}
                    className="font-mono text-[10px] text-[#888] tracking-[0.15em] border border-[#222] px-3 py-1.5"
                  >
                    {text(en, zh)}
                  </span>
                ))}
              </div>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Pricing grid */}
        <div className="border-t border-[#333]">
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-0 lg:divide-x lg:divide-[#222]">
            {tiers.map((tier, i) => (
              <FadeInOnScroll key={tier.label} delay={0.08 * i}>
                <div className="relative group p-6 lg:p-8 border-b lg:border-b-0 border-[#222] h-full overflow-hidden hover-outline">
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(10,10,10,0.10) 50%, transparent 70%)'
                    }}
                  />
                  <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />
                  <div className="font-mono text-[11px] text-[#666] tracking-[0.2em] mb-6">
                    {tier.label}
                    <span className="text-[#444]">
                      {' '}
                      {text(tier.unit, tier.unitZh)}
                    </span>
                  </div>
                  <div className="text-3xl md:text-4xl font-bold text-white leading-none mb-2">
                    {text(tier.price, tier.priceZh)}
                  </div>
                  <p className="font-mono text-[10px] text-[#3388ff] tracking-[0.15em] uppercase mb-5">
                    {text(tier.meta, tier.metaZh)}
                  </p>
                  <p className="text-xs text-[#888] leading-relaxed">
                    {text(tier.body, tier.bodyZh)}
                  </p>
                </div>
              </FadeInOnScroll>
            ))}
          </div>
        </div>

        {/* Footer note */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                {text('DISCLOSURE', '说明')}
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                {text(
                  'Network gas and venue-native costs are external. DINO adds no protocol fee and never receives funds, private keys, arbitrary calldata, or transaction-signing authority.',
                  '网络 Gas 费和交易场所自身费用均由外部产生。DINO 不收取协议费，也绝不会接收资金、私钥、任意调用数据或交易签名权限。'
                )}
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
