import type { Preferences, Vehicle } from '../lib/config.ts';
import type { Ad } from '../lib/types.ts';
import { isNearby } from './fit.ts';
import { hasPhrase, normalize } from '../lib/text.ts';

/** `unplaced`: el anuncio vale, pero falta saber dónde está el coche. */
export type MatchResult = { vehicle: Vehicle; unplaced: boolean } | { rejected: string };

/** "Mercedes-Benz" también aparece como "Mercedes"; basta la primera palabra de la marca. */
const brandWord = (vehicle: Vehicle) => normalize(vehicle.marca).split(' ')[0]!;

export function matchModel(brandText: string, modelText: string, vehicles: Vehicle[]): Vehicle | null {
  const brand = normalize(brandText);
  const model = normalize(modelText);
  return vehicles.find((v) => hasPhrase(brand, brandWord(v)) && v.alias.some((alias) => hasPhrase(model, alias))) ?? null;
}

/** Decide si un anuncio entra en la lista y, si no, por qué. */
export function matchAd(ad: Ad, vehicles: Vehicle[], preferences: Preferences): MatchResult {
  const vehicle = matchModel(`${ad.make} ${ad.title}`, `${ad.model} ${ad.title}`, vehicles);
  if (!vehicle) return { rejected: 'otro modelo' };

  const text = normalize(`${ad.model} ${ad.title} ${ad.version ?? ''}`);
  if (vehicle.variantes_excluidas.some((variant) => variant.palabras.some((word) => hasPhrase(text, word)))) {
    return { rejected: 'variante excluida' };
  }

  const fuel = normalize(ad.fuel ?? '');
  const isElectric = /electri|\bbev\b/.test(fuel) && !/hibrid|hybrid|enchufable|gasolina/.test(fuel);
  // Hay anuncios de REEV con "BEV" en el título y "eléctrico" como combustible; solo la descripción lo aclara.
  if (ad.equipment?.rangeExtender || (fuel ? !isElectric : !vehicle.solo_electrico)) return { rejected: 'no es eléctrico' };

  if (ad.year && ad.year < preferences.filtros.ano_minimo) return { rejected: `anterior a ${preferences.filtros.ano_minimo}` };
  const nearby = isNearby({ city: ad.city ?? null, province: ad.province ?? null, postalCode: ad.postalCode ?? null }, preferences.zona);
  if (preferences.filtros.solo_zona && nearby === false) return { rejected: 'fuera de la zona' };
  return { vehicle, unplaced: preferences.filtros.solo_zona && nearby === null };
}
