import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatCurrencyParts, formatDatePT, todayLuandaISO } from '../lib/format';
import type { FinancialTransaction, HotelSettings } from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { DataTable, type Column } from './ui/DataTable';
import { MetricCard } from './ui/MetricCard';
import { Modal } from './ui/Modal';

interface FinanceModuleProps {
  settings: HotelSettings;
  canEdit: boolean;
  canDelete: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const REVENUE_CATEGORIES = ['Hospedagem', 'Restaurante', 'Bar', 'Lavandaria', 'Eventos', 'Outros Serviços'];
const EXPENSE_CATEGORIES = [
  'Salários',
  'Água',
  'Energia',
  'Internet',
  'Compras',
  'Manutenção',
  'Limpeza',
  'Fornecedores',
  'Impostos',
  'Outras Despesas',
];

export const FinanceModule: React.FC<FinanceModuleProps> = ({ settings, canEdit, canDelete, onNotify }) => {
  const [transactions, setTransactions] = useState<FinancialTransaction[]>([]);
  const [tab, setTab] = useState<'all' | 'receivables' | 'payables' | 'pnl'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FinancialTransaction | null>(null);
  const [form, setForm] = useState({
    type: 'Receita' as 'Receita' | 'Despesa',
    category: 'Hospedagem',
    description: '',
    amount: 0,
    due_date: todayLuandaISO(),
    status: 'Pago' as 'Pago' | 'Pendente' | 'Atrasado',
    payment_method: 'Multicaixa',
  });
  const [deleteTarget, setDeleteTarget] = useState<FinancialTransaction | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const p = new URLSearchParams();
      if (fromDate) p.set('from', fromDate);
      if (toDate) p.set('to', toDate);
      const res = await apiFetch<{ transactions: FinancialTransaction[] }>(
        `/api/finance/transactions?${p.toString()}`,
      );
      setTransactions(res.transactions);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar dados financeiros.');
    }
  };

  useEffect(() => {
    load();
  }, [fromDate, toDate]);

  const summary = useMemo(() => {
    const paidRev = transactions
      .filter((t) => t.type === 'Receita' && t.status === 'Pago')
      .reduce((s, t) => s + t.amount, 0);
    const paidExp = transactions
      .filter((t) => t.type === 'Despesa' && t.status === 'Pago')
      .reduce((s, t) => s + t.amount, 0);
    const receivables = transactions
      .filter((t) => t.type === 'Receita' && t.status !== 'Pago')
      .reduce((s, t) => s + t.amount, 0);
    const payables = transactions
      .filter((t) => t.type === 'Despesa' && t.status !== 'Pago')
      .reduce((s, t) => s + t.amount, 0);
    return { paidRev, paidExp, net: paidRev - paidExp, receivables, payables };
  }, [transactions]);

  const filtered = useMemo(() => {
    if (tab === 'receivables') return transactions.filter((t) => t.type === 'Receita' && t.status !== 'Pago');
    if (tab === 'payables') return transactions.filter((t) => t.type === 'Despesa' && t.status !== 'Pago');
    return transactions;
  }, [transactions, tab]);

  const pnlByCategory = useMemo(() => {
    const map = new Map<string, { type: string; category: string; total: number }>();
    for (const t of transactions) {
      if (t.status !== 'Pago') continue;
      const key = `${t.type}:${t.category}`;
      const cur = map.get(key) || { type: t.type, category: t.category, total: 0 };
      cur.total += t.amount;
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [transactions]);

  const openCreate = (type: 'Receita' | 'Despesa') => {
    setEditing(null);
    setForm({
      type,
      category: type === 'Receita' ? 'Hospedagem' : 'Fornecedores',
      description: '',
      amount: 0,
      due_date: todayLuandaISO(),
      status: 'Pago',
      payment_method: settings.payment_methods[0] || 'Multicaixa',
    });
    setModalOpen(true);
  };

  const openEdit = (t: FinancialTransaction) => {
    setEditing(t);
    setForm({
      type: t.type,
      category: t.category,
      description: t.description,
      amount: t.amount,
      due_date: t.due_date,
      status: t.status,
      payment_method: t.payment_method,
    });
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/finance/transactions/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        onNotify('success', 'Lançamento financeiro atualizado.');
      } else {
        await apiFetch('/api/finance/transactions', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        onNotify('success', `${form.type} registada com sucesso.`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar movimento.');
    } finally {
      setSaving(false);
    }
  };

  const markPaid = async (t: FinancialTransaction) => {
    try {
      await apiFetch(`/api/finance/transactions/${t.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...t, status: 'Pago', paid_date: todayLuandaISO() }),
      });
      onNotify('success', 'Lançamento liquidado.');
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao liquidar.');
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/finance/transactions/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify('success', 'Movimento eliminado.');
      setDeleteTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar.');
    } finally {
      setSaving(false);
    }
  };

  const columns: Column<FinancialTransaction>[] = [
    {
      key: 'date',
      header: 'Data',
      render: (t) => <span className="font-mono text-xs">{formatDatePT(t.paid_date || t.due_date)}</span>,
    },
    {
      key: 'type',
      header: 'Classificação',
      render: (t) => (
        <div>
          <span
            className={`font-semibold text-xs ${
              t.type === 'Receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {t.type}
          </span>
          <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
          <span>{t.category}</span>
        </div>
      ),
    },
    {
      key: 'desc',
      header: 'Descrição',
      render: (t) => <span className="font-medium text-slate-900 dark:text-white">{t.description}</span>,
    },
    {
      key: 'method',
      header: 'Método',
      render: (t) => t.payment_method,
    },
    {
      key: 'status',
      header: 'Estado',
      render: (t) => (
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
            t.status === 'Pago'
              ? 'text-emerald-700 dark:text-emerald-400'
              : t.status === 'Atrasado'
                ? 'text-red-600 dark:text-red-400'
                : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              t.status === 'Pago' ? 'bg-emerald-500' : t.status === 'Atrasado' ? 'bg-red-500' : 'bg-amber-500'
            }`}
          />
          {t.status}
        </span>
      ),
    },
    {
      key: 'amount',
      header: 'Valor',
      align: 'right',
      render: (t) => (
        <span
          className={`font-mono font-semibold ${
            t.type === 'Receita' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
          }`}
        >
          {t.type === 'Receita' ? '+' : '-'} {formatCurrency(t.amount, settings)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (t) => (
        <div className="inline-flex items-center gap-1">
          {canEdit && t.status !== 'Pago' && (
            <button
              type="button"
              onClick={() => markPaid(t)}
              className="p-1.5 rounded text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
              title="Marcar como Pago"
            >
              <CheckCircle className="w-4 h-4" />
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => openEdit(t)}
              className="p-1.5 rounded text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66]"
              title="Editar"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => setDeleteTarget(t)}
              className="p-1.5 rounded text-slate-400 hover:text-red-600"
              title="Eliminar"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Tesouraria &amp; Controlo
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Gestão Financeira
          </h2>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2.5">
            <button type="button" onClick={() => openCreate('Receita')} className="hms-btn-secondary">
              <Plus className="w-3.5 h-3.5 text-emerald-600" />
              Registar Receita
            </button>
            <button type="button" onClick={() => openCreate('Despesa')} className="hms-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Registar Despesa
            </button>
          </div>
        )}
      </div>

      {/* 5 Individual Financial KPI Cards */}
      {(() => {
        const paidRevParts = formatCurrencyParts(summary.paidRev, settings);
        const paidExpParts = formatCurrencyParts(summary.paidExp, settings);
        const netParts = formatCurrencyParts(summary.net, settings);
        const recParts = formatCurrencyParts(summary.receivables, settings);
        const payParts = formatCurrencyParts(summary.payables, settings);
        const margin = summary.paidRev > 0 ? Math.round((summary.net / summary.paidRev) * 100) : 0;

        return (
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
            <MetricCard
              compact
              label="Receitas Recebidas"
              value={paidRevParts.value}
              unit={paidRevParts.unit}
              tone="emerald"
              meta="Liquidadas no período"
              onClick={() => setTab('all')}
            />
            <MetricCard
              compact
              label="Despesas Pagas"
              value={paidExpParts.value}
              unit={paidExpParts.unit}
              tone="crimson"
              meta="Custos operacionais"
              onClick={() => setTab('all')}
            />
            <MetricCard
              compact
              label="Lucro Líquido"
              value={netParts.value}
              unit={netParts.unit}
              note={`${margin}%`}
              tone={summary.net >= 0 ? 'navy' : 'crimson'}
              meta="Resultado efetivo"
              onClick={() => setTab('pnl')}
            />
            <MetricCard
              compact
              label="Contas a Receber"
              value={recParts.value}
              unit={recParts.unit}
              tone="gold"
              meta="Receitas pendentes"
              onClick={() => setTab('receivables')}
            />
            <MetricCard
              compact
              label="Contas a Pagar"
              value={payParts.value}
              unit={payParts.unit}
              tone="crimson"
              meta="Obrigações em aberto"
              onClick={() => setTab('payables')}
            />
          </section>
        );
      })()}

      {/* Underline Tabs & Inline Period Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.07]">
        <div className="flex flex-wrap gap-6 -mb-px">
          {([
            { id: 'all', label: 'Fluxo de Caixa' },
            { id: 'receivables', label: 'Contas a Receber' },
            { id: 'payables', label: 'Contas a Pagar' },
            { id: 'pnl', label: 'Lucros & Prejuízos' },
          ] as const).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                  : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs pb-2">
          <span className="text-slate-400">De</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="px-2.5 py-1 text-xs font-mono rounded-lg border border-slate-200/80 dark:border-white/[0.09] bg-white dark:bg-[#0C1424]"
          />
          <span className="text-slate-400">até</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="px-2.5 py-1 text-xs font-mono rounded-lg border border-slate-200/80 dark:border-white/[0.09] bg-white dark:bg-[#0C1424]"
          />
          {(fromDate || toDate) && (
            <button
              type="button"
              onClick={() => {
                setFromDate('');
                setToDate('');
              }}
              className="text-[#B3883F] dark:text-[#D1AC66] hover:underline ml-1"
            >
              Limpar
            </button>
          )}
        </div>
      </div>

      {tab === 'pnl' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {(['Receita', 'Despesa'] as const).map((kind) => (
            <div key={kind} className="hms-surface p-6">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">
                {kind === 'Receita' ? 'Receitas por Categoria' : 'Despesas por Categoria'}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-white/[0.05] text-sm">
                {pnlByCategory
                  .filter((r) => r.type === kind)
                  .map((r) => (
                    <div key={r.category} className="py-3 flex justify-between tabular-nums">
                      <span className="text-slate-600 dark:text-slate-300">{r.category}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(r.total, settings)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <DataTable
          data={filtered}
          columns={columns}
          rowKey={(t) => t.id}
          searchPlaceholder="Pesquisar por descrição, categoria ou método..."
          searchFilter={(t, q) =>
            t.description.toLowerCase().includes(q) ||
            t.category.toLowerCase().includes(q) ||
            t.payment_method.toLowerCase().includes(q)
          }
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? 'Editar Movimento Financeiro' : `Registar ${form.type}`}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="finance-form" disabled={saving} className="hms-btn-primary">
              Guardar Movimento
            </button>
          </>
        }
      >
        <form id="finance-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Tipo</label>
              <select
                value={form.type}
                onChange={(e) => {
                  const tp = e.target.value as 'Receita' | 'Despesa';
                  setForm({
                    ...form,
                    type: tp,
                    category: tp === 'Receita' ? REVENUE_CATEGORIES[0] : EXPENSE_CATEGORIES[0],
                  });
                }}
                className="hms-input"
              >
                <option value="Receita">Receita</option>
                <option value="Despesa">Despesa</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Categoria</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value })}
                className="hms-input"
              >
                {(form.type === 'Receita' ? REVENUE_CATEGORIES : EXPENSE_CATEGORIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="hms-label">Descrição</label>
            <input
              type="text"
              required
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="hms-input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Valor (AOA)</label>
              <input
                type="number"
                required
                min={1}
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Data</label>
              <input
                type="date"
                required
                value={form.due_date}
                onChange={(e) => setForm({ ...form, due_date: e.target.value })}
                className="hms-input font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Estado</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as 'Pago' | 'Pendente' | 'Atrasado' })}
                className="hms-input"
              >
                <option value="Pago">Pago</option>
                <option value="Pendente">Pendente</option>
                <option value="Atrasado">Atrasado</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Método de Pagamento</label>
              <select
                value={form.payment_method}
                onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
                className="hms-input"
              >
                {settings.payment_methods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar Movimento"
        message={`Pretende eliminar "${deleteTarget?.description}"?`}
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
