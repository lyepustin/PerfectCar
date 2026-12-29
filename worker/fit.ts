import type { Preferences, Vehicle } from '../lib/config.ts';
import { distanceKm, postalPoint, townPoint, type Point } from '../lib/places.ts';
import type { Equipment, Fit, FitItem, FitState } from '../lib/types.ts';
import { hasPhrase, normalize } from '../lib/text.ts';

export interface FitInput {
  year: number | null;
  unregistered: boolean;
  priceCash: number | null;
  priceCashConfirmed: boolean;
  city: string | null;
  province: string | null;
  postalCode: string | null;
  position: Point | null;
  color: string | null;
  heightCm: number | null;
  lengthCm: number | null;
  trunkL: number | null;
  equipment: Equipment;
}

const UNKNOWN = 'por confirmar';
const decimal = (value: number) => value.toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const euros = (value: number) => `${value.toLocaleString('es-ES', { useGrouping: 'always' })} €`;
const state = (passes: boolean): FitState => (passes ? 'si' : 'no');

/** Una medida muy distinta de la ficha es un error del portal, no un coche distinto. */
const plausible = (value: number | null, reference: number | null) =>
  value !== null && (reference === null || Math.abs(value - reference) / reference <= 0.15) ? value : null;

function measure(ad: number | null, sheet: number | null, passes: (v: number) => boolean, format: (v: number) => string): FitItem {
  const own = plausible(ad, sheet);
  const value = own ?? sheet;
  if (value === null) return { state: 'por_confirmar', value: UNKNOWN };
  return { state: state(passes(value)), value: format(value), origin: own !== null ? 'anuncio' : 'ficha' };
}

const mentioned = (value: boolean | undefined): FitItem =>
  value ? { state: 'si', value: 'sí' } : { state: 'por_confirmar', value: UNKNOWN };

/** Compara raíces: "blanco" también vale para "blanca". El color del techo no cuenta: "rojo, techo negro" es rojo. */
const isWantedColor = (color: string, wanted: string[]) =>
  wanted.some((name) => color.split(/\btecho\b/)[0]!.split(' ').some((word) => word.startsWith(normalize(name).slice(0, 4))));

/**
 * null si el anuncio no deja claro dónde está el coche. Manda el código postal, luego la
 * provincia; la localidad sola no basta para decir que no, porque puede ser de la zona y no estar en la lista.
 */
export function isNearby({ city, province, postalCode }: Pick<FitInput, 'city' | 'province' | 'postalCode'>, zone: Preferences['zona']): boolean | null {
  if (postalCode) return zone.prefijos_postales.some((prefix) => postalCode.startsWith(prefix));
  if (province) return zone.provincias.some((name) => hasPhrase(normalize(province), name));
  return city && [...zone.localidades, ...zone.provincias].some((name) => hasPhrase(normalize(city), name)) ? true : null;
}

/** Km en línea recta desde casa, o null si no se puede situar el coche. */
export function distanceFromHome(input: Pick<FitInput, 'city' | 'province' | 'postalCode' | 'position'>, preferences: Preferences): number | null {
  const { latitud, longitud } = preferences.casa;
  // Hay pueblos con el mismo nombre en otras provincias: el nombre solo vale si el coche es de la zona.
  const byName = input.city && isNearby(input, preferences.zona) ? townPoint(input.city) : null;
  const point = input.position ?? (input.postalCode ? postalPoint(input.postalCode) : null) ?? byName;
  return point ? Math.round(distanceKm([latitud, longitud], point)) : null;
}

export function computeFit(input: FitInput, vehicle: Vehicle, preferences: Preferences): Fit {
  const limits = preferences.encaje;
  const place = [input.city, input.province].filter(Boolean).join(', ') || UNKNOWN;
  const nearby = isNearby(input, preferences.zona);
  const distance = distanceFromHome(input, preferences);
  const color = normalize(input.color ?? '');
  const { camera, sensors } = input.equipment;
  const sheetWins = (key: 'altura_cm' | 'maletero_l') => vehicle.manda_ficha?.includes(key) && vehicle.medidas[key] !== null;

  return {
    altura: measure(sheetWins('altura_cm') ? null : input.heightCm, vehicle.medidas.altura_cm, (v) => v > limits.altura_mas_de_cm, (v) => `${decimal(v)} cm`),
    largo: measure(input.lengthCm, vehicle.medidas.largo_cm, (v) => v >= limits.largo_desde_cm, (v) => `${decimal(v)} cm`),
    maletero: measure(sheetWins('maletero_l') ? null : input.trunkL, vehicle.medidas.maletero_l, (v) => v >= limits.maletero_desde_l, (v) => `${Math.round(v)} l`),
    cola_alta: vehicle.cola_alta === null
      ? { state: 'por_confirmar', value: UNKNOWN }
      : { state: state(vehicle.cola_alta), value: vehicle.cola_alta ? 'sí' : 'no', origin: 'ficha' },
    color: color
      ? { state: state(isWantedColor(color, preferences.color_claro)), value: input.color! }
      : { state: 'por_confirmar', value: UNKNOWN },
    precio: input.priceCash === null
      ? { state: 'por_confirmar', value: UNKNOWN }
      : input.priceCashConfirmed
        ? { state: state(input.priceCash <= limits.precio_contado_hasta_eur), value: euros(input.priceCash) }
        // El precio al contado nunca es menor que el anunciado, así que pasarse del techo ya es un no.
        : { state: input.priceCash > limits.precio_contado_hasta_eur ? 'no' : 'por_confirmar', value: `${euros(input.priceCash)}, sin aclarar si es al contado` },
    zona: { state: nearby === null ? 'por_confirmar' : state(nearby), value: place },
    distancia: distance === null
      ? { state: 'por_confirmar', value: UNKNOWN }
      : { state: state(distance <= preferences.casa.radio_km), value: `${distance} km` },
    asientos_ventilados: mentioned(input.equipment.ventilatedSeats),
    asientos_calefactables: mentioned(input.equipment.heatedSeats),
    techo_panoramico: mentioned(input.equipment.panoramicRoof),
    camara_sensores: camera && sensors
      ? { state: 'si', value: 'sí' }
      : { state: 'por_confirmar', value: camera ? 'cámara sí, sensores por confirmar' : sensors ? 'sensores sí, cámara por confirmar' : UNKNOWN },
    ano: input.year === null
      ? input.unregistered ? { state: 'si', value: 'sin matricular' } : { state: 'por_confirmar', value: UNKNOWN }
      : { state: state(input.year >= preferences.filtros.ano_minimo), value: String(input.year) },
  };
}

export const meetsConditions = (fit: Fit, preferences: Preferences): boolean =>
  preferences.cumple_si.every((criterion) => fit[criterion].state === 'si');
