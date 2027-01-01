'use client';

import clsx from 'clsx';
import { BrandLogo, BrandSplash, BrandSymbol } from '@/components/brand-mark';
import { Bell, ChevronDown, LogOut, Menu, Moon, Plus, Search, Sun, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { api, post, refresh, setUnauthorizedHandler, useApi } from '@/lib/api';
import { clearOutboxErrors, flushOutbox, useOutbox } from '@/lib/outbox';
import { canOpen, NAV_GROUPS, navFor, RIBBON_GROUPS, stageForPath } from './nav';
import { CommandPalette, QuickAdd } from './palette';
import { Button, useToast } from './ui';
import { uxRibbon, uxV5 } from './ux-v5-flag';
import { WorkspaceBar, WorkspaceSwitch } from '@/lib/workspace';

const MOBILE_PRIMARY = ['/', '/today', '/production', '/library'];
const MOBILE_V5 = ['/', '/comfy', '/production', '/publishing'];
const MOBILE_RIBBON = ['/', '/content', '/production', '/publishing'];

export function useMe() {
  return useApi<{
    user: any;
    organization: any;
    setup: { step: string; completedAt: string | null; steps: string[] };
  }>('/me', { shouldRetryOnError: false, revalidateOnFocus: false });
}

function isActive(path: string, href: string) {
  return href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`);
}

function NavLink({
  href,
  active,
  v5,
  ribbon,
  stage,
  label,
  extra,
  children,
}: {
  href: string;
  active: boolean;
  v5: boolean;
  ribbon?: boolean;
  stage?: string;
  label: string;
  extra?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      data-stage={ribbon ? stage : undefined}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'relative flex items-center gap-[10px] rounded-[9px] px-2.5 text-[13px]',
        ribbon ? 'py-1.5' : 'py-2.5 text-sm font-semibold',
        active
          ? ribbon
            ? 'kk-nav-active'
            : v5
              ? 'v6-nav-on bg-panel2 font-medium text-[color:var(--nav)]'
              : 'bg-accent/15 font-medium text-accent'
          : ribbon
            ? 'font-medium text-muted hover:bg-panel2 hover:text-text'
            : 'text-muted hover:bg-panel2 hover:text-text',
      )}
    >
      {children}
      <span className="truncate">{label}</span>
      {extra}
    </Link>
  );
}

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  useEffect(() => {
    const root = document.documentElement;
    if (uxRibbon()) root.dataset.ux = 'ribbon';
    else if (uxV5()) root.dataset.ux = 'v5';
    else delete root.dataset.ux;
    setTheme((root.dataset.theme as 'light' | 'dark') ?? 'light');
  }, []);
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      onClick={() => {
        const next = theme === 'dark' ? 'light' : 'dark';
        document.documentElement.dataset.theme = next;
        localStorage.setItem('cos-theme', next);
        const ribbon = uxRibbon();
        document
          .querySelector('meta[name="theme-color"]')
          ?.setAttribute(
            'content',
            next === 'dark' ? (ribbon ? '#0c101b' : '#101816') : ribbon ? '#f6f8fc' : '#f7f7f3',
          );
        setTheme(next);
      }}
    >
      {theme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
}

function OfflineSyncBanner() {
  const box = useOutbox();
  if (!box.count && !box.note) return null;
  const waiting =
    box.count === 1 ? '1 change is saved on this phone.' : `${box.count} changes are saved on this phone.`;
  return (
    <div className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-sm">
      {box.syncing
        ? 'Saving to Creator OS…'
        : box.note
          ? box.note
          : box.online
            ? `${waiting} Waiting to sync.`
            : `${waiting} They will sync when you are back online.`}
      {box.note ? (
        <button
          className="ml-2 font-medium text-accent underline"
          onClick={() => {
            clearOutboxErrors();
            void flushOutbox(true);
          }}
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

function NotificationBell() {
  const { data, mutate } = useApi<any[]>('/notifications', {
    query: { unreadOnly: true, limit: 20 },
    refreshInterval: 60_000,
  });
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const unread = data?.length ?? 0;
  return (
    <div className="relative">
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        className="relative shrink-0"
        onClick={() => setOpen((o) => !o)}
      >
        <Bell className="size-4" />
        {unread > 0 && (
          <span
            className={clsx(
              'grid place-items-center rounded-full px-1 font-bold leading-none text-white',
              uxRibbon()
                ? 'absolute -top-0.5 -right-1 h-4 min-w-4 border border-panel bg-[#df2c91] text-[8.5px]'
                : 'absolute top-0.5 right-0.5 min-w-4 bg-bad text-[10px] font-semibold',
            )}
          >
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </Button>
      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div className="fixed inset-x-3 z-50 max-h-[70dvh] overflow-hidden rounded-xl border border-border bg-panel text-text shadow-xl top-[calc(env(safe-area-inset-top)+4.5rem)] md:inset-x-auto md:right-3 md:w-[22rem]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-2">
                <span className="flex items-center gap-2 text-sm font-semibold">
                  Notifications
                  <Link
                    href="/notifications"
                    className="text-xs font-medium text-accent"
                    onClick={() => setOpen(false)}
                  >
                    Open page
                  </Link>
                </span>
                {unread > 0 && (
                  <button
                    className="text-xs text-accent"
                    onClick={async () => {
                      await post('/notifications/read', { ids: 'all' });
                      await mutate();
                    }}
                  >
                    Mark all read
                  </button>
                )}
              </div>
              <ul className="max-h-80 divide-y divide-border overflow-y-auto">
                {(data ?? []).length === 0 && (
                  <li className="p-4 text-sm text-muted">Nothing new. Quiet is good.</li>
                )}
                {(data ?? []).map((n) => (
                  <li key={n.id}>
                    <button
                      className="block w-full px-3 py-2 text-left hover:bg-panel2"
                      onClick={async () => {
                        await post('/notifications/read', { ids: [n.id] });
                        await mutate();
                        setOpen(false);
                        if (n.deepLink) router.push(n.deepLink);
                      }}
                    >
                      <div className="text-sm font-medium">{n.title}</div>
                      {n.body && <div className="text-xs text-muted">{n.body}</div>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </>,
          document.body,
        )}
    </div>
  );
}

function useInstalledApp() {
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    const nav = navigator as Navigator & { standalone?: boolean };
    setInstalled(nav.standalone === true || window.matchMedia('(display-mode: standalone)').matches);
  }, []);
  return installed;
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const toast = useToast();
  const me = useMe();
  const role: string | undefined = me.data?.user?.role;
  const nav = navFor(role);
  const v5 = uxV5();
  const ribbon = uxRibbon();
  const styled = v5 || ribbon;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [systemOpen, setSystemOpen] = useState(false);
  const installed = useInstalledApp();

  const gotoAuth = useCallback(async () => {
    try {
      const s = await api<{ initialized: boolean }>('/setup/status', { silent401: true });
      router.replace(s.initialized ? `/login?next=${encodeURIComponent(path)}` : '/setup');
    } catch {
      router.replace('/login');
    }
  }, [router, path]);

  useEffect(() => {
    setUnauthorizedHandler(() => void gotoAuth());
    return () => setUnauthorizedHandler(null);
  }, [gotoAuth]);

  useEffect(() => {
    if (me.error?.status === 401) void gotoAuth();
  }, [me.error, gotoAuth]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => setMoreOpen(false), [path]);

  if (me.isLoading && !me.data)
    return (
      <div className="grid min-h-dvh place-items-center">
        <BrandSplash label="Opening Creator OS" />
      </div>
    );
  if (!me.data) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center text-sm text-muted">
        {me.error && me.error.status !== 401 ? (
          <div>
            <p className="mb-3 text-text">{me.error.message}</p>
            <Button onClick={() => void me.mutate()}>Retry</Button>
          </div>
        ) : (
          <BrandSplash label="Checking your session" />
        )}
      </div>
    );
  }

  const setupIncomplete = !me.data.setup.completedAt;
  const logout = async () => {
    try {
      await post('/auth/logout');
    } catch (e) {
      toast.error(e);
    }
    await refresh();
    router.replace('/login');
  };

  const labelOf = (n: (typeof nav)[number]) => (ribbon ? n.ribbon : v5 ? n.v5 : n.label);
  const mobileHrefs = ribbon ? MOBILE_RIBBON : v5 ? MOBILE_V5 : MOBILE_PRIMARY;
  const mobileNav = mobileHrefs
    .map((href) => nav.find((n) => n.href === href))
    .filter((n): n is (typeof nav)[number] => Boolean(n));
  const currentStage = stageForPath(path);
  const systemActive = ['/storage', '/integrations', '/settings'].some(
    (href) => path === href || path.startsWith(`${href}/`),
  );
  const showSystem = systemOpen || systemActive;

  return (
    <div
      className={clsx(
        'min-h-dvh md:grid',
        ribbon ? 'md:grid-cols-[248px_1fr]' : v5 ? 'md:grid-cols-[238px_1fr]' : 'md:grid-cols-[15rem_1fr]',
      )}
    >
      {/* Desktop sidebar */}
      <aside
        className={clsx(
          'sticky top-0 hidden h-dvh flex-col border-r border-border bg-panel md:flex',
          styled ? 'px-[12px] pt-2' : '',
        )}
      >
        <Link href="/" className={clsx('block', styled ? 'px-2 pb-2' : 'px-4 py-4')}>
          {installed ? (
            <BrandSymbol className="size-9" />
          ) : (
            <BrandLogo className={ribbon ? 'h-11' : v5 ? 'h-14' : 'h-12'} />
          )}
        </Link>
        <nav aria-label="Main" className="flex-1 space-y-0.5 overflow-y-auto px-1 pb-2">
          {ribbon
            ? RIBBON_GROUPS.map((group) => {
                const items = nav.filter((n) => n.stage === group.id);
                if (!items.length) return null;
                return (
                  <div key={group.id} data-stage={group.id} className="mb-2.5">
                    {group.collapsible ? (
                      <button
                        type="button"
                        aria-expanded={showSystem}
                        onClick={() => setSystemOpen((open) => !open)}
                        className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted hover:bg-panel2"
                      >
                        <span className="kk-stage-dot" aria-hidden />
                        <span>{group.label}</span>
                        <ChevronDown
                          className={clsx('ml-auto size-3.5 transition', !showSystem && '-rotate-90')}
                          aria-hidden
                        />
                      </button>
                    ) : group.label ? (
                      <div className="flex items-center gap-1.5 px-2.5 pt-1.5 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[color:var(--sc-text)]">
                        <span className="kk-stage-dot" aria-hidden />
                        {group.label}
                      </div>
                    ) : null}
                    {!group.collapsible || showSystem ? (
                      <div className="space-y-0.5">
                        {items.map((n) => (
                          <NavLink
                            key={n.href}
                            href={n.href}
                            active={isActive(path, n.href)}
                            v5={false}
                            ribbon
                            stage={n.stage}
                            label={n.ribbon}
                          >
                            <n.icon className="size-4 shrink-0" aria-hidden />
                          </NavLink>
                        ))}
                      </div>
                    ) : null}
                  </div>
                );
              })
            : v5
              ? NAV_GROUPS.map((group, groupIndex) => {
                  const order = [
                    '/',
                    '/today',
                    '/content',
                    '/production',
                    '/comfy',
                    '/library',
                    '/publishing',
                    '/calendar',
                  ];
                  const items = nav
                    .filter((n) => n.group === group.id)
                    .sort((a, b) => order.indexOf(a.href) - order.indexOf(b.href));
                  if (!items.length) return null;
                  return (
                    <div key={group.id} className="mb-3">
                      <div
                        className={clsx(
                          'px-3 pb-2 text-[10px] font-extrabold uppercase tracking-[0.14em] text-[#a0aca3]',
                          groupIndex === 0 ? 'pt-2' : 'pt-[18px]',
                        )}
                      >
                        {group.label}
                      </div>
                      {items.map((n) => (
                        <NavLink
                          key={n.href}
                          href={n.href}
                          active={isActive(path, n.href)}
                          v5={v5}
                          label={n.v5}
                        >
                          <n.icon className="size-4" aria-hidden />
                        </NavLink>
                      ))}
                    </div>
                  );
                })
              : nav.map((n) => (
                  <NavLink
                    key={n.href}
                    href={n.href}
                    active={isActive(path, n.href)}
                    v5={false}
                    label={n.label}
                  >
                    <n.icon className="size-4" aria-hidden />
                  </NavLink>
                ))}
        </nav>
        <div className="border-t border-border p-3 text-xs text-muted">
          <div className="flex items-center gap-2">
            <span
              className={clsx(
                'grid size-8 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                ribbon ? 'kk-ribbon-btn' : 'bg-[#193d37] text-[#f7ceab]',
              )}
            >
              {String(me.data.user.name ?? 'C')
                .split(' ')
                .slice(0, 2)
                .map((p: string) => p[0])
                .join('')
                .toUpperCase()}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-text">{me.data.user.name}</span>
              <span className="block truncate">
                {me.data.user.role === 'OWNER' ? 'Owner' : me.data.user.role}
              </span>
            </span>
          </div>
        </div>
      </aside>

      <div className="min-w-0">
        <header
          className={clsx(
            'sticky top-0 z-30 border-b border-border backdrop-blur',
            ribbon ? 'relative bg-panel/92' : v5 ? 'bg-bg/95' : 'bg-panel/95',
          )}
        >
          {ribbon ? <div className="kk-ribbon-bar" aria-hidden /> : null}
          <div className="safe-top md:hidden" />
          <div
            className={clsx(
              'flex flex-wrap items-center gap-1.5 md:flex-nowrap md:gap-3',
              styled ? 'min-h-[64px] px-3 py-2 md:px-[28px]' : 'px-3 py-2 md:px-6',
            )}
          >
            <Link href="/" className="mr-1 md:hidden" aria-label="Home">
              {installed || ribbon ? <BrandSymbol className="size-8" /> : <BrandLogo className="h-11" />}
            </Link>
            {styled && <WorkspaceBar canCreate={role === 'OWNER' || role === 'EDITOR'} />}
            <button
              onClick={() => setPaletteOpen(true)}
              aria-label="Search workspace"
              className={clsx(
                'flex min-h-10 min-w-0 items-center gap-2 overflow-hidden border border-border px-3 text-left text-sm text-muted',
                styled
                  ? 'order-last basis-full flex-1 rounded-[10px] bg-panel2/70 md:order-none md:ml-auto md:w-[240px] md:flex-none md:basis-auto'
                  : 'flex-1 rounded-full bg-bg md:max-w-md',
              )}
            >
              <Search className="size-4 shrink-0" aria-hidden />
              <span className="flex-1 truncate">{styled ? 'Search workspace' : 'Search everything…'}</span>
              <kbd className="hidden rounded border border-border bg-panel px-1.5 text-[10px] md:inline">
                Ctrl K
              </kbd>
            </button>
            <div className="ml-auto flex shrink-0 items-center gap-0.5 md:ml-0 md:gap-2">
              {ribbon ? (
                <span className="hidden items-center gap-1.5 rounded-full border border-[color:var(--stage-produce-border)] bg-[color:var(--stage-produce-soft)] px-2.5 py-1 text-[11px] font-semibold text-[color:var(--stage-produce-text)] xl:inline-flex">
                  Ribbon Preview
                </span>
              ) : null}
              {!styled && (
                <Button variant="primary" size="sm" onClick={() => setAddOpen(true)} aria-label="Quick add">
                  <Plus className="size-4" /> <span className="hidden sm:inline">Quick add</span>
                </Button>
              )}
              <NotificationBell />
              <ThemeToggle />
              {styled && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setAddOpen(true)}
                  aria-label="Quick add"
                  className={
                    ribbon
                      ? 'kk-ribbon-btn !rounded-[10px] !px-3.5'
                      : '!rounded-[10px] !bg-[#233f36] !px-4 !text-white'
                  }
                >
                  <Plus className="size-4" /> <span className="hidden sm:inline">New</span>
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={logout}
                aria-label="Sign out"
                className="hidden md:inline-flex"
              >
                <LogOut className="size-4" />
              </Button>
            </div>
          </div>
        </header>

        <OfflineSyncBanner />

        {setupIncomplete && path !== '/setup' && (
          <div className="border-b border-warn/30 bg-warn/10 px-4 py-2 text-sm">
            Setup isn't finished.{' '}
            <Link href="/setup" className="font-medium text-accent underline">
              Continue setup
            </Link>
          </div>
        )}

        <main
          id="main"
          className={clsx(
            'mx-auto w-full p-3 pb-28 md:pb-10',
            styled ? 'max-w-[1460px] md:px-7 md:py-6' : 'max-w-7xl md:p-6',
          )}
        >
          {ribbon && path !== '/' && canOpen(role, path) ? (
            <div className="mb-2.5">
              <span className="kk-stage-crumb" data-stage={currentStage.stage}>
                <span className="kk-stage-dot" aria-hidden />
                {currentStage.label}
              </span>
            </div>
          ) : null}
          {canOpen(role, path) ? (
            children
          ) : (
            <p className="text-sm text-muted">This section is only available to the owner.</p>
          )}
        </main>
      </div>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Primary"
        className="safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-panel md:hidden"
      >
        {mobileNav.map((n) => (
          <Link
            key={n.href}
            href={n.href}
            data-stage={ribbon ? n.stage : undefined}
            aria-current={isActive(path, n.href) ? 'page' : undefined}
            className={clsx(
              'flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px]',
              isActive(path, n.href)
                ? ribbon
                  ? 'font-semibold text-[color:var(--sc-text)]'
                  : v5
                    ? 'text-[color:var(--nav)]'
                    : 'text-accent'
                : 'text-muted',
            )}
          >
            <n.icon className="size-5" aria-hidden />
            {n.href === '/comfy' ? 'Studio' : labelOf(n).split(' ')[0]}
          </Link>
        ))}
        <button
          onClick={() => setMoreOpen(true)}
          className="flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] text-muted"
          aria-label="More sections"
        >
          <Menu className="size-5" aria-hidden />
          More
        </button>
      </nav>

      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-label="All sections">
          <div
            className={clsx('absolute inset-0', v5 ? 'bg-bg' : 'bg-black/50')}
            onClick={() => setMoreOpen(false)}
          />
          <div
            className={clsx(
              'safe-bottom bg-panel p-4',
              v5
                ? 'absolute inset-0 overflow-y-auto'
                : 'absolute inset-x-0 bottom-0 rounded-t-2xl border-t border-border',
            )}
          >
            <WorkspaceSwitch canCreate={role === 'OWNER' || role === 'EDITOR'} layout="inline" />
            <div className="mb-3 flex items-center justify-between">
              <span className="font-semibold">All sections</span>
              <button
                onClick={() => setMoreOpen(false)}
                aria-label="Close"
                className="grid size-9 place-items-center rounded-lg hover:bg-panel2"
              >
                <X className="size-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {nav.map((n) => (
                <Link
                  key={n.href}
                  href={n.href}
                  className={clsx(
                    'flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border border-border text-center text-xs',
                    isActive(path, n.href) ? 'border-accent text-accent' : 'text-muted',
                  )}
                >
                  <n.icon className="size-5" aria-hidden />
                  {labelOf(n)}
                </Link>
              ))}
              <button
                onClick={logout}
                className="flex min-h-20 flex-col items-center justify-center gap-1 rounded-xl border border-border text-xs text-muted"
              >
                <LogOut className="size-5" aria-hidden />
                Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} role={role} />
      <QuickAdd open={addOpen} onClose={() => setAddOpen(false)} role={role} />
    </div>
  );
}
