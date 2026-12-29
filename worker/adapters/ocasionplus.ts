import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { detectEquipment, flightData, flightText, flightVehicle, jsonAfter, type Json } from '../extract.ts';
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
  const flight = flightData(html);
  const vehicle = flightVehicle(flight);
  const extras = (vehicle.extras ?? []).map((extra: Json) => extra?.description);
  return {
    color: vehicle.color ?? null,
    photos: (vehicle.images ?? []).map((image: Json) => image.medium).filter(Boolean).slice(0, 12),
    equipment: detectEquipment([...extras, flightText(flight, vehicle.comments)].filter(Boolean).join(' . ')),
  };
}

export const ocasionplus: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'page', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
