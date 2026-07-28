import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  LayoutGrid,
  Database,
  ShieldCheck,
  Settings,
  Wallet,
  ArrowLeft,
  Menu,
  X,
  Compass,
  FileClock,
  Sun,
  Moon,
  BrainCircuit,
  Droplets,
  GitCompareArrows
} from 'lucide-react';
import { GlyphGrid } from '../shared/GlyphGrid';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '../ui/dialog';
import { shortAddress, useWallet } from '../../wallet-context.js';
import { cn } from '../../lib/utils';
import { LanguageToggle } from '../shared/LanguageToggle';
import { useI18n } from '../../i18n';

interface ShellProps {
  children: React.ReactNode;
  title?: string;
  eyebrow?: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export const DashboardShell: React.FC<ShellProps> = ({
  children,
  title = 'Overview',
  eyebrow,
  subtitle,
  actions
}) => {
  const { text } = useI18n();
  const navItems = [
    { to: '/dashboard', label: text('Overview', '概览'), Icon: LayoutGrid },
    {
      to: '/dashboard/disputes',
      label: text('Stock Tokens', '股票代币'),
      Icon: Database
    },
    {
      to: '/dashboard/explorer',
      label: text('Asset Details', '资产详情'),
      Icon: Compass
    },
    {
      to: '/dashboard/compare',
      label: text('Compare', '对比'),
      Icon: GitCompareArrows
    },
    {
      to: '/dashboard/verify',
      label: text('Portfolio', '投资组合'),
      Icon: ShieldCheck
    },
    {
      to: '/dashboard/audit',
      label: text('Receipts', '交易凭证'),
      Icon: FileClock
    },
    {
      to: '/dashboard/intelligence',
      label: 'DINO Intelligence',
      Icon: BrainCircuit
    },
    {
      to: '/dashboard/pools',
      label: text('Pool Market Desk', '流动性池市场'),
      Icon: Droplets
    },
    {
      to: '/dashboard/settings',
      label: text('Settings', '设置'),
      Icon: Settings
    }
  ];
  const [walletOpen, setWalletOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      if (typeof localStorage === 'undefined') return 'dark';
      return localStorage.getItem('projectdino:dash-theme') === 'light'
        ? 'light'
        : 'dark';
    } catch {
      return 'dark';
    }
  });
  useEffect(() => {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem('projectdino:dash-theme', theme);
    } catch {
      // Storage blocked (private mode, blocked cookies); theme stays session-only.
    }
  }, [theme]);
  const toggleTheme = () =>
    setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  const mobileNavTriggerRef = useRef<HTMLButtonElement>(null);
  const mobileNavDialogRef = useRef<HTMLElement>(null);
  const mobileNavCloseRef = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const location = useLocation();
  const wallet = useWallet();

  const handleConnect = async () => {
    if (wallet.address) {
      wallet.disconnect();
      toast.success(text('Wallet disconnected', '钱包已断开连接'));
      return;
    }
    setWalletOpen(true);
    await wallet.connect();
  };

  const copyWalletAddress = async () => {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      toast.success(text('Address copied', '地址已复制'));
    } catch {
      toast.error(text('Address could not be copied', '无法复制地址'));
    }
  };

  const isActive = (to: string) =>
    to === '/dashboard'
      ? location.pathname === to
      : location.pathname.startsWith(to);

  const closeMobileNavigation = useCallback(() => {
    setMobileNavOpen(false);
  }, []);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const trigger = mobileNavTriggerRef.current;
    const focusFrame = window.requestAnimationFrame(() => {
      mobileNavCloseRef.current?.focus();
    });
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeMobileNavigation();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = mobileNavDialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((element) => !element.hasAttribute('hidden'));
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !dialog.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', handleKeyDown);
      if (trigger?.isConnected) trigger.focus();
    };
  }, [closeMobileNavigation, mobileNavOpen]);

  return (
    <div
      data-dash-theme={theme}
      className={cn(
        'dash-scope min-h-screen w-full text-[var(--dash-text)] flex relative bg-[var(--dash-surface)]',
        theme === 'dark' && 'on-dark'
      )}
    >
      {/* Site-wide glyph grid backdrop */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <GlyphGrid
          className="w-full h-full"
          opacity={theme === 'dark' ? 0.35 : 0.2}
          colBg={theme === 'dark' ? '#0b0b0f' : '#eeece5'}
          colGlyph={theme === 'dark' ? '#c2f531' : '#9bbf00'}
          brightness={theme === 'dark' ? 0.9 : 1}
        />
        {/* Soft vignette so text stays legible over the shader */}
        <div
          className="absolute inset-0"
          style={{
            background:
              theme === 'dark'
                ? 'radial-gradient(120% 80% at 50% 0%, rgba(8,8,10,0) 0%, rgba(8,8,10,0.55) 55%, rgba(8,8,10,0.85) 100%)'
                : 'radial-gradient(120% 80% at 50% 0%, rgba(238,236,229,0) 0%, rgba(238,236,229,0.45) 55%, rgba(238,236,229,0.82) 100%)'
          }}
        />
      </div>

      {/* Left rail (desktop) - glassmorphic */}
      <aside className="hidden md:flex flex-col justify-between fixed left-3 top-3 bottom-3 w-[76px] z-30 py-4 rounded-2xl border border-[var(--dash-border)] overflow-hidden bg-[var(--dash-panel)] backdrop-blur-md">
        <div className="flex flex-col items-center gap-4">
          <Link
            to="/"
            aria-label={text('Home', '首页')}
            className="relative w-12 h-12 flex items-center justify-center group"
          >
            <img
              src="/images/dino-logo.png"
              alt="ProjectDino"
              className="w-12 h-12 object-contain transition-transform group-hover:scale-110"
            />
          </Link>
          <div className="w-8 h-px bg-[var(--dash-border)]" />
          {navItems.map(({ to, label, Icon }) => {
            const active = isActive(to);
            return (
              <NavLink
                key={to}
                to={to}
                title={label}
                className={cn(
                  'relative w-11 h-11 flex items-center justify-center rounded-lg border transition-colors',
                  active
                    ? 'bg-[var(--dash-accent-bg)] text-[var(--dash-accent)] border-[var(--dash-accent-border)]'
                    : 'border-transparent text-[var(--dash-t2)] hover:text-white hover:bg-[var(--dash-hover)]'
                )}
              >
                <Icon className="h-4 w-4" />
              </NavLink>
            );
          })}
        </div>
        <div className="flex flex-col items-center gap-3 relative">
          <div className="w-8 h-px bg-[var(--dash-border)]" />
          <Link
            to="/"
            title={text('Back to site', '返回网站')}
            className="w-11 h-11 flex items-center justify-center rounded-xl border border-[var(--dash-border)] text-white/60 hover:border-white/40 hover:text-white transition"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
        </div>
      </aside>

      {/* Mobile nav sheet */}
      <AnimatePresence>
        {mobileNavOpen && (
          <motion.div
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0 }}
            transition={reduceMotion ? { duration: 0 } : undefined}
            className="md:hidden fixed inset-0 z-40 bg-[#0a0a0a]/50 backdrop-blur-sm"
            onClick={closeMobileNavigation}
          >
            <motion.aside
              aria-label={text('Dashboard navigation', '控制台导航')}
              aria-modal="true"
              initial={reduceMotion ? false : { x: -320 }}
              animate={{ x: 0 }}
              exit={reduceMotion ? undefined : { x: -320 }}
              transition={
                reduceMotion
                  ? { duration: 0 }
                  : { type: 'spring', damping: 24, stiffness: 220 }
              }
              id="dashboard-mobile-navigation"
              ref={mobileNavDialogRef}
              role="dialog"
              tabIndex={-1}
              className="absolute left-0 top-0 bottom-0 w-[280px] bg-[#0b0b0f]/90 backdrop-blur-2xl border-r border-[var(--dash-border)] p-6 flex flex-col gap-3 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <img
                    src="/images/dino-logo.png"
                    alt=""
                    className="w-10 h-10"
                  />
                  <span className="font-bold tracking-widest text-sm">
                    PROJECTDINO
                  </span>
                </div>
                <button
                  onClick={closeMobileNavigation}
                  ref={mobileNavCloseRef}
                  className="w-9 h-9 border border-[var(--dash-border)] flex items-center justify-center rounded-full text-white"
                  aria-label={text('Close menu', '关闭菜单')}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {navItems.map(({ to, label, Icon }) => {
                const active = isActive(to);
                return (
                  <NavLink
                    key={to}
                    to={to}
                    onClick={closeMobileNavigation}
                    className={cn(
                      'flex items-center gap-3 px-4 py-3 rounded-xl border text-sm font-bold uppercase tracking-widest transition',
                      active
                        ? 'bg-white text-[#0a0a0a] border-white'
                        : 'border-[var(--dash-border)] text-white/80 hover:border-white/40 hover:bg-white/5'
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </NavLink>
                );
              })}
              <Link
                to="/"
                onClick={closeMobileNavigation}
                className="mt-auto flex items-center gap-2 text-xs uppercase tracking-widest text-white/60 hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" />{' '}
                {text('Back to site', '返回网站')}
              </Link>
            </motion.aside>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Content column */}
      <div className="flex-1 md:ml-[92px] relative z-10 min-w-0">
        {/* Top bar */}
        <header className="sticky top-3 z-20 mx-3 md:mx-4 mt-3 rounded-xl border border-[var(--dash-border)] overflow-hidden bg-[var(--dash-panel)] backdrop-blur-md">
          <div className="flex items-center gap-2 sm:gap-3 px-4 sm:px-5 lg:px-6 h-16 relative">
            <button
              onClick={() => setMobileNavOpen(true)}
              ref={mobileNavTriggerRef}
              className="md:hidden w-10 h-10 border border-white/15 rounded-full flex items-center justify-center text-white"
              aria-controls="dashboard-mobile-navigation"
              aria-expanded={mobileNavOpen}
              aria-label={text('Open menu', '打开菜单')}
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex-1" />

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === 'dark'
                  ? text('Switch to light mode', '切换至浅色模式')
                  : text('Switch to dark mode', '切换至深色模式')
              }
              title={
                theme === 'dark'
                  ? text('Light mode', '浅色模式')
                  : text('Dark mode', '深色模式')
              }
              className="hidden sm:flex w-10 h-10 border border-[var(--dash-border)] bg-[var(--dash-hover)] rounded-md items-center justify-center text-[var(--dash-t2)] hover:text-[var(--dash-text)] transition-colors"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            <LanguageToggle
              compact
              className="border-[var(--dash-border)] bg-[var(--dash-hover)] text-[var(--dash-t2)] hover:text-[var(--dash-text)]"
            />

            <button
              aria-label={
                wallet.connecting
                  ? text('Connecting wallet', '正在连接钱包')
                  : wallet.address
                    ? text(
                        `Wallet ${shortAddress(wallet.address)}`,
                        `钱包 ${shortAddress(wallet.address)}`
                      )
                    : text('Connect wallet', '连接钱包')
              }
              onClick={
                wallet.address ? () => setWalletOpen(true) : handleConnect
              }
              className="group inline-flex items-center gap-2 bg-[#ccff00] text-[#0a0a0a] px-3 sm:px-4 h-10 rounded-md text-xs font-semibold tracking-wide hover:bg-[#d6ff33] transition-colors disabled:opacity-60"
              disabled={wallet.connecting}
            >
              <Wallet className="h-4 w-4" />
              <span className="hidden lg:inline">
                {wallet.connecting
                  ? text('Connecting…', '正在连接…')
                  : wallet.address
                    ? shortAddress(wallet.address)
                    : text('Connect wallet', '连接钱包')}
              </span>
            </button>
          </div>
        </header>

        <main className="px-4 sm:px-5 lg:px-8 pt-2 pb-6 lg:pb-8 relative">
          <div className="relative max-w-[1600px] mx-auto">
            <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-2 mb-2 pb-2 border-b border-[var(--dash-border-2)]">
              <div>
                {eyebrow ? (
                  <div className="mb-1 font-mono text-[9px] uppercase tracking-[0.18em] text-[var(--dash-t3)]">
                    {eyebrow}
                  </div>
                ) : null}
                <h1 className="text-xl sm:text-2xl font-semibold text-white leading-tight tracking-tight">
                  {title}
                </h1>
                {subtitle ? (
                  <p className="mb-0 mt-1 max-w-3xl text-[11px] leading-4 text-[var(--dash-t2)] sm:text-xs">
                    {subtitle}
                  </p>
                ) : null}
              </div>
              {actions && (
                <div className="flex flex-wrap items-center gap-3">
                  {actions}
                </div>
              )}
            </div>

            {children}
          </div>
        </main>
      </div>

      <Dialog open={walletOpen} onOpenChange={setWalletOpen}>
        <DialogContent className="overflow-hidden rounded-3xl border border-[#0a0a0a]/20 bg-[#f4f1e8] p-0 text-[#0a0a0a] shadow-[0_24px_80px_rgba(0,0,0,0.35)] [&>button]:right-5 [&>button]:top-5 [&>button]:rounded-full [&>button]:border [&>button]:border-[#0a0a0a]/15 [&>button]:bg-white/70 [&>button]:p-2 [&>button]:opacity-100 [&>button]:hover:bg-[#ccff00]">
          <div className="border-b border-[#0a0a0a]/12 bg-[#ccff00]/18 px-6 py-6 pr-16">
            <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-[#0a0a0a]/50">
              {text('[ NON-CUSTODIAL SESSION ]', '[ 非托管会话 ]')}
            </div>
            <DialogHeader className="mt-3">
              <DialogTitle className="text-xl font-bold uppercase tracking-wide text-[#0a0a0a]">
                {wallet.address
                  ? text('Wallet connected', '钱包已连接')
                  : text('Connect wallet', '连接钱包')}
              </DialogTitle>
              <DialogDescription className="text-sm leading-6 text-[#0a0a0a]/65">
                {wallet.address
                  ? text(
                      `Connected to ${shortAddress(wallet.address)}${wallet.chainId ? ` · chain ${wallet.chainId}` : ''}. Connection grants no eligibility or transaction authority.`,
                      `已连接 ${shortAddress(wallet.address)}${wallet.chainId ? ` · 链 ${wallet.chainId}` : ''}。连接钱包并不代表获得交易资格或交易权限。`
                    )
                  : text(
                      'Connect an injected EVM wallet to read its public address. Project Dino never receives a private key or seed phrase.',
                      '连接浏览器中的 EVM 钱包即可读取其公开地址。Project Dino 绝不会接触您的私钥或助记词。'
                    )}
              </DialogDescription>
            </DialogHeader>
          </div>
          <div className="flex flex-col gap-3 p-6">
            {wallet.address ? (
              <>
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[#0a0a0a]/15 bg-white/70 px-4 py-3">
                  <span className="text-xs font-medium text-[#0a0a0a]/55">
                    {text('Connected account', '已连接账户')}
                  </span>
                  <strong
                    className="font-mono text-xs text-[#0a0a0a]"
                    title={wallet.address}
                  >
                    {shortAddress(wallet.address)}
                  </strong>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    className="rounded-full border border-[#0a0a0a]/20 bg-white/60 px-4 py-3 text-xs font-bold uppercase tracking-wider text-[#0a0a0a] transition hover:border-[#0a0a0a]/40 hover:bg-white"
                    onClick={() => void copyWalletAddress()}
                    type="button"
                  >
                    {text('Copy address', '复制地址')}
                  </button>
                  <button
                    className="rounded-full border border-[#0a0a0a]/20 bg-transparent px-4 py-3 text-xs font-bold uppercase tracking-wider text-[#0a0a0a]/70 transition hover:border-[#0a0a0a]/40 hover:text-[#0a0a0a]"
                    onClick={() => {
                      wallet.disconnect();
                      setWalletOpen(false);
                      toast.success(
                        text('Wallet disconnected', '钱包已断开连接')
                      );
                    }}
                    type="button"
                  >
                    {text('Disconnect', '断开连接')}
                  </button>
                </div>
              </>
            ) : (
              <button
                className="flex items-center justify-between rounded-xl border border-[#0a0a0a]/18 bg-white/65 px-4 py-3 text-sm font-medium uppercase tracking-wide text-[#0a0a0a] transition hover:border-[#0a0a0a]/40 hover:bg-white"
                disabled={wallet.connecting}
                onClick={() => void handleConnect()}
                type="button"
              >
                <span>{text('Injected wallet', '浏览器钱包')}</span>
                <span className="font-mono text-xs text-[#0a0a0a]/50">
                  {wallet.connecting
                    ? text('connecting…', '正在连接…')
                    : wallet.installed
                      ? text('detected', '已检测到')
                      : text('not detected', '未检测到')}
                </span>
              </button>
            )}
            {wallet.error ? (
              <p
                className="mb-0 rounded-xl border border-[#9f251b]/20 bg-[#9f251b]/8 px-4 py-3 text-sm text-[#7a1d16]"
                role="alert"
              >
                {wallet.error}
              </p>
            ) : null}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};
