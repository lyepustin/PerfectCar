import type { Preferences, Source, Vehicle } from '../../lib/config.ts';
import type { Ad } from '../../lib/types.ts';
import { BlockedError, describeError, type Http } from '../http.ts';
import type { CochesMcp } from '../mcp.ts';

export interface QueryResult {
  key: string;
  ads: Ad[];
  pages: number;
  /** Se leyó todo el listado: lo que ya no aparezca ha desaparecido de verdad. */
  complete: boolean;
  error?: string;
  /** Aviso que el informe enseña aunque el portal se haya leído bien. */
  note?: string;
  blocked?: boolean;
}

export interface AdapterContext {
  source: Source;
  vehicles: Vehicle[];
  http: Http;
  preferences?: Preferences;
  mcp?: CochesMcp;
}

export interface Adapter {
  search(context: AdapterContext): Promise<QueryResult[]>;
  /** Lee la ficha de un anuncio para completar lo que falta en el listado. */
  detail?(ad: Ad, http: Http): Promise<Partial<Ad>>;
}

export interface ParsedPage { ads: Ad[]; totalPages: number; note?: string }

const DEFAULT_MAX_PAGES = 12;

/** URLs de una fuente: una por modelo y provincia, según lo que lleve la plantilla. */
export function queryUrls(source: Source): string[] {
  const expand = (urls: string[], mark: string, values: string[]) =>
    urls.flatMap((url) => (url.includes(mark) ? values.map((value) => url.replace(mark, value)) : [url]));
  const byModel = expand([source.url], '{modelo}', Object.values(source.modelos ?? {}).flat());
  return [...new Set(expand(byModel, '{provincia}', source.provincias ?? []))];
}

export function withParam(url: string, name: string, value: number): string {
  const target = new URL(url);
  target.searchParams.set(name, String(value));
  return target.href;
}

/** Recorre todas las páginas de cada URL. Un modelo que falla no impide leer los demás. */
export async function searchPages(
  { source, http }: AdapterContext,
  parsePage: (html: string, url: string) => ParsedPage,
  pageUrl: (url: string, page: number) => string,
): Promise<QueryResult[]> {
  const results: QueryResult[] = [];
  const maxPages = source.max_paginas ?? DEFAULT_MAX_PAGES;
  for (const url of queryUrls(source)) {
    const result: QueryResult = { key: url, ads: [], pages: 0, complete: false };
    results.push(result);
    try {
      let totalPages = 1;
      for (let page = 1; page <= Math.min(totalPages, maxPages); page++) {
        const target = page === 1 ? url : pageUrl(url, page);
        const response = await http.get(target);
        const parsed = parsePage(response.body, response.url);
        result.pages++;
        result.ads.push(...parsed.ads);
        totalPages = parsed.totalPages;
        if (parsed.note) result.error = parsed.note;
      }
      if (totalPages > maxPages) result.error = `solo se leyeron ${maxPages} de ${totalPages} páginas`;
      result.complete = !result.error;
    } catch (error) {
      result.error = describeError(error);
      if (error instanceof BlockedError) {
        result.blocked = true;
        break;
      }
    }
  }
  return results;
}
