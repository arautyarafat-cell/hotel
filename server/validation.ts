import { HttpError } from './auth.ts';

export function parsePositiveIntId(raw: unknown, label = 'Identificador'): number {
  const num = typeof raw === 'number' ? raw : Number(String(raw ?? '').trim());
  if (!Number.isInteger(num) || num <= 0) {
    throw new HttpError(400, `${label} inválido.`);
  }
  return num;
}

export function parseNonNegativeNumber(raw: unknown, label: string, fallback = 0): number {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    throw new HttpError(400, `${label} deve ser um valor numérico igual ou superior a zero.`);
  }
  return num;
}

export function parsePositiveNumber(raw: unknown, label: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw new HttpError(400, `${label} deve ser um valor numérico superior a zero.`);
  }
  return num;
}

export function parseNumberInRange(
  raw: unknown,
  min: number,
  max: number,
  label: string,
  fallback?: number,
): number {
  if ((raw === undefined || raw === null || raw === '') && fallback !== undefined) {
    return fallback;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    throw new HttpError(400, `${label} deve estar entre ${min} e ${max}.`);
  }
  return num;
}

export function isIsoDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}
