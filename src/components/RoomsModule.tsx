import React, { useEffect, useState } from 'react';
import { BedDouble, Eye, History, LayoutGrid, List, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, sanitizeImageUrl } from '../lib/format';
import type { HotelSettings, Reservation, Room, RoomCategory, RoomStatus } from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';

interface RoomsModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const ROOM_STATUS_TONES: Record<RoomStatus, { dot: string; label: string }> = {
  Disponível: { dot: 'bg-emerald-500', label: 'text-emerald-700 dark:text-emerald-400' },
  Ocupado: { dot: 'bg-[#0A1628] dark:bg-white', label: 'text-slate-900 dark:text-white' },
  Reservado: { dot: 'bg-[#B3883F]', label: 'text-[#96702D] dark:text-[#D1AC66]' },
  'Em limpeza': { dot: 'bg-sky-500', label: 'text-sky-700 dark:text-sky-400' },
  'Em manutenção': { dot: 'bg-red-500', label: 'text-red-600 dark:text-red-400' },
  Bloqueado: { dot: 'bg-zinc-400', label: 'text-zinc-500 dark:text-zinc-400' },
};

const PHOTO_PRESETS = [
  { label: 'Standard', url: '/src/assets/images/room_standard_1797092823439.jpg' },
  { label: 'Deluxe / Executiva', url: '/src/assets/images/room_deluxe_1797092826741.jpg' },
  { label: 'Suite Presidencial', url: '/src/assets/images/room_suite_1797092826477.jpg' },
];

