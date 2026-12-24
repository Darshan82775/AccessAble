import { Outlet } from 'react-router-dom';
import { AppSidebar } from './AppSidebar';
import { AppTopbar } from './AppTopbar';
import { RouteAnnouncer } from './RouteAnnouncer';
import { ToastRegion } from '@/components/ui/ToastRegion';
import { VisionSimulatorSvgDefs } from '@/components/VisionSimulatorFilters';

export function AppShell() {
  return (
    <div className="flex min-h-screen bg-[#060913] text-slate-100">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <RouteAnnouncer />
      <VisionSimulatorSvgDefs />
      <AppSidebar />

      <div className="flex min-w-0 flex-1 flex-col">
        <AppTopbar />
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 px-4 py-6 sm:px-6 lg:px-8 focus:outline-none"
        >
          <div className="mx-auto max-w-7xl">
            <Outlet />
          </div>
        </main>
      </div>

      <ToastRegion />
    </div>
  );
}
