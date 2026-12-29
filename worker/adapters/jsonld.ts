import type { Ad } from '../../lib/types.ts';
import { stripHtml } from '../../lib/text.ts';
import { detectEquipment, hasItemList, jsonLdAds, jsonLdBlocks } from '../extract.ts';
import { ParseError, type Http } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

function itemCount(html: string): number | null {
  const match = JSON.stringify(jsonLdBlocks(html)).match(/"numberOfItems":"?(\d+)/);
  return match ? Number(match[1]) : null;
}

export function parseList(html: string, url: string): ParsedPage {
  const ads = jsonLdAds(html, url);
  if (ads.length === 0 && !hasItemList(html)) throw new ParseError('la página no trae anuncios en un formato que se pueda leer');
  return { ads, totalPages: ads.length ? Math.ceil((itemCount(html) ?? ads.length) / ads.length) : 1 };
}

/** Datos schema.org de la ficha y, si aparece, la lista de equipamiento. */
export async function jsonLdDetail(ad: Ad, http: Http): Promise<Partial<Ad>> {
  const { body, url } = await http.get(ad.url);
  const found = jsonLdAds(body, url)[0];
  // Autohero marca cada equipamiento; Crestanevada los agrupa en un bloque plegable.
  const crestanevada = body.match(/class="equipamiento-completo[\s\S]*?<\/details>/)?.[0] ?? '';
  const items = [...body.matchAll(/data-qa-selector="equipment-value">([\s\S]*?)<\/li>/g), ...crestanevada.matchAll(/<li>([\s\S]*?)<\/li>/g)]
    .map(([, text]) => stripHtml(text!));
  const description = jsonLdBlocks(body).map((block) => (typeof block.description === 'string' ? block.description : '')).join(' . ');
  const { externalId: _id, url: _url, ...fields } = found ?? ({} as Ad);
  return {
    ...fields,
    color: found?.color ?? (url.includes('autohero.com') ? description.trim().split(' ')[0] : null),
    equipment: { ...found?.equipment, ...detectEquipment([...items, description].join(' . ')) },
  };
}

/** Lector genérico para webs que publican sus coches con schema.org. */
export const jsonld: Adapter = {
  search: (context) => {
    const parameter = context.source.paginacion;
    return searchPages(
      context,
      (html, url) => {
        const page = parseList(html, url);
        if (parameter || page.totalPages <= 1) return page;
        return { ...page, totalPages: 1, note: 'solo se lee la primera página' };
      },
      (url, page) => withParam(url, parameter!, page),
    );
  },
  detail: jsonLdDetail,
};
