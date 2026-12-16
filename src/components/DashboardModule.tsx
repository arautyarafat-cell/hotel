import React, { useEffect, useId, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  BarChart2,
  BedDouble,
  CalendarCheck,
  CalendarDays,
  CalendarMinus,
  CalendarPlus,
  ChevronDown,
  ChevronRight,
  Clock,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  Users,
  Wrench,
  XCircle,
} from 'lucide-react';
import hotelHeroExterior from '../assets/images/hotel_hero_exterior.jpg';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatCurrencyParts, formatDateTimePT } from '../lib/format';
import type { DashboardData, HotelSettings } from '../types/hms';

interface DashboardModuleProps {
  settings: HotelSettings;
  onNavigate: (module: string) => void;
}

type KpiTheme = 'blue' | 'violet' | 'emerald' | 'amber';

interface SparkPoint {
  x: number;
  y: number;
}

function formatNumberPT(val: number): string {
  return new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 0 }).format(Math.round(val));
}

function compactAmount(val: number): string {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return String(Math.round(val));
}

function buildSmoothCurve(points: SparkPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

const KPI_THEMES: Record<
  KpiTheme,
  {
    iconBg: string;
    stroke: string;
    valueClass: string;
    deltaText: string;
  }
> = {
  blue: {
    iconBg:
      'bg-gradient-to-br from-blue-500 to-blue-600 text-white shadow-[0_6px_16px_-4px_rgba(37,99,235,0.45)] ring-4 ring-blue-50 dark:ring-blue-500/15',
    stroke: '#2563EB',
    valueClass: 'text-slate-900 dark:text-white',
    deltaText: 'text-emerald-600 dark:text-emerald-400',
  },
  violet: {
    iconBg:
      'bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-[0_6px_16px_-4px_rgba(124,58,237,0.45)] ring-4 ring-violet-50 dark:ring-violet-500/15',
    stroke: '#7C3AED',
    valueClass: 'text-slate-900 dark:text-white',
    deltaText: 'text-violet-600 dark:text-violet-400',
  },
  emerald: {
    iconBg:
      'bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-[0_6px_16px_-4px_rgba(16,185,129,0.45)] ring-4 ring-emerald-50 dark:ring-emerald-500/15',
    stroke: '#10B981',
    valueClass: 'text-emerald-600 dark:text-emerald-400',
    deltaText: 'text-emerald-600 dark:text-emerald-400',
  },
  amber: {
    iconBg:
      'bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-[0_6px_16px_-4px_rgba(245,158,11,0.45)] ring-4 ring-amber-50 dark:ring-amber-500/15',
    stroke: '#F59E0B',
    valueClass: 'text-slate-900 dark:text-white',
    deltaText: 'text-emerald-600 dark:text-emerald-400',
  },
};

const KpiAreaSparkline: React.FC<{ data: number[]; stroke: string }> = ({ data, stroke }) => {
  const gradId = useId();
  const series = data.length >= 2 ? data : [0, 0, 0, 0, 0, 0];
  const w = 112;
  const h = 44;
  const padX = 4;
  const padT = 6;
  const padB = 4;
  const min = Math.min(...series);
  const max = Math.max(...series);
  const isFlat = max === min;

  const points: SparkPoint[] = series.map((v, i) => {
    const x = padX + (i / (series.length - 1)) * (w - padX * 2);
    const normalized = isFlat ? 0.35 + (i / (series.length - 1)) * 0.25 : (v - min) / (max - min);
    const y = padT + (1 - normalized) * (h - padT - padB);
    return { x, y };
  });

  const linePath = buildSmoothCurve(points);
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${h} L ${points[0].x.toFixed(1)} ${h} Z`;
  const last = points[points.length - 1];

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-[104px] h-[42px] shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={stroke}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={last.x} cy={last.y} r="3" fill={stroke} className="stroke-white dark:stroke-[#0C1424]" strokeWidth="1.5" />
    </svg>
  );
};

interface ExecutiveKpiCardProps {
  title: string;
  value: string;
  unit?: string;
  delta?: number;
  subLabel?: string;
  theme: KpiTheme;
  icon: React.ReactNode;
  trend: number[];
  negativeValue?: boolean;
  onClick?: () => void;
}

const ExecutiveKpiCard: React.FC<ExecutiveKpiCardProps> = ({
  title,
  value,
  unit,
  delta = 0,
  subLabel = 'vs. período anterior',
  theme,
  icon,
  trend,
  negativeValue = false,
  onClick,
}) => {
  const t = KPI_THEMES[theme];
  const isNegativeDelta = delta < 0;
  const absDelta = Math.abs(delta).toFixed(1);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group relative text-left w-full rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-4 sm:p-5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)] hover:shadow-[0_14px_30px_-14px_rgba(15,23,42,0.16)] hover:border-slate-300/90 dark:hover:border-white/[0.16] transition-all flex flex-col justify-between min-w-0 overflow-hidden"
    >
      <div className="flex items-start gap-3.5 min-w-0">
        <div className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${t.iconBg}`}>
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-slate-600 dark:text-slate-400 truncate">{title}</p>
          <div className="mt-1 flex items-baseline gap-1.5 min-w-0 flex-wrap">
            <span
              className={`text-2xl sm:text-[1.65rem] font-bold tracking-[-0.025em] tabular-nums leading-none ${
                negativeValue ? 'text-red-600 dark:text-red-400' : t.valueClass
              }`}
            >
              {value}
            </span>
            {unit && (
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
                {unit}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-end justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1 text-[11.5px] tabular-nums min-w-0">
          <span
            className={`inline-flex items-center gap-0.5 font-semibold whitespace-nowrap ${
              isNegativeDelta ? 'text-red-600 dark:text-red-400' : t.deltaText
            }`}
          >
            {isNegativeDelta ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />}
            {absDelta}%
          </span>
          <span className="text-slate-400 dark:text-slate-500 truncate">{subLabel}</span>
        </div>
        <div className="-mr-2 -mb-2 pointer-events-none">
          <KpiAreaSparkline data={trend} stroke={t.stroke} />
        </div>
      </div>
    </button>
  );
};

export const DashboardModule: React.FC<DashboardModuleProps> = ({ settings, onNavigate }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);
  const [hoveredOccMonth, setHoveredOccMonth] = useState<number | null>(null);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);

  const finRevGradId = useId();
  const finExpGradId = useId();
  const occBarGradId = useId();

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<DashboardData>('/api/dashboard');
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Erro ao carregar painel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (loading && !data) {
    return (
      <div className="space-y-5">
        <div className="h-36 rounded-2xl bg-white/80 dark:bg-[#0C1424] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-32 rounded-2xl bg-white/80 dark:bg-[#0C1424] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          <div className="h-44 rounded-2xl bg-white/80 dark:bg-[#0C1424] animate-pulse" />
          <div className="h-44 rounded-2xl bg-white/80 dark:bg-[#0C1424] animate-pulse" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 h-64 rounded-2xl bg-[#0A1E46]/80 animate-pulse" />
          <div className="lg:col-span-5 h-64 rounded-2xl bg-white/80 dark:bg-[#0C1424] animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="hms-surface p-6 text-sm text-red-600 dark:text-red-400 flex items-center justify-between">
        <span>{error || 'Sem dados disponíveis.'}</span>
        <button type="button" onClick={load} className="hms-btn-primary">
          Tentar novamente
        </button>
      </div>
    );
  }

  const { kpis, charts, recentActivities, alerts } = data;
  const series = charts.monthlySeries;
  const maxMoney = Math.max(100, ...series.flatMap((m) => [m.revenue, m.expenses]));
  const totalPayments = Math.max(1, charts.paymentMethods.reduce((s, p) => s + p.total, 0));

  // Smooth Dual-Curve SVG Chart dimensions (Evolução Financeira Semestral)
  const chartW = 640;
  const chartH = 210;
  const padL = 48;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const revPoints: SparkPoint[] = series.map((m, idx) => ({
    x: padL + (series.length > 1 ? (idx / (series.length - 1)) * plotW : plotW / 2),
    y: padT + plotH - (m.revenue / maxMoney) * plotH,
  }));
  const expPoints: SparkPoint[] = series.map((m, idx) => ({
    x: padL + (series.length > 1 ? (idx / (series.length - 1)) * plotW : plotW / 2),
    y: padT + plotH - (m.expenses / maxMoney) * plotH,
  }));

  const revLinePath = buildSmoothCurve(revPoints);
  const revAreaPath =
    revPoints.length > 0
      ? `${revLinePath} L ${revPoints[revPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${revPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';
  const expLinePath = buildSmoothCurve(expPoints);
  const expAreaPath =
    expPoints.length > 0
      ? `${expLinePath} L ${expPoints[expPoints.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${expPoints[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : '';

  const netProfitParts = formatCurrencyParts(kpis.netProfit, settings);

  const occTrend = series.map((m) => m.occupancy);
  const bookingsTrend = series.map((m) => m.bookings);
  const netTrend = series.map((m) => m.revenue - m.expenses);
  const activeGuestsValue = kpis.activeGuests ?? kpis.occupiedRooms;

  const roomInventoryTotal = Math.max(1, kpis.totalRooms);
  const roomStateItems = [
    {
      label: 'Disponíveis',
      value: kpis.availableRooms,
      share: Math.round((kpis.availableRooms / roomInventoryTotal) * 100),
      accent: 'text-emerald-600 dark:text-emerald-400',
      bar: 'bg-emerald-500',
      badgeBg: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
      icon: BedDouble,
      nav: 'rooms',
    },
    {
      label: 'Ocupados',
      value: kpis.occupiedRooms,
      share: Math.round((kpis.occupiedRooms / roomInventoryTotal) * 100),
      accent: 'text-blue-600 dark:text-blue-400',
      bar: 'bg-blue-600',
      badgeBg: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
      icon: Users,
      nav: 'rooms',
    },
    {
      label: 'Reservados',
      value: kpis.reservedRooms,
      share: Math.round((kpis.reservedRooms / roomInventoryTotal) * 100),
      accent: 'text-amber-600 dark:text-amber-400',
      bar: 'bg-amber-500',
      badgeBg: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
      icon: CalendarCheck,
      nav: 'reservations',
    },
    {
      label: 'Manutenção',
      value: kpis.maintenanceRooms,
      share: Math.round((kpis.maintenanceRooms / roomInventoryTotal) * 100),
      accent: kpis.maintenanceRooms > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-700 dark:text-slate-300',
      bar: 'bg-slate-400 dark:bg-slate-500',
      badgeBg:
        kpis.maintenanceRooms > 0
          ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
          : 'bg-slate-100 text-slate-500 dark:bg-white/[0.07] dark:text-slate-400',
      icon: Wrench,
      nav: 'maintenance',
    },
  ];

  const dailyMovementItems = [
    {
      label: 'Check-in Hoje',
      value: kpis.todayCheckIns,
      delta: kpis.todayCheckInsDelta ?? 0,
      badgeBg: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
      icon: CalendarDays,
      nav: 'reception',
    },
    {
      label: 'Check-out Hoje',
      value: kpis.todayCheckOuts,
      delta: kpis.todayCheckOutsDelta ?? 0,
      badgeBg: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-400',
      icon: CalendarMinus,
      nav: 'reception',
    },
    {
      label: 'Reservas Futuras',
      value: kpis.futureReservations,
      delta: kpis.futureReservationsDelta ?? 0,
      badgeBg: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
      icon: Clock,
      nav: 'reservations',
    },
    {
      label: 'Canceladas',
      value: kpis.cancelledReservations,
      delta: kpis.cancelledReservationsDelta ?? 0,
      badgeBg: 'bg-slate-100 text-slate-500 dark:bg-white/[0.07] dark:text-slate-400',
      icon: XCircle,
      nav: 'reservations',
    },
  ];

  const maxOccBar = Math.max(10, ...series.map((m) => m.occupancy));

  return (
    <div className="space-y-5">
      {/* Executive Welcome Hero Banner */}
      <section className="relative overflow-hidden rounded-2xl border border-white/90 dark:border-white/[0.08] bg-[#E8F0FA] dark:bg-[#0B1528] shadow-[0_12px_32px_-16px_rgba(15,23,42,0.12)]">
        <img
          src={hotelHeroExterior}
          alt={settings.hotel_name}
          className="absolute inset-0 w-full h-full object-cover object-right opacity-90 dark:opacity-45 select-none pointer-events-none"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#EEF3FA] via-[#F2F6FC]/92 to-transparent dark:from-[#091223] dark:via-[#091223]/92 dark:to-[#091223]/30 pointer-events-none"
          aria-hidden="true"
        />
        <div
          className="absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-[#EEF3FA]/70 dark:from-[#091223]/75 to-transparent pointer-events-none"
          aria-hidden="true"
        />

        <div className="relative z-10 px-5 sm:px-7 py-5 sm:py-6 flex flex-col md:flex-row md:items-end justify-between gap-4 min-h-[136px]">
          <div className="max-w-xl">
            <div className="inline-flex items-center gap-2 text-xs sm:text-[13px] font-medium text-slate-600 dark:text-slate-300">
              <span aria-hidden="true" className="text-base leading-none">
                👋
              </span>
              <span>Bem-vindo de volta!</span>
            </div>
            <h2 className="mt-1 font-display text-2xl sm:text-[1.85rem] font-bold tracking-tight text-[#0A1B3B] dark:text-white leading-tight">
              Visão Executiva do Hotel
            </h2>
            <p className="mt-1 text-xs sm:text-[13px] text-slate-600 dark:text-slate-300">
              Acompanhe o desempenho do seu hotel em tempo real.
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={load}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/95 hover:bg-white dark:bg-[#0F1B33] dark:hover:bg-[#152442] text-slate-800 dark:text-slate-100 border border-slate-200/85 dark:border-white/[0.12] text-xs font-semibold shadow-sm transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>

            <div className="relative">
              <div className="inline-flex items-center rounded-xl bg-[#0A1B3B] hover:bg-[#112854] dark:bg-[#D1AC66] dark:hover:bg-[#dfc082] text-white dark:text-[#060B14] shadow-md transition-colors overflow-hidden">
                <button
                  type="button"
                  onClick={() => onNavigate('reservations')}
                  className="inline-flex items-center gap-2 pl-4 pr-3 py-2.5 text-xs font-semibold cursor-pointer"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>Nova Reserva</span>
                </button>
                <button
                  type="button"
                  onClick={() => setQuickMenuOpen((v) => !v)}
                  className="pr-3 pl-1.5 py-2.5 border-l border-white/15 dark:border-black/15 cursor-pointer"
                  aria-label="Mais ações rápidas"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              {quickMenuOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setQuickMenuOpen(false)} />
                  <div className="absolute right-0 mt-2 w-48 rounded-xl bg-white dark:bg-[#0C1424] border border-slate-200/85 dark:border-white/[0.1] shadow-xl py-1.5 z-30">
                    {[
                      { label: 'Nova Reserva', mod: 'reservations' },
                      { label: 'Abrir Receção', mod: 'reception' },
                      { label: 'Registar Fatura', mod: 'billing' },
                      { label: 'Mapa de Quartos', mod: 'rooms' },
                    ].map((action) => (
                      <button
                        key={action.mod}
                        type="button"
                        onClick={() => {
                          setQuickMenuOpen(false);
                          onNavigate(action.mod);
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors"
                      >
                        {action.label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Row 1: 4 Executive KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <ExecutiveKpiCard
          title="Taxa de Ocupação"
          value={`${kpis.occupancyRate}%`}
          delta={kpis.occupancyDelta ?? 0}
          theme="blue"
          icon={<BedDouble className="w-5 h-5" />}
          trend={occTrend}
          onClick={() => onNavigate('rooms')}
        />

        <ExecutiveKpiCard
          title="Novas Reservas"
          value={formatNumberPT(kpis.newReservations ?? kpis.futureReservations)}
          delta={kpis.newReservationsDelta ?? 0}
          theme="violet"
          icon={<CalendarCheck className="w-5 h-5" />}
          trend={bookingsTrend}
          onClick={() => onNavigate('reservations')}
        />

        <ExecutiveKpiCard
          title="Receita Líquida Anual"
          value={netProfitParts.value}
          unit={netProfitParts.unit}
          delta={kpis.netProfitDelta ?? 0}
          theme="emerald"
          icon={<ShieldCheck className="w-5 h-5" />}
          trend={netTrend}
          negativeValue={kpis.netProfit < 0}
          onClick={() => onNavigate('finance')}
        />

        <ExecutiveKpiCard
          title="Hóspedes Ativos"
          value={formatNumberPT(activeGuestsValue)}
          delta={kpis.activeGuestsDelta ?? 0}
          theme="amber"
          icon={<BarChart2 className="w-5 h-5" />}
          trend={occTrend}
          onClick={() => onNavigate('guests')}
        />
      </section>

      {/* Row 2: Room Status + Daily Movement */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-stretch">
        {/* Estado dos Quartos */}
        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)] flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center">
                  <BarChart2 className="w-4 h-4" />
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Estado dos Quartos</h3>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('rooms')}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors tabular-nums"
              >
                <span>{kpis.totalRooms} quartos no momento</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Segmented Inventory Progress Bar */}
            <div className="mt-4 h-2 w-full rounded-full bg-slate-100 dark:bg-white/[0.06] flex overflow-hidden gap-0.5">
              {roomStateItems.map((item) =>
                item.value > 0 ? (
                  <div
                    key={item.label}
                    style={{ width: `${(item.value / roomInventoryTotal) * 100}%` }}
                    className={`h-full rounded-full transition-all duration-300 ${item.bar}`}
                    title={`${item.label}: ${item.value} (${item.share}%)`}
                  />
                ) : null,
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-white/[0.06]">
            {roomStateItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.nav)}
                  className="px-3 py-2.5 first:pl-1 last:pr-1 text-left rounded-xl hover:bg-slate-50/90 dark:hover:bg-white/[0.03] transition-colors flex flex-col justify-between group"
                >
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400 truncate">
                    {item.label}
                  </span>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <span className={`text-2xl font-bold tabular-nums leading-none ${item.accent}`}>
                      {item.value}
                    </span>
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${item.badgeBg}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                  </div>
                  <span className="mt-2 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {item.share}% do total
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Movimento & Reservas */}
        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)] flex flex-col justify-between">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-white/[0.07] text-slate-700 dark:text-slate-200 flex items-center justify-center">
                <TrendingUp className="w-4 h-4" />
              </span>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Movimento &amp; Reservas</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
            >
              <span>Abrir relatório</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
            {dailyMovementItems.map((item) => {
              const Icon = item.icon;
              const isNeg = item.delta < 0;
              const deltaText =
                item.delta === 0
                  ? '0% vs. ontem'
                  : `${Math.abs(item.delta).toFixed(1)}% vs. ontem`;

              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onNavigate(item.nav)}
                  className="rounded-xl bg-[#F8FAFD] dark:bg-white/[0.03] border border-slate-100 dark:border-white/[0.06] hover:border-slate-200 dark:hover:border-white/[0.14] p-3.5 text-left transition-all flex flex-col justify-between group"
                >
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-400 truncate">
                    {item.label}
                  </span>
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <span className="text-2xl font-bold tabular-nums leading-none text-slate-900 dark:text-white">
                      {item.value}
                    </span>
                    <span
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${item.badgeBg}`}
                    >
                      <Icon className="w-4 h-4" />
                    </span>
                  </div>
                  <div className="mt-2.5 flex items-center gap-1 text-[11px] tabular-nums">
                    {item.delta !== 0 ? (
                      <span
                        className={`inline-flex items-center gap-0.5 font-semibold ${
                          isNeg ? 'text-red-500 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isNeg ? <ArrowDown className="w-3 h-3" /> : <ArrowUp className="w-3 h-3" />}
                        {deltaText}
                      </span>
                    ) : (
                      <span className="text-slate-400 dark:text-slate-500">{deltaText}</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Row 3: Midnight Navy Financial Evolution + Occupancy & Bookings Card */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Evolução Financeira Semestral */}
        <div className="lg:col-span-7 rounded-2xl bg-gradient-to-br from-[#0B224D] via-[#091A3C] to-[#061128] text-white p-5 sm:p-6 shadow-[0_16px_36px_-14px_rgba(10,22,40,0.5)] border border-white/10 relative overflow-hidden flex flex-col justify-between">
          <div
            className="absolute -top-24 -right-24 w-64 h-64 rounded-full bg-sky-500/15 blur-3xl pointer-events-none"
            aria-hidden="true"
          />
          <div
            className="absolute -bottom-24 left-12 w-64 h-64 rounded-full bg-amber-500/10 blur-3xl pointer-events-none"
            aria-hidden="true"
          />

          <div className="relative z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5 text-sky-300" />
              </div>
              <div>
                <h3 className="text-sm sm:text-[15px] font-bold text-white">Evolução Financeira Semestral</h3>
                <p className="text-xs text-slate-300/80">
                  Receitas operacionais face a despesas registadas ({settings.currency})
                </p>
              </div>
            </div>

            <div className="flex items-center gap-4 text-xs text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.8)]" />
                Receitas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
                Despesas
              </span>
            </div>
          </div>

          <div className="relative z-10 mt-1">
            {hoveredMonth !== null && series[hoveredMonth] && (
              <div className="mb-2 sm:mb-0 sm:absolute sm:top-0 sm:right-2 z-20 px-3 py-1.5 rounded-xl bg-[#071226]/90 backdrop-blur-md border border-white/15 text-white text-[11px] tabular-nums shadow-lg pointer-events-none">
                <span className="font-semibold text-amber-300">{series[hoveredMonth].month}</span>
                <span className="mx-2 text-white/30">·</span>
                <span className="text-sky-300">Rec: {formatCurrency(series[hoveredMonth].revenue, settings)}</span>
                <span className="mx-2 text-white/30">·</span>
                <span className="text-amber-200">Desp: {formatCurrency(series[hoveredMonth].expenses, settings)}</span>
              </div>
            )}

            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full h-44 sm:h-48 overflow-visible select-none"
              role="img"
              aria-label="Gráfico de evolução financeira semestral"
            >
              <defs>
                <linearGradient id={finRevGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#38BDF8" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id={finExpGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#F59E0B" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {[0, 0.33, 0.66, 1].map((tick) => {
                const y = padT + plotH - tick * plotH;
                const val = maxMoney * tick;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={chartW - padR}
                      y1={y}
                      y2={y}
                      stroke="rgba(255,255,255,0.09)"
                      strokeDasharray={tick === 0 ? undefined : '3 4'}
                    />
                    <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[10px] font-mono">
                      {compactAmount(val)}
                    </text>
                  </g>
                );
              })}

              {revAreaPath && <path d={revAreaPath} fill={`url(#${finRevGradId})`} />}
              {expAreaPath && <path d={expAreaPath} fill={`url(#${finExpGradId})`} />}

              {expLinePath && (
                <path
                  d={expLinePath}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              {revLinePath && (
                <path
                  d={revLinePath}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {series.map((m, idx) => {
                const rx = revPoints[idx]?.x ?? padL;
                const ry = revPoints[idx]?.y ?? padT + plotH;
                const ey = expPoints[idx]?.y ?? padT + plotH;
                const isHov = hoveredMonth === idx;
                const hitWidth = series.length > 1 ? plotW / series.length : plotW;

                return (
                  <g
                    key={m.month}
                    onMouseEnter={() => setHoveredMonth(idx)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={rx - hitWidth / 2}
                      y={padT}
                      width={hitWidth}
                      height={plotH + 22}
                      fill="transparent"
                    />
                    {isHov && (
                      <line
                        x1={rx}
                        x2={rx}
                        y1={padT}
                        y2={padT + plotH}
                        stroke="rgba(255,255,255,0.2)"
                        strokeDasharray="2 3"
                      />
                    )}
                    <circle
                      cx={rx}
                      cy={ey}
                      r={isHov ? 4.5 : 3.2}
                      fill="#F59E0B"
                      stroke="#081631"
                      strokeWidth="1.8"
                    />
                    <circle
                      cx={rx}
                      cy={ry}
                      r={isHov ? 5 : 3.6}
                      fill="#38BDF8"
                      stroke="#081631"
                      strokeWidth="1.8"
                    />
                    <text
                      x={rx}
                      y={chartH - 6}
                      textAnchor="middle"
                      className={`text-[11px] font-medium ${isHov ? 'fill-sky-300' : 'fill-slate-400'}`}
                    >
                      {m.month}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* Taxa de Ocupação & Reservas */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 sm:p-6 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)] flex flex-col justify-between">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 ring-4 ring-indigo-50/70 dark:ring-indigo-500/10">
                <Users className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm sm:text-[15px] font-bold text-slate-900 dark:text-white">
                  Taxa de Ocupação &amp; Reservas
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Curva de ocupação nos últimos 6 meses
                </p>
              </div>
            </div>
            {hoveredOccMonth !== null && series[hoveredOccMonth] && (
              <span className="px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-semibold tabular-nums whitespace-nowrap">
                {series[hoveredOccMonth].occupancy}% · {series[hoveredOccMonth].bookings} res.
              </span>
            )}
          </div>

          {/* Gradient Bar Chart */}
          <div className="mt-5">
            <svg viewBox="0 0 360 132" className="w-full h-32 overflow-visible select-none" role="img" aria-label="Taxa de ocupação nos últimos 6 meses">
              <defs>
                <linearGradient id={occBarGradId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366F1" />
                  <stop offset="100%" stopColor="#A5B4FC" stopOpacity="0.65" />
                </linearGradient>
              </defs>
              {series.map((m, idx) => {
                const slotW = 360 / Math.max(1, series.length);
                const barW = Math.min(28, slotW * 0.48);
                const x = idx * slotW + (slotW - barW) / 2;
                const maxH = 88;
                const barH = Math.max(8, (m.occupancy / Math.max(100, maxOccBar)) * maxH);
                const y = 104 - barH;
                const isHov = hoveredOccMonth === idx;

                return (
                  <g
                    key={m.month}
                    onMouseEnter={() => setHoveredOccMonth(idx)}
                    onMouseLeave={() => setHoveredOccMonth(null)}
                    className="cursor-pointer"
                  >
                    <rect
                      x={x}
                      y={16}
                      width={barW}
                      height={maxH}
                      rx={6}
                      className="fill-slate-100/90 dark:fill-white/[0.04]"
                    />
                    <rect
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx={6}
                      fill={`url(#${occBarGradId})`}
                      opacity={hoveredOccMonth === null || isHov ? 1 : 0.55}
                    />
                    <text
                      x={x + barW / 2}
                      y={y - 5}
                      textAnchor="middle"
                      className={`text-[9.5px] font-semibold tabular-nums ${
                        isHov ? 'fill-indigo-600 dark:fill-indigo-300' : 'fill-slate-400 dark:fill-slate-500'
                      }`}
                    >
                      {m.occupancy}%
                    </text>
                    <text
                      x={x + barW / 2}
                      y={124}
                      textAnchor="middle"
                      className={`text-[10.5px] font-medium ${
                        isHov ? 'fill-indigo-600 dark:fill-indigo-300' : 'fill-slate-500 dark:fill-slate-400'
                      }`}
                    >
                      {m.month}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="mt-3 pt-3 border-t border-slate-100 dark:border-white/[0.06] grid grid-cols-3 gap-2 text-center tabular-nums">
            <div className="rounded-xl bg-slate-50/80 dark:bg-white/[0.03] px-2.5 py-2">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">RevPAR</span>
              <span className="mt-0.5 block text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                {formatCurrency(kpis.revpar, settings)}
              </span>
            </div>
            <div className="rounded-xl bg-slate-50/80 dark:bg-white/[0.03] px-2.5 py-2">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">ADR Médio</span>
              <span className="mt-0.5 block text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                {formatCurrency(kpis.adr, settings)}
              </span>
            </div>
            <div className="rounded-xl bg-slate-50/80 dark:bg-white/[0.03] px-2.5 py-2">
              <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">Receita Hoje</span>
              <span className="mt-0.5 block text-xs font-bold text-emerald-600 dark:text-emerald-400 truncate">
                {formatCurrency(kpis.dailyRevenue, settings)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Row 4: Category Performance & Payment Methods */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 sm:p-6 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)]">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Desempenho por Categoria de Quarto</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
            Ocupação atual e receita acumulada por tipologia
          </p>
          <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
            {charts.categoryPerformance.map((cat) => {
              const ratio = cat.rooms > 0 ? Math.round((cat.occupied / cat.rooms) * 100) : 0;
              return (
                <div key={cat.category} className="py-3 space-y-1.5 tabular-nums">
                  <div className="flex items-center justify-between gap-4 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{cat.category}</span>
                      <span className="ml-2 text-slate-400 dark:text-slate-500">
                        {cat.occupied}/{cat.rooms} ocupados ({ratio}%)
                      </span>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {formatCurrency(cat.revenue, settings)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                    <div
                      style={{ width: `${ratio}%` }}
                      className="h-full rounded-full bg-gradient-to-r from-[#0A1B3B] to-blue-600 dark:from-[#D1AC66] dark:to-amber-400"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 sm:p-6 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)]">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Métodos de Pagamento</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 mb-4">
            Distribuição dos recebimentos registados
          </p>
          {charts.paymentMethods.length === 0 ? (
            <p className="text-xs text-slate-400 dark:text-slate-500 py-8">
              Sem pagamentos registados até ao momento.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {charts.paymentMethods.map((pm) => {
                const pct = Math.round((pm.total / totalPayments) * 100);
                return (
                  <div key={pm.method} className="py-3 space-y-1.5 tabular-nums">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {pm.method} <span className="text-slate-400">({pm.count}x)</span>
                      </span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(pm.total, settings)} · {pct}%
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div
                        style={{ width: `${pct}%` }}
                        className="h-full rounded-full bg-gradient-to-r from-amber-500 to-orange-400 dark:from-[#D1AC66] dark:to-amber-300"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Row 5: Operational Alerts & Recent Activity */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 sm:p-6 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)]">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Alertas Operacionais</h3>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-amber-600 dark:text-[#D1AC66] hover:underline"
            >
              Ver todos
            </button>
          </div>
          {alerts.length === 0 ? (
            <p className="text-xs text-slate-400 dark:text-slate-500 py-4">Nenhum alerta pendente neste momento.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {alerts.map((al) => (
                <button
                  key={al.id}
                  type="button"
                  onClick={() => onNavigate(al.targetModule)}
                  className="w-full py-3 flex items-start gap-3 text-left hover:bg-slate-50/80 dark:hover:bg-white/[0.02] px-2 -mx-2 rounded-xl transition-colors"
                >
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 mt-1.5 ${
                      al.severity === 'critical'
                        ? 'bg-red-500'
                        : al.severity === 'warning'
                          ? 'bg-amber-500'
                          : 'bg-sky-500'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{al.title}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {al.category} · {al.description}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-5 sm:p-6 shadow-[0_8px_24px_-12px_rgba(15,23,42,0.08)]">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Atividades Recentes</h3>
            <span className="text-[11px] uppercase tracking-[0.08em] text-slate-400">Auditoria</span>
          </div>
          {recentActivities.length === 0 ? (
            <p className="text-xs text-slate-400 dark:text-slate-500 py-4">Ainda sem operações registadas.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
              {recentActivities.map((act) => (
                <div key={act.id} className="py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {act.action} · <span className="text-slate-500 dark:text-slate-400">{act.module}</span>
                    </p>
                    <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {act.user_name} · {act.details}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap tabular-nums">
                    {formatDateTimePT(act.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
