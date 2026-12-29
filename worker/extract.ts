import type { Ad, Equipment } from '../lib/types.ts';
import { normalize, stripHtml, toInt } from '../lib/text.ts';
import { ParseError } from './http.ts';

// Los portales incrustan sus datos en JSON dentro de la página. Leer ese JSON
// aguanta mejor los cambios de diseño que buscar en las etiquetas.

export type Json = any;

export function nextData(html: string): Json {
  const match = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!match) throw new ParseError('la página ya no trae los datos esperados (__NEXT_DATA__)');
  return JSON.parse(match[1]!).props?.pageProps ?? {};
}

/** Une los trozos de datos de las webs hechas con Next.js moderno (React Server Components). */
export function flightData(html: string): string {
  let text = '';
  for (const [, chunk] of html.matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) text += JSON.parse(chunk!);
  if (!text) throw new ParseError('la página ya no trae los datos esperados (__next_f)');
  return text;
}

/** Lee el objeto o lista JSON que empieza justo después de `marker`. */
export function jsonAfter(text: string, marker: string): Json {
  const at = text.indexOf(marker);
  if (at < 0) throw new ParseError(`la página ya no trae los datos esperados (${marker})`);
  const start = at + marker.length;
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{' || char === '[') depth++;
    else if ((char === '}' || char === ']') && --depth === 0) return JSON.parse(text.slice(start, i + 1));
  }
  throw new ParseError(`datos cortados tras ${marker}`);
}

export function jsonLdBlocks(html: string): Json[] {
  const blocks: Json[] = [];
  for (const [, body] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { blocks.push(JSON.parse(body!)); } catch { /* un bloque roto no invalida los demás */ }
  }
  return blocks;
}

function findVehicles(node: Json, found: Json[] = []): Json[] {
  if (Array.isArray(node)) node.forEach((item) => findVehicles(item, found));
  else if (node && typeof node === 'object') {
    const types = [node['@type']].flat();
    const isVehicle = types.some((t) => t === 'Vehicle' || t === 'Car') || (types.includes('Product') && node.mileageFromOdometer);
    if (isVehicle && node.offers?.price) found.push(node);
    else Object.values(node).forEach((value) => findVehicles(value, found));
  }
  return found;
}

const nameOf = (value: Json): string => (typeof value === 'string' ? value : value?.name ?? '');

/** Anuncios de coches en schema.org. `baseUrl` completa los enlaces relativos. */
export function jsonLdAds(html: string, baseUrl: string): Ad[] {
  return findVehicles(jsonLdBlocks(html)).map((v) => {
    const url = new URL(v.url ?? v.offers.url ?? baseUrl, baseUrl).href;
    const address = v.offers.availableAtOrFrom?.address ?? {};
    const registered = String(v.vehicleModelDate ?? v.dateVehicleFirstRegistered ?? v.dateVehiclefirstregistered ?? v.productionDate ?? '');
    const year = registered.match(/(?:19|20)\d{2}/)?.[0];
    const odometer = v.mileageFromOdometer?.value ?? v.mileageFromOdometer;
    return {
      externalId: new URL(url).pathname,
      url,
      make: nameOf(v.brand) || nameOf(v.manufacturer),
      model: nameOf(v.model),
      title: stripHtml(String(v.name ?? '')),
      year: year ? Number(year) : null,
      km: typeof odometer === 'string' ? toInt(odometer) : odometer ?? null,
      fuel: nameOf(v.fuelType) || nameOf(v.vehicleEngine?.fuelType) || null,
      priceAdvertised: toInt(v.offers.price),
      city: address.addressLocality ?? null,
      province: address.addressRegion ?? null,
      postalCode: address.postalCode ?? null,
      color: nameOf(v.color) || null,
      photos: [v.image].flat().map((image) => (typeof image === 'string' ? image : image?.url ?? image?.contentUrl)).filter(Boolean),
    };
  });
}

/** Cierto si la página declara un listado de coches, aunque hoy esté vacío. */
export const hasItemList = (html: string): boolean =>
  jsonLdBlocks(html).some((block) => /"@type":"ItemList"/.test(JSON.stringify(block)));

const affirmed = (text: string, pattern: RegExp): boolean => {
  for (const match of text.matchAll(new RegExp(pattern, 'g'))) {
    if (!/\b(sin|no (tiene|incluye|lleva|dispone de))( \w+)?$/.test(text.slice(0, match.index).trimEnd())) return true;
  }
  return false;
};

/** Equipamiento que menciona un texto libre (descripción o lista de extras). */
export function detectEquipment(rawText: string): Equipment {
  const text = normalize(rawText);
  const found: Equipment = {};
  if (affirmed(text, /\bacc\b|(crucero|velocidad) (adaptativ[oa]|activ[oa]|inteligente)|\bdistronic\b|adaptive cruise|pilot assist|travel assist|asistente de distancia activo/)) found.acc = true;
  if (affirmed(text, /bombas? de calor|heat pump/)) found.heatPump = true;
  if (affirmed(text, /camaras? (trasera|de (marcha|vision|aparcamiento|estacionamiento|reversa|360)|para (la )?(ayuda|marcha|vision|aparc)|360|perimetral|posterior)|vision 360|(con|y) (sensor y )?camara\b/)) found.camera = true;
  if (affirmed(text, /sensor(es)?( de| para)?( ayuda( al?| de)?)? (aparcamiento|parking|estacionamiento|proximidad)|\bparktronic\b|park distance|park pilot|\bpdc\b|(distancia|asistencia|ayuda) (de|al) (aparcamiento|estacionamiento)[a-z ]{0,30} con sensor/)) found.sensors = true;
  const soh = rawText.match(/(?:\bSoH\b|(?:salud|estado de salud)(?: de la)? bater[ií]a)[^\d%]{0,25}(\d{2,3})(?:[.,]\d+)?\s?%/i);
  if (soh && Number(soh[1]) >= 50 && Number(soh[1]) <= 100) found.sohPercent = Number(soh[1]);
  return found;
}

/** Muchos concesionarios anuncian el precio financiado y dejan el real en el texto. */
export function cashPriceInText(text: string): number | null {
  const match = text.match(/al contado\s*:?\s*(?:es de\s*)?(\d{1,3}(?:[.\s]\d{3})+|\d{4,6})(?:,\d{2})?\s*(?:€|euros?)/i);
  const price = match ? toInt(match[1]) : null;
  return price && price >= 3000 ? price : null;
}

/** Une dos lecturas del mismo anuncio: gana la segunda en los campos que traiga. */
export function mergeAd(base: Ad, extra: Partial<Ad>): Ad {
  const defined = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && v.length === 0)));
  return { ...base, ...defined, equipment: { ...base.equipment, ...extra.equipment } };
}
