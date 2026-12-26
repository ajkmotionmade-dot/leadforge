import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bot, CalendarDays, Compass, LayoutDashboard, LogOut, Map, Menu, Settings, SquareKanban, Users, X } from 'lucide-react';
import { post } from '../lib/api';
import { Logo } from '../pages/AuthScreen';
import { HuntBanner } from './FindLeads';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/leads', label: 'Leads', icon: Users },
  { to: '/pipeline', label: 'Pipeline', icon: SquareKanban },
  { to: '/map', label: 'Map', icon: Map },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/hermes', label: 'Hermes', icon: Bot },
  { to: '/atlas', label: 'Atlas', icon: Compass },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout({ username, children }: { username: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const qc = useQueryClient();

  useEffect(() => setOpen(false), [location.pathname]);

  async function logout() {
    await post('/auth/logout').catch(() => {});
    qc.clear();
    await qc.invalidateQueries({ queryKey: ['auth'] });
  }

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 px-3">
      {NAV.map(({ to, label, icon: Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${
              isActive ? 'bg-forge-500/10 text-forge-300' : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'
            }`
          }
        >
          <Icon className="h-4 w-4" />
          {label}
        </NavLink>
      ))}
    </nav>
  );

  const footer = (
    <div className="border-t border-ink-700/70 p-3">
      <div className="flex items-center justify-between rounded-lg px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-medium">{username}</div>
          <div className="text-xs text-ink-400">Signed in</div>
        </div>
        <button onClick={logout} className="rounded-md p-2 text-ink-400 hover:bg-ink-800 hover:text-ink-100" title="Log out" aria-label="Log out">
          <LogOut className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  const brand = (
    <div className="flex items-center gap-2.5 px-6 py-5">
      <Logo className="h-7 w-7" />
      <span className="text-lg font-semibold tracking-tight">LeadForge</span>
    </div>
  );

  return (
    <div className="flex min-h-full">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r border-ink-700/70 bg-ink-900 lg:flex">
        {brand}
        {nav}
        {footer}
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-[1100] lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-ink-700 bg-ink-900">
            <div className="flex items-center justify-between pr-3">
              {brand}
              <button onClick={() => setOpen(false)} className="rounded-md p-2 text-ink-400 hover:bg-ink-800" aria-label="Close menu">
                <X className="h-5 w-5" />
              </button>
            </div>
            {nav}
            {footer}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-[1000] flex items-center gap-3 border-b border-ink-700/70 bg-ink-900/90 px-4 py-3 backdrop-blur lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-md p-1.5 text-ink-300 hover:bg-ink-800" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <Logo className="h-6 w-6" />
          <span className="font-semibold">LeadForge</span>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <HuntBanner />
          {children}
        </main>
      </div>
    </div>
  );
}
