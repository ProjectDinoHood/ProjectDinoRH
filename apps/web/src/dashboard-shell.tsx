import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRightLeft,
  Bell,
  Database,
  FileClock,
  LayoutGrid,
  Menu,
  Network,
  Search,
  Wallet,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Link,
  NavLink,
  Outlet,
  useLocation,
  useNavigate
} from 'react-router-dom';
import { toast } from 'sonner';
import { getNetworkStatus } from './api.js';
import { GlyphGrid } from './reference-ui/glyph-grid.js';
import { cx } from './reference-ui/cx.js';
import { shortAddress, useWallet } from './wallet-context.js';

const navigation = [
  { to: '/dashboard', label: 'Overview', Icon: LayoutGrid },
  { to: '/dashboard/assets', label: 'Stock Tokens', Icon: Database },
  { to: '/dashboard/portfolio', label: 'Portfolio', Icon: Wallet },
  { to: '/dashboard/trade', label: 'Trade', Icon: ArrowRightLeft },
  { to: '/dashboard/receipts', label: 'Receipts', Icon: FileClock },
  { to: '/dashboard/status', label: 'Status', Icon: Network }
] as const;

const pageDetails = [
  {
    match: '/dashboard/assets/',
    eyebrow: '[ PUBLIC ASSET DOSSIER ]',
    title: 'Asset details',
    subtitle: 'Source-labelled public facts. Observation is not approval.'
  },
  {
    match: '/dashboard/assets',
    eyebrow: '[ PUBLIC CONTRACT DIRECTORY ]',
    title: 'Stock Tokens',
    subtitle:
      'Inspect configured contract observations without treating catalog inclusion as eligibility.'
  },
  {
    match: '/dashboard/portfolio',
    eyebrow: '[ CONNECTED PUBLIC ADDRESS ]',
    title: 'Portfolio',
    subtitle:
      'Read qualified public holdings for the connected wallet. No identity binding or custody.'
  },
  {
    match: '/dashboard/trade',
    eyebrow: '[ NON-CUSTODIAL EXECUTION ]',
    title: 'Trade',
    subtitle:
      'DEX routing remains fail-closed until eligibility, quotes, and exact wallet calls are available.'
  },
  {
    match: '/dashboard/receipts/',
    eyebrow: '[ PUBLIC TRANSACTION RECEIPT ]',
    title: 'Receipt details',
    subtitle:
      'Finality and deltas derived from the configured observation plane.'
  },
  {
    match: '/dashboard/receipts',
    eyebrow: '[ PUBLIC TRANSACTION LOOKUP ]',
    title: 'Receipts',
    subtitle:
      'Inspect an observed transaction without granting transaction authority.'
  },
  {
    match: '/dashboard/status',
    eyebrow: '[ OBSERVATION PLANE ]',
    title: 'Network status',
    subtitle:
      'Provider agreement, public alerts, and disabled capability boundaries.'
  }
] as const;

