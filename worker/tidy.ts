import type { Vehicle } from '../lib/config.ts';
import { distanceKm, postalPoint, townPoint } from '../lib/places.ts';
import { hasPhrase, normalize } from '../lib/text.ts';
import type { Ad } from '../lib/types.ts';
import { detectEquipment } from './extract.ts';

/** Por debajo de esto no es el precio de un coche: es una cuota o un "1 €" de reclamo. */
const MIN_PRICE = 5000;
const MAX_POSTAL_ERROR_KM = 25;

// Dos primeras cifras del código postal, del 01 al 52.
const PROVINCES = [
  'Álava', 'Albacete', 'Alicante', 'Almería', 'Ávila', 'Badajoz', 'Baleares', 'Barcelona', 'Burgos', 'Cáceres', 'Cádiz', 'Castellón',
  'Ciudad Real', 'Córdoba', 'A Coruña', 'Cuenca', 'Girona', 'Granada', 'Guadalajara', 'Gipuzkoa', 'Huelva', 'Huesca', 'Jaén', 'León',
  'Lleida', 'La Rioja', 'Lugo', 'Madrid', 'Málaga', 'Murcia', 'Navarra', 'Ourense', 'Asturias', 'Palencia', 'Las Palmas', 'Pontevedra',
  'Salamanca', 'Santa Cruz de Tenerife', 'Cantabria', 'Segovia', 'Sevilla', 'Soria', 'Tarragona', 'Teruel', 'Toledo', 'Valencia',
  'Valladolid', 'Bizkaia', 'Zamora', 'Zaragoza', 'Ceuta', 'Melilla',
];
const provinceOf = (postalCode: string) => PROVINCES[Number(postalCode.slice(0, 2)) - 1] ?? null;

const SMALL_WORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'i', 'les', 'dels']);
/** "SAN MIGUEL DE ABONA" -> "San Miguel de Abona" */
export function placeName(name: string): string {
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().split(' ')
    .map((word, i) => (i > 0 && SMALL_WORDS.has(word) ? word : word.replace(/(^|[-/('’])\p{L}/gu, (start) => start.toUpperCase()))).join(' ');
}

/** Un código postal que cae lejos del sitio que dice el anuncio está mal escrito. */
function trustedPostalCode({ postalCode, position, city }: Ad): string | null {
  const point = postalCode ? postalPoint(postalCode) : null;
  const place = position ?? (city ? townPoint(city) : null);
  return point && place && distanceKm(point, place) > MAX_POSTAL_ERROR_KM ? null : postalCode ?? null;
}

/** Corrige lo que los portales escriben mal, antes de comparar o guardar. */
export function tidyAd(ad: Ad): Ad {
  const price = (value: number | null | undefined) => (value && value >= MIN_PRICE ? value : null);
  const postalCode = trustedPostalCode(ad);
  return {
    ...ad,
    postalCode,
    priceAdvertised: price(ad.priceAdvertised),
    priceCash: price(ad.priceCash),
    priceFinanced: price(ad.priceFinanced),
    city: ad.city ? placeName(ad.city.trim()) : null,
    province: postalCode ? provinceOf(postalCode) ?? ad.province ?? null : ad.province ?? null,
    // Algunos vendedores ponen el equipamiento en el título, y hay portales que no dejan leer nada más.
    equipment: { ...detectEquipment(`${ad.title} . ${ad.version ?? ''}`), ...ad.equipment },
  };
}

/** "MERCEDES-BENZ EQB EQB 250" -> "Mercedes-Benz EQB 250" */
export function carTitle(title: string, vehicle: Vehicle): string {
  const brand = new Set(normalize(vehicle.marca).split(' '));
  const seen = new Set<string>();
  const words = title.split(/\s+/).filter((word, i, all) => {
    const key = word.toLowerCase();
    const isBrand = normalize(word).split(' ').every((part) => brand.has(part));
    const isPrefixOfNext = /^\d+$/.test(word) && all[i + 1] === `${word}+`;
    if (!key || isBrand || isPrefixOfNext || (key.length > 2 && seen.has(key))) return false;
    seen.add(key);
    return true;
  });
  const text = words.join(' ');
  const named = vehicle.alias.some((alias) => hasPhrase(normalize(text), alias));
  return `${vehicle.marca} ${named ? '' : `${vehicle.modelo} `}${text}`.trim();
}
