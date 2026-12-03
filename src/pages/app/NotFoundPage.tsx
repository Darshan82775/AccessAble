import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export function NotFoundPage() {
  useDocumentTitle('Page Not Found');

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#060913] px-4 text-center text-slate-100">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-indigo-500/35 bg-indigo-500/10 text-indigo-300">
        <Compass className="h-7 w-7" aria-hidden="true" />
      </div>
      <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">Route not found</h1>
      <p className="mt-2 max-w-md text-sm text-slate-400">
        The requested AccessAble route does not exist. Return to the public landing page or open
        the workspace overview.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button variant="secondary" asChild>
          <Link to="/">
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Landing Page
          </Link>
        </Button>
        <Button asChild>
          <Link to="/app/overview">Open Workspace</Link>
        </Button>
      </div>
    </main>
  );
}
