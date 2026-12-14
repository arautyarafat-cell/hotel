import React, { useEffect, useState } from 'react';
import { FileDown, FileSpreadsheet, Printer } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportReportExcel, exportReportPDF } from '../lib/exports';
import { formatCurrency, formatCurrencyParts, formatDatePT } from '../lib/format';
import type { HotelSettings } from '../types/hms';
import { MetricCard } from './ui/MetricCard';

interface ReportsModuleProps {
  settings: HotelSettings;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const REPORT_TYPES = [
  { id: 'desempenho', label: 'Desempenho Geral' },
  { id: 'reservas', label: 'Reservas' },
  { id: 'ocupacao', label: 'Ocupação' },
  { id: 'checkins', label: 'Check-ins' },
  { id: 'checkouts', label: 'Check-outs' },
  { id: 'hospedes', label: 'Hóspedes' },
  { id: 'financeiro', label: 'Financeiro' },
  { id: 'receitas', label: 'Receitas' },
  { id: 'despesas', label: 'Despesas' },
  { id: 'lucros', label: 'Lucros' },
  { id: 'pagamentos', label: 'Pagamentos' },
  { id: 'stock', label: 'Stock' },
  { id: 'funcionarios', label: 'Funcionários' },
];

const PERIODS = [
  { id: 'day', label: 'Hoje' },
  { id: 'week', label: 'Semana' },
  { id: 'month', label: 'Mês' },
  { id: 'quarter', label: 'Trimestre' },
  { id: 'year', label: 'Ano' },
];

export const ReportsModule: React.FC<ReportsModuleProps> = ({ settings, onNotify }) => {
  const [reportType, setReportType] = useState('desempenho');
  const [period, setPeriod] = useState('month');
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [summary, setSummary] = useState<{
    from: string;
    to: string;
    receitas: number;
    despesas: number;
    lucro: number;
    registos: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        rows: Array<Record<string, unknown>>;
        summary: { from: string; to: string; receitas: number; despesas: number; lucro: number; registos: number };
      }>(`/api/reports?type=${reportType}&period=${period}`);
      setRows(res.rows);
      setSummary(res.summary);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao gerar relatório.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [reportType, period]);

  const currentLabel = REPORT_TYPES.find((r) => r.id === reportType)?.label || 'Relatório';
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Inteligência de Gestão
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Centro de Relatórios
          </h2>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() =>
              exportReportPDF(
                currentLabel,
                summary ? `Período: ${formatDatePT(summary.from)} a ${formatDatePT(summary.to)}` : '',
                rows,
                settings,
              )
            }
            className="hms-btn-secondary"
          >
            <FileDown className="w-3.5 h-3.5 text-red-600" />
            PDF
          </button>
          <button
            type="button"
            onClick={() => exportReportExcel(currentLabel, rows)}
            className="hms-btn-secondary"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            Excel
          </button>
          <button type="button" onClick={() => window.print()} className="hms-btn-primary">
            <Printer className="w-3.5 h-3.5" />
            Imprimir
          </button>
        </div>
      </div>

      {/* Minimalist Period & Report Selector */}
      <div className="space-y-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/[0.06]">
            {PERIODS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPeriod(p.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  period === p.id
                    ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
          {summary && (
            <span className="font-mono text-xs text-slate-400 tabular-nums">
              {formatDatePT(summary.from)} — {formatDatePT(summary.to)}
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-5 border-b border-slate-200/80 dark:border-white/[0.07]">
          {REPORT_TYPES.map((rt) => (
            <button
              key={rt.id}
              type="button"
              onClick={() => setReportType(rt.id)}
              className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
                reportType === rt.id
                  ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {rt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 4 Individual Report Summary Cards */}
      {summary && (() => {
        const revParts = formatCurrencyParts(summary.receitas, settings);
        const expParts = formatCurrencyParts(summary.despesas, settings);
        const netParts = formatCurrencyParts(summary.lucro, settings);
        const margin = summary.receitas > 0 ? Math.round((summary.lucro / summary.receitas) * 100) : 0;

        return (
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <MetricCard
              label="Receitas do Período"
              value={revParts.value}
              unit={revParts.unit}
              tone="emerald"
              meta={`${formatDatePT(summary.from)} a ${formatDatePT(summary.to)}`}
            />
            <MetricCard
              label="Despesas do Período"
              value={expParts.value}
              unit={expParts.unit}
              tone="crimson"
              meta="Saídas contabilizadas"
            />
            <MetricCard
              label="Resultado Líquido"
              value={netParts.value}
              unit={netParts.unit}
              note={`${margin}% margem`}
              tone={summary.lucro >= 0 ? 'navy' : 'crimson'}
              meta="Saldo operacional do período"
            />
            <MetricCard
              label="Registos Analisados"
              value={String(summary.registos)}
              unit="linhas"
              tone="gold"
              meta={currentLabel}
            />
          </section>
        );
      })()}

      {/* Report Table */}
      <div className="hms-surface overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200/75 dark:border-white/[0.07] flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{currentLabel}</h3>
          <span className="font-mono text-xs text-slate-400 tabular-nums">{rows.length} linha(s)</span>
        </div>
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400">A processar relatório...</div>
        ) : rows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-400">
            Sem registos encontrados para o período selecionado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="bg-[#FAFAF8]/80 dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/[0.07]">
                  {headers.map((h) => (
                    <th key={h} className="px-5 py-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 whitespace-nowrap">
                      {h.replace(/_/g, ' ')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100/90 dark:divide-white/[0.05]">
                {rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#FAFAF8] dark:hover:bg-white/[0.025]">
                    {headers.map((h) => (
                      <td key={h} className="px-5 py-3 text-slate-700 dark:text-slate-200 tabular-nums whitespace-nowrap">
                        {typeof row[h] === 'number' &&
                        /Valor|Total|Salário|Tarifa|Receita|Gasto/i.test(h)
                          ? formatCurrency(row[h] as number, settings)
                          : String(row[h] ?? '—')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
