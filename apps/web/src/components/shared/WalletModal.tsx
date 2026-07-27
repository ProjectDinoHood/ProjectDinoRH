import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X, Loader2, ShieldCheck, ArrowUpRight } from 'lucide-react';
import type { WalletId } from '@/hooks/useMetaMask';
import { isWalletInstalled } from '@/hooks/useMetaMask';
import { walletGlyph } from './WalletBrandIcons';

interface WalletOption {
  id: WalletId;
  name: string;
  tagline: string;
}

const WALLETS: WalletOption[] = [
  { id: 'metamask', name: 'MetaMask', tagline: 'Browser extension · EVM' },
  { id: 'phantom', name: 'Phantom', tagline: 'Multichain · Solana & EVM' },
  { id: 'coinbase', name: 'Coinbase Wallet', tagline: 'Self-custody · EVM' }
];

interface WalletModalProps {
  open: boolean;
  connecting: boolean;
  activeId: WalletId | null;
  onClose: () => void;
  onSelect: (id: WalletId) => void;
}

export const WalletModal: React.FC<WalletModalProps> = ({
  open,
  connecting,
  activeId,
  onClose,
  onSelect
}) => {
  // Close on Escape, lock body scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-md"
            onClick={onClose}
            aria-hidden="true"
          />

          {/* Card */}
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Connect a wallet"
            className="relative w-full sm:max-w-[400px] overflow-hidden rounded-t-[28px] sm:rounded-[28px] border border-black/10"
            style={{
              background:
                'linear-gradient(160deg, #ffffff 0%, #eaffb0 48%, #ccff00 100%)',
              boxShadow:
                '0 1px 0 rgba(255,255,255,0.6) inset, 0 30px 80px -20px rgba(0,0,0,0.55)'
            }}
            initial={{ y: 24, scale: 0.98, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 24, scale: 0.98, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          >
            {/* Soft top gloss */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-24 opacity-80"
              style={{
                background:
                  'radial-gradient(120% 100% at 50% 0%, rgba(255,255,255,0.65) 0%, transparent 70%)'
              }}
            />

            <div className="relative p-6">
              {/* Header */}
              <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                  <h2 className="text-[#0a0a0a] text-[19px] font-bold tracking-tight">
                    Connect a wallet
                  </h2>
                  <p className="mt-1 text-[12.5px] leading-snug text-black/60">
                    Choose how you&rsquo;ll sign. DINO never touches your keys.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close"
                  className="shrink-0 -mr-1 -mt-1 grid place-items-center w-8 h-8 rounded-full text-black/50 hover:text-black hover:bg-black/10 transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Wallet options */}
              <div className="flex flex-col gap-2">
                {WALLETS.map((w) => {
                  const Glyph = walletGlyph[w.id];
                  const installed = isWalletInstalled(w.id);
                  const isBusy = connecting && activeId === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      disabled={connecting}
                      onClick={() => onSelect(w.id)}
                      className="group relative flex items-center gap-4 rounded-2xl border border-black/[0.08] bg-white/70 px-3.5 py-3 text-left transition-all duration-200 hover:border-black/30 hover:bg-white disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <span className="shrink-0">
                        <Glyph className="h-10 w-10 rounded-[11px] ring-1 ring-black/10 shadow-[0_4px_14px_-4px_rgba(0,0,0,0.35)]" />
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="block text-[14.5px] font-semibold text-[#0a0a0a]">
                          {w.name}
                        </span>
                        <span className="block text-[11.5px] text-black/50 truncate">
                          {w.tagline}
                        </span>
                      </span>
                      <span className="shrink-0 flex items-center">
                        {isBusy ? (
                          <Loader2 className="h-4 w-4 text-[#0a0a0a] animate-spin" />
                        ) : installed ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0a0a0a] px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#ccff00]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#ccff00]" />
                            Detected
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.12em] text-black/40 group-hover:text-black/70 transition-colors">
                            Install
                            <ArrowUpRight className="h-3 w-3" />
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Footer reassurance */}
              <div className="mt-5 flex items-center gap-2 text-black/55">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <p className="font-mono text-[10.5px] tracking-[0.04em]">
                  Non-custodial. You review, sign, and broadcast every
                  transaction.
                </p>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
