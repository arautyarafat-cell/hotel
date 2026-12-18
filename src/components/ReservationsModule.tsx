import React, { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  DoorOpen,
  Eye,
  Globe,
  History,
  List,
  Mail,
  MailCheck,
  Pencil,
  Plus,
  Search,
  UserCheck,
  UserX,
  XCircle,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { diffDays, formatCurrency, formatDatePT, formatDateTimePT, todayLuandaISO } from '../lib/format';
import type {
  Guest,
  HotelSettings,
  Reservation,
  ReservationChannel,
  ReservationHistoryEntry,
  ReservationNotificationLog,
  Room,
  RoomCategory,
} from '../types/hms';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { DataTable, type Column } from './ui/DataTable';
import { Modal } from './ui/Modal';

interface ReservationsModuleProps {
  settings: HotelSettings;
  canCreate: boolean;
  canEdit: boolean;
  initialReservationId?: number | null;
  onOpenGuest?: (guestId: number) => void;
  onStartCheckIn?: (reservationId: number) => void;
  onOpenRegistrationCard?: (opts: { cardId?: number; stayId?: number; guestId?: number; reservationId?: number }) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

const STATUS_TONE: Record<string, { dot: string; text: string }> = {
  Pendente: { dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
  Confirmada: { dot: 'bg-sky-500', text: 'text-sky-700 dark:text-sky-400' },
  Recusada: { dot: 'bg-rose-600', text: 'text-rose-700 dark:text-rose-400' },
  'Em hospedagem': { dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
  Concluída: { dot: 'bg-slate-400', text: 'text-slate-500 dark:text-slate-400' },
  'No-show': { dot: 'bg-orange-500', text: 'text-orange-700 dark:text-orange-400' },
  Cancelada: { dot: 'bg-red-500', text: 'text-red-600 dark:text-red-400' },
};

function isOnlineReservation(r: Reservation): boolean {
  return r.channel === 'Online' || r.booking_source === 'Site Público';
}

function addDaysISO(iso: string, offset: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

export const ReservationsModule: React.FC<ReservationsModuleProps> = ({
  settings,
  canCreate,
  canEdit,
  initialReservationId,
  onOpenGuest,
  onStartCheckIn,
  onOpenRegistrationCard,
  onNotify,
}) => {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [categories, setCategories] = useState<RoomCategory[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [, setLoading] = useState(true);

  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [calScale, setCalScale] = useState<'day' | 'week' | 'month'>('week');
  const [calAnchor, setCalAnchor] = useState<string>(todayLuandaISO());
  const [statusFilter, setStatusFilter] = useState<string>('Todas');
  const [sourceFilter, setSourceFilter] = useState<'Todas' | 'Online' | 'Interna'>('Todas');
  const [checkInFilter, setCheckInFilter] = useState<string>('');
  const [checkOutFilter, setCheckOutFilter] = useState<string>('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Reservation | null>(null);
  const [detailTarget, setDetailTarget] = useState<Reservation | null>(null);
  const [detailHistory, setDetailHistory] = useState<ReservationHistoryEntry[]>([]);
  const [detailNotifications, setDetailNotifications] = useState<ReservationNotificationLog[]>([]);
  const [availableRooms, setAvailableRooms] = useState<Room[]>([]);
  const [checkingAvail, setCheckingAvail] = useState(false);

  const [form, setForm] = useState({
    guest_id: 0,
    additional_guest_ids: [] as number[],
    category_id: 0,
    room_id: 0,
    channel: 'Presencial' as ReservationChannel,
    status: 'Confirmada' as 'Pendente' | 'Confirmada',
    check_in_date: todayLuandaISO(),
    check_out_date: addDaysISO(todayLuandaISO(), 2),
    adults: 1,
    children: 0,
    nightly_rate: 65000,
    discount_amount: 0,
    deposit_paid: 0,
    payment_method: 'Multicaixa',
    notes: '',
  });
  const [extraGuestSelect, setExtraGuestSelect] = useState<number>(0);

  const [quickGuestOpen, setQuickGuestOpen] = useState(false);
  const [quickGuest, setQuickGuest] = useState({ full_name: '', doc_type: 'BI', doc_number: '', phone: '', email: '' });

  const [cancelTarget, setCancelTarget] = useState<Reservation | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [rejectTarget, setRejectTarget] = useState<Reservation | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [resvRes, rmRes, catRes, gRes] = await Promise.all([
        apiFetch<{ reservations: Reservation[] }>('/api/reservations'),
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
        apiFetch<{ categories: RoomCategory[] }>('/api/room-categories'),
        apiFetch<{ guests: Guest[] }>('/api/guests'),
      ]);
      setReservations(resvRes.reservations);
      setRooms(rmRes.rooms);
      setCategories(catRes.categories);
      setGuests(gRes.guests);
      return resvRes.reservations;
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar reservas.');
      return [];
    } finally {
      setLoading(false);
    }
  };

  const openDetailModal = async (r: Reservation) => {
    setDetailTarget(r);
    setDetailHistory([]);
    setDetailNotifications([]);
    try {
      const res = await apiFetch<{
        history: ReservationHistoryEntry[];
        notifications: ReservationNotificationLog[];
      }>(`/api/reservations/${r.id}/history`);
      setDetailHistory(res.history || []);
      setDetailNotifications(res.notifications || []);
    } catch {
      // Ignore history fetch errors
    }
  };

  useEffect(() => {
    (async () => {
      const list = await load();
      if (initialReservationId) {
        const match = list.find((r) => r.id === initialReservationId);
        if (match) void openDetailModal(match);
      }
    })();
  }, [initialReservationId]);

  const searchAvailability = async (
    checkIn: string,
    checkOut: string,
    catId: number,
    selectedRoomId = form.room_id,
    editingTarget: Reservation | null = editing,
  ) => {
    if (!checkIn || !checkOut || checkOut <= checkIn) return;
    setCheckingAvail(true);
    try {
      const params = new URLSearchParams({ checkIn, checkOut });
      if (catId > 0) params.set('categoryId', String(catId));
      const res = await apiFetch<{ rooms: Room[] }>(`/api/rooms/available?${params.toString()}`);
      let list = res.rooms;
      if (editingTarget) {
        const currentRoom = rooms.find((r) => r.id === editingTarget.room_id);
        if (currentRoom && !list.some((r) => r.id === currentRoom.id)) {
          list = [currentRoom, ...list];
        }
      }
      setAvailableRooms(list);
      if (list.length > 0 && !list.some((r) => r.id === selectedRoomId)) {
        setForm((f) => ({ ...f, room_id: list[0].id, nightly_rate: list[0].price_per_night }));
      }
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao pesquisar disponibilidade.');
    } finally {
      setCheckingAvail(false);
    }
  };

  const openCreate = () => {
    const ci = todayLuandaISO();
    const co = addDaysISO(ci, 2);
    setEditing(null);
    setExtraGuestSelect(0);
    setForm({
      guest_id: guests[0]?.id || 0,
      additional_guest_ids: [],
      category_id: 0,
      room_id: 0,
      channel: 'Presencial',
      status: 'Confirmada',
      check_in_date: ci,
      check_out_date: co,
      adults: 1,
      children: 0,
      nightly_rate: 65000,
      discount_amount: 0,
      deposit_paid: 0,
      payment_method: settings.payment_methods[0] || 'Multicaixa',
      notes: '',
    });
    setModalOpen(true);
    searchAvailability(ci, co, 0, 0, null);
  };

  const openEdit = (r: Reservation) => {
    setEditing(r);
    setExtraGuestSelect(0);
    const linkedExtras = (r.linked_guests || []).filter((lg) => !lg.is_primary).map((lg) => lg.id);
    setForm({
      guest_id: r.guest_id || 0,
      additional_guest_ids: linkedExtras,
      category_id: 0,
      room_id: r.room_id,
      channel: r.channel,
      status: r.status === 'Pendente' ? 'Pendente' : 'Confirmada',
      check_in_date: r.check_in_date,
      check_out_date: r.check_out_date,
      adults: r.adults,
      children: r.children,
      nightly_rate: r.nightly_rate,
      discount_amount: r.discount_amount,
      deposit_paid: r.deposit_paid,
      payment_method: 'Multicaixa',
      notes: r.notes || '',
    });
    setModalOpen(true);
    searchAvailability(r.check_in_date, r.check_out_date, 0, r.room_id, r);
  };

  const handleQuickGuest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickGuest.full_name.trim() || !quickGuest.doc_number.trim() || !quickGuest.phone.trim()) {
      onNotify('error', 'Preencha o nome completo, documento e telefone do hóspede.');
      return;
    }
    try {
      const lookup = await apiFetch<{ guest: Guest | null }>(
        `/api/guests/lookup?doc_number=${encodeURIComponent(quickGuest.doc_number.trim())}`,
      );
      if (lookup.guest) {
        setForm((f) => ({ ...f, guest_id: lookup.guest!.id }));
        setQuickGuestOpen(false);
        setQuickGuest({ full_name: '', doc_type: 'BI', doc_number: '', phone: '', email: '' });
        onNotify('success', `Hóspede já cadastrado (${lookup.guest.full_name}) selecionado automaticamente.`);
        return;
      }

      const res = await apiFetch<{ id: number }>('/api/guests', {
        method: 'POST',
        body: JSON.stringify(quickGuest),
      });
      const gRes = await apiFetch<{ guests: Guest[] }>('/api/guests');
      setGuests(gRes.guests);
      setForm((f) => ({ ...f, guest_id: res.id }));
      setQuickGuestOpen(false);
      setQuickGuest({ full_name: '', doc_type: 'BI', doc_number: '', phone: '', email: '' });
      onNotify('success', 'Hóspede criado e selecionado.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao criar hóspede.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const isPendingOnlineUnlinked = Boolean(editing && !editing.guest_id && editing.online_guest_name);
    if ((!form.guest_id && !isPendingOnlineUnlinked) || !form.room_id) {
      onNotify('error', 'Selecione o hóspede e um quarto disponível.');
      return;
    }
    if (!form.check_in_date || !form.check_out_date || form.check_out_date <= form.check_in_date) {
      onNotify('error', 'A data de check-out deve ser posterior à data de check-in.');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await apiFetch(`/api/reservations/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...form,
            guest_id: form.guest_id || null,
            status: editing.status === 'Pendente' || editing.status === 'Confirmada' ? form.status : editing.status,
          }),
        });
        onNotify('success', `Reserva ${editing.code} atualizada.`);
      } else {
        const res = await apiFetch<{ code: string }>('/api/reservations', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        onNotify('success', `Reserva ${res.code} criada com sucesso.`);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao guardar reserva.');
    } finally {
      setSaving(false);
    }
  };

  const handleAction = async (
    r: Reservation,
    action: 'confirm' | 'reject' | 'cancel' | 'no_show' | 'send_confirmation',
    reason?: string,
  ) => {
    setSaving(true);
    try {
      const res = await apiFetch<{
        ok?: boolean;
        guest_uid?: string;
        guest_action?: 'already_linked' | 'reused_existing' | 'created_new';
        email_notification?: { status: string; sent: boolean; message: string } | null;
      }>(`/api/reservations/${r.id}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, reason }),
      });

      let msg = '';
      if (action === 'confirm') {
        const guestNote =
          res.guest_action === 'reused_existing'
            ? ` Hóspede existente reutilizado (${res.guest_uid}).`
            : res.guest_action === 'created_new'
              ? ` Novo hóspede criado (${res.guest_uid}).`
              : '';
        const emailNote = res.email_notification
          ? res.email_notification.sent
            ? ' E-mail de confirmação enviado.'
            : ` E-mail: ${res.email_notification.status}.`
          : '';
        msg = `Reserva ${r.code} confirmada.${guestNote}${emailNote}`;
      } else if (action === 'reject') {
        msg = `Pedido ${r.code} recusado.`;
      } else if (action === 'cancel') {
        msg = `Reserva ${r.code} cancelada.`;
      } else if (action === 'no_show') {
        msg = `Reserva ${r.code} marcada como No-show.`;
      } else {
        if (res.email_notification && !res.email_notification.sent) {
          onNotify('error', `Não foi possível enviar o e-mail (${res.email_notification.status}): ${res.email_notification.message}`);
          await load();
          return;
        }
        msg = `Confirmação da reserva ${r.code} enviada ao hóspede.`;
      }

      onNotify('success', msg);
      setCancelTarget(null);
      setCancelReason('');
      setRejectTarget(null);
      setRejectReason('');
      setDetailTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro na operação.');
    } finally {
      setSaving(false);
    }
  };

  const nights = diffDays(form.check_in_date, form.check_out_date);
  const estimatedTotal = Math.max(0, nights * form.nightly_rate - form.discount_amount);
  const pendingOnlineCount = useMemo(
    () => reservations.filter((r) => r.status === 'Pendente' && isOnlineReservation(r)).length,
    [reservations],
  );
  const filteredList = reservations.filter((r) => {
    if (statusFilter !== 'Todas' && r.status !== statusFilter) return false;
    if (sourceFilter === 'Online' && !isOnlineReservation(r)) return false;
    if (sourceFilter === 'Interna' && isOnlineReservation(r)) return false;
    if (checkInFilter && r.check_in_date !== checkInFilter) return false;
    if (checkOutFilter && r.check_out_date !== checkOutFilter) return false;
    return true;
  });

  const calendarDays = useMemo(() => {
    const count = calScale === 'day' ? 1 : calScale === 'week' ? 7 : 15;
    return Array.from({ length: count }).map((_, i) => addDaysISO(calAnchor, i));
  }, [calAnchor, calScale]);

  const columns: Column<Reservation>[] = [
    {
      key: 'code',
      header: 'Código & Origem',
      render: (r) => {
        const online = isOnlineReservation(r);
        return (
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-xs font-semibold text-slate-900 dark:text-white">{r.code}</span>
              {online ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300 text-[10px] font-semibold">
                  <Globe className="w-2.5 h-2.5" />
                  Online
                </span>
              ) : (
                <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-white/[0.08] dark:text-slate-300 text-[10px] font-medium">
                  {r.channel}
                </span>
              )}
            </div>
            <p className="text-[10px] text-slate-400 font-mono mt-0.5">{formatDateTimePT(r.created_at)}</p>
          </div>
        );
      },
    },
    {
      key: 'guest',
      header: 'Cliente / Hóspede',
      render: (r) => (
        <div>
          <div className="flex items-center gap-1.5">
            {r.guest_id && onOpenGuest ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenGuest(r.guest_id!);
                }}
                className="font-medium text-slate-900 dark:text-white hover:text-[#855F17] dark:hover:text-[#E0BD74] hover:underline text-left cursor-pointer"
                title="Abrir cadastro do hóspede"
              >
                {r.guest_name}
              </button>
            ) : (
              <p className="font-medium text-slate-900 dark:text-white">{r.guest_name}</p>
            )}
            {(r.linked_guests?.length || 0) > 1 && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/[0.08] text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                +{(r.linked_guests?.length || 1) - 1}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-400 font-mono">{r.guest_phone}</p>
          {r.guest_email && <p className="text-[10px] text-slate-400 truncate max-w-[190px]">{r.guest_email}</p>}
        </div>
      ),
    },
    {
      key: 'room',
      header: 'Alojamento',
      render: (r) => (
        <div>
          <span>
            Quarto <strong className="font-mono">{r.room_number}</strong> · {r.category_name}
          </span>
          <p className="text-[11px] text-slate-400">
            {r.adults} adulto(s){r.children > 0 ? `, ${r.children} criança(s)` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'dates',
      header: 'Estadia',
      render: (r) => (
        <div>
          <p className="font-mono text-xs">
            {formatDatePT(r.check_in_date)} → {formatDatePT(r.check_out_date)}
          </p>
          <p className="text-[11px] text-slate-400">{diffDays(r.check_in_date, r.check_out_date)} noite(s)</p>
        </div>
      ),
    },
    {
      key: 'total',
      header: 'Total Quarto',
      align: 'right',
      render: (r) => (
        <div>
          <p className="font-mono font-semibold">{formatCurrency(r.total_room_amount, settings)}</p>
          {r.deposit_paid > 0 && (
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">
              Sinal: {formatCurrency(r.deposit_paid, settings)}
            </p>
          )}
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Estado',
      render: (r) => {
        const tone = STATUS_TONE[r.status] || STATUS_TONE.Pendente;
        return (
          <span className={`inline-flex items-center gap-1.5 font-medium text-xs ${tone.text}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${tone.dot}`} />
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
            onClick={() => openDetailModal(r)}
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06]"
            title="Ver Detalhes da Reserva"
          >
            <Eye className="w-4 h-4" />
          </button>
          {canEdit && r.status === 'Confirmada' && onStartCheckIn && (
            <button
              type="button"
              onClick={() => onStartCheckIn(r.id)}
              className="px-2 py-1 rounded-md text-[11px] font-semibold bg-[#0A1628] text-white dark:bg-[#D1AC66] dark:text-[#060B14] hover:brightness-95 inline-flex items-center gap-1"
              title="Realizar Check-in"
            >
              <DoorOpen className="w-3.5 h-3.5" />
              Check-in
            </button>
          )}
          {canEdit && r.status === 'Pendente' && (
            <>
              <button
                type="button"
                onClick={() => handleAction(r, 'confirm')}
                className="p-1.5 rounded-md text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                title="Confirmar Reserva"
              >
                <Check className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setRejectTarget(r);
                  setRejectReason('');
                }}
                className="p-1.5 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                title="Recusar Pedido"
              >
                <Ban className="w-4 h-4" />
              </button>
            </>
          )}
          {canEdit && !['Cancelada', 'Recusada', 'No-show'].includes(r.status) && (
            <button
              type="button"
              onClick={() => handleAction(r, 'send_confirmation')}
              className="p-1.5 rounded-md text-slate-400 hover:text-sky-600 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
              title={r.confirmation_sent_at ? 'Reenviar Confirmação' : 'Enviar Confirmação'}
            >
              <MailCheck className="w-4 h-4" />
            </button>
          )}
          {canEdit && (r.status === 'Pendente' || r.status === 'Confirmada') && (
            <>
              <button
                type="button"
                onClick={() => openEdit(r)}
                className="p-1.5 rounded-md text-slate-400 hover:text-[#B3883F] dark:hover:text-[#D1AC66] hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                title="Editar Reserva"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleAction(r, 'no_show')}
                className="p-1.5 rounded-md text-slate-400 hover:text-orange-600 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                title="Marcar No-show"
              >
                <UserX className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCancelTarget(r);
                  setCancelReason('');
                }}
                className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-slate-100 dark:hover:bg-white/[0.06]"
                title="Cancelar Reserva"
              >
                <XCircle className="w-4 h-4" />
              </button>
            </>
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
            Central de Reservas
          </p>
          <h2 className="font-display text-3xl font-semibold text-slate-900 dark:text-white leading-tight mt-0.5">
            Reservas &amp; Calendário
          </h2>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/[0.06]">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              Lista
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'calendar'
                  ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <CalendarIcon className="w-3.5 h-3.5" />
              Calendário
            </button>
          </div>

          {canCreate && (
            <button type="button" onClick={openCreate} className="hms-btn-primary">
              <Plus className="w-3.5 h-3.5" />
              Nova Reserva
            </button>
          )}
        </div>
      </div>

      {pendingOnlineCount > 0 && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 text-xs">
            <span className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold">
              {pendingOnlineCount}
            </span>
            <div>
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                {pendingOnlineCount} pedido(s) de reserva online aguardam aprovação da receção
              </p>
              <p className="text-amber-700/90 dark:text-amber-300/80">
                Analise a disponibilidade e confirme ou recuse para notificar o cliente.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              setViewMode('list');
              setStatusFilter('Pendente');
              setSourceFilter('Online');
            }}
            className="hms-btn-primary text-xs"
          >
            Analisar Pedidos Online
          </button>
        </div>
      )}

      {viewMode === 'list' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 dark:border-white/[0.07] pb-3">
            <div className="flex flex-wrap items-center gap-4">
              {(['Todas', 'Pendente', 'Confirmada', 'Recusada', 'Em hospedagem', 'Concluída', 'No-show', 'Cancelada'] as const).map((st) => {
                const active = statusFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`pb-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                      active
                        ? 'border-[#0A1628] dark:border-[#D1AC66] text-slate-900 dark:text-white font-semibold'
                        : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as 'Todas' | 'Online' | 'Interna')}
                className="hms-input py-1.5 text-xs w-auto"
              >
                <option value="Todas">Origem: Todas</option>
                <option value="Online">Site Público (Online)</option>
                <option value="Interna">Internas (Presencial / Tel.)</option>
              </select>
              <input
                type="date"
                value={checkInFilter}
                onChange={(e) => setCheckInFilter(e.target.value)}
                title="Filtrar por data de entrada"
                className="hms-input py-1.5 text-xs font-mono w-auto"
              />
              <input
                type="date"
                value={checkOutFilter}
                onChange={(e) => setCheckOutFilter(e.target.value)}
                title="Filtrar por data de saída"
                className="hms-input py-1.5 text-xs font-mono w-auto"
              />
              {(sourceFilter !== 'Todas' || checkInFilter || checkOutFilter || statusFilter !== 'Todas') && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('Todas');
                    setSourceFilter('Todas');
                    setCheckInFilter('');
                    setCheckOutFilter('');
                  }}
                  className="hms-btn-secondary py-1.5 text-xs"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>

          <DataTable
            data={filteredList}
            columns={columns}
            rowKey={(r) => r.id}
            onRowClick={(r) => void openDetailModal(r)}
            searchPlaceholder="Pesquisar por código, hóspede, e-mail ou quarto..."
            searchFilter={(r, q) =>
              r.code.toLowerCase().includes(q) ||
              (r.guest_name || '').toLowerCase().includes(q) ||
              (r.guest_email || '').toLowerCase().includes(q) ||
              (r.guest_phone || '').toLowerCase().includes(q) ||
              (r.room_number || '').toLowerCase().includes(q)
            }
          />
        </>
      ) : (
        <div className="hms-surface overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200/75 dark:border-white/[0.07]">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCalAnchor(addDaysISO(calAnchor, calScale === 'day' ? -1 : -7))}
                className="p-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] hover:bg-slate-50 dark:hover:bg-white/[0.04]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setCalAnchor(todayLuandaISO())}
                className="hms-btn-secondary py-1.5"
              >
                Hoje
              </button>
              <button
                type="button"
                onClick={() => setCalAnchor(addDaysISO(calAnchor, calScale === 'day' ? 1 : 7))}
                className="p-1.5 rounded-lg border border-slate-200/80 dark:border-white/[0.08] hover:bg-slate-50 dark:hover:bg-white/[0.04]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <span className="ml-2 font-mono text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                {formatDatePT(calendarDays[0])} — {formatDatePT(calendarDays[calendarDays.length - 1])}
              </span>
            </div>

            <div className="inline-flex rounded-lg p-0.5 bg-slate-200/70 dark:bg-white/[0.06]">
              {([
                { id: 'day', label: 'Diária' },
                { id: 'week', label: 'Semanal' },
                { id: 'month', label: 'Mensal (15d)' },
              ] as const).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setCalScale(s.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                    calScale === s.id
                      ? 'bg-white dark:bg-[#0C1424] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-[#FAFAF8] dark:bg-white/[0.02] border-b border-slate-200/80 dark:border-white/[0.07]">
                  <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 min-w-[140px]">
                    Quarto
                  </th>
                  {calendarDays.map((d) => (
                    <th
                      key={d}
                      className={`px-2 py-3 text-center font-mono text-[11px] font-medium tabular-nums min-w-[90px] ${
                        d === todayLuandaISO() ? 'text-[#B3883F] dark:text-[#D1AC66] font-semibold' : 'text-slate-400'
                      }`}
                    >
                      {formatDatePT(d).slice(0, 5)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                {rooms.map((rm) => (
                  <tr key={rm.id}>
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-white border-r border-slate-100 dark:border-white/[0.05]">
                      <div className="font-mono text-xs font-semibold">Quarto {rm.number}</div>
                      <div className="text-[11px] text-slate-400">{rm.category_name}</div>
                    </td>
                    {calendarDays.map((day) => {
                      const match = reservations.find(
                        (res) =>
                          res.room_id === rm.id &&
                          res.status !== 'Cancelada' &&
                          res.status !== 'Recusada' &&
                          res.status !== 'No-show' &&
                          res.check_in_date <= day &&
                          res.check_out_date > day,
                      );
                      return (
                        <td key={day} className="p-1 border-r border-slate-100/80 dark:border-white/[0.04]">
                          {match ? (
                            <div
                              onClick={() => void openDetailModal(match)}
                              className={`px-2 py-1.5 rounded-md text-[11px] font-medium truncate transition-opacity cursor-pointer hover:opacity-90 ${
                                match.status === 'Em hospedagem'
                                  ? 'bg-[#0A1628] text-white dark:bg-[#D1AC66] dark:text-[#060B14]'
                                  : match.status === 'Confirmada'
                                    ? 'bg-[#B3883F]/15 text-[#8A6421] dark:bg-[#D1AC66]/20 dark:text-[#D1AC66]'
                                    : 'bg-slate-100 text-slate-700 dark:bg-white/[0.08] dark:text-slate-300'
                              }`}
                              title={`${match.code} · ${match.guest_name} (${match.status})`}
                            >
                              {match.guest_name?.split(' ')[0]}
                            </div>
                          ) : (
                            <div className="h-7" />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create/Edit Reservation Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Editar Reserva ${editing.code}` : 'Nova Reserva'}
        subtitle="Pesquisa automática de disponibilidade sem sobreposição"
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setModalOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="reservation-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A guardar...' : editing ? 'Guardar Alterações' : 'Confirmar Reserva'}
            </button>
          </>
        }
      >
        <form id="reservation-form" onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="hms-label">Data de Entrada</label>
              <input
                type="date"
                required
                value={form.check_in_date}
                onChange={(e) => {
                  const ci = e.target.value;
                  setForm({ ...form, check_in_date: ci });
                  searchAvailability(ci, form.check_out_date, form.category_id);
                }}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Data de Saída</label>
              <input
                type="date"
                required
                value={form.check_out_date}
                onChange={(e) => {
                  const co = e.target.value;
                  setForm({ ...form, check_out_date: co });
                  searchAvailability(form.check_in_date, co, form.category_id);
                }}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Filtrar Categoria</label>
              <div className="flex gap-1.5">
                <select
                  value={form.category_id}
                  onChange={(e) => {
                    const cId = Number(e.target.value);
                    setForm({ ...form, category_id: cId });
                    searchAvailability(form.check_in_date, form.check_out_date, cId);
                  }}
                  className="hms-input flex-1"
                >
                  <option value={0}>Todas</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => searchAvailability(form.check_in_date, form.check_out_date, form.category_id)}
                  className="hms-btn-secondary px-2.5"
                  title="Atualizar Disponibilidade"
                >
                  <Search className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">
                Quarto Disponível ({checkingAvail ? 'A pesquisar...' : `${availableRooms.length} livre(s)`})
              </label>
              <select
                required
                value={form.room_id}
                onChange={(e) => {
                  const rId = Number(e.target.value);
                  const rm = availableRooms.find((r) => r.id === rId);
                  setForm({
                    ...form,
                    room_id: rId,
                    nightly_rate: rm ? rm.price_per_night : form.nightly_rate,
                  });
                }}
                className="hms-input"
              >
                <option value={0}>Selecionar quarto...</option>
                {availableRooms.map((r) => (
                  <option key={r.id} value={r.id}>
                    Quarto {r.number} ({r.category_name}) — {formatCurrency(r.price_per_night, settings)}/noite
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="hms-label mb-0">Hóspede</label>
                <button
                  type="button"
                  onClick={() => setQuickGuestOpen(!quickGuestOpen)}
                  className="text-[11px] font-medium text-[#B3883F] dark:text-[#D1AC66] hover:underline"
                >
                  {quickGuestOpen ? 'Fechar registo rápido' : '+ Novo Hóspede'}
                </button>
              </div>
              <select
                required={!(editing && !editing.guest_id && editing.online_guest_name)}
                value={form.guest_id}
                onChange={(e) => setForm({ ...form, guest_id: Number(e.target.value) })}
                className="hms-input"
              >
                <option value={0}>
                  {editing && !editing.guest_id && editing.online_guest_name
                    ? `Solicitante Online: ${editing.online_guest_name} (associado ao confirmar)`
                    : 'Selecionar hóspede...'}
                </option>
                {guests.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.full_name} ({g.doc_type}: {g.doc_number})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {quickGuestOpen && (
            <div className="p-4 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="hms-label">Nome Completo</label>
                <input
                  type="text"
                  value={quickGuest.full_name}
                  onChange={(e) => setQuickGuest({ ...quickGuest, full_name: e.target.value })}
                  className="hms-input"
                />
              </div>
              <div>
                <label className="hms-label">Documento (BI/Pass.)</label>
                <input
                  type="text"
                  value={quickGuest.doc_number}
                  onChange={(e) => setQuickGuest({ ...quickGuest, doc_number: e.target.value })}
                  className="hms-input font-mono"
                />
              </div>
              <div>
                <label className="hms-label">Telefone</label>
                <input
                  type="text"
                  value={quickGuest.phone}
                  onChange={(e) => setQuickGuest({ ...quickGuest, phone: e.target.value })}
                  className="hms-input font-mono"
                />
              </div>
              <button type="button" onClick={handleQuickGuest} className="hms-btn-primary py-2">
                Registar Hóspede
              </button>
            </div>
          )}

          {/* Multi-guest association */}
          <div className="p-3.5 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="hms-label mb-0">Hóspedes Adicionais na Reserva (Opcional)</span>
              <div className="flex items-center gap-2">
                <select
                  value={extraGuestSelect}
                  onChange={(e) => setExtraGuestSelect(Number(e.target.value))}
                  className="hms-input py-1.5 text-xs max-w-[240px]"
                >
                  <option value={0}>Selecionar acompanhante cadastrado...</option>
                  {guests
                    .filter((g) => g.id !== form.guest_id && !form.additional_guest_ids.includes(g.id))
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.full_name} ({g.doc_number})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!extraGuestSelect}
                  onClick={() => {
                    if (extraGuestSelect && !form.additional_guest_ids.includes(extraGuestSelect)) {
                      setForm((f) => ({ ...f, additional_guest_ids: [...f.additional_guest_ids, extraGuestSelect] }));
                      setExtraGuestSelect(0);
                    }
                  }}
                  className="hms-btn-secondary py-1.5 text-xs disabled:opacity-40"
                >
                  Adicionar
                </button>
              </div>
            </div>
            {form.additional_guest_ids.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {form.additional_guest_ids.map((gid) => {
                  const g = guests.find((item) => item.id === gid);
                  if (!g) return null;
                  return (
                    <span
                      key={gid}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-[#111B2E] border border-slate-200 dark:border-white/10 text-xs"
                    >
                      <span>{g.full_name}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            additional_guest_ids: f.additional_guest_ids.filter((id) => id !== gid),
                          }))
                        }
                        className="text-slate-400 hover:text-red-500 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3.5">
            <div>
              <label className="hms-label">Estado</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value as 'Pendente' | 'Confirmada' })}
                className="hms-input"
              >
                <option value="Confirmada">Confirmada</option>
                <option value="Pendente">Pendente</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Canal</label>
              <select
                value={form.channel}
                onChange={(e) => setForm({ ...form, channel: e.target.value as ReservationChannel })}
                className="hms-input"
              >
                <option value="Presencial">Presencial</option>
                <option value="Telefone">Telefone</option>
                <option value="Online">Online</option>
              </select>
            </div>
            <div>
              <label className="hms-label">Adultos</label>
              <input
                type="number"
                min={1}
                value={form.adults}
                onChange={(e) => setForm({ ...form, adults: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Crianças</label>
              <input
                type="number"
                min={0}
                value={form.children}
                onChange={(e) => setForm({ ...form, children: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Tarifa / Noite</label>
              <input
                type="number"
                min={0}
                value={form.nightly_rate}
                onChange={(e) => setForm({ ...form, nightly_rate: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
            <div>
              <label className="hms-label">Desconto (AOA)</label>
              <input
                type="number"
                min={0}
                value={form.discount_amount}
                onChange={(e) => setForm({ ...form, discount_amount: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            {!editing && (
              <>
                <div>
                  <label className="hms-label">Sinal Pago Agora</label>
                  <input
                    type="number"
                    min={0}
                    value={form.deposit_paid}
                    onChange={(e) => setForm({ ...form, deposit_paid: Number(e.target.value) })}
                    className="hms-input font-mono"
                  />
                </div>
                <div>
                  <label className="hms-label">Método do Sinal</label>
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
              </>
            )}
          </div>

          <div>
            <label className="hms-label">Observações</label>
            <textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              className="hms-input"
            />
          </div>

          <div className="pt-3 border-t border-slate-200/75 dark:border-white/[0.07] flex items-center justify-between text-sm tabular-nums">
            <span className="text-slate-500 dark:text-slate-400">
              Estimativa da Estadia ({nights} noite{nights > 1 ? 's' : ''})
            </span>
            <span className="font-mono text-lg font-semibold text-slate-900 dark:text-white">
              {formatCurrency(estimatedTotal, settings)}
            </span>
          </div>
        </form>
      </Modal>

      {/* Cancel Reservation Modal (with optional reason) */}
      <Modal
        open={!!cancelTarget}
        onClose={() => setCancelTarget(null)}
        title={`Cancelar Reserva ${cancelTarget?.code || ''}`}
        subtitle={`Hóspede: ${cancelTarget?.guest_name || ''}`}
        footer={
          <>
            <button type="button" onClick={() => setCancelTarget(null)} className="hms-btn-secondary">
              Voltar
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => cancelTarget && handleAction(cancelTarget, 'cancel', cancelReason)}
              className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'A cancelar...' : 'Confirmar Cancelamento'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            O quarto será libertado imediatamente conforme as regras do hotel.
          </p>
          <div>
            <label className="hms-label">Motivo do Cancelamento (Opcional)</label>
            <textarea
              rows={2}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Ex.: Pedido do cliente dentro do prazo de cancelamento gratuito..."
              className="hms-input"
            />
          </div>
        </div>
      </Modal>

      {/* Reject Online Reservation Modal (mandatory reason) */}
      <Modal
        open={!!rejectTarget}
        onClose={() => setRejectTarget(null)}
        title={`Recusar Pedido ${rejectTarget?.code || ''}`}
        subtitle={`Solicitante: ${rejectTarget?.guest_name || ''}`}
        footer={
          <>
            <button type="button" onClick={() => setRejectTarget(null)} className="hms-btn-secondary">
              Voltar
            </button>
            <button
              type="button"
              disabled={saving || rejectReason.trim().length < 3}
              onClick={() => rejectTarget && handleAction(rejectTarget, 'reject', rejectReason.trim())}
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {saving ? 'A recusar...' : 'Confirmar Recusa'}
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-slate-600 dark:text-slate-300">
            Informe o motivo da recusa. O pedido ficará marcado como <strong>Recusada</strong> e o quarto voltará a ficar disponível.
          </p>
          <div>
            <label className="hms-label">Motivo da Recusa *</label>
            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Ex.: Sem disponibilidade na tipologia para o período solicitado / Manutenção programada..."
              className="hms-input"
            />
          </div>
        </div>
      </Modal>

      {/* Reservation Detail Modal with Check-in, History & Notification Logs */}
      <Modal
        open={!!detailTarget}
        onClose={() => setDetailTarget(null)}
        title={detailTarget ? `Reserva ${detailTarget.code}` : ''}
        subtitle={
          detailTarget
            ? `Quarto ${detailTarget.room_number} (${detailTarget.category_name}) · ${detailTarget.status}${isOnlineReservation(detailTarget) ? ' · Origem: Site Público (Online)' : ` · Canal: ${detailTarget.channel}`}`
            : ''
        }
        size="lg"
        footer={
          detailTarget ? (
            <div className="flex flex-wrap items-center justify-between gap-2 w-full">
              <div className="flex flex-wrap items-center gap-2">
                {detailTarget.guest_id && onOpenGuest && (
                  <button
                    type="button"
                    onClick={() => {
                      const gid = detailTarget.guest_id!;
                      setDetailTarget(null);
                      onOpenGuest(gid);
                    }}
                    className="hms-btn-secondary"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Abrir Cadastro do Hóspede
                  </button>
                )}
                {onOpenRegistrationCard && (detailTarget.reg_card_id || detailTarget.status === 'Em hospedagem' || detailTarget.status === 'Concluída') && (
                  <button
                    type="button"
                    onClick={() => {
                      const opts = {
                        cardId: detailTarget.reg_card_id || undefined,
                        stayId: detailTarget.stay_id || undefined,
                        reservationId: detailTarget.id,
                        guestId: detailTarget.guest_id || undefined,
                      };
                      setDetailTarget(null);
                      onOpenRegistrationCard(opts);
                    }}
                    className="hms-btn-secondary"
                  >
                    <ClipboardList className="w-3.5 h-3.5" />
                    {detailTarget.reg_number ? `Ficha ${detailTarget.reg_number}` : 'Ficha de Registo'}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canEdit && detailTarget.status === 'Pendente' && (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        const target = detailTarget;
                        setDetailTarget(null);
                        setRejectTarget(target);
                        setRejectReason('');
                      }}
                      className="hms-btn-secondary text-rose-600"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      Recusar
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleAction(detailTarget, 'confirm')}
                      className="hms-btn-primary"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Confirmar Reserva
                    </button>
                  </>
                )}
                {canEdit && detailTarget.status === 'Confirmada' && onStartCheckIn && (
                  <button
                    type="button"
                    onClick={() => {
                      const rid = detailTarget.id;
                      setDetailTarget(null);
                      onStartCheckIn(rid);
                    }}
                    className="hms-btn-primary"
                  >
                    <DoorOpen className="w-3.5 h-3.5" />
                    Realizar Check-in
                  </button>
                )}
                <button type="button" onClick={() => setDetailTarget(null)} className="hms-btn-secondary">
                  Fechar
                </button>
              </div>
            </div>
          ) : null
        }
      >
        {detailTarget && (
          <div className="space-y-4 text-xs max-h-[70vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pb-4 border-b border-slate-200/75 dark:border-white/[0.07]">
              <div>
                <span className="hms-label">Entrada</span>
                <p className="font-mono font-semibold">{formatDatePT(detailTarget.check_in_date)}</p>
              </div>
              <div>
                <span className="hms-label">Saída</span>
                <p className="font-mono font-semibold">{formatDatePT(detailTarget.check_out_date)}</p>
              </div>
              <div>
                <span className="hms-label">Total Quarto</span>
                <p className="font-mono font-semibold">{formatCurrency(detailTarget.total_room_amount, settings)}</p>
              </div>
              <div>
                <span className="hms-label">Pedido Recebido</span>
                <p className="font-mono text-slate-600 dark:text-slate-300">{formatDateTimePT(detailTarget.created_at)}</p>
              </div>
            </div>

            {!detailTarget.guest_id && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/40 text-amber-900 dark:text-amber-200">
                <strong>Solicitante Online ainda não vinculado a Hóspede:</strong> ao confirmar esta reserva, o sistema verificará automaticamente se o cliente já possui cadastro ou criará um novo hóspede com origem <em>Reserva Online</em>.
              </div>
            )}

            {detailTarget.rejection_reason && (
              <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/40 text-rose-800 dark:text-rose-200">
                <strong>Motivo da Recusa:</strong> {detailTarget.rejection_reason}
              </div>
            )}
            {detailTarget.cancellation_reason && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/40 text-amber-800 dark:text-amber-200">
                <strong>Motivo do Cancelamento:</strong> {detailTarget.cancellation_reason}
              </div>
            )}

            <div>
              <h4 className="hms-label mb-2">Dados do Cliente / Hóspedes Associados</h4>
              <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                {(detailTarget.linked_guests && detailTarget.linked_guests.length > 0
                  ? detailTarget.linked_guests
                  : [
                      {
                        id: detailTarget.guest_id || 0,
                        guest_uid: detailTarget.guest_uid,
                        full_name: detailTarget.guest_name || '',
                        doc_type: detailTarget.guest_doc_type || 'BI',
                        doc_number: detailTarget.guest_doc || '',
                        phone: detailTarget.guest_phone || '',
                        is_primary: true,
                        role: detailTarget.guest_id ? 'Responsável Principal' : 'Solicitante Online',
                      },
                    ]
                ).map((lg, idx) => (
                  <div key={`${lg.id}-${idx}`} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-white">{lg.full_name}</span>
                      <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-white/[0.08]">
                        {lg.role}
                      </span>
                      {lg.is_primary && (
                        <div className="text-[11px] text-slate-500 mt-0.5 space-x-2">
                          <span>{detailTarget.guest_phone}</span>
                          {detailTarget.guest_email && <span>· {detailTarget.guest_email}</span>}
                          {detailTarget.guest_nationality && <span>· {detailTarget.guest_nationality}</span>}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-slate-500">
                      <span>{lg.doc_number || 'Sem doc.'}</span>
                      {lg.id > 0 && onOpenGuest && (
                        <button
                          type="button"
                          onClick={() => {
                            setDetailTarget(null);
                            onOpenGuest(lg.id);
                          }}
                          className="font-sans font-semibold text-[#855F17] dark:text-[#E0BD74] hover:underline cursor-pointer"
                        >
                          Ver Perfil
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {(detailTarget.special_requests || detailTarget.notes) && (
              <div>
                <span className="hms-label">Observações &amp; Pedidos Especiais</span>
                <p className="text-slate-600 dark:text-slate-300">{detailTarget.special_requests || detailTarget.notes}</p>
              </div>
            )}

            {detailHistory.length > 0 && (
              <div>
                <h4 className="hms-label mb-2 flex items-center gap-1.5">
                  <History className="w-3.5 h-3.5 text-[#B3883F]" />
                  Histórico de Confirmações &amp; Alterações
                </h4>
                <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {detailHistory.map((h) => (
                    <div key={h.id} className="px-3.5 py-2 flex items-start justify-between gap-3">
                      <div>
                        <span className="font-semibold text-slate-900 dark:text-white">{h.action}</span>
                        {h.actor_name && <span className="text-slate-400"> · por {h.actor_name}</span>}
                        {h.details && <p className="text-slate-500 dark:text-slate-400 mt-0.5">{h.details}</p>}
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">{formatDateTimePT(h.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {detailNotifications.length > 0 && (
              <div>
                <h4 className="hms-label mb-2 flex items-center gap-1.5">
                  <Mail className="w-3.5 h-3.5 text-[#B3883F]" />
                  Registo de Notificações por E-mail
                </h4>
                <div className="border border-slate-200/80 dark:border-white/[0.07] rounded-lg divide-y divide-slate-100 dark:divide-white/[0.05]">
                  {detailNotifications.map((n) => (
                    <div key={n.id} className="px-3.5 py-2 flex items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{n.subject}</span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              n.status === 'Enviada'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300'
                                : n.status === 'Falhada'
                                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                            }`}
                          >
                            {n.status}
                          </span>
                        </div>
                        <p className="text-slate-500 mt-0.5">Para: {n.recipient_email || '—'}</p>
                        {n.error_message && <p className="text-rose-600 dark:text-rose-400 mt-0.5">{n.error_message}</p>}
                      </div>
                      <span className="font-mono text-[10px] text-slate-400 shrink-0">{formatDateTimePT(n.created_at)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
};
