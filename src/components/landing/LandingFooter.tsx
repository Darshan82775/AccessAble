import { Link } from 'react-router-dom';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';

export function LandingFooter() {
  return (
    <footer className="border-t border-slate-800/80 bg-[#060913] py-12">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-12">
          <div className="md:col-span-5">
            <AccessAbleLogo size="md" showTagline />
            <p className="mt-4 max-w-sm text-xs leading-relaxed text-slate-400">
              Understand Accessibility. Repair with Confidence. Built for teams who treat WCAG
              compliance and assistive-technology usability as core engineering quality.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Platform
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link to="/research" className="hover:text-slate-100">
                    Research &amp; Methodology
                  </Link>
                </li>
                <li>
                  <Link to="/signin" className="hover:text-slate-100">
                    Sign In
                  </Link>
                </li>
                <li>
                  <Link to="/signup" className="hover:text-slate-100">
                    Sign Up
                  </Link>
                </li>
                <li>
                  <Link to="/app/overview" className="hover:text-slate-100">
                    Workspace Overview
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Inspection &amp; Repair
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link to="/app/issues" className="hover:text-slate-100">
                    Issue Explorer
                  </Link>
                </li>
                <li>
                  <Link to="/app/ai-insights" className="hover:text-slate-100">
                    AI Insights
                  </Link>
                </li>
                <li>
                  <Link to="/app/screen-reader-lab" className="hover:text-slate-100">
                    Screen Reader Lab
                  </Link>
                </li>
                <li>
                  <Link to="/app/repairs" className="hover:text-slate-100">
                    Repair Workspace
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                Governance
              </h3>
              <ul className="mt-3 space-y-2 text-xs text-slate-400">
                <li>
                  <Link to="/app/verification" className="hover:text-slate-100">
                    Verification Centre
                  </Link>
                </li>
                <li>
                  <Link to="/app/reports" className="hover:text-slate-100">
                    Reports &amp; History
                  </Link>
                </li>
                <li>
                  <Link to="/app/github" className="hover:text-slate-100">
                    GitHub Connections
                  </Link>
                </li>
                <li>
                  <Link to="/app/settings" className="hover:text-slate-100">
                    Settings
                  </Link>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-slate-800/80 pt-6 text-xs text-slate-400 sm:flex-row sm:items-center">
          <p>&copy; {new Date().getFullYear()} AccessAble. Research-informed accessibility engineering.</p>
          <p>Built with semantic HTML, keyboard navigation, and reduced-motion support.</p>
        </div>
      </div>
    </footer>
  );
}
