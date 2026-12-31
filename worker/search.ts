import type { Config, Source } from '../lib/config.ts';
import { transaction, type Db } from '../lib/db.ts';
import { localTime } from '../lib/time.ts';
import type { Ad, RunSummary, SourceReport, SourceStatus } from '../lib/types.ts';
import { adapters } from './adapters/index.ts';
import type { Adapter, QueryResult } from './adapters/types.ts';
import { mergeAd } from './extract.ts';
import { BlockedError, createHttp, describeError, type Http } from './http.ts';
import type { CochesMcp } from './mcp.ts';
import { matchAd } from './match.ts';
import { tidyAd } from './tidy.ts';
import { insertAds, knownLinks, refreshAll, refreshListing, retireMissing, updateLink, type FoundAd } from './store.ts';

/** Fichas nuevas que se abren por portal y día. Las que sobren se completan al día siguiente. */
const MAX_DETAILS = 300;

interface SourceOutcome { source: Source; report: SourceReport; found: FoundAd[]; completeKeys: string[]; allKeys: string[] }

interface SearchOptions {
  http?: Http;
  now?: () => Date;
  log?: (message: string) => void;
  adapters?: Record<string, Adapter>;
  mcp?: CochesMcp;
  /** false: un portal detrás de otro. Tarda más, pero gasta menos memoria. */
  parallel?: boolean;
}

const emptyReport = (source: Source): SourceReport => ({
  id: source.id, name: source.nombre, status: 'ok', message: null, pages: 0, read: 0, admitted: 0, added: 0, gone: 0, rejected: {},
});

function statusOf(queries: QueryResult[]): { status: SourceStatus; message: string | null } {
  const failed = queries.filter((q) => q.error);
  const message = [...new Set(failed.map((q) => q.error))].join('; ') || null;
  const anyRead = queries.some((q) => q.pages > 0);
  if (queries.some((q) => q.blocked)) return { status: anyRead ? 'parcial' : 'bloqueada', message };
  if (failed.length === 0) return { status: 'ok', message: null };
  return { status: anyRead ? 'parcial' : 'error', message };
}

/** Lee una fuente entera. Nunca lanza: si falla, lo cuenta en su informe. */
async function readSource(db: Db, source: Source, config: Config, http: Http, available: Record<string, Adapter>, mcp?: CochesMcp): Promise<SourceOutcome> {
  const report = emptyReport(source);
  const outcome: SourceOutcome = { source, report, found: [], completeKeys: [], allKeys: [] };
  const adapter = available[source.adaptador ?? ''];
  if (!adapter) {
    Object.assign(report, { status: 'error', message: `no existe el adaptador "${source.adaptador}"` });
    return outcome;
  }
  try {
    if (source.pausa_segundos) http.slowDown(source.url, source.pausa_segundos);
    const known = knownLinks(db, source.id);
    const queries = await adapter.search({ source, vehicles: config.vehicles, http, preferences: config.preferences, mcp });
    Object.assign(report, statusOf(queries));
    const notes = [...new Set(queries.map((query) => query.note).filter((note): note is string => !!note))];
    if (notes.length) report.message = [report.message, ...notes].filter(Boolean).join('; ');
    report.pages = queries.reduce((sum, q) => sum + q.pages, 0);

    // Un listado que siempre traía coches y hoy sale vacío huele a cambio en la web, no a que se vendieran todos.
    const readIds = new Set(queries.flatMap((q) => q.ads.map((ad) => ad.externalId)));
    if (readIds.size === 0 && known.size >= 3 && report.status === 'ok') {
      Object.assign(report, { status: 'error', message: 'hoy no devuelve ningún anuncio y antes sí: puede haber cambiado su web' });
      return outcome;
    }
    outcome.allKeys = queries.map((q) => q.key);
    outcome.completeKeys = queries.filter((q) => q.complete).map((q) => q.key);

    const seen = new Set<string>();
    let details = 0;
    let detailsBlocked = false;
    for (const query of queries) {
      for (const listed of query.ads) {
        if (seen.has(listed.externalId)) continue;
        seen.add(listed.externalId);
        report.read++;
        const previous = known.get(listed.externalId);
        // El sitio que se leyó en la ficha otro día completa lo que el listado no dice.
        let ad: Ad = tidyAd({
          ...listed,
          postalCode: listed.postalCode ?? previous?.ad.postalCode,
          position: listed.position ?? previous?.ad.position,
        });
        let result = matchAd(ad, config.vehicles, config.preferences);
        const priceMoved = previous && ad.priceAdvertised != null && ad.priceAdvertised !== previous.ad.priceAdvertised;
        let detailed = false;
        if ('vehicle' in result && adapter.detail && !detailsBlocked && details < MAX_DETAILS && (!previous?.detailed || priceMoved)) {
          details++;
          try {
            ad = tidyAd(mergeAd(ad, await adapter.detail(ad, http)));
            detailed = true;
            result = matchAd(ad, config.vehicles, config.preferences);
          } catch (error) {
            // Sin ficha, el anuncio entra igual con lo que decía el listado.
            detailsBlocked = error instanceof BlockedError;
          }
        }
        if ('rejected' in result) {
          report.rejected[result.rejected] = (report.rejected[result.rejected] ?? 0) + 1;
          continue;
        }
        if (result.unplaced) {
          report.rejected['sin ubicación clara'] = (report.rejected['sin ubicación clara'] ?? 0) + 1;
          continue;
        }
        report.admitted++;
        outcome.found.push({ ad, vehicle: result.vehicle, sourceId: source.id, portal: source.nombre, queryKey: query.key, detailed });
      }
    }
    if (detailsBlocked && !report.message) report.message = 'deja leer el listado, pero no las fichas';
  } catch (error) {
    Object.assign(report, { status: 'error', message: describeError(error) });
    outcome.completeKeys = [];
  }
  return outcome;
}