export const RoomsModule: React.FC<RoomsModuleProps> = ({
  settings,
  canCreate,
  canEdit,
  canDelete,
  onNotify,
}) => {
  const [rooms, setRooms] = useState<Room[]>([]);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [statusFilter, setStatusFilter] = useState<string>('Todos');
  const [floorFilter, setFloorFilter] = useState<string>('Todos');
  const [loading, setLoading] = useState(true);

  const [editModal, setEditModal] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [form, setForm] = useState({
    number: '',
    category_id: 1,
    floor: 1,
    location_wing: 'Ala Atlântico',
    capacity: 2,
    beds: 1,
    price_per_night: 65000,
    status: 'Disponível' as RoomStatus,
    featuresText: '',
    photo_url: '/src/assets/images/room_standard_1797092823439.jpg',
    notes: '',
  });

  const [detailRoom, setDetailRoom] = useState<Room | null>(null);
  const [roomHistory, setRoomHistory] = useState<Reservation[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [rRes, cRes] = await Promise.all([
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
        apiFetch<{ categories: RoomCategory[] }>('/api/room-categories'),
      ]);
      setRooms(rRes.rooms);
      setCategories(cRes.categories);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar quartos.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    const firstCat = categories[0];
    setEditingRoom(null);
    setForm({
      number: '',
      category_id: firstCat?.id || 1,
      floor: 1,
      location_wing: 'Ala Marginal',
      capacity: firstCat?.max_capacity || 2,
      beds: firstCat?.default_beds || 1,
      price_per_night: firstCat?.base_price || 65000,
      status: 'Disponível',
      featuresText: 'Wi-Fi Fibra, Ar Condicionado, TV 4K',
      photo_url: firstCat?.image_url || PHOTO_PRESETS[0].url,
      notes: '',
    });
    setEditModal(true);
  };

  const openEdit = (room: Room) => {
    setEditingRoom(room);
    setForm({
      number: room.number,
      category_id: room.category_id,
      floor: room.floor,
      location_wing: room.location_wing,
      capacity: room.capacity,
      beds: room.beds,
      price_per_night: room.price_per_night,
      status: room.status,
      featuresText: room.features.join(', '),
      photo_url: room.photo_url || PHOTO_PRESETS[0].url,
      notes: room.notes || '',
    });
    setEditModal(true);
  };

  const openDetail = async (room: Room) => {
    setDetailRoom(room);
    try {
      const res = await apiFetch<{ history: Reservation[] }>(`/api/rooms/${room.id}/history`);
      setRoomHistory(res.history);
    } catch {
      setRoomHistory([]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...form,
        features: form.featuresText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (editingRoom) {
        await apiFetch(`/api/rooms/${editingRoom.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Quarto ${form.number} atualizado.`);
      } else {
        await apiFetch('/api/rooms', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Quarto ${form.number} registado.`);
      }
      setEditModal(false);
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao guardar quarto.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/rooms/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify('success', `Quarto ${deleteTarget.number} eliminado.`);
      setDeleteTarget(null);
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao eliminar quarto.');
    } finally {
      setSaving(false);
    }
  };

  const floors = Array.from(new Set(rooms.map((r) => r.floor))).sort((a, b) => a - b);
  const filteredRooms = rooms.filter((r) => {
    if (statusFilter !== 'Todos' && r.status !== statusFilter) return false;
    if (floorFilter !== 'Todos' && String(r.floor) !== floorFilter) return false;
    return true;
  });

  const columns: Column<Room>[] = [
    {
      key: 'number',
      header: 'Quarto',
      render: (r) => <span className="font-mono font-semibold text-slate-900 dark:text-white">{r.number}</span>,
    },
    { key: 'category', header: 'Categoria', render: (r) => r.category_name || '—' },
    {
      key: 'floor',
      header: 'Localização',
      render: (r) => `Piso ${r.floor} · ${r.location_wing}`,
    },
    {
      key: 'cap',
      header: 'Capacidade',
      render: (r) => `${r.capacity} hósp. · ${r.beds} cama(s)`,
    },
    {
      key: 'price',
      header: 'Tarifa / Noite',
      align: 'right',
      render: (r) => <span className="font-mono font-semibold">{formatCurrency(r.price_per_night, settings)}</span>,
    },
    {
      key: 'status',
      header: 'Estado',
      render: (r) => {
        const st = ROOM_STATUS_TONES[r.status] || ROOM_STATUS_TONES.Disponível;
        return (
          <span className={`inline-flex items-center gap-1.5 font-medium text-xs ${st.label}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
            {r.status}
          </span>
        );
      },
    },
    {
      key: 'actions',
      header: 'Ações',
      align: 'right',
      render: (r) => (
        <div className="inline-flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => openDetail(r)}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]"
            title="Detalhes e Histórico"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => openEdit(r)}
              className="p-1.5 rounded-md text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66] hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              title="Editar Quarto"
            >
              <Pencil className="w-4 h-4" />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={() => setDeleteTarget(r)}
              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              title="Eliminar Quarto"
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
            Inventário &amp; Tipologias
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Quartos &amp; Suites
          </h2>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'grid'
                  ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Galeria
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'table'
                  ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Tabela
            </button>
          </div>

          {canCreate && (
            <button type="button" onClick={openCreate} className="hms-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Novo Quarto
            </button>
          )}
        </div>
      </div>

      {/* Minimalist Underline Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.07] pb-0.5">
        <div className="flex flex-wrap items-center gap-5 -mb-px">
          {(['Todos', 'Disponível', 'Ocupado', 'Reservado', 'Em limpeza', 'Em manutenção', 'Bloqueado'] as const).map(
            (st) => {
              const active = statusFilter === st;
              const count = st === 'Todos' ? rooms.length : rooms.filter((r) => r.status === st).length;
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`pb-3 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                    active
                      ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                      : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {st} <span className="ml-1 font-mono text-[11px] opacity-60">{count}</span>
                </button>
              );
            },
          )}
        </div>

        <select
          value={floorFilter}
          onChange={(e) => setFloorFilter(e.target.value)}
          className="mb-2 px-3 py-1 text-xs rounded-lg border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 focus:outline-none"
        >
          <option value="Todos">Todos os Pisos</option>
          {floors.map((f) => (
            <option key={f} value={String(f)}>
              Piso {f}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-64 hms-surface animate-pulse" />
          ))}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {filteredRooms.map((room) => {
            const st = ROOM_STATUS_TONES[room.status] || ROOM_STATUS_TONES.Disponível;
            const img = sanitizeImageUrl(room.photo_url);
            return (
              <div
                key={room.id}
                onClick={() => openDetail(room)}
                className="hms-surface overflow-hidden cursor-pointer hover:border-[#B3883F]/60 dark:hover:border-[#D1AC66]/50 transition-colors flex flex-col"
              >
                <div className="relative h-32 bg-slate-100 dark:bg-[#070D19] overflow-hidden">
                  {img ? (
                    <img
                      src={img}
                      alt={`Quarto ${room.number}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-300 dark:text-slate-700">
                      <BedDouble className="w-8 h-8" />
                    </div>
                  )}
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        Piso {room.floor} · {room.location_wing}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${st.label}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                        {room.status}
                      </span>
                    </div>

                    <h3 className="mt-1 font-display text-2xl font-semibold text-slate-900 dark:text-white leading-tight">
                      Quarto {room.number}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{room.category_name}</p>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between text-xs tabular-nums">
                    <div>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(room.price_per_night, settings)}
                      </span>
                      <span className="text-slate-400"> / noite</span>
                    </div>
                    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEdit(room)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66] hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                          title="Editar"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(room)}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                          title="Eliminar"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <DataTable
          data={filteredRooms}
          columns={columns}
          rowKey={(r) => r.id}
          searchPlaceholder="Pesquisar por número, categoria ou ala..."
          searchFilter={(r, q) =>
            r.number.toLowerCase().includes(q) ||
            (r.category_name || '').toLowerCase().includes(q) ||
            r.location_wing.toLowerCase().includes(q)
          }
          onRowClick={openDetail}
        />
      )}

      {/* Create/Edit Room Modal */}
      <Modal
        open={editModal}
        onClose={() => setEditModal(false)}
        title={editingRoom ? `Editar Quarto ${editingRoom.number}` : 'Cadastrar Novo Quarto'}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setEditModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="room-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A guardar...' : 'Guardar Quarto'}
            </button>
          </>
        }
      >
        <form id="room-form" onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="hms-label">Número do Quarto</label>
            <input
              type="text"
              required
              value={form.number}
              onChange={(e) => setForm({ ...form, number: e.target.value })}
              placeholder="Ex.: 205"
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Categoria</label>
            <select
              required
              value={categories.length === 0 ? '' : form.category_id}
              onChange={(e) => {
                const catId = Number(e.target.value);
                const cat = categories.find((c) => c.id === catId);
                setForm({
                  ...form,
                  category_id: catId,
                  price_per_night: cat ? cat.base_price : form.price_per_night,
                  capacity: cat ? cat.max_capacity : form.capacity,
                  beds: cat ? cat.default_beds : form.beds,
                  photo_url: cat?.image_url || form.photo_url,
                });
              }}
              className="hms-input"
            >
              {categories.length === 0 && <option value="">Sem categorias — crie uma em Configurações</option>}
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="hms-label">Andar / Piso</label>
            <input
              type="number"
              required
              min={0}
              value={form.floor}
              onChange={(e) => setForm({ ...form, floor: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Localização / Ala</label>
            <input
              type="text"
              required
              value={form.location_wing}
              onChange={(e) => setForm({ ...form, location_wing: e.target.value })}
              className="hms-input"
            />
          </div>

          <div>
            <label className="hms-label">Capacidade (Hóspedes)</label>
            <input
              type="number"
              required
              min={1}
              value={form.capacity}
              onChange={(e) => setForm({ ...form, capacity: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Número de Camas</label>
            <input
              type="number"
              required
              min={1}
              value={form.beds}
              onChange={(e) => setForm({ ...form, beds: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Preço por Noite (AOA)</label>
            <input
              type="number"
              required
              min={1000}
              value={form.price_per_night}
              onChange={(e) => setForm({ ...form, price_per_night: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Estado do Quarto</label>
            <select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value as RoomStatus })}
              className="hms-input"
            >
              {(['Disponível', 'Ocupado', 'Reservado', 'Em limpeza', 'Em manutenção', 'Bloqueado'] as RoomStatus[]).map(
                (st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ),
              )}
            </select>
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Fotografia do Quarto</label>
            <div className="flex flex-wrap gap-2 mb-2">
              {PHOTO_PRESETS.map((p) => (
                <button
                  key={p.url}
                  type="button"
                  onClick={() => setForm({ ...form, photo_url: p.url })}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors ${
                    form.photo_url === p.url
                      ? 'border-[#B3883F] bg-[#B3883F]/10 text-[#96702D] dark:text-[#D1AC66] font-semibold'
                      : 'border-slate-200 dark:border-white/[0.08] text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={form.photo_url}
              onChange={(e) => setForm({ ...form, photo_url: e.target.value })}
              className="hms-input text-xs font-mono"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Características (separadas por vírgula)</label>
            <input
              type="text"
              value={form.featuresText}
              onChange={(e) => setForm({ ...form, featuresText: e.target.value })}
              placeholder="Cama King, Varanda Baía, Wi-Fi Fibra, Cofre"
              className="hms-input"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Observações</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="hms-input"
            />
          </div>
        </form>
      </Modal>

      {/* Room Detail & History Modal */}
      <Modal
        open={!!detailRoom}
        onClose={() => setDetailRoom(null)}
        title={detailRoom ? `Quarto ${detailRoom.number} · ${detailRoom.category_name}` : ''}
        subtitle={detailRoom ? `Piso ${detailRoom.floor} · ${detailRoom.location_wing} · Estado: ${detailRoom.status}` : ''}
        size="lg"
      >
        {detailRoom && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
              <div className="md:col-span-5 rounded-xl overflow-hidden bg-slate-100 dark:bg-[#070D19] aspect-[4/3] flex items-center justify-center">
                {sanitizeImageUrl(detailRoom.photo_url) ? (
                  <img
                    src={sanitizeImageUrl(detailRoom.photo_url)}
                    alt={`Quarto ${detailRoom.number}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <BedDouble className="w-10 h-10 text-slate-400" />
                )}
              </div>
              <div className="md:col-span-7 space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <span className="hms-label">Tarifa por Noite</span>
                    <p className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                      {formatCurrency(detailRoom.price_per_night, settings)}
                    </p>
                  </div>
                  <div>
                    <span className="hms-label">Capacidade</span>
                    <p className="font-medium text-slate-900 dark:text-white">
                      {detailRoom.capacity} Hóspedes · {detailRoom.beds} Cama(s)
                    </p>
                  </div>
                </div>
                <div>
                  <span className="hms-label">Comodidades</span>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {detailRoom.features.join(' · ') || 'Padrão do hotel'}
                  </p>
                </div>
                {detailRoom.notes && (
                  <div>
                    <span className="hms-label">Notas Operacionais</span>
                    <p className="text-xs text-slate-600 dark:text-slate-300">{detailRoom.notes}</p>
                  </div>
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center gap-2 mb-3 text-xs font-semibold uppercase tracking-[0.08em] text-slate-500 dark:text-slate-400">
                <History className="w-3.5 h-3.5 text-[#B3883F]" />
                <span>Histórico de Ocupação</span>
              </div>
              {roomHistory.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500">Sem histórico de reservas para este quarto.</p>
              ) : (
                <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05] text-xs">
                  {roomHistory.map((h) => (
                    <div key={h.id} className="px-4 py-2.5 flex items-center justify-between tabular-nums">
                      <div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-white">{h.code}</span>
                        <span className="mx-2 text-slate-300 dark:text-slate-600">·</span>
                        <span>{h.guest_name}</span>
                      </div>
                      <div className="text-slate-500 dark:text-slate-400 font-mono">
                        {formatDatePT(h.check_in_date)} → {formatDatePT(h.check_out_date)} · {h.status}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar Quarto"
        message={`Tem a certeza de que pretende eliminar o Quarto ${deleteTarget?.number}? Esta ação é irreversível.`}
        confirmLabel="Eliminar Quarto"
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
