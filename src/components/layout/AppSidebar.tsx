import { useEffect } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { AccessAbleLogo } from '@/components/brand/AccessAbleLogo';
import { Tooltip } from '@/components/ui/Tooltip';
import { APP_NAV_ITEMS, NAV_GROUPS } from '@/config/navigation';
import { useAppState } from '@/state/AppStateContext';
import { cn } from '@/lib/utils';

function SidebarContent({ collapsed }: { collapsed: boolean }) {
  const { setMobileNavOpen, toggleSidebar } = useAppState();

  return (
    <div className="flex h-full flex-col bg-[#0B1020] text-slate-200">
      <div
        className={cn(
          'flex h-16 shrink-0 items-center border-b border-slate-800/80 px-3.5',
          collapsed ? 'justify-center' : 'justify-between',
        )}
      >
        <Link
          to="/"
          aria-label="AccessAble Landing Page"
          onClick={() => setMobileNavOpen(false)}
          className="rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-400"
        >
          <AccessAbleLogo size="sm" showWordmark={!collapsed} />
        </Link>

        {!collapsed && (
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Collapse sidebar"
            className="hidden h-7 w-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 lg:inline-flex focus-visible:outline-2 focus-visible:outline-indigo-400"
          >
            <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <nav
        aria-label="Application sections"
        className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4"
      >
        {NAV_GROUPS.map((group) => {
          const items = APP_NAV_ITEMS.filter((item) => item.group === group.id);
          return (
            <div key={group.id}>
              {!collapsed && (
                <p className="mb-1.5 px-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const linkElement = (
                    <NavLink
                      to={item.path}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-indigo-400',
                          collapsed && 'justify-center px-2',
                          isActive
                            ? 'bg-indigo-500/15 text-white ring-1 ring-inset ring-indigo-500/35'
                            : 'text-slate-300 hover:bg-slate-800/60 hover:text-white',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icon
                            className={cn(
                              'h-4 w-4 shrink-0',
                              isActive
                                ? 'text-indigo-300'
                                : 'text-slate-400 group-hover:text-slate-200',
                            )}
                            aria-hidden="true"
                          />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </>
                      )}
                    </NavLink>
                  );

                  return (
                    <li key={item.id}>
                      {collapsed ? (
                        <Tooltip content={item.label}>{linkElement}</Tooltip>
                      ) : (
                        linkElement
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {collapsed && (
        <div className="border-t border-slate-800/80 p-3">
          <Tooltip content="Expand sidebar">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label="Expand sidebar"
              className="hidden h-9 w-full items-center justify-center rounded-lg border border-slate-800 bg-[#060913] text-slate-300 hover:bg-slate-800 hover:text-white lg:flex focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}

export function AppSidebar() {
  const { sidebarCollapsed, mobileNavOpen, setMobileNavOpen } = useAppState();
  const { pathname } = useLocation();

  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname, setMobileNavOpen]);

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen, setMobileNavOpen]);

  return (
    <>
      {/* Desktop persistent collapsible sidebar */}
      <aside
        aria-label="Workspace sidebar"
        className={cn(
          'hidden shrink-0 border-r border-slate-800/80 transition-[width] duration-200 lg:block',
          sidebarCollapsed ? 'w-[68px]' : 'w-64',
        )}
      >
        <div className="sticky top-0 h-screen">
          <SidebarContent collapsed={sidebarCollapsed} />
        </div>
      </aside>

      {/* Mobile slide-over navigation drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden" role="dialog" aria-modal="true" aria-label="Workspace navigation">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-sm"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-slate-800 bg-[#0B1020]">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation drawer"
              className="absolute right-3 top-4 z-20 rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
            <SidebarContent collapsed={false} />
          </div>
        </div>
      )}
    </>
  );
}
