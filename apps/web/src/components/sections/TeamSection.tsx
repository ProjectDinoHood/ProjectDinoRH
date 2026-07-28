import React from 'react';
import { SectionLabel } from '@/components/shared/SectionLabel';
import { FadeInOnScroll } from '@/components/shared/FadeInOnScroll';
import { CornerMarkers } from '@/components/shared/CornerMarkers';
import tierViewer from '@/assets/tier-viewer.png.asset.json';
import tierVerifier from '@/assets/tier-verifier.png.asset.json';
import tierAuthParticipant from '@/assets/tier-auth-participant.png.asset.json';
import tierOrganization from '@/assets/tier-organization.png.asset.json';
import { useI18n } from '@/i18n';

const teamMembers = [
  {
    name: 'DIRECTORY SOURCES',
    nameZh: '目录数据来源',
    role: 'Publish approved public contract evidence',
    roleZh: '发布允许列表中的公开合约证据',
    image: tierViewer.url
  },
  {
    name: 'USER WALLET',
    nameZh: '用户钱包',
    role: 'Connect · review · sign · broadcast',
    roleZh: '连接 · 审核 · 签名 · 广播',
    image: tierVerifier.url
  },
  {
    name: 'ON-CHAIN DEX',
    nameZh: '链上 DEX',
    role: 'Quote and execute existing liquidity',
    roleZh: '对现有流动性进行报价和执行',
    image: tierAuthParticipant.url
  },
  {
    name: 'DINO INTERFACE',
    nameZh: 'DINO 界面',
    role: 'Validate · quote · prepare bounded request',
    roleZh: '验证 · 报价 · 准备范围明确的请求',
    image: tierOrganization.url
  }
];

export const TeamSection: React.FC = () => {
  const { text } = useI18n();
  return (
    <section id="team" className="relative py-24 lg:py-32 bg-black">
      <div className="max-w-[1400px] mx-auto px-6 lg:px-10">
        {/* Header */}
        <FadeInOnScroll className="mb-12 lg:mb-16">
          <SectionLabel
            text={text('RESPONSIBILITY MAP', '职责分工')}
            className="mb-4"
          />
          <h2 className="text-2xl md:text-3xl lg:text-4xl font-bold leading-tight text-white uppercase max-w-3xl">
            {text(
              'Four roles. One clear boundary. No shared custody or hidden signing authority.',
              '四类角色，一条清晰边界。不存在共同托管或隐藏的签名权限。'
            )}
          </h2>
        </FadeInOnScroll>

        {/* Team Grid */}
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {teamMembers.map((member, index) => (
            <FadeInOnScroll key={member.name} delay={0.1 * index}>
              <div className="relative group border border-[#222] hover:border-[#0a0a0a] transition-colors duration-300 bg-background">
                <CornerMarkers color="text-transparent group-hover:text-[#555] transition-colors duration-300" />

                {/* Image */}
                <div className="relative aspect-[4/5] overflow-hidden bg-[#fbf5ee] flex items-center justify-center">
                  <img
                    src={member.image}
                    alt={text(member.name, member.nameZh)}
                    loading="lazy"
                    className="w-full h-full object-contain p-4"
                  />
                  <div className="absolute bottom-2 left-2 font-mono text-[10px] text-[#0a0a0a]/70 tracking-[0.3em]">
                    {text('TIER', '层级')} 0{index + 1}
                  </div>
                </div>

                {/* Info */}
                <div className="p-4">
                  <h3 className="text-sm font-bold text-white tracking-wide mb-1">
                    {text(member.name, member.nameZh)}
                  </h3>
                  <p className="font-mono text-xs text-[#666] tracking-wide">
                    {text(member.role, member.roleZh)}
                  </p>
                </div>
              </div>
            </FadeInOnScroll>
          ))}
        </div>
      </div>
    </section>
  );
};
