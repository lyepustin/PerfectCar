import type { Vehicle } from '../../lib/config.ts';
import { townPoint } from '../../lib/places.ts';
import { hasPhrase, normalize, toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import type { Ad } from '../../lib/types.ts';
import type { Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { createCochesMcp, mcpError, type McpItem } from '../mcp.ts';
import { searchPages, withParam, type Adapter, type AdapterContext, type ParsedPage, type QueryResult } from './types.ts';

const ORIGIN = 'https://www.coches.net';
const PROVINCE_NAME: Record<string, string> = { alicante: 'Alicante', murcia: 'Murcia' };

export function parseList(html: string): ParsedPage {
  const match = html.match(/__staticRouterHydrationData = JSON\.parse\(("(?:[^"\\]|\\.)*")\)/);
  if (!match) throw new ParseError('Coches.net ya no trae los datos esperados');
  const routes = Object.values(JSON.parse(JSON.parse(match[1]!)).loaderData ?? {}) as Json[];
  const results = routes.find((route) => route?.initialResults)?.initialResults;
  if (!Array.isArray(results?.items)) throw new ParseError('Coches.net ya no trae la lista de anuncios');
  return {
    totalPages: results.totalPages ?? 1,
    ads: results.items.map((item: Json): Ad => ({
      externalId: String(item.id),
      url: new URL(item.url, ORIGIN).href,
      make: item.make,
      model: item.model,
      title: item.title ?? `${item.make} ${item.model}`,
      year: item.year ?? null,
      km: item.km ?? null,
      fuel: item.fuelType ?? null,
      priceCash: toInt(item.price),
      priceFinanced: toInt(item.financedPrice),
      city: item.location?.cityLiteral ?? null,
      province: item.location?.mainProvince ?? null,
      seller: item.seller?.name ?? null,
      photos: (item.photos ?? []).slice(0, 12).map((photo: string) => `${photo}/840x630cut/`),
      publishedAt: toIso(item.publicationDate ?? item.creationDate),
    })),
  };
}

/** El MCP solo da el pueblo. La provincia sale del nombre o, si el pueblo es de la zona, de la búsqueda. */
export function placeFromMcp(location: string | null | undefined, searched: string): { city: string | null; province: string | null } {
  const city = location?.trim() || null;
  if (!city) return { city: null, province: null };
  const text = normalize(city);
  if (hasPhrase(text, 'alicante') || hasPhrase(text, 'alacant')) return { city, province: 'Alicante' };
  if (hasPhrase(text, 'murcia')) return { city, province: 'Murcia' };
  if (townPoint(city)) return { city, province: PROVINCE_NAME[searched] ?? null };
  return { city, province: null };
}

export function adFromMcp(item: McpItem, searched: string): Ad | null {
  if (item.id == null || !item.url || !item.title) return null;
  const url = new URL(item.url, ORIGIN);
  url.search = '';
  const place = placeFromMcp(item.location, searched);
  return {
    externalId: String(item.id),
    url: url.href,
    make: item.title,
    model: item.title,
    title: item.title,
    year: item.year ?? null,
    km: toInt(item.mileage),
    fuel: item.fuelType ?? null,
    // Misma regla que el listado: el precio que enseña Coches.net cuenta como precio al contado.
    priceCash: toInt(item.priceValue ?? item.price),
    priceFinanced: toInt(item.financedPrice),
    city: place.city,
    province: place.province,
    photos: item.imageUrl ? [item.imageUrl] : [],
  };
}

export function mcpQuery(vehicle: Vehicle, province: string, yearMin: number): string {
  const place = PROVINCE_NAME[province] ?? province;
  return `${vehicle.marca} ${vehicle.modelo} eléctrico de segunda mano en ${place} desde ${yearMin}`;
}

export function mcpJobs(source: AdapterContext['source'], vehicles: Vehicle[]): { vehicle: Vehicle; province: string; key: string }[] {
  const provinces = source.provincias?.length ? source.provincias : ['alicante', 'murcia'];
  const wanted = vehicles.filter((vehicle) => !source.modelos || vehicle.id in source.modelos);
  return wanted.flatMap((vehicle) => provinces.map((province) => ({ vehicle, province, key: `mcp:${vehicle.id}:${province}` })));
}

/** Consulta el MCP por cada modelo y provincia. Un fallo no tira el listado: queda en la nota. */
export async function searchMcp(context: AdapterContext, already: Set<string>): Promise<QueryResult[]> {
  const mcp = context.mcp ?? (process.env.NODE_TEST_CONTEXT ? null : createCochesMcp());
  const jobs = mcpJobs(context.source, context.vehicles);
  if (!mcp) {
    return jobs.map(({ key }) => ({ key, ads: [], pages: 0, complete: false, note: 'MCP: no se consultó en esta prueba' }));
  }
  const yearMin = context.preferences?.filtros.ano_minimo ?? 2023;
  const results: QueryResult[] = [];
  let failed = 0;
  let partial = 0;
  let added = 0;
  let read = 0;
  let firstError: string | null = null;
  for (const job of jobs) {
    const result: QueryResult = { key: job.key, ads: [], pages: 0, complete: false };
    results.push(result);
    try {
      const found = await mcp.searchCars(mcpQuery(job.vehicle, job.province, yearMin));
      result.pages = 1;
      const ads = found.items.map((item) => adFromMcp(item, job.province)).filter((ad): ad is Ad => ad !== null);
      read += ads.length;
      const fresh = ads.filter((ad) => !already.has(ad.externalId));
      for (const ad of fresh) already.add(ad.externalId);
      result.ads = fresh;
      added += fresh.length;
      if (found.totalResults > found.items.length) partial++;
      else result.complete = true;
    } catch (error) {
      failed++;
      firstError ??= mcpError(error);
    }
  }
  const summary = mcpSummary({ failed, partial, added, read, queries: jobs.length, firstError });
  if (results[0]) results[0].note = summary;
  else results.push({ key: 'mcp', ads: [], pages: 0, complete: false, note: summary });
  return results;
}

function mcpSummary({ failed, partial, added, read, queries, firstError }: { failed: number; partial: number; added: number; read: number; queries: number; firstError: string | null }): string {
  if (failed === queries) return firstError ? `MCP: no se pudo consultar (${firstError})` : 'MCP: no se pudo consultar';
  const bits = [`MCP: ${read} ${read === 1 ? 'anuncio' : 'anuncios'}`];
  if (added) bits.push(`${added} que no estaban en el listado`);
  else bits.push('ninguno nuevo respecto al listado');
  if (failed) bits.push(`${failed} ${failed === 1 ? 'búsqueda falló' : 'búsquedas fallaron'}`);
  if (partial) bits.push(`${partial} ${partial === 1 ? 'respuesta parcial' : 'respuestas parciales'}`);
  return bits.join(', ');
}

// Coches.net no deja leer las fichas de forma automática: solo se usa el listado.
// El MCP oficial aporta anuncios que el listado no enseña; un anuncio ya leído no se repite.
export const cochesNet: Adapter = {
  async search(context) {
    const pages = await searchPages(context, parseList, (url, page) => withParam(url, 'pg', page));
    const seen = new Set(pages.flatMap((query) => query.ads.map((ad) => ad.externalId)));
    return [...pages, ...await searchMcp(context, seen)];
  },
};

