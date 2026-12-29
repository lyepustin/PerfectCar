import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { detectEquipment, flightData, flightText, flightVehicle, jsonAfter, type Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

export function parseList(html: string): ParsedPage {
  const cars = jsonAfter(flightData(html), '"cars":');
  if (!Array.isArray(cars.rows)) throw new ParseError('Motor.es ya no trae la lista de anuncios');
  return {
    totalPages: Math.ceil((cars.totalRows ?? 0) / (cars.size || 33)) || 1,
    ads: cars.rows.map((item: Json): Ad => ({
      externalId: String(item.id),
      url: item.url,
      make: item.marca?.nombre ?? '',
      model: item.modelo?.nombre ?? '',
      title: item.nombre,
      version: item.version,
      year: item.matriculacion?.anno ?? null,
      km: item.kilometros ?? null,
      fuel: item.combustible ?? null,
      priceCash: toInt(item.precio?.venta),
      priceFinanced: toInt(item.financiacion?.precio),
      city: item.vendedor?.poblacion ?? null,
      province: item.vendedor?.provincia ?? null,
      photos: (item.fotos ?? [item.imagen]).filter(Boolean).slice(0, 12),
      publishedAt: toIso(item.publicado),
    })),
  };
}

export function parseDetail(html: string): Partial<Ad> {
  const flight = flightData(html);
  const vehicle = flightVehicle(flight);
  const extras = (vehicle.sheet?.extras ?? []).map((extra: Json) => (typeof extra === 'string' ? extra : extra?.name ?? extra?.description));
  return {
    color: vehicle.sheet?.colors?.exterior?.color ?? null,
    equipment: detectEquipment([...extras, flightText(flight, vehicle.description)].filter(Boolean).join(' . ')),
  };
}

export const motorEs: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'pagina', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
