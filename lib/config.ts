import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { formatClock, parseClock, WEEKDAYS } from './time.ts';

export const CRITERIA = [
  'altura', 'largo', 'maletero', 'cola_alta', 'color', 'precio',
  'zona', 'distancia', 'asientos_ventilados', 'asientos_calefactables', 'techo_panoramico', 'camara_sensores', 'ano',
] as const;
export type Criterion = (typeof CRITERIA)[number];

/** Licencias de foto admitidas: todas dejan usarla y recortarla si se cita al autor. */
export const PHOTO_LICENSES = {
  'CC0 1.0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
} as const;

const vehicleSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  marca: z.string(),
  modelo: z.string(),
  prioritario: z.boolean(),
  alias: z.array(z.string()).min(1),
  solo_electrico: z.boolean(),
  medidas: z.strictObject({
    altura_cm: z.number().nullable(),
    largo_cm: z.number().nullable(),
    maletero_l: z.number().nullable(),
  }),
  cola_alta: z.boolean().nullable(),
  variantes_excluidas: z.array(z.strictObject({ nombre: z.string(), palabras: z.array(z.string()).min(1) })),
  foto: z.strictObject({
    autor: z.string().min(1),
    licencia: z.enum(Object.keys(PHOTO_LICENSES) as (keyof typeof PHOTO_LICENSES)[]),
    fuente: z.url({ protocol: /^https$/ }),
    cambios: z.string().min(1).optional(),
  }).optional(),
});
const vehiclesSchema = z.strictObject({ modelos: z.array(vehicleSchema).min(1) });

const preferencesSchema = z.strictObject({
  filtros: z.strictObject({ combustible: z.literal('electrico'), ano_minimo: z.number().int(), solo_zona: z.boolean() }),
  encaje: z.strictObject({
    altura_mas_de_cm: z.number(),
    altura_referencia: z.strictObject({ modelo: z.string(), altura_cm: z.number() }),
    largo_desde_cm: z.number(),
    maletero_desde_l: z.number(),
    precio_contado_hasta_eur: z.number(),
  }),
  color_claro: z.array(z.string()),
  zona: z.strictObject({
    localidades: z.array(z.string()),
    provincias: z.array(z.string()),
    prefijos_postales: z.array(z.string().regex(/^\d{2}$/)),
  }),
  casa: z.strictObject({
    nombre: z.string(),
    latitud: z.number().min(-90).max(90),
    longitud: z.number().min(-180).max(180),
    radio_km: z.number().positive(),
  }),
  equipamiento: z.array(z.enum(['asientos_ventilados', 'asientos_calefactables', 'techo_panoramico', 'camara_sensores'])),
  cumple_si: z.array(z.enum(CRITERIA)).min(1),
});

const sourceSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]+$/),
  nombre: z.string(),
  adaptador: z.string().nullable(),
  url: z.url(),
  activa: z.boolean(),
  alta: z.preprocess((v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  modelos: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
  provincias: z.array(z.string()).min(1).optional(),
  paginacion: z.string().optional(),
  pausa_segundos: z.number().positive().max(30).optional(),
  max_paginas: z.number().int().positive().optional(),
  pendiente: z.string().optional(),
}).refine((s) => !s.url.includes('{modelo}') || s.modelos, 'la url lleva {modelo} pero falta "modelos"')
  .refine((s) => !s.url.includes('{provincia}') || s.provincias, 'la url lleva {provincia} pero falta "provincias"')
  .refine((s) => !s.activa || s.adaptador, 'una fuente activa necesita "adaptador"');
const sourcesSchema = z.strictObject({ fuentes: z.array(sourceSchema) });

