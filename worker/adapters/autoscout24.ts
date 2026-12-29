import type { Ad } from '../../lib/types.ts';
import { stripHtml, toInt } from '../../lib/text.ts';
import { toIso } from '../../lib/time.ts';
import { cashPriceInText, detectEquipment, nextData, type Json } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

const ORIGIN = 'https://www.autoscout24.es';
const largePhoto = (url: string) => url.replace(/\/\d+x\d+(\.\w+)$/, '/720x540$1');

export function parseList(html: string): ParsedPage {
  const props = nextData(html);
  if (!Array.isArray(props.listings)) throw new ParseError('AutoScout24 ya no trae la lista de anuncios');
  return {
    totalPages: props.numberOfPages ?? 1,
    ads: props.listings.map((item: Json): Ad => {
      const price = toInt(item.tracking?.price ?? item.price?.priceRaw);
      const isPrivate = item.seller?.type === 'Private';
      return {
        externalId: item.id,
        url: new URL(item.url, ORIGIN).href,
        make: item.vehicle.make,
        model: item.vehicle.modelGroup ?? item.vehicle.model,
        title: [item.vehicle.make, item.vehicle.model, item.vehicle.modelVersionInput].filter(Boolean).join(' '),
        version: [item.vehicle.variant, item.vehicle.motorTypeName].filter(Boolean).join(' '),
        unregistered: item.vehicle.offerType === 'N',
        year: toInt(item.tracking?.firstRegistration?.split('-').pop()),
        km: item.tracking?.mileage ? Number(item.tracking.mileage) : item.vehicle.offerType === 'N' ? 0 : null,
        fuel: item.vehicle.fuel,
        priceAdvertised: price,
        priceCash: isPrivate ? price : null,
        city: item.location?.city,
        postalCode: item.location?.zip?.length === 5 ? item.location.zip : null,
        seller: item.seller?.companyName ?? null,
        photos: (item.images ?? []).slice(0, 12).map(largePhoto),
      };
    }),
  };
}

export function parseDetail(html: string): Partial<Ad> {
  const details = nextData(html).listingDetails;
  if (!details) throw new ParseError('AutoScout24 ya no trae la ficha del anuncio');
  const description = stripHtml(details.description ?? '');
  const equipment = Object.values(details.vehicle?.equipment ?? {}).flat()
    .map((item: Json) => item?.id?.formatted ?? item?.id).filter((id) => typeof id === 'string');
  const { zip = '', latitude, longitude } = details.location ?? {};
  const cash = cashPriceInText(description);
  const advertised = toInt(details.prices?.public?.priceRaw);
  return {
    publishedAt: toIso(details.createdTimestampWithOffset),
    // AutoScout24 pierde el cero inicial: "3820" es 03820. tidyAd lo descarta si no cuadra con el sitio.
    postalCode: /^\d{4,5}$/.test(zip) ? zip.padStart(5, '0') : null,
    position: latitude && longitude ? [latitude, longitude] : null,
    color: details.vehicle?.bodyColor ?? null,
    priceCash: cash,
    priceFinanced: cash && advertised && advertised < cash ? advertised : null,
    equipment: detectEquipment([...equipment, description].join(' . ')),
  };
}

export const autoscout24: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'page', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
