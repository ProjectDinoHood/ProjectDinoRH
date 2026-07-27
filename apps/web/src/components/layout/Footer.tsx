import React from 'react';

type Link = { label: string; href: string };

const footerLinks: { title: string; links: Link[] }[] = [
  {
    title: 'PRODUCT',
    links: [
      { label: 'THESIS', href: '#about' },
      { label: 'HOW IT WORKS', href: '#how-it-works' },
      { label: 'ARCHITECTURE', href: '#architecture' },
      { label: 'STOCK TOKENS', href: '#hardware' },
      { label: 'COMPARISON', href: '#comparison' }
    ]
  },
  {
    title: 'PRODUCT',
    links: [
      { label: 'DASHBOARD', href: '/dashboard' },
      { label: 'STOCK TOKEN DIRECTORY', href: '/dashboard/records' },
      { label: 'WALLET HOLDINGS', href: '/dashboard/verify' },
      { label: 'ROUTE READINESS', href: '/dashboard/disputes' },
      { label: 'PUBLIC RECEIPTS', href: '/dashboard/audit' },
      { label: 'PRODUCT BOUNDARIES', href: '#tokenomics' }
    ]
  },
  {
    title: 'DEVELOPERS',
    links: [
      { label: 'BOUNDED API', href: '#x402' },
      { label: 'PUBLIC DATA STREAMS', href: '#streams' },
      { label: 'ROADMAP', href: '#roadmap' },
      { label: 'FAQ', href: '#faq' },
      { label: 'DISCLOSURES', href: '#faq' },
      { label: 'NETWORK STATUS', href: '/dashboard/api' }
    ]
  },
  {
    title: 'BOUNDARIES',
    links: [
      { label: 'NO CUSTODY', href: '#tokenomics' },
      { label: 'NO PRIVATE KEYS', href: '#tokenomics' },
      { label: 'NO PROTOCOL FEE', href: '#tokenomics' },
      { label: 'REQUIRED INTEGRATIONS', href: '#partners' },
      { label: 'RESPONSIBILITY MAP', href: '#team' }
    ]
  }
];

const DISCLAIMER =
  'DINO is non-custodial routing software. It does not issue or wrap Stock Tokens, hold customer funds or private keys, provide legal or investment advice, collect protocol fees, offer staking, or replace the responsibilities of token issuers, wallets, the DEX, or customers.';

export const Footer: React.FC = () => {
  return (
    <footer className="relative bg-black">
      {/* Links Grid */}
      <div className="border-t border-[#222] py-12 lg:py-16">
        <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-8 lg:gap-12">
            {footerLinks.map((column, colIndex) => (
              <div key={colIndex}>
                <span className="font-mono text-[10px] text-[#666] tracking-[0.25em] mb-4 block">
                  [ {column.title} ]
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
                          {link.label}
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
                Disclosure -
              </span>
              {DISCLAIMER}
            </p>
          </div>
        </div>
      </div>

      {/* Copyright */}
      <div className="border-t border-[#222] py-6">
        <div className="max-w-[1400px] mx-auto px-6 lg:px-10 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-[10px] text-[#666] tracking-wide uppercase">
            © PROJECTDINO. ALL RIGHTS RESERVED.
          </p>
          <p className="text-[10px] text-[#666] tracking-wide uppercase">
            NON-CUSTODIAL ROUTER ·{' '}
            <a
              href="/dashboard"
              className="text-white/60 underline underline-offset-2 hover:text-white transition-colors"
            >
              LAUNCH DASHBOARD →
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
};
