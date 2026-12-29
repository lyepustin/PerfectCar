import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { detectEquipment, nextData, type Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, type Adapter, type ParsedPage } from './types.ts';

export function parseList(html: string): ParsedPage {
  const props = nextData(html);
  if (!Array.isArray(props.initialVehicles)) throw new ParseError('Flexicar ya no trae la lista de anuncios');
  const provinces = new Map<string, string>((props.dealerships ?? []).map((d: Json) => [d.name, d.province?.name ?? d.province]));
  const shown = props.initialVehicles.length;
  return {
    totalPages: 1,
    // El resto se carga con una API que su robots.txt no permite usar.
    note: props.countVehicles > shown ? `Flexicar solo deja ver ${shown} de ${props.countVehicles} anuncios` : undefined,
    ads: props.initialVehicles.map((item: Json): Ad => ({
      externalId: String(item.id),
      url: `https://www.flexicar.es/coches-ocasion/${item.slug}/`,
      make: item.brand,
      model: item.model,
      title: `${item.brand} ${item.version || item.model}`,
      year: item.year ?? null,
      km: item.km ?? null,
      fuel: item.fuel ?? null,
      // "price" es el precio si se financia; "cashPrice", el precio al contado.
      priceCash: toInt(item.cashPrice),
      priceFinanced: toInt(item.price),
      city: item.carDealership ?? null,
      province: provinces.get(item.carDealership) ?? null,
      color: item.color ?? null,
      seller: 'Flexicar',
      photos: (item.images?.length ? item.images : [item.image]).filter(Boolean),
    })),
  };
}

const millimetres = (text: string, label: string): number | null => {
  const value = toInt(text.match(new RegExp(`([\\d.]+) mm de ${label}`))?.[1]);
  return value ? value / 10 : null;
};

export function parseDetail(html: string): Partial<Ad> {
  const vehicle = nextData(html).vehicle;
  if (!vehicle) throw new ParseError('Flexicar ya no trae la ficha del anuncio');
  const extras = [vehicle.extras, vehicle.security, vehicle.confort, vehicle.multimedia, vehicle.interior, vehicle.exterior]
    .flat().filter((item) => typeof item === 'string');
  const sheet = (vehicle.dataSheet ?? []).join(' . ');
  return {
    heightCm: millimetres(sheet, 'alto'),
    lengthCm: millimetres(sheet, 'largo'),
    equipment: detectEquipment([...extras, sheet].join(' . ')),
  };
}

export const flexicar: Adapter = {
  search: (context) => searchPages(context, parseList, (url) => url),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
