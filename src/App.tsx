import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  BarChart3,
  BedDouble,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CreditCard,
  DoorOpen,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  Settings,
  Shield,
  Sparkles,
  Sun,
  UserCheck,
  UserCog,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { UserProfileModal, type ProfileModalTab } from './components/UserProfileModal';
import { StorageImage } from './components/ui/StorageImage';
import { ToastContainer, type ToastMessage } from './components/ui/Toast';
import { apiFetch, setAuthToken } from './lib/api';
import { sanitizeImageUrl } from './lib/format';
import { clearStorageUrlCache } from './lib/storageClient';
import { hasServicesOperationsAccess, type AuthUser, type HotelSettings, type NotificationItem } from './types/hms';

const PublicBookingSite = lazy(() =>
  import('./components/PublicBookingSite').then((m) => ({ default: m.PublicBookingSite })),
);
const BillingModule = lazy(() => import('./components/BillingModule').then((m) => ({ default: m.BillingModule })));
const DashboardModule = lazy(() => import('./components/DashboardModule').then((m) => ({ default: m.DashboardModule })));
const EmployeesModule = lazy(() => import('./components/EmployeesModule').then((m) => ({ default: m.EmployeesModule })));
const FinanceModule = lazy(() => import('./components/FinanceModule').then((m) => ({ default: m.FinanceModule })));
const GuestRegistrationCardModule = lazy(() =>
  import('./components/GuestRegistrationCardModule').then((m) => ({ default: m.GuestRegistrationCardModule })),
);
const GuestsModule = lazy(() => import('./components/GuestsModule').then((m) => ({ default: m.GuestsModule })));
const HousekeepingMaintenanceModule = lazy(() =>
  import('./components/HousekeepingMaintenanceModule').then((m) => ({ default: m.HousekeepingMaintenanceModule })),
);
const NotificationsCenter = lazy(() =>
  import('./components/NotificationsCenter').then((m) => ({ default: m.NotificationsCenter })),
);
const ReceptionModule = lazy(() => import('./components/ReceptionModule').then((m) => ({ default: m.ReceptionModule })));
const ReportsModule = lazy(() => import('./components/ReportsModule').then((m) => ({ default: m.ReportsModule })));
const ReservationsModule = lazy(() =>
  import('./components/ReservationsModule').then((m) => ({ default: m.ReservationsModule })),
);
const RoomsModule = lazy(() => import('./components/RoomsModule').then((m) => ({ default: m.RoomsModule })));
const SettingsModule = lazy(() => import('./components/SettingsModule').then((m) => ({ default: m.SettingsModule })));
const StockModule = lazy(() => import('./components/StockModule').then((m) => ({ default: m.StockModule })));
const UsersModule = lazy(() => import('./components/UsersModule').then((m) => ({ default: m.UsersModule })));

type ModuleId =
  | 'dashboard'
  | 'rooms'
  | 'reservations'
  | 'reception'
  | 'guests'
  | 'registration'
  | 'finance'
  | 'billing'
  | 'stock'
  | 'employees'
  | 'housekeeping'
  | 'maintenance'
  | 'reports'
  | 'notifications'
  | 'users'
  | 'settings';

function resolveInitialRouteMode(): 'public' | 'admin' {
  if (typeof window === 'undefined') return 'public';
  const p = window.location.pathname.toLowerCase();
  if (p.startsWith('/admin') || p.startsWith('/login') || p.startsWith('/painel') || p.startsWith('/hms')) {
    return 'admin';
  }
  return 'public';
}

