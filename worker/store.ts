import type { Config, Vehicle } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import type { Ad, Equipment } from '../lib/types.ts';
import { computeFit, meetsConditions } from './fit.ts';
import { matchAd } from './match.ts';
import { mergeAd } from './extract.ts';
import { normalize } from '../lib/text.ts';
import { carTitle } from './tidy.ts';

export interface FoundAd { ad: Ad; vehicle: Vehicle; sourceId: string; portal: string; queryKey: string; detailed: boolean }

interface LinkRow {
  id: number; listing_id: number; source_id: string; portal: string; url: string; ad: string;
  active: number; first_seen_at: string; last_seen_at: string;
}
interface ListingRow {
  id: number; model_id: string; price_cash: number | null; price_cash_confirmed: number;
  previous_price: number | null; price_changed_at: string | null; first_seen_at: string; status: string; gone_at: string | null;
}
interface Candidate { id: number; km: number | null; price_cash: number | null; price_financed: number | null; city: string | null; province: string | null; same_source: number }

const RELIST_WINDOW_MS = 30 * 86_400_000;
/** Si un portal lleva tanto sin poder leerse, sus anuncios ya no son de fiar. */
const STALE_MS = 14 * 86_400_000;

const first = <T>(values: (T | null | undefined)[]): T | null => values.find((v) => v !== null && v !== undefined && v !== '') ?? null;
const lowest = (values: (number | null | undefined)[]): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number');
  return known.length ? Math.min(...known) : null;
};

/** Junta los anuncios de un mismo coche en una sola ficha. */
function combine(ads: Ad[]) {
  const confirmed = lowest(ads.map((ad) => ad.priceCash));
  const equipment: Equipment = {};
  for (const ad of ads) Object.assign(equipment, ad.equipment);
  // La foto principal sale del anuncio con más fotos: suele ser el mejor cuidado.
  const photos = [...ads].sort((a, b) => (b.photos?.length ?? 0) - (a.photos?.length ?? 0))[0]?.photos ?? [];
  // Ciudad y provincia salen del mismo anuncio, para no mezclar dos sitios.
  const place = ads.find((ad) => ad.city && ad.province) ?? ads.find((ad) => ad.city || ad.province);
  return {
    unregistered: ads.some((ad) => ad.unregistered),
    year: first(ads.map((ad) => ad.year)),
    km: first(ads.map((ad) => ad.km)),
    priceCash: confirmed ?? lowest(ads.map((ad) => ad.priceAdvertised)),
    priceCashConfirmed: confirmed !== null,
    priceFinanced: lowest(ads.map((ad) => ad.priceFinanced)),
    city: place?.city ?? null,
    province: place?.province ?? null,
    postalCode: place?.postalCode ?? null,
    position: place?.position ?? null,
    color: first(ads.map((ad) => ad.color)),
    heightCm: first(ads.map((ad) => ad.heightCm)),
    lengthCm: first(ads.map((ad) => ad.lengthCm)),
    trunkL: first(ads.map((ad) => ad.trunkL)),
    publishedAt: ads.map((ad) => ad.publishedAt).filter((d): d is string => !!d).sort()[0] ?? null,
    equipment,
    photos,
  };
}

