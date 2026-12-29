import { localTime } from '../../lib/time.ts';

const ZONE = 'Europe/Madrid';
export const euros = (value: number) => `${value.toLocaleString('es-ES', { useGrouping: 'always' })} €`;
export const kilometres = (value: number | null) => (value === null ? 'km por confirmar' : `${value.toLocaleString('es-ES', { useGrouping: 'always' })} km`);
export const measure = (value: number | null, unit: string) =>
  value === null ? 'por confirmar' : `${value.toLocaleString('es-ES', unit === 'cm' ? { minimumFractionDigits: 1 } : {})} ${unit}`;
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('es-ES', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });

function daysAgo(iso: string, now: Date): number {
  const dayNumber = (date: Date) => Math.round(Date.parse(`${localTime(date, ZONE).date}T00:00:00Z`) / 86_400_000);
  return dayNumber(now) - dayNumber(new Date(iso));
}

export function day(iso: string, now = new Date()): string {
  const days = daysAgo(iso, now);
  if (days <= 0) return 'hoy';
  if (days === 1) return 'ayer';
  if (days < 7) return `hace ${days} días`;
  const sameYear = localTime(now, ZONE).date.slice(0, 4) === localTime(new Date(iso), ZONE).date.slice(0, 4);
  return new Date(iso).toLocaleDateString('es-ES', { timeZone: ZONE, day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** "26 dic 2026 (hace 3 días)" */
export function fullDate(iso: string, now = new Date()): string {
  const date = new Date(iso).toLocaleDateString('es-ES', { timeZone: ZONE, day: 'numeric', month: 'short', year: 'numeric' });
  return daysAgo(iso, now) < 7 ? `${date} (${day(iso, now)})` : date;
}

/** Los enlaces vienen de fuera: solo se aceptan direcciones web normales. */
export const safeUrl = (url: string | null): string | null => (url && /^https?:\/\//i.test(url) ? url : null);
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
