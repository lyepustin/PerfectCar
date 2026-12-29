import type { Vehicle } from '../../lib/config.ts';
import { matchModel } from '../match.ts';
import { jsonLdAds } from '../extract.ts';
import { BlockedError, describeError, HttpError, ParseError } from '../http.ts';
import { jsonLdDetail } from './jsonld.ts';
import type { Adapter, QueryResult } from './types.ts';

const MAX_ADS = 60;

/** Fichas del sitemap cuya dirección nombra un modelo buscado. */
export function matchingUrls(xml: string, vehicles: Vehicle[]): string[] {
  const urls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(([, url]) => url!.replaceAll('&amp;', '&'));
  if (urls.length === 0 && !/<urlset/.test(xml)) throw new ParseError('el sitemap no tiene el formato esperado');
  return urls.filter((url) => {
    const slug = decodeURIComponent(new URL(url).pathname).replace(/\/id\/.*$/, '');
    // Sin un número o identificador es una página de categoría, no un anuncio.
    return /\d{4,}|[0-9a-f]{8}-/.test(url) && matchModel(slug, slug, vehicles) !== null;
  });
}

/** Para webs que listan sus anuncios en un sitemap: abre solo las fichas de los modelos buscados. */
export const sitemap: Adapter = {
  async search({ source, vehicles, http }) {
    const result: QueryResult = { key: source.url, ads: [], pages: 0, complete: false };
    try {
      const urls = matchingUrls((await http.get(source.url)).body, vehicles);
      result.pages++;
      let unreadable = 0;
      for (const url of urls.slice(0, MAX_ADS)) {
        try {
          const page = await http.get(url);
          result.pages++;
          const ad = jsonLdAds(page.body, page.url)[0];
          if (ad) result.ads.push({ ...ad, externalId: new URL(url).pathname, url });
          else unreadable++;
        } catch (error) {
          if (error instanceof BlockedError) throw error;
          // Un anuncio vendido sigue un tiempo en el sitemap y su ficha da 404 o 410.
          if (!(error instanceof HttpError && [404, 410].includes(error.status))) unreadable++;
        }
      }
      if (unreadable) result.error = `${unreadable} fichas no se pudieron leer`;
      if (urls.length > MAX_ADS) result.error = `solo se leyeron ${MAX_ADS} de ${urls.length} fichas`;
      result.complete = !result.error;
    } catch (error) {
      result.error = describeError(error);
      result.blocked = error instanceof BlockedError;
    }
    return [result];
  },
  detail: jsonLdDetail,
};
