import React, { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, Copy, Menu, Wallet, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useMetaMask, shortAddr, type WalletId } from '../../hooks/useMetaMask';
import { WalletModal } from '../shared/WalletModal';
import { walletGlyph } from '../shared/WalletBrandIcons';
import { LanguageToggle } from '../shared/LanguageToggle';
import { useI18n } from '../../i18n';

const contractAddress = '0x9007703f8ec6Eb698A12B94833B45a0cF9369490';
const dexscreenerUrl =
  'https://dexscreener.com/robinhood/0x68deef87191404ca5bdab2cf320ab4e3f5f5536a';

/**
 * Apple-style glassmorphic pill nav.
 * Floats over every section (including hero) with saturated backdrop blur,
 * inner sheen highlight, and soft shadow. Always fully visible.
 */
export const Navbar: React.FC = () => {
  const { text } = useI18n();
  const navLinks = [
    { label: text('Thesis', '项目理念'), href: '#about' },
    { label: text('How it works', '运作方式'), href: '#how-it-works' },
    { label: text('Architecture', '系统架构'), href: '#architecture' },
    { label: text('Stock Tokens', '股票代币'), href: '#hardware' },
    { label: text('Boundaries', '产品边界'), href: '#tokenomics' },
    { label: text('Eligibility', '交易资格'), href: '#tournaments' },
    { label: 'API', href: '#x402' },
    { label: text('Roadmap', '路线图'), href: '#roadmap' },
    { label: text('FAQ', '常见问题'), href: '#faq' }
  ];
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [walletModalOpen, setWalletModalOpen] = useState(false);
  const [contractCopied, setContractCopied] = useState(false);
  const copiedResetTimer = useRef<number>();
  const { address, walletId, connecting, connect, disconnect } = useMetaMask();

  const handleSelectWallet = (id: WalletId) => {
    void connect(id).then((result) => {
      if (result) setWalletModalOpen(false);
    });
  };

  const ConnectedGlyph = walletId ? walletGlyph[walletId] : null;
  // Track whether the nav is currently over a dark section (hero video, footer, etc.)
  // vs. an off-white section. Text color flips accordingly. Dashboard pill stays white.
  const [onDark, setOnDark] = useState(true);

  useEffect(() => {
    const probeY = 44; // approx vertical center of the pill (top-4 + h-14/2)
    const probeX = () => window.innerWidth / 2;
    const measure = () => {
      // Look under the pill by temporarily ignoring it via elementsFromPoint.
      const stack = document.elementsFromPoint(probeX(), probeY);
      const underneath = stack.find(
        (el) => !el.closest('header[data-nav-root]')
      ) as HTMLElement | undefined;
      if (!underneath) return;
      // Walk up until we hit a section-like ancestor with a background.
      let node: HTMLElement | null = underneath;
      while (node && node !== document.body) {
        const bg = getComputedStyle(node).backgroundColor;
        const m = bg.match(/rgba?\(([^)]+)\)/);
        if (m) {
          const parts = m[1].split(',').map((p) => parseFloat(p.trim()));
          const [r, g, b, a = 1] = parts;
          if (a > 0.05) {
            // Perceived luminance
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            setOnDark(lum < 0.55);
            return;
          }
        }
        node = node.parentElement;
      }
      setOnDark(true);
    };
    measure();
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(copiedResetTimer.current);
    },
    []
  );

  const copyContractAddress = () => {
    if (!navigator.clipboard) return;

    void navigator.clipboard
      .writeText(contractAddress)
      .then(() => {
        setContractCopied(true);
        window.clearTimeout(copiedResetTimer.current);
        copiedResetTimer.current = window.setTimeout(
          () => setContractCopied(false),
          2000
        );
      })
      .catch(() => undefined);
  };

  const pillStyle: React.CSSProperties = {
    background:
      'linear-gradient(180deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.06) 100%)',
    backdropFilter: 'blur(28px) saturate(180%)',
    WebkitBackdropFilter: 'blur(28px) saturate(180%)',
    boxShadow:
      '0 1px 0 rgba(255,255,255,0.22) inset, 0 -1px 0 rgba(255,255,255,0.05) inset, 0 20px 50px -20px rgba(0,0,0,0.75), 0 8px 24px -12px rgba(0,0,0,0.55)'
  };

  const inkColor = onDark ? '#ffffff' : '#0a0a0a';
  const inkMuted = onDark ? 'rgba(255,255,255,0.85)' : 'rgba(10,10,10,0.72)';
  const dividerColor = onDark
    ? 'rgba(255,255,255,0.18)'
    : 'rgba(10,10,10,0.15)';
  const hoverBgColor = onDark
    ? 'rgba(255,255,255,0.10)'
    : 'rgba(10,10,10,0.06)';

  return (
    <>
      <header
        data-nav-root
        className="on-dark fixed top-4 left-0 right-0 z-50 pointer-events-none"
      >
        <div className="max-w-[1400px] mx-auto flex flex-col items-center justify-center px-4 sm:px-6 lg:px-8">
          <nav
            style={pillStyle}
            className="pointer-events-auto relative flex items-center gap-2 rounded-full border border-white/15 pl-2 pr-2 h-14 w-full max-w-[1180px] overflow-hidden"
          >
            {/* Top sheen */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 top-0 h-1/2 opacity-60"
              style={{
                background:
                  'radial-gradient(120% 100% at 50% 0%, rgba(255,255,255,0.28) 0%, transparent 60%)'
              }}
            />

            {/* Logo */}
            <Link
              to="/"
              style={{ color: inkColor }}
              className="relative flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full pl-3 pr-3 text-[13px] font-bold tracking-[0.14em] transition"
            >
              <img
                src="/images/dino-logo.png"
                alt="ProjectDino"
                className="h-6 w-6 object-contain"
              />
              <span className="hidden sm:inline">PROJECTDINO</span>
            </Link>

            <div
              className="mx-0.5 hidden h-6 w-px xl:block"
              style={{ background: dividerColor }}
            />

            {/* Desktop links */}
            <div className="hidden min-w-0 flex-1 items-center justify-center gap-0 xl:flex">
              {navLinks.map((link) => (
                <a
                  key={link.label}
                  href={link.href}
                  style={{ color: inkMuted }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.background = hoverBgColor;
                    e.currentTarget.style.color = inkColor;
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.background = 'transparent';
                    e.currentTarget.style.color = inkMuted;
                  }}
                  className="relative shrink-0 whitespace-nowrap rounded-full px-2 py-1.5 text-[11px] font-medium tracking-[0.05em] transition-colors 2xl:px-3 2xl:text-[12px] 2xl:tracking-[0.08em]"
                >
                  {link.label}
                </a>
              ))}
            </div>

            <div
              className="mx-0.5 hidden h-6 w-px xl:block"
              style={{ background: dividerColor }}
            />

            {/* Wallet connect */}
            <button
              type="button"
              onClick={() =>
                address ? disconnect() : setWalletModalOpen(true)
              }
              disabled={connecting}
              title={
                address
                  ? text(
                      `${shortAddr(address)} — click to disconnect`,
                      `${shortAddr(address)} — 点击断开连接`
                    )
                  : text('Connect wallet', '连接钱包')
              }
              aria-label={
                address
                  ? text('Wallet connected', '钱包已连接')
                  : text('Connect wallet', '连接钱包')
              }
              style={{
                color: '#0a0a0a',
                background:
                  'linear-gradient(135deg, #ffffff 0%, #eaffb0 45%, #ccff00 100%)'
              }}
              className="hidden h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-3 text-[11px] font-bold tracking-[0.1em] shadow-[0_6px_20px_-8px_rgba(204,255,0,0.55)] transition-[filter,transform] duration-200 hover:brightness-[1.04] active:scale-[0.98] disabled:opacity-60 xl:inline-flex 2xl:px-3.5 2xl:tracking-[0.12em]"
            >
              {address && ConnectedGlyph ? (
                <ConnectedGlyph className="h-4 w-4 rounded-[4px]" />
              ) : (
                <Wallet className="h-4 w-4" />
              )}
              {address ? (
                <span>{shortAddr(address)}</span>
              ) : (
                <span>
                  {connecting
                    ? text('CONNECTING…', '正在连接…')
                    : text('CONNECT', '连接钱包')}
                </span>
              )}
            </button>

            <LanguageToggle
              className="hidden xl:inline-flex"
              inverted={onDark}
            />

            {/* CTA - dashboard pill stays black w/ white text always */}
            <Link
              to="/dashboard"
              style={{ backgroundColor: '#0a0a0a', color: '#ffffff' }}
              className="hidden h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[11px] font-bold uppercase tracking-[0.12em] shadow-[0_6px_20px_-8px_rgba(0,0,0,0.6)] transition-colors hover:bg-black xl:inline-flex 2xl:px-4 2xl:tracking-[0.15em]"
            >
              <span style={{ color: '#ffffff' }}>
                {text('Dashboard', '控制台')}
              </span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>

            {/* Mobile */}
            <div className="ml-auto flex items-center gap-1 xl:hidden">
              <button
                type="button"
                onClick={() =>
                  address ? disconnect() : setWalletModalOpen(true)
                }
                disabled={connecting}
                style={{
                  color: '#0a0a0a',
                  background:
                    'linear-gradient(135deg, #ffffff 0%, #eaffb0 45%, #ccff00 100%)'
                }}
                className="relative w-9 h-9 rounded-full flex items-center justify-center transition hover:brightness-[1.04] active:scale-[0.98] disabled:opacity-60 shadow-[0_6px_18px_-8px_rgba(204,255,0,0.55)]"
                aria-label={
                  address
                    ? text('Wallet connected', '钱包已连接')
                    : text('Connect wallet', '连接钱包')
                }
              >
                {address && ConnectedGlyph ? (
                  <ConnectedGlyph className="h-5 w-5 rounded-[6px]" />
                ) : (
                  <Wallet className="h-5 w-5" />
                )}
              </button>
              <LanguageToggle compact inverted={onDark} />
              <Link
                aria-label={text('Dashboard', '控制台')}
                to="/dashboard"
                style={{ backgroundColor: '#0a0a0a', color: '#ffffff' }}
                className="inline-flex h-9 items-center gap-1 rounded-full px-2.5 text-[10px] font-bold uppercase tracking-[0.15em] min-[400px]:px-3"
              >
                <span
                  className="hidden min-[400px]:inline"
                  style={{ color: '#ffffff' }}
                >
                  {text('Dashboard', '控制台')}
                </span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
              <button
                style={{ color: inkColor }}
                className="w-10 h-10 rounded-full flex items-center justify-center transition"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={text('Toggle menu', '打开或关闭菜单')}
              >
                {mobileMenuOpen ? (
                  <X className="h-5 w-5" />
                ) : (
                  <Menu className="h-5 w-5" />
                )}
              </button>
            </div>
          </nav>
          <a
            aria-label={text(
              'Copy DINO contract address and open Dexscreener',
              '复制 DINO 合约地址并打开 Dexscreener'
            )}
            className="pointer-events-auto mt-2 inline-flex max-w-full items-center gap-2 overflow-hidden rounded-lg border border-black/30 px-3 py-2 font-mono text-[10px] font-bold tracking-[0.12em] shadow-[0_10px_28px_-16px_rgba(0,0,0,0.95)] transition hover:brightness-110"
            href={dexscreenerUrl}
            onClick={copyContractAddress}
            rel="noreferrer"
            style={{ backgroundColor: '#ccff00', color: '#0a0a0a' }}
            target="_blank"
          >
            {contractCopied ? (
              <Check className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>
              {contractCopied
                ? text('Copied', '已复制')
                : text('CA', '合约地址')}
            </span>
            <span className="hidden sm:inline">{contractAddress}</span>
            <span className="sm:hidden">0x9007…9490</span>
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
          </a>
        </div>
      </header>

      {/* Mobile Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 bg-black/80 px-6 pt-28 backdrop-blur-xl xl:hidden">
          <div className="flex flex-col gap-2">
            {navLinks.map((link) => (
              <a
                key={link.label}
                href={link.href}
                onClick={() => setMobileMenuOpen(false)}
                className="text-lg font-medium tracking-wide text-white/85 hover:text-white transition-colors py-3 border-b border-white/10"
              >
                {link.label}
              </a>
            ))}
            <Link
              to="/dashboard"
              onClick={() => setMobileMenuOpen(false)}
              className="mt-4 inline-flex items-center justify-center h-12 rounded-full bg-white text-[#0a0a0a] text-sm font-bold tracking-[0.15em] uppercase"
            >
              {text('Launch dashboard →', '打开控制台 →')}
            </Link>
          </div>
        </div>
      )}

      <WalletModal
        open={walletModalOpen}
        connecting={connecting}
        activeId={walletId}
        onClose={() => setWalletModalOpen(false)}
        onSelect={handleSelectWallet}
      />
    </>
  );
};
