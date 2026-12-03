import { LandingNavbar } from '@/components/landing/LandingNavbar';
import { HeroSection } from '@/components/landing/HeroSection';
import { CapabilitiesMarquee } from '@/components/landing/CapabilitiesMarquee';
import { FeatureGridSection } from '@/components/landing/FeatureGridSection';
import { ScreenReaderIntelSection } from '@/components/landing/ScreenReaderIntelSection';
import { RepairWorkflowSection } from '@/components/landing/RepairWorkflowSection';
import { VerificationApprovalSection } from '@/components/landing/VerificationApprovalSection';
import { ArchitectureSection } from '@/components/landing/ArchitectureSection';
import { LandingFooter } from '@/components/landing/LandingFooter';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export function LandingPage() {
  useDocumentTitle('Understand Accessibility. Repair with Confidence');

  return (
    <div className="min-h-screen bg-[#060913] text-slate-100">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <LandingNavbar />

      <main id="main-content" tabIndex={-1}>
        <HeroSection />
        <CapabilitiesMarquee />
        <FeatureGridSection />
        <ScreenReaderIntelSection />
        <RepairWorkflowSection />
        <VerificationApprovalSection />
        <ArchitectureSection />
      </main>

      <LandingFooter />
    </div>
  );
}
