import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isSeq, parseDocument } from 'yaml';
import { addedSourcesPath, CONFIG_DIR, DATA_DIR, type Candidate, type Config, type Source } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { localTime } from '../lib/time.ts';
import type { RunSummary } from '../lib/types.ts';
import { normalize, stripHtml } from '../lib/text.ts';
import { adapters } from './adapters/index.ts';
import { matchingUrls } from './adapters/sitemap.ts';
import { jsonLdAds } from './extract.ts';
import { createHttp, describeError, type Http } from './http.ts';
import { matchAd, matchModel } from './match.ts';

type CheckResult = 'ok' | 'fallo' | 'anadida' | 'pendiente' | 'sin_modelos';
interface Check { id: string; name: string; url: string; result: CheckResult; message: string }
interface Finding { result: 'activa' | 'pendiente' | 'sin_modelos'; url: string; adapter: string | null; message: string }

const RECHECK_DAYS = 14;
const KEEP_DAYS = 90;
const MAX_STOCK_PAGES = 4;
const MAX_SITEMAPS = 3;
const STOCK_LINK = /electric|ocasion|segunda-?mano|seminuev|km-?0|stock|vehiculos|coches/i;
const VEHICLE_SITEMAP = /vehic|coche|stock|ficha|ocasion|car|product/i;

const FILE_HEADER = ' Fuentes que ha añadido el revisor. Mismo formato que config/sources.yaml.\n Si una fuente está en los dos ficheros, manda la del repo.';

/** Añade o cambia una entrada de sources.yaml sin perder los comentarios. */
export function saveSource(path: string, source: Source) {
  const doc = existsSync(path) ? parseDocument(readFileSync(path, 'utf8')) : parseDocument('fuentes: []\n');
  if (!existsSync(path)) doc.commentBefore = FILE_HEADER;
  const list = doc.get('fuentes');
  if (!isSeq(list)) throw new Error(`${path} no tiene la lista "fuentes"`);
  list.flow = false;
  const index = (doc.toJS() as { fuentes: Source[] }).fuentes.findIndex((s) => s.id === source.id);
  if (index < 0) {
    list.add(doc.createNode(source));
  } else {
    for (const [key, value] of Object.entries(source)) if (value !== undefined) doc.setIn(['fuentes', index, key], value);
    if (source.pendiente === undefined) doc.deleteIn(['fuentes', index, 'pendiente']);
  }
  writeFileSync(path, doc.toString({ lineWidth: 0 }));
}

const isAdmitted = (config: Config) => (ad: Parameters<typeof matchAd>[0]) => 'vehicle' in matchAd(ad, config.vehicles, config.preferences);

function stockLinks(html: string, pageUrl: string): string[] {
  const { host } = new URL(pageUrl);
  const links = new Set<string>();
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref=["']([^"'#]+)["']/gi)) {
    let url: URL;
    try { url = new URL(href!.replaceAll('&amp;', '&'), pageUrl); } catch { continue; }
    if (url.host === host && url.protocol === 'https:' && STOCK_LINK.test(url.pathname) && url.href !== pageUrl) links.add(url.href);
  }
  // Primero los listados de eléctricos, luego las direcciones más cortas, que suelen ser el listado general.
  return [...links].sort((a, b) => Number(/electric/i.test(b)) - Number(/electric/i.test(a)) || a.length - b.length).slice(0, MAX_STOCK_PAGES);
}

