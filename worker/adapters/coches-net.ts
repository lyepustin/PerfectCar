import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import type { Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

const ORIGIN = 'https://www.coches.net';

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

// Coches.net no deja leer las fichas de forma automática: solo se usa el listado.
export const cochesNet: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'pg', page)),
};
