import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, Copy, Loader2, X } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@/components/ui/dialog';
import { VisuallyHidden } from '@radix-ui/react-visually-hidden';
import { toast } from 'sonner';
import type { ProcessFlow } from './processFlows';
import { cn } from '@/lib/utils';
import { useI18n } from '@/i18n';

interface ProcessContextValue {
  run: (flow: ProcessFlow, onDone?: () => void) => void;
}

const ProcessContext = createContext<ProcessContextValue | null>(null);

export function useProcess() {
  const ctx = useContext(ProcessContext);
  if (!ctx) throw new Error('useProcess must be used inside <ProcessProvider>');
  return ctx.run;
}

export const ProcessProvider: React.FC<{ children: React.ReactNode }> = ({
  children
}) => {
  const [flow, setFlow] = useState<ProcessFlow | null>(null);
  const doneRef = useRef<(() => void) | null>(null);

  const run = useCallback((f: ProcessFlow, onDone?: () => void) => {
    doneRef.current = onDone || null;
    setFlow(f);
  }, []);

  const close = () => {
    setFlow(null);
    if (doneRef.current) {
      doneRef.current();
      doneRef.current = null;
    }
  };

  return (
    <ProcessContext.Provider value={{ run }}>
      {children}
      <ProcessDialog flow={flow} onClose={close} />
    </ProcessContext.Provider>
  );
};

/* ---------------------------- Dialog UI ---------------------------- */

