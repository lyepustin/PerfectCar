import { CRITERIA, type Config } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { isNearby } from '../worker/fit.ts';
import type { Ad, Equipment, Fit, FitItem, RunSummary } from '../lib/types.ts';

export const VIEWS = ['todos', 'cumplen', 'nuevos', 'cerca', 'favoritos', 'retirados'] as const;
export type View = (typeof VIEWS)[number];
export const SORTS = ['reciente', 'precio', 'cercania', 'preferencias'] as const;
export type Sort = (typeof SORTS)[number];
export const PAGE_SIZE = 20;

export interface Listing {
  id: number; title: string; /** Primer anuncio del coche en su portal. */ url: string; year: number | null; km: number | null;
  priceCash: number | null; priceCashConfirmed: boolean; priceFinanced: number | null; previousPrice: number | null; priceChangedAt: string | null;
  city: string | null; province: string | null; photo: string | null; photos: string[];
  publishedAt: string; publishedEstimated: boolean; firstSeenAt: string; lastSeenAt: string; goneAt: string | null;
  equipment: Equipment; fit: Fit; meets: boolean; active: boolean; isNew: boolean; isFavorite: boolean; modelId: string;
}
export interface Link { portal: string; url: string; active: boolean; city: string | null }
export interface Run { startedAt: string; finishedAt: string | null; status: string; error: string | null; summary: RunSummary | null }

type Row = Record<string, unknown>;
const text = (value: unknown) => (value === null || value === undefined ? null : String(value));
const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));

/** Momento de la primera búsqueda del último día con búsqueda: lo visto desde entonces es nuevo. */
function newSince(db: Db): string {
  const row = db.prepare(`
    SELECT MIN(started_at) AS at FROM runs WHERE status IN ('ok', 'incompleta')
      AND local_date = (SELECT MAX(local_date) FROM runs WHERE status IN ('ok', 'incompleta'))`).get();
  return text(row?.at) ?? '9999';
}

const UNKNOWN: FitItem = { state: 'por_confirmar', value: 'por confirmar' };
/** Un coche de un modelo que ya no se busca conserva el encaje de su día, que puede no tener los criterios de hoy. */
const toFit = (value: unknown): Fit => {
  const saved = JSON.parse(String(value)) as Partial<Fit>;
  return Object.fromEntries(CRITERIA.map((criterion) => [criterion, saved[criterion] ?? UNKNOWN])) as Fit;
};

const toListing = (row: Row, since: string): Listing => ({
  id: Number(row.id), title: String(row.title), url: String(row.url), year: number(row.year), km: number(row.km), modelId: String(row.model_id),
  priceCash: number(row.price_cash), priceCashConfirmed: row.price_cash_confirmed === 1, priceFinanced: number(row.price_financed),
  previousPrice: number(row.previous_price), priceChangedAt: text(row.price_changed_at),
  city: text(row.city), province: text(row.province), photo: text(row.photo_url), photos: JSON.parse(String(row.photos)) as string[],
  publishedAt: String(row.published_at), publishedEstimated: row.published_estimated === 1,
  firstSeenAt: String(row.first_seen_at), lastSeenAt: String(row.last_seen_at), goneAt: text(row.gone_at),
  equipment: JSON.parse(String(row.equipment)) as Equipment, fit: toFit(row.fit),
  meets: row.meets === 1, active: row.status === 'activo',
  isNew: row.baseline === 0 && String(row.first_seen_at) >= since, isFavorite: row.favorite === 1,
});

const FILTERS: Record<View, string> = {
  todos: "status = 'activo'",
  cumplen: "status = 'activo' AND meets = 1",
  nuevos: "status = 'activo' AND baseline = 0 AND first_seen_at >= :since",
  cerca: "status = 'activo' AND json_extract(fit, '$.distancia.state') = 'si'",
  favoritos: 'id IN (SELECT listing_id FROM favorites)',
  retirados: "status = 'desaparecido'",
};
const FAVORITE = 'EXISTS (SELECT 1 FROM favorites WHERE listing_id = listings.id) AS favorite';

