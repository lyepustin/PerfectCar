import type { Criterion } from './config.ts';
import type { Point } from './places.ts';

/** Un anuncio tal como lo entrega un adaptador, ya en unidades comunes. */
export interface Ad {
  externalId: string;
  url: string;
  make: string;
  model: string;
  title: string;
  version?: string | null;
  year?: number | null;
  /** Coche nuevo, sin matricular: no tiene año ni kilómetros. */
  unregistered?: boolean;
  km?: number | null;
  fuel?: string | null;
  /** Precio que enseña el portal cuando no aclara si es al contado o financiado. */
  priceAdvertised?: number | null;
  /** Solo si el anuncio dice que es al contado. */
  priceCash?: number | null;
  priceFinanced?: number | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
  /** Coordenadas del vendedor, si el portal las da. */
  position?: Point | null;
  color?: string | null;
  seller?: string | null;
  photos?: string[];
  publishedAt?: string | null;
  heightCm?: number | null;
  lengthCm?: number | null;
  trunkL?: number | null;
  equipment?: Equipment;
}

/** true = el anuncio lo menciona. Si falta, no se sabe: que no lo diga no prueba que no lo tenga. */
export interface Equipment {
  ventilatedSeats?: boolean;
  heatedSeats?: boolean;
  panoramicRoof?: boolean;
  camera?: boolean;
  sensors?: boolean;
  sohPercent?: number;
  /** Lleva un motor de gasolina que recarga la batería (REEV): no es un eléctrico puro. */
  rangeExtender?: boolean;
}

export type FitState = 'si' | 'no' | 'por_confirmar';

export interface FitItem {
  state: FitState;
  /** Dato que se lee en la ficha, por ejemplo "166,7 cm". */
  value: string;
  /** De dónde sale el dato, cuando importa. */
  origin?: 'anuncio' | 'ficha';
}

export type Fit = Record<Criterion, FitItem>;

export type SourceStatus = 'ok' | 'parcial' | 'bloqueada' | 'error';

export interface SourceReport {
  id: string;
  name: string;
  status: SourceStatus;
  message: string | null;
  pages: number;
  read: number;
  admitted: number;
  added: number;
  gone: number;
  rejected: Record<string, number>;
}

export interface RunSummary {
  sources: SourceReport[];
  read: number;
  admitted: number;
  newListings: number;
  newMatching: number;
  priceDrops: number;
  gone: number;
  activeListings: number;
  /** Mientras esta sea la última búsqueda, todos los coches guardados son nuevos. Solo lo pone la migración que estrenó la marca. */
  allNew?: boolean;
}
