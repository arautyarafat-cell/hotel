import React, { useEffect, useState } from 'react';
import { AlertTriangle, ArrowDownUp, Pencil, Plus, Trash2, Truck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, formatDateTimePT } from '../lib/format';
import type { HotelSettings, StockItem, StockMovement, Supplier } from '../types/hms';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';

interface StockModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const StockModule: React.FC<StockModuleProps> = ({ settings, canCreate, canEdit, onNotify }) => {
  const [tab, setTab] = useState<'items' | 'movements' | 'suppliers'>('items');
  const [items, setItems] = useState<StockItem[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);

  const [itemModal, setItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<StockItem | null>(null);
  const [itemForm, setItemForm] = useState({
    name: '',
    sku: '',
    category: 'Alimentos',
    unit: 'un',
    quantity: 10,
    min_stock: 5,
    unit_cost: 1000,
    expiry_date: '',
    supplier_id: 0,
    location: 'Armazém Central',
  });

  const [movTarget, setMovTarget] = useState<StockItem | null>(null);
  const [movForm, setMovForm] = useState({
    type: 'Entrada' as 'Entrada' | 'Saída' | 'Ajuste',
    quantity: 1,
    reason: 'Reposição de stock',
    unit_cost: 0,
    register_expense: true,
  });

  const [supModal, setSupModal] = useState(false);
  const [editingSup, setEditingSup] = useState<Supplier | null>(null);
  const [supForm, setSupForm] = useState({ name: '', nif: '', phone: '', email: '', address: '', category: 'Geral' });
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const res = await apiFetch<{ items: StockItem[]; suppliers: Supplier[]; movements: StockMovement[] }>(
        '/api/stock/overview',
      );
      setItems(res.items);
      setSuppliers(res.suppliers);
      setMovements(res.movements);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar armazém.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingItem) {
        await apiFetch(`/api/stock/items/${editingItem.id}`, { method: 'PUT', body: JSON.stringify(itemForm) });
        onNotify('success', 'Artigo atualizado no inventário.');
      } else {
        await apiFetch('/api/stock/items', { method: 'POST', body: JSON.stringify(itemForm) });
        onNotify('success', 'Artigo registado no inventário.');
      }
      setItemModal(false);
      setEditingItem(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar artigo.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = async (item: StockItem) => {
    try {
      await apiFetch(`/api/stock/items/${item.id}`, { method: 'DELETE' });
      onNotify('success', `Artigo "${item.name}" eliminado.`);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar artigo.');
    }
  };

  const handleMovement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!movTarget) return;
    setSaving(true);
    try {
      await apiFetch('/api/stock/movements', {
        method: 'POST',
        body: JSON.stringify({ item_id: movTarget.id, ...movForm }),
      });
      onNotify('success', `Movimento de ${movForm.type} registado.`);
      setMovTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro no movimento de stock.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingSup) {
        await apiFetch(`/api/stock/suppliers/${editingSup.id}`, { method: 'PUT', body: JSON.stringify(supForm) });
        onNotify('success', 'Fornecedor atualizado.');
      } else {
        await apiFetch('/api/stock/suppliers', { method: 'POST', body: JSON.stringify(supForm) });
        onNotify('success', 'Fornecedor registado.');
      }
      setSupModal(false);
      setEditingSup(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar fornecedor.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSupplier = async (s: Supplier) => {
    try {
      await apiFetch(`/api/stock/suppliers/${s.id}`, { method: 'DELETE' });
      onNotify('success', `Fornecedor "${s.name}" eliminado.`);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar fornecedor.');
    }
  };

  const lowStockCount = items.filter((i) => i.quantity <= i.min_stock).length;

  const itemCols: Column<StockItem>[] = [
    {
      key: 'name',
      header: 'Artigo / SKU',
      render: (i) => (
        <div>
          <p className="font-semibold text-slate-900 dark:text-white">{i.name}</p>
          <p className="text-[11px] font-mono text-slate-400">
            {i.sku} · {i.location}
          </p>
        </div>
      ),
    },
    { key: 'cat', header: 'Categoria', render: (i) => i.category },
    {
      key: 'qty',
      header: 'Stock Atual',
      align: 'right',
      render: (i) => (
        <span className={`font-mono font-semibold ${i.quantity <= i.min_stock ? 'text-red-600' : 'text-slate-900 dark:text-white'}`}>
          {i.quantity} {i.unit}
        </span>
      ),
    },
    {
      key: 'min',
      header: 'Mínimo',
      align: 'right',
      render: (i) => <span className="font-mono text-slate-400">{i.min_stock} {i.unit}</span>,
    },
    {
      key: 'cost',
      header: 'Custo Unit.',
      align: 'right',
      render: (i) => <span className="font-mono">{formatCurrency(i.unit_cost, settings)}</span>,
    },
    {
      key: 'exp',
      header: 'Validade',
      render: (i) => <span className="font-mono text-xs">{i.expiry_date ? formatDatePT(i.expiry_date) : '—'}</span>,
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (i) =>
        canEdit ? (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setMovTarget(i);
                setMovForm({
                  type: 'Entrada',
                  quantity: 1,
                  reason: 'Reposição de stock',
                  unit_cost: i.unit_cost,
                  register_expense: true,
                });
              }}
              className="hms-btn-secondary py-1 px-2.5"
            >
              <ArrowDownUp className="w-3 h-3" />
              Movimentar
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingItem(i);
                setItemForm({
                  name: i.name,
                  sku: i.sku,
                  category: i.category,
                  unit: i.unit,
                  quantity: i.quantity,
                  min_stock: i.min_stock,
                  unit_cost: i.unit_cost,
                  expiry_date: i.expiry_date || '',
                  supplier_id: i.supplier_id || 0,
                  location: i.location || 'Armazém Central',
                });
                setItemModal(true);
              }}
              className="p-1.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white"
              title="Editar artigo"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleDeleteItem(i)}
              className="p-1.5 rounded text-slate-400 hover:text-rose-600"
              title="Eliminar artigo"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null,
    },
  ];

  const movCols: Column<StockMovement>[] = [
    { key: 'date', header: 'Data/Hora', render: (m) => <span className="font-mono text-xs">{formatDateTimePT(m.created_at)}</span> },
    { key: 'item', header: 'Artigo', render: (m) => m.item_name || '—' },
    {
      key: 'type',
      header: 'Tipo',
      render: (m) => (
        <span className={`font-medium text-xs ${m.type === 'Entrada' ? 'text-emerald-600' : 'text-amber-600'}`}>
          {m.type}
        </span>
      ),
    },
    { key: 'qty', header: 'Qtd.', align: 'right', render: (m) => <span className="font-mono font-semibold">{m.quantity}</span> },
    { key: 'reason', header: 'Motivo', render: (m) => m.reason },
    { key: 'user', header: 'Responsável', render: (m) => m.created_by || '—' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            Logística &amp; Compras
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Stock &amp; Economato
          </h2>
        </div>

        {canCreate && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setEditingSup(null);
                setSupForm({ name: '', nif: '', phone: '', email: '', address: '', category: 'Geral' });
                setSupModal(true);
              }}
              className="hms-btn-secondary"
            >
              <Truck className="w-3.5 h-3.5" />
              Fornecedor
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingItem(null);
                setItemForm({
                  name: '',
                  sku: '',
                  category: 'Alimentos',
                  unit: 'un',
                  quantity: 10,
                  min_stock: 5,
                  unit_cost: 1000,
                  expiry_date: '',
                  supplier_id: 0,
                  location: 'Armazém Central',
                });
                setItemModal(true);
              }}
              className="hms-btn-primary"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Artigo
            </button>
          </div>
        )}
      </div>

      {/* Underline Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {([
          { id: 'items', label: 'Artigos em Armazém', count: items.length },
          { id: 'movements', label: 'Movimentações', count: movements.length },
          { id: 'suppliers', label: 'Fornecedores', count: suppliers.length },
        ] as const).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
              tab === t.id
                ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {t.label} <span className="ml-1 font-mono text-[11px] opacity-60">{t.count}</span>
          </button>
        ))}
      </div>

      {lowStockCount > 0 && (
        <div className="hms-surface px-4 py-3 flex items-center gap-3 text-xs text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Existem <strong>{lowStockCount} artigo(s)</strong> igual ou abaixo do stock mínimo configurado que necessitam de reposição.
          </span>
        </div>
      )}

      {tab === 'items' && (
        <DataTable
          data={items}
          columns={itemCols}
          rowKey={(i) => i.id}
          searchPlaceholder="Pesquisar por artigo, SKU ou categoria..."
          searchFilter={(i, q) =>
            i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
          }
        />
      )}

      {tab === 'movements' && (
        <DataTable
          data={movements}
          columns={movCols}
          rowKey={(m) => m.id}
          searchPlaceholder="Pesquisar movimentação..."
          searchFilter={(m, q) =>
            (m.item_name || '').toLowerCase().includes(q) || m.reason.toLowerCase().includes(q)
          }
        />
      )}

      {tab === 'suppliers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {suppliers.map((s) => (
            <div key={s.id} className="hms-surface p-5 space-y-1.5 text-xs">
              <div className="flex justify-between items-center gap-2">
                <h4 className="font-semibold text-sm text-slate-900 dark:text-white">{s.name}</h4>
                <div className="flex items-center gap-2">
                  <span className="text-[#B3883F] dark:text-[#D1AC66] font-medium">{s.category}</span>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingSup(s);
                          setSupForm({
                            name: s.name,
                            nif: s.nif || '',
                            phone: s.phone,
                            email: s.email || '',
                            address: s.address || '',
                            category: s.category || 'Geral',
                          });
                          setSupModal(true);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white"
                        title="Editar fornecedor"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSupplier(s)}
                        className="p-1 rounded text-slate-400 hover:text-rose-600"
                        title="Eliminar fornecedor"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <p className="text-slate-500 font-mono">NIF: {s.nif || '—'} · Tel.: {s.phone}</p>
              <p className="text-slate-400">{s.email || '—'} · {s.address || '—'}</p>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={itemModal}
        onClose={() => setItemModal(false)}
        title={editingItem ? `Editar Artigo: ${editingItem.name}` : 'Registar Artigo no Armazém'}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setItemModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="item-form" disabled={saving} className="hms-btn-primary">
              Guardar Artigo
            </button>
          </>
        }
      >
        <form id="item-form" onSubmit={handleSaveItem} className="grid grid-cols-2 gap-3.5">
          <div className="col-span-2">
            <label className="hms-label">Nome do Artigo</label>
            <input type="text" required value={itemForm.name} onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })} className="hms-input" />
          </div>
          <div>
            <label className="hms-label">SKU</label>
            <input type="text" required value={itemForm.sku} onChange={(e) => setItemForm({ ...itemForm, sku: e.target.value })} className="hms-input font-mono" />
          </div>
          <div>
            <label className="hms-label">Categoria</label>
            <select value={itemForm.category} onChange={(e) => setItemForm({ ...itemForm, category: e.target.value })} className="hms-input">
              <option value="Alimentos">Alimentos</option>
              <option value="Bebidas">Bebidas</option>
              <option value="Limpeza">Limpeza</option>
              <option value="Amenidades">Amenidades</option>
              <option value="Manutenção">Manutenção</option>
            </select>
          </div>
          <div>
            <label className="hms-label">Qtd. Inicial</label>
            <input type="number" value={itemForm.quantity} onChange={(e) => setItemForm({ ...itemForm, quantity: Number(e.target.value) })} className="hms-input font-mono" />
          </div>
          <div>
            <label className="hms-label">Stock Mínimo</label>
            <input type="number" value={itemForm.min_stock} onChange={(e) => setItemForm({ ...itemForm, min_stock: Number(e.target.value) })} className="hms-input font-mono" />
          </div>
          <div>
            <label className="hms-label">Unidade</label>
            <input type="text" value={itemForm.unit} onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })} className="hms-input" />
          </div>
          <div>
            <label className="hms-label">Custo Unit. (AOA)</label>
            <input type="number" value={itemForm.unit_cost} onChange={(e) => setItemForm({ ...itemForm, unit_cost: Number(e.target.value) })} className="hms-input font-mono" />
          </div>
          <div>
            <label className="hms-label">Validade</label>
            <input type="date" value={itemForm.expiry_date} onChange={(e) => setItemForm({ ...itemForm, expiry_date: e.target.value })} className="hms-input font-mono" />
          </div>
          <div>
            <label className="hms-label">Fornecedor</label>
            <select value={itemForm.supplier_id} onChange={(e) => setItemForm({ ...itemForm, supplier_id: Number(e.target.value) })} className="hms-input">
              <option value={0}>Nenhum</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
        </form>
      </Modal>

      <Modal
        open={!!movTarget}
        onClose={() => setMovTarget(null)}
        title={movTarget ? `Movimentar Stock — ${movTarget.name}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setMovTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="mov-form" disabled={saving} className="hms-btn-primary">
              Confirmar Movimento
            </button>
          </>
        }
      >
        <form id="mov-form" onSubmit={handleMovement} className="space-y-3.5">
          <div>
            <label className="hms-label">Tipo</label>
            <select value={movForm.type} onChange={(e) => setMovForm({ ...movForm, type: e.target.value as 'Entrada' | 'Saída' | 'Ajuste' })} className="hms-input">
              <option value="Entrada">Entrada</option>
              <option value="Saída">Saída</option>
              <option value="Ajuste">Ajuste de Inventário</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="hms-label">Quantidade</label>
              <input type="number" required min={1} value={movForm.quantity} onChange={(e) => setMovForm({ ...movForm, quantity: Number(e.target.value) })} className="hms-input font-mono" />
            </div>
            <div>
              <label className="hms-label">Custo Unitário (AOA)</label>
              <input type="number" min={0} value={movForm.unit_cost} onChange={(e) => setMovForm({ ...movForm, unit_cost: Number(e.target.value) })} className="hms-input font-mono" />
            </div>
          </div>
          <div>
            <label className="hms-label">Motivo / Referência</label>
            <input type="text" required value={movForm.reason} onChange={(e) => setMovForm({ ...movForm, reason: e.target.value })} className="hms-input" />
          </div>
          {movForm.type === 'Entrada' && (
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input type="checkbox" checked={movForm.register_expense} onChange={(e) => setMovForm({ ...movForm, register_expense: e.target.checked })} />
              Lançar compra automaticamente em Despesas Financeiras
            </label>
          )}
        </form>
      </Modal>

      <Modal
        open={supModal}
        onClose={() => setSupModal(false)}
        title={editingSup ? `Editar Fornecedor: ${editingSup.name}` : 'Novo Fornecedor'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setSupModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="sup-form" disabled={saving} className="hms-btn-primary">
              Guardar Fornecedor
            </button>
          </>
        }
      >
        <form id="sup-form" onSubmit={handleSaveSupplier} className="space-y-3">
          <input type="text" required placeholder="Nome da empresa" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="hms-input" />
          <input type="text" placeholder="NIF" value={supForm.nif} onChange={(e) => setSupForm({ ...supForm, nif: e.target.value })} className="hms-input font-mono" />
          <input type="text" required placeholder="Telefone" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="hms-input font-mono" />
          <input type="email" placeholder="Email" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="hms-input" />
          <input type="text" placeholder="Morada / Endereço" value={supForm.address} onChange={(e) => setSupForm({ ...supForm, address: e.target.value })} className="hms-input" />
          <input type="text" placeholder="Categoria de fornecimento" value={supForm.category} onChange={(e) => setSupForm({ ...supForm, category: e.target.value })} className="hms-input" />
        </form>
      </Modal>
    </div>
  );
};