export default function App() {
  const [routeMode, setRouteMode] = useState<'public' | 'admin'>(resolveInitialRouteMode);
  const [bootLoading, setBootLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [hotelNameBoot, setHotelNameBoot] = useState('Aurelia HMS');
  const [hotelLogoBoot, setHotelLogoBoot] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<HotelSettings | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const [activeModule, setActiveModule] = useState<ModuleId>('dashboard');
  const [regPrefill, setRegPrefill] = useState<{
    cardId?: number | null;
    stayId?: number | null;
    guestId?: number | null;
    reservationId?: number | null;
  }>({});
  const [guestFocusId, setGuestFocusId] = useState<number | null>(null);
  const [reservationFocusId, setReservationFocusId] = useState<number | null>(null);
  const [receptionCheckInResId, setReceptionCheckInResId] = useState<number | null>(null);
  const [userFocusEmployeeId, setUserFocusEmployeeId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileInitialTab, setProfileInitialTab] = useState<ProfileModalTab>('personal');

  const notify = (type: 'success' | 'error', text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  };

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  useEffect(() => {
    const onPopState = () => {
      setRouteMode(resolveInitialRouteMode());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const switchRouteMode = (mode: 'public' | 'admin') => {
    const targetPath = mode === 'admin' ? '/admin' : '/';
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    setRouteMode(mode);
  };

  useEffect(() => {
    if (routeMode !== 'admin') {
      setBootLoading(false);
      return;
    }
    if (user && settings) {
      setBootLoading(false);
      return;
    }
    let cancelled = false;
    setBootLoading(true);
    (async () => {
      try {
        const res = await apiFetch<{ needsSetup: boolean; hotelName: string; logoUrl?: string }>('/api/auth/status');
        if (cancelled) return;
        setNeedsSetup(res.needsSetup);
        setHotelNameBoot(res.hotelName);
        setHotelLogoBoot(res.logoUrl || '');
        if (!res.needsSetup) {
          try {
            const me = await apiFetch<{ user: AuthUser }>('/api/auth/me');
            if (!cancelled) {
              setUser(me.user);
              await loadWorkspaceData();
            }
          } catch {
            // No active session cookie; stay on AuthScreen
          }
        }
      } catch {
        // Ignore boot network errors; AuthScreen remains reachable
      } finally {
        if (!cancelled) setBootLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [routeMode]);

  const loadWorkspaceData = async () => {
    try {
      const [sRes, nRes] = await Promise.all([
        apiFetch<{ settings: HotelSettings }>('/api/settings'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setSettings(sRes.settings);
      setHotelLogoBoot(sanitizeImageUrl(sRes.settings.logo_url));
      setNotifications(nRes.notifications);
    } catch (e) {
      notify('error', e instanceof Error ? e.message : 'Erro ao carregar configurações.');
    }
  };

  const handleAuthenticated = async (authUser: AuthUser) => {
    clearStorageUrlCache();
    setUser(authUser);
    setNeedsSetup(false);
    await loadWorkspaceData();
  };

  const handleLogout = async () => {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    clearStorageUrlCache();
    setAuthToken(null);
    setUser(null);
    setSettings(null);
    setActiveModule('dashboard');
  };

  const openProfileModal = (initialTab: ProfileModalTab = 'personal') => {
    setProfileInitialTab(initialTab);
    setProfileModalOpen(true);
    setMobileMenuOpen(false);
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F7F5] dark:bg-[#060B14] text-xs uppercase tracking-[0.2em] text-slate-400">
        A carregar...
      </div>
    );
  }

  if (routeMode === 'public') {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen flex items-center justify-center bg-[#FAF9F5] dark:bg-[#060B14] text-xs uppercase tracking-[0.2em] text-slate-400">
            A carregar portal do hotel...
          </div>
        }
      >
        <PublicBookingSite
          darkMode={darkMode}
          onToggleDark={() => setDarkMode((d) => !d)}
          onNavigateAdmin={() => switchRouteMode('admin')}
        />
      </Suspense>
    );
  }

  if (!user || !settings) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        hotelName={hotelNameBoot}
        logoUrl={hotelLogoBoot}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onAuthenticated={handleAuthenticated}
        onBackToPublic={() => switchRouteMode('public')}
      />
    );
  }

  const isSuper = user.role === 'Superadministrador';
  const canServicesOperations = hasServicesOperationsAccess(user.role);
  const canCreate = isSuper || user.permissions.create;
  const canEdit = isSuper || user.permissions.edit;
  const canDelete = isSuper || user.permissions.delete;
  const canFinance = canServicesOperations && (isSuper || user.permissions.finance);
  const canReports = isSuper || user.permissions.reports;
  const canUsers = isSuper || user.permissions.users;
  const canSettings = isSuper || user.permissions.settings;
  const canBilling = canServicesOperations && (canCreate || canEdit || canFinance || canReports);

  const navGroups: Array<{
    group: string;
    items: Array<{
      id: ModuleId;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      visible: boolean;
      badge?: number;
    }>;
  }> = [
    {
      group: 'Direção',
      items: [{ id: 'dashboard', label: 'Painel Principal', icon: LayoutDashboard, visible: true }],
    },
    {
      group: 'Alojamento',
      items: [
        { id: 'reception', label: 'Receção', icon: DoorOpen, visible: true },
        { id: 'reservations', label: 'Reservas', icon: CalendarDays, visible: true },
        { id: 'rooms', label: 'Quartos', icon: BedDouble, visible: true },
        { id: 'guests', label: 'Hóspedes', icon: Users, visible: true },
        { id: 'registration', label: 'Ficha de Registo', icon: ClipboardList, visible: true },
      ],
    },
    {
      group: 'Serviços & Operação',
      items: [
        { id: 'billing', label: 'Faturação', icon: CreditCard, visible: canBilling },
        { id: 'finance', label: 'Gestão Financeira', icon: Wallet, visible: canFinance },
        { id: 'stock', label: 'Stock & Economato', icon: Package, visible: canServicesOperations },
        { id: 'employees', label: 'Recursos Humanos', icon: UserCheck, visible: canServicesOperations },
        { id: 'housekeeping', label: 'Governança & Limpeza', icon: Sparkles, visible: canServicesOperations },
        { id: 'maintenance', label: 'Manutenção', icon: Wrench, visible: canServicesOperations },
      ],
    },
    {
      group: 'Administração',
      items: [
        { id: 'reports', label: 'Relatórios', icon: BarChart3, visible: canReports },
        { id: 'notifications', label: 'Notificações', icon: Bell, visible: true, badge: notifications.length },
        { id: 'users', label: 'Utilizadores & Perfis', icon: Shield, visible: canUsers },
        { id: 'settings', label: 'Configurações', icon: Settings, visible: canSettings },
      ],
    },
  ];

  const allNavItems = navGroups.flatMap((g) => g.items);

  const navigateTo = (mod: string) => {
    const target = allNavItems.find((n) => n.id === mod && n.visible);
    if (target) {
      if (target.id !== 'registration') {
        setRegPrefill({});
      }
      if (target.id !== 'guests') {
        setGuestFocusId(null);
      }
      if (target.id !== 'reservations') {
        setReservationFocusId(null);
      }
      if (target.id !== 'reception') {
        setReceptionCheckInResId(null);
      }
      if (target.id !== 'users') {
        setUserFocusEmployeeId(null);
      }
      setActiveModule(target.id);
      setMobileMenuOpen(false);
      apiFetch<{ notifications: NotificationItem[] }>('/api/notifications')
        .then((res) => setNotifications(res.notifications))
        .catch(() => {});
    }
  };

  const openRegistrationCard = (opts: {
    cardId?: number;
    stayId?: number;
    guestId?: number;
    reservationId?: number;
  }) => {
    setRegPrefill(opts);
    setActiveModule('registration');
    setMobileMenuOpen(false);
  };

  const openGuestProfile = (guestId: number) => {
    setGuestFocusId(guestId);
    setActiveModule('guests');
    setMobileMenuOpen(false);
  };

  const openReservationView = (reservationId: number) => {
    setReservationFocusId(reservationId);
    setActiveModule('reservations');
    setMobileMenuOpen(false);
  };

  const openCheckInForReservation = (reservationId: number) => {
    setReceptionCheckInResId(reservationId);
    setActiveModule('reception');
    setMobileMenuOpen(false);
  };

  const openUsersForEmployee = (employeeId: number) => {
    setUserFocusEmployeeId(employeeId);
    setActiveModule('users');
    setMobileMenuOpen(false);
  };

  const currentNav = allNavItems.find((n) => n.id === activeModule);
  const hotelLogoUrl = sanitizeImageUrl(settings.logo_url);
  const hotelInitial = settings.hotel_name.trim().charAt(0).toUpperCase() || 'A';
  const userAvatarUrl = sanitizeImageUrl(user.avatar_url);
  const userInitials = user.full_name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'U';

  return (
    <div className="min-h-screen flex bg-[#EEF3F9] dark:bg-[#060B14] text-slate-900 dark:text-slate-100 print-reset">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#060B14]/60 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Refined Midnight Navy Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen bg-[#0A1628] text-slate-300 flex flex-col border-r border-white/[0.06] transition-all duration-200 no-print overflow-hidden ${
          mobileMenuOpen ? 'translate-x-0 w-64' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-0 lg:border-r-0' : 'lg:w-64'}`}
      >
        {/* Hotel Wordmark */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.07] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg border border-[#D1AC66]/45 bg-[#102038] flex items-center justify-center shrink-0 overflow-hidden">
              <StorageImage
                src={hotelLogoUrl}
                alt={settings.hotel_name}
                className="w-full h-full object-contain p-0.5 bg-white/95"
                fallback={
                  <span className="font-display text-base font-semibold text-[#D1AC66]">
                    {hotelInitial}
                  </span>
                }
              />
            </div>
            <div className="min-w-0">
              <span className="font-display font-semibold text-[17px] tracking-wide text-white truncate block leading-tight">
                {settings.hotel_name}
              </span>
              <span className="text-[9px] uppercase tracking-[0.18em] text-slate-400/80 block">
                Aurelia HMS
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Grouped Navigation */}
        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navGroups.map((group) => {
            const visibleItems = group.items.filter((i) => i.visible);
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.group}>
                <p className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                  {group.group}
                </p>
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeModule === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateTo(item.id)}
                        className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-[13px] transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white/[0.08] text-white font-medium'
                            : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 truncate">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-[#D1AC66]' : 'text-slate-500'
                            }`}
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {item.badge !== undefined && item.badge > 0 && (
                            <span className="text-[11px] font-mono tabular-nums text-[#D1AC66]">
                              {item.badge}
                            </span>
                          )}
                          {active && <span className="w-1.5 h-1.5 rounded-full bg-[#D1AC66]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* User Footer */}
        <div className="p-3 border-t border-white/[0.07] flex items-center justify-between gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => openProfileModal('personal')}
            className="flex items-center gap-2.5 min-w-0 flex-1 p-1.5 rounded-lg text-left hover:bg-white/[0.06] transition-colors group"
            title="Editar o Meu Perfil"
          >
            <StorageImage
              src={userAvatarUrl}
              alt={user.full_name}
              referrerPolicy="no-referrer"
              className="w-8 h-8 rounded-full object-cover ring-1 ring-white/15 shrink-0"
              fallback={
                <div
                  aria-label={user.full_name}
                  className="w-8 h-8 rounded-full border border-[#D1AC66]/45 bg-[#102038] text-[#D1AC66] flex items-center justify-center text-[11px] font-semibold shrink-0"
                >
                  {userInitials}
                </div>
              }
            />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-white truncate text-xs group-hover:text-[#D1AC66] transition-colors">
                {user.full_name}
              </p>
              <p className="text-[11px] text-slate-400 truncate">{user.role}</p>
            </div>
            <UserCog className="w-3.5 h-3.5 text-slate-500 group-hover:text-[#D1AC66] shrink-0 transition-colors" />
          </button>
          <button
            type="button"
            onClick={handleLogout}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors shrink-0"
            title="Terminar Sessão"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col print-reset">
        {/* Clean Architectural Top Bar */}
        <header className="sticky top-0 z-30 h-15 px-4 sm:px-8 bg-[#EEF3F9]/85 dark:bg-[#060B14]/90 backdrop-blur-md border-b border-slate-200/70 dark:border-white/[0.07] flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileMenuOpen((v) => !v);
                } else {
                  setSidebarCollapsed((v) => !v);
                }
              }}
              className="w-9 h-9 rounded-xl bg-white/90 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.1] shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-white/[0.1] transition-colors shrink-0"
              aria-label="Alternar menu lateral"
              title="Alternar menu lateral"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2.5 text-sm min-w-0">
              {hotelLogoUrl && (
                <StorageImage
                  src={hotelLogoUrl}
                  alt={settings.hotel_name}
                  className="w-8 h-8 rounded-lg border border-slate-200/80 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] object-contain p-0.5 shrink-0 shadow-[0_1px_2px_rgba(15,23,42,0.04)]"
                  fallback={null}
                />
              )}
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="hidden sm:inline text-slate-500 dark:text-slate-400 font-medium truncate">
                  {activeModule === 'dashboard' ? 'Dashboard' : settings.hotel_name}
                </span>
                <ChevronRight className="hidden sm:inline w-3.5 h-3.5 text-slate-400 dark:text-slate-600 shrink-0" />
                <h1 className="font-semibold text-slate-900 dark:text-white truncate text-sm sm:text-[15px]">
                  {currentNav?.label}
                </h1>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => switchRouteMode('public')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-white/80 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.1] transition-colors cursor-pointer"
              title="Abrir Site Público de Reservas"
            >
              <Globe className="w-3.5 h-3.5 text-[#B3883F] dark:text-[#D1AC66]" />
              Site Público
            </button>
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              className="relative p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-white/[0.06] transition-colors"
              title="Notificações e Alertas"
            >
              <Bell className="w-[18px] h-[18px]" />
              {notifications.length > 0 && (
                <span className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center leading-none shadow-xs">
                  {notifications.length > 9 ? '9+' : notifications.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-white/[0.06] transition-colors"
              title="Alternar Modo Claro / Escuro"
            >
              {darkMode ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
            </button>

            {canSettings && (
              <button
                type="button"
                onClick={() => navigateTo('settings')}
                className="p-2 rounded-xl text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-white/80 dark:hover:bg-white/[0.06] transition-colors"
                title="Configurações"
              >
                <Settings className="w-[18px] h-[18px]" />
              </button>
            )}

            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="inline-flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-full bg-white/90 dark:bg-white/[0.06] border border-slate-200/80 dark:border-white/[0.1] shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:bg-white dark:hover:bg-white/[0.1] transition-colors"
                title={user.full_name}
              >
                <StorageImage
                  src={userAvatarUrl}
                  alt={user.full_name}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover"
                  fallback={
                    <span className="w-7 h-7 rounded-full bg-indigo-100 dark:bg-[#102038] text-indigo-900 dark:text-[#D1AC66] flex items-center justify-center text-[11px] font-bold">
                      {userInitials}
                    </span>
                  }
                />
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              </button>

              {userMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setUserMenuOpen(false)} />
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/85 dark:border-white/[0.1] shadow-xl py-2 z-50">
                    <div className="px-4 py-2 border-b border-slate-100 dark:border-white/[0.07]">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.full_name}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.role}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        openProfileModal('personal');
                      }}
                      className="w-full px-4 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] flex items-center gap-2.5"
                    >
                      <UserCog className="w-3.5 h-3.5 text-slate-400" />
                      Meu Perfil
                    </button>
                    <div className="my-1 border-t border-slate-100 dark:border-white/[0.07]" />
                    <button
                      type="button"
                      onClick={() => {
                        setUserMenuOpen(false);
                        handleLogout();
                      }}
                      className="w-full px-4 py-2 text-left text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50/70 dark:hover:bg-red-500/10 flex items-center gap-2.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Terminar Sessão
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Active Module Viewport */}
        <main
          className={`flex-1 w-full mx-auto print-reset ${
            activeModule === 'registration'
              ? 'px-4 sm:px-6 lg:px-8 py-5'
              : activeModule === 'dashboard'
                ? 'px-4 sm:px-8 pt-4 pb-8 max-w-[1440px]'
                : 'px-4 sm:px-8 py-6 lg:py-8 max-w-[1440px]'
          }`}
        >
          <Suspense
            fallback={
              <div className="py-16 text-center text-xs uppercase tracking-[0.2em] text-slate-400">
                A carregar módulo...
              </div>
            }
          >
            {activeModule === 'dashboard' && <DashboardModule settings={settings} onNavigate={navigateTo} />}
            {activeModule === 'rooms' && (
              <RoomsModule
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                canDelete={canDelete}
                onNotify={notify}
              />
            )}
            {activeModule === 'reservations' && (
              <ReservationsModule
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                initialReservationId={reservationFocusId}
                onOpenGuest={openGuestProfile}
                onStartCheckIn={openCheckInForReservation}
                onOpenRegistrationCard={openRegistrationCard}
                onNotify={notify}
              />
            )}
            {activeModule === 'reception' && (
              <ReceptionModule
                settings={settings}
                canEdit={canEdit}
                initialCheckInReservationId={receptionCheckInResId}
                onOpenGuest={openGuestProfile}
                onOpenReservation={openReservationView}
                onOpenRegistrationCard={openRegistrationCard}
                onNotify={notify}
              />
            )}
            {activeModule === 'guests' && (
              <GuestsModule
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                canDelete={canDelete}
                initialGuestId={guestFocusId}
                onOpenReservation={openReservationView}
                onOpenRegistrationCard={openRegistrationCard}
                onNotify={notify}
              />
            )}
            {activeModule === 'registration' && (
              <GuestRegistrationCardModule
                currentUserName={user.full_name}
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                canDelete={canDelete}
                initialCardId={regPrefill.cardId}
                initialStayId={regPrefill.stayId}
                initialGuestId={regPrefill.guestId}
                initialReservationId={regPrefill.reservationId}
                onOpenGuest={openGuestProfile}
                onOpenReservation={openReservationView}
                onNotify={notify}
              />
            )}
            {activeModule === 'finance' && canFinance && (
              <FinanceModule settings={settings} canEdit={canEdit} canDelete={canDelete} onNotify={notify} />
            )}
            {activeModule === 'billing' && canBilling && (
              <BillingModule settings={settings} canCreate={canCreate} onNotify={notify} />
            )}
            {activeModule === 'stock' && canServicesOperations && (
              <StockModule settings={settings} canCreate={canCreate} canEdit={canEdit} onNotify={notify} />
            )}
            {activeModule === 'employees' && canServicesOperations && (
              <EmployeesModule
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                canFinance={canFinance}
                canUsers={canUsers}
                onOpenUserAccess={canUsers ? openUsersForEmployee : undefined}
                onNotify={notify}
              />
            )}
            {(activeModule === 'housekeeping' || activeModule === 'maintenance') && canServicesOperations && (
              <HousekeepingMaintenanceModule
                initialTab={activeModule}
                settings={settings}
                canCreate={canCreate}
                canEdit={canEdit}
                onNotify={notify}
              />
            )}
            {activeModule === 'reports' && canReports && (
              <ReportsModule settings={settings} onNotify={notify} />
            )}
            {activeModule === 'notifications' && <NotificationsCenter onNavigate={navigateTo} />}
            {activeModule === 'users' && canUsers && (
              <UsersModule
                currentUserId={user.id}
                initialEmployeeId={userFocusEmployeeId}
                onCurrentUserUpdated={setUser}
                onEmployeeActionConsumed={() => setUserFocusEmployeeId(null)}
                onNotify={notify}
              />
            )}
            {activeModule === 'settings' && canSettings && (
              <SettingsModule
                settings={settings}
                onUpdated={(updated) => {
                  setSettings(updated);
                  setHotelNameBoot(updated.hotel_name);
                  setHotelLogoBoot(sanitizeImageUrl(updated.logo_url));
                }}
                onNotify={notify}
              />
            )}
          </Suspense>
        </main>
      </div>

      <UserProfileModal
        open={profileModalOpen}
        initialTab={profileInitialTab}
        user={user}
        onClose={() => setProfileModalOpen(false)}
        onUpdated={setUser}
        onNotify={notify}
      />

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}