/** Recalcula una ficha a partir de sus anuncios vivos (o de los últimos, si ya no queda ninguno). */
export function refreshListing(db: Db, listingId: number, config: Config, now: string): { priceDropped: boolean } {
  const listing = db.prepare('SELECT * FROM listings WHERE id = ?').get(listingId) as unknown as ListingRow;
  const links = db.prepare('SELECT * FROM listing_links WHERE listing_id = ? ORDER BY id').all(listingId) as unknown as LinkRow[];
  const alive = links.filter((link) => link.active);
  const used = alive.length ? alive : links;
  const main = used[0]!;
  const ads = used.map((link) => JSON.parse(link.ad) as Ad);
  const car = combine(ads);
  const vehicle = config.vehicles.find((v) => v.id === listing.model_id);
  // Si el modelo ya no se busca, la ficha se retira.
  const active = alive.length > 0 && vehicle !== undefined;
  const fit = vehicle && computeFit(car, vehicle, config.preferences);

  const comparable = listing.price_cash !== null && car.priceCash !== null && Boolean(listing.price_cash_confirmed) === car.priceCashConfirmed;
  const changed = comparable && car.priceCash !== listing.price_cash;
  const priceDropped = changed && car.priceCash! < listing.price_cash!;

  db.prepare(`
    UPDATE listings SET title = ?, portal = ?, url = ?, year = ?, km = ?, price_cash = ?, price_cash_confirmed = ?,
      price_financed = ?, previous_price = ?, price_changed_at = ?, city = ?, province = ?, color = ?, photo_url = ?,
      photos = ?, height_cm = ?, length_cm = ?, trunk_l = ?, published_at = ?, published_estimated = ?, last_seen_at = ?,
      equipment = ?, fit = COALESCE(?, fit), meets = ?, status = ?, gone_at = ?
    WHERE id = ?`).run(
    vehicle ? carTitle(ads[0]!.title, vehicle) : ads[0]!.title, main.portal, main.url, car.year, car.km, car.priceCash, Number(car.priceCashConfirmed),
    car.priceFinanced, changed ? listing.price_cash : listing.previous_price, changed ? now : listing.price_changed_at,
    car.city, car.province, car.color, car.photos[0] ?? null,
    JSON.stringify(car.photos), car.heightCm, car.lengthCm, car.trunkL,
    car.publishedAt ?? listing.first_seen_at, Number(car.publishedAt === null),
    links.map((link) => link.last_seen_at).sort().at(-1)!,
    JSON.stringify(car.equipment), fit ? JSON.stringify(fit) : null, Number(!!fit && meetsConditions(fit, config.preferences)),
    active ? 'activo' : 'desaparecido', active ? null : listing.gone_at ?? now,
    listingId,
  );
  return { priceDropped };
}

/** Un anuncio guardado deja de valer si cambian los criterios, se apaga su fuente o hace mucho que no se ve. */
function stillWanted(link: LinkRow, config: Config, now: string): boolean {
  const source = config.sources.find((s) => s.id === link.source_id);
  const match = matchAd(JSON.parse(link.ad) as Ad, config.vehicles, config.preferences);
  return source?.activa === true && 'vehicle' in match && !match.unplaced && Date.parse(now) - Date.parse(link.last_seen_at) < STALE_MS;
}

/** Vuelve a aplicar los ficheros de config a todo lo guardado. */
export const refreshAll = (db: Db, config: Config, now: string) => {
  const retire = db.prepare('UPDATE listing_links SET active = 0 WHERE id = ?');
  for (const link of db.prepare('SELECT * FROM listing_links WHERE active = 1').all() as unknown as LinkRow[]) {
    if (!stillWanted(link, config, now)) retire.run(link.id);
  }
  for (const { id } of db.prepare('SELECT id FROM listings').all()) refreshListing(db, Number(id), config, now);
};

const closeTo = (a: number, b: number, ratio: number) => Math.abs(a - b) <= Math.max(a, b) * ratio;

/**
 * Busca si un anuncio nuevo es un coche que ya está en la lista por otro portal,
 * o por el mismo si lo han vuelto a publicar.
 */
export function findSameCar(db: Db, found: FoundAd, now: string): number | null {
  const { ad, vehicle, sourceId } = found;
  if (!ad.year || ad.km === null || ad.km === undefined) return null;
  const prices = [ad.priceCash, ad.priceFinanced, ad.priceAdvertised].filter((p): p is number => typeof p === 'number');
  const recent = new Date(Date.parse(now) - RELIST_WINDOW_MS).toISOString();
  const candidates = db.prepare(`
    SELECT id, km, price_cash, price_financed, city, province,
      EXISTS (SELECT 1 FROM listing_links WHERE listing_id = listings.id AND source_id = ? AND active = 1) AS same_source
    FROM listings WHERE model_id = ? AND year = ? AND km IS NOT NULL AND (status = 'activo' OR gone_at > ?)`)
    .all(sourceId, vehicle.id, ad.year, recent) as unknown as Candidate[];

  let best: { id: number; distance: number } | null = null;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate.km! - ad.km);
    const samePlace = sharePlace(ad, candidate);
    const nearlyNew = Math.min(candidate.km!, ad.km) < 1000;
    let kmMatch: boolean;
    // Los km 0 son idénticos entre sí: solo se unen si coinciden los km y el sitio, y nunca en un mismo portal.
    if (nearlyNew) kmMatch = distance === 0 && samePlace === true && !candidate.same_source;
    // Las cadenas anuncian un mismo coche en varios de sus centros: se une si km y precio son idénticos.
    else if (candidate.same_source || samePlace === false) kmMatch = distance === 0;
    else kmMatch = distance <= Math.max(500, ad.km * 0.01);
    const known = [candidate.price_cash, candidate.price_financed].filter((p): p is number => typeof p === 'number');
    // Con los mismos km en el mismo sitio, la diferencia suele ser precio al contado frente a financiado.
    const tolerance = candidate.same_source ? 0 : distance === 0 && samePlace ? 0.1 : 0.03;
    const priceMatch = prices.some((a) => known.some((b) => closeTo(a, b, tolerance)));
    if (kmMatch && priceMatch && (!best || distance < best.distance)) best = { id: candidate.id, distance };
  }
  return best?.id ?? null;
}

