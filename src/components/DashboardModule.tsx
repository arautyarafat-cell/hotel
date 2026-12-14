import React, { useEffect, useState } from 'react';
import { ArrowUpRight, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatCurrencyParts, formatDateTimePT } from '../lib/format';
import type { DashboardData, HotelSettings } from '../types/hms';
import { MetricCard } from './ui/MetricCard';

interface DashboardModuleProps {
  settings: HotelSettings;
  onNavigate: (module: string) => void;
}

function compactAmount(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(0)}k`;
  return String(Math.round(val));
}

export const DashboardModule: React.FC<DashboardModuleProps> = ({ settings, onNavigate }) => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hoveredMonth, setHoveredMonth] = useState<number | null>(null);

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
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-32 hms-surface animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div className="h-28 hms-surface animate-pulse" />
          <div className="h-28 hms-surface animate-pulse" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 hms-surface animate-pulse" />
          <div className="lg:col-span-5 h-80 hms-surface animate-pulse" />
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

  // SVG dimensions for Revenue vs Expenses
  const chartW = 640;
  const chartH = 225;
  const padL = 52;
  const padR = 16;
  const padT = 18;
  const padB = 30;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const colStep = series.length > 0 ? plotW / series.length : plotW;

  // SVG dimensions for Occupancy Area Sparkline
  const occW = 420;
  const occH = 140;
  const occPadX = 18;
  const occPadY = 18;
  const occPlotW = occW - occPadX * 2;
  const occPlotH = occH - occPadY * 2;

  const occPoints = series.map((m, i) => {
    const x = occPadX + (series.length > 1 ? (i / (series.length - 1)) * occPlotW : occPlotW / 2);
    const y = occPadY + occPlotH - (Math.min(100, Math.max(0, m.occupancy)) / 100) * occPlotH;
    return { x, y, ...m };
  });

  const occLinePath =
    occPoints.length > 0
      ? occPoints.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`).join(' ')
      : '';
  const occAreaPath =
    occPoints.length > 0
      ? `${occLinePath} L ${occPoints[occPoints.length - 1].x.toFixed(1)} ${(occPadY + occPlotH).toFixed(1)} L ${occPoints[0].x.toFixed(1)} ${(occPadY + occPlotH).toFixed(1)} Z`
      : '';

  const monthlyRevParts = formatCurrencyParts(kpis.monthlyRevenue, settings);
  const netProfitParts = formatCurrencyParts(kpis.netProfit, settings);
  const revparParts = formatCurrencyParts(kpis.revpar, settings);

  const profitMargin =
    kpis.annualRevenue > 0 ? Math.round((kpis.netProfit / kpis.annualRevenue) * 100) : 0;

  const occTrend = series.map((m) => m.occupancy);
  const revTrend = series.map((m) => m.revenue);
  const netTrend = series.map((m) => m.revenue - m.expenses);
  const bookingsTrend = series.map((m) => m.bookings);

  const roomInventoryTotal = Math.max(1, kpis.totalRooms);
  const roomStateItems = [
    {
      label: 'Disponíveis',
      value: kpis.availableRooms,
      share: Math.round((kpis.availableRooms / roomInventoryTotal) * 100),
      accent: 'text-emerald-700 dark:text-emerald-400',
      bar: 'bg-emerald-500',
      nav: 'rooms',
    },
    {
      label: 'Ocupados',
      value: kpis.occupiedRooms,
      share: Math.round((kpis.occupiedRooms / roomInventoryTotal) * 100),
      accent: 'text-slate-900 dark:text-white',
      bar: 'bg-[#0A1628] dark:bg-slate-200',
      nav: 'rooms',
    },
    {
      label: 'Reservados',
      value: kpis.reservedRooms,
      share: Math.round((kpis.reservedRooms / roomInventoryTotal) * 100),
      accent: 'text-[#9B732F] dark:text-[#D1AC66]',
      bar: 'bg-[#B3883F]',
      nav: 'reservations',
    },
    {
      label: 'Manutenção',
      value: kpis.maintenanceRooms,
      share: Math.round((kpis.maintenanceRooms / roomInventoryTotal) * 100),
      accent: kpis.maintenanceRooms > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-500 dark:text-slate-400',
      bar: 'bg-red-500',
      nav: 'maintenance',
    },
  ];

  const dailyMovementItems = [
    {
      label: 'Check-ins Hoje',
      value: kpis.todayCheckIns,
      sub: 'Entradas previstas',
      accent: 'text-slate-900 dark:text-white',
      nav: 'reception',
    },
    {
      label: 'Check-outs Hoje',
      value: kpis.todayCheckOuts,
      sub: 'Saídas do dia',
      accent: 'text-slate-900 dark:text-white',
      nav: 'reception',
    },
    {
      label: 'Reservas Futuras',
      value: kpis.futureReservations,
      sub: 'Em carteira',
      accent: 'text-[#9B732F] dark:text-[#D1AC66]',
      nav: 'reservations',
    },
    {
      label: 'Canceladas',
      value: kpis.cancelledReservations,
      sub: 'No histórico',
      accent: 'text-slate-500 dark:text-slate-400',
      nav: 'reservations',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Editorial Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Direção Geral · {settings.currency}
          </p>
          <h2 className="font-display text-2xl sm:text-[1.75rem] font-semibold tracking-tight text-slate-900 dark:text-white leading-tight mt-0.5">
            Visão Executiva do Hotel
          </h2>
        </div>
        <div className="flex items-center gap-2.5">
          <button type="button" onClick={load} className="hms-btn-secondary">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button type="button" onClick={() => onNavigate('reservations')} className="hms-btn-primary">
            Nova Reserva
          </button>
        </div>
      </div>

      {/* 4 Individual Executive KPI Cards with Micro-Trends */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <MetricCard
          label="Taxa de Ocupação"
          value={`${kpis.occupancyRate}%`}
          note={`${kpis.occupiedRooms}/${kpis.totalRooms} quartos`}
          trend={occTrend}
          tone="navy"
          meta={`${kpis.availableRooms} disponíveis · ${kpis.reservedRooms} reservados`}
          onClick={() => onNavigate('rooms')}
        />

        <MetricCard
          label="Receita Mensal"
          value={monthlyRevParts.value}
          unit={monthlyRevParts.unit}
          note="Mês atual"
          trend={revTrend}
          tone="gold"
          meta={`Hoje: ${formatCurrency(kpis.dailyRevenue, settings)}`}
          onClick={() => onNavigate('finance')}
        />

        <MetricCard
          label="Lucro Líquido Anual"
          value={netProfitParts.value}
          unit={netProfitParts.unit}
          note={`${profitMargin}% margem`}
          trend={netTrend}
          tone={kpis.netProfit >= 0 ? 'emerald' : 'crimson'}
          meta={`Rec. ${compactAmount(kpis.annualRevenue)} · Desp. ${compactAmount(kpis.totalExpenses)} ${settings.currency}`}
          onClick={() => onNavigate('finance')}
        />

        <MetricCard
          label="RevPAR Médio"
          value={revparParts.value}
          unit={revparParts.unit}
          note={`ADR ${compactAmount(kpis.adr)}`}
          trend={bookingsTrend}
          tone="navy"
          meta={`Tarifa média diária: ${formatCurrency(kpis.adr, settings)}`}
          onClick={() => onNavigate('reports')}
        />
      </section>

      {/* Two Side-by-Side Operational Panels: Rooms State + Daily Movement */}
      <section className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {/* Panel 1: Room Inventory Status */}
        <div className="hms-surface overflow-hidden shadow-[0_1px_2px_rgba(10,22,40,0.03)] flex flex-col">
          <div className="px-5 py-3.5 flex items-center justify-between gap-3">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">Estado dos Quartos</h3>
            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
              {kpis.totalRooms} quartos no inventário
            </span>
          </div>

          {/* Proportional 3px Inventory Distribution Bar */}
          <div className="h-[3px] w-full flex bg-slate-100 dark:bg-white/[0.05] overflow-hidden">
            {roomStateItems.map((item) =>
              item.value > 0 ? (
                <div
                  key={item.label}
                  style={{ width: `${(item.value / roomInventoryTotal) * 100}%` }}
                  className={item.bar}
                />
              ) : null,
            )}
          </div>

          <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-white/[0.06]">
            {roomStateItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.nav)}
                className="px-5 py-4 text-left hover:bg-[#FAFAF8] dark:hover:bg-white/[0.025] transition-colors flex flex-col justify-between"
              >
                <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {item.label}
                </span>
                <p className={`mt-2 text-xl font-semibold tabular-nums leading-none ${item.accent}`}>
                  {item.value}
                </p>
                <span className="mt-1.5 block text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                  {item.share}% do total
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Panel 2: Front Desk Movement & Reservations */}
        <div className="hms-surface overflow-hidden shadow-[0_1px_2px_rgba(10,22,40,0.03)] flex flex-col">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-3">
            <h3 className="text-[13px] font-semibold text-slate-900 dark:text-white">Movimento &amp; Reservas</h3>
            <button
              type="button"
              onClick={() => onNavigate('reception')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#B3883F] dark:text-[#D1AC66] hover:underline whitespace-nowrap"
            >
              <span>Abrir receção</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 dark:divide-white/[0.06]">
            {dailyMovementItems.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => onNavigate(item.nav)}
                className="px-5 py-4 text-left hover:bg-[#FAFAF8] dark:hover:bg-white/[0.025] transition-colors flex flex-col justify-between"
              >
                <span className="block text-xs font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {item.label}
                </span>
                <p className={`mt-2 text-xl font-semibold tabular-nums leading-none ${item.accent}`}>
                  {item.value}
                </p>
                <span className="mt-1.5 block text-[11px] text-slate-400 dark:text-slate-500 truncate">
                  {item.sub}
                </span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Primary Charts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Precision SVG Financial Bar Chart */}
        <div className="lg:col-span-7 hms-surface p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-5">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Evolução Financeira Semestral
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Receitas operacionais face a despesas registadas ({settings.currency})
              </p>
            </div>
            <div className="flex items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-[#0A1628] dark:bg-[#D1AC66]" />
                Receitas
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-slate-300 dark:bg-slate-600" />
                Despesas
              </span>
            </div>
          </div>

          <div className="relative">
            {hoveredMonth !== null && series[hoveredMonth] && (
              <div className="mb-2 sm:mb-0 sm:absolute sm:top-0 sm:right-2 z-10 px-3 py-2 rounded-lg bg-[#0A1628] dark:bg-[#070D19] border border-white/10 text-white text-[11px] tabular-nums shadow-lg pointer-events-none">
                <span className="font-semibold text-[#D1AC66]">{series[hoveredMonth].month}</span>
                <span className="mx-2 text-slate-500">·</span>
                <span>Rec: {formatCurrency(series[hoveredMonth].revenue, settings)}</span>
                <span className="mx-2 text-slate-500">·</span>
                <span className="text-slate-300">Desp: {formatCurrency(series[hoveredMonth].expenses, settings)}</span>
              </div>
            )}

            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className="w-full h-56 overflow-visible select-none"
              role="img"
              aria-label="Gráfico de evolução financeira semestral"
            >
              {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
                const y = padT + plotH - tick * plotH;
                const val = maxMoney * tick;
                return (
                  <g key={tick}>
                    <line
                      x1={padL}
                      x2={chartW - padR}
                      y1={y}
                      y2={y}
                      stroke="currentColor"
                      className="text-slate-200/80 dark:text-white/[0.06]"
                      strokeDasharray={tick === 0 ? undefined : '2 4'}
                    />
                    <text
                      x={padL - 8}
                      y={y + 3}
                      textAnchor="end"
                      className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                    >
                      {compactAmount(val)}
                    </text>
                  </g>
                );
              })}

              {series.map((m, idx) => {
                const cx = padL + idx * colStep + colStep / 2;
                const barW = Math.min(20, colStep * 0.26);
                const revH = Math.max(3, (m.revenue / maxMoney) * plotH);
                const expH = Math.max(3, (m.expenses / maxMoney) * plotH);
                const isHov = hoveredMonth === idx;

                return (
                  <g
                    key={m.month}
                    onMouseEnter={() => setHoveredMonth(idx)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    className="cursor-pointer"
                  >
                    {isHov && (
                      <rect
                        x={padL + idx * colStep + 4}
                        y={padT}
                        width={colStep - 8}
                        height={plotH}
                        rx={4}
                        className="fill-slate-100/80 dark:fill-white/[0.03]"
                      />
                    )}
                    <rect
                      x={cx - barW - 2}
                      y={padT + plotH - revH}
                      width={barW}
                      height={revH}
                      rx={2}
                      className="fill-[#0A1628] dark:fill-[#D1AC66] transition-opacity"
                      opacity={hoveredMonth === null || isHov ? 1 : 0.45}
                    />
                    <rect
                      x={cx + 2}
                      y={padT + plotH - expH}
                      width={barW}
                      height={expH}
                      rx={2}
                      className="fill-slate-300 dark:fill-slate-600 transition-opacity"
                      opacity={hoveredMonth === null || isHov ? 1 : 0.45}
                    />
                    <text
                      x={cx}
                      y={chartH - 8}
                      textAnchor="middle"
                      className={`text-[11px] font-medium ${
                        isHov ? 'fill-[#B3883F] dark:fill-[#D1AC66]' : 'fill-slate-500 dark:fill-slate-400'
                      }`}
                    >
                      {m.month}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* SVG Occupancy Area Trend + Monthly Ledger */}
        <div className="lg:col-span-5 hms-surface p-6 flex flex-col justify-between">
          <div>
            <div className="mb-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Taxa de Ocupação &amp; Reservas
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Curva de procura nos últimos 6 meses
              </p>
            </div>

            <svg
              viewBox={`0 0 ${occW} ${occH}`}
              className="w-full h-32 overflow-visible"
              role="img"
              aria-label="Curva de ocupação mensal"
            >
              <defs>
                <linearGradient id="occGoldFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#B3883F" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#B3883F" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {[0, 50, 100].map((v) => {
                const y = occPadY + occPlotH - (v / 100) * occPlotH;
                return (
                  <line
                    key={v}
                    x1={occPadX}
                    x2={occW - occPadX}
                    y1={y}
                    y2={y}
                    stroke="currentColor"
                    className="text-slate-200/75 dark:text-white/[0.06]"
                    strokeDasharray={v === 0 ? undefined : '2 4'}
                  />
                );
              })}

              {occAreaPath && <path d={occAreaPath} fill="url(#occGoldFill)" />}
              {occLinePath && (
                <path
                  d={occLinePath}
                  fill="none"
                  stroke="#B3883F"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}

              {occPoints.map((pt) => (
                <g key={pt.month}>
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r="3.5"
                    className="fill-white dark:fill-[#0C1424] stroke-[#B3883F] dark:stroke-[#D1AC66]"
                    strokeWidth="2"
                  />
                  <text
                    x={pt.x}
                    y={occH - 2}
                    textAnchor="middle"
                    className="fill-slate-400 dark:fill-slate-500 text-[10px]"
                  >
                    {pt.month}
                  </text>
                </g>
              ))}
            </svg>
          </div>

          <div className="mt-4 pt-3 border-t border-slate-200/75 dark:border-white/[0.07] divide-y divide-slate-100 dark:divide-white/[0.04]">
            {series.map((m) => (
              <div key={m.month} className="py-1.5 flex items-center justify-between text-xs tabular-nums">
                <span className="font-medium text-slate-700 dark:text-slate-300">{m.month}</span>
                <span className="text-slate-500 dark:text-slate-400 font-mono">
                  {m.occupancy}% ocupação · {m.bookings} reservas
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Category Performance & Payment Methods */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 hms-surface p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Desempenho por Categoria de Quarto
          </h3>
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
                  <div className="h-1 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                    <div
                      style={{ width: `${ratio}%` }}
                      className="h-full rounded-full bg-[#0A1628] dark:bg-[#D1AC66]"
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-6 hms-surface p-6">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Métodos de Pagamento
          </h3>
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
                    <div className="h-1 rounded-full bg-slate-100 dark:bg-white/[0.06] overflow-hidden">
                      <div style={{ width: `${pct}%` }} className="h-full rounded-full bg-[#B3883F] dark:bg-[#D1AC66]" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Alerts & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="hms-surface p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Alertas Operacionais</h3>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-medium text-[#B3883F] dark:text-[#D1AC66] hover:underline"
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
                  className="w-full py-3 flex items-start gap-3 text-left hover:bg-[#FAFAF8] dark:hover:bg-white/[0.02] px-2 -mx-2 rounded-lg transition-colors"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 mt-1.5 ${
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

        <div className="hms-surface p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Atividades Recentes</h3>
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
      </div>
    </div>
  );
};
