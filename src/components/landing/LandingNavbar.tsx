import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Menu, X } from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { Button } from '@/components/ui/Button';

const ANCHOR_LINKS = [
  { href: '/#how-it-works', label: 'How It Works' },
  { href: '/#screen-reader-intelligence', label: 'Screen Reader Lab' },
  { href: '/#repair-workflow', label: 'AI Repair Workflow' },
  { href: '/#verification', label: 'Verification' },
];

export function LandingNavbar() {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/70 bg-[#060913]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
        <Link
          to="/"
          aria-label="AccessAble Home"
          className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-400"
        >
          <AccessAbleLogo size="md" />
        </Link>

        <nav aria-label="Primary landing navigation" className="hidden items-center gap-6 lg:flex">
          {ANCHOR_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-xs font-medium text-slate-300 transition-colors hover:text-white focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-400"
            >
              {link.label}
            </a>
          ))}
          <Link
            to="/research"
            className="text-xs font-medium text-slate-300 transition-colors hover:text-white focus-visible:rounded focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-indigo-400"
          >
            Research &amp; Methodology
          </Link>
        </nav>

        <div className="hidden items-center gap-2 lg:flex">
          <Button variant="ghost" size="sm" asChild>
            <Link to="/signin">Sign In</Link>
          </Button>
          <Button variant="secondary" size="sm" asChild>
            <Link to="/app/overview">Open Workspace</Link>
          </Button>
          <Button size="sm" asChild>
            <Link to="/app/assessments/new">
              Start Free Assessment
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </Button>
        </div>

        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0B1020] text-slate-200 lg:hidden focus-visible:outline-2 focus-visible:outline-indigo-400"
          aria-expanded={mobileOpen}
          aria-controls="landing-mobile-nav"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          onClick={() => setMobileOpen((prev) => !prev)}
        >
          {mobileOpen ? <X className="h-4 w-4" aria-hidden="true" /> : <Menu className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>

      {mobileOpen && (
        <nav
          id="landing-mobile-nav"
          aria-label="Mobile navigation"
          className="border-t border-slate-800/80 bg-[#0B1020] px-4 py-4 lg:hidden"
        >
          <div className="flex flex-col gap-2">
            {ANCHOR_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800/70"
              >
                {link.label}
              </a>
            ))}
            <Link
              to="/research"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800/70"
            >
              Research &amp; Methodology
            </Link>
            <div className="mt-2 flex flex-col gap-2 border-t border-slate-800 pt-3">
              <Button variant="outline" asChild>
                <Link to="/signin" onClick={() => setMobileOpen(false)}>
                  Sign In
                </Link>
              </Button>
              <Button variant="secondary" asChild>
                <Link to="/app/overview" onClick={() => setMobileOpen(false)}>
                  Open Workspace
                </Link>
              </Button>
              <Button asChild>
                <Link to="/app/assessments/new" onClick={() => setMobileOpen(false)}>
                  Start Free Assessment
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          </div>
        </nav>
      )}
    </header>
  );
}