/** Vuelca a la base de datos todo lo leído, en una sola transacción. */
function applyOutcomes(db: Db, outcomes: SourceOutcome[], config: Config, now: string, baseline: boolean): RunSummary {
  const activeIds = () => new Set(db.prepare("SELECT id FROM listings WHERE status = 'activo'").all().map((row) => Number(row.id)));
  const before = activeIds();
  let priceDrops = 0;
  const pending: { outcome: SourceOutcome; ads: FoundAd[] }[] = [];

  // Primero lo conocido y las bajas; así un coche republicado encuentra libre su ficha de siempre.
  for (const outcome of outcomes) {
    const { source, found, report } = outcome;
    const known = knownLinks(db, source.id);
    const touched = new Set<number>();
    const fresh: FoundAd[] = [];
    for (const item of found) {
      const link = known.get(item.ad.externalId);
      if (!link) { fresh.push(item); continue; }
      updateLink(db, link, item, now);
      touched.add(link.listingId);
    }
    const retired = retireMissing(db, source.id, { ...outcome, seenIds: new Set(found.map((item) => item.ad.externalId)) });
    report.gone = retired.length;
    for (const id of retired) touched.add(id);
    for (const id of touched) if (refreshListing(db, id, config, now).priceDropped) priceDrops++;
    pending.push({ outcome, ads: fresh });
  }

  const added: number[] = [];
  for (const { outcome, ads } of pending) {
    const created = insertAds(db, ads, config, now, baseline);
    outcome.report.added = created.length;
    added.push(...created);
  }

  const after = activeIds();
  const countMatching = db.prepare('SELECT meets FROM listings WHERE id = ?');
  const reports = outcomes.map((o) => o.report);
  return {
    sources: reports,
    read: reports.reduce((sum, r) => sum + r.read, 0),
    admitted: reports.reduce((sum, r) => sum + r.admitted, 0),
    newListings: added.length,
    newMatching: added.filter((id) => countMatching.get(id)?.meets === 1).length,
    priceDrops,
    gone: [...before].filter((id) => !after.has(id)).length,
    activeListings: after.size,
  };
}

let running: Promise<RunSummary> | null = null;

/** Pasado este tiempo, una búsqueda sin terminar es de un proceso que se cortó, no una en marcha. */
const MAX_RUN_MS = 3 * 3_600_000;
/** Mira la base de datos y no este proceso, porque también se puede buscar con `npm run search`. */
export const isRunning = (db: Db, now = new Date()): boolean =>
  db.prepare("SELECT 1 FROM runs WHERE status = 'en_curso' AND started_at > ? LIMIT 1").get(new Date(now.getTime() - MAX_RUN_MS).toISOString()) !== undefined;

/** Búsqueda completa. Si ya hay una en marcha, espera a esa. */
export function runSearch(db: Db, config: Config, options: SearchOptions = {}): Promise<RunSummary> {
  running ??= search(db, config, options).finally(() => { running = null; });
  return running;
}

async function search(db: Db, config: Config, { http = createHttp(), now = () => new Date(), log = () => {}, adapters: available = adapters, mcp, parallel = process.env.SEARCH_PARALLEL !== 'off' }: SearchOptions) {
  const started = now();
  const date = localTime(started, config.notifications.zona_horaria).date;
  // Lo que entra en la primera búsqueda ya estaba publicado: no son novedades.
  const baseline = db.prepare("SELECT 1 FROM runs WHERE status IN ('ok', 'incompleta') LIMIT 1").get() === undefined;
  const runId = db.prepare('INSERT INTO runs (local_date, started_at) VALUES (?, ?)').run(date, started.toISOString()).lastInsertRowid;
  try {
    const readOne = async (source: Source) => {
      const outcome = await readSource(db, source, config, http, available, mcp);
      const { status, read, admitted, message } = outcome.report;
      log(`${source.nombre}: ${status}, ${read} leídos, ${admitted} admitidos${message ? ` (${message})` : ''}`);
      return outcome;
    };
    const active = config.sources.filter((s) => s.activa);
    const outcomes: SourceOutcome[] = [];
    if (parallel) outcomes.push(...await Promise.all(active.map(readOne)));
    else for (const source of active) outcomes.push(await readOne(source));
    const summary = transaction(db, () => {
      refreshAll(db, config, now().toISOString());
      return applyOutcomes(db, outcomes, config, now().toISOString(), baseline);
    });
    const status = summary.sources.every((s) => s.status === 'error' || s.status === 'bloqueada') ? 'error'
      : summary.sources.every((s) => s.status === 'ok') ? 'ok' : 'incompleta';
    db.prepare('UPDATE runs SET finished_at = ?, status = ?, summary = ? WHERE id = ?')
      .run(now().toISOString(), status, JSON.stringify(summary), runId);
    return summary;
  } catch (error) {
    db.prepare("UPDATE runs SET finished_at = ?, status = 'error', error = ? WHERE id = ?")
      .run(now().toISOString(), describeError(error), runId);
    throw error;
  }
}