const alarmSchema = z.strictObject({
  nombre: z.string(),
  activa: z.boolean(),
  hora: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'usa "HH:MM" entre comillas'),
  dias: z.union([z.literal('todos'), z.array(z.enum(WEEKDAYS)).min(1)]),
  si_no_hay_novedades: z.enum(['avisar', 'saltar']),
});
const notificationsSchema = z.strictObject({
  zona_horaria: z.string().refine((tz) => {
    try { new Intl.DateTimeFormat('es', { timeZone: tz }); return true; } catch { return false; }
  }, 'zona horaria desconocida'),
  alarmas: z.array(alarmSchema),
  busqueda: z.strictObject({ minutos_antes_de_la_primera_alarma: z.number().int().min(0).max(720) }),
});

const candidatesSchema = z.strictObject({
  candidatos: z.array(z.strictObject({ id: z.string().regex(/^[a-z0-9-]+$/), nombre: z.string(), url: z.url() })),
});

export type Vehicle = z.infer<typeof vehicleSchema>;
export type Preferences = z.infer<typeof preferencesSchema>;
export type Source = z.infer<typeof sourceSchema>;
export type Alarm = z.infer<typeof alarmSchema>;
export type Notifications = z.infer<typeof notificationsSchema>;
export type Candidate = z.infer<typeof candidatesSchema>['candidatos'][number];

export interface Config {
  vehicles: Vehicle[];
  preferences: Preferences;
  sources: Source[];
  notifications: Notifications;
  candidates: Candidate[];
}

export const CONFIG_DIR = join(import.meta.dirname, '..', 'config');
export const DATA_DIR = process.env.DATA_DIR || join(import.meta.dirname, '..', 'data');
/** Fuentes que añade el revisor en el servidor, donde el repo no se puede escribir. */
export const addedSourcesPath = (dataDir: string) => join(dataDir, 'sources.yaml');

function load<T>(path: string, schema: z.ZodType<T>): T {
  const result = schema.safeParse(parse(readFileSync(path, 'utf8')));
  if (!result.success) throw new Error(`Error en ${path}:\n${z.prettifyError(result.error)}`);
  return result.data;
}

function assertUnique(ids: string[], file: string) {
  const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
  if (repeated) throw new Error(`Error en ${file}: el id "${repeated}" está repetido`);
}

export function loadConfig(configDir = CONFIG_DIR, dataDir = DATA_DIR): Config {
  const vehicles = load(join(configDir, 'vehicles.yaml'), vehiclesSchema).modelos;
  assertUnique(vehicles.map((v) => v.id), 'vehicles.yaml');

  const repoSources = load(join(configDir, 'sources.yaml'), sourcesSchema).fuentes;
  assertUnique(repoSources.map((s) => s.id), 'sources.yaml');
  for (const source of repoSources) {
    const unknown = Object.keys(source.modelos ?? {}).find((id) => !vehicles.some((v) => v.id === id));
    if (unknown) throw new Error(`Error en sources.yaml: "${source.id}" usa el modelo "${unknown}", que no está en vehicles.yaml`);
  }
  const addedPath = addedSourcesPath(dataDir);
  const added = existsSync(addedPath) ? load(addedPath, sourcesSchema).fuentes : [];
  const repoIds = new Set(repoSources.map((s) => s.id));

  return {
    vehicles,
    preferences: load(join(configDir, 'preferences.yaml'), preferencesSchema),
    // Si una fuente está en los dos sitios, manda el fichero del repo.
    sources: [...repoSources, ...added.filter((s) => !repoIds.has(s.id))],
    notifications: load(join(configDir, 'notifications.yaml'), notificationsSchema),
    candidates: load(join(configDir, 'source-candidates.yaml'), candidatesSchema).candidatos,
  };
}

/** Hora local de la búsqueda diaria, en minutos desde medianoche. */
export function searchMinutes(notifications: Notifications): number {
  const active = notifications.alarmas.filter((a) => a.activa).map((a) => parseClock(a.hora));
  if (active.length === 0) return parseClock('08:00');
  return Math.max(0, Math.min(...active) - notifications.busqueda.minutos_antes_de_la_primera_alarma);
}

export const searchClock = (notifications: Notifications) => formatClock(searchMinutes(notifications));
