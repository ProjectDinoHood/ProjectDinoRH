import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { OutlineButton } from '@/components/shared/OutlineButton';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import { useI18n } from '@/i18n';

export const TournamentsSection: React.FC = () => {
  const { text } = useI18n();
  const tournaments = [
    {
      game: text('DIRECTORY INCLUSION', '目录收录'),
      schedule: text('Approved public contract', '允许列表中的公开合约'),
      mode: text('SOURCE-BASED', '基于来源'),
      description: text(
        'A token appears only when its contract and source references are present in the approved directory. Inclusion alone does not mean it is tradable.',
        '只有当代币合约及其来源引用均存在于允许列表中的目录时，该代币才会显示。仅被目录收录并不代表可以交易。'
      )
    },
    {
      game: text('ECONOMIC QUALIFICATION', '交易条件审核'),
      schedule: text('Fresh venue evidence', '最新交易场所证据'),
      mode: text('FAIL-CLOSED', '异常时默认拒绝'),
      description: text(
        'Fresh, complete, non-conflicting venue evidence must satisfy the approved release policy before an asset may enter an economic flow.',
        '最新、完整且不存在冲突的交易场所证据必须满足经批准的发布策略，资产才能进入交易流程。'
      )
    },
    {
      game: text('USER ELIGIBILITY', '用户交易资格'),
      schedule: text('Independent handoff', '独立资格交接'),
      mode: text('SESSION-BOUND', '仅限当前会话'),
      description: text(
        'User eligibility is established separately and scoped to one protected session. DINO stores no private eligibility evidence or raw provider payload.',
        '用户交易资格通过独立流程确定，并且仅适用于一个受保护会话。DINO 不存储任何私密资格证明或提供商的原始响应数据。'
      )
    },
    {
      game: text('UNAVAILABLE', '不可用'),
      schedule: text('Missing, stale, or conflicting', '缺失、过期或存在冲突'),
      mode: text('NO ACTION', '禁止操作'),
      description: text(
        'If any required source is missing, stale, conflicting, or unsupported, DINO shows the state and prevents transaction preparation.',
        '如果任何必要来源缺失、过期、存在冲突或不受支持，DINO 会显示相应状态并阻止交易准备。'
      )
    }
  ];
  return (
    <section id="tournaments" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <div className="grid lg:grid-cols-2 gap-8 lg:gap-16 mb-12 lg:mb-16">
          <FadeInOnScroll>
            <SectionLabel
              text={text('ELIGIBILITY BOUNDARIES', '资格审核边界')}
            />
          </FadeInOnScroll>
          <FadeInOnScroll delay={0.1}>
            <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-white uppercase">
              {text(
                'Being listed is not the same as being qualified, and neither is the same as a user being eligible.',
                '被目录收录不等于满足交易条件，而这两者也都不等于用户具备交易资格。'
              )}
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
                    [ {text('DECISION BOUNDARY', '决策边界')} ]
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
                  {text('Inspect directory', '查看目录')}
                </OutlineButton>
              </div>
            </FadeInOnScroll>
          ))}
        </div>
      </div>
    </section>
  );
};
