import data from './places-data.json' with { type: 'json' };
import { normalize } from './text.ts';

/** [latitud, longitud] */
export type Point = readonly [number, number];

// Datos de GeoNames (CC BY 4.0), solo de Alicante y Murcia. Los genera scripts/build-places.ts.
const postal = data.postal as unknown as Record<string, Point>;
const towns = data.towns as unknown as Record<string, Point>;

/** Distancia en línea recta. */
export function distanceKm([latA, lonA]: Point, [latB, lonB]: Point): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(latB - latA) / 2) ** 2 + Math.cos(rad(latA)) * Math.cos(rad(latB)) * Math.sin(rad(lonB - lonA) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Formas de escribir un pueblo: "Elche/Elx" son dos y "Unión, La" también es "La Unión". */
export function townKeys(name: string): string[] {
  const parts = [name, ...name.split(/\s*\/\s*|\s+-\s+|[()]/)];
  return [...new Set(parts.flatMap((part) => {
    const [, noun, article] = part.match(/^(.+),\s*(la|el|los|las|les|l'|els)$/i) ?? [];
    return noun ? [`${article} ${noun}`, noun] : [part];
  }).map(normalize).filter(Boolean))];
}

export const postalPoint = (code: string): Point | null => postal[code] ?? null;
export function townPoint(name: string): Point | null {
  for (const key of townKeys(name)) if (Object.hasOwn(towns, key)) return towns[key]!;
  return null;
}
