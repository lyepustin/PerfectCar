import { SEEN_IN_LATEST_SEARCH } from '../app/data.ts';
import type { Alarm, Notifications } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { localTime, parseClock, type LocalTime } from '../lib/time.ts';
import type { Push } from './push.ts';

/** Si el servicio estaba parado a la hora justa, el aviso aún sale durante este rato. */
export const GRACE_MINUTES = 60;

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

const count = (db: Db, sql: string) => Number(db.prepare(sql).get()!.n);

/** Coches que cumplen y los vio por primera vez la última búsqueda terminada, se hayan abierto o no. */
export function countNew(db: Db): number {
  return count(db, `SELECT COUNT(*) AS n FROM listings WHERE meets = 1 AND baseline = 0 AND ${SEEN_IN_LATEST_SEARCH}`);
}

/** Coches que cumplen y nadie ha abierto todavía la ficha ni el anuncio. */
export function countUnreviewed(db: Db): number {
  return count(db, `SELECT COUNT(*) AS n FROM listings WHERE status = 'activo' AND meets = 1
    AND NOT EXISTS (SELECT 1 FROM opened WHERE listing_id = listings.id)`);
}

export function alarmText(found: number, unreviewed: number, searchedToday: boolean): string | null {
  if (found === 1) return 'He encontrado 1 vehículo nuevo que cumple tus condiciones.';
  if (found > 1) return `He encontrado ${found} vehículos nuevos que cumplen tus condiciones.`;
  if (!searchedToday) return 'Hoy no he podido completar la búsqueda. Abre la app para ver el informe.';
  if (unreviewed === 1) return 'Hoy no hay vehículos nuevos. Queda 1 sin revisar.';
  if (unreviewed > 1) return `Hoy no hay vehículos nuevos. Quedan ${unreviewed} sin revisar.`;
  return null;
}

export async function fireAlarm(db: Db, push: Push, alarm: Alarm, notifications: Notifications, now: Date): Promise<string | null> {
  const { date } = localTime(now, notifications.zona_horaria);
  const searchedToday = db.prepare("SELECT 1 FROM runs WHERE local_date = ? AND status IN ('ok', 'incompleta')").get(date) !== undefined;
  const latestToday = db.prepare("SELECT local_date FROM runs WHERE status IN ('ok', 'incompleta') ORDER BY id DESC LIMIT 1").get()?.local_date === date;
  const found = latestToday ? countNew(db) : 0;
  const body = alarmText(found, countUnreviewed(db), searchedToday);
  // Se anota antes de enviar: es preferible perder un aviso a que suene dos veces.
  db.prepare('INSERT INTO alarm_log (alarm_key, local_date, sent_at, message) VALUES (?, ?, ?, ?)').run(alarmKey(alarm), date, now.toISOString(), body);
  if (body === null) return null;
  const { sent } = await push.sendAll({ title: 'PerfectCar', body, path: '' });
  db.prepare('UPDATE alarm_log SET delivered = ? WHERE alarm_key = ? AND local_date = ?').run(sent, alarmKey(alarm), date);
  return body;
}