/** Va delante del orden por fecha, que decide los empates. */
const ORDERS: Record<Sort, string> = {
  reciente: '',
  precio: 'price_cash IS NULL, price_cash,',
  // El encaje guarda la distancia como texto, "35 km": CAST se queda con el número.
  cercania: `COALESCE(json_extract(fit, '$.distancia.state'), 'por_confirmar') = 'por_confirmar', CAST(json_extract(fit, '$.distancia.value') AS INTEGER),`,
  preferencias: `(SELECT COUNT(*) FROM json_each(listings.fit) WHERE key IN (${CRITERIA.map((criterion) => `'${criterion}'`).join(', ')}) AND json_extract(value, '$.state') = 'si') DESC,`,
};

export function listListings(db: Db, view: View, page: number, sort: Sort = 'reciente'): Listing[] {
  const since = newSince(db);
  const recent = view === 'retirados' ? 'gone_at DESC, id DESC' : 'published_at DESC, id DESC';
  const query = db.prepare(`SELECT *, ${FAVORITE} FROM listings WHERE ${FILTERS[view]} ORDER BY ${ORDERS[sort]} ${recent} LIMIT :limit OFFSET :offset`);
  return query.all({ ...(view === 'nuevos' ? { since } : {}), limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }).map((row) => toListing(row, since));
}

export function countListings(db: Db): Record<View, number> {
  const since = newSince(db);
  return Object.fromEntries(VIEWS.map((view) => [
    view, Number(db.prepare(`SELECT COUNT(*) AS n FROM listings WHERE ${FILTERS[view]}`).get(view === 'nuevos' ? { since } : {})!.n),
  ])) as Record<View, number>;
}

export function getListing(db: Db, id: number): { listing: Listing; links: Link[] } | null {
  const row = db.prepare(`SELECT *, ${FAVORITE} FROM listings WHERE id = ?`).get(id);
  if (!row) return null;
  const links = db.prepare("SELECT portal, url, active, json_extract(ad, '$.city') AS city FROM listing_links WHERE listing_id = ? ORDER BY active DESC, id").all(id)
    .map((link) => ({ portal: String(link.portal), url: String(link.url), active: link.active === 1, city: text(link.city) }));
  return { listing: toListing(row, newSince(db)), links };
}

export const favoriteIds = (db: Db): number[] => db.prepare('SELECT listing_id FROM favorites').all().map((row) => Number(row.listing_id));

export function setFavorite(db: Db, id: number, favorite: boolean): boolean {
  if (!db.prepare('SELECT 1 FROM listings WHERE id = ?').get(id)) return false;
  if (favorite) db.prepare('INSERT OR IGNORE INTO favorites (listing_id, created_at) VALUES (?, ?)').run(id, new Date().toISOString());
  else db.prepare('DELETE FROM favorites WHERE listing_id = ?').run(id);
  return true;
}

const toRun = (row: Row): Run => ({
  startedAt: String(row.started_at), finishedAt: text(row.finished_at), status: String(row.status), error: text(row.error),
  summary: row.summary ? JSON.parse(String(row.summary)) as RunSummary : null,
});
export const lastRun = (db: Db): Run | null => {
  const row = db.prepare("SELECT * FROM runs WHERE status != 'en_curso' ORDER BY id DESC LIMIT 1").get();
  return row ? toRun(row) : null;
};

export interface SourceCheck { name: string; url: string; result: string; message: string; date: string }
/** Última revisión de cada fuente o candidata que sigue en la configuración. */
export function latestChecks(db: Db, config: Config): SourceCheck[] {
  const known = new Set([...config.sources, ...config.candidates].map((source) => source.id));
  return db.prepare(`
    SELECT source_id, name, url, result, message, local_date FROM source_checks
    WHERE id IN (SELECT MAX(id) FROM source_checks GROUP BY source_id) ORDER BY id`).all()
    .filter((row) => known.has(String(row.source_id)))
    .map((row) => ({ name: String(row.name), url: String(row.url), result: String(row.result), message: String(row.message), date: String(row.local_date) }));
}

/** Concesionarios de la zona con coches de los modelos buscados: pistas para nuevas fuentes. */
export function nearbySellers(db: Db, config: Config): string[] {
  const sellers = new Set<string>();
  for (const row of db.prepare('SELECT ad FROM listing_links WHERE active = 1').all()) {
    const ad = JSON.parse(String(row.ad)) as Ad;
    const place = { city: ad.city ?? null, province: ad.province ?? null, postalCode: ad.postalCode ?? null };
    if (ad.seller && isNearby(place, config.preferences.zona)) sellers.add(ad.seller);
  }
  return [...sellers].sort((a, b) => a.localeCompare(b, 'es'));
}
