import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type Config } from '../lib/config.ts';
import type { Ad } from '../lib/types.ts';
import type { Adapter, QueryResult } from '../worker/adapters/types.ts';
import { BlockedError, type Http } from '../worker/http.ts';

export const tempDir = () => mkdtempSync(join(tmpdir(), 'perfectcar-'));
export const testConfig = (): Config => loadConfig(undefined, tempDir());

/** Config con las fuentes que se pidan, todas activas y con un adaptador del mismo nombre. */
export function configWith(...ids: string[]): Config {
  return { ...testConfig(), sources: ids.map((id) => ({ id, nombre: id, adaptador: id, url: `https://${id}.example/`, activa: true, alta: '2026-12-29' })) };
}

export const ad = (over: Partial<Ad> = {}): Ad => ({
  externalId: 'a1', url: 'https://portal.example/a1', make: 'Mercedes-Benz', model: 'EQB', title: 'Mercedes-Benz EQB 250',
  year: 2024, km: 30_000, fuel: 'Eléctrico', priceCash: 33_000, city: 'Murcia', province: 'Murcia', photos: ['https://img.example/1.jpg'],
  publishedAt: '2026-12-20T10:00:00.000Z', ...over,
});

export const fakeAdapter = (result: () => Partial<QueryResult> & { ads: Ad[] }): Adapter => ({
  search: async () => [{ key: 'q', pages: 1, complete: true, ...result() }],
});

export const noHttp: Http = {
  get: async () => { throw new BlockedError('sin red en los tests'); },
  robots: async () => ({ allows: () => true, crawlDelayMs: 0, sitemaps: [] }),
  slowDown: () => {},
};

export const pages = (byUrl: Record<string, string>, sitemaps: string[] = []): Http => ({
  ...noHttp,
  get: async (url) => {
    if (!(url in byUrl)) throw new BlockedError('bloquea la lectura automática (HTTP 403)');
    return { url, body: byUrl[url]! };
  },
  robots: async () => ({ allows: () => true, crawlDelayMs: 0, sitemaps }),
});

export const nextPage = (pageProps: unknown) => `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps } })}</script>`;
export const flightPage = (text: string) => `<script>self.__next_f.push([1,${JSON.stringify(text)}])</script>`;
export const jsonLdPage = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
