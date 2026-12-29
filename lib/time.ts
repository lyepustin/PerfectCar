export const WEEKDAYS = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

export interface LocalTime {
  /** AAAA-MM-DD */
  date: string;
  weekday: Weekday;
  /** Minutos desde medianoche. */
  minutes: number;
}

export function localTime(instant: Date, timeZone: string): LocalTime {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(instant).map((p) => [p.type, p.value]),
  );
  const date = `${parts.year}-${parts.month}-${parts.day}`;
  const dayIndex = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  return { date, weekday: WEEKDAYS[dayIndex]!, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

export function parseClock(clock: string): number {
  const [hours, minutes] = clock.split(':').map(Number);
  return hours! * 60 + minutes!;
}

export function formatClock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

/** Convierte una fecha de un portal a ISO, o null si no se entiende o es absurda. */
export function toIso(value: unknown, now = new Date()): string | null {
  if (value === null || value === undefined || value === '') return null;
  // Autohero usa el formato compacto 20261215T132435.000Z.
  const text = String(value).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/, '$1-$2-$3T$4:$5:$6');
  const date = typeof value === 'number' ? new Date(value < 1e12 ? value * 1000 : value) : new Date(text);
  const time = date.getTime();
  if (Number.isNaN(time) || time < Date.UTC(2015, 0) || time > now.getTime() + 86_400_000) return null;
  return date.toISOString();
}
