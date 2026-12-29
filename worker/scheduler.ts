import { searchMinutes, type Config } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { localTime, parseClock } from '../lib/time.ts';
import type { RunSummary } from '../lib/types.ts';
import { dueAlarms, fireAlarm, GRACE_MINUTES } from './alarms.ts';
import type { Push } from './push.ts';
import { isRunning } from './search.ts';

const TICK_MS = 30_000;
const MAX_FAILED_RUNS = 3;
const RETRY_MINUTES = 20;
/** Una alarma no espera a la búsqueda más allá de este margen. */
const MAX_WAIT_MINUTES = GRACE_MINUTES - 10;

/** Toca buscar si hoy no se ha buscado aún desde la hora prevista, o si nunca se ha buscado. */
export function needsSearch(db: Db, config: Config, now: Date): boolean {
  const { zona_horaria } = config.notifications;
  if (!db.prepare('SELECT 1 FROM runs LIMIT 1').get()) return true;
  const local = localTime(now, zona_horaria);
  const start = searchMinutes(config.notifications);
  if (local.minutes < start) return false;
  const runs = db.prepare('SELECT status, started_at FROM runs WHERE local_date = ? ORDER BY id').all(local.date)
    .filter((run) => localTime(new Date(String(run.started_at)), zona_horaria).minutes >= start);
  if (runs.length === 0) return true;
  if (runs.some((run) => run.status !== 'error') || runs.length >= MAX_FAILED_RUNS) return false;
  return now.getTime() - Date.parse(String(runs.at(-1)!.started_at)) >= RETRY_MINUTES * 60_000;
}

/** "revisando": no hay ninguna búsqueda en marcha, pero sí la revisión de fuentes, que también lee portales. */
export type SearchRequest = 'iniciada' | 'buscando' | 'revisando';

export interface SchedulerOptions {
  db: Db;
  push: Push;
  loadConfig: () => Config;
  search: (config: Config) => Promise<RunSummary>;
  review: (config: Config) => Promise<unknown>;
  now?: () => Date;
  log?: (message: string) => void;
}

export function createScheduler({ db, push, loadConfig, search, review, now = () => new Date(), log = console.log }: SchedulerOptions) {
  let job: Promise<void> | null = null;
  let searching = false;

  async function run(config: Config, withReview: boolean) {
    searching = true;
    try {
      const { activeListings, newListings } = await search(config);
      log(`Búsqueda terminada: ${activeListings} coches en la lista, ${newListings} nuevos.`);
    } finally {
      searching = false;
    }
    if (withReview) await review(config);
  }

  /** Solo hay un trabajo a la vez: dos juntos gastarían el doble de memoria. */
  function launch(config: Config, withReview: boolean) {
    job = run(config, withReview).catch((error) => log(`Falló la búsqueda${withReview ? ' o la revisión de fuentes' : ''}: ${(error as Error).message}`)).finally(() => { job = null; });
  }

  /** Búsqueda pedida desde la app. No espera a que termine ni revisa las fuentes. */
  function searchNow(): SearchRequest {
    if (searching || isRunning(db, now())) return 'buscando';
    if (job) return 'revisando';
    launch(loadConfig(), false);
    return 'iniciada';
  }

  async function tick() {
    const config = loadConfig();
    if (!job && needsSearch(db, config, now())) launch(config, true);
    const local = localTime(now(), config.notifications.zona_horaria);
    for (const alarm of dueAlarms(db, config.notifications, local)) {
      if (searching && local.minutes - parseClock(alarm.hora) < MAX_WAIT_MINUTES) continue;
      const body = await fireAlarm(db, push, alarm, config.notifications, now());
      log(`Alarma "${alarm.nombre}": ${body ?? 'sin novedades, no suena'}`);
    }
  }

  return {
    tick,
    searchNow,
    idle: () => job ?? Promise.resolve(),
    start() {
      // Una búsqueda a medias al arrancar es de un proceso que ya no existe.
      db.prepare("UPDATE runs SET status = 'error', error = 'se interrumpió', finished_at = ? WHERE status = 'en_curso'").run(now().toISOString());
      const safeTick = () => tick().catch((error) => log(`Falló el planificador: ${(error as Error).message}`));
      void safeTick();
      return setInterval(safeTick, TICK_MS);
    },
  };
}