async function probePages(candidate: Candidate, config: Config, http: Http): Promise<Finding> {
  const home = await http.get(candidate.url);
  let best: Finding = { result: 'sin_modelos', url: candidate.url, adapter: null, message: 'se puede leer, pero no se han visto modelos buscados' };
  const queue = [candidate.url, ...stockLinks(home.body, home.url)];
  for (const url of queue) {
    let page;
    try { page = url === candidate.url ? home : await http.get(url); } catch { continue; }
    const admitted = jsonLdAds(page.body, page.url).filter(isAdmitted(config));
    if (admitted.length) return { result: 'activa', url, adapter: 'jsonld', message: `se lee bien: ${admitted.length} coches de modelos buscados` };
    const text = normalize(stripHtml(page.body));
    const mentioned = config.vehicles.find((v) => matchModel(text, text, [v]));
    if (mentioned && best.result === 'sin_modelos') {
      best = { result: 'pendiente', url, adapter: null, message: `nombra modelos buscados (${mentioned.marca} ${mentioned.modelo}), pero hace falta un adaptador para leer sus anuncios` };
    }
  }
  return best;
}

async function probeSitemap(url: string, config: Config, http: Http): Promise<Finding | null> {
  const { body } = await http.get(url);
  if (/<sitemapindex/.test(body)) {
    const children = [...body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map(([, child]) => child!).filter((child) => VEHICLE_SITEMAP.test(new URL(child).pathname));
    for (const child of children.slice(0, MAX_SITEMAPS)) {
      const found = await probeSitemap(child, config, http).catch(() => null);
      if (found && found.result !== 'sin_modelos') return found;
    }
    return null;
  }
  const urls = matchingUrls(body, config.vehicles);
  if (!urls.length) return { result: 'sin_modelos', url, adapter: null, message: 'se puede leer, pero hoy no tiene modelos buscados' };
  let readable = false;
  for (const adUrl of urls.slice(0, 5)) {
    const page = await http.get(adUrl).catch(() => null);
    const ads = page ? jsonLdAds(page.body, page.url) : [];
    readable ||= ads.length > 0;
    if (ads.some(isAdmitted(config))) return { result: 'activa', url, adapter: 'sitemap', message: `se lee bien: ${urls.length} fichas de modelos buscados` };
  }
  return readable
    ? { result: 'sin_modelos', url, adapter: null, message: 'se puede leer, pero los coches vistos no pasan los filtros' }
    : { result: 'pendiente', url, adapter: null, message: 'tiene fichas de modelos buscados, pero hace falta un adaptador para leerlas' };
}

/** Prueba una web nueva y dice si sirve ya, si le falta un adaptador o si no aporta. */
export async function probeCandidate(candidate: Candidate, config: Config, http: Http): Promise<Finding> {
  if (candidate.url.endsWith('.xml')) {
    return (await probeSitemap(candidate.url, config, http)) ?? { result: 'sin_modelos', url: candidate.url, adapter: null, message: 'no tiene fichas de coches' };
  }
  const pages = await probePages(candidate, config, http);
  if (pages.result === 'activa') return pages;
  const { sitemaps } = await http.robots(candidate.url);
  for (const url of sitemaps.slice(0, MAX_SITEMAPS)) {
    const found = await probeSitemap(url, config, http).catch(() => null);
    if (found?.result === 'activa') return found;
    if (found?.result === 'pendiente' && pages.result === 'sin_modelos') return found;
  }
  return pages;
}

export interface ReviewOptions {
  http?: Http;
  now?: () => Date;
  log?: (message: string) => void;
  /** "repo" escribe en config/sources.yaml; "data", en el disco del servidor. */
  target?: 'repo' | 'data';
  configDir?: string;
  dataDir?: string;
}

export async function reviewSources(db: Db, config: Config, options: ReviewOptions = {}): Promise<Check[]> {
  const { http = createHttp(), now = () => new Date(), log = () => {}, target = 'data', configDir = CONFIG_DIR, dataDir = DATA_DIR } = options;
  const path = target === 'repo' ? join(configDir, 'sources.yaml') : addedSourcesPath(dataDir);
  const startedAt = now();
  const date = localTime(startedAt, config.notifications.zona_horaria).date;
  const checks: Check[] = [];
  const insert = db.prepare('INSERT INTO source_checks (local_date, checked_at, source_id, name, url, result, message) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const record = (check: Check) => {
    checks.push(check);
    insert.run(date, now().toISOString(), check.id, check.name, check.url, check.result, check.message);
    log(`${check.name}: ${check.result} (${check.message})`);
  };

  // Las activas ya las ha recorrido la búsqueda del día: se aprovecha su resultado en vez de leerlas otra vez.
  const lastRun = db.prepare('SELECT summary FROM runs WHERE local_date = ? AND summary IS NOT NULL ORDER BY id DESC').get(date);
  const reports = lastRun ? (JSON.parse(String(lastRun.summary)) as RunSummary).sources : [];
  for (const source of config.sources.filter((s) => s.activa)) {
    const base = { id: source.id, name: source.nombre, url: source.url };
    const report = reports.find((r) => r.id === source.id);
    if (!report) continue;
    const works = report.read > 0 || report.status === 'ok';
    record({ ...base, result: works ? 'ok' : 'fallo', message: works ? `${report.read} anuncios leídos${report.message ? `; ${report.message}` : ''}` : report.message ?? 'no devuelve anuncios' });
  }

  for (const source of config.sources.filter((s) => !s.activa)) {
    const base = { id: source.id, name: source.nombre, url: source.url };
    const adapter = source.adaptador ? adapters[source.adaptador] : undefined;
    if (!adapter) {
      record({ ...base, result: 'pendiente', message: source.pendiente ?? 'desactivada en sources.yaml' });
      continue;
    }
    const results = await adapter.search({ source: { ...source, max_paginas: 1 }, vehicles: config.vehicles, http, preferences: config.preferences });
    const ads = results.flatMap((r) => r.ads);
    const admitted = ads.filter(isAdmitted(config)).length;
    if (!ads.length) {
      record({ ...base, result: 'pendiente', message: results.find((r) => r.error)?.error ?? source.pendiente ?? 'no devuelve anuncios' });
    } else if (admitted && source.pendiente && (target === 'repo' || !isInRepo(configDir, source.id))) {
      const { pendiente: _reason, ...ready } = source;
      saveSource(path, { ...ready, activa: true });
      record({ ...base, result: 'anadida', message: `ya se puede leer y queda activa: ${admitted} coches de modelos buscados` });
    } else {
      record({ ...base, result: 'pendiente', message: admitted ? 'ya se puede leer: ponla activa en config/sources.yaml' : 'se puede leer, pero hoy no tiene modelos buscados' });
    }
  }

  const known = new Set(config.sources.map((s) => s.id));
  const since = new Date(startedAt.getTime() - RECHECK_DAYS * 86_400_000).toISOString();
  const recent = db.prepare('SELECT 1 FROM source_checks WHERE source_id = ? AND checked_at > ?');
  for (const candidate of config.candidates) {
    if (known.has(candidate.id) || recent.get(candidate.id, since)) continue;
    const base = { id: candidate.id, name: candidate.nombre, url: candidate.url };
    try {
      const found = await probeCandidate(candidate, config, http);
      if (found.result === 'sin_modelos') {
        record({ ...base, result: 'sin_modelos', message: found.message });
        continue;
      }
      const active = found.result === 'activa';
      saveSource(path, {
        id: candidate.id, nombre: candidate.nombre, adaptador: found.adapter, url: found.url, activa: active, alta: date,
        ...(active ? {} : { pendiente: found.message }),
      });
      record({ ...base, url: found.url, result: active ? 'anadida' : 'pendiente', message: active ? `añadida como activa: ${found.message}` : `añadida como pendiente: ${found.message}` });
    } catch (error) {
      record({ ...base, result: 'fallo', message: describeError(error) });
    }
  }

  db.prepare('DELETE FROM source_checks WHERE checked_at < ?').run(new Date(startedAt.getTime() - KEEP_DAYS * 86_400_000).toISOString());
  return checks;
}

const isInRepo = (configDir: string, id: string): boolean =>
  (parseDocument(readFileSync(join(configDir, 'sources.yaml'), 'utf8')).toJS() as { fuentes: Source[] }).fuentes.some((s) => s.id === id);
