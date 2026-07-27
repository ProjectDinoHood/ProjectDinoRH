import React, { useEffect, useRef, useState } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';

type Sprint = { id: string; title: string; body: string };
type Phase = { number: string; name: string; sprints: Sprint[] };

const phases: Phase[] = [
  {
    number: '01',
    name: 'Verified baseline',
    sprints: [
      {
        id: 'P-01',
        title: 'Freeze the product boundary',
        body: 'Non-custodial routing only: no wrapper, custody, protocol fee, staking, signer, relay, broadcaster, or DINO-controlled asset lock.'
      },
      {
        id: 'P-02',
        title: 'Lock the visual baseline',
        body: 'Record the exact source, asset, screenshot, browser, and responsive references so interface drift stays measurable.'
      },
      {
        id: 'P-03',
        title: 'Establish false-by-default capabilities',
        body: 'Production bindings and economic actions remain disabled until their independent evidence and owner-controlled gates pass.'
      }
    ]
  },
  {
    number: '02',
    name: 'Public data foundation',
    sprints: [
      {
        id: 'P-04',
        title: 'Approved contract schemas',
        body: 'Bound contract identity, metadata, source agreement, reference blocks, freshness, and explicit failure states.'
      },
      {
        id: 'P-05',
        title: 'Holdings and receipt evidence',
        body: 'Read supported public balances at one exact block and expose source-labelled transaction finality without ownership claims.'
      },
      {
        id: 'P-06',
        title: 'Privacy by non-receipt',
        body: 'Reject private eligibility evidence, keys, signatures, raw provider payloads, arbitrary calldata, and wallet-owner mappings.'
      }
    ]
  },
  {
    number: '03',
    name: 'Synthetic router API',
    sprints: [
      {
        id: 'P-07',
        title: 'Session-bound eligibility',
        body: 'A protected handoff returns only a bounded decision. Separate cookie and tab tokens prevent cross-tab plan access.'
      },
      {
        id: 'P-08',
        title: 'Neutral venue comparison',
        body: 'One approved on-chain DEX adapter returns a bounded quote under a fixed policy.'
      },
      {
        id: 'P-09',
        title: 'Wallet-only transaction plans',
        body: 'Prepared requests are zero-value, short-lived, exact, and retrievable only by the session that created them. No signing or broadcast endpoint exists.'
      }
    ]
  },
  {
    number: '04',
    name: 'Customer interface',
    sprints: [
      {
        id: 'P-10',
        title: 'Design-exact public experience',
        body: 'Keep the approved composition and responsive system while replacing demo claims with validated directory, holdings, and receipt states.'
      },
      {
        id: 'P-11',
        title: 'Bounded wallet session',
        body: 'Passive account and chain discovery plus click-triggered connection only. No login signature, chain switching, or send method.'
      },
      {
        id: 'P-12',
        title: 'Reviewed transaction flow',
        body: 'After frontend verification, add the guarded amount, eligibility, quote, selection, approval, wallet review, submission, and receipt states.'
      }
    ]
  },
  {
    number: '05',
    name: 'Owner-controlled release',
    sprints: [
      {
        id: 'P-13',
        title: 'Bind exact production dependencies',
        body: 'Approve token sources, the direct on-chain liquidity pools and router, RPC, liquidity, finality policy, and release evidence without broadening scope.'
      },
      {
        id: 'P-14',
        title: 'Complete security and customer evidence',
        body: 'Run fork or testnet validation, independent security review, accessibility evidence, legal and privacy approval, and launch-readiness gates.'
      },
      {
        id: 'P-15',
        title: 'Activate only with owner authority',
        body: 'Deployment, funding, production configuration, release, and activation remain separate explicit actions and are not inferred from passing code tests.'
      }
    ]
  }
];

// SVG path: a serpentine "ghost road" winding down. viewBox 200 wide, height grows per phase.
// We compute checkpoint Y positions so cards align with the path.
const PHASE_GAP = 520; // vertical px per phase (desktop)
const PHASE_GAP_STACKED = 760; // below lg, cards stack under checkpoints and need air
const TOP_PAD = 80;
const TOP_PAD_STACKED = 96;
const BOTTOM_PAD = 260;
const BOTTOM_PAD_STACKED = 820;
const ROADMAP_STACK_BREAKPOINT = 1024;