export function DashboardShell() {
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [walletDialogOpen, setWalletDialogOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const mobileNavigationRef = useRef<HTMLElement>(null);
  const mobileNavigationTriggerRef = useRef<HTMLButtonElement>(null);
  const walletDialogRef = useRef<HTMLElement>(null);
  const walletDialogReturnFocusRef = useRef<HTMLElement | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const wallet = useWallet();
  const network = useQuery({
    queryKey: ['network'],
    queryFn: getNetworkStatus
  });

  const currentPage = useMemo(
    () =>
      pageDetails.find((page) => location.pathname.startsWith(page.match)) ?? {
        eyebrow: '[ PROJECT DINO · PUBLIC PREVIEW ]',
        title: 'Overview',
        subtitle:
          'Live backend state only. Missing production dependencies remain visibly unavailable.'
      },
    [location.pathname]
  );

  useEffect(() => {
    if (!walletDialogOpen) return;

    const shell = shellRef.current;
    const dialog = walletDialogRef.current;
    const returnFocus = walletDialogReturnFocusRef.current;
    shell?.setAttribute('aria-hidden', 'true');
    shell?.setAttribute('inert', '');

    const getFocusableElements = () =>
      Array.from(
        dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );

    const focusFrame = window.requestAnimationFrame(() => {
      getFocusableElements()[0]?.focus();
    });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setWalletDialogOpen(false);
      if (event.key !== 'Tab') return;

      const focusableElements = getFocusableElements();
      const first = focusableElements[0];
      const last = focusableElements.at(-1);
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', onKeyDown);
      shell?.removeAttribute('aria-hidden');
      shell?.removeAttribute('inert');
      returnFocus?.focus();
      walletDialogReturnFocusRef.current = null;
    };
  }, [walletDialogOpen]);

  useEffect(() => {
    if (!mobileNavigationOpen) return;

    const navigation = mobileNavigationRef.current;
    const getFocusableElements = () =>
      Array.from(
        navigation?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
        ) ?? []
      );
    const focusFrame = window.requestAnimationFrame(() => {
      getFocusableElements()[0]?.focus();
    });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavigationOpen(false);
        return;
      }
      if (event.key !== 'Tab') return;

      const focusableElements = getFocusableElements();
      const first = focusableElements[0];
      const last = focusableElements.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', onKeyDown);
      mobileNavigationTriggerRef.current?.focus();
    };
  }, [mobileNavigationOpen]);

  function openWalletDialog() {
    walletDialogReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setWalletDialogOpen(true);
  }

  async function connectWallet() {
    if (!walletDialogOpen) {
      walletDialogReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    }
    await wallet.connect();
    setWalletDialogOpen(true);
  }

  async function copyWalletAddress() {
    if (!wallet.address) return;
    try {
      await navigator.clipboard.writeText(wallet.address);
      toast.success('Wallet address copied.');
    } catch {
      toast.error('The wallet address could not be copied.');
    }
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const rawQuery = formData.get('query');
    const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
    void navigate(
      query
        ? `/dashboard/assets?q=${encodeURIComponent(query)}`
        : '/dashboard/assets'
    );
  }

  const healthy = network.data?.status === 'healthy';
  const networkLabel = network.data?.networkName
    ? `${network.data.networkName} · ${network.data.status}`
    : 'Network · unavailable';

  return (
    <>
      <div
        className="on-dark relative flex min-h-screen w-full bg-[#08080a] text-[#f5f3ee]"
        ref={shellRef}
      >
        <div className="pointer-events-none fixed inset-0 z-0">
          <GlyphGrid
            brightness={0.9}
            className="h-full w-full"
            colBg="#0b0b0f"
            colGlyph="#c2f531"
            opacity={0.35}
          />
          <div className="dashboard-vignette absolute inset-0" />
        </div>

        <aside className="dashboard-glass fixed bottom-3 left-3 top-3 z-30 hidden w-[76px] flex-col justify-between overflow-hidden rounded-3xl border border-white/10 py-6 md:flex">
          <div className="flex flex-col items-center gap-5">
            <Link
              aria-label="Project Dino home"
              className="flex h-12 w-12 items-center justify-center"
              to="/"
            >
              <img
                alt="Project Dino"
                className="h-12 w-12 object-contain transition-transform hover:scale-105"
                src="/images/dino-logo.png"
              />
            </Link>
            <div className="h-px w-8 bg-white/15" />
            {navigation.map(({ to, label, Icon }) => (
              <NavLink
                aria-label={label}
                className={({ isActive }) =>
                  cx(
                    'flex h-11 w-11 items-center justify-center rounded-xl border transition',
                    isActive
                      ? 'border-white bg-white text-[#0a0a0a] shadow-[0_10px_30px_-12px_rgba(255,255,255,0.65)]'
                      : 'border-white/10 text-white/65 hover:border-white/40 hover:bg-white/5 hover:text-white'
                  )
                }
                end={to === '/dashboard'}
                key={to}
                title={label}
                to={to}
              >
                <Icon className="h-4 w-4" />
              </NavLink>
            ))}
          </div>
          <div className="flex flex-col items-center gap-3">
            <div className="h-px w-8 bg-white/15" />
            <Link
              aria-label="Back to site"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/10 text-white/60 transition hover:border-white/40 hover:text-white"
              to="/"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </div>
        </aside>

        <AnimatePresence>
          {mobileNavigationOpen ? (
            <motion.div
              animate={{ opacity: 1 }}
              className="fixed inset-0 z-40 bg-[#08080a]/70 backdrop-blur-sm md:hidden"
              exit={{ opacity: 0 }}
              initial={{ opacity: 0 }}
              onClick={() => setMobileNavigationOpen(false)}
            >
              <motion.aside
                animate={{ x: 0 }}
                aria-label="Dashboard navigation"
                aria-modal="true"
                className="dashboard-glass absolute bottom-0 left-0 top-0 flex w-[280px] flex-col gap-3 border border-white/10 p-6"
                exit={{ x: -320 }}
                id="dashboard-mobile-navigation"
                initial={{ x: -320 }}
                onClick={(event) => event.stopPropagation()}
                ref={mobileNavigationRef}
                role="dialog"
                transition={{ type: 'spring', damping: 24, stiffness: 220 }}
              >
                <div className="mb-4 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <img
                      alt=""
                      className="h-10 w-10"
                      src="/images/dino-logo.png"
                    />
                    <span className="text-sm font-bold tracking-[0.16em]">
                      PROJECTDINO
                    </span>
                  </div>
                  <button
                    aria-label="Close menu"
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20"
                    onClick={() => setMobileNavigationOpen(false)}
                    type="button"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {navigation.map(({ to, label, Icon }) => (
                  <NavLink
                    className={({ isActive }) =>
                      cx(
                        'flex items-center gap-3 rounded-xl border px-4 py-3 text-xs font-bold uppercase tracking-widest transition',
                        isActive
                          ? 'border-white bg-white text-[#0a0a0a]'
                          : 'border-white/10 text-white/80 hover:border-white/40 hover:bg-white/5'
                      )
                    }
                    end={to === '/dashboard'}
                    key={to}
                    onClick={() => setMobileNavigationOpen(false)}
                    to={to}
                  >
                    <Icon className="h-4 w-4" />
                    {label}
                  </NavLink>
                ))}
                <Link
                  className="mt-auto flex items-center gap-2 text-xs uppercase tracking-widest text-white/60"
                  to="/"
                >
                  <ArrowLeft className="h-4 w-4" /> Back to site
                </Link>
              </motion.aside>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <div className="relative z-10 min-w-0 flex-1 md:ml-[92px]">
          <header className="dashboard-glass sticky top-3 z-20 mx-3 mt-3 overflow-hidden rounded-2xl border border-white/10 md:mx-4">
            <div className="flex h-16 items-center gap-2 px-4 sm:gap-3 sm:px-5 lg:px-6">
              <button
                aria-controls="dashboard-mobile-navigation"
                aria-expanded={mobileNavigationOpen}
                aria-label="Open menu"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 md:hidden"
                onClick={() => setMobileNavigationOpen(true)}
                ref={mobileNavigationTriggerRef}
                type="button"
              >
                <Menu className="h-4 w-4" />
              </button>
              <form
                className="hidden h-10 max-w-md flex-1 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 transition hover:border-white/30 md:flex"
                onSubmit={submitSearch}
              >
                <Search className="h-4 w-4 text-white/55" />
                <input
                  aria-label="Search observed contracts"
                  className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/40"
                  name="query"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  placeholder="Search token, symbol, contract…"
                />
                <button className="sr-only" type="submit">
                  Search contracts
                </button>
                <kbd className="hidden rounded border border-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white/45 lg:inline">
                  ⌘K
                </kbd>
              </form>
              <div className="flex-1 md:flex-none" />
              <div className="hidden h-9 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 sm:flex">
                <span
                  className={cx(
                    'h-1.5 w-1.5 rounded-full',
                    healthy
                      ? 'bg-[#ccff00] shadow-[0_0_8px_rgba(204,255,0,0.9)]'
                      : 'bg-white/35'
                  )}
                />
                <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-white/75">
                  {networkLabel}
                </span>
              </div>
              <button
                aria-label="Notifications"
                className="hidden h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-white/5 sm:flex"
                onClick={() =>
                  toast.info('No notification feed is configured.')
                }
                type="button"
              >
                <Bell className="h-4 w-4 text-white/75" />
              </button>
              <button
                aria-label={
                  wallet.connecting
                    ? 'Connecting wallet'
                    : wallet.address
                      ? `Open wallet ${shortAddress(wallet.address)}`
                      : 'Connect wallet'
                }
                className="inline-flex h-10 items-center gap-2 rounded-full border border-white/30 bg-white px-3 text-xs font-bold uppercase tracking-[0.15em] text-[#0a0a0a] transition hover:bg-[#ccff00] sm:px-4"
                disabled={wallet.connecting}
                onClick={() => {
                  if (wallet.address) openWalletDialog();
                  else void connectWallet();
                }}
                type="button"
              >
                <Wallet className="h-4 w-4" />
                <span className="hidden lg:inline">
                  {wallet.connecting
                    ? 'Connecting…'
                    : wallet.address
                      ? shortAddress(wallet.address)
                      : 'Connect wallet'}
                </span>
              </button>
              <button
                aria-label="Open wallet details"
                className="flex h-10 w-10 items-center justify-center overflow-hidden rounded-full border border-white/15 bg-white/5"
                onClick={openWalletDialog}
                type="button"
              >
                <img
                  alt=""
                  className="h-10 w-10 object-contain"
                  src="/images/dino-logo.png"
                />
              </button>
            </div>
          </header>

          <main
            className="relative p-4 sm:p-5 lg:p-8"
            id="main-content"
            tabIndex={-1}
          >
            <div className="relative mx-auto max-w-[1600px]">
              <div className="mb-6 lg:mb-8">
                <div className="mb-2 font-mono text-[10px] uppercase tracking-[0.3em] text-white/50">
                  {currentPage.eyebrow}
                </div>
                <h1 className="m-0 text-2xl font-bold uppercase leading-tight text-white sm:text-3xl lg:text-4xl">
                  {currentPage.title}
                </h1>
                <p className="mb-0 mt-2 max-w-2xl text-sm leading-6 text-white/65">
                  {currentPage.subtitle}
                </p>
              </div>
              <Outlet />
            </div>
          </main>
        </div>
      </div>

      <AnimatePresence>
        {walletDialogOpen ? (
          <motion.div
            animate={{ opacity: 1 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            onMouseDown={(event) => {
              if (event.currentTarget === event.target)
                setWalletDialogOpen(false);
            }}
          >
            <motion.section
              animate={{ opacity: 1, y: 0 }}
              aria-describedby="wallet-dialog-description"
              aria-labelledby="wallet-dialog-title"
              aria-modal="true"
              className="dashboard-glass w-full max-w-md rounded-3xl border border-white/15 p-6 text-white"
              exit={{ opacity: 0, y: 20 }}
              initial={{ opacity: 0, y: 20 }}
              ref={walletDialogRef}
              role="dialog"
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-white/50">
                    [ NON-CUSTODIAL SESSION ]
                  </div>
                  <h2
                    className="mb-0 mt-2 text-xl font-bold uppercase"
                    id="wallet-dialog-title"
                  >
                    {wallet.address ? 'Wallet connected' : 'Connect wallet'}
                  </h2>
                </div>
                <button
                  aria-label="Close wallet dialog"
                  className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15"
                  onClick={() => setWalletDialogOpen(false)}
                  type="button"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p
                className="mt-4 text-sm leading-6 text-white/65"
                id="wallet-dialog-description"
              >
                Project Dino requests public account access only. It never asks
                for a seed phrase or private key, and connection alone does not
                authorize a trade.
              </p>
              {wallet.address ? (
                <>
                  <div className="mt-4 break-all rounded-xl border border-white/15 bg-white/5 px-4 py-3 font-mono text-xs text-white/80">
                    {wallet.address}
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      className="rounded-full border border-white/20 px-4 py-3 text-xs font-bold uppercase tracking-wider transition hover:border-white/50"
                      onClick={() => void copyWalletAddress()}
                      type="button"
                    >
                      Copy address
                    </button>
                    <button
                      className="rounded-full border border-white/20 px-4 py-3 text-xs font-bold uppercase tracking-wider transition hover:border-white/50"
                      onClick={() => {
                        wallet.disconnect();
                        setWalletDialogOpen(false);
                      }}
                      type="button"
                    >
                      Disconnect
                    </button>
                  </div>
                </>
              ) : (
                <button
                  className="mt-4 h-11 w-full rounded-full border border-white bg-white px-4 text-xs font-bold uppercase tracking-wider text-[#0a0a0a] transition hover:bg-[#ccff00]"
                  disabled={wallet.connecting}
                  onClick={() => void connectWallet()}
                  type="button"
                >
                  {wallet.installed
                    ? 'Connect injected wallet'
                    : 'No wallet detected'}
                </button>
              )}
              {wallet.error ? (
                <p className="mb-0 mt-3 text-xs text-white/70" role="alert">
                  {wallet.error}
                </p>
              ) : null}
            </motion.section>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
