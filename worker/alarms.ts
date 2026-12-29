import type { Alarm, Notifications } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { localTime, parseClock, type LocalTime } from '../lib/time.ts';
import type { Push } from './push.ts';

/** Si el servicio estaba parado a la hora justa, el aviso aún sale durante este rato. */
export const GRACE_MINUTES = 60;
const DAY_MS = 86_400_000;

export const alarmKey = (alarm: Alarm) => `${alarm.nombre}|${alarm.hora}`;

export function dueAlarms(db: Db, notifications: Notifications, now: LocalTime): Alarm[] {
  const sent = db.prepare('SELECT 1 FROM alarm_log WHERE alarm_key = ? AND local_date = ?');
  return notifications.alarmas.filter((alarm) => {
    const late = now.minutes - parseClock(alarm.hora);
    return alarm.activa
      && (alarm.dias === 'todos' || alarm.dias.includes(now.weekday))
      && late >= 0 && late < GRACE_MINUTES
      && !sent.get(alarmKey(alarm), now.date);
  });
}

/** Coches que cumplen y han aparecido desde la última vez que sonó esta alarma. */
export function countNew(db: Db, alarm: Alarm, now: Date): number {
  const last = db.prepare('SELECT MAX(sent_at) AS at FROM alarm_log WHERE alarm_key = ?').get(alarmKey(alarm))?.at;
  const oldest = new Date(now.getTime() - 7 * DAY_MS).toISOString();
  const since = last ? [String(last), oldest].sort().at(-1)! : new Date(now.getTime() - DAY_MS).toISOString();
  const row = db.prepare("SELECT COUNT(*) AS n FROM listings WHERE status = 'activo' AND meets = 1 AND baseline = 0 AND first_seen_at > ?").get(since);
  return Number(row!.n);
}

export function alarmText(count: number, searchedToday: boolean): string {
  if (count === 1) return 'He encontrado 1 vehículo nuevo que cumple tus condiciones.';
  if (count > 1) return `He encontrado ${count} vehículos nuevos que cumplen tus condiciones.`;
  return searchedToday
    ? 'Hoy no hay vehículos nuevos que cumplan tus condiciones.'
    : 'Hoy no he podido completar la búsqueda. Abre la app para ver el informe.';
}

export async function fireAlarm(db: Db, push: Push, alarm: Alarm, notifications: Notifications, now: Date): Promise<string | null> {
  const { date } = localTime(now, notifications.zona_horaria);
  const count = countNew(db, alarm, now);
  const searchedToday = db.prepare("SELECT 1 FROM runs WHERE local_date = ? AND status IN ('ok', 'incompleta')").get(date) !== undefined;
  const skip = count === 0 && searchedToday && alarm.si_no_hay_novedades === 'saltar';
  const body = skip ? null : alarmText(count, searchedToday);
  // Se anota antes de enviar: es preferible perder un aviso a que suene dos veces.
  db.prepare('INSERT INTO alarm_log (alarm_key, local_date, sent_at, message) VALUES (?, ?, ?, ?)').run(alarmKey(alarm), date, now.toISOString(), body);
  if (body === null) return null;
  const { sent } = await push.sendAll({ title: 'PerfectCar', body, path: '' });
  db.prepare('UPDATE alarm_log SET delivered = ? WHERE alarm_key = ? AND local_date = ?').run(sent, alarmKey(alarm), date);
  return body;
}