const useRoadmapStacked = () => {
  const [isStacked, setIsStacked] = useState(false);

  useEffect(() => {
    const query = window.matchMedia(
      `(max-width: ${ROADMAP_STACK_BREAKPOINT - 1}px)`
    );
    const update = () => setIsStacked(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return isStacked;
};

const buildPath = (count: number) => {
  // Snake between x=40 and x=160 around center 100
  let d = `M 100 ${TOP_PAD}`;
  for (let i = 0; i < count; i++) {
    const y0 = TOP_PAD + i * PHASE_GAP;
    const y1 = y0 + PHASE_GAP;
    const cx = i % 2 === 0 ? 180 : 20;
    const ex = 100;
    // cubic bezier curving out then back to center at next checkpoint
    d += ` C 100 ${y0 + PHASE_GAP * 0.25}, ${cx} ${y0 + PHASE_GAP * 0.5}, ${ex} ${y1}`;
  }
  return d;
};

const buildStraightPath = (count: number, gap: number, topPad: number) => {
  // Straight vertical line from first to last checkpoint
  return `M 100 ${topPad} L 100 ${topPad + count * gap}`;
};

const checkpointY = (i: number, gap: number, topPad: number) =>
  topPad + i * gap;

export const RoadmapSection: React.FC = () => {
  const containerRef = useRef<HTMLDivElement>(null);
  const isStacked = useRoadmapStacked();
  const topPad = isStacked ? TOP_PAD_STACKED : TOP_PAD;
  const phaseGap = isStacked ? PHASE_GAP_STACKED : PHASE_GAP;
  const bottomPad = isStacked ? BOTTOM_PAD_STACKED : BOTTOM_PAD;
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start 62%', 'end 78%']
  });
  const totalHeight = topPad + (phases.length - 1) * phaseGap + bottomPad;
  const finalCheckpointProgress =
    checkpointY(phases.length - 1, phaseGap, topPad) / totalHeight;
  const acceleratedProgress = useTransform(
    scrollYProgress,
    [0, finalCheckpointProgress, 1],
    [0, 1, 1]
  );
  const pathLength = acceleratedProgress;

  const pathD = isStacked
    ? buildStraightPath(phases.length - 1, phaseGap, topPad)
    : buildPath(phases.length - 1);

  return (
    <section
      id="roadmap"
      className="relative py-24 lg:py-32 bg-black overflow-hidden"
    >
      {/* Ambient grain / vignette */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.04]"
        style={{
          backgroundImage:
            'radial-gradient(circle at 50% 0%, rgba(255,255,255,0.4) 0%, transparent 60%)'
        }}
      />

      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-6 lg:mb-24">
          <FadeInOnScroll>
            <div>
              <SectionLabel text="ROADMAP" className="mb-4" />
              <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-gradient uppercase">
                From frozen boundary to owner-controlled launch - five verified
                stages, no silent activation.
              </h2>
            </div>
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <div className="max-w-md lg:mt-2">
              <p className="text-[#888] text-sm leading-relaxed">
                Each stage must pass fresh tests and independent verification.
                Implementation readiness never enables production or grants
                authority to use real wallets, funds, contracts, or providers.
              </p>
              <div className="mt-6 flex items-center gap-3 font-mono text-[10px] tracking-[0.2em] text-[#666] uppercase">
                <span className="inline-block w-8 h-px bg-white/40" />
                <span>SCROLL TO TRAVERSE</span>
              </div>
            </div>
          </FadeInOnScroll>
        </div>

        {/* The road */}
        <div
          ref={containerRef}
          className="relative mx-auto"
          style={{ height: `${totalHeight}px`, maxWidth: '1100px' }}
        >
          {/* SVG road, absolutely centered */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-0"
            viewBox={`0 0 200 ${totalHeight}`}
            preserveAspectRatio="none"
            aria-hidden
          >
            <defs>
              <linearGradient id="roadGlow" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
                <stop offset="50%" stopColor="#ffffff" stopOpacity="1" />
                <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
              </linearGradient>
              <filter
                id="softGlow"
                x="-50%"
                y="-50%"
                width="200%"
                height="200%"
              >
                <feGaussianBlur stdDeviation="2" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Faint base path */}
            <path
              d={pathD}
              fill="none"
              stroke="hsl(var(--neon-purple))"
              strokeWidth={isStacked ? 3 : 1}
              strokeDasharray="2 4"
              opacity={isStacked ? 0.65 : 0.22}
              vectorEffect="non-scaling-stroke"
            />
            {isStacked && (
              <motion.path
                d={pathD}
                fill="none"
                stroke="hsl(var(--neon-purple-glow))"
                strokeWidth="10"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                style={{ pathLength, opacity: 0.24 }}
              />
            )}
            {/* Drawn path on scroll */}
            <motion.path
              d={pathD}
              fill="none"
              stroke="hsl(var(--neon-purple))"
              strokeWidth={isStacked ? 4 : 1.4}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              filter="url(#softGlow)"
              style={{ pathLength, opacity: 0.95 }}
            />
          </svg>

          {/* Phase checkpoints + sprint clusters */}
          {phases.map((phase, i) => {
            const isRight = i % 2 === 0;
            const top = checkpointY(i, phaseGap, topPad);
            return (
              <div
                key={phase.number}
                className="absolute left-0 right-0 z-10"
                style={{
                  top: `${top}px`,
                  transform: isStacked ? 'none' : 'translateY(-50%)'
                }}
              >
                {/* Checkpoint node on the road */}
                <FadeInOnScroll>
                  <div className="relative mx-auto z-20" style={{ width: 0 }}>
                    <div className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center">
                      {/* Outer ring */}
                      <div className="relative w-12 h-12 lg:w-14 lg:h-14 flex items-center justify-center">
                        <div className="absolute inset-0 rounded-full border border-white/30 bg-black" />
                        <div className="absolute inset-2 rounded-full border border-white/15 bg-black" />
                        <div className="hidden lg:block absolute inset-0 rounded-full animate-ping bg-white/5" />
                        <div className="relative bg-black border border-white/60 w-8 h-8 flex items-center justify-center font-mono text-[10px] text-white tracking-widest">
                          {phase.number}
                        </div>
                      </div>
                    </div>
                  </div>
                </FadeInOnScroll>

                {/* Phase title - opposite side of sprint cluster */}
                <div
                  className={`hidden lg:block absolute top-1/2 -translate-y-1/2 ${
                    isRight
                      ? 'right-1/2 mr-16 text-right'
                      : 'left-1/2 ml-16 text-left'
                  }`}
                  style={{
                    width: '320px',
                    [isRight ? 'marginRight' : 'marginLeft']: '60px'
                  }}
                >
                  <FadeInOnScroll direction={isRight ? 'right' : 'left'}>
                    <div className="font-mono text-[10px] text-[#666] tracking-[0.25em] mb-2">
                      PHASE {phase.number} / 05
                    </div>
                    <h3 className="text-lg md:text-xl font-bold text-white uppercase leading-tight">
                      {phase.name}
                    </h3>
                    <div
                      className={`mt-3 h-px bg-gradient-to-r ${
                        isRight
                          ? 'from-transparent to-white/40 ml-auto'
                          : 'from-white/40 to-transparent'
                      }`}
                      style={{ width: '60px' }}
                    />
                  </FadeInOnScroll>
                </div>

                {/* Sprint cluster - same side as the path bulge on desktop, below checkpoint on mobile */}
                <div
                  className={`relative z-10 mt-10 px-6 lg:px-0 lg:mt-0 lg:absolute lg:top-1/2 lg:-translate-y-1/2 ${
                    isRight ? 'lg:left-1/2 lg:ml-20' : 'lg:right-1/2 lg:mr-20'
                  }`}
                  style={
                    isStacked
                      ? {
                          width: 'min(100%, 480px)',
                          marginLeft: 'auto',
                          marginRight: 'auto'
                        }
                      : { width: '480px' }
                  }
                >
                  {/* Mobile phase title */}
                  <div className="lg:hidden mb-4 text-center bg-black py-4 px-3 border border-[#222] shadow-[0_0_0_12px_hsl(var(--background))]">
                    <div className="font-mono text-[10px] text-[#666] tracking-[0.25em] mb-1">
                      PHASE {phase.number} / 05
                    </div>
                    <h3 className="text-base font-bold text-white uppercase">
                      {phase.name}
                    </h3>
                  </div>

                  <div className="space-y-3">
                    {phase.sprints.map((sprint, sIdx) => (
                      <FadeInOnScroll
                        key={sprint.id}
                        delay={0.05 * sIdx}
                        direction={isRight ? 'left' : 'right'}
                      >
                        <div className="relative group border border-[#222] hover:border-white/40 bg-black lg:bg-black/60 backdrop-blur-sm transition-all duration-500 p-4 hover:translate-x-0 shadow-[0_0_0_10px_hsl(var(--background))] lg:shadow-none">
                          <CornerMarkers color="text-transparent group-hover:text-white/40 transition-colors duration-500" />
                          {/* Connector tick */}
                          <div
                            className={`hidden lg:block absolute top-1/2 -translate-y-1/2 h-px bg-white/20 group-hover:bg-white/60 transition-colors duration-500 ${
                              isRight ? 'right-full' : 'left-full'
                            }`}
                            style={{ width: '20px' }}
                          />
                          <div className="flex items-baseline gap-3">
                            <span className="font-mono text-[10px] text-[#666] group-hover:text-white/70 transition-colors duration-500 tracking-[0.15em]">
                              {sprint.id}
                            </span>
                            <h4 className="text-xs font-bold text-white uppercase leading-snug flex-1">
                              {sprint.title}
                            </h4>
                          </div>
                          <p className="text-xs text-[#888] leading-relaxed mt-2">
                            {sprint.body}
                          </p>
                        </div>
                      </FadeInOnScroll>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer thesis */}
        <FadeInOnScroll delay={0.1}>
          <div className="border-t border-[#333] pt-10 lg:pt-14 mt-16 lg:mt-24">
            <div className="grid lg:grid-cols-[280px_1fr] gap-8 lg:gap-12">
              <div className="font-mono text-xs text-[#666] tracking-[0.2em]">
                GOAL
              </div>
              <p className="text-base md:text-lg text-white leading-relaxed max-w-2xl">
                Connect → Read → Quote → Wallet review. DINO prepares bounded
                transaction requests; the user&apos;s wallet alone signs and
                broadcasts them.
              </p>
            </div>
          </div>
        </FadeInOnScroll>
      </div>
    </section>
  );
};
