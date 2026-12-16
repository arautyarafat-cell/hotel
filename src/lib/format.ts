import type { HotelSettings } from '../types/hms';

export function formatCurrency(
  amountAoa: number,
  settings?: Pick<HotelSettings, 'currency' | 'exchange_rates'>,
): string {
  const currency = settings?.currency || 'AOA';
  const rate = settings?.exchange_rates?.[currency] ?? 1;
  const converted = (Number(amountAoa) || 0) * rate;

  if (currency === 'AOA') {
    return `${new Intl.NumberFormat('pt-PT', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(converted))} AOA`;
  }
  return new Intl.NumberFormat('pt-PT', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(converted);
}

export function formatCurrencyParts(
  amountAoa: number,
  settings?: Pick<HotelSettings, 'currency' | 'exchange_rates'>,
): { value: string; unit: string } {
  const currency = settings?.currency || 'AOA';
  const rate = settings?.exchange_rates?.[currency] ?? 1;
  const converted = (Number(amountAoa) || 0) * rate;
  const decimals = currency === 'AOA' ? 0 : 2;
  const formatted = new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(currency === 'AOA' ? Math.round(converted) : converted);
  return { value: formatted, unit: currency };
}

export function formatDatePT(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const iso = dateStr.slice(0, 10);
  const parts = iso.split('-');
  if (parts.length !== 3) return dateStr;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateTimePT(dateStr: string | null | undefined): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Luanda',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function diffDays(checkIn: string, checkOut: string): number {
  const a = new Date(`${checkIn}T00:00:00Z`).getTime();
  const b = new Date(`${checkOut}T00:00:00Z`).getTime();
  return Math.max(1, Math.round((b - a) / 86400000));
}

export function todayLuandaISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Luanda',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function sanitizeImageUrl(url: string | null | undefined, fallback = ''): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^storage:\/\/(public|private)\/[a-zA-Z0-9._/-]+$/.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return fallback;
}

export function sanitizeDocumentUrl(url: string | null | undefined, fallback = ''): string {
  if (!url) return fallback;
  const trimmed = url.trim();
  if (trimmed.startsWith('/')) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^storage:\/\/(public|private)\/[a-zA-Z0-9._/-]+$/.test(trimmed)) return trimmed;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif)|application\/pdf);base64,/i.test(trimmed)) return trimmed;
  return fallback;
}

