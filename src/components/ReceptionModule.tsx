import React, { useEffect, useState } from 'react';
import { Receipt } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { exportCheckInSheetPDF, exportInvoicePDF } from '../lib/exports';
import { diffDays, formatCurrency, formatDateTimePT, todayLuandaISO } from '../lib/format';
import type { HotelSettings, Invoice, Reservation, Room, RoomCharge } from '../types/hms';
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
    case 'Check-in':
      return 'bg-sky-100/80 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300';
    default:
      return 'bg-[#ECEAE4] text-[#454E60] dark:bg-white/10 dark:text-slate-300';
  }
}

interface ReceptionModuleProps {
  settings: HotelSettings;
  canEdit: boolean;
  onOpenRegistrationCard?: (opts: { guestId?: number; reservationId?: number }) => void;
  onNotify: (type: 'success' | 'error', text: string) => void;
}

export const ReceptionModule: React.FC<ReceptionModuleProps> = ({
  settings,
  canEdit,
  onOpenRegistrationCard,
  onNotify,
}) => {
  const [tab, setTab] = useState<'arrivals' | 'inhouse' | 'completed'>('arrivals');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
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

  const [checkOutTarget, setCheckOutTarget] = useState<Reservation | null>(null);
  const [folioCharges, setFolioCharges] = useState<RoomCharge[]>([]);
  const [checkOutForm, setCheckOutForm] = useState({
    extra_discount: 0,
    extra_charge_desc: '',
    extra_charge_amount: 0,
    payment_amount: 0,
    payment_method: 'Multicaixa',
    notes: '',
  });

  const [chargeTarget, setChargeTarget] = useState<Reservation | null>(null);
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
      const [resv, rms] = await Promise.all([
        apiFetch<{ reservations: Reservation[] }>('/api/reservations'),
        apiFetch<{ rooms: Room[] }>('/api/rooms'),
      ]);
      setReservations(resv.reservations);
      setRooms(rms.rooms);
    } catch (e) {
      onNotify('error', e instanceof Error ? e.message : 'Erro ao carregar receção.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCheckIn = (r: Reservation) => {
    setCheckInTarget(r);
    setCheckInForm({
      room_id: r.room_id,
      doc_type: 'BI',
      doc_number: r.guest_doc || '',
      nationality: 'Angolana',
      companionsText: (r.companions || []).join(', '),
      deposit_now: 0,
      payment_method: settings.payment_methods[0] || 'Multicaixa',
      notes: r.notes || '',
    });
  };

  const submitCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkInTarget) return;
    setSaving(true);
    try {
      await apiFetch('/api/reception/checkin', {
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
      onNotify('success', `Check-in concluído para ${checkInTarget.guest_name}. Quarto ocupado.`);
      setCheckInTarget(null);
      await load();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Erro ao realizar check-in.');
    } finally {
      setSaving(false);
    }
  };

  const openCheckOut = async (r: Reservation) => {
    setCheckOutTarget(r);
    try {
      const folio = await apiFetch<{ charges: RoomCharge[] }>(`/api/reservations/${r.id}/folio`);
      setFolioCharges(folio.charges);
      const nights = diffDays(r.check_in_date, r.check_out_date);
      const roomGross = nights * r.nightly_rate;
      const chargesSum = folio.charges.reduce((s, c) => s + c.total_amount, 0);
      const subtotal = Math.max(0, roomGross + chargesSum - r.discount_amount);
      const tax = Math.round(subtotal * (settings.tax_rate / 100));
      const grand = subtotal + tax;
      const remaining = Math.max(0, grand - r.deposit_paid);
      setCheckOutForm({
        extra_discount: 0,
        extra_charge_desc: '',
        extra_charge_amount: 0,
        payment_amount: remaining,
        payment_method: settings.payment_methods[0] || 'Multicaixa',
        notes: '',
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
      const res = await apiFetch<{ invoice_id: number; doc_number: string }>('/api/reception/checkout', {
        method: 'POST',
        body: JSON.stringify({
          reservation_id: checkOutTarget.id,
          ...checkOutForm,
        }),
      });
      onNotify('success', `Check-out concluído! Fatura ${res.doc_number} emitida e quarto enviado para limpeza.`);
      const invRes = await apiFetch<{ invoices: Invoice[] }>('/api/billing/invoices');
      const createdInv = invRes.invoices.find((i) => i.id === res.invoice_id);
      if (createdInv) exportInvoicePDF(createdInv, settings);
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
        body: JSON.stringify({ reservation_id: chargeTarget.id, ...chargeForm }),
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
  const inHouse = reservations.filter((r) => r.status === 'Check-in');
  const completed = reservations.filter((r) => r.status === 'Check-out');
  const activeList = tab === 'arrivals' ? arrivals : tab === 'inhouse' ? inHouse : completed;

  const coNights = checkOutTarget ? diffDays(checkOutTarget.check_in_date, checkOutTarget.check_out_date) : 1;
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

  const groupedSections = (() => {
    if (tab === 'arrivals') {
      const sorted = [...activeList].sort((a, b) => a.check_in_date.localeCompare(b.check_in_date));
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
    }

    if (tab === 'inhouse') {
      const sorted = [...activeList].sort((a, b) => a.check_out_date.localeCompare(b.check_out_date));
      const leavingToday = sorted.filter((r) => r.check_out_date.slice(0, 10) <= todayIso);
      const staying = sorted.filter((r) => r.check_out_date.slice(0, 10) > todayIso);
      const sections: { title: string; dateLabel: string; highlight: boolean; items: Reservation[] }[] = [];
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
        dateLabel: `${activeList.length} ${activeList.length === 1 ? 'registo' : 'registos'}`,
        highlight: false,
        items: activeList,
      },
    ];
  })();

  return (
    <div className="space-y-7 tabular-nums">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-[30px] sm:text-[34px] leading-[1.15] font-semibold tracking-[-0.02em] text-[#14213A] dark:text-white">
          Check-in &amp; Check-out
        </h1>
        <span className="text-[15px] text-[#545C6B] dark:text-slate-400">{formatTodayHeaderPT()}</span>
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
      ) : activeList.length === 0 ? (
        <div className="p-14 text-center rounded-[18px] bg-white dark:bg-[#0C1424] border border-[#DEDBD2] dark:border-white/[0.08]">
          <p className="text-sm font-medium text-[#454E60] dark:text-slate-300">Sem registos nesta secção.</p>
        </div>
      ) : (
        <div className="space-y-7">
          {groupedSections.map((section) => (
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
                      {/* Left Room Block */}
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

                      {/* Right Content */}
                      <div className="flex-1 min-w-0 p-5 sm:px-6 sm:py-[22px] flex flex-col gap-[18px]">
                        {/* Guest Header */}
                        <div className="flex flex-wrap justify-between items-start gap-2.5">
                          <div className="flex flex-col gap-1">
                            <h3 className="text-[22px] font-semibold tracking-[-0.01em] text-[#14213A] dark:text-white leading-tight">
                              {r.guest_name}
                            </h3>
                            <span className="text-sm text-[#545C6B] dark:text-slate-400">
                              {[r.guest_doc, r.guest_phone, r.code].filter(Boolean).join(' · ')}
                            </span>
                          </div>
                          <span
                            className={`px-3 py-1.5 rounded-full text-[13px] font-semibold shrink-0 ${getStatusPillClass(
                              r.status,
                            )}`}
                          >
                            {r.status}
                          </span>
                        </div>

                        {/* Stay, Charges & Deposit Progress */}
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

                        {/* Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2 justify-end border-t border-[#ECEAE4] dark:border-white/[0.07] pt-4">
                          {tab === 'completed' && r.actual_check_out && (
                            <span className="mr-auto text-xs text-[#545C6B] dark:text-slate-400">
                              Saída: {formatDateTimePT(r.actual_check_out)}
                            </span>
                          )}

                          {onOpenRegistrationCard && (
                            <button
                              type="button"
                              onClick={() => onOpenRegistrationCard({ reservationId: r.id, guestId: r.guest_id })}
                              className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                            >
                              Ficha de Registo A4
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => exportCheckInSheetPDF(r, settings)}
                            className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                          >
                            Resumo PDF
                          </button>

                          {canEdit && tab === 'arrivals' && (
                            <button
                              type="button"
                              onClick={() => openCheckIn(r)}
                              className={`h-11 px-6 border border-[#14213A] rounded-[10px] text-sm font-semibold hover:brightness-95 transition-all cursor-pointer ${
                                section.highlight
                                  ? 'bg-[#14213A] text-white dark:bg-[#D1AC66] dark:border-[#D1AC66] dark:text-[#060B14]'
                                  : 'bg-white text-[#14213A] dark:bg-transparent dark:border-white/20 dark:text-white'
                              }`}
                            >
                              Efetuar Check-in
                            </button>
                          )}

                          {canEdit && tab === 'inhouse' && (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setChargeTarget(r);
                                  setChargeForm({ source: 'Lavandaria', description: '', quantity: 1, unit_price: 5000 });
                                }}
                                className="h-11 px-4 border border-[#CFCBC0] dark:border-white/[0.12] rounded-[10px] bg-white dark:bg-[#0C1424] text-[#14213A] dark:text-slate-200 text-sm font-medium hover:brightness-95 transition-all cursor-pointer"
                              >
                                Lançar Serviço
                              </button>
                              <button
                                type="button"
                                onClick={() => openCheckOut(r)}
                                className="h-11 px-6 border border-[#14213A] dark:border-[#D1AC66] rounded-[10px] bg-[#14213A] dark:bg-[#D1AC66] text-white dark:text-[#060B14] text-sm font-semibold hover:brightness-95 transition-all cursor-pointer"
                              >
                                Efetuar Check-out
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
        subtitle={checkOutTarget ? `${checkOutTarget.guest_name} · ${checkOutTarget.code}` : ''}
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
          </form>
        )}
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
