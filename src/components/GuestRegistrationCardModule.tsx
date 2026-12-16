import React, { useEffect, useRef, useState } from 'react';
import {
  Calendar,
  Download,
  FilePlus2,
  FileText,
  FileUp,
  FolderOpen,
  Home,
  Mail,
  PenLine,
  Phone,
  Printer,
  Save,
  Trash2,
  User,
  UserCheck,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportGuestRegistrationCardPDF } from '../lib/exports';
import { diffDays, sanitizeDocumentUrl, sanitizeImageUrl, todayLuandaISO } from '../lib/format';
import { isManagedStorageRef, openStorageDocument, uploadMediaFile } from '../lib/storageClient';
import type {
  AttachedRegistrationDocument,
  Guest,
  GuestRegistrationCard,
  HotelSettings,
  Reservation,
  Room,
} from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { SignaturePadModal } from './ui/SignaturePadModal';

interface GuestRegistrationCardModuleProps {
  currentUserName: string;
  settings?: HotelSettings | null;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  initialCardId?: number | null;
  initialStayId?: number | null;
  initialGuestId?: number | null;
  initialReservationId?: number | null;
  onOpenGuest?: (guestId: number) => void;
  onOpenReservation?: (reservationId: number) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const MONTHS_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
];

function isoToDMY(iso?: string | null): string {
  if (!iso) return '';
  const clean = iso.slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return iso;
  return `${m[3]} / ${m[2]} / ${m[1]}`;
}

function mapDocType(raw?: string): GuestRegistrationCard['doc_type'] {
  if (!raw) return '';
  const up = raw.toUpperCase();
  if (up.includes('BI') || up.includes('B.I')) return 'B.I.';
  if (up.includes('PASS')) return 'Passaporte';
  if (up.includes('RESID')) return 'C. Residente';
  return '';
}

function mapGender(raw?: string): GuestRegistrationCard['gender'] {
  if (!raw) return '';
  const low = raw.trim().toLowerCase();
  if (low === 'm' || low.startsWith('masc')) return 'M';
  if (low === 'f' || low.startsWith('fem')) return 'F';
  return '';
}

function mapRoomType(categoryName?: string, capacity?: number): GuestRegistrationCard['room_type'] {
  const low = (categoryName || '').toLowerCase();
  if (low.includes('vip') || low.includes('suite') || low.includes('presid')) return 'Vip';
  if (low.includes('single') || capacity === 1) return 'Single';
  if (low.includes('casal') || low.includes('standard') || low.includes('deluxe') || low.includes('executiva')) {
    return 'Casal';
  }
  return '';
}

function createEmptyCard(receptionistName: string): Omit<GuestRegistrationCard, 'id'> {
  const today = todayLuandaISO();
  const [yr, mo, dy] = today.split('-');
  const monthName = MONTHS_PT[Math.max(0, Number(mo) - 1)] || '';
  return {
    reg_number: '',
    guest_id: null,
    reservation_id: null,
    full_name: '',
    birth_date: '',
    nationality: '',
    gender: '',
    occupation: '',
    doc_type: '',
    doc_number: '',
    doc_expiry_date: '',
    visa_number: '',
    country_entry_date: '',
    residence_city_country: '',
    phone: '',
    email: '',
    company_name: '',
    company_nif: '',
    room_number: '',
    room_type: '',
    adults: '',
    children: '',
    checkin_datetime: '',
    checkout_datetime: '',
    nights: '',
    vehicle_plate: '',
    purpose_of_visit: '',
    daily_rate: '',
    payment_method: '',
    guest_signature_data: '',
    receptionist_name: receptionistName,
    receptionist_signature_data: '',
    key_delivered: false,
    key_count: '',
    id_copy_attached: null,
    key_returned: false,
    checkout_verified_by: '',
    signed_day: dy || '',
    signed_month: monthName,
    signed_year: yr || '',
    attached_documents: [],
  };
}

interface FormCheckboxProps {
  checked: boolean;
  label: string;
  onClick: () => void;
}

