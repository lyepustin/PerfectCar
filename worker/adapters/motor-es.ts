import type { Ad } from '../../lib/types.ts';
import { toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { flightData, jsonAfter, type Json } from '../extract.ts';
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

export const motorEs: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'pagina', page)),
  async detail(ad, http) {
    const color = flightData((await http.get(ad.url)).body).match(/"colors":\{"exterior":\{"color":"([^"]+)"/)?.[1];
    return { color: color ?? null };
  },
};
