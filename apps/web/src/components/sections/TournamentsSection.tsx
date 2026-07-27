import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';

const tournaments = [
  {
    game: 'DIRECTORY INCLUSION',
    schedule: 'Approved public contract',
    mode: 'SOURCE-BASED',
    description:
      'A token appears only when its contract and source references are present in the approved directory. Inclusion alone does not mean it is tradable.'
  },
  {
    game: 'ECONOMIC QUALIFICATION',
    schedule: 'Fresh venue evidence',
    mode: 'FAIL-CLOSED',
    description:
      'Fresh, complete, non-conflicting venue evidence must satisfy the approved release policy before an asset may enter an economic flow.'
  },
  {
    game: 'USER ELIGIBILITY',
    schedule: 'Independent handoff',
    mode: 'SESSION-BOUND',
    description:
      'User eligibility is established separately and scoped to one protected session. DINO stores no private eligibility evidence or raw provider payload.'
  },
  {
    game: 'UNAVAILABLE',
    schedule: 'Missing, stale, or conflicting',
    mode: 'NO ACTION',
    description:
      'If any required source is missing, stale, conflicting, or unsupported, DINO shows the state and prevents transaction preparation.'
  }
];

export const TournamentsSection: React.FC = () => {
  return (
    <section id="tournaments" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <SectionLabel text="ELIGIBILITY BOUNDARIES" />
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-white uppercase">
              Being listed is not the same as being qualified, and neither is
              the same as a user being eligible.
            </h2>
          </FadeInOnScroll>
        </div>

        {/* Tournament Cards */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 items-stretch">
          {tournaments.map((tournament, index) => (
            <FadeInOnScroll
              key={tournament.game}
              delay={0.1 * index}
              className="h-full"
            >
              <div className="relative bg-[#1a1a1a] border border-[#333] hover:border-[#0a0a0a] p-6 transition-all duration-300 group h-full flex flex-col">
                <CornerMarkers color="text-[#555]" />

                <div className="mb-6">
                  <span className="font-mono text-[10px] text-[#666] tracking-wide block mb-3">
                    [ DECISION BOUNDARY ]
                  </span>
                  <h3 className="text-xl md:text-2xl font-bold text-white mb-2">
                    {tournament.game}
                  </h3>
                  <p className="text-sm text-[#888]">{tournament.schedule}</p>
                </div>

                <div className="mb-6 flex-1">
                  <span className="font-mono text-[10px] text-[#666] tracking-wide block mb-2">
                    {tournament.mode}
                  </span>
                  <p className="text-sm text-[#888] leading-relaxed">
                    {tournament.description}
                  </p>
                </div>

                <OutlineButton
                  href="/dashboard/records"
                  fullWidth
                  className="text-xs py-2.5 mt-auto"
                >
                  Inspect directory
                </OutlineButton>
              </div>
            </FadeInOnScroll>
          ))}
        </div>
      </div>
    </section>
  );
};
