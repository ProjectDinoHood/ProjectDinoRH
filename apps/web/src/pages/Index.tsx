import { Navbar } from '@/components/layout/Navbar';
import { Footer } from '@/components/layout/Footer';
import { HeroSection } from '@/components/sections/HeroSection';
import { GlyphGrid } from '@/components/shared/GlyphGrid';
import { AboutSection } from '@/components/sections/AboutSection';
import { StatsSection } from '@/components/sections/StatsSection';
import { HowItWorksSection } from '@/components/sections/HowItWorksSection';
import { ThreeLayerArchitectureSection } from '@/components/sections/ThreeLayerArchitectureSection';
import { TournamentsSection } from '@/components/sections/TournamentsSection';
import { PartnersSection } from '@/components/sections/PartnersSection';
import { ProductsSection } from '@/components/sections/ProductsSection';
import { TokenomicsSection } from '@/components/sections/TokenomicsSection';
import { StreamsSection } from '@/components/sections/StreamsSection';
import { X402PricingSection } from '@/components/sections/X402PricingSection';
import { ComparisonSection } from '@/components/sections/ComparisonSection';
import { TeamSection } from '@/components/sections/TeamSection';
import { RoadmapSection } from '@/components/sections/RoadmapSection';
import { FAQSection } from '@/components/sections/FAQSection';
import { DownloadStripSection } from '@/components/sections/DownloadStripSection';
import { CTASection } from '@/components/sections/CTASection';

const Index = () => {
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-background text-foreground">
      {/* Site-wide glyph grid fixed backdrop (behind hero + all sections). */}
      <div className="fixed inset-0 z-0 pointer-events-none">
        <GlyphGrid className="w-full h-full" opacity={0.45} />
      </div>
      <Navbar />
      <main className="relative z-10">
        <HeroSection />
        <AboutSection />
        <StatsSection />
        <HowItWorksSection />
        <ThreeLayerArchitectureSection />
        <TournamentsSection />
        <PartnersSection />
        <ProductsSection />
        <TokenomicsSection />
        <StreamsSection />
        <X402PricingSection />
        <ComparisonSection />
        <TeamSection />
        <RoadmapSection />
        <FAQSection />
        <DownloadStripSection />
        <CTASection />
      </main>
      <Footer />
    </div>
  );
};

export default Index;
