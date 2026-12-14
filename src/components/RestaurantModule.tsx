import React, { useEffect, useState } from 'react';
import { Check, Pencil, Plus, ShoppingBag, Trash2, UtensilsCrossed } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDateTimePT } from '../lib/format';
import type { HotelSettings, PosOrder, PosProduct, PosTable, Reservation } from '../types/hms';
import { Modal } from './ui/Modal';

interface RestaurantModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const RestaurantModule: React.FC<RestaurantModuleProps> = ({
  settings,
  canCreate,
  canEdit,
  onNotify,
}) => {
  const [products, setProducts] = useState<PosProduct[]>([]);
  const [tables, setTables] = useState<PosTable[]>([]);
  const [orders, setOrders] = useState<PosOrder[]>([]);
  const [inHouseRes, setInHouseRes] = useState<Reservation[]>([]);
  const [catFilter, setCatFilter] = useState('Todos');

  const [cart, setCart] = useState<Array<{ product: PosProduct; quantity: number }>>([]);
  const [selectedTableId, setSelectedTableId] = useState<number | ''>('');
  const [paymentMode, setPaymentMode] = useState<'Imediato' | 'Conta do Quarto'>('Imediato');
  const [reservationId, setReservationId] = useState<number | ''>('');
  const [paymentMethod, setPaymentMethod] = useState(settings.payment_methods[0] || 'Multicaixa');
  const [notes, setNotes] = useState('');

  const [prodModal, setProdModal] = useState(false);
  const [editingProd, setEditingProd] = useState<PosProduct | null>(null);
  const [prodForm, setProdForm] = useState({
    name: '',
    category: 'Pratos Principais',
    price: 15000,
    cost: 6000,
    is_available: true,
    description: '',
  });
  const [closeOrderTarget, setCloseOrderTarget] = useState<PosOrder | null>(null);
  const [closeOrderMethod, setCloseOrderMethod] = useState(settings.payment_methods[0] || 'Multicaixa');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    try {
      const [posRes, resvRes] = await Promise.all([
        apiFetch<{ products: PosProduct[]; tables: PosTable[]; orders: PosOrder[] }>('/api/pos/overview'),
        apiFetch<{ reservations: Reservation[] }>('/api/reservations'),
      ]);
      setProducts(posRes.products);
      setTables(posRes.tables);
      setOrders(posRes.orders);
      setInHouseRes(resvRes.reservations.filter((r) => r.status === 'Check-in'));
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar restaurante.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const addToCart = (product: PosProduct) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        return prev.map((c) => (c.product.id === product.id ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [...prev, { product, quantity: 1 }];
    });
  };

  const updateQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.product.id === productId ? { ...c, quantity: c.quantity + delta } : c))
        .filter((c) => c.quantity > 0),
    );
  };

  const submitOrder = async (closeNow: boolean) => {
    if (cart.length === 0) return;
    if (paymentMode === 'Conta do Quarto' && !reservationId) {
      onNotify('error', 'Selecione o quarto/hóspede em hospedagem para debitar na conta do quarto.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{ order_code: string }>('/api/pos/orders', {
        method: 'POST',
        body: JSON.stringify({
          table_id: selectedTableId || null,
          reservation_id: paymentMode === 'Conta do Quarto' ? Number(reservationId) : null,
          payment_mode: paymentMode,
          payment_method: paymentMethod,
          items: cart.map((c) => ({ product_id: c.product.id, quantity: c.quantity })),
          notes,
          close_now: closeNow || paymentMode === 'Conta do Quarto',
        }),
      });
      onNotify(
        'success',
        paymentMode === 'Conta do Quarto'
          ? `Pedido ${res.order_code} lançado na conta do quarto!`
          : `Pedido ${res.order_code} registado.`,
      );
      setCart([]);
      setNotes('');
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar pedido.');
    } finally {
      setSaving(false);
    }
  };

  const closeOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closeOrderTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/pos/orders/${closeOrderTarget.id}/close`, {
        method: 'POST',
        body: JSON.stringify({ payment_method: closeOrderMethod }),
      });
      onNotify('success', `Pedido ${closeOrderTarget.order_code} fechado e pago.`);
      setCloseOrderTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao fechar pedido.');
    } finally {
      setSaving(false);
    }
  };

  const openNewProduct = () => {
    setEditingProd(null);
    setProdForm({ name: '', category: 'Pratos Principais', price: 15000, cost: 6000, is_available: true, description: '' });
    setProdModal(true);
  };

  const openEditProduct = (p: PosProduct, e: React.MouseEvent) => {
    e.stopPropagation();
    setEditingProd(p);
    setProdForm({
      name: p.name,
      category: p.category,
      price: p.price,
      cost: p.cost,
      is_available: Boolean(p.is_available),
      description: p.description || '',
    });
    setProdModal(true);
  };

  const handleDeleteProduct = async (p: PosProduct, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await apiFetch(`/api/pos/products/${p.id}`, { method: 'DELETE' });
      onNotify('success', `Produto "${p.name}" eliminado.`);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar produto.');
    }
  };

  const cycleTableStatus = async (t: PosTable, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!canEdit) return;
    const order: PosTable['status'][] = ['Livre', 'Ocupada', 'Reservada'];
    const next = order[(order.indexOf(t.status) + 1) % order.length];
    try {
      await apiFetch(`/api/pos/tables/${t.id}`, { method: 'PUT', body: JSON.stringify({ status: next }) });
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao atualizar mesa.');
    }
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingProd) {
        await apiFetch(`/api/pos/products/${editingProd.id}`, { method: 'PUT', body: JSON.stringify(prodForm) });
        onNotify('success', 'Produto atualizado.');
      } else {
        await apiFetch('/api/pos/products', { method: 'POST', body: JSON.stringify(prodForm) });
        onNotify('success', 'Produto adicionado ao menu.');
      }
      setProdModal(false);
      setEditingProd(null);
      setProdForm({ name: '', category: 'Pratos Principais', price: 15000, cost: 6000, is_available: true, description: '' });
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar produto.');
    } finally {
      setSaving(false);
    }
  };

  const categories = ['Todos', ...Array.from(new Set(products.map((p) => p.category)))];
  const visibleProducts = products.filter((p) => catFilter === 'Todos' || p.category === catFilter);
  const cartSub = cart.reduce((s, c) => s + c.product.price * c.quantity, 0);
  const cartTax = Math.round(cartSub * (settings.tax_rate / 100));
  const cartTotal = cartSub + cartTax;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[11px] uppercase tracking-[0.16em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
            F&amp;B · Ponto de Venda
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Restaurante &amp; Bar
          </h2>
        </div>
        {canCreate && (
          <button type="button" onClick={openNewProduct} className="hms-btn-primary">
            <Plus className="w-3.5 h-3.5" />
            Novo Produto
          </button>
        )}
      </div>

      {/* Unified Tables Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {tables.map((t) => {
          const selected = selectedTableId === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelectedTableId(selected ? '' : t.id)}
              className={`p-3.5 rounded-xl border text-left transition-colors ${
                selected
                  ? 'border-[#B3883F] bg-[#B3883F]/5 dark:border-[#D1AC66] dark:bg-[#D1AC66]/10'
                  : 'border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0C1424] hover:border-slate-300 dark:hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono font-semibold text-xs text-slate-900 dark:text-white">Mesa {t.number}</span>
                <span
                  onClick={(e) => cycleTableStatus(t, e)}
                  title={canEdit ? `Estado: ${t.status} (clique para alternar)` : t.status}
                  className={`w-2.5 h-2.5 rounded-full ${
                    t.status === 'Livre' ? 'bg-emerald-500' : t.status === 'Ocupada' ? 'bg-amber-500' : 'bg-sky-500'
                  }`}
                />
              </div>
              <p className="text-[11px] text-slate-400 mt-1 truncate">
                {t.area} · {t.capacity} lug.
              </p>
            </button>
          );
        })}
      </div>

      {/* POS Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Product Catalog */}
        <div className="lg:col-span-7 space-y-4">
          <div className="flex flex-wrap gap-5 border-b border-slate-200/80 dark:border-white/[0.07]">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`pb-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap -mb-px ${
                  catFilter === c
                    ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {c}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {visibleProducts.map((p) => {
              const available = Boolean(p.is_available);
              return (
                <div
                  key={p.id}
                  onClick={() => available && addToCart(p)}
                  className={`hms-surface p-4 text-left transition-colors flex flex-col justify-between ${
                    available
                      ? 'cursor-pointer hover:border-[#B3883F]/60 dark:hover:border-[#D1AC66]/50'
                      : 'opacity-55 cursor-not-allowed'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-[0.08em] text-slate-400">{p.category}</span>
                      {canEdit && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={(e) => openEditProduct(p, e)}
                            className="p-1 rounded text-slate-400 hover:text-slate-800 dark:hover:text-white"
                            title="Editar produto"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleDeleteProduct(p, e)}
                            className="p-1 rounded text-slate-400 hover:text-rose-600"
                            title="Eliminar produto"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <h4 className="font-semibold text-sm text-slate-900 dark:text-white mt-0.5">{p.name}</h4>
                    {p.description && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">{p.description}</p>
                    )}
                  </div>
                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-white/[0.05] flex items-center justify-between">
                    <span className="font-mono font-semibold text-xs text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(p.price, settings)}
                    </span>
                    <span
                      className={`text-[11px] font-medium ${
                        available ? 'text-[#B3883F] dark:text-[#D1AC66]' : 'text-slate-400'
                      }`}
                    >
                      {available ? '+ Adicionar' : 'Indisponível'}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Active Order Builder */}
        <div className="lg:col-span-5 hms-surface p-5 flex flex-col justify-between h-fit space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3 pb-3 border-b border-slate-100 dark:border-white/[0.06]">
              <h3 className="text-sm font-semibold flex items-center gap-2 text-slate-900 dark:text-white">
                <ShoppingBag className="w-4 h-4 text-[#B3883F] dark:text-[#D1AC66]" />
                Pedido Atual
              </h3>
              {selectedTableId && (
                <span className="font-mono text-xs font-medium text-[#B3883F] dark:text-[#D1AC66]">
                  Mesa {tables.find((t) => t.id === selectedTableId)?.number}
                </span>
              )}
            </div>

            {cart.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                <UtensilsCrossed className="w-7 h-7 mx-auto mb-2 opacity-30" />
                Selecione pratos ou bebidas ao lado para iniciar um pedido.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-white/[0.05] text-sm">
                {cart.map((c) => (
                  <div key={c.product.id} className="py-2.5 flex items-center justify-between gap-2 tabular-nums">
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-xs text-slate-900 dark:text-white truncate">{c.product.name}</p>
                      <p className="text-[11px] font-mono text-slate-400">{formatCurrency(c.product.price, settings)}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateQty(c.product.id, -1)}
                        className="w-6 h-6 rounded border border-slate-200 dark:border-white/[0.1] text-xs hover:bg-slate-50 dark:hover:bg-white/[0.05]"
                      >
                        -
                      </button>
                      <span className="w-5 text-center font-mono text-xs font-semibold">{c.quantity}</span>
                      <button
                        type="button"
                        onClick={() => updateQty(c.product.id, 1)}
                        className="w-6 h-6 rounded border border-slate-200 dark:border-white/[0.1] text-xs hover:bg-slate-50 dark:hover:bg-white/[0.05]"
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 pt-3 border-t border-slate-200/75 dark:border-white/[0.07]">
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-white/[0.05]">
              <button
                type="button"
                onClick={() => setPaymentMode('Imediato')}
                className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                  paymentMode === 'Imediato'
                    ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Pagamento Direto
              </button>
              <button
                type="button"
                onClick={() => setPaymentMode('Conta do Quarto')}
                className={`py-1.5 px-3 rounded-md text-xs font-medium transition-colors ${
                  paymentMode === 'Conta do Quarto'
                    ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Conta do Quarto
              </button>
            </div>

            {paymentMode === 'Conta do Quarto' ? (
              <select
                value={reservationId}
                onChange={(e) => setReservationId(Number(e.target.value))}
                className="hms-input text-xs"
              >
                <option value="">Selecionar quarto ocupado...</option>
                {inHouseRes.map((r) => (
                  <option key={r.id} value={r.id}>
                    Quarto {r.room_number} — {r.guest_name} ({r.code})
                  </option>
                ))}
              </select>
            ) : (
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className="hms-input text-xs"
              >
                {settings.payment_methods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              placeholder="Observações do pedido (ex: sem gelo, alergias)..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="hms-input text-xs"
            />

            <div className="space-y-1 text-xs tabular-nums pt-1">
              <div className="flex justify-between text-slate-400">
                <span>Subtotal</span>
                <span className="font-mono">{formatCurrency(cartSub, settings)}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>IVA ({settings.tax_rate}%)</span>
                <span className="font-mono">{formatCurrency(cartTax, settings)}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-slate-900 dark:text-white pt-1.5 border-t border-slate-100 dark:border-white/[0.06]">
                <span>Total</span>
                <span className="font-mono">{formatCurrency(cartTotal, settings)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {paymentMode === 'Imediato' && (
                <button
                  type="button"
                  disabled={saving || cart.length === 0}
                  onClick={() => submitOrder(false)}
                  className="hms-btn-secondary"
                >
                  Enviar p/ Cozinha
                </button>
              )}
              <button
                type="button"
                disabled={saving || cart.length === 0}
                onClick={() => submitOrder(true)}
                className={`hms-btn-primary ${paymentMode === 'Conta do Quarto' ? 'col-span-2' : ''}`}
              >
                {paymentMode === 'Conta do Quarto' ? 'Debitar no Quarto' : 'Fechar & Emitir'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Order History */}
      <div className="hms-surface p-6">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-white mb-4">Pedidos Recentes</h3>
        <div className="divide-y divide-slate-100 dark:divide-white/[0.05] text-xs">
          {orders.slice(0, 12).map((o) => (
            <div key={o.id} className="py-3 flex flex-wrap items-center justify-between gap-3 tabular-nums">
              <div>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">{o.order_code}</span>
                <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                <span>
                  {o.payment_mode === 'Conta do Quarto'
                    ? `Quarto ${o.room_number} (${o.guest_name})`
                    : o.table_number
                      ? `Mesa ${o.table_number}`
                      : 'Balcão'}
                </span>
                <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                <span className="font-mono text-slate-400">{formatDateTimePT(o.created_at)}</span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono font-semibold">{formatCurrency(o.total_amount, settings)}</span>
                <span className={o.status === 'Fechado' ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'}>
                  {o.status}
                </span>
                {canEdit && o.status !== 'Fechado' && o.status !== 'Cancelado' && (
                  <button
                    type="button"
                    onClick={() => {
                      setCloseOrderTarget(o);
                      setCloseOrderMethod(o.payment_method || settings.payment_methods[0] || 'Multicaixa');
                    }}
                    className="hms-btn-secondary py-1 px-2.5"
                  >
                    <Check className="w-3 h-3" />
                    Fechar Conta
                  </button>
                )}
              </div>
            </div>
          ))}
          {orders.length === 0 && <p className="py-4 text-slate-400">Sem pedidos registados ainda.</p>}
        </div>
      </div>

      <Modal
        open={prodModal}
        onClose={() => setProdModal(false)}
        title={editingProd ? `Editar Produto: ${editingProd.name}` : 'Adicionar Produto ao Menu'}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setProdModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="prod-form" disabled={saving} className="hms-btn-primary">
              Guardar Produto
            </button>
          </>
        }
      >
        <form id="prod-form" onSubmit={handleSaveProduct} className="space-y-3.5">
          <div>
            <label className="hms-label">Nome do Produto</label>
            <input
              type="text"
              required
              value={prodForm.name}
              onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Categoria</label>
            <select
              value={prodForm.category}
              onChange={(e) => setProdForm({ ...prodForm, category: e.target.value })}
              className="hms-input"
            >
              <option value="Entradas">Entradas</option>
              <option value="Pratos Principais">Pratos Principais</option>
              <option value="Sobremesas">Sobremesas</option>
              <option value="Bebidas">Bebidas</option>
              <option value="Cocktails & Bar">Cocktails & Bar</option>
              <option value="Cafetaria">Cafetaria</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="hms-label">Preço Venda (AOA)</label>
              <input
                type="number"
                required
                value={prodForm.price}
                onChange={(e) => setProdForm({ ...prodForm, price: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Custo (AOA)</label>
              <input
                type="number"
                value={prodForm.cost}
                onChange={(e) => setProdForm({ ...prodForm, cost: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
          </div>
          <div>
            <label className="hms-label">Descrição</label>
            <textarea
              rows={2}
              value={prodForm.description}
              onChange={(e) => setProdForm({ ...prodForm, description: e.target.value })}
              className="hms-input"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prodForm.is_available}
              onChange={(e) => setProdForm({ ...prodForm, is_available: e.target.checked })}
              className="rounded border-slate-300"
            />
            Disponível para venda
          </label>
        </form>
      </Modal>

      <Modal
        open={Boolean(closeOrderTarget)}
        onClose={() => setCloseOrderTarget(null)}
        title={closeOrderTarget ? `Fechar Pedido ${closeOrderTarget.order_code}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setCloseOrderTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="close-order-form" disabled={saving} className="hms-btn-primary">
              Confirmar Pagamento
            </button>
          </>
        }
      >
        {closeOrderTarget && (
          <form id="close-order-form" onSubmit={closeOrder} className="space-y-3.5">
            <p className="text-xs text-slate-500">
              Total a receber:{' '}
              <span className="font-mono font-semibold text-slate-900 dark:text-white">
                {formatCurrency(closeOrderTarget.total_amount, settings)}
              </span>
            </p>
            <div>
              <label className="hms-label">Método de Pagamento</label>
              <select
                value={closeOrderMethod}
                onChange={(e) => setCloseOrderMethod(e.target.value)}
                className="hms-input"
              >
                {settings.payment_methods.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
