import React, { useEffect, useRef, useState } from 'react';
import {
  BedDouble,
  Calendar,
  ChevronRight,
  Eye,
  History,
  ImagePlus,
  LayoutGrid,
  List,
  Lock,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Users,
  Wifi,
  Wrench,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, sanitizeImageUrl } from '../lib/format';
import { uploadMediaFile } from '../lib/storageClient';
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

const ROOM_STATUS_TONES: Record<
  RoomStatus,
  { dot: string; label: string; pill: string; display: string }
> = {
  Disponível: {
    dot: 'bg-emerald-500',
    label: 'text-emerald-700 dark:text-emerald-400',
    pill: 'bg-emerald-100/95 text-emerald-800',
    display: 'Disponível',
  },
  Ocupado: {
    dot: 'bg-[#D1AC66]',
    label: 'text-slate-900 dark:text-white',
    pill: 'bg-[#1E2430]/85 text-white',
    display: 'Ocupado',
  },
  Reservado: {
    dot: 'bg-[#B3883F]',
    label: 'text-[#96702D] dark:text-[#D1AC66]',
    pill: 'bg-amber-100/95 text-amber-800',
    display: 'Reservado',
  },
  'Em limpeza': {
    dot: 'bg-sky-500',
    label: 'text-sky-700 dark:text-sky-400',
    pill: 'bg-sky-100/95 text-sky-700',
    display: 'Em Limpeza',
  },
  'Em manutenção': {
    dot: 'bg-red-500',
    label: 'text-red-600 dark:text-red-400',
    pill: 'bg-rose-100/95 text-rose-700',
    display: 'Em Manutenção',
  },
  Bloqueado: {
    dot: 'bg-zinc-500',
    label: 'text-zinc-500 dark:text-zinc-400',
    pill: 'bg-zinc-200/95 text-zinc-700',
    display: 'Bloqueado',
  },
};

