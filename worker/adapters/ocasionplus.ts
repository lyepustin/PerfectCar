import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { detectEquipment, flightData, jsonAfter, type Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

const PAGE_SIZE = 20;

export function parseList(html: string): ParsedPage {
  const flight = flightData(html);
  const list = jsonAfter(flight, '"vehicleList":');
  if (!Array.isArray(list.data)) throw new ParseError('OcasionPlus ya no trae la lista de anuncios');
  const total = Number(flight.match(/"totalSize":(\d+)/)?.[1] ?? list.data.length);
  return {
    totalPages: Math.ceil(total / PAGE_SIZE) || 1,
    ads: list.data.map((item: Json): Ad => ({
      externalId: String(item.idCRM ?? item.id),
      url: `https://www.ocasionplus.com/coches-segunda-mano/${item.slug}`,
      make: item.brand,
      model: item.model,
      title: item.description?.short ?? `${item.brand} ${item.model}`,
      year: toInt(item.characteristics?.registrationDate?.slice(0, 4)),
      km: item.characteristics?.kms ?? null,
      fuel: item.characteristics?.engine?.fuel ?? null,
      priceCash: toInt(item.price?.cash),
      priceFinanced: toInt(item.price?.withFinancing),
      city: item.dealer?.city ?? null,
      province: item.dealer?.province ?? null,
      postalCode: item.dealer?.zip ?? null,
      seller: 'OcasionPlus',
      photos: (item.images ?? []).map((image: Json) => image.thumb).filter(Boolean),
      publishedAt: toIso(item.publicationDate),
    })),
  };
}

export function parseDetail(html: string): Partial<Ad> {
  const vehicle = jsonAfter(flightData(html), '{"vehicle":');
  const texts: string[] = [];
  const collect = (node: Json) => {
    if (typeof node === 'string') texts.push(node);
    else if (Array.isArray(node)) node.forEach(collect);
    else if (node && typeof node === 'object') Object.values(node).forEach(collect);
  };
  collect([vehicle.equipment, vehicle.equipments, vehicle.extras, vehicle.specs]);
  return {
    color: vehicle.color ?? null,
    photos: (vehicle.images ?? []).map((image: Json) => image.medium).filter(Boolean).slice(0, 12),
    equipment: detectEquipment(texts.join(' . ')),
  };
}

export const ocasionplus: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'page', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
