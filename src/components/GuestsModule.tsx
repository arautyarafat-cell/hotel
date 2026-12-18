import React, { useEffect, useState } from 'react';
import { ClipboardList, Eye, ImagePlus, Pencil, Plus, Trash2, User, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatCurrency, formatDatePT, sanitizeImageUrl } from '../lib/format';
import { prefetchStorageUrls, uploadMediaFile } from '../lib/storageClient';
import type { Guest, GuestRegistrationCard, HotelSettings, Payment, Reservation, Stay } from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Modal } from './ui/Modal';
import { StorageImage } from './ui/StorageImage';

function getInitials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function normalizeSearch(text: string): string {
  return (text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '');
}

interface GuestsModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  initialGuestId?: number | null;
  onOpenReservation?: (reservationId: number) => void;
  onOpenRegistrationCard?: (opts: { cardId?: number; stayId?: number; guestId?: number; reservationId?: number }) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const GuestsModule: React.FC<GuestsModuleProps> = ({
  settings,
  canCreate,
  canEdit,
  canDelete,
  initialGuestId,
  onOpenReservation,
  onOpenRegistrationCard,
  onNotify,
}) => {
  const [guests, setGuests] = useState<Guest[]>([]);
  const [filter, setFilter] = useState<'all' | 'freq' | 'vip'>('all');
  const [query, setQuery] = useState('');

  const [editModal, setEditModal] = useState(false);
  const [editing, setEditing] = useState<Guest | null>(null);
  const [form, setForm] = useState({
    full_name: '',
    photo_url: '',
    gender: 'Masculino',
    birth_date: '',
    nationality: 'Angolana',
    doc_type: 'BI',
    doc_number: '',
    phone: '',
    whatsapp: '',
    email: '',
    address: '',
    country: 'Angola',
    city: 'Luanda',
    preferences: '',
    notes: '',
    is_vip: false,
  });

  const [detailData, setDetailData] = useState<{
    guest: Guest;
    reservations: Reservation[];
    stays: Stay[];
    registration_cards: GuestRegistrationCard[];
    payments: Payment[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Guest | null>(null);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const handleGuestPhotoUpload = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const uploaded = await uploadMediaFile(file, 'guests');
      setForm((prev) => ({ ...prev, photo_url: uploaded.ref }));
      onNotify('success', `Fotografia do hóspede otimizada (${Math.round(uploaded.sizeBytes / 1024)} KB) e guardada.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar fotografia do hóspede.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const load = async () => {
    try {
      const res = await apiFetch<{ guests: Guest[] }>('/api/guests');
      setGuests(res.guests);
      void prefetchStorageUrls(res.guests.map((g) => g.photo_url));
      return res.guests;
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar hóspedes.');
      return [];
    }
  };

  useEffect(() => {
    (async () => {
      const list = await load();
      if (initialGuestId) {
        const target = list.find((g) => g.id === initialGuestId);
        if (target) {
          await openDetails(target);
        } else {
          try {
            const res = await apiFetch<{
              guest: Guest;
              reservations: Reservation[];
              stays: Stay[];
              registration_cards: GuestRegistrationCard[];
              payments: Payment[];
            }>(`/api/guests/${initialGuestId}/details`);
            setDetailData(res);
          } catch {
            // Ignore missing guest
          }
        }
      }
    })();
  }, [initialGuestId]);

  const openCreate = () => {
    setEditing(null);
    setForm({
      full_name: '',
      photo_url: '',
      gender: 'Masculino',
      birth_date: '',
      nationality: 'Angolana',
      doc_type: 'BI',
      doc_number: '',
      phone: '+244 ',
      whatsapp: '+244 ',
      email: '',
      address: '',
      country: 'Angola',
      city: 'Luanda',
      preferences: '',
      notes: '',
      is_vip: false,
    });
    setEditModal(true);
  };

  const openEdit = (g: Guest) => {
    setEditing(g);
    setForm({
      full_name: g.full_name,
      photo_url: g.photo_url || '',
      gender: g.gender || 'Masculino',
      birth_date: g.birth_date || '',
      nationality: g.nationality || 'Angolana',
      doc_type: g.doc_type,
      doc_number: g.doc_number,
      phone: g.phone,
      whatsapp: g.whatsapp || '',
      email: g.email || '',
      address: g.address || '',
      country: g.country || 'Angola',
      city: g.city || 'Luanda',
      preferences: g.preferences || '',
      notes: g.notes || '',
      is_vip: Boolean(g.is_vip),
    });
    setEditModal(true);
  };

  const openDetails = async (g: Guest) => {
    try {
      const res = await apiFetch<{
        guest: Guest;
        reservations: Reservation[];
        stays: Stay[];
        registration_cards: GuestRegistrationCard[];
        payments: Payment[];
      }>(`/api/guests/${g.id}/details`);
      setDetailData(res);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar ficha do hóspede.');
    }
  };

  const duplicateDocMatch = !editing
    ? guests.find(
        (g) =>
          form.doc_number.trim() &&
          g.doc_number.trim().replace(/\s+/g, '').toUpperCase() ===
            form.doc_number.trim().replace(/\s+/g, '').toUpperCase(),
      )
    : guests.find(
        (g) =>
          g.id !== editing.id &&
          form.doc_number.trim() &&
          g.doc_number.trim().replace(/\s+/g, '').toUpperCase() ===
            form.doc_number.trim().replace(/\s+/g, '').toUpperCase(),
      );

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/guests/${editing.id}`, { method: 'PUT', body: JSON.stringify(form) });
        onNotify('success', `Ficha de ${form.full_name} atualizada.`);
      } else {
        await apiFetch('/api/guests', { method: 'POST', body: JSON.stringify(form) });
        onNotify('success', `Hóspede ${form.full_name} registado.`);
      }
      setEditModal(false);
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao guardar hóspede.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await apiFetch(`/api/guests/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify('success', 'Hóspede eliminado.');
      setDeleteTarget(null);
      await load();
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao eliminar hóspede.');
    } finally {
      setSaving(false);
    }
  };

  const normQ = normalizeSearch(query);
  const displayed = guests
    .filter((g) => {
      if (filter === 'vip') return Boolean(g.is_vip);
      if (filter === 'freq') return (g.total_stays || 0) > 1;
      return true;
    })
    .filter((g) => {
      if (!normQ) return true;
      return normalizeSearch([g.full_name, g.doc_number, g.phone, g.email || ''].join(' ')).includes(normQ);
    });

  const stats = [
    { label: 'Hóspedes', value: guests.length },
    { label: 'Clientes VIP', value: guests.filter((g) => Boolean(g.is_vip)).length },
    { label: 'Frequentes', value: guests.filter((g) => (g.total_stays || 0) > 1).length },
    {
      label: 'Total gasto',
      value: formatCurrency(
        guests.reduce((sum, g) => sum + (g.total_spent || 0), 0),
        settings,
      ),
    },
  ];

  return (
    <div className="space-y-6 tabular-nums text-[#0C1629] dark:text-[#F1EEE7]">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-extrabold tracking-[0.14em] text-[#855F17] dark:text-[#E0BD74]">
            CRM &amp; FIDELIZAÇÃO
          </div>
          <h1 className="mt-2 mb-1 text-[30px] sm:text-[34px] leading-[1.2] font-extrabold tracking-[-0.02em]">
            Diretório de Hóspedes
          </h1>
          <p className="text-[15px] text-[#5C6578] dark:text-[#A7B0C2]">
            Perfis, contactos e histórico de estadias num só lugar.
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            onClick={openCreate}
            className="h-12 px-[22px] inline-flex items-center gap-2.5 rounded-xl bg-[#0C1629] text-white dark:bg-[#E0BD74] dark:text-[#14100A] text-sm font-bold hover:brightness-95 transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" strokeWidth={2.4} />
            Novo hóspede
          </button>
        )}
      </div>

      {/* KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {stats.map((s) => (
          <div
            key={s.label}
            className="px-[22px] py-5 border border-[#E9E4DA] dark:border-[#24324D] rounded-[18px] bg-white dark:bg-[#111B2E]"
          >
            <div className="text-[13px] font-semibold text-[#5C6578] dark:text-[#A7B0C2]">{s.label}</div>
            <div className="mt-2 text-[28px] font-extrabold tracking-[-0.02em]">{s.value}</div>
          </div>
        ))}
      </div>

      {/* Directory Table Card */}
      <section className="border border-[#E9E4DA] dark:border-[#24324D] rounded-[20px] bg-white dark:bg-[#111B2E] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <input
            type="search"
            aria-label="Pesquisar hóspedes"
            placeholder="Pesquisar por nome, BI/passaporte, telefone ou e-mail"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="flex-1 min-w-[260px] max-w-[460px] h-11 px-4 border border-[#E9E4DA] dark:border-[#24324D] rounded-xl bg-[#FAF8F4] dark:bg-[#152137] text-[#0C1629] dark:text-[#F1EEE7] text-sm placeholder:text-[#5C6578] dark:placeholder:text-[#A7B0C2] focus:outline-none focus:ring-2 focus:ring-[#855F17] dark:focus:ring-[#E0BD74]"
          />

          <div className="inline-flex flex-wrap gap-1 p-1 rounded-[14px] bg-[#FAF8F4] dark:bg-[#152137] border border-[#E9E4DA] dark:border-[#24324D]">
            {(
              [
                ['all', 'Todos'],
                ['freq', 'Frequentes'],
                ['vip', 'VIP'],
              ] as const
            ).map(([id, label]) => {
              const active = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(id)}
                  className={`h-9 min-w-[44px] px-4 rounded-[10px] text-[13px] font-bold transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#0C1629] text-white dark:bg-[#E0BD74] dark:text-[#14100A]'
                      : 'bg-transparent text-[#5C6578] dark:text-[#A7B0C2] hover:text-[#0C1629] dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="overflow-x-auto">
          <div role="table" aria-label="Hóspedes" className="min-w-[860px]">
            <div
              role="row"
              className="grid grid-cols-[minmax(0,2.5fr)_minmax(0,2.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_184px] gap-4 px-5 py-3 bg-[#FAF8F4] dark:bg-[#152137] border-y border-[#E9E4DA] dark:border-[#24324D] text-[11px] font-extrabold tracking-[0.1em] text-[#5C6578] dark:text-[#A7B0C2]"
            >
              <div role="columnheader">HÓSPEDE</div>
              <div role="columnheader">CONTACTOS</div>
              <div role="columnheader">ESTADIAS</div>
              <div role="columnheader" className="text-right">
                TOTAL GASTO
              </div>
              <div role="columnheader" className="text-right">
                AÇÕES
              </div>
            </div>

            {displayed.map((g) => {
              const stays = g.total_stays || 0;
              const frequent = stays > 1;
              const spent = g.total_spent || 0;
              const vip = Boolean(g.is_vip);
              const origin = [g.nationality, [g.city, g.country].filter(Boolean).join(', ')]
                .filter(Boolean)
                .join(' · ');

              return (
                <div
                  key={g.id}
                  role="row"
                  onClick={() => openDetails(g)}
                  className="grid grid-cols-[minmax(0,2.5fr)_minmax(0,2.1fr)_minmax(0,1fr)_minmax(0,1.2fr)_184px] gap-4 items-center px-5 py-4 border-b border-[#E9E4DA] dark:border-[#24324D] hover:bg-[#FAF8F4] dark:hover:bg-[#152137] transition-colors cursor-pointer"
                >
                  <div role="cell" className="flex items-center gap-3.5 min-w-0">
                    <StorageImage
                      src={g.photo_url}
                      alt={g.full_name}
                      className="shrink-0 w-[46px] h-[46px] rounded-full object-cover border border-[#E9E4DA] dark:border-[#24324D]"
                      fallback={
                        <div
                          aria-hidden="true"
                          className={`shrink-0 w-[46px] h-[46px] rounded-full flex items-center justify-center text-sm font-extrabold ${
                            vip
                              ? 'bg-[#F6EDD9] text-[#855F17] dark:bg-[#33291A] dark:text-[#E0BD74]'
                              : 'bg-[#E9E4DA] text-[#0C1629] dark:bg-[#24324D] dark:text-[#F1EEE7]'
                          }`}
                        >
                          {getInitials(g.full_name)}
                        </div>
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-bold truncate">{g.full_name}</span>
                        {g.registration_source === 'Reserva Online' && (
                          <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300 text-[10px] font-bold">
                            Reserva Online
                          </span>
                        )}
                        {vip && (
                          <span className="px-2 py-0.5 rounded-full bg-[#F6EDD9] text-[#855F17] dark:bg-[#33291A] dark:text-[#E0BD74] text-[10px] font-extrabold tracking-[0.08em]">
                            VIP
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[13px] text-[#5C6578] dark:text-[#A7B0C2] truncate">{origin}</div>
                    </div>
                  </div>

                  <div role="cell" className="min-w-0 break-words">
                    <div className="text-sm font-semibold">{g.phone}</div>
                    <div className="text-[13px] text-[#5C6578] dark:text-[#A7B0C2] truncate">{g.email || '—'}</div>
                  </div>

                  <div role="cell">
                    <div className="text-[15px] font-bold">
                      {stays} {stays === 1 ? 'estadia' : 'estadias'}
                    </div>
                    {frequent && (
                      <div className="text-xs font-bold text-[#855F17] dark:text-[#E0BD74]">Frequente</div>
                    )}
                  </div>

                  <div
                    role="cell"
                    className={`text-right text-[15px] font-extrabold ${
                      spent > 0 ? 'text-[#0C1629] dark:text-[#F1EEE7]' : 'text-[#5C6578] dark:text-[#A7B0C2]'
                    }`}
                  >
                    {formatCurrency(spent, settings)}
                  </div>

                  <div
                    role="cell"
                    onClick={(e) => e.stopPropagation()}
                    className="flex justify-end gap-0.5 text-[#5C6578] dark:text-[#A7B0C2]"
                  >
                    {onOpenRegistrationCard && (
                      <button
                        type="button"
                        onClick={() => onOpenRegistrationCard({ guestId: g.id })}
                        aria-label="Ficha de registo"
                        title="Ficha de registo"
                        className="w-11 h-11 rounded-[10px] inline-flex items-center justify-center hover:bg-[#F6EDD9] hover:text-[#855F17] dark:hover:bg-[#33291A] dark:hover:text-[#E0BD74] transition-colors cursor-pointer"
                      >
                        <ClipboardList className="w-[17px] h-[17px]" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openDetails(g)}
                      aria-label="Ver perfil"
                      title="Ver perfil"
                      className="w-11 h-11 rounded-[10px] inline-flex items-center justify-center hover:bg-[#F6EDD9] hover:text-[#855F17] dark:hover:bg-[#33291A] dark:hover:text-[#E0BD74] transition-colors cursor-pointer"
                    >
                      <Eye className="w-[17px] h-[17px]" />
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEdit(g)}
                        aria-label="Editar"
                        title="Editar"
                        className="w-11 h-11 rounded-[10px] inline-flex items-center justify-center hover:bg-[#F6EDD9] hover:text-[#855F17] dark:hover:bg-[#33291A] dark:hover:text-[#E0BD74] transition-colors cursor-pointer"
                      >
                        <Pencil className="w-[17px] h-[17px]" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(g)}
                        aria-label="Eliminar"
                        title="Eliminar"
                        className="w-11 h-11 rounded-[10px] inline-flex items-center justify-center hover:bg-[#FBE9E7] hover:text-[#A8321F] dark:hover:bg-red-950/40 dark:hover:text-red-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-[17px] h-[17px]" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {displayed.length === 0 && (
          <div className="py-10 px-5 text-center text-sm text-[#5C6578] dark:text-[#A7B0C2]">
            Nenhum hóspede encontrado. Tente outro nome, documento ou contacto.
          </div>
        )}

        <div className="px-5 py-4 text-[13px] text-[#5C6578] dark:text-[#A7B0C2]">
          A mostrar {displayed.length} de {guests.length} hóspedes
        </div>
      </section>

      {/* Create/Edit Guest Modal */}
      <Modal
        open={editModal}
        onClose={() => setEditModal(false)}
        title={editing ? `Editar Hóspede: ${editing.full_name}` : 'Registar Novo Hóspede'}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setEditModal(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="guest-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A guardar...' : 'Guardar Hóspede'}
            </button>
          </>
        }
      >
        <form id="guest-form" onSubmit={handleSave} className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {duplicateDocMatch && (
            <div className="sm:col-span-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300/80 dark:border-amber-600/40 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
              <span>
                Já existe um hóspede com este documento: <strong>{duplicateDocMatch.full_name}</strong> ({duplicateDocMatch.guest_uid || `#${duplicateDocMatch.id}`}).
              </span>
              <button
                type="button"
                onClick={() => {
                  setEditModal(false);
                  openDetails(duplicateDocMatch);
                }}
                className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-semibold hover:brightness-95 cursor-pointer"
              >
                Ver Ficha Existente
              </button>
            </div>
          )}
          <div className="sm:col-span-2 flex flex-wrap items-center gap-4 p-3.5 rounded-xl border border-[#E9E4DA] dark:border-[#24324D] bg-[#FAF8F4] dark:bg-[#152137]">
            <div className="relative w-14 h-14 rounded-full overflow-hidden border border-[#E9E4DA] dark:border-[#24324D] bg-white dark:bg-[#111B2E] flex items-center justify-center shrink-0">
              {sanitizeImageUrl(form.photo_url) ? (
                <StorageImage src={form.photo_url} alt="Fotografia do hóspede" className="w-full h-full object-cover" />
              ) : (
                <User className="w-6 h-6 text-[#5C6578] dark:text-[#A7B0C2]" />
              )}
            </div>
            <div className="flex-1 min-w-[200px] space-y-1.5">
              <div className="text-xs font-bold">Fotografia do Hóspede (Armazenamento Privado)</div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="hms-btn-secondary cursor-pointer py-1.5 text-xs">
                  <ImagePlus className="w-3.5 h-3.5 text-[#B3883F] dark:text-[#D1AC66]" />
                  {uploadingPhoto ? 'A otimizar & enviar...' : 'Carregar Foto'}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    className="hidden"
                    disabled={uploadingPhoto}
                    onChange={handleGuestPhotoUpload}
                  />
                </label>
                {form.photo_url && (
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, photo_url: '' })}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-white/10 text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                    Remover
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="hms-label">Nome Completo</label>
            <input
              type="text"
              required
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Sexo (Identificação)</label>
            <select
              value={form.gender}
              onChange={(e) => setForm({ ...form, gender: e.target.value })}
              className="hms-input"
            >
              <option value="Masculino">Masculino</option>
              <option value="Feminino">Feminino</option>
              <option value="Outro">Outro</option>
            </select>
          </div>
          <div>
            <label className="hms-label">Data de Nascimento</label>
            <input
              type="date"
              value={form.birth_date}
              onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <div>
            <label className="hms-label">Tipo de Documento</label>
            <select
              value={form.doc_type}
              onChange={(e) => setForm({ ...form, doc_type: e.target.value })}
              className="hms-input"
            >
              <option value="BI">Bilhete de Identidade (BI)</option>
              <option value="Passaporte">Passaporte</option>
              <option value="DIRE">DIRE</option>
              <option value="Carta de Condução">Carta de Condução</option>
            </select>
          </div>
          <div>
            <label className="hms-label">Número do Documento</label>
            <input
              type="text"
              required
              value={form.doc_number}
              onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <div>
            <label className="hms-label">Contacto Telefónico</label>
            <input
              type="text"
              required
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <div>
            <label className="hms-label">WhatsApp</label>
            <input
              type="text"
              value={form.whatsapp}
              onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
              className="hms-input font-mono"
            />
          </div>
          <div>
            <label className="hms-label">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Nacionalidade</label>
            <input
              type="text"
              value={form.nationality}
              onChange={(e) => setForm({ ...form, nationality: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">País</label>
            <input
              type="text"
              value={form.country}
              onChange={(e) => setForm({ ...form, country: e.target.value })}
              className="hms-input"
            />
          </div>
          <div>
            <label className="hms-label">Cidade</label>
            <input
              type="text"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="hms-input"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="hms-label">Endereço</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm({ ...form, address: e.target.value })}
              className="hms-input"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="hms-label">Preferências de Hospedagem</label>
            <input
              type="text"
              value={form.preferences}
              onChange={(e) => setForm({ ...form, preferences: e.target.value })}
              placeholder="Ex.: Andar alto, cama extra, sem glúten"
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
          <label className="sm:col-span-2 flex items-center gap-2 text-xs font-medium cursor-pointer">
            <input
              type="checkbox"
              checked={form.is_vip}
              onChange={(e) => setForm({ ...form, is_vip: e.target.checked })}
              className="rounded border-slate-300"
            />
            Marcar como Cliente VIP
          </label>
        </form>
      </Modal>

      {/* Guest 360 Detail Modal */}
      <Modal
        open={!!detailData}
        onClose={() => setDetailData(null)}
        title={detailData ? `${detailData.guest.full_name}${detailData.guest.guest_uid ? ` · ${detailData.guest.guest_uid}` : ''}` : ''}
        subtitle={
          detailData
            ? `${detailData.guest.doc_type}: ${detailData.guest.doc_number} · ${detailData.guest.phone}`
            : ''
        }
        size="lg"
      >
        {detailData && (
          <div className="space-y-6 text-xs">
            {sanitizeImageUrl(detailData.guest.photo_url) && (
              <div className="flex items-center gap-3.5 pb-4 border-b border-slate-200/75 dark:border-white/[0.07]">
                <StorageImage
                  src={detailData.guest.photo_url}
                  alt={detailData.guest.full_name}
                  className="w-16 h-16 rounded-full object-cover border border-slate-200 dark:border-white/10 shrink-0"
                />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{detailData.guest.full_name}</p>
                  <p className="text-slate-500 dark:text-slate-400">
                    {detailData.guest.nationality || 'Angolana'} · {detailData.guest.email || detailData.guest.phone}
                  </p>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200/75 dark:border-white/[0.07]">
              <div>
                <span className="hms-label">Nascimento</span>
                <p className="font-mono font-medium">{formatDatePT(detailData.guest.birth_date)}</p>
              </div>
              <div>
                <span className="hms-label">Localização</span>
                <p className="font-medium">
                  {detailData.guest.city}, {detailData.guest.country}
                </p>
              </div>
              <div>
                <span className="hms-label">WhatsApp</span>
                <p className="font-mono font-medium">{detailData.guest.whatsapp || '—'}</p>
              </div>
              <div>
                <span className="hms-label">Preferências</span>
                <p className="font-medium">{detailData.guest.preferences || 'Padrão'}</p>
              </div>
              <div>
                <span className="hms-label">Origem do Cadastro</span>
                <p className="font-medium">{detailData.guest.registration_source || 'Presencial'}</p>
              </div>
            </div>

            <div>
              <h4 className="hms-label mb-2">Histórico de Reservas ({detailData.reservations.length})</h4>
              <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                {detailData.reservations.map((r) => (
                  <div key={r.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold">{r.code}</span>
                      <span>· Quarto {r.room_number} ({r.category_name})</span>
                    </div>
                    <div className="flex items-center gap-3 text-slate-500 font-mono">
                      <span>
                        {formatDatePT(r.check_in_date)} → {formatDatePT(r.check_out_date)} ·{' '}
                        <span className="font-sans font-semibold text-slate-900 dark:text-white">{r.status}</span>
                      </span>
                      {onOpenReservation && (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailData(null);
                            onOpenReservation(r.id);
                          }}
                          className="font-sans font-semibold text-[#855F17] dark:text-[#E0BD74] hover:underline cursor-pointer"
                        >
                          Abrir
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {detailData.reservations.length === 0 && (
                  <p className="p-4 text-slate-400">Sem reservas registadas.</p>
                )}
              </div>
            </div>

            <div>
              <h4 className="hms-label mb-2">Histórico de Hospedagens ({detailData.stays?.length || 0})</h4>
              <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                {(detailData.stays || []).map((s) => (
                  <div key={s.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                    <div>
                      <span className="font-mono font-semibold">{s.stay_code}</span> · Quarto {s.room_number} ({s.category_name})
                      {s.reservation_code ? (
                        <span className="text-slate-400 ml-1">· Res. {s.reservation_code}</span>
                      ) : (
                        <span className="text-slate-400 ml-1">· Walk-in</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-slate-500">
                        {formatDatePT(s.check_in_at)} → {formatDatePT(s.check_out_at || s.expected_check_out_date)} ·{' '}
                        <span className="font-sans font-semibold text-slate-900 dark:text-white">{s.status}</span>
                      </span>
                      {onOpenRegistrationCard && s.reg_card_id && (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailData(null);
                            onOpenRegistrationCard({ cardId: s.reg_card_id!, stayId: s.id, guestId: detailData.guest.id });
                          }}
                          className="font-sans font-semibold text-[#855F17] dark:text-[#E0BD74] hover:underline cursor-pointer"
                        >
                          Ficha {s.reg_number}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {(!detailData.stays || detailData.stays.length === 0) && (
                  <p className="p-4 text-slate-400">Sem hospedagens registadas.</p>
                )}
              </div>
            </div>

            <div>
              <h4 className="hms-label mb-2">Fichas de Registo ({detailData.registration_cards?.length || 0})</h4>
              <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                {(detailData.registration_cards || []).map((c) => (
                  <div key={c.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 tabular-nums">
                    <div>
                      <span className="font-mono font-semibold">{c.reg_number}</span>
                      {c.room_number ? ` · Quarto ${c.room_number}` : ''}
                      {c.stay_code ? ` · ${c.stay_code}` : ''}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-slate-500">{c.checkin_datetime || formatDatePT(c.created_at)}</span>
                      {onOpenRegistrationCard && (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailData(null);
                            onOpenRegistrationCard({ cardId: c.id, guestId: detailData.guest.id });
                          }}
                          className="font-sans font-semibold text-[#855F17] dark:text-[#E0BD74] hover:underline cursor-pointer"
                        >
                          Abrir Ficha
                        </button>
                      )}
                    </div>
                  </div>
                ))}
                {(!detailData.registration_cards || detailData.registration_cards.length === 0) && (
                  <p className="p-4 text-slate-400">Sem fichas de registo associadas.</p>
                )}
              </div>
            </div>

            <div>
              <h4 className="hms-label mb-2">Histórico de Pagamentos ({detailData.payments.length})</h4>
              <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                {detailData.payments.map((p) => (
                  <div key={p.id} className="px-4 py-2.5 flex items-center justify-between tabular-nums">
                    <div>
                      <span className="font-mono font-semibold">{p.invoice_number || 'Pagamento'}</span> · {p.method}
                    </div>
                    <div>
                      <span className="text-slate-400 font-mono mr-3">{formatDatePT(p.payment_date)}</span>
                      <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(p.amount, settings)}
                      </span>
                    </div>
                  </div>
                ))}
                {detailData.payments.length === 0 && (
                  <p className="p-4 text-slate-400">Sem pagamentos registados.</p>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={!!deleteTarget}
        title="Eliminar Hóspede"
        message={`Pretende eliminar a ficha de ${deleteTarget?.full_name}?`}
        loading={saving}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
