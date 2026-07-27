import React, { useState } from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { cn } from '@/lib/utils';

const faqs = [
  {
    q: 'What is a Stock Token?',
    a: 'A Stock Token is an on-chain token that tracks a share of a publicly traded company — a real-world equity brought on-chain. The tokens are issued on Robinhood Chain; DINO only helps you discover and route trades against them, and never issues, wraps, or backs them.'
  },
  {
    q: 'What does DINO do?',
    a: 'DINO connects an injected EVM wallet, reads an approved directory of Robinhood Stock Token contracts, validates an approved direct on-chain liquidity pool, and prepares bounded transaction requests for the user wallet.'
  },
  {
    q: 'Does DINO hold customer funds or private keys?',
    a: 'No. DINO never receives a private key, seed phrase, or customer funds. The customer wallet retains signing and broadcast authority, and the DEX executes against its existing pool liquidity.'
  },
  {
    q: 'Does a directory listing mean a token is tradeable?',
    a: 'No. Directory inclusion, economic qualification, and user eligibility are three separate decisions. Missing, stale, conflicting, unavailable, or unsupported evidence prevents transaction preparation.'
  },
  {
    q: 'How is a DEX route selected?',
    a: 'An approved direct on-chain liquidity pool returns one bounded quote. DINO validates the pool, liquidity, price impact, contracts, RPC agreement, and calldata. DINO is not the counterparty, signer, relay, or broadcaster.'
  },
  {
    q: 'Does DINO charge a protocol fee or offer staking?',
    a: 'No. DINO adds no protocol fee, wrapper, staking, fee-sharing, reward pool, or DINO-controlled asset lock. Network gas and venue-native costs remain external and are reviewed in the wallet.'
  },
  {
    q: 'Why are some actions unavailable?',
    a: 'Production capabilities are false by default. Exact token sources, DEX pools and router, RPC, release evidence, legal, privacy, security, testnet, audit, and activation approvals must pass their independent gates.'
  },
  {
    q: 'Is any of this legal or investment advice?',
    a: 'No. DINO is non-custodial routing software. Nothing on this site is legal, tax, accounting, or investment advice, and the interface does not determine whether a person may transact in a particular jurisdiction.'
  }
];

export const FAQSection: React.FC = () => {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <section id="faq" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <SectionLabel text="FAQ" />
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div>
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                What DINO does, what it never receives, and why every economic
                action fails closed.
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
                      className="w-full flex items-start justify-between gap-6 py-6 text-left group"
                    >
                      <div className="flex items-start gap-6 flex-1">
                        <span className="font-mono text-xs tracking-ultra-wide text-[#666] uppercase pt-1">
                          [ {String(index + 1).padStart(2, '0')} ]
                        </span>
                        <h3 className="text-base md:text-lg lg:text-xl font-bold uppercase text-white leading-tight group-hover:text-[#3388ff] transition-colors">
                          {item.q}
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
                        {item.a}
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