const ProcessDialog: React.FC<{
  flow: ProcessFlow | null;
  onClose: () => void;
}> = ({ flow, onClose }) => {
  const { text } = useI18n();
  const [current, setCurrent] = useState(0);
  const [done, setDone] = useState(false);
  const [visibleStreams, setVisibleStreams] = useState<
    Record<number, string[]>
  >({});

  // Reset when flow changes
  useEffect(() => {
    if (!flow) return;
    setCurrent(0);
    setDone(false);
    setVisibleStreams({});
  }, [flow?.id, flow]);

  // Auto-advance through steps
  useEffect(() => {
    if (!flow || done) return;
    const step = flow.steps[current];
    if (!step) return;

    // Progressive reveal of stream lines
    const lines = step.stream;
    const perLine = Math.max(
      80,
      Math.floor((step.duration ?? 1000) / Math.max(1, lines.length))
    );
    lines.forEach((_, i) => {
      const t = window.setTimeout(() => {
        setVisibleStreams((prev) => ({
          ...prev,
          [current]: [...(prev[current] ?? []), lines[i]]
        }));
      }, i * perLine);
      // cleanup handled implicitly on unmount by state reset
      void t;
    });

    const advance = window.setTimeout(
      () => {
        if (current < flow.steps.length - 1) setCurrent((c) => c + 1);
        else setDone(true);
      },
      (step.duration ?? 1000) + 150
    );

    return () => window.clearTimeout(advance);
  }, [current, done, flow]);

  const total = flow?.steps.length ?? 0;
  const progress = useMemo(() => {
    if (!flow) return 0;
    if (done) return 1;
    return (current + 0.5) / total;
  }, [current, done, flow, total]);

  return (
    <Dialog open={!!flow} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="on-dark p-0 max-w-3xl w-[calc(100vw-24px)] border-white/10 bg-transparent shadow-none"
        style={{ background: 'transparent' }}
      >
        <VisuallyHidden>
          <DialogTitle>{flow?.title ?? 'Process'}</DialogTitle>
          <DialogDescription>
            {text(
              'Follow the displayed steps and review the result before closing.',
              '按照显示的步骤操作，并在关闭前核对结果。'
            )}
          </DialogDescription>
        </VisuallyHidden>
        {flow && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.35, ease: [0.25, 0.1, 0.25, 1] }}
            className="relative rounded-3xl overflow-hidden border border-white/10 text-white"
            style={{
              background:
                'linear-gradient(180deg, rgba(20,20,26,0.92) 0%, rgba(8,8,12,0.94) 100%)',
              backdropFilter: 'blur(32px) saturate(160%)',
              WebkitBackdropFilter: 'blur(32px) saturate(160%)',
              boxShadow:
                '0 1px 0 rgba(255,255,255,0.14) inset, 0 40px 80px -30px rgba(0,0,0,0.85)'
            }}
          >
            {/* Subtle scanline / grid */}
            <div
              className="pointer-events-none absolute inset-0 opacity-[0.16]"
              style={{
                backgroundImage:
                  'linear-gradient(rgba(255,255,255,0.04) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.04) 1px, transparent 1px)',
                backgroundSize: '28px 28px'
              }}
            />
            {/* Lime aura */}
            <div
              className="pointer-events-none absolute -top-24 -right-16 w-[380px] h-[380px] rounded-full blur-3xl opacity-40"
              style={{
                background:
                  'radial-gradient(circle, rgba(204,255,0,0.6), transparent 60%)'
              }}
            />

            {/* Header */}
            <div className="relative flex items-start justify-between px-6 pt-6 pb-4 border-b border-white/8">
              <div className="min-w-0">
                <div className="font-mono text-[10px] tracking-[0.28em] uppercase text-white/50">
                  {flow.eyebrow}
                </div>
                <div className="mt-1 text-xl sm:text-2xl font-bold uppercase tracking-tight">
                  {flow.title}
                </div>
                <div className="mt-1 text-xs text-white/60 max-w-lg">
                  {flow.subtitle}
                </div>
              </div>
              <button
                onClick={onClose}
                aria-label="Close"
                className="w-9 h-9 rounded-full border border-white/15 text-white/70 hover:text-white hover:border-white/40 flex items-center justify-center transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Progress bar */}
            <div className="relative h-1 bg-white/5">
              <motion.div
                className="absolute inset-y-0 left-0 bg-[#ccff00]"
                initial={{ width: 0 }}
                animate={{ width: `${progress * 100}%` }}
                transition={{ duration: 0.5, ease: [0.25, 0.1, 0.25, 1] }}
                style={{ boxShadow: '0 0 12px rgba(204,255,0,0.7)' }}
              />
            </div>

            {/* Body */}
            <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] gap-0">
              {/* Steps rail */}
              <ol className="relative border-r border-white/8 py-4 px-3 md:px-4 max-h-[60vh] md:max-h-none overflow-auto">
                {flow.steps.map((s, i) => {
                  const state: 'done' | 'active' | 'pending' =
                    done || i < current
                      ? 'done'
                      : i === current
                        ? 'active'
                        : 'pending';
                  const Icon = s.Icon;
                  return (
                    <li
                      key={s.key}
                      className="relative flex items-start gap-3 py-2.5"
                    >
                      {/* connector line */}
                      {i < flow.steps.length - 1 && (
                        <span className="absolute left-[19px] top-9 bottom-[-6px] w-px bg-white/10" />
                      )}
                      <span
                        className={cn(
                          'relative z-10 shrink-0 w-9 h-9 rounded-full border flex items-center justify-center transition',
                          state === 'done' &&
                            'bg-[#ccff00] text-[#0a0a0a] border-[#ccff00] shadow-[0_0_16px_rgba(204,255,0,0.55)]',
                          state === 'active' &&
                            'border-white/40 bg-white/5 text-white',
                          state === 'pending' &&
                            'border-white/10 text-white/40 bg-transparent'
                        )}
                      >
                        {state === 'done' ? (
                          <CheckCircle2 className="h-4 w-4" />
                        ) : state === 'active' ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Icon className="h-4 w-4" />
                        )}
                      </span>
                      <div className="min-w-0 pt-0.5">
                        <div
                          className={cn(
                            'text-xs font-bold uppercase tracking-widest',
                            state === 'pending' ? 'text-white/40' : 'text-white'
                          )}
                        >
                          {s.title}
                        </div>
                        <div
                          className={cn(
                            'text-[11px] leading-snug mt-0.5',
                            state === 'pending'
                              ? 'text-white/30'
                              : 'text-white/60'
                          )}
                        >
                          {s.detail}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>

              {/* Console / final panel */}
              <div className="relative p-5 min-h-[360px] flex flex-col">
                <AnimatePresence mode="wait">
                  {!done ? (
                    <motion.div
                      key={`step-${current}`}
                      initial={{ opacity: 0, y: 12 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -8 }}
                      transition={{ duration: 0.3 }}
                      className="flex-1 flex flex-col"
                    >
                      <div className="flex items-center gap-2 mb-3">
                        <span className="w-2 h-2 rounded-full bg-[#ccff00] animate-pulse shadow-[0_0_8px_rgba(204,255,0,0.9)]" />
                        <span className="font-mono text-[10px] tracking-[0.25em] uppercase text-white/60">
                          Step {current + 1} / {total} ·{' '}
                          {flow.steps[current].title}
                        </span>
                      </div>
                      <div className="flex-1 rounded-2xl border border-white/10 bg-black/40 p-4 font-mono text-[11px] leading-relaxed text-white/85 overflow-auto min-h-[220px]">
                        {(visibleStreams[current] ?? []).map((line, i) => (
                          <motion.div
                            key={i}
                            initial={{ opacity: 0, x: -4 }}
                            animate={{ opacity: 1, x: 0 }}
                            className="flex gap-2"
                          >
                            <span className="text-[#ccff00]">›</span>
                            <span className="break-all">{line}</span>
                          </motion.div>
                        ))}
                        <motion.span
                          className="inline-block w-2 h-3 bg-[#ccff00] ml-3 align-middle"
                          animate={{ opacity: [1, 0.2, 1] }}
                          transition={{ duration: 0.9, repeat: Infinity }}
                        />
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="done"
                      initial={{ opacity: 0, scale: 0.96 }}
                      animate={{ opacity: 1, scale: 1 }}
                      transition={{ duration: 0.4 }}
                      className="flex-1 flex flex-col justify-center items-center text-center relative"
                    >
                      {/* burst */}
                      {Array.from({ length: 12 }).map((_, i) => (
                        <motion.span
                          key={i}
                          className="absolute w-1.5 h-1.5 rounded-full bg-[#ccff00]"
                          initial={{ x: 0, y: 0, opacity: 1 }}
                          animate={{
                            x: Math.cos((i / 12) * Math.PI * 2) * 80,
                            y: Math.sin((i / 12) * Math.PI * 2) * 80,
                            opacity: 0
                          }}
                          transition={{ duration: 0.9, ease: 'easeOut' }}
                          style={{ top: '38%' }}
                        />
                      ))}
                      <div className="w-16 h-16 rounded-full bg-[#ccff00] text-[#0a0a0a] flex items-center justify-center shadow-[0_0_40px_rgba(204,255,0,0.7)]">
                        <CheckCircle2 className="h-8 w-8" />
                      </div>
                      <div className="mt-4 text-lg font-bold uppercase tracking-tight">
                        {flow.finalTitle}
                      </div>
                      <p className="mt-2 text-xs text-white/70 max-w-md whitespace-pre-line">
                        {flow.finalDetail}
                      </p>
                      {flow.finalHash && (
                        <button
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              flow.finalHash!
                            );
                            toast.success('Copied');
                          }}
                          className="mt-4 inline-flex items-center gap-2 border border-white/20 hover:border-white/40 rounded-full px-3 py-1.5 font-mono text-[10px] tracking-widest text-white/80 hover:text-white"
                        >
                          <Copy className="h-3 w-3" />
                          {flow.finalHash.length > 44
                            ? flow.finalHash.slice(0, 22) +
                              '…' +
                              flow.finalHash.slice(-8)
                            : flow.finalHash}
                        </button>
                      )}
                      <button
                        onClick={onClose}
                        className="mt-6 inline-flex items-center gap-2 bg-white text-[#0a0a0a] px-5 h-10 rounded-full text-xs font-bold tracking-[0.15em] uppercase hover:bg-[#ccff00] transition"
                      >
                        Close
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Footer */}
            <div className="relative flex items-center justify-between px-5 py-3 border-t border-white/8 text-[10px] font-mono tracking-widest uppercase text-white/40">
              <span>Demo · No real signatures broadcast</span>
              <span>ProjectDino · proof-only</span>
            </div>
          </motion.div>
        )}
      </DialogContent>
    </Dialog>
  );
};