const FormCheckbox: React.FC<FormCheckboxProps> = ({ checked, label, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className="inline-flex items-center gap-1.5 print:gap-1 text-xs print:text-[8.8px] leading-none text-[#1f2328] hover:opacity-80 focus:outline-none cursor-pointer select-none"
  >
    <span
      className={`inline-flex items-center justify-center w-3.5 h-3.5 print:w-[9.5px] print:h-[9.5px] rounded-[2px] print:rounded-none border border-[#3f4349] shrink-0 transition-colors ${
        checked ? 'bg-[#1f2328] text-white' : 'bg-white'
      }`}
    >
      {checked ? (
        <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 print:w-[8px] print:h-[8px]" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M2 5.2 L4.2 7.5 L8.2 2.5" />
        </svg>
      ) : null}
    </span>
    <span>{label}</span>
  </button>
);

export const GuestRegistrationCardModule: React.FC<GuestRegistrationCardModuleProps> = ({
  currentUserName,
  settings,
  canCreate,
  canEdit,
  canDelete,
  initialCardId,
  initialStayId,
  initialGuestId,
  initialReservationId,
  onOpenGuest,
  onOpenReservation,
  onNotify,
}) => {
  const hotelName = settings?.hotel_name?.trim() || 'Aurelia HMS';
  const hotelNif = settings?.nif?.trim() || '—';
  const hotelPhone = settings?.phone?.trim() || '—';
  const hotelEmail = settings?.email?.trim() || '—';
  const hotelAddress = settings?.address?.trim() || '—';
  const hotelLogo = sanitizeImageUrl(settings?.logo_url);
  const [cards, setCards] = useState<GuestRegistrationCard[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);

  const [selectedCardId, setSelectedCardId] = useState<number | null>(null);
  const [form, setForm] = useState<Omit<GuestRegistrationCard, 'id'>>(() => createEmptyCard(currentUserName));
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  const [sigTarget, setSigTarget] = useState<'guest' | 'receptionist' | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [cRes, gRes, rRes, rmRes] = await Promise.all([
        apiFetch<{ cards: GuestRegistrationCard[] }>('/api/registration-cards'),
        apiFetch<{ guests: Guest[] }>('/api/guests'),
        apiFetch<{ reservations: Reservation[] }>('/api/reservations'),
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
      ]);
      setCards(cRes.cards);
      setGuests(gRes.guests);
      setReservations(rRes.reservations);
      setRooms(rmRes.rooms);
      return {
        cards: cRes.cards,
        guests: gRes.guests,
        reservations: rRes.reservations,
        rooms: rmRes.rooms,
      };
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar fichas de registo.');
      return null;
    } finally {
      setLoading(false);
    }
  };

  const applyGuestData = (g: Guest, base?: Omit<GuestRegistrationCard, 'id'>): Omit<GuestRegistrationCard, 'id'> => {
    const target = base ? { ...base } : { ...form };
    const residence = [g.city, g.country].filter(Boolean).join(' / ');
    return {
      ...target,
      guest_id: g.id,
      full_name: g.full_name || target.full_name,
      birth_date: isoToDMY(g.birth_date) || target.birth_date,
      nationality: g.nationality || target.nationality,
      gender: mapGender(g.gender) || target.gender,
      doc_type: mapDocType(g.doc_type) || target.doc_type,
      doc_number: g.doc_number || target.doc_number,
      residence_city_country: residence || target.residence_city_country,
      phone: g.whatsapp || g.phone || target.phone,
      email: g.email || target.email,
    };
  };

  const applyReservationData = (
    r: Reservation,
    guestList: Guest[],
    roomList: Room[],
    base?: Omit<GuestRegistrationCard, 'id'>,
  ): Omit<GuestRegistrationCard, 'id'> => {
    const guest = guestList.find((g) => g.id === r.guest_id);
    const room = roomList.find((rm) => rm.id === r.room_id);
    let next = base ? { ...base } : { ...form };
    if (guest) {
      next = applyGuestData(guest, next);
    }
    const nights = diffDays(r.check_in_date, r.check_out_date);
    const inTime = r.actual_check_in ? r.actual_check_in.slice(11, 16) : '14:00';
    const outTime = r.actual_check_out ? r.actual_check_out.slice(11, 16) : '12:00';
    return {
      ...next,
      reservation_id: r.id,
      guest_id: r.guest_id,
      room_number: r.room_number || room?.number || next.room_number,
      room_type: mapRoomType(r.category_name || room?.category_name, room?.capacity) || next.room_type,
      adults: String(r.adults ?? ''),
      children: String(r.children ?? ''),
      checkin_datetime: `${isoToDMY(r.check_in_date)}  ${inTime}`,
      checkout_datetime: `${isoToDMY(r.check_out_date)}  ${outTime}`,
      nights: String(nights),
      daily_rate: r.nightly_rate ? Number(r.nightly_rate).toLocaleString('pt-PT') : next.daily_rate,
    };
  };

  useEffect(() => {
    (async () => {
      const loaded = await loadData();
      if (!loaded) return;

      if (initialCardId) {
        const existingById = loaded.cards.find((c) => c.id === initialCardId);
        if (existingById) {
          setSelectedCardId(existingById.id);
          const { id: _id, ...rest } = existingById;
          setForm(rest);
          return;
        }
      }

      if (initialStayId) {
        const existingByStay = loaded.cards.find((c) => c.stay_id === initialStayId);
        if (existingByStay) {
          setSelectedCardId(existingByStay.id);
          const { id: _id, ...rest } = existingByStay;
          setForm(rest);
          return;
        }
      }

      if (initialReservationId) {
        const existing = loaded.cards.find((c) => c.reservation_id === initialReservationId);
        if (existing) {
          setSelectedCardId(existing.id);
          const { id: _id, ...rest } = existing;
          setForm(rest);
          return;
        }
        const resv = loaded.reservations.find((r) => r.id === initialReservationId);
        if (resv) {
          setSelectedCardId(null);
          setForm(applyReservationData(resv, loaded.guests, loaded.rooms, createEmptyCard(currentUserName)));
          return;
        }
      }

      if (initialGuestId) {
        const existing = loaded.cards.find((c) => c.guest_id === initialGuestId);
        if (existing) {
          setSelectedCardId(existing.id);
          const { id: _id, ...rest } = existing;
          setForm(rest);
          return;
        }
        const guest = loaded.guests.find((g) => g.id === initialGuestId);
        if (guest) {
          setSelectedCardId(null);
          setForm(applyGuestData(guest, createEmptyCard(currentUserName)));
          return;
        }
      }
    })();
  }, [initialCardId, initialStayId, initialGuestId, initialReservationId]);

  const handleSelectSavedCard = (cardIdStr: string) => {
    if (!cardIdStr) {
      setSelectedCardId(null);
      setForm(createEmptyCard(currentUserName));
      return;
    }
    const id = Number(cardIdStr);
    const found = cards.find((c) => c.id === id);
    if (found) {
      setSelectedCardId(found.id);
      const { id: _id, ...rest } = found;
      setForm(rest);
    }
  };

  const handleNewBlank = () => {
    setSelectedCardId(null);
    setForm(createEmptyCard(currentUserName));
  };

  const handleAutoFillGuest = (guestIdStr: string) => {
    const id = Number(guestIdStr);
    const g = guests.find((item) => item.id === id);
    if (!g) return;
    setForm((prev) => applyGuestData(g, prev));
    onNotify('success', `Dados pessoais de ${g.full_name} preenchidos automaticamente.`);
  };

  const handleAutoFillReservation = (resIdStr: string) => {
    const id = Number(resIdStr);
    const r = reservations.find((item) => item.id === id);
    if (!r) return;
    setForm((prev) => applyReservationData(r, guests, rooms, prev));
    onNotify('success', `Dados da reserva ${r.code} preenchidos automaticamente.`);
  };

  const handleSave = async () => {
    if (selectedCardId && !canEdit) {
      onNotify('error', 'Sem permissão para atualizar fichas.');
      return;
    }
    if (!selectedCardId && !canCreate) {
      onNotify('error', 'Sem permissão para criar novas fichas.');
      return;
    }
    setSaving(true);
    try {
      if (selectedCardId) {
        const res = await apiFetch<{ card: GuestRegistrationCard }>(`/api/registration-cards/${selectedCardId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        const { id: _id, ...rest } = res.card;
        setForm(rest);
        onNotify('success', `Ficha ${res.card.reg_number} atualizada no PostgreSQL.`);
      } else {
        const res = await apiFetch<{ card: GuestRegistrationCard }>('/api/registration-cards', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        setSelectedCardId(res.card.id);
        const { id: _id, ...rest } = res.card;
        setForm(rest);
        onNotify('success', `Ficha ${res.card.reg_number} guardada no PostgreSQL.`);
      }
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar ficha no PostgreSQL.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedCardId) return;
    setSaving(true);
    try {
      await apiFetch(`/api/registration-cards/${selectedCardId}`, { method: 'DELETE' });
      onNotify('success', 'Ficha eliminada do banco de dados.');
      setDeleteConfirm(false);
      setSelectedCardId(null);
      setForm(createEmptyCard(currentUserName));
      await loadData();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao eliminar ficha.');
    } finally {
      setSaving(false);
    }
  };

  const handleUploadDocuments = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    for (const file of files) {
      if (file.size > 10 * 1024 * 1024) {
        onNotify('error', `"${file.name}" excede o limite de 10 MB.`);
        continue;
      }
      try {
        const uploaded = await uploadMediaFile(file, 'documents');
        const docItem: AttachedRegistrationDocument = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name,
          mime_type: uploaded.contentType || file.type || 'application/octet-stream',
          data_url: uploaded.ref,
          uploaded_at: new Date().toISOString(),
        };
        setForm((prev) => ({
          ...prev,
          id_copy_attached: true,
          attached_documents: [...prev.attached_documents, docItem].slice(0, 15),
        }));
        onNotify('success', `Documento "${file.name}" anexado à ficha.`);
      } catch (err) {
        onNotify('error', err instanceof Error ? err.message : `Erro ao anexar "${file.name}".`);
      }
    }
  };

  const removeDocument = (docId: string) => {
    setForm((prev) => {
      const nextDocs = prev.attached_documents.filter((d) => d.id !== docId);
      return {
        ...prev,
        attached_documents: nextDocs,
        id_copy_attached: nextDocs.length === 0 ? prev.id_copy_attached : true,
      };
    });
  };

  const paperInputClass =
    'w-full bg-transparent text-[13px] print:text-[10px] leading-snug print:leading-tight text-[#111827] placeholder:text-[#9ca3af] border-b border-[#6b7280]/60 focus:border-[#0A1628] focus:outline-none px-0.5 py-0.5 print:py-[1px] transition-colors';

  return (
    <div className="space-y-4 print-reset">
      {/* Modern Action Bar & Lookup Cards (hidden on print) */}
      <div className="space-y-3 no-print">
        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] shadow-[0_2px_12px_rgba(15,23,42,0.04)] dark:shadow-none px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-3">
          {/* Document & Signature Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleNewBlank}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-slate-50/70 dark:bg-white/[0.03] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.07] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              Nova Ficha
            </button>

            <div className="hidden sm:block h-5 w-px bg-slate-200/80 dark:bg-white/[0.08] mx-0.5" />

            <button
              type="button"
              onClick={() => setSigTarget('guest')}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
            >
              <PenLine className="w-3.5 h-3.5 text-[#B3883F]" />
              Assinatura Hóspede
              {form.guest_signature_data && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Assinado" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setSigTarget('receptionist')}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
            >
              <UserCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Assinatura Rececionista
              {form.receptionist_signature_data && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Assinado" />
              )}
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
            >
              <FileUp className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              Anexar
              {form.attached_documents.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-md bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300 tabular-nums">
                  {form.attached_documents.length}
                </span>
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,application/pdf"
              multiple
              onChange={handleUploadDocuments}
              className="hidden"
            />
          </div>

          {/* Primary Save / Export / Delete / Cross-Navigation Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {form.guest_id && onOpenGuest && (
              <button
                type="button"
                onClick={() => onOpenGuest(form.guest_id!)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
                title="Consultar cadastro do hóspede"
              >
                <User className="w-3.5 h-3.5 text-[#B3883F]" />
                Ver Hóspede
              </button>
            )}
            {form.reservation_id && onOpenReservation && (
              <button
                type="button"
                onClick={() => onOpenReservation(form.reservation_id!)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
                title="Consultar reserva de origem"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                Ver Reserva
              </button>
            )}
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || loading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-xl bg-[#0A1628] text-white hover:bg-[#132542] dark:bg-[#D1AC66] dark:text-[#060B14] dark:hover:bg-[#dfc082] shadow-sm transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'A guardar...' : selectedCardId ? 'Atualizar Ficha' : 'Guardar Ficha'}
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300" />
              Imprimir
            </button>

            <button
              type="button"
              onClick={() => exportGuestRegistrationCardPDF(form, settings)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              PDF
            </button>

            {selectedCardId && canDelete && (
              <button
                type="button"
                onClick={() => setDeleteConfirm(true)}
                className="inline-flex items-center justify-center p-2 rounded-xl border border-slate-200/90 dark:border-white/[0.1] bg-white dark:bg-[#0C1424] text-slate-400 hover:text-red-600 hover:border-red-200 hover:bg-red-50/70 dark:hover:text-red-400 dark:hover:border-red-500/30 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                title="Eliminar Ficha"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Sleek Auto-fill & Saved Records Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-3.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] dark:shadow-none transition-colors hover:border-slate-300/90 dark:hover:border-white/[0.14]">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-amber-500/10 text-[#B3883F] dark:text-[#D1AC66] flex items-center justify-center shrink-0">
                <FolderOpen className="w-3.5 h-3.5" />
              </span>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Fichas Guardadas
              </label>
            </div>
            <select
              value={selectedCardId ?? ''}
              onChange={(e) => handleSelectSavedCard(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#070D19] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#B3883F] dark:focus:border-[#D1AC66] focus:bg-white dark:focus:bg-[#09101E] transition-colors"
            >
              <option value="">— Nova Ficha em Branco —</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.reg_number} · {c.full_name || 'Sem nome'} {c.room_number ? `(Q.${c.room_number})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-3.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] dark:shadow-none transition-colors hover:border-slate-300/90 dark:hover:border-white/[0.14]">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-6 h-6 rounded-lg bg-sky-50 dark:bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Calendar className="w-3.5 h-3.5" />
              </span>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Importar de Reserva
              </label>
            </div>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) handleAutoFillReservation(e.target.value);
                e.target.value = '';
              }}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#070D19] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#B3883F] dark:focus:border-[#D1AC66] focus:bg-white dark:focus:bg-[#09101E] transition-colors"
            >
              <option value="">Selecionar reserva...</option>
              {reservations.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.code} · {r.guest_name} (Q.{r.room_number})
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] p-3.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] dark:shadow-none transition-colors hover:border-slate-300/90 dark:hover:border-white/[0.14]">
            <div className="flex items-center gap-2 mb-2">
              <span className="w-6 h-6 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <User className="w-3.5 h-3.5" />
              </span>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Importar de Hóspede
              </label>
            </div>
            <select
              defaultValue=""
              onChange={(e) => {
                if (e.target.value) handleAutoFillGuest(e.target.value);
                e.target.value = '';
              }}
              className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/80 dark:bg-[#070D19] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#B3883F] dark:focus:border-[#D1AC66] focus:bg-white dark:focus:bg-[#09101E] transition-colors"
            >
              <option value="">Selecionar hóspede...</option>
              {guests.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.full_name} ({g.doc_type}: {g.doc_number})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* =====================================================================
          REGISTRATION SHEET — FULL-WIDTH ON SCREEN, EXACT A4 ON PRINT
          ===================================================================== */}
      <div className="pb-4 print-reset">
        <div
          id="pedras-negras-print-sheet"
          style={{ fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif" }}
          className="w-full min-h-[calc(100vh-14rem)] bg-white text-[#1f2328] rounded-2xl shadow-[0_8px_30px_rgba(15,23,42,0.06)] dark:shadow-[0_12px_40px_rgba(0,0,0,0.45)] border border-slate-200/90 dark:border-white/10 relative flex flex-col justify-between box-border overflow-hidden"
        >
          {/* Main Sheet Body */}
          <div className="px-5 sm:px-8 pt-6 pb-4 print:px-[11mm] print:pt-[6mm] print:pb-[3mm] flex-1 flex flex-col">
            {/* 1. Centered Top Logo */}
            <div className="mb-1.5 flex justify-center">
              {hotelLogo ? (
                <img
                  src={hotelLogo}
                  alt={hotelName}
                  className="max-h-[76px] w-auto object-contain rounded"
                />
              ) : (
                <div className="flex flex-col items-center text-center py-1">
                  <div className="flex items-center gap-2 text-[9px] font-semibold tracking-[0.25em] uppercase text-[#4b4f56]">
                    <span className="w-8 h-px bg-[#4b4f56]" />
                    <span>HOTEL</span>
                    <span className="w-8 h-px bg-[#4b4f56]" />
                  </div>
                  <p
                    className="text-lg font-bold tracking-wider uppercase text-[#1f2328] mt-0.5"
                    style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                  >
                    {hotelName}
                  </p>
                  <span className="text-[9px] tracking-[0.3em] text-[#7a7e85]">★ ★ ★</span>
                </div>
              )}
            </div>

            {/* 2. Two-Column Header Box */}
            <div className="border border-[#3f4349] grid grid-cols-[53%_47%] mb-3 print:mb-[7px]">
              <div className="px-4 py-2.5 print:px-2.5 print:py-1.5 flex flex-col justify-center">
                <p className="text-sm print:text-[11.5px] font-bold text-[#1f2328] leading-snug">{hotelName}</p>
                <p className="text-xs print:text-[8.6px] text-[#2d3136] leading-snug mt-0.5">
                  NIF: {hotelNif} | Tel: {hotelPhone}
                </p>
                <p className="text-xs print:text-[8.6px] text-[#2d3136] leading-snug">
                  Endereço: {hotelAddress}
                </p>
              </div>

              <div className="border-l border-[#3f4349] px-4 py-2.5 print:px-2.5 print:py-1.5 flex flex-col items-center justify-center text-center">
                <p className="text-sm print:text-[11px] font-bold tracking-wide text-[#1f2328] uppercase leading-tight">
                  FICHA DE REGISTO DE HÓSPEDE
                </p>
                <p className="text-xs print:text-[8.8px] italic text-[#3f4349] uppercase tracking-wide leading-tight mt-0.5">
                  GUEST REGISTRATION CARD
                </p>
                <div className="flex items-center justify-center gap-1.5 mt-1.5 print:mt-1 w-full max-w-[280px] print:max-w-[235px]">
                  <span className="text-xs print:text-[8.6px] font-semibold text-[#1f2328] whitespace-nowrap">
                    Registo Nº / <span className="italic font-normal">Reg. No.:</span>
                  </span>
                  <input
                    type="text"
                    value={form.reg_number}
                    onChange={(e) => setForm({ ...form, reg_number: e.target.value })}
                    placeholder="Auto (REG-...)"
                    className="flex-1 min-w-0 bg-transparent border-b border-[#3f4349] text-xs print:text-[9px] font-semibold text-[#111827] text-center focus:outline-none px-1 py-0"
                  />
                </div>
              </div>
            </div>

            {/* 3. SECTION 1 — DADOS PESSOAIS DO HÓSPEDE */}
            <div className="mb-2.5 print:mb-[6px]">
              <div className="bg-[#54585e] text-white px-3 py-1 print:px-2 print:py-[2.5px] text-xs print:text-[9.2px] font-bold tracking-wide">
                1. DADOS PESSOAIS DO HÓSPEDE <span className="italic font-normal text-[#e5e7eb]">/ GUEST PERSONAL DETAILS</span>
              </div>
              <div className="border-x border-b border-[#3f4349]">
                {/* Row 1 */}
                <div className="grid grid-cols-[68%_32%] border-b border-[#3f4349]">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nome Completo <span className="italic font-normal text-[#4b5563]">/ Full Name</span>
                    </p>
                    <input
                      type="text"
                      value={form.full_name}
                      onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Data de Nascimento <span className="italic font-normal text-[#4b5563]">/ Date of Birth</span>
                    </p>
                    <input
                      type="text"
                      value={form.birth_date}
                      onChange={(e) => setForm({ ...form, birth_date: e.target.value })}
                      placeholder="____ / ____ / ____"
                      className={paperInputClass}
                    />
                  </div>
                </div>

                {/* Row 2 */}
                <div className="grid grid-cols-[38%_22%_40%] border-b border-[#3f4349]">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nacionalidade <span className="italic font-normal text-[#4b5563]">/ Nationality</span>
                    </p>
                    <input
                      type="text"
                      value={form.nationality}
                      onChange={(e) => setForm({ ...form, nationality: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Sexo <span className="italic font-normal text-[#4b5563]">/ Gender</span>
                    </p>
                    <div className="flex items-center gap-3">
                      <FormCheckbox
                        checked={form.gender === 'M'}
                        label="M"
                        onClick={() => setForm({ ...form, gender: form.gender === 'M' ? '' : 'M' })}
                      />
                      <FormCheckbox
                        checked={form.gender === 'F'}
                        label="F"
                        onClick={() => setForm({ ...form, gender: form.gender === 'F' ? '' : 'F' })}
                      />
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Profissão <span className="italic font-normal text-[#4b5563]">/ Occupation</span>
                    </p>
                    <input
                      type="text"
                      value={form.occupation}
                      onChange={(e) => setForm({ ...form, occupation: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                </div>

                {/* Row 3 */}
                <div className="grid grid-cols-[37%_37%_26%] border-b border-[#3f4349]">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Tipo de Documento <span className="italic font-normal text-[#4b5563]">/ ID Type</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5 print:gap-2">
                      <FormCheckbox
                        checked={form.doc_type === 'B.I.'}
                        label="B.I."
                        onClick={() => setForm({ ...form, doc_type: form.doc_type === 'B.I.' ? '' : 'B.I.' })}
                      />
                      <FormCheckbox
                        checked={form.doc_type === 'Passaporte'}
                        label="Passaporte"
                        onClick={() =>
                          setForm({ ...form, doc_type: form.doc_type === 'Passaporte' ? '' : 'Passaporte' })
                        }
                      />
                      <FormCheckbox
                        checked={form.doc_type === 'C. Residente'}
                        label="C. Residente"
                        onClick={() =>
                          setForm({ ...form, doc_type: form.doc_type === 'C. Residente' ? '' : 'C. Residente' })
                        }
                      />
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nº do Documento <span className="italic font-normal text-[#4b5563]">/ ID / Passport No.</span>
                    </p>
                    <input
                      type="text"
                      value={form.doc_number}
                      onChange={(e) => setForm({ ...form, doc_number: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Data de Validade <span className="italic font-normal text-[#4b5563]">/ Expiry Date</span>
                    </p>
                    <input
                      type="text"
                      value={form.doc_expiry_date}
                      onChange={(e) => setForm({ ...form, doc_expiry_date: e.target.value })}
                      placeholder="____ / ____ / ____"
                      className={paperInputClass}
                    />
                  </div>
                </div>

                {/* Row 4 */}
                <div className="grid grid-cols-[35%_32%_33%] border-b border-[#3f4349]">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nº de Visto (Estrangeiros) <span className="italic font-normal text-[#4b5563]">/ Visa No.</span>
                    </p>
                    <input
                      type="text"
                      value={form.visa_number}
                      onChange={(e) => setForm({ ...form, visa_number: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Data Entrada no País <span className="italic font-normal text-[#4b5563]">/ Entry Date</span>
                    </p>
                    <input
                      type="text"
                      value={form.country_entry_date}
                      onChange={(e) => setForm({ ...form, country_entry_date: e.target.value })}
                      placeholder="____ / ____ / ____"
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Cidade / País de Residência <span className="italic font-normal text-[#4b5563]">/ City / Country</span>
                    </p>
                    <input
                      type="text"
                      value={form.residence_city_country}
                      onChange={(e) => setForm({ ...form, residence_city_country: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                </div>

                {/* Row 5 */}
                <div className="grid grid-cols-[45%_55%]">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Telefone / WhatsApp <span className="italic font-normal text-[#4b5563]">/ Phone Number</span>
                    </p>
                    <input
                      type="text"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Correio Eletrónico <span className="italic font-normal text-[#4b5563]">/ E-mail Address</span>
                    </p>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 4. SECTION 2 — INSTITUIÇÃO / EMPRESA */}
            <div className="mb-2.5 print:mb-[6px]">
              <div className="bg-[#54585e] text-white px-3 py-1 print:px-2 print:py-[2.5px] text-xs print:text-[9.2px] font-bold tracking-wide">
                2. INSTITUIÇÃO / EMPRESA (FATURAÇÃO CORPORATIVA){' '}
                <span className="italic font-normal text-[#e5e7eb]">/ INSTITUTION / COMPANY DETAILS</span>
              </div>
              <div className="border-x border-b border-[#3f4349] grid grid-cols-[68%_32%]">
                <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                  <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                    Nome da Instituição / Empresa{' '}
                    <span className="italic font-normal text-[#4b5563]">/ Institution / Company Name</span>
                  </p>
                  <input
                    type="text"
                    value={form.company_name}
                    onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                    className={paperInputClass}
                  />
                </div>
                <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                  <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                    NIF da Empresa <span className="italic font-normal text-[#4b5563]">/ Company Tax ID</span>
                  </p>
                  <input
                    type="text"
                    value={form.company_nif}
                    onChange={(e) => setForm({ ...form, company_nif: e.target.value })}
                    className={paperInputClass}
                  />
                </div>
              </div>
            </div>

            {/* 5. SECTION 3 — DADOS DA ESTADIA */}
            <div className="mb-2.5 print:mb-[6px] relative">
              <div className="bg-[#54585e] text-white px-3 py-1 print:px-2 print:py-[2.5px] text-xs print:text-[9.2px] font-bold tracking-wide">
                3. DADOS DA ESTADIA <span className="italic font-normal text-[#e5e7eb]">/ STAY DETAILS</span>
              </div>
              <div className="border-x border-b border-[#3f4349] relative overflow-hidden">
                {/* Subtle watermark behind Section 3 matching original */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none select-none absolute inset-0 flex flex-col items-center justify-center opacity-[0.055] text-[#1f2328]"
                  style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                >
                  <span className="text-[28px] font-bold tracking-[0.22em] uppercase leading-none text-center px-4">
                    {hotelName}
                  </span>
                  <span className="text-[11px] tracking-[0.38em] uppercase mt-1">
                    REGISTO DE HÓSPEDE
                  </span>
                </div>

                {/* Row 1 */}
                <div className="grid grid-cols-[24%_42%_34%] border-b border-[#3f4349] relative z-10">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nº de Quarto <span className="italic font-normal text-[#4b5563]">/ Room No.</span>
                    </p>
                    <input
                      type="text"
                      value={form.room_number}
                      onChange={(e) => setForm({ ...form, room_number: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Tipo de Quarto <span className="italic font-normal text-[#4b5563]">/ Room Type</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {(['Single', 'Vip', 'Casal', 'W'] as const).map((rt) => (
                        <FormCheckbox
                          key={rt}
                          checked={form.room_type === rt}
                          label={rt}
                          onClick={() => setForm({ ...form, room_type: form.room_type === rt ? '' : rt })}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Nº de Hóspedes <span className="italic font-normal text-[#4b5563]">/ No. of Guests</span>
                    </p>
                    <div className="flex items-center gap-2 text-xs print:text-[8.8px] text-[#1f2328]">
                      <span className="inline-flex items-center gap-1">
                        <span>Adultos:</span>
                        <input
                          type="text"
                          value={form.adults}
                          onChange={(e) => setForm({ ...form, adults: e.target.value })}
                          className="w-8 print:w-7 bg-transparent border-b border-[#6b7280] text-center text-[13px] print:text-[9.5px] focus:outline-none"
                        />
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span>Crianças:</span>
                        <input
                          type="text"
                          value={form.children}
                          onChange={(e) => setForm({ ...form, children: e.target.value })}
                          className="w-8 print:w-7 bg-transparent border-b border-[#6b7280] text-center text-[13px] print:text-[9.5px] focus:outline-none"
                        />
                      </span>
                    </div>
                  </div>
                </div>

                {/* Row 2 */}
                <div className="grid grid-cols-[34%_34%_13%_19%] border-b border-[#3f4349] relative z-10">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Entrada (Data / Hora) <span className="italic font-normal text-[#4b5563]">/ Check-in</span>
                    </p>
                    <input
                      type="text"
                      value={form.checkin_datetime}
                      onChange={(e) => setForm({ ...form, checkin_datetime: e.target.value })}
                      placeholder="____/____/____   ____:____"
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Saída Prevista (Data / Hora) <span className="italic font-normal text-[#4b5563]">/ Check-out</span>
                    </p>
                    <input
                      type="text"
                      value={form.checkout_datetime}
                      onChange={(e) => setForm({ ...form, checkout_datetime: e.target.value })}
                      placeholder="____/____/____   ____:____"
                      className={paperInputClass}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Nº Noites <span className="italic font-normal text-[#4b5563]">/ Nights</span>
                    </p>
                    <input
                      type="text"
                      value={form.nights}
                      onChange={(e) => setForm({ ...form, nights: e.target.value })}
                      className={`${paperInputClass} text-center`}
                    />
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Matrícula Viatura
                    </p>
                    <p className="text-[9.5px] print:text-[7.2px] italic text-[#4b5563] -mt-0.5 mb-0.5">Vehicle Plate</p>
                    <input
                      type="text"
                      value={form.vehicle_plate}
                      onChange={(e) => setForm({ ...form, vehicle_plate: e.target.value })}
                      className={paperInputClass}
                    />
                  </div>
                </div>

                {/* Row 3 */}
                <div className="grid grid-cols-[41%_22%_37%] relative z-10">
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Motivo da Viagem <span className="italic font-normal text-[#4b5563]">/ Purpose of Visit</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5 print:gap-2">
                      {(['Lazer', 'Negócios', 'Evento', 'Outro'] as const).map((pv) => (
                        <FormCheckbox
                          key={pv}
                          checked={form.purpose_of_visit === pv}
                          label={pv}
                          onClick={() =>
                            setForm({ ...form, purpose_of_visit: form.purpose_of_visit === pv ? '' : pv })
                          }
                        />
                      ))}
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px] border-r border-[#3f4349]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-0.5">
                      Tarifa Diária <span className="italic font-normal text-[#4b5563]">/ Daily Rate</span>
                    </p>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={form.daily_rate}
                        onChange={(e) => setForm({ ...form, daily_rate: e.target.value })}
                        className="flex-1 min-w-0 bg-transparent border-b border-[#6b7280] text-[13px] print:text-[9.5px] text-right px-1 focus:outline-none"
                      />
                      <span className="text-[11px] print:text-[8.5px] font-semibold text-[#1f2328] whitespace-nowrap">Kz / USD</span>
                    </div>
                  </div>
                  <div className="px-3 py-1.5 print:px-2 print:py-[3.5px]">
                    <p className="text-[11px] print:text-[8.2px] font-semibold text-[#1f2328] mb-1">
                      Forma de Pagamento <span className="italic font-normal text-[#4b5563]">/ Payment Method</span>
                    </p>
                    <div className="flex flex-wrap items-center gap-2 print:gap-1.5">
                      {(['TPA', 'Dinheiro', 'Transf.', 'Empres'] as const).map((pm) => (
                        <FormCheckbox
                          key={pm}
                          checked={form.payment_method === pm}
                          label={pm}
                          onClick={() => setForm({ ...form, payment_method: form.payment_method === pm ? '' : pm })}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 6. SECTION 4 — TERMOS, REGULAMENTO E ASSINATURAS */}
            <div className="mb-2.5 print:mb-[6px]">
              <div className="bg-[#54585e] text-white px-3 py-1 print:px-2 print:py-[2.5px] text-xs print:text-[9.2px] font-bold tracking-wide">
                4. TERMOS, REGULAMENTO E ASSINATURAS{' '}
                <span className="italic font-normal text-[#e5e7eb]">/ TERMS &amp; SIGNATURES</span>
              </div>
              <div className="border-x border-b border-[#3f4349]">
                {/* Terms & Regulation text */}
                <div className="px-3.5 py-2.5 print:px-2.5 print:py-1.5 border-b border-[#3f4349] text-[11px] print:text-[7.5px] leading-relaxed print:leading-[1.32] text-[#1f2328] space-y-1.5 print:space-y-1">
                  <p>
                    OBS: O hóspede responsabilizar-se-á por qualquer extravio ou dano causado ao mobiliário e equipamentos do
                    quarto. O pequeno-almoço é servido no restaurante das 07h30 às 09h30. Não efetuamos reembolso de
                    valores.
                  </p>
                  <p>
                    ATENÇÃO: O cliente deve conferir atentamente todos os dados, serviços, quantidades, cálculos, valores
                    e condições constantes neste documento antes de assinar ou efetuar qualquer pagamento. A assinatura e
                    o pagamento confirmam a conferência e a aceitação das informações e dos valores apresentados.
                  </p>
                  <div className="italic text-[#4b5563] text-[10.5px] print:text-[7.2px] leading-relaxed print:leading-[1.28] pt-0.5 space-y-0.5">
                    <p>NOTE: The guest shall be held responsible for any loss or damage caused to the room furniture and equipment.</p>
                    <p>Breakfast is served in the restaurant from 7:30 AM to 9:30 AM.</p>
                    <p>No refunds are issued.</p>
                    <p>
                      ATTENTION: The customer must carefully verify all details, services, quantities, calculations,
                      amounts, and terms stated in this document before signing or making any payment. Signing and making
                      payment confirm the review and acceptance of the information and amounts presented.
                    </p>
                  </div>
                </div>

                {/* Signatures row */}
                <div className="grid grid-cols-2">
                  {/* Guest Signature */}
                  <div
                    onClick={() => setSigTarget('guest')}
                    className="px-4 pt-2 pb-2.5 print:pt-1 print:pb-1.5 border-r border-[#3f4349] flex flex-col items-center justify-end cursor-pointer hover:bg-slate-50/70 transition-colors"
                    title="Clique para assinar digitalmente (Hóspede)"
                  >
                    <div className="w-full h-14 print:h-[38px] flex items-center justify-center">
                      {form.guest_signature_data ? (
                        <img
                          src={form.guest_signature_data}
                          alt="Assinatura do Hóspede"
                          className="max-h-12 print:max-h-[36px] object-contain"
                        />
                      ) : (
                        <span className="text-xs print:text-[8px] text-slate-400 italic no-print">
                          Clique aqui para assinatura digital
                        </span>
                      )}
                    </div>
                    <div className="w-[82%] border-t border-[#3f4349] pt-1 print:pt-0.5 text-center">
                      <p className="text-xs print:text-[8.4px] font-semibold text-[#1f2328]">
                        Assinatura do Hóspede <span className="italic font-normal text-[#4b5563]">/ Guest Signature</span>
                      </p>
                    </div>
                  </div>

                  {/* Receptionist Signature */}
                  <div
                    onClick={() => setSigTarget('receptionist')}
                    className="px-4 pt-2 pb-2.5 print:pt-1 print:pb-1.5 flex flex-col items-center justify-end cursor-pointer hover:bg-slate-50/70 transition-colors"
                    title="Clique para assinar digitalmente (Rececionista)"
                  >
                    <div className="w-full h-14 print:h-[38px] flex items-center justify-center">
                      {form.receptionist_signature_data ? (
                        <img
                          src={form.receptionist_signature_data}
                          alt="Assinatura do Rececionista"
                          className="max-h-12 print:max-h-[36px] object-contain"
                        />
                      ) : form.receptionist_name ? (
                        <span
                          className="text-sm print:text-[11px] italic text-[#1f2328]/80"
                          style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
                        >
                          {form.receptionist_name}
                        </span>
                      ) : (
                        <span className="text-xs print:text-[8px] text-slate-400 italic no-print">
                          Clique aqui para assinar
                        </span>
                      )}
                    </div>
                    <div className="w-[82%] border-t border-[#3f4349] pt-1 print:pt-0.5 text-center">
                      <p className="text-xs print:text-[8.4px] font-semibold text-[#1f2328]">
                        Rececionista Responsável <span className="italic font-normal text-[#4b5563]">/ Receptionist</span>
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 7. SECTION 5 — USO EXCLUSIVO DA RECEÇÃO */}
            <div>
              <div className="bg-[#54585e] text-white px-3 py-1 print:px-2 print:py-[2.5px] text-xs print:text-[9.2px] font-bold tracking-wide">
                5. USO EXCLUSIVO DA RECEÇÃO (CHECK-OUT &amp; CONTROLO){' '}
                <span className="italic font-normal text-[#e5e7eb]">/ FOR RECEPTION USE ONLY</span>
              </div>
              <div className="border-x border-b border-[#3f4349] grid grid-cols-3">
                <div className="px-3 py-2 print:px-2 print:py-1 border-r border-[#3f4349]">
                  <p className="text-[11px] print:text-[8.1px] font-semibold text-[#1f2328] mb-1">
                    Chave / Cartão Entregue <span className="italic font-normal text-[#4b5563]">/ Key Delivered</span>
                  </p>
                  <div className="flex items-center gap-2.5 print:gap-2 text-xs print:text-[8.5px]">
                    <FormCheckbox
                      checked={form.key_delivered}
                      label="Sim / Yes"
                      onClick={() => setForm({ ...form, key_delivered: !form.key_delivered })}
                    />
                    <span className="inline-flex items-center gap-1">
                      <span>Nº Chaves:</span>
                      <input
                        type="text"
                        value={form.key_count}
                        onChange={(e) => setForm({ ...form, key_count: e.target.value })}
                        className="w-10 print:w-9 bg-transparent border-b border-[#6b7280] text-center text-xs print:text-[9px] focus:outline-none"
                      />
                    </span>
                  </div>
                </div>

                <div className="px-3 py-2 print:px-2 print:py-1 border-r border-[#3f4349]">
                  <p className="text-[11px] print:text-[8.1px] font-semibold text-[#1f2328] mb-1">
                    Cópia Doc. Anexada <span className="italic font-normal text-[#4b5563]">/ ID Copy Attached</span>
                  </p>
                  <div className="flex items-center gap-3">
                    <FormCheckbox
                      checked={form.id_copy_attached === true}
                      label="Sim / Yes"
                      onClick={() =>
                        setForm({ ...form, id_copy_attached: form.id_copy_attached === true ? null : true })
                      }
                    />
                    <FormCheckbox
                      checked={form.id_copy_attached === false}
                      label="Não / No"
                      onClick={() =>
                        setForm({ ...form, id_copy_attached: form.id_copy_attached === false ? null : false })
                      }
                    />
                  </div>
                </div>

                <div className="px-3 py-2 print:px-2 print:py-1">
                  <p className="text-[11px] print:text-[8.1px] font-semibold text-[#1f2328] mb-1">
                    Chave Devolvida no Check-out <span className="italic font-normal text-[#4b5563]">/ Key Returned</span>
                  </p>
                  <div className="flex items-center gap-2.5 print:gap-2 text-xs print:text-[8.5px]">
                    <FormCheckbox
                      checked={form.key_returned}
                      label="Sim / Yes"
                      onClick={() => setForm({ ...form, key_returned: !form.key_returned })}
                    />
                    <span className="inline-flex items-center gap-1 flex-1 min-w-0">
                      <span>Visto:</span>
                      <input
                        type="text"
                        value={form.checkout_verified_by}
                        onChange={(e) => setForm({ ...form, checkout_verified_by: e.target.value })}
                        className="flex-1 min-w-0 bg-transparent border-b border-[#6b7280] text-xs print:text-[9px] px-0.5 focus:outline-none"
                      />
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* 8. Location & Date Line */}
            <div
              className="mt-4 mb-2 print:mt-3 print:mb-1.5 flex items-center justify-center gap-1.5 print:gap-1 text-xs print:text-[9.5px] text-[#1f2328]"
              style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
            >
              <span>{hotelName}, aos</span>
              <input
                type="text"
                value={form.signed_day}
                onChange={(e) => setForm({ ...form, signed_day: e.target.value })}
                className="w-10 print:w-8 bg-transparent border-b border-[#3f4349] text-center text-xs print:text-[9.5px] focus:outline-none"
              />
              <span>/</span>
              <input
                type="text"
                value={form.signed_month}
                onChange={(e) => setForm({ ...form, signed_month: e.target.value })}
                className="w-32 print:w-28 bg-transparent border-b border-[#3f4349] text-center text-xs print:text-[9.5px] focus:outline-none"
              />
              <span>/</span>
              <input
                type="text"
                value={form.signed_year}
                onChange={(e) => setForm({ ...form, signed_year: e.target.value })}
                className="w-14 print:w-12 bg-transparent border-b border-[#3f4349] text-center text-xs print:text-[9.5px] focus:outline-none"
              />
              <span>.</span>
            </div>
          </div>

          {/* 9. Two-Tone Angled Official Footer */}
          <div className="relative h-[16mm] w-full overflow-hidden flex items-stretch shrink-0">
            {/* Left Beige/Light Block */}
            <div
              className="bg-[#e3e2dd] text-[#1f2328] flex items-center gap-4 pl-6 pr-10 relative z-10"
              style={{
                width: '54%',
                clipPath: 'polygon(0 0, 100% 0, 91% 100%, 0 100%)',
              }}
            >
              <div className="space-y-0.5 text-[8.3px] font-medium">
                <div className="flex items-center gap-1.5">
                  <Phone className="w-3 h-3 text-[#3f4349] shrink-0" />
                  <span>{hotelPhone}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Mail className="w-3 h-3 text-[#3f4349] shrink-0" />
                  <span>{hotelEmail}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[8.3px] font-medium">
                <Home className="w-3.5 h-3.5 text-[#3f4349] shrink-0" />
                <div className="leading-tight">
                  <p className="line-clamp-2">{hotelAddress}</p>
                </div>
              </div>
            </div>

            {/* Right Charcoal Dark Block */}
            <div
              className="bg-[#484c52] text-white flex items-center justify-end gap-4 pr-6 pl-10 -ml-[6%] flex-1"
              style={{
                clipPath: 'polygon(8% 0, 100% 0, 100% 100%, 0 100%)',
              }}
            >
              <span className="text-[9.5px] tracking-wide">NIF: {hotelNif}</span>
              <span className="h-4 w-px bg-white/60" />
              <span
                className="text-[10.5px] font-semibold tracking-wider uppercase"
                style={{ fontFamily: "Georgia, 'Times New Roman', serif" }}
              >
                {hotelName}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* External Uploaded Documents Panel (never printed) */}
      {form.attached_documents.length > 0 && (
        <div className="rounded-2xl bg-white dark:bg-[#0C1424] border border-slate-200/80 dark:border-white/[0.08] shadow-[0_2px_12px_rgba(15,23,42,0.04)] dark:shadow-none p-4 sm:p-5 space-y-3 no-print">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#B3883F]" />
              Documentos Anexados ({form.attached_documents.length})
            </h3>
            <span className="text-xs text-slate-400">
              Anexos digitais vinculados à ficha
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {form.attached_documents.map((docItem) => (
              <div
                key={docItem.id}
                className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200/80 dark:border-white/[0.08] bg-slate-50/70 dark:bg-[#070D19] hover:border-slate-300 dark:hover:border-white/[0.14] transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-900 dark:text-white truncate">{docItem.name}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5">{docItem.mime_type}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {isManagedStorageRef(docItem.data_url) ? (
                    <button
                      type="button"
                      onClick={() => void openStorageDocument(docItem.data_url, docItem.name)}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0C1424] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
                      title="Transferir documento"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    <a
                      href={sanitizeDocumentUrl(docItem.data_url)}
                      download={docItem.name}
                      className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0C1424] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors"
                      title="Transferir documento"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => removeDocument(docItem.id)}
                    className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0C1424] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                    title="Remover anexo"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Digital Signature Canvas Modal */}
      <SignaturePadModal
        open={sigTarget !== null}
        title={
          sigTarget === 'guest'
            ? 'Assinatura Digital do Hóspede'
            : 'Assinatura Digital do Rececionista Responsável'
        }
        initialData={sigTarget === 'guest' ? form.guest_signature_data : form.receptionist_signature_data}
        onClose={() => setSigTarget(null)}
        onSave={(dataUrl) => {
          if (sigTarget === 'guest') {
            setForm((prev) => ({ ...prev, guest_signature_data: dataUrl }));
          } else if (sigTarget === 'receptionist') {
            setForm((prev) => ({ ...prev, receptionist_signature_data: dataUrl }));
          }
        }}
      />

      <ConfirmDialog
        open={deleteConfirm}
        title="Eliminar Ficha de Registo"
        message={`Deseja eliminar definitivamente a ficha ${form.reg_number} de ${form.full_name || 'hóspede'}?`}
        confirmLabel="Eliminar"
        onCancel={() => setDeleteConfirm(false)}
        onConfirm={handleDelete}
        loading={saving}
      />
    </div>
  );
};
