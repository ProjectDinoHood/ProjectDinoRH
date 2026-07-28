import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

type Cell = { mark: '✓' | '✗' | '~'; note?: string; noteZh?: string };
type Row = {
  capability: string;
  capabilityZh: string;
  cells: [Cell, Cell, Cell, Cell];
};

const competitors = [
  ['DINO ROUTER', 'DINO 路由器'],
  ['CUSTODIAL APP', '托管式应用'],
  ['SINGLE DEX UI', '单一 DEX 界面'],
  ['BLOCK EXPLORER', '区块浏览器']
];

const rows: Row[] = [
  {
    capability: 'Approved public token directory',
    capabilityZh: '允许列表中的公开代币目录',
    cells: [
      { mark: '✓', note: 'VALIDATED', noteZh: '已验证' },
      { mark: '~' },
      { mark: '~' },
      { mark: '~' }
    ]
  },
  {
    capability: 'Validated quote under a fixed policy',
    capabilityZh: '按固定策略验证的报价',
    cells: [
      { mark: '✓', note: 'POLICY', noteZh: '策略验证' },
      { mark: '~' },
      { mark: '✗' },
      { mark: '✗' }
    ]
  },
  {
    capability: 'User wallet signs and broadcasts',
    capabilityZh: '用户钱包签名并广播',
    cells: [{ mark: '✓' }, { mark: '✗' }, { mark: '✓' }, { mark: '✗' }]
  },
  {
    capability: 'No custody of assets',
    capabilityZh: '不托管资产',
    cells: [
      { mark: '✓', note: 'BY DESIGN', noteZh: '产品设计如此' },
      { mark: '✗' },
      { mark: '✓' },
      { mark: '✓' }
    ]
  },
  {
    capability: 'No private key access',
    capabilityZh: '无私钥访问权限',
    cells: [
      { mark: '✓', note: 'BY DESIGN', noteZh: '产品设计如此' },
      { mark: '~' },
      { mark: '✓' },
      { mark: '✓' }
    ]
  },
  {
    capability: 'Read-only holdings evidence',
    capabilityZh: '只读持仓证据',
    cells: [{ mark: '✓' }, { mark: '~' }, { mark: '~' }, { mark: '✓' }]
  },
  {
    capability: 'No added protocol fee',
    capabilityZh: '不额外收取协议费',
    cells: [
      { mark: '✓', note: 'NONE', noteZh: '无' },
      { mark: '✗' },
      { mark: '~' },
      { mark: '✓' }
    ]
  }
];

const markStyle = (m: Cell['mark']) =>
  m === '✓' ? 'text-white' : m === '~' ? 'text-[#888]' : 'text-[#444]';

export const ComparisonSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="comparison" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <div>
              <SectionLabel
                text={text('COMPETITIVE LANDSCAPE', '产品对比')}
                className="mb-4"
              />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                {text(
                  'A router can be useful without becoming a custodian.',
                  '路由器无需成为托管方，也能发挥实际作用。'
                )}
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                {text(
                  'DINO combines an approved Stock Token directory, one bounded quote validated under a fixed venue policy, and wallet-owned execution. It keeps the final signature, broadcast, funds, and private keys outside the product boundary.',
                  'DINO 将允许列表中的股票代币目录、按照固定交易场所策略验证的范围明确的报价，以及由钱包控制的交易执行整合在一起。最终签名、交易广播、资金和私钥均不进入产品控制范围。'
                )}
              </p>
            </div>
          </FadeInOnScroll>
        </div>

        {/* Table */}
        <FadeInOnScroll delay={0.1}>
          <div
            aria-label={text(
              'Non-custodial product comparison',
              '非托管产品对比'
            )}
            className="border border-[#333] overflow-x-auto"
            role="region"
            tabIndex={0}
          >
            <div className="min-w-[720px]">
              {/* Header row */}
              <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] border-b border-[#333] bg-[#0a0a0a]">
                <div className="p-4 lg:p-5 font-mono text-[11px] text-[#666] tracking-[0.2em] uppercase">
                  {text('CAPABILITY', '功能')}
                </div>
                {competitors.map(([en, zh], i) => (
                  <div
                    key={en}
                    className={cn(
                      'p-4 lg:p-5 font-mono text-[11px] tracking-[0.2em] uppercase text-center border-l border-[#222]',
                      i === 0 ? 'text-[#3388ff]' : 'text-[#666]'
                    )}
                  >
                    {text(en, zh)}
                  </div>
                ))}
              </div>

              {/* Body rows */}
              {rows.map((row, ri) => (
                <div
                  key={row.capability}
                  className={cn(
                    'group relative grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] overflow-hidden hover-outline',
                    ri !== rows.length - 1 && 'border-b border-[#222]'
                  )}
                >
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform [transition-duration:1100ms] ease-out"
                    style={{
                      background:
                        'linear-gradient(120deg, transparent 30%, rgba(255,255,255,0.18) 50%, transparent 70%)'
                    }}
                  />
                  <div className="relative p-4 lg:p-5 text-sm text-white">
                    {text(row.capability, row.capabilityZh)}
                  </div>
                  {row.cells.map((cell, ci) => (
                    <div
                      key={ci}
                      className="relative p-4 lg:p-5 border-l border-[#222] flex flex-col items-center justify-center gap-1"
                    >
                      <span
                        className={cn(
                          'text-lg leading-none',
                          markStyle(cell.mark)
                        )}
                      >
                        {cell.mark}
                      </span>
                      {cell.note && (
                        <span className="font-mono text-[9px] text-[#3388ff] tracking-[0.15em]">
                          {text(cell.note, cell.noteZh ?? cell.note)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </FadeInOnScroll>

        {/* Legend */}
        <FadeInOnScroll delay={0.15}>
          <div className="mt-6 flex flex-wrap gap-6 font-mono text-[10px] text-[#666] tracking-[0.15em] uppercase">
            <span>
              <span className="text-white">✓</span> {text('Native', '原生支持')}
            </span>
            <span>
              <span className="text-[#888]">~</span>{' '}
              {text('Partial', '部分支持')}
            </span>
            <span>
              <span className="text-[#444]">✗</span>{' '}
              {text('Not supported', '不支持')}
            </span>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
