import type { Ad } from '../../lib/types.ts';
import { stripHtml, toInt } from '../../lib/text.ts';
import { detectEquipment } from '../extract.ts';
import { ParseError } from '../http.ts';
import { searchPages, withParam, type Adapter, type ParsedPage } from './types.ts';

const ORIGIN = 'https://ocasion.mercedes-benz.es';
const PAGE_SIZE = 12;

const photosIn = (html: string) => [...new Set([...html.matchAll(/data-src="(https:\/\/img\.autodo\.eu\/[^"]+)"/g)].map(([, url]) => url!))].slice(0, 12);

function parseCard(id: string, html: string): Ad {
  const model = stripHtml(html.match(/class="manufacturer">[\s\S]*?<\/span><br>([^<]+)/)?.[1] ?? '');
  const facts = [...html.matchAll(/class="vc-vehicle-attribute-text">([\s\S]*?)<\/p>/g)].map(([, text]) => stripHtml(text!));
  const registered = facts.find((fact) => /^\d{2}\.\d{2}\.\d{4}$/.test(fact));
  const [seller, place] = [...html.matchAll(/<span>([^<]+)<\/span><\/span>/g)].map(([, text]) => stripHtml(text!));
  const [, postalCode, city] = place?.match(/^(\d{5})\s+(.+)$/) ?? [];
  return {
    externalId: id,
    url: `${ORIGIN}/vehicle?vehicle=${id}`,
    make: 'Mercedes-Benz',
    model,
    title: `Mercedes-Benz ${model}`,
    year: registered ? Number(registered.slice(-4)) : null,
    km: toInt(facts.find((fact) => /^[\d.]+ km$/.test(fact))),
    fuel: facts.find((fact) => /el[eé]ctric|gasolina|di[eé]sel|h[ií]brid/i.test(fact)) ?? null,
    // La web da un solo precio, con IVA, sin decir si es al contado.
    priceAdvertised: toInt(stripHtml(html.match(/vehicle_price_headline"[^>]*>([\s\S]*?)<sup/)?.[1] ?? '')),
    city: city ?? null,
    postalCode: postalCode ?? null,
    seller: seller ?? null,
    photos: photosIn(html),
  };
}

export function parseList(html: string): ParsedPage {
  const total = stripHtml(html).match(/([\d.]+) vehículos?\b/)?.[1];
  const cards = html.split(/id="resultListItem(?=\d+")/).slice(1);
  if (!cards.length && total !== '0') throw new ParseError('Mercedes-Benz Certified ya no trae la lista de anuncios');
  return {
    totalPages: Math.ceil((toInt(total) ?? cards.length) / PAGE_SIZE) || 1,
    ads: cards.map((card) => parseCard(card.slice(0, card.indexOf('"')), card)),
  };
}

export function parseDetail(html: string): Partial<Ad> {
  const color = html.match(/Color exterior[^<]*<\/div>\s*<div class="data-value">([\s\S]*?)<\/div>/)?.[0];
  const equipment = [...html.matchAll(/class="eq-item eq-search-source">([^<]+)/g)].map(([, text]) => text!.trim());
  if (!color && !equipment.length) throw new ParseError('Mercedes-Benz Certified ya no trae la ficha del anuncio');
  const [, general, name] = stripHtml(color ?? '').match(/Color exterior(?: \(([^)]+)\))?\s*(.*)/) ?? [];
  return {
    // El color general ("gris") va delante porque el nombre comercial no siempre lo dice.
    color: [general, name].filter(Boolean).join(' · ') || null,
    photos: photosIn(html),
    equipment: detectEquipment(equipment.join(' . ')),
  };
}

export const mercedes: Adapter = {
  search: (context) => searchPages(context, parseList, (url, page) => withParam(url, 'page', page)),
  detail: async (ad, http) => parseDetail((await http.get(ad.url)).body),
};
