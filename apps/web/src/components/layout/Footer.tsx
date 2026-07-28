import React from 'react';
import { useI18n } from '../../i18n';

type Link = { label: string; labelZh: string; href: string };

const footerLinks: { title: string; titleZh: string; links: Link[] }[] = [
  {
    title: 'PRODUCT',
    titleZh: '产品',
    links: [
      { label: 'THESIS', labelZh: '产品理念', href: '#about' },
      { label: 'HOW IT WORKS', labelZh: '运作方式', href: '#how-it-works' },
      { label: 'ARCHITECTURE', labelZh: '架构', href: '#architecture' },
      { label: 'STOCK TOKENS', labelZh: '股票代币', href: '#hardware' },
      { label: 'COMPARISON', labelZh: '产品对比', href: '#comparison' }
    ]
  },
  {
    title: 'PRODUCT',
    titleZh: '产品',
    links: [
      { label: 'DASHBOARD', labelZh: '控制台', href: '/dashboard' },
      {
        label: 'STOCK TOKEN DIRECTORY',
        labelZh: '股票代币目录',
        href: '/dashboard/records'
      },
      {
        label: 'WALLET HOLDINGS',
        labelZh: '钱包持仓',
        href: '/dashboard/verify'
      },
      {
        label: 'ROUTE READINESS',
        labelZh: '交易路径就绪状态',
        href: '/dashboard/disputes'
      },
      {
        label: 'PUBLIC RECEIPTS',
        labelZh: '公开交易凭证',
        href: '/dashboard/audit'
      },
      {
        label: 'PRODUCT BOUNDARIES',
        labelZh: '产品边界',
        href: '#tokenomics'
      }
    ]
  },
  {
    title: 'DEVELOPERS',
    titleZh: '开发者',
    links: [
      { label: 'BOUNDED API', labelZh: '范围受控 API', href: '#x402' },
      {
        label: 'PUBLIC DATA STREAMS',
        labelZh: '公开数据流',
        href: '#streams'
      },
      { label: 'ROADMAP', labelZh: '路线图', href: '#roadmap' },
      { label: 'FAQ', labelZh: '常见问题', href: '#faq' },
      { label: 'DISCLOSURES', labelZh: '风险说明', href: '#faq' },
      {
        label: 'NETWORK STATUS',
        labelZh: '网络状态',
        href: '/dashboard/api'
      }
    ]
  },
  {
    title: 'BOUNDARIES',
    titleZh: '产品边界',
    links: [
      { label: 'NO CUSTODY', labelZh: '不托管资产', href: '#tokenomics' },
      {
        label: 'NO PRIVATE KEYS',
        labelZh: '不接收私钥',
        href: '#tokenomics'
      },
      {
        label: 'NO PROTOCOL FEE',
        labelZh: '不收取协议费',
        href: '#tokenomics'
      },
      {
        label: 'REQUIRED INTEGRATIONS',
        labelZh: '必需集成',
        href: '#partners'
      },
      {
        label: 'RESPONSIBILITY MAP',
        labelZh: '职责分工',
        href: '#team'
      }
    ]
  }
];

const DISCLAIMER =
  'DINO is non-custodial routing software. It does not issue or wrap Stock Tokens, hold customer funds or private keys, provide legal or investment advice, collect protocol fees, offer staking, or replace the responsibilities of token issuers, wallets, the DEX, or customers.';

export const Footer: React.FC = () => {
  const { text } = useI18n();
  return (
    <footer className="relative bg-black">
      {/* Links Grid */}
      <div className="border-t border-[#222] py-12 lg:py-16">
        <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8 lg:gap-12">
            {footerLinks.map((column, colIndex) => (
              <div key={colIndex}>
                <span className="font-mono text-[10px] text-[#666] tracking-[0.25em] mb-4 block">
                  [ {text(column.title, column.titleZh)} ]
                </span>
                <ul className="space-y-3">
                  {column.links.map((link) => {
                    const href = link.href;
                    const isExternal = href.startsWith('http');
                    return (
                      <li key={link.label}>
                        <a
                          href={href}
                          {...(isExternal
                            ? { target: '_blank', rel: 'noopener noreferrer' }
                            : {})}
                          className="text-xs font-medium tracking-ultra-wide text-white/60 hover:text-white transition-colors duration-200"
                        >
                          {text(link.label, link.labelZh)}
                        </a>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>

          {/* Disclaimer */}
          <div className="mt-12 pt-8 border-t border-[#222] max-w-4xl">
            <p className="text-[11px] leading-relaxed text-[#666]">
              <span className="font-mono text-[10px] tracking-[0.2em] text-[#888] uppercase mr-2">
                {text('Disclosure -', '风险说明 —')}
              </span>
              {text(
                DISCLAIMER,
                'DINO 是非托管路由软件。它不发行或封装股票代币，不持有客户资金或私钥，不提供法律或投资建议，不收取协议费，不提供质押服务，也不取代代币发行方、钱包、DEX 或客户各自应承担的责任。'
              )}
            </p>
          </div>
        </div>
      </div>

      {/* Copyright */}
      <div className="border-t border-[#222] py-6">
        <div className="max-w-[1400px] mx-auto px-6 lg:px-10 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-[10px] text-[#666] tracking-wide uppercase">
            {text(
              '© PROJECTDINO. ALL RIGHTS RESERVED.',
              '© PROJECTDINO。保留所有权利。'
            )}
          </p>
          <p className="text-[10px] text-[#666] tracking-wide uppercase">
            {text('NON-CUSTODIAL ROUTER', '非托管路由器')} ·{' '}
            <a
              href="/dashboard"
              className="text-white/60 underline underline-offset-2 hover:text-white transition-colors"
            >
              {text('LAUNCH DASHBOARD →', '打开控制台 →')}
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
};
