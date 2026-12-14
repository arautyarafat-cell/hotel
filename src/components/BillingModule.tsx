import React, { useEffect, useState } from 'react';
import { CreditCard, FileDown, Plus, Printer } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportInvoicePDF } from '../lib/exports';
import { formatCurrency, formatDatePT } from '../lib/format';
import type { Guest, HotelSettings, Invoice, Payment } from '../types/hms';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';

interface BillingModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const BillingModule: React.FC<BillingModuleProps> = ({ settings, canCreate, onNotify }) => {
  const [tab, setTab] = useState<'invoices' | 'payments'>('invoices');
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);

  const defaultDocForm = () => ({
    doc_type: 'Fatura' as 'Fatura' | 'Recibo' | 'Nota de Pagamento',
    guest_id: 0,
    discount_amount: 0,
    tax_rate: settings.tax_rate,
    paid_amount: 0,
    payment_method: settings.payment_methods[0] || 'Multicaixa',
    notes: '',
    items: [{ description: 'Serviço de Hospedagem / Eventos', quantity: 1, unit_price: 50000 }],
  });

  const [newDocOpen, setNewDocOpen] = useState(false);
  const [docForm, setDocForm] = useState(defaultDocForm);

  const openNewDoc = () => {
    setDocForm(defaultDocForm());
    setNewDocOpen(true);
  };

  const [payTarget, setPayTarget] = useState<Invoice | null>(null);
  const [payForm, setPayForm] = useState({
    amount: 0,
    method: settings.payment_methods[0] || 'Multicaixa',
    reference: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [invRes, payRes, gRes] = await Promise.all([
        apiFetch<{ invoices: Invoice[] }>('/api/billing/invoices'),
        apiFetch<{ payments: Payment[] }>('/api/billing/payments'),
        apiFetch<{ guests: Guest[] }>('/api/guests'),
      ]);
      setInvoices(invRes.invoices);
      setPayments(payRes.payments);
      setGuests(gRes.guests);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar faturação.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch<{ doc_number: string }>('/api/billing/invoices', {
        method: 'POST',
        body: JSON.stringify(docForm),
      });
      onNotify('success', `Documento ${res.doc_number} emitido.`);
      setNewDocOpen(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao emitir documento.');
    } finally {
      setSaving(false);
    }
  };

  const handleRegisterPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/billing/invoices/${payTarget.id}/pay`, {
        method: 'POST',
        body: JSON.stringify(payForm),
      });
      onNotify('success', 'Pagamento registado com sucesso.');
      setPayTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar pagamento.');
    } finally {
      setSaving(false);
    }
  };

  const docSubtotal = docForm.items.reduce((s, it) => s + it.quantity * it.unit_price, 0);
  const docTax = Math.round(Math.max(0, docSubtotal - docForm.discount_amount) * (docForm.tax_rate / 100));
  const docGrand = Math.max(0, docSubtotal - docForm.discount_amount) + docTax;

  const invoiceColumns: Column<Invoice>[] = [
    {
      key: 'doc',
      header: 'Documento',
      render: (i) => (
        <div>
          <p className="font-mono font-semibold text-slate-900 dark:text-white">{i.doc_number}</p>
          <p className="text-[11px] text-slate-400">{i.doc_type}</p>
        </div>
      ),
    },
    {
      key: 'guest',
      header: 'Cliente / Hóspede',
      render: (i) => i.guest_name || 'Consumidor Final',
    },
    {
      key: 'date',
      header: 'Emissão',
      render: (i) => <span className="font-mono text-xs">{formatDatePT(i.issue_date)}</span>,
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      render: (i) => <span className="font-mono font-semibold">{formatCurrency(i.total_amount, settings)}</span>,
    },
    {
      key: 'paid',
      header: 'Liquidado',
      align: 'right',
      render: (i) => (
        <div>
          <p className="font-mono text-emerald-700 dark:text-emerald-400">{formatCurrency(i.paid_amount, settings)}</p>
          {i.total_amount > i.paid_amount && (
            <p className="text-[11px] font-mono text-[#B3883F] dark:text-[#D1AC66]">
              Falta: {formatCurrency(i.total_amount - i.paid_amount, settings)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Estado',
      render: (i) => (
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-medium ${
            i.status === 'Pago'
              ? 'text-emerald-700 dark:text-emerald-400'
              : i.status === 'Parcial'
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-red-600 dark:text-red-400'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              i.status === 'Pago' ? 'bg-emerald-500' : i.status === 'Parcial' ? 'bg-amber-500' : 'bg-red-500'
            }`}
          />
          {i.status}
        </span>
      ),
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (i) => (
        <div className="inline-flex items-center gap-1">
          {canCreate && i.status !== 'Pago' && (
            <button
              type="button"
              onClick={() => {
                setPayTarget(i);
                setPayForm({
                  amount: Math.max(0, i.total_amount - i.paid_amount),
                  method: settings.payment_methods[0] || 'Multicaixa',
                  reference: '',
                  notes: '',
                });
              }}
              className="p-1.5 rounded text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
              title="Registar Pagamento (Parcial ou Total)"
            >
              <CreditCard className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => exportInvoicePDF(i, settings)}
            className="p-1.5 rounded text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66]"
            title="Exportar PDF"
          >
            <FileDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => exportInvoicePDF(i, settings)}
            className="p-1.5 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white"
            title="Imprimir / PDF"
          >
            <Printer className="w-4 h-4" />
          </button>
        </div>
      ),
    },
  ];

  const paymentColumns: Column<Payment>[] = [
    { key: 'date', header: 'Data', render: (p) => <span className="font-mono text-xs">{formatDatePT(p.payment_date)}</span> },
    { key: 'inv', header: 'Documento', render: (p) => <span className="font-mono">{p.invoice_number || '—'}</span> },
    { key: 'guest', header: 'Cliente', render: (p) => p.guest_name || 'Consumidor Final' },
    { key: 'method', header: 'Método', render: (p) => p.method },
    { key: 'ref', header: 'Referência', render: (p) => <span className="font-mono text-xs">{p.reference || '—'}</span> },
    {
      key: 'amount',
      header: 'Valor',
      align: 'right',
      render: (p) => (
        <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
          {formatCurrency(p.amount, settings)}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Documentos Fiscais
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Faturação &amp; Pagamentos
          </h2>
        </div>

        {canCreate && (
          <button type="button" onClick={openNewDoc} className="hms-btn-primary">
            <Plus className="w-3.5 h-3.5" />
            Emitir Documento
          </button>
        )}
      </div>

      {/* Underline Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {[
          { id: 'invoices' as const, label: 'Documentos Emitidos', count: invoices.length },
          { id: 'payments' as const, label: 'Histórico de Pagamentos', count: payments.length },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
              tab === item.id
                ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {item.label} <span className="ml-1 font-mono text-[11px] opacity-60">{item.count}</span>
          </button>
        ))}
      </div>

      {tab === 'invoices' ? (
        <DataTable
          data={invoices}
          columns={invoiceColumns}
          rowKey={(i) => i.id}
          searchPlaceholder="Pesquisar por número, tipo ou cliente..."
          searchFilter={(i, q) =>
            i.doc_number.toLowerCase().includes(q) ||
            i.doc_type.toLowerCase().includes(q) ||
            (i.guest_name || '').toLowerCase().includes(q)
          }
        />
      ) : (
        <DataTable
          data={payments}
          columns={paymentColumns}
          rowKey={(p) => p.id}
          searchPlaceholder="Pesquisar por cliente, método ou referência..."
          searchFilter={(p, q) =>
            (p.guest_name || '').toLowerCase().includes(q) ||
            p.method.toLowerCase().includes(q) ||
            (p.reference || '').toLowerCase().includes(q)
          }
        />
      )}

      {/* Emit Document Modal */}
      <Modal
        open={newDocOpen}
        onClose={() => setNewDocOpen(false)}
        title="Emitir Documento Fiscal"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setNewDocOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="doc-form" disabled={saving} className="hms-btn-primary">
              Emitir Documento
            </button>
          </>
        }
      >
        <form id="doc-form" onSubmit={handleCreateDoc} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Tipo de Documento</label>
              <select
                value={docForm.doc_type}
                onChange={(e) =>
                  setDocForm({ ...docForm, doc_type: e.target.value as 'Fatura' | 'Recibo' | 'Nota de Pagamento' })
                }
                className="hms-input"
              >
                <option value="Fatura">Fatura</option>
                <option value="Recibo">Recibo</option>
                <option value="Nota de Pagamento">Nota de Pagamento</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Cliente / Hóspede</label>
              <select
                value={docForm.guest_id}
                onChange={(e) => setDocForm({ ...docForm, guest_id: Number(e.target.value) })}
                className="hms-input"
              >
                <option value={0}>Consumidor Final</option>
                {guests.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="hms-label mb-0">Itens do Documento</label>
              <button
                type="button"
                onClick={() =>
                  setDocForm({
                    ...docForm,
                    items: [...docForm.items, { description: '', quantity: 1, unit_price: 0 }],
                  })
                }
                className="text-xs text-[#B3883F] dark:text-[#D1AC66] font-medium hover:underline"
              >
                + Adicionar Linha
              </button>
            </div>
            {docForm.items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  required
                  placeholder="Descrição"
                  value={it.description}
                  onChange={(e) => {
                    setDocForm({
                      ...docForm,
                      items: docForm.items.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row)),
                    });
                  }}
                  className="col-span-5 hms-input"
                />
                <input
                  type="number"
                  min={1}
                  value={it.quantity}
                  onChange={(e) => {
                    const qty = Number(e.target.value);
                    setDocForm({
                      ...docForm,
                      items: docForm.items.map((row, i) => (i === idx ? { ...row, quantity: qty } : row)),
                    });
                  }}
                  className="col-span-2 hms-input font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={it.unit_price}
                  onChange={(e) => {
                    const price = Number(e.target.value);
                    setDocForm({
                      ...docForm,
                      items: docForm.items.map((row, i) => (i === idx ? { ...row, unit_price: price } : row)),
                    });
                  }}
                  className="col-span-4 hms-input font-mono"
                />
                <button
                  type="button"
                  disabled={docForm.items.length <= 1}
                  onClick={() =>
                    setDocForm({
                      ...docForm,
                      items: docForm.items.filter((_, i) => i !== idx),
                    })
                  }
                  className="col-span-1 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  title="Remover linha"
                >
                  ×
                </button>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="hms-label">Desconto (AOA)</label>
              <input
                type="number"
                min={0}
                value={docForm.discount_amount}
                onChange={(e) => setDocForm({ ...docForm, discount_amount: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">IVA (%)</label>
              <input
                type="number"
                min={0}
                value={docForm.tax_rate}
                onChange={(e) => setDocForm({ ...docForm, tax_rate: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Recebido Agora</label>
              <input
                type="number"
                min={0}
                value={docForm.paid_amount}
                onChange={(e) => setDocForm({ ...docForm, paid_amount: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Método</label>
              <select
                value={docForm.payment_method}
                onChange={(e) => setDocForm({ ...docForm, payment_method: e.target.value })}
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

          <div className="pt-3 border-t border-slate-200/75 dark:border-white/[0.07] flex justify-between text-sm font-semibold tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">Total com IVA ({docForm.tax_rate}%)</span>
            <span className="font-mono text-lg text-slate-900 dark:text-white">{formatCurrency(docGrand, settings)}</span>
          </div>
        </form>
      </Modal>

      {/* Register Partial/Full Payment Modal */}
      <Modal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        title={payTarget ? `Registar Pagamento — ${payTarget.doc_number}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setPayTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="pay-form" disabled={saving} className="hms-btn-primary">
              Confirmar Pagamento
            </button>
          </>
        }
      >
        <form id="pay-form" onSubmit={handleRegisterPay} className="space-y-3.5">
          <div>
            <label className="hms-label">Valor a Pagar (AOA)</label>
            <input
              type="number"
              required
              min={1}
              value={payForm.amount}
              onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>
          <div>
            <label className="hms-label">Método de Pagamento</label>
            <select
              value={payForm.method}
              onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
              className="hms-input"
            >
              {settings.payment_methods.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="hms-label">Referência / Comprovativo</label>
            <input
              type="text"
              value={payForm.reference}
              onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
              placeholder="Ex.: MCX-49201"
              className="hms-input font-mono"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
};
