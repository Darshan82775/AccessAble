import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell,
  ChevronRight,
  Command,
  LogIn,
  LogOut,
  Menu,
  Search,
  Server,
  Settings,
  User,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/DropdownMenu';
import { Input } from '@/components/ui/Input';
import { APP_NAV_ITEMS, getNavItemByPath } from '@/config/navigation';
import { useAppState } from '@/state/AppStateContext';
import { useAuth } from '@/state/AuthContext';

export function AppTopbar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { setMobileNavOpen, backendHealth } = useAppState();
  const { user, statusLabel, signOut } = useAuth();
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');

  const currentItem = getNavItemByPath(pathname);
  const gatewayConnected = backendHealth.apiGateway === 'connected';

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const filteredRoutes = APP_NAV_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(commandQuery.toLowerCase()) ||
      item.description.toLowerCase().includes(commandQuery.toLowerCase()),
  );

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-4 border-b border-slate-800/80 bg-[#060913]/85 px-4 backdrop-blur-xl sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          aria-label="Open navigation menu"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-[#0B1020] text-slate-200 hover:bg-slate-800 lg:hidden focus-visible:outline-2 focus-visible:outline-indigo-400"
        >
          <Menu className="h-4 w-4" aria-hidden="true" />
        </button>

        {/* Breadcrumb navigation */}
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
          <Link
            to="/app/overview"
            className="hidden text-slate-400 transition-colors hover:text-slate-100 sm:inline"
          >
            AccessAble
          </Link>
          <ChevronRight className="hidden h-3.5 w-3.5 text-slate-600 sm:inline" aria-hidden="true" />
          <span className="truncate font-medium text-slate-100">
            {currentItem?.label ?? 'Workspace'}
          </span>
        </nav>
      </div>

      <div className="flex items-center gap-2.5">
        {/* Quick navigation / command palette button */}
        <button
          type="button"
          onClick={() => setCommandOpen(true)}
          className="inline-flex h-8 items-center gap-2 rounded-lg border border-slate-800 bg-[#0B1020] px-2.5 text-xs text-slate-400 transition-colors hover:border-slate-700 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-indigo-400"
        >
          <Search className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden md:inline">Jump to route...</span>
          <kbd className="hidden items-center gap-0.5 rounded border border-slate-700 bg-[#060913] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 sm:inline-flex">
            <Command className="h-2.5 w-2.5" aria-hidden="true" />K
          </kbd>
        </button>

        {/* Backend status pill */}
        <Link
          to="/app/settings"
          className="hidden items-center gap-1.5 rounded-full border border-slate-800 bg-[#0B1020] px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-slate-700 sm:inline-flex"
          title="Inspect backend integration status"
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              gatewayConnected ? 'bg-emerald-400' : 'bg-amber-400'
            }`}
            aria-hidden="true"
          />
          <span>{gatewayConnected ? 'API Connected' : 'API Not Connected'}</span>
        </Link>

        {/* Notifications area */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Notifications"
              className="relative inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-[#0B1020] text-slate-300 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-80">
            <DropdownMenuLabel>System Notifications</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <div className="px-3 py-4 text-center">
              <p className="text-xs font-medium text-slate-200">No live notifications</p>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                Assessment events, repair approvals, and verification alerts will appear here once
                connected to the Express + Supabase event stream.
              </p>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Profile menu */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label="Account menu"
              className="inline-flex h-8 items-center gap-2 rounded-lg border border-slate-800 bg-[#0B1020] px-2.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-700 hover:text-white focus-visible:outline-2 focus-visible:outline-indigo-400"
            >
              <User className="h-3.5 w-3.5 text-indigo-300" aria-hidden="true" />
              <span className="hidden sm:inline">
                {user ? user.displayName : 'Local Workspace'}
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-64">
            <DropdownMenuLabel>Identity &amp; Session</DropdownMenuLabel>
            <div className="px-2.5 py-1.5">
              <p className="text-xs font-medium text-slate-100">
                {user ? user.email : 'No active user session'}
              </p>
              <Badge tone="amber" className="mt-1.5">
                {statusLabel}
              </Badge>
            </div>
            <DropdownMenuSeparator />
            {!user ? (
              <DropdownMenuItem onSelect={() => navigate('/signin')}>
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                Sign In / Create Account
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onSelect={() => void signOut()}>
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign Out
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => navigate('/app/settings')}>
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Workspace &amp; Integration Settings
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate('/app/github')}>
              <Server className="h-3.5 w-3.5" aria-hidden="true" />
              GitHub App Status
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Route Quick Switcher Dialog */}
      <Dialog open={commandOpen} onOpenChange={setCommandOpen}>
        <DialogContent className="max-w-xl p-0 overflow-hidden">
          <DialogHeader className="border-b border-slate-800 px-4 py-3">
            <DialogTitle className="text-sm">Navigate AccessAble Workspace</DialogTitle>
            <DialogDescription className="text-xs">
              Jump directly to any of the 11 dedicated application views.
            </DialogDescription>
          </DialogHeader>
          <div className="p-3">
            <Input
              value={commandQuery}
              onChange={(e) => setCommandQuery(e.target.value)}
              placeholder="Filter pages by name or capability..."
              aria-label="Filter application pages"
              autoFocus
            />
            <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {filteredRoutes.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setCommandOpen(false);
                        setCommandQuery('');
                        navigate(item.path);
                      }}
                      className="flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-indigo-500/15 focus-visible:outline-2 focus-visible:outline-indigo-400"
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-indigo-300" aria-hidden="true" />
                      <div>
                        <p className="text-xs font-semibold text-slate-100">{item.label}</p>
                        <p className="text-[11px] text-slate-400">{item.description}</p>
                      </div>
                    </button>
                  </li>
                );
              })}
              {filteredRoutes.length === 0 && (
                <li className="px-3 py-6 text-center text-xs text-slate-400">
                  No matching workspace pages found.
                </li>
              )}
            </ul>
          </div>
        </DialogContent>
      </Dialog>
    </header>
  );
}
