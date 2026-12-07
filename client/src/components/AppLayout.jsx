import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  ChevronRight,
  FolderInput,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { cx } from '../lib/cn';
import { Avatar, Badge, Brand, Spinner } from './ui';

function NavItem({ to, icon: Icon, children, onClick, end = false }) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) => cx('nav-item', isActive && 'nav-item-active')}
    >
      {({ isActive }) => (
        <>
          <Icon className={cx('h-[18px] w-[18px]', isActive ? 'text-emerald-400' : 'text-slate-400')} />
          <span className="flex-1">{children}</span>
          {isActive ? <ChevronRight className="h-3.5 w-3.5 text-slate-500" /> : null}
        </>
      )}
    </NavLink>
  );
}

function SidebarContent({ onNavigate }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [signingOut, setSigningOut] = useState(false);

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
    } catch (error) {
      toast.error(error.message || 'Could not sign out');
      setSigningOut(false);
    }
  };

  const isAdmin = user?.role === 'ADMIN';

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-5 pb-6 pt-6">
        <Brand dark />
        {onNavigate ? (
          <button
            type="button"
            onClick={onNavigate}
            className="rounded-lg p-2 text-slate-400 hover:bg-white/10 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        ) : null}
      </div>

      <nav className="flex-1 space-y-1 px-3" aria-label="Main navigation">
        <p className="px-3 pb-2 pt-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
          Workspace
        </p>
        <NavItem to="/" icon={LayoutDashboard} onClick={onNavigate} end>
          Dashboard
        </NavItem>
        <NavItem to="/shared" icon={FolderInput} onClick={onNavigate}>
          Shared with me
        </NavItem>

        {isAdmin ? (
          <>
            <p className="px-3 pb-2 pt-5 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-500">
              Administration
            </p>
            <NavItem to="/admin" icon={ShieldCheck} onClick={onNavigate} end>
              Admin console
            </NavItem>
            <NavItem to="/admin?tab=audit" icon={ScrollText} onClick={onNavigate}>
              Audit log
            </NavItem>
            <NavItem to="/admin?tab=users" icon={Users} onClick={onNavigate}>
              Users
            </NavItem>
          </>
        ) : null}
      </nav>

      <div className="px-3 pb-3">
        <div className="rounded-xl border border-white/10 bg-white/[0.04] p-3.5">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
            </span>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              Audit chain active
            </p>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            Every view, download and share is hash-chained and append-only.
          </p>
        </div>
      </div>

      <div className="border-t border-white/10 p-3">
        <div className="flex items-center gap-3 rounded-xl px-2 py-2">
          <Avatar name={user?.name} size="md" className="ring-2 ring-white/10" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">{user?.name}</p>
            <p className="truncate text-[11px] text-slate-400">{user?.email}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            disabled={signingOut}
            className="rounded-lg p-2 text-slate-400 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
            aria-label="Sign out"
            title="Sign out"
          >
            {signingOut ? <Spinner className="h-4 w-4" /> : <LogOut className="h-4 w-4" />}
          </button>
        </div>
        <div className="px-2 pb-1 pt-2">
          <Badge tone={isAdmin ? 'violet' : 'emerald'} className="bg-white/5 text-slate-300 ring-white/10">
            {isAdmin ? 'Administrator' : 'Member'}
          </Badge>
        </div>
      </div>
    </div>
  );
}

export default function AppLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const { user } = useAuth();

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[264px] flex-col bg-ink-950 bg-grid lg:flex">
        <SidebarContent />
      </aside>

      <header className="fixed inset-x-0 top-0 z-40 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur lg:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          className="rounded-lg p-2 text-slate-600 transition hover:bg-slate-100"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
        <Brand compact />
        <div className="ml-auto">
          <Avatar name={user?.name} size="sm" />
        </div>
      </header>

      {mobileOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 animate-fade-in bg-ink-950/60 backdrop-blur-sm"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="absolute inset-y-0 left-0 flex w-[286px] animate-slide-in flex-col bg-ink-950 bg-grid shadow-lift">
            <SidebarContent onNavigate={() => setMobileOpen(false)} />
          </aside>
        </div>
      ) : null}

      <main className="pt-16 lg:pl-[264px] lg:pt-0">
        <div className="mx-auto w-full max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