/** null si faltan datos para comparar. */
function sharePlace(a: Pick<Ad, 'city' | 'province'>, b: Candidate): boolean | null {
  const [cityA, cityB, provinceA, provinceB] = [a.city, b.city, a.province, b.province].map((v) => normalize(v ?? ''));
  if (provinceA && provinceB) return provinceA === provinceB;
  if (cityA && cityB) return cityA === cityB ? true : null;
  return null;
}

/** Guarda anuncios que aún no estaban. Devuelve cuántos coches y cuántos anuncios son nuevos. */
export function insertAds(db: Db, found: FoundAd[], config: Config, now: string, baseline: boolean) {
  const createListing = db.prepare(`
    INSERT INTO listings (model_id, title, portal, url, published_at, first_seen_at, last_seen_at, baseline, fit)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}')`);
  const createLink = db.prepare(`
    INSERT INTO listing_links (listing_id, source_id, portal, external_id, query_key, url, ad, detailed, first_seen_at, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const newListings: number[] = [];
  for (const item of found) {
    const { ad, vehicle, portal } = item;
    let listingId = findSameCar(db, item, now);
    if (listingId === null) {
      listingId = Number(createListing.run(vehicle.id, ad.title, portal, ad.url, now, now, now, Number(baseline)).lastInsertRowid);
      newListings.push(listingId);
    }
    createLink.run(listingId, item.sourceId, portal, ad.externalId, item.queryKey, ad.url, JSON.stringify(ad), Number(item.detailed), now, now);
    refreshListing(db, listingId, config, now);
  }
  return newListings;
}

export function knownLinks(db: Db, sourceId: string): Map<string, { id: number; listingId: number; ad: Ad; detailed: boolean }> {
  const rows = db.prepare('SELECT id, listing_id, external_id, ad, detailed FROM listing_links WHERE source_id = ?').all(sourceId);
  return new Map(rows.map((row) => [String(row.external_id), {
    id: Number(row.id), listingId: Number(row.listing_id), ad: JSON.parse(String(row.ad)) as Ad, detailed: row.detailed === 1,
  }]));
}

const LIST_PRICES = ['priceAdvertised', 'priceCash', 'priceFinanced'] as const;

/** Actualiza un anuncio ya conocido con la lectura de hoy. */
export function updateLink(db: Db, link: { id: number; ad: Ad; detailed: boolean }, found: FoundAd, now: string) {
  const merged = mergeAd(link.ad, found.ad);
  // Un precio anunciado distinto deja sin valor el precio al contado que se leyó en la ficha.
  const moved = found.ad.priceAdvertised != null && found.ad.priceAdvertised !== link.ad.priceAdvertised;
  if (moved && !found.detailed) for (const key of LIST_PRICES) merged[key] = found.ad[key] ?? null;
  db.prepare('UPDATE listing_links SET ad = ?, url = ?, portal = ?, query_key = ?, detailed = ?, active = 1, last_seen_at = ? WHERE id = ?')
    .run(JSON.stringify(merged), found.ad.url, found.portal, found.queryKey, Number(found.detailed || (link.detailed && !moved)), now, link.id);
}

/** Da de baja los anuncios que ya no salen en los listados leídos enteros. */
export function retireMissing(db: Db, sourceId: string, { completeKeys, allKeys, seenIds }: { completeKeys: string[]; allKeys: string[]; seenIds: Set<string> }): number[] {
  const affected: number[] = [];
  const rows = db.prepare('SELECT id, listing_id, external_id, query_key FROM listing_links WHERE source_id = ? AND active = 1').all(sourceId);
  const retire = db.prepare('UPDATE listing_links SET active = 0 WHERE id = ?');
  for (const row of rows) {
    const key = String(row.query_key);
    // Si la búsqueda que lo encontró ya no se hace, basta con que las de ahora se hayan leído enteras.
    const covered = allKeys.includes(key) ? completeKeys.includes(key) : completeKeys.length === allKeys.length && allKeys.length > 0;
    if (seenIds.has(String(row.external_id)) || !covered) continue;
    retire.run(row.id!);
    affected.push(Number(row.listing_id));
  }
  return affected;
}
