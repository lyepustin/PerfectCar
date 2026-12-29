import type { Ad } from '../../lib/types.ts';
import { stripHtml, toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { detectEquipment, nextData, type Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

const PAGE_SIZE = 20;
const IMAGES = 'https://images.coches.com/_ccom_/';

export function parseList(html: string): ParsedPage {
  const list = nextData(html).classifieds;
  if (!Array.isArray(list?.classifiedList)) throw new ParseError('Coches.com ya no trae la lista de anuncios');
  // El enlace lleva un texto descriptivo que solo aparece en el HTML; el id es lo que identifica al anuncio.
  const links = new Map<string, string>();
  for (const [, href, id] of html.matchAll(/href="(https:\/\/www\.coches\.com\/[^"]+\?id=([\w-]+))"/g)) links.set(id!, href!);
  return {
    totalPages: Math.ceil((list.total ?? 0) / PAGE_SIZE) || 1,
    ads: list.classifiedList.filter((item: Json) => links.has(item.visibleId)).map((item: Json): Ad => {
      const original = item.extraData?.originalData ?? {};
      return {
        externalId: item.id,
        url: links.get(item.visibleId)!,
        make: item.make.name,
        model: item.model.name,
        title: [item.make.name, item.model.name, item.version?.name].filter(Boolean).join(' '),
        version: [original.model, original.version].filter(Boolean).join(' '),
        year: toInt(item.registration?.year),
        km: item.mileage?.amount ?? null,
        fuel: item.fuel?.name ?? null,
        // A veces la oferta es un "1 €" de reclamo y el precio de verdad está en "price".
        priceAdvertised: [item.priceOffer?.amount, item.price?.amount].map(toInt).find((price) => price !== null && price > 1000) ?? null,
        city: item.showroomList?.[0]?.city ?? null,
        province: item.currentProvince?.name ?? null,
        color: item.color?.name ?? null,
        seller: item.dealer?.name ?? null,
        photos: (item.imageList ?? []).slice(0, 12).map((image: Json) => IMAGES + image.name),
        publishedAt: toIso(item.createdAt),
        heightCm: item.measures?.bodyHeight ? item.measures.bodyHeight / 10 : null,
        lengthCm: item.measures?.bodyLength ? item.measures.bodyLength / 10 : null,
        trunkL: item.measures?.bodyTrunk || null,
      };
    }),
  };
}

export function parseDetail(html: string): Partial<Ad> {
  const classified = nextData(html).data?.classified;
  if (!classified) throw new ParseError('Coches.com ya no trae la ficha del anuncio');
  return { equipment: detectEquipment(stripHtml(classified.description ?? '')) };
}

export const cochesCom: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'page', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