const FILTER_PILLS: Array<{ key: string; label: string }> = [
  { key: 'Todos', label: 'Todos' },
  { key: 'Disponível', label: 'Disponíveis' },
  { key: 'Ocupado', label: 'Ocupados' },
  { key: 'Em manutenção', label: 'Em Manutenção' },
  { key: 'Reservado', label: 'Reservados' },
  { key: 'Bloqueado', label: 'Bloqueados' },
];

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
  const [sortBy, setSortBy] = useState<'default' | 'number' | 'price_asc' | 'price_desc' | 'floor'>('default');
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
    photo_url: '',
    area_sqm: 28,
    bed_type: '',
    public_description: '',
    notes: '',
  });
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  const [detailRoom, setDetailRoom] = useState<Room | null>(null);
  const [roomHistory, setRoomHistory] = useState<Reservation[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Room | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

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
      photo_url: '',
      area_sqm: firstCat?.area_sqm || 28,
      bed_type: firstCat?.bed_type || 'Cama Queen',
      public_description: firstCat?.description || '',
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
      photo_url: room.photo_url || '',
      area_sqm: room.area_sqm || 28,
      bed_type: room.bed_type || '',
      public_description: room.public_description || '',
      notes: room.notes || '',
    });
    setEditModal(true);
  };

  const handleRoomPhotoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
      onNotify('error', 'Selecione uma imagem PNG, JPG, WEBP ou GIF.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotify('error', 'A fotografia original deve ter no máximo 10 MB.');
      return;
    }
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadMediaFile(file, 'rooms');
      setForm((prev) => ({ ...prev, photo_url: uploaded.ref }));
      onNotify('success', `Fotografia otimizada (${Math.round(uploaded.sizeBytes / 1024)} KB) e guardada.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao processar ou carregar fotografia.');
    } finally {
      setUploadingPhoto(false);
    }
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

  const filteredRooms = rooms
    .filter((r) => {
      if (statusFilter !== 'Todos' && r.status !== statusFilter) return false;
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'number') return a.number.localeCompare(b.number, undefined, { numeric: true });
      if (sortBy === 'price_asc') return a.price_per_night - b.price_per_night;
      if (sortBy === 'price_desc') return b.price_per_night - a.price_per_night;
      if (sortBy === 'floor') return a.floor - b.floor || a.number.localeCompare(b.number, undefined, { numeric: true });
      return 0;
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
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#D6A643] to-[#B58322] text-white flex items-center justify-center shadow-sm shrink-0">
            <BedDouble className="w-5 h-5" />
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-[#B3883F] dark:text-[#D1AC66] font-semibold">
              Inventário &amp; Tipologias
            </p>
            <h2 className="font-display text-2xl sm:text-[28px] font-bold text-[#0A1628] dark:text-white leading-tight">
              Quartos &amp; Suites
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Gerencie os quartos do hotel de forma simples e eficiente.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex rounded-xl p-1 bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] shadow-2xs">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                viewMode === 'grid'
                  ? 'bg-slate-100 dark:bg-white/[0.08] text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              Galeria
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                viewMode === 'table'
                  ? 'bg-slate-100 dark:bg-white/[0.08] text-slate-900 dark:text-white font-semibold'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Tabela
            </button>
          </div>

          {canCreate && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-xl bg-[#0A1628] text-white hover:bg-[#132542] dark:bg-[#D1AC66] dark:text-[#060B14] dark:hover:bg-[#dfc082] transition-colors whitespace-nowrap shrink-0 shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              Novo Quarto
            </button>
          )}
        </div>
      </div>

      {/* Pill Filter & Sort Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="flex flex-wrap items-center gap-2">
          {FILTER_PILLS.map((pill) => {
            const active = statusFilter === pill.key;
            const count =
              pill.key === 'Todos' ? rooms.length : rooms.filter((r) => r.status === pill.key).length;
            return (
              <button
                key={pill.key}
                type="button"
                onClick={() => setStatusFilter(pill.key)}
                className={`relative rounded-full px-3.5 py-1.5 text-xs inline-flex items-center gap-2 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0A1628] dark:bg-[#D1AC66] text-white dark:text-[#060B14] font-semibold after:content-[""] after:absolute after:-bottom-2 after:left-2.5 after:right-2.5 after:h-[2px] after:rounded-full after:bg-[#B3883F]'
                    : 'bg-slate-200/70 dark:bg-white/[0.06] text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/[0.1] font-medium'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
                    active
                      ? 'bg-white text-[#0A1628] dark:bg-[#060B14]/20 dark:text-[#060B14]'
                      : 'bg-white/85 dark:bg-white/[0.1] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 shadow-2xs focus:outline-none focus:border-[#B3883F]"
        >
          <option value="default">Ordenar por: Padrão</option>
          <option value="number">Ordenar por: Número</option>
          <option value="price_asc">Ordenar por: Menor Tarifa</option>
          <option value="price_desc">Ordenar por: Maior Tarifa</option>
          <option value="floor">Ordenar por: Piso</option>
        </select>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="h-72 rounded-2xl hms-surface animate-pulse" />
          ))}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {filteredRooms.map((room) => {
            const st = ROOM_STATUS_TONES[room.status] || ROOM_STATUS_TONES.Disponível;
            const img = sanitizeImageUrl(room.photo_url);
            return (
              <div
                key={room.id}
                onClick={() => openDetail(room)}
                className="bg-white dark:bg-[#0C1424] rounded-2xl border border-slate-200/80 dark:border-white/[0.08] shadow-xs hover:shadow-md hover:border-slate-300/90 dark:hover:border-white/[0.16] transition-all overflow-hidden cursor-pointer flex flex-col"
              >
                <div className="p-2 pb-0">
                  <div className="relative h-36 rounded-xl overflow-hidden bg-slate-100 dark:bg-[#070D19]">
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
                    <span
                      className={`absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-xs backdrop-blur-[2px] ${st.pill}`}
                    >
                      {room.status === 'Em limpeza' ? (
                        <Sparkles className="w-3 h-3" />
                      ) : room.status === 'Reservado' ? (
                        <Calendar className="w-3 h-3" />
                      ) : room.status === 'Em manutenção' ? (
                        <Wrench className="w-3 h-3" />
                      ) : room.status === 'Bloqueado' ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      )}
                      {st.display}
                    </span>
                  </div>
                </div>

                <div className="p-4 pt-3 flex-1 flex flex-col justify-between">
                  <div>
                    <p className="text-[11px] text-slate-400 dark:text-slate-500 font-medium">
                      Piso {room.floor} • {room.location_wing}
                    </p>
                    <h3 className="mt-0.5 font-display text-[19px] font-bold text-[#0A1628] dark:text-white leading-tight">
                      Quarto {room.number}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{room.category_name}</p>
                  </div>

                  <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-white/[0.06] flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Users className="w-3.5 h-3.5 text-slate-400" />
                        {room.capacity}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <BedDouble className="w-3.5 h-3.5 text-slate-400" />
                        {room.beds}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Wifi className="w-3.5 h-3.5 text-slate-400" />
                        Wi-Fi
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openDetail(room);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors shrink-0"
                    >
                      <Calendar className="w-3 h-3 text-slate-400" />
                      <span>Ver detalhes</span>
                      <ChevronRight className="w-3 h-3 text-slate-400" />
                    </button>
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
            <button type="submit" form="room-form" disabled={saving || categories.length === 0} className="hms-btn-primary">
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

          <div className="sm:col-span-2 space-y-2.5">
            <label className="hms-label">Fotografia do Quarto (Opcional)</label>
            <div className="flex flex-col sm:flex-row gap-3.5 items-start">
              <div className="w-full sm:w-40 h-28 rounded-xl border border-dashed border-slate-300 dark:border-white/[0.14] bg-[#FAFAF8] dark:bg-[#070D19] overflow-hidden flex items-center justify-center shrink-0 relative">
                {sanitizeImageUrl(form.photo_url) ? (
                  <>
                    <img
                      src={sanitizeImageUrl(form.photo_url)}
                      alt="Pré-visualização do quarto"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, photo_url: '' })}
                      className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/65 text-white flex items-center justify-center hover:bg-black/85 cursor-pointer"
                      title="Remover fotografia"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-1 text-slate-400 dark:text-slate-500 text-[11px] px-2 text-center">
                    <BedDouble className="w-5 h-5 opacity-60" />
                    <span>Sem foto</span>
                  </div>
                )}
              </div>

              <div className="flex-1 w-full space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={uploadingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="hms-btn-secondary py-1.5 text-xs"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#B3883F] dark:text-[#D1AC66]" />
                    {uploadingPhoto ? 'A otimizar & enviar...' : 'Carregar Foto'}
                  </button>
                  {form.photo_url && (
                    <button
                      type="button"
                      onClick={() => setForm({ ...form, photo_url: '' })}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/[0.08] text-slate-500 hover:text-rose-600 dark:text-slate-400 cursor-pointer"
                    >
                      Remover Foto
                    </button>
                  )}
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    onChange={handleRoomPhotoUpload}
                    className="hidden"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400 mr-1">Modelos:</span>
                  {PHOTO_PRESETS.map((p) => (
                    <button
                      key={p.url}
                      type="button"
                      onClick={() => setForm({ ...form, photo_url: p.url })}
                      className={`px-2 py-0.5 text-[11px] rounded-md border transition-colors cursor-pointer ${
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
                  value={form.photo_url.startsWith('data:image/') ? '' : form.photo_url}
                  onChange={(e) => setForm({ ...form, photo_url: e.target.value })}
                  placeholder={
                    form.photo_url.startsWith('data:image/')
                      ? 'Fotografia carregada do dispositivo (clique em Remover para trocar)'
                      : 'Ou cole o URL da imagem (opcional)...'
                  }
                  className="hms-input text-xs font-mono"
                />
              </div>
            </div>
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

          <div>
            <label className="hms-label">Dimensão (m² · Site Público)</label>
            <input
              type="number"
              min={8}
              value={form.area_sqm}
              onChange={(e) => setForm({ ...form, area_sqm: Number(e.target.value) })}
              className="hms-input font-mono"
            />
          </div>

          <div>
            <label className="hms-label">Tipo de Cama (Site Público)</label>
            <input
              type="text"
              value={form.bed_type}
              onChange={(e) => setForm({ ...form, bed_type: e.target.value })}
              placeholder="Ex.: 1 Cama King ou 2 Camas Twin"
              className="hms-input"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Descrição Pública do Quarto (Opcional — reflete no Site Público)</label>
            <textarea
              rows={2}
              value={form.public_description}
              onChange={(e) => setForm({ ...form, public_description: e.target.value })}
              placeholder="Descrição apresentada aos visitantes do site público..."
              className="hms-input"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Observações Internas (Operacional)</label>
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
        footer={
          detailRoom ? (
            <div className="w-full flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailRoom;
                      setDetailRoom(null);
                      openEdit(target);
                    }}
                    className="hms-btn-secondary"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Editar Quarto
                  </button>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailRoom;
                      setDetailRoom(null);
                      setDeleteTarget(target);
                    }}
                    className="hms-btn-secondary text-rose-600"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Eliminar
                  </button>
                )}
              </div>
              <button type="button" onClick={() => setDetailRoom(null)} className="hms-btn-primary">
                Fechar
              </button>
            </div>
          ) : undefined
        }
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
