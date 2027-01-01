import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import { sameCode } from '../lib/access.ts';
import type { Config } from '../lib/config.ts';
import type { Db } from '../lib/db.ts';
import { subscriptionSchema, type Push } from '../worker/push.ts';
import type { SearchRequest } from '../worker/scheduler.ts';
import { isRunning } from '../worker/search.ts';
import { countByModel, countListings, DEFAULT_SORT, favoriteIds, getListing, lastRun, latestChecks, listListings, markOpened, nearbySellers, newIds, PAGE_SIZE, parseModels, setFavorite, SORTS, VIEWS, type Models, type View } from './data.ts';
import { carPage, listPage } from './views/cars.ts';
import { genericPage, layout, type Html, type Tab } from './views/layout.ts';
import { alarmsPage, preferencesPage, reportPage, vehiclesPage } from './views/viewers.ts';

const PUBLIC_DIR = join(import.meta.dirname, 'public');
const ASSETS: Record<string, string> = {
  'estilo.css': 'text/css; charset=utf-8',
  'app.js': 'text/javascript; charset=utf-8',
  'sw.js': 'text/javascript; charset=utf-8',
  'icono-180.png': 'image/png',
  'icono-192.png': 'image/png',
  'icono-512.png': 'image/png',
};
const CSP = [
  "default-src 'none'", "img-src 'self' https: data:", "style-src 'self'", "script-src 'self'", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

export interface WebOptions {
  db: Db; code: string; push: Push; loadConfig: () => Config;
  /** Empieza una búsqueda en segundo plano, si no hay otra. */
  searchNow: () => SearchRequest;
  /** "/perfectcar" si la app se publica dentro de otra web. El proxy quita ese prefijo; aquí solo se pone en los enlaces. */
  basePath?: string;
}

/** Ruta en la que se publica la app, sin barra final: "" si está en la raíz del dominio. */
export function publicPath(publicUrl: string | undefined): string {
  if (!publicUrl) return '';
  if (!/^https?:\/\//.test(publicUrl) || !URL.canParse(publicUrl)) throw new Error('PUBLIC_URL no vale: tiene que ser la dirección completa, como https://tu-web.es/perfectcar');
  return new URL(publicUrl).pathname.replace(/\/+$/, '');
}

export function createWeb({ db, code, push, loadConfig, searchNow, basePath = '' }: WebOptions) {
  const app = new Hono();
  const base = `${basePath}/f/${code}/`;
  const generic = (c: Context, status: 200 | 404 | 500) => c.html(genericPage, status);
  const page = (c: Context, title: string, tab: Tab | null, body: Html) => c.html(layout({ base, title, tab, body }));

  app.use(async (c, next) => {
    await next();
    c.header('X-Robots-Tag', 'noindex, nofollow, noarchive');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Content-Security-Policy', CSP);
    // Vale para todo el dominio: si se comparte con otras webs, le toca decidirlo al proxy.
    if (!basePath) c.header('Strict-Transport-Security', 'max-age=31536000');
    if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  });

  app.get('/', (c) => generic(c, 200));
  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
  app.get('/salud', (c) => c.text('ok'));

  // Un código malo y una página que no existe responden igual, para no dar pistas.
  app.use('/f/:code/*', async (c, next) => (sameCode(c.req.param('code') ?? '', code) ? next() : generic(c, 404)));
  app.get('/f/:code', (c) => (sameCode(c.req.param('code'), code) ? c.redirect(base) : generic(c, 404)));

  const family = new Hono();

  const modelsOf = (c: Context): Models => parseModels(c.req.query('modelos') === 'ninguno', c.req.queries('modelo') ?? [], loadConfig().vehicles.map((vehicle) => vehicle.id));
  const list = (c: Context, view: View) => {
    const models = view === 'favoritos' ? null : modelsOf(c);
    const vehicles = loadConfig().vehicles;
    const counts = countListings(db, models);
    const modelCounts = countByModel(db, view);
    const sort = SORTS.find((name) => name === c.req.query('orden')) ?? DEFAULT_SORT;
    const pages = Math.max(1, Math.ceil(counts[view] / PAGE_SIZE));
    const number = Math.max(1, Math.min(pages, Number.parseInt(c.req.query('p') ?? '1', 10) || 1));
    const props = { base, view, sort, page: number, pages, cars: listListings(db, view, number, sort, models), counts, run: lastRun(db), running: isRunning(db), models, vehicles, modelCounts };
    return page(c, view === 'favoritos' ? 'Favoritos' : 'Coches', view === 'favoritos' ? 'favoritos' : 'coches', listPage(props));
  };
  // Fuera de "family" porque Hono distingue la barra final y ahí se perdería.
  app.get('/f/:code/', (c) => list(c, VIEWS.find((view) => view === c.req.query('ver')) ?? 'todos'));
  family.get('/favoritos', (c) => list(c, 'favoritos'));
  family.get('/coche/:id{[0-9]+}', (c) => {
    const found = getListing(db, Number(c.req.param('id')));
    if (!found) return c.notFound();
    const vehicle = loadConfig().vehicles.find((v) => v.id === found.listing.modelId);
    return page(c, found.listing.title, 'coches', carPage({ base, car: found.listing, links: found.links, vehicle }));
  });
  family.get('/modelos', (c) => page(c, 'Modelos', 'modelos', vehiclesPage(loadConfig(), base)));
  family.get('/preferencias', (c) => page(c, 'Preferencias', 'preferencias', preferencesPage(loadConfig())));
  family.get('/avisos', (c) => page(c, 'Avisos', 'avisos', alarmsPage(loadConfig(), push.publicKey, base)));
  family.get('/informe', (c) => {
    const config = loadConfig();
    return page(c, 'Informe', null, reportPage({
      base, run: lastRun(db), running: isRunning(db), checks: latestChecks(db, config), sellers: nearbySellers(db, config), gone: countListings(db).retirados,
    }));
  });

  family.get('/manifest.webmanifest', (c) => c.body(JSON.stringify({
    name: 'PerfectCar', short_name: 'PerfectCar', lang: 'es', id: base, start_url: base, scope: base, display: 'standalone',
    background_color: '#eef2f5', theme_color: '#eef2f5',
    icons: [
      { src: `${base}icono-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${base}icono-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${base}icono-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }), 200, { 'Content-Type': 'application/manifest+json' }));
  for (const [name, type] of Object.entries(ASSETS)) {
    const content = readFileSync(join(PUBLIC_DIR, name));
    family.get(`/${name}`, (c) => c.body(content, 200, { 'Content-Type': type, 'Cache-Control': 'private, no-cache' }));
  }
  for (const name of readdirSync(join(PUBLIC_DIR, 'modelos'))) {
    const content = readFileSync(join(PUBLIC_DIR, 'modelos', name));
    family.get(`/modelos/${name}`, (c) => c.body(content, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=604800' }));
  }

  family.use('/api/*', bodyLimit({ maxSize: 10_000 }));
  family.get('/api/favoritos', (c) => c.json(favoriteIds(db)));
  family.on(['PUT', 'DELETE'], '/api/favoritos/:id{[0-9]+}', (c) =>
    (setFavorite(db, Number(c.req.param('id')), c.req.method === 'PUT') ? c.body(null, 204) : c.notFound()));

  // Un GET no marca nada: lo pide la propia página cuando se ve la ficha o se toca el nombre. Así no cuentan las vistas previas de un enlace.
  family.get('/api/nuevos', (c) => c.json(newIds(db, modelsOf(c))));
  family.put('/api/abiertos/:id{[0-9]+}', (c) => (markOpened(db, Number(c.req.param('id'))) ? c.body(null, 204) : c.notFound()));

  family.post('/api/busqueda', (c) => {
    const result = searchNow();
    return c.json({ result }, result === 'iniciada' ? 202 : 200);
  });
  family.get('/api/busqueda', (c) => {
    const run = lastRun(db);
    return c.json({ running: isRunning(db), status: run?.status ?? null, newListings: run?.summary?.newListings ?? 0 });
  });

  const readBody = async <T>(c: Context, schema: z.ZodType<T>): Promise<T | null> => {
    const parsed = schema.safeParse(await c.req.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  };
  const endpointSchema = z.object({ endpoint: z.string().max(2000) });
  family.post('/api/suscripcion', async (c) => {
    const subscription = await readBody(c, subscriptionSchema);
    if (!subscription) return c.json({ error: 'suscripción no válida' }, 400);
    push.subscribe(subscription);
    return c.body(null, 204);
  });
  family.delete('/api/suscripcion', async (c) => {
    const body = await readBody(c, endpointSchema);
    if (body) push.unsubscribe(body.endpoint);
    return c.body(null, 204);
  });
  family.post('/api/suscripcion/prueba', async (c) => {
    const body = await readBody(c, endpointSchema);
    if (!body) return c.json({ error: 'falta la suscripción' }, 400);
    return c.json(await push.sendTo(body.endpoint, { title: 'PerfectCar', body: 'Aviso de prueba: las notificaciones funcionan.', path: '' }));
  });

  app.route('/f/:code', family);
  app.notFound((c) => generic(c, 404));
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    // Sin la dirección de la petición: lleva el código secreto.
    console.error(`Error al servir una página: ${error.message}`);
    return generic(c, 500);
  });
  return app;
}
