import React, { lazy, Suspense, useEffect, useState } from 'react';
import {
  BarChart3,
  BedDouble,
  Bell,
  CalendarDays,
  ClipboardList,
  CreditCard,
  DoorOpen,
  KeyRound,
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
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { AuthScreen } from './components/AuthScreen';
import { Modal } from './components/ui/Modal';
import { StorageImage } from './components/ui/StorageImage';
import { ToastContainer, type ToastMessage } from './components/ui/Toast';
import { apiFetch, setAuthToken } from './lib/api';
import { sanitizeImageUrl } from './lib/format';
import { clearStorageUrlCache } from './lib/storageClient';
import { hasServicesOperationsAccess, type AuthUser, type HotelSettings, type NotificationItem } from './types/hms';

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

export default function App() {
  const [bootLoading, setBootLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [hotelNameBoot, setHotelNameBoot] = useState('Aurelia HMS');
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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [pwModal, setPwModal] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '' });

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
    (async () => {
      try {
        const res = await apiFetch<{ needsSetup: boolean; hotelName: string }>('/api/auth/status');
        setNeedsSetup(res.needsSetup);
        setHotelNameBoot(res.hotelName);
        if (!res.needsSetup) {
          try {
            const me = await apiFetch<{ user: AuthUser }>('/api/auth/me');
            setUser(me.user);
            await loadWorkspaceData();
          } catch {
            // No active session cookie; stay on AuthScreen
          }
        }
      } catch {
        // Ignore boot network errors; AuthScreen remains reachable
      } finally {
        setBootLoading(false);
      }
    })();
  }, []);

  const loadWorkspaceData = async () => {
    try {
      const [sRes, nRes] = await Promise.all([
        apiFetch<{ settings: HotelSettings }>('/api/settings'),
        apiFetch<{ notifications: NotificationItem[] }>('/api/notifications'),
      ]);
      setSettings(sRes.settings);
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

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ message: string; token?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwForm),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      notify('success', 'Palavra-passe atualizada com sucesso.');
      setPwModal(false);
      setPwForm({ currentPassword: '', newPassword: '' });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Erro ao alterar palavra-passe.');
    }
  };

  if (bootLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F7F5] dark:bg-[#060B14] text-xs uppercase tracking-[0.2em] text-slate-400">
        A carregar...
      </div>
    );
  }

  if (!user || !settings) {
    return (
      <AuthScreen
        needsSetup={needsSetup}
        hotelName={hotelNameBoot}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        onAuthenticated={handleAuthenticated}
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

  const currentNav = allNavItems.find((n) => n.id === activeModule);
  const userAvatarUrl = sanitizeImageUrl(user.avatar_url);
  const userInitials = user.full_name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('') || 'U';

  return (
    <div className="min-h-screen flex bg-[#F7F7F5] dark:bg-[#060B14] text-slate-900 dark:text-slate-100 print-reset">
      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[#060B14]/60 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Refined Midnight Navy Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-[#0A1628] text-slate-300 flex flex-col border-r border-white/[0.06] transition-transform duration-200 no-print ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        {/* Hotel Wordmark */}
        <div className="h-16 px-5 flex items-center justify-between border-b border-white/[0.07] shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg border border-[#D1AC66]/45 bg-[#102038] flex items-center justify-center shrink-0">
              <span className="font-display text-base font-semibold text-[#D1AC66]">A</span>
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
        <div className="p-4 border-t border-white/[0.07] flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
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
            <div className="min-w-0">
              <p className="font-medium text-white truncate text-xs">{user.full_name}</p>
              <p className="text-[11px] text-slate-400 truncate">{user.role}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
            title="Terminar Sessão"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col print-reset">
        {/* Clean Architectural Top Bar */}
        <header className="sticky top-0 z-30 h-15 px-4 sm:px-8 bg-[#F7F7F5]/90 dark:bg-[#060B14]/90 backdrop-blur-md border-b border-slate-200/75 dark:border-white/[0.07] flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/[0.06]"
              aria-label="Abrir menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="hidden sm:inline text-slate-400 dark:text-slate-500 truncate">
                {settings.hotel_name}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
              <h1 className="font-display text-xl sm:text-2xl font-semibold text-slate-900 dark:text-white truncate">
                {currentNav?.label}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-1 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              className="relative p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/[0.06] transition-colors"
              title="Notificações e Alertas"
            >
              <Bell className="w-4 h-4" />
              {notifications.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#B3883F] dark:bg-[#D1AC66]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/[0.06] transition-colors"
              title="Alternar Modo Claro / Escuro"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setPwModal(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap"
            >
              <KeyRound className="w-3.5 h-3.5" />
              Alterar Senha
            </button>

            {canSettings && (
              <button
                type="button"
                onClick={() => navigateTo('settings')}
                className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/50 dark:hover:bg-white/[0.06] transition-colors"
                title="Configurações"
              >
                <Settings className="w-4 h-4" />
              </button>
            )}
          </div>
        </header>

        {/* Active Module Viewport */}
        <main
          className={`flex-1 w-full mx-auto print-reset ${
            activeModule === 'registration'
              ? 'px-4 sm:px-6 lg:px-8 py-5'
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
            {activeModule === 'users' && canUsers && <UsersModule onNotify={notify} />}
            {activeModule === 'settings' && canSettings && (
              <SettingsModule settings={settings} onUpdated={setSettings} onNotify={notify} />
            )}
          </Suspense>
        </main>
      </div>

      {/* Change Password Modal */}
      <Modal
        open={pwModal}
        onClose={() => setPwModal(false)}
        title="Alterar Palavra-passe"
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setPwModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="pw-form" className="hms-btn-primary">
              Atualizar Senha
            </button>
          </>
        }
      >
        <form id="pw-form" onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label className="hms-label">Palavra-passe Atual</label>
            <input
              type="password"
              required
              value={pwForm.currentPassword}
              onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Nova Palavra-passe (mín. 6 caracteres)</label>
            <input
              type="password"
              required
              minLength={6}
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
              className="hms-input"
            />
          </div>
        </form>
      </Modal>

      <ToastContainer toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  );
}
