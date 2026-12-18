import React, { useEffect, useState } from 'react';
import { Plus, Receipt } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportCheckInSheetPDF, exportInvoicePDF } from '../lib/exports';
import { diffDays, formatCurrency, formatDateTimePT, todayLuandaISO } from '../lib/format';
import type { Guest, HotelSettings, Invoice, Reservation, Room, RoomCharge, Stay } from '../types/hms';
import { Modal } from './ui/Modal';

const WEEKDAYS_SHORT_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS_SHORT_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function formatTodayHeaderPT(): string {
  const s = new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Luanda',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function parseISODateUTC(iso: string): Date | null {
  const clean = iso.slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

function formatDayMonthPT(iso: string): string {
  const d = parseISODateUTC(iso);
  if (!d) return iso;
  return `${d.getUTCDate()} ${MONTHS_SHORT_PT[d.getUTCMonth()]}`;
}

function formatStayRangePT(checkInIso: string, checkOutIso: string): string {
  const dIn = parseISODateUTC(checkInIso);
  const dOut = parseISODateUTC(checkOutIso);
  if (!dIn || !dOut) return `${checkInIso} → ${checkOutIso}`;
  const wIn = WEEKDAYS_SHORT_PT[dIn.getUTCDay()];
  const wOut = WEEKDAYS_SHORT_PT[dOut.getUTCDay()];
  const mIn = MONTHS_SHORT_PT[dIn.getUTCMonth()];
  const mOut = MONTHS_SHORT_PT[dOut.getUTCMonth()];
  if (mIn === mOut) {
    return `${wIn} ${dIn.getUTCDate()} → ${wOut} ${dOut.getUTCDate()} ${mOut}`;
  }
  return `${wIn} ${dIn.getUTCDate()} ${mIn} → ${wOut} ${dOut.getUTCDate()} ${mOut}`;
}

function addDaysISO(iso: string, days: number): string {
  const d = parseISODateUTC(iso);
  if (!d) return iso;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function getStatusPillClass(status: string): string {
  switch (status) {
    case 'Confirmada':
      return 'bg-[#E3EFE6] text-[#1F5C38] dark:bg-emerald-500/15 dark:text-emerald-300';
    case 'Pendente':
      return 'bg-amber-100/80 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300';
    case 'Em hospedagem':
    case 'Ativa':
      return 'bg-sky-100/80 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300';
    case 'Concluída':
      return 'bg-[#ECEAE4] text-[#454E60] dark:bg-white/10 dark:text-slate-300';
    default:
      return 'bg-[#ECEAE4] text-[#454E60] dark:bg-white/10 dark:text-slate-300';
  }
}

interface ReceptionModuleProps {
  settings: HotelSettings;
  canEdit: boolean;
  initialCheckInReservationId?: number | null;
  onOpenGuest?: (guestId: number) => void;
  onOpenReservation?: (reservationId: number) => void;
  onOpenRegistrationCard?: (opts: { cardId?: number; stayId?: number; guestId?: number; reservationId?: number }) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const ReceptionModule: React.FC<ReceptionModuleProps> = ({
  settings,
  canEdit,
  initialCheckInReservationId,
  onOpenGuest,
  onOpenReservation,
  onOpenRegistrationCard,
  onNotify,
}) => {
  const [tab, setTab] = useState<'arrivals' | 'inhouse' | 'completed'>('arrivals');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [stays, setStays] = useState<Stay[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [guests, setGuests] = useState<Guest[]>([]);
  const [loading, setLoading] = useState(true);

  const [checkInTarget, setCheckInTarget] = useState<Reservation | null>(null);
  const [checkInForm, setCheckInForm] = useState({
    room_id: 0,
    doc_type: 'BI',
    doc_number: '',
    nationality: 'Angolana',
    companionsText: '',
    deposit_now: 0,
    payment_method: 'Multicaixa',
    notes: '',
  });

  const [walkInOpen, setWalkInOpen] = useState(false);
  const [walkInQuickGuest, setWalkInQuickGuest] = useState(false);
  const [walkInNewGuest, setWalkInNewGuest] = useState({
    full_name: '',
    doc_type: 'BI',
    doc_number: '',
    phone: '',
    nationality: 'Angolana',
    email: '',
  });
  const [walkInForm, setWalkInForm] = useState({
    guest_id: 0,
    room_id: 0,
    expected_check_out_date: addDaysISO(todayLuandaISO(), 1),
    adults: 1,
    children: 0,
    additional_guest_ids: [] as number[],
    nightly_rate: 0,
    deposit_now: 0,
    payment_method: settings.payment_methods[0] || 'Multicaixa',
    notes: '',
  });
  const [walkInExtraSelect, setWalkInExtraSelect] = useState(0);

  const [checkOutTarget, setCheckOutTarget] = useState<Stay | null>(null);
  const [folioCharges, setFolioCharges] = useState<RoomCharge[]>([]);
  const [checkOutForm, setCheckOutForm] = useState({
    extra_discount: 0,
    extra_charge_desc: '',
    extra_charge_amount: 0,
    payment_amount: 0,
    payment_method: 'Multicaixa',
    notes: '',
    send_to_housekeeping: false,
  });

  const [chargeTarget, setChargeTarget] = useState<Stay | null>(null);
  const [chargeForm, setChargeForm] = useState({
    source: 'Lavandaria',
    description: '',
    quantity: 1,
    unit_price: 5000,
  });

  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [resv, staysRes, rms, guestsRes] = await Promise.all([
        apiFetch<{ reservations: Reservation[] }>('/api/reservations'),
        apiFetch<{ stays: Stay[] }>('/api/stays'),
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
        apiFetch<{ guests: Guest[] }>('/api/guests'),
      ]);
      setReservations(resv.reservations);
      setStays(staysRes.stays);
      setRooms(rms.rooms);
      setGuests(guestsRes.guests);
      return resv.reservations;
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar receção.');
      return [];
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    (async () => {
      const resList = await load();
      if (initialCheckInReservationId) {
        const match = resList.find((r) => r.id === initialCheckInReservationId);
        if (match && (match.status === 'Confirmada' || match.status === 'Pendente')) {
          setTab('arrivals');
          openCheckIn(match);
        }
      }
    })();
  }, [initialCheckInReservationId]);

  const openCheckIn = (r: Reservation) => {
    setCheckInTarget(r);
    setCheckInForm({
      room_id: r.room_id,
      doc_type: r.guest_doc_type || 'BI',
      doc_number: r.guest_doc || '',
      nationality: r.guest_nationality || 'Angolana',
      companionsText: (r.companions || []).join(', '),
      deposit_now: 0,
      payment_method: settings.payment_methods[0] || 'Multicaixa',
      notes: r.notes || '',
    });
  };

  const openWalkIn = () => {
    const avail = rooms.filter((rm) => rm.status === 'Disponível');
    setWalkInQuickGuest(false);
    setWalkInExtraSelect(0);
    setWalkInNewGuest({ full_name: '', doc_type: 'BI', doc_number: '', phone: '+244 ', nationality: 'Angolana', email: '' });
    setWalkInForm({
      guest_id: guests[0]?.id || 0,
      room_id: avail[0]?.id || 0,
      expected_check_out_date: addDaysISO(todayLuandaISO(), 1),
      adults: 1,
      children: 0,
      additional_guest_ids: [],
      nightly_rate: avail[0]?.price_per_night || 0,
      deposit_now: 0,
      payment_method: settings.payment_methods[0] || 'Multicaixa',
      notes: '',
    });
    setWalkInOpen(true);
  };

  const submitWalkInQuickGuest = async () => {
    if (!walkInNewGuest.full_name.trim() || !walkInNewGuest.doc_number.trim() || !walkInNewGuest.phone.trim()) {
      onNotify('error', 'Preencha nome, documento e telefone do hóspede.');
      return;
    }
    try {
      const lookup = await apiFetch<{ guest: Guest | null }>(
        `/api/guests/lookup?doc_number=${encodeURIComponent(walkInNewGuest.doc_number.trim())}`,
      );
      if (lookup.guest) {
        setWalkInForm((f) => ({ ...f, guest_id: lookup.guest!.id }));
        setWalkInQuickGuest(false);
        onNotify('success', `Hóspede já cadastrado (${lookup.guest.full_name}) selecionado.`);
        return;
      }
      const created = await apiFetch<{ id: number }>('/api/guests', {
        method: 'POST',
        body: JSON.stringify(walkInNewGuest),
      });
      const gRes = await apiFetch<{ guests: Guest[] }>('/api/guests');
      setGuests(gRes.guests);
      setWalkInForm((f) => ({ ...f, guest_id: created.id }));
      setWalkInQuickGuest(false);
      onNotify('success', 'Hóspede registado e selecionado.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao registar hóspede.');
    }
  };

  const submitWalkIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkInForm.guest_id || !walkInForm.room_id) {
      onNotify('error', 'Selecione o hóspede e um quarto disponível.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiFetch<{
        stay_code: string;
        room_number: string;
        registration_card?: { reg_number?: string };
      }>('/api/reception/checkin', {
        method: 'POST',
        body: JSON.stringify({
          guest_id: walkInForm.guest_id,
          room_id: walkInForm.room_id,
          expected_check_out_date: walkInForm.expected_check_out_date,
          adults: walkInForm.adults,
          children: walkInForm.children,
          additional_guest_ids: walkInForm.additional_guest_ids,
          nightly_rate: walkInForm.nightly_rate,
          deposit_now: walkInForm.deposit_now,
          payment_method: walkInForm.payment_method,
          notes: walkInForm.notes,
        }),
      });
      onNotify(
        'success',
        `Check-in direto ${res.stay_code} concluído no Quarto ${res.room_number}. Ficha ${res.registration_card?.reg_number || ''} gerada.`,
      );
      setWalkInOpen(false);
      setTab('inhouse');
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao realizar check-in direto.');
    } finally {
      setSaving(false);
    }
  };

  const submitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkInTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{
        stay_code: string;
        registration_card?: { reg_number?: string };
      }>('/api/reception/checkin', {
        method: 'POST',
        body: JSON.stringify({
          reservation_id: checkInTarget.id,
          room_id: checkInForm.room_id,
          doc_type: checkInForm.doc_type,
          doc_number: checkInForm.doc_number,
          nationality: checkInForm.nationality,
          companions: checkInForm.companionsText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          deposit_now: checkInForm.deposit_now,
          payment_method: checkInForm.payment_method,
          notes: checkInForm.notes,
        }),
      });
      onNotify(
        'success',
        `Check-in concluído para ${checkInTarget.guest_name} (${res.stay_code}). Ficha ${res.registration_card?.reg_number || ''} gerada automaticamente.`,
      );
      setCheckInTarget(null);
      setTab('inhouse');
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao realizar check-in.');
    } finally {
      setSaving(false);
    }
  };

  const openCheckOut = async (s: Stay) => {
    setCheckOutTarget(s);
    try {
      const folio = await apiFetch<{ charges: RoomCharge[] }>(`/api/stays/${s.id}/folio`);
      setFolioCharges(folio.charges);
      const nights = diffDays(s.check_in_at.slice(0, 10), s.expected_check_out_date);
      const roomGross = nights * s.nightly_rate;
      const chargesSum = folio.charges.reduce((sum, c) => sum + c.total_amount, 0);
      const subtotal = Math.max(0, roomGross + chargesSum - s.discount_amount);
      const tax = Math.round(subtotal * (settings.tax_rate / 100));
      const grand = subtotal + tax;
      const remaining = Math.max(0, grand - s.deposit_paid);
      setCheckOutForm({
        extra_discount: 0,
        extra_charge_desc: '',
        extra_charge_amount: 0,
        payment_amount: remaining,
        payment_method: settings.payment_methods[0] || 'Multicaixa',
        notes: '',
        send_to_housekeeping: false,
      });
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao carregar conta.');
    }
  };

  const submitCheckOut = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkOutTarget) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ invoice_id: number; doc_number: string; room_status: string; invoice?: Invoice }>('/api/reception/checkout', {
        method: 'POST',
        body: JSON.stringify({
          stay_id: checkOutTarget.id,
          ...checkOutForm,
        }),
      });
      onNotify('success', `Check-out concluído! Fatura ${res.doc_number} emitida · Quarto ${res.room_status}.`);
      if (res.invoice) exportInvoicePDF(res.invoice, settings);
      setCheckOutTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro no check-out.');
    } finally {
      setSaving(false);
    }
  };

  const submitCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chargeTarget) return;
    setSaving(true);
    try {
      await apiFetch('/api/reception/charges', {
        method: 'POST',
        body: JSON.stringify({ stay_id: chargeTarget.id, ...chargeForm }),
      });
      onNotify('success', 'Serviço lançado na conta do quarto.');
      setChargeTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao lançar consumo.');
    } finally {
      setSaving(false);
    }
  };

  const arrivals = reservations.filter((r) => r.status === 'Pendente' || r.status === 'Confirmada');
  const inHouse = stays.filter((s) => s.status === 'Ativa');
  const completed = stays.filter((s) => s.status === 'Concluída');
  const activeCount = tab === 'arrivals' ? arrivals.length : tab === 'inhouse' ? inHouse.length : completed.length;

  const coNights = checkOutTarget ? diffDays(checkOutTarget.check_in_at.slice(0, 10), checkOutTarget.expected_check_out_date) : 1;
  const coRoomGross = checkOutTarget ? coNights * checkOutTarget.nightly_rate : 0;
  const coChargesSum =
    folioCharges.reduce((s, c) => s + c.total_amount, 0) + Number(checkOutForm.extra_charge_amount || 0);
  const coDiscounts = (checkOutTarget?.discount_amount || 0) + Number(checkOutForm.extra_discount || 0);
  const coSubtotal = Math.max(0, coRoomGross + coChargesSum - coDiscounts);
  const coTax = Math.round(coSubtotal * (settings.tax_rate / 100));
  const coGrand = coSubtotal + coTax;
  const coBalance = Math.max(0, coGrand - (checkOutTarget?.deposit_paid || 0));

  const todayIso = todayLuandaISO();
  const tomorrowIso = addDaysISO(todayIso, 1);

  const groupedArrivals = (() => {
    const sorted = [...arrivals].sort((a, b) => a.check_in_date.localeCompare(b.check_in_date));
    const groups = new Map<string, { title: string; dateLabel: string; highlight: boolean; items: Reservation[] }>();
    for (const r of sorted) {
      const key = r.check_in_date.slice(0, 10);
      if (!groups.has(key)) {
        let title = 'Chegada prevista';
        let highlight = false;
        if (key === todayIso) {
          title = 'Chega hoje';
          highlight = true;
        } else if (key === tomorrowIso) {
          title = 'Chega amanhã';
        } else if (key < todayIso) {
          title = 'Chegada em atraso';
          highlight = true;
        }
        groups.set(key, {
          title,
          dateLabel: formatDayMonthPT(key),
          highlight,
          items: [],
        });
      }
      groups.get(key)!.items.push(r);
    }
    return Array.from(groups.values());
  })();

  const groupedStays = (() => {
    if (tab === 'inhouse') {
      const sorted = [...inHouse].sort((a, b) => a.expected_check_out_date.localeCompare(b.expected_check_out_date));
      const leavingToday = sorted.filter((s) => s.expected_check_out_date.slice(0, 10) <= todayIso);
      const staying = sorted.filter((s) => s.expected_check_out_date.slice(0, 10) > todayIso);
      const sections: { title: string; dateLabel: string; highlight: boolean; items: Stay[] }[] = [];
      if (leavingToday.length > 0) {
        sections.push({
          title: 'Saída prevista hoje',
          dateLabel: formatDayMonthPT(todayIso),
          highlight: true,
          items: leavingToday,
        });
      }
      if (staying.length > 0) {
        sections.push({
          title: 'Em estadia',
          dateLabel: `${staying.length} ${staying.length === 1 ? 'quarto' : 'quartos'}`,
          highlight: false,
          items: staying,
        });
      }
      return sections;
    }

    return [
      {
        title: 'Check-outs concluídos',
        dateLabel: `${completed.length} ${completed.length === 1 ? 'registo' : 'registos'}`,
        highlight: false,
        items: completed,
      },
    ];
  })();

  return (
    <div className="space-y-7 tabular-nums">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] sm:text-[34px] leading-[1.15] font-semibold tracking-[-0.02em] text-[#14213A] dark:text-white">
            Check-in &amp; Check-out
          </h1>
          <span className="text-[15px] text-[#545C6B] dark:text-slate-400">{formatTodayHeaderPT()}</span>
        </div>
        {canEdit && (
          <button type="button" onClick={openWalkIn} className="hms-btn-primary">
            <Plus className="w-4 h-4" />
            Novo Check-in (Sem Reserva)
          </button>
        )}
      </div>

      {/* Segmented Pill Tabs */}
      <nav
        aria-label="Estado das reservas"
        className="inline-flex flex-wrap gap-1 p-1 bg-[#E8E6DF] dark:bg-white/[0.06] rounded-[14px]"
      >
        {[
          { id: 'arrivals' as const, label: 'Check-ins Previstos', count: arrivals.length },
          { id: 'inhouse' as const, label: 'Em Hospedagem', count: inHouse.length },
          { id: 'completed' as const, label: 'Check-outs Concluídos', count: completed.length },
        ].map((item) => {
          const isActive = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => setTab(item.id)}
              className={`h-11 px-[18px] rounded-[10px] text-sm transition-all whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-white font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                  : 'bg-transparent text-[#454E60] dark:text-slate-400 hover:text-[#14213A] dark:hover:text-white font-medium'
              }`}
            >
              {item.label}
              <span
                className={`ml-2 ${
                  isActive ? 'text-[#8A6420] dark:text-[#D1AC66]' : 'text-[#545C6B] dark:text-slate-500'
                }`}
              >
                {item.count}
              </span>
            </button>
          );
        })}
      </nav>

      {loading ? (
        <div className="h-48 rounded-[18px] bg-white/80 dark:bg-[#0C1424] border border-[#DEDBD2] dark:border-white/[0.08] animate-pulse" />
      ) : activeCount === 0 ? (
        <div className="p-14 text-center rounded-[18px] bg-white dark:bg-[#0C1424] border border-[#DEDBD2] dark:border-white/[0.08]">
          <p className="text-sm font-medium text-[#454E60] dark:text-slate-300">Sem registos nesta secção.</p>
        </div>
      ) : tab === 'arrivals' ? (
        <div className="space-y-7">
          {groupedArrivals.map((section) => (
            <section key={section.title + section.dateLabel} className="space-y-3">
              <h2 className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                {section.title}{' '}
                <span className="font-normal text-[#545C6B] dark:text-slate-400">· {section.dateLabel}</span>
              </h2>

              <div className="space-y-4">
                {section.items.map((r) => {
                  const nights = diffDays(r.check_in_date, r.check_out_date);
                  const total = Math.max(0, r.total_room_amount || 0);
                  const paid = Math.max(0, r.deposit_paid || 0);
                  const remaining = Math.max(0, total - paid);
                  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 1000) / 10) : 0;

                  return (
                    <article
                      key={r.id}
                      className="flex flex-col sm:flex-row bg-white dark:bg-[#0C1424] border border-[#DEDBD2] dark:border-white/[0.08] rounded-[18px] overflow-hidden"
                    >
                      <div
                        className={`sm:w-[148px] shrink-0 p-6 flex flex-col justify-center gap-0.5 ${
                          section.highlight
                            ? 'bg-[#14213A] text-white'
                            : 'bg-[#ECEAE4] dark:bg-white/[0.04] text-[#14213A] dark:text-white'
                        }`}
                      >
                        <span
                          className={`text-[13px] ${
                            section.highlight ? 'text-[#C3CAD8]' : 'text-[#454E60] dark:text-slate-400'
                          }`}
                        >
                          Quarto
                        </span>
                        <span className="text-[46px] leading-[1.05] font-semibold tracking-[-0.03em]">
                          {r.room_number}
                        </span>
                        <span
                          className={`text-[13px] ${
                            section.highlight ? 'text-[#E9C27A]' : 'text-[#745318] dark:text-[#D1AC66]'
                          }`}
                        >
                          {r.category_name}
                        </span>
                      </div>

                      <div className="flex-1 min-w-0 p-5 sm:px-6 sm:py-[22px] flex flex-col gap-[18px]">
                        <div className="flex flex-wrap justify-between items-start gap-2.5">
                          <div className="flex flex-col gap-1">
                            {onOpenGuest && r.guest_id ? (
                              <button
                                type="button"
                                onClick={() => onOpenGuest(r.guest_id!)}
                                className="text-left text-[22px] font-semibold tracking-[-0.01em] text-[#14213A] dark:text-white hover:text-[#8A6420] dark:hover:text-[#D1AC66] leading-tight cursor-pointer"
                              >
                                {r.guest_name}
                              </button>
                            ) : (
                              <h3 className="text-[22px] font-semibold tracking-[-0.01em] text-[#14213A] dark:text-white leading-tight">
                                {r.guest_name}
                              </h3>
                            )}
                            <span className="text-sm text-[#545C6B] dark:text-slate-400">
                              {[r.guest_doc, r.guest_phone, r.code].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {(r.channel === 'Online' || r.booking_source === 'Site Público') && (
                              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300">
                                Online
                              </span>
                            )}
                            <span
                              className={`px-3 py-1.5 rounded-full text-[13px] font-semibold shrink-0 ${getStatusPillClass(
                                r.status,
                              )}`}
                            >
                              {r.status}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-x-12 gap-y-5 items-start">
                          <div className="flex flex-col gap-1">
                            <span className="text-[13px] text-[#545C6B] dark:text-slate-400">
                              Estadia · {nights} {nights === 1 ? 'noite' : 'noites'}
                            </span>
                            <span className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                              {formatStayRangePT(r.check_in_date, r.check_out_date)}
                            </span>
                          </div>

                          <div className="flex flex-col gap-1">
                            <span className="text-[13px] text-[#545C6B] dark:text-slate-400">Consumos extra</span>
                            <span className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                              {formatCurrency(r.charges_total || 0, settings)}
                            </span>
                          </div>

                          <div className="flex-1 min-w-[220px] flex flex-col gap-1.5">
                            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-[#545C6B] dark:text-slate-400">
                              <span>
                                Sinal {formatCurrency(paid, settings)} de {formatCurrency(total, settings)}
                              </span>
                              {paid <= 0 ? (
                                <span className="font-semibold text-[#9A3412] dark:text-orange-400">Sem sinal</span>
                              ) : remaining <= 0 ? (
                                <span className="font-semibold text-[#1F5C38] dark:text-emerald-400">Pago</span>
                              ) : (
                                <span className="font-semibold text-[#14213A] dark:text-white">
                                  Falta {formatCurrency(remaining, settings)}
                                </span>
                              )}
                            </div>
                            <div className="h-1.5 rounded-full bg-[#E8E6DF] dark:bg-white/[0.08] overflow-hidden">
                              {pct > 0 && (
                                <div
                                  className="h-full rounded-full bg-[#A87B2F] dark:bg-[#D1AC66] transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 justify-end border-t border-[#ECEAE4] dark:border-white/[0.07] pt-4">
                          {onOpenReservation && (
                            <button
                              type="button"
                              onClick={() => onOpenReservation(r.id)}
                              className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                            >
                              Ver Reserva
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => exportCheckInSheetPDF(r, settings)}
                            className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                          >
                            Resumo PDF
                          </button>

                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openCheckIn(r)}
                              className={`h-11 px-6 border border-[#14213A] rounded-[10px] text-sm font-semibold hover:brightness-95 transition-all cursor-pointer ${
                                section.highlight
                                  ? 'bg-[#14213A] text-white dark:bg-[#D1AC66] dark:border-[#D1AC66] dark:text-[#060B14]'
                                  : 'bg-white text-[#14213A] dark:bg-transparent dark:border-white/20 dark:text-white'
                              }`}
                            >
                              Realizar Check-in
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-7">
          {groupedStays.map((section) => (
            <section key={section.title + section.dateLabel} className="space-y-3">
              <h2 className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                {section.title}{' '}
                <span className="font-normal text-[#545C6B] dark:text-slate-400">· {section.dateLabel}</span>
              </h2>

              <div className="space-y-4">
                {section.items.map((s) => {
                  const checkInIso = s.check_in_at.slice(0, 10);
                  const nights = diffDays(checkInIso, s.expected_check_out_date);
                  const total = Math.max(0, s.total_room_amount || 0);
                  const paid = Math.max(0, s.deposit_paid || 0);
                  const remaining = Math.max(0, total - paid);
                  const pct = total > 0 ? Math.min(100, Math.round((paid / total) * 1000) / 10) : 0;

                  return (
                    <article
                      key={s.id}
                      className="flex flex-col sm:flex-row bg-white dark:bg-[#0C1424] border border-[#DEDBD2] dark:border-white/[0.08] rounded-[18px] overflow-hidden"
                    >
                      <div
                        className={`sm:w-[148px] shrink-0 p-6 flex flex-col justify-center gap-0.5 ${
                          section.highlight
                            ? 'bg-[#14213A] text-white'
                            : 'bg-[#ECEAE4] dark:bg-white/[0.04] text-[#14213A] dark:text-white'
                        }`}
                      >
                        <span
                          className={`text-[13px] ${
                            section.highlight ? 'text-[#C3CAD8]' : 'text-[#454E60] dark:text-slate-400'
                          }`}
                        >
                          Quarto
                        </span>
                        <span className="text-[46px] leading-[1.05] font-semibold tracking-[-0.03em]">
                          {s.room_number}
                        </span>
                        <span
                          className={`text-[13px] ${
                            section.highlight ? 'text-[#E9C27A]' : 'text-[#745318] dark:text-[#D1AC66]'
                          }`}
                        >
                          {s.category_name}
                        </span>
                      </div>

                      <div className="flex-1 min-w-0 p-5 sm:px-6 sm:py-[22px] flex flex-col gap-[18px]">
                        <div className="flex flex-wrap justify-between items-start gap-2.5">
                          <div className="flex flex-col gap-1">
                            {onOpenGuest ? (
                              <button
                                type="button"
                                onClick={() => onOpenGuest(s.primary_guest_id)}
                                className="text-left text-[22px] font-semibold tracking-[-0.01em] text-[#14213A] dark:text-white hover:text-[#8A6420] dark:hover:text-[#D1AC66] leading-tight cursor-pointer"
                              >
                                {s.primary_guest_name}
                              </button>
                            ) : (
                              <h3 className="text-[22px] font-semibold tracking-[-0.01em] text-[#14213A] dark:text-white leading-tight">
                                {s.primary_guest_name}
                              </h3>
                            )}
                            <span className="text-sm text-[#545C6B] dark:text-slate-400">
                              {[
                                s.primary_guest_doc,
                                s.primary_guest_phone,
                                s.stay_code,
                                s.reservation_code ? `Res. ${s.reservation_code}` : 'Check-in Direto',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </div>
                          <span
                            className={`px-3 py-1.5 rounded-full text-[13px] font-semibold shrink-0 ${getStatusPillClass(
                              s.status,
                            )}`}
                          >
                            {s.status === 'Ativa' ? 'Em hospedagem' : 'Concluída'}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-x-12 gap-y-5 items-start">
                          <div className="flex flex-col gap-1">
                            <span className="text-[13px] text-[#545C6B] dark:text-slate-400">
                              Estadia · {nights} {nights === 1 ? 'noite' : 'noites'}
                            </span>
                            <span className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                              {formatStayRangePT(checkInIso, s.expected_check_out_date)}
                            </span>
                          </div>

                          <div className="flex flex-col gap-1">
                            <span className="text-[13px] text-[#545C6B] dark:text-slate-400">Consumos extra</span>
                            <span className="text-[15px] font-semibold text-[#14213A] dark:text-white">
                              {formatCurrency(s.charges_total || 0, settings)}
                            </span>
                          </div>

                          <div className="flex-1 min-w-[220px] flex flex-col gap-1.5">
                            <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-[#545C6B] dark:text-slate-400">
                              <span>
                                Sinal {formatCurrency(paid, settings)} de {formatCurrency(total, settings)}
                              </span>
                              {paid <= 0 ? (
                                <span className="font-semibold text-[#9A3412] dark:text-orange-400">Sem sinal</span>
                              ) : remaining <= 0 ? (
                                <span className="font-semibold text-[#1F5C38] dark:text-emerald-400">Pago</span>
                              ) : (
                                <span className="font-semibold text-[#14213A] dark:text-white">
                                  Falta {formatCurrency(remaining, settings)}
                                </span>
                              )}
                            </div>
                            <div className="h-1.5 rounded-full bg-[#E8E6DF] dark:bg-white/[0.08] overflow-hidden">
                              {pct > 0 && (
                                <div
                                  className="h-full rounded-full bg-[#A87B2F] dark:bg-[#D1AC66] transition-all"
                                  style={{ width: `${pct}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 justify-end border-t border-[#ECEAE4] dark:border-white/[0.07] pt-4">
                          {tab === 'completed' && s.check_out_at && (
                            <span className="mr-auto text-xs text-[#545C6B] dark:text-slate-400">
                              Saída: {formatDateTimePT(s.check_out_at)}
                            </span>
                          )}

                          {s.reservation_id && onOpenReservation && (
                            <button
                              type="button"
                              onClick={() => onOpenReservation(s.reservation_id!)}
                              className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                            >
                              Reserva {s.reservation_code}
                            </button>
                          )}

                          {onOpenRegistrationCard && (
                            <button
                              type="button"
                              onClick={() =>
                                onOpenRegistrationCard({
                                  cardId: s.reg_card_id || undefined,
                                  stayId: s.id,
                                  reservationId: s.reservation_id || undefined,
                                  guestId: s.primary_guest_id,
                                })
                              }
                              className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                            >
                              {s.reg_number ? `Ficha ${s.reg_number}` : 'Ficha de Registo A4'}
                            </button>
                          )}

                          {canEdit && tab === 'inhouse' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setChargeTarget(s);
                                  setChargeForm({ source: 'Lavandaria', description: '', quantity: 1, unit_price: 5000 });
                                }}
                                className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                              >
                                Lançar Serviço
                              </button>
                              <button
                                type="button"
                                onClick={() => openCheckOut(s)}
                                className="h-11 px-6 border border-[#14213A] dark:border-[#D1AC66] rounded-[10px] bg-[#14213A] dark:bg-[#D1AC66] text-white dark:text-[#060B14] text-sm font-semibold hover:brightness-95 transition-all cursor-pointer"
                              >
                                Realizar Check-out
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Check-in Modal */}
      <Modal
        open={!!checkInTarget}
        onClose={() => setCheckInTarget(null)}
        title={checkInTarget ? `Check-in — ${checkInTarget.code}` : ''}
        subtitle={checkInTarget ? `Hóspede: ${checkInTarget.guest_name}` : ''}
        size="md"
        footer={
          <>
            <button type="button" onClick={() => setCheckInTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="checkin-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A processar...' : 'Confirmar Check-in'}
            </button>
          </>
        }
      >
        <form id="checkin-form" onSubmit={submitCheckIn} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Atribuir Quarto</label>
              <select
                value={checkInForm.room_id}
                onChange={(e) => setCheckInForm({ ...checkInForm, room_id: Number(e.target.value) })}
                className="hms-input"
              >
                {rooms
                  .filter((rm) => rm.status === 'Disponível' || rm.status === 'Reservado' || rm.id === checkInTarget?.room_id)
                  .map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      Quarto {rm.number} ({rm.category_name} · {rm.status})
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="hms-label">Nacionalidade</label>
              <input
                type="text"
                value={checkInForm.nationality}
                onChange={(e) => setCheckInForm({ ...checkInForm, nationality: e.target.value })}
                className="hms-input"
              />
            </div>
            <div>
              <label className="hms-label">Tipo de Documento</label>
              <select
                value={checkInForm.doc_type}
                onChange={(e) => setCheckInForm({ ...checkInForm, doc_type: e.target.value })}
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
                value={checkInForm.doc_number}
                onChange={(e) => setCheckInForm({ ...checkInForm, doc_number: e.target.value })}
                className="hms-input font-mono"
              />
            </div>
          </div>

          <div>
            <label className="hms-label">Acompanhantes (separados por vírgula)</label>
            <input
              type="text"
              value={checkInForm.companionsText}
              onChange={(e) => setCheckInForm({ ...checkInForm, companionsText: e.target.value })}
              placeholder="Ex.: Maria Santos, Pedro Santos"
              className="hms-input"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Sinal / Adiantamento (AOA)</label>
              <input
                type="number"
                min={0}
                value={checkInForm.deposit_now}
                onChange={(e) => setCheckInForm({ ...checkInForm, deposit_now: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Método de Pagamento</label>
              <select
                value={checkInForm.payment_method}
                onChange={(e) => setCheckInForm({ ...checkInForm, payment_method: e.target.value })}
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

      {/* Check-out Folio Modal */}
      <Modal
        open={!!checkOutTarget}
        onClose={() => setCheckOutTarget(null)}
        title={checkOutTarget ? `Check-out — Quarto ${checkOutTarget.room_number}` : ''}
        subtitle={checkOutTarget ? `${checkOutTarget.primary_guest_name} · ${checkOutTarget.stay_code}` : ''}
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setCheckOutTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="checkout-form" disabled={saving} className="hms-btn-primary">
              <Receipt className="w-3.5 h-3.5" />
              {saving ? 'A faturar...' : 'Concluir Check-out e Emitir Fatura PDF'}
            </button>
          </>
        }
      >
        {checkOutTarget && (
          <form id="checkout-form" onSubmit={submitCheckOut} className="space-y-5">
            <div className="rounded-xl border border-slate-200/80 dark:border-white/[0.08] overflow-hidden text-xs">
              <div className="bg-[#FAFAF8] dark:bg-white/[0.02] px-4 py-2.5 font-semibold uppercase tracking-[0.06em] text-[11px] text-slate-500">
                Resumo de Consumos &amp; Noites
              </div>
              <div className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                <div className="px-4 py-2.5 flex justify-between tabular-nums">
                  <span>
                    Hospedagem ({coNights} noite(s) × {formatCurrency(checkOutTarget.nightly_rate, settings)})
                  </span>
                  <span className="font-mono font-semibold">{formatCurrency(coRoomGross, settings)}</span>
                </div>
                {folioCharges.map((c) => (
                  <div key={c.id} className="px-4 py-2.5 flex justify-between tabular-nums">
                    <span>
                      {c.source}: {c.description} ({c.quantity}x)
                    </span>
                    <span className="font-mono font-semibold">{formatCurrency(c.total_amount, settings)}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              <div>
                <label className="hms-label">Serviço Adicional</label>
                <input
                  type="text"
                  value={checkOutForm.extra_charge_desc}
                  onChange={(e) => setCheckOutForm({ ...checkOutForm, extra_charge_desc: e.target.value })}
                  placeholder="Ex.: Consumo Minibar"
                  className="hms-input"
                />
              </div>
              <div>
                <label className="hms-label">Valor Adicional</label>
                <input
                  type="number"
                  min={0}
                  value={checkOutForm.extra_charge_amount}
                  onChange={(e) => setCheckOutForm({ ...checkOutForm, extra_charge_amount: Number(e.target.value) })}
                  className="hms-input font-mono"
                />
              </div>
              <div>
                <label className="hms-label">Desconto Extra</label>
                <input
                  type="number"
                  min={0}
                  value={checkOutForm.extra_discount}
                  onChange={(e) => setCheckOutForm({ ...checkOutForm, extra_discount: Number(e.target.value) })}
                  className="hms-input font-mono"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08] space-y-1.5 text-xs tabular-nums">
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Subtotal após descontos</span>
                <span className="font-mono">{formatCurrency(coSubtotal, settings)}</span>
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>IVA ({settings.tax_rate}%)</span>
                <span className="font-mono">{formatCurrency(coTax, settings)}</span>
              </div>
              <div className="flex justify-between font-semibold text-slate-900 dark:text-white pt-1.5 border-t border-slate-200/75 dark:border-white/[0.07]">
                <span>Total Geral da Fatura</span>
                <span className="font-mono">{formatCurrency(coGrand, settings)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                <span>Sinais já liquidados</span>
                <span className="font-mono">- {formatCurrency(checkOutTarget.deposit_paid, settings)}</span>
              </div>
              <div className="flex justify-between text-sm font-semibold text-[#B3883F] dark:text-[#D1AC66] pt-1">
                <span>Valor Remanescente a Pagar</span>
                <span className="font-mono">{formatCurrency(coBalance, settings)}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="hms-label">Valor Pago Agora (AOA)</label>
                <input
                  type="number"
                  min={0}
                  value={checkOutForm.payment_amount}
                  onChange={(e) => setCheckOutForm({ ...checkOutForm, payment_amount: Number(e.target.value) })}
                  className="hms-input font-mono"
                />
              </div>
              <div>
                <label className="hms-label">Método de Pagamento</label>
                <select
                  value={checkOutForm.payment_method}
                  onChange={(e) => setCheckOutForm({ ...checkOutForm, payment_method: e.target.value })}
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

            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={checkOutForm.send_to_housekeeping}
                onChange={(e) => setCheckOutForm({ ...checkOutForm, send_to_housekeeping: e.target.checked })}
                className="rounded border-slate-300"
              />
              Marcar quarto como &quot;Em limpeza&quot; antes de disponibilizar (caso contrário passa diretamente para &quot;Disponível&quot;, salvo manutenção)
            </label>
          </form>
        )}
      </Modal>

      {/* Walk-in Direct Check-in Modal (Cenário B - Sem Reserva) */}
      <Modal
        open={walkInOpen}
        onClose={() => setWalkInOpen(false)}
        title="Novo Check-in Direto (Sem Reserva)"
        subtitle="Cria automaticamente a hospedagem, ocupa o quarto e gera a ficha de registo."
        size="lg"
        footer={
          <>
            <button type="button" onClick={() => setWalkInOpen(false)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="walkin-form" disabled={saving} className="hms-btn-primary">
              {saving ? 'A processar...' : 'Confirmar Check-in Direto'}
            </button>
          </>
        }
      >
        <form id="walkin-form" onSubmit={submitWalkIn} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="hms-label mb-0">Hóspede</label>
                <button
                  type="button"
                  onClick={() => setWalkInQuickGuest(!walkInQuickGuest)}
                  className="text-[11px] font-medium text-[#B3883F] dark:text-[#D1AC66] hover:underline"
                >
                  {walkInQuickGuest ? 'Fechar registo rápido' : '+ Novo Hóspede'}
                </button>
              </div>
              <select
                required
                value={walkInForm.guest_id}
                onChange={(e) => setWalkInForm({ ...walkInForm, guest_id: Number(e.target.value) })}
                className="hms-input"
              >
                <option value={0}>Selecionar hóspede...</option>
                {guests.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.full_name} ({g.doc_type}: {g.doc_number})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="hms-label">Quarto Disponível</label>
              <select
                required
                value={walkInForm.room_id}
                onChange={(e) => {
                  const rId = Number(e.target.value);
                  const rm = rooms.find((r) => r.id === rId);
                  setWalkInForm({
                    ...walkInForm,
                    room_id: rId,
                    nightly_rate: rm ? rm.price_per_night : walkInForm.nightly_rate,
                  });
                }}
                className="hms-input"
              >
                <option value={0}>Selecionar quarto...</option>
                {rooms
                  .filter((rm) => rm.status === 'Disponível')
                  .map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      Quarto {rm.number} ({rm.category_name}) — {formatCurrency(rm.price_per_night, settings)}/noite
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {walkInQuickGuest && (
            <div className="p-3.5 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="hms-label">Nome Completo</label>
                <input
                  type="text"
                  value={walkInNewGuest.full_name}
                  onChange={(e) => setWalkInNewGuest({ ...walkInNewGuest, full_name: e.target.value })}
                  className="hms-input"
                />
              </div>
              <div>
                <label className="hms-label">Documento</label>
                <input
                  type="text"
                  value={walkInNewGuest.doc_number}
                  onChange={(e) => setWalkInNewGuest({ ...walkInNewGuest, doc_number: e.target.value })}
                  className="hms-input font-mono"
                />
              </div>
              <div>
                <label className="hms-label">Telefone</label>
                <input
                  type="text"
                  value={walkInNewGuest.phone}
                  onChange={(e) => setWalkInNewGuest({ ...walkInNewGuest, phone: e.target.value })}
                  className="hms-input font-mono"
                />
              </div>
              <button type="button" onClick={submitWalkInQuickGuest} className="hms-btn-primary py-2">
                Registar
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="hms-label">Saída Prevista</label>
              <input
                type="date"
                required
                min={addDaysISO(todayLuandaISO(), 1)}
                value={walkInForm.expected_check_out_date}
                onChange={(e) => setWalkInForm({ ...walkInForm, expected_check_out_date: e.target.value })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Adultos</label>
              <input
                type="number"
                min={1}
                value={walkInForm.adults}
                onChange={(e) => setWalkInForm({ ...walkInForm, adults: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Crianças</label>
              <input
                type="number"
                min={0}
                value={walkInForm.children}
                onChange={(e) => setWalkInForm({ ...walkInForm, children: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Tarifa / Noite</label>
              <input
                type="number"
                min={0}
                value={walkInForm.nightly_rate}
                onChange={(e) => setWalkInForm({ ...walkInForm, nightly_rate: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
          </div>

          <div className="p-3 rounded-xl bg-[#FAFAF8] dark:bg-[#070D19] border border-slate-200/80 dark:border-white/[0.08] space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="hms-label mb-0">Acompanhantes Cadastrados (Opcional)</span>
              <div className="flex items-center gap-2">
                <select
                  value={walkInExtraSelect}
                  onChange={(e) => setWalkInExtraSelect(Number(e.target.value))}
                  className="hms-input py-1.5 text-xs max-w-[220px]"
                >
                  <option value={0}>Selecionar hóspede...</option>
                  {guests
                    .filter((g) => g.id !== walkInForm.guest_id && !walkInForm.additional_guest_ids.includes(g.id))
                    .map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.full_name} ({g.doc_number})
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  disabled={!walkInExtraSelect}
                  onClick={() => {
                    if (walkInExtraSelect && !walkInForm.additional_guest_ids.includes(walkInExtraSelect)) {
                      setWalkInForm((f) => ({
                        ...f,
                        additional_guest_ids: [...f.additional_guest_ids, walkInExtraSelect],
                      }));
                      setWalkInExtraSelect(0);
                    }
                  }}
                  className="hms-btn-secondary py-1.5 text-xs disabled:opacity-40"
                >
                  Adicionar
                </button>
              </div>
            </div>
            {walkInForm.additional_guest_ids.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {walkInForm.additional_guest_ids.map((gid) => {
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
                          setWalkInForm((f) => ({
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Sinal / Adiantamento (AOA)</label>
              <input
                type="number"
                min={0}
                value={walkInForm.deposit_now}
                onChange={(e) => setWalkInForm({ ...walkInForm, deposit_now: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Método de Pagamento</label>
              <select
                value={walkInForm.payment_method}
                onChange={(e) => setWalkInForm({ ...walkInForm, payment_method: e.target.value })}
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

          <div>
            <label className="hms-label">Observações</label>
            <textarea
              rows={2}
              value={walkInForm.notes}
              onChange={(e) => setWalkInForm({ ...walkInForm, notes: e.target.value })}
              className="hms-input"
            />
          </div>
        </form>
      </Modal>

      {/* Launch Room Charge Modal */}
      <Modal
        open={!!chargeTarget}
        onClose={() => setChargeTarget(null)}
        title={chargeTarget ? `Lançar Serviço — Quarto ${chargeTarget.room_number}` : ''}
        size="sm"
        footer={
          <>
            <button type="button" onClick={() => setChargeTarget(null)} className="hms-btn-secondary">
              Cancelar
            </button>
            <button type="submit" form="charge-form" disabled={saving} className="hms-btn-primary">
              Adicionar à Conta
            </button>
          </>
        }
      >
        <form id="charge-form" onSubmit={submitCharge} className="space-y-3.5">
          <div>
            <label className="hms-label">Serviço</label>
            <select
              value={chargeForm.source}
              onChange={(e) => setChargeForm({ ...chargeForm, source: e.target.value })}
              className="hms-input"
            >
              <option value="Lavandaria">Lavandaria</option>
              <option value="Eventos">Eventos / Sala</option>
              <option value="Restaurante">Restaurante</option>
              <option value="Bar">Bar</option>
              <option value="Outros Serviços">Outros Serviços</option>
            </select>
          </div>
          <div>
            <label className="hms-label">Descrição</label>
            <input
              type="text"
              required
              value={chargeForm.description}
              onChange={(e) => setChargeForm({ ...chargeForm, description: e.target.value })}
              placeholder="Ex.: Lavagem e engomadoria de fato"
              className="hms-input"
            />
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="hms-label">Quantidade</label>
              <input
                type="number"
                min={1}
                value={chargeForm.quantity}
                onChange={(e) => setChargeForm({ ...chargeForm, quantity: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
            <div>
              <label className="hms-label">Preço Unit. (AOA)</label>
              <input
                type="number"
                min={100}
                value={chargeForm.unit_price}
                onChange={(e) => setChargeForm({ ...chargeForm, unit_price: Number(e.target.value) })}
                className="hms-input font-mono"
              />
            </div>
          </div>
        </form>
      </Modal>
    </div>
  );
};
