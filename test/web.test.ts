import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createWeb, publicPath } from '../app/web.ts';
import { openDb } from '../lib/db.ts';
import type { Ad } from '../lib/types.ts';
import { createPush } from '../worker/push.ts';
import type { SearchRequest } from '../worker/scheduler.ts';
import { runSearch } from '../worker/search.ts';
import { reviewSources } from '../worker/review-sources.ts';
import { ad, configWith, fakeAdapter, noHttp, tempDir } from './helpers.ts';

const code = 'codigo-de-prueba-000000000';
const db = openDb(':memory:');
const config = configWith('uno');
await runSearch(db, config, { http: noHttp, adapters: { uno: fakeAdapter(() => ({ ads: [ad({ title: 'EQB <script>alert(1)</script>' })] })) } });
let asked = 0;
let answer: SearchRequest = 'iniciada';
const web = createWeb({ db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h', send: (async () => {}) as never }), loadConfig: () => config, searchNow: () => { asked++; return answer; } });
const get = async (path: string, init?: RequestInit) => {
  const response = await web.request(path, init);
  return { status: response.status, headers: response.headers, body: await response.text() };
};
const inside = (path: string, init?: RequestInit) => get(`/f/${code}/${path}`, init);

test('sin el código no se ve nada, y todo responde igual', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  for (const path of ['/f/otro-codigo-000000000000000/', '/f/otro-codigo-000000000000000', '/f/otro/api/favoritos', '/f/otro/app.js', '/no-existe']) {
    const { status, body } = await get(path);
    assert.deepEqual([status, body], [404, home.body], path);
  }
  assert.doesNotMatch(home.body, /EQB|coche|f\//i);
  assert.equal((await get('/f/otro/api/favoritos/1', { method: 'PUT' })).status, 404);
});

test('nada se indexa ni filtra la dirección', async () => {
  for (const path of ['/', `/f/${code}/`, `/f/${code}/app.js`]) {
    const { headers } = await get(path);
    assert.match(headers.get('x-robots-tag')!, /noindex/);
    assert.equal(headers.get('referrer-policy'), 'no-referrer');
  }
  assert.match((await get('/robots.txt')).body, /Disallow: \/$/m);
});

test('con el código se abren todas las páginas', async () => {
  assert.equal((await get(`/f/${code}`)).headers.get('location'), `/f/${code}/`);
  for (const path of ['', '?ver=cumplen', '?ver=nuevos', '?ver=cerca', '?ver=retirados', '?ver=raro&orden=raro&p=-4', '?orden=precio&p=99', 'favoritos?orden=cercania', 'favoritos', 'coche/1', 'modelos', 'preferencias', 'avisos', 'informe', 'manifest.webmanifest', 'sw.js', 'estilo.css']) {
    assert.equal((await inside(path)).status, 200, path);
  }
  assert.equal((await inside('coche/99')).status, 404);
  assert.equal((await inside('coche/abc')).status, 404);
  assert.equal(JSON.parse((await inside('manifest.webmanifest')).body).start_url, `/f/${code}/`);
});

test('la ruta sale de PUBLIC_URL', () => {
  for (const url of [undefined, '', 'https://perfectcar.onrender.com', 'https://perfectcar.onrender.com/']) assert.equal(publicPath(url), '', url);
  for (const url of ['https://web.example/perfectcar', 'https://web.example/perfectcar/']) assert.equal(publicPath(url), '/perfectcar', url);
  for (const url of ['web.example/perfectcar', 'web.example:443/perfectcar', 'https://']) assert.throws(() => publicPath(url), /PUBLIC_URL/, url);
});

test('detrás de un prefijo, todos los enlaces lo llevan', async () => {
  const prefixed = createWeb({ db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada', basePath: '/perfectcar' });
  const base = `/perfectcar/f/${code}/`;
  assert.equal((await prefixed.request(`/f/${code}`)).headers.get('location'), base);
  const manifest = JSON.parse(await (await prefixed.request(`/f/${code}/manifest.webmanifest`)).text());
  assert.deepEqual([manifest.start_url, manifest.scope], [base, base]);
  for (const path of ['', 'favoritos', 'coche/1', 'avisos', 'informe']) {
    const body = await (await prefixed.request(`/f/${code}/${path}`)).text();
    assert.match(body, new RegExp(`data-base="${base}"`));
    assert.doesNotMatch(body, /(href|src)="\/f\//, path);
  }
  // HSTS afectaría a las demás webs del mismo dominio.
  assert.equal((await prefixed.request('/')).headers.get('strict-transport-security'), null);
  assert.ok((await get('/')).headers.get('strict-transport-security'));
});

test('el texto de los anuncios no se ejecuta', async () => {
  assert.doesNotMatch((await inside('')).body, /<script>alert/);
});

test('las preferencias enseñan lo que dice el fichero: blanco o negro', async () => {
  const { body } = await inside('preferencias');
  for (const label of ['Asientos ventilados', 'Asientos calefactables', 'Techo panorámico', 'Cámara y sensores']) assert.ok(body.includes(label), label);
  assert.doesNotMatch(body + (await inside('coche/1')).body, /\bACC\b|bomba de calor/i);
  assert.match(body, /blanco o negro/);
  assert.doesNotMatch(body, /plata|beige/i);
});

test('los favoritos se comparten y se quitan', async () => {
  assert.equal((await inside('api/favoritos/1', { method: 'PUT' })).status, 204);
  assert.equal((await inside('api/favoritos/1', { method: 'PUT' })).status, 204);
  assert.deepEqual(JSON.parse((await inside('api/favoritos')).body), [1]);
  assert.match((await inside('favoritos')).body, /coche\/1/);
  assert.equal((await inside('api/favoritos/99', { method: 'PUT' })).status, 404);
  await inside('api/favoritos/1', { method: 'DELETE' });
  assert.deepEqual(JSON.parse((await inside('api/favoritos')).body), []);
});

test('suscripción a los avisos', async () => {
  const post = (path: string, body: unknown) => inside(path, { method: 'POST', body: JSON.stringify(body) });
  const endpoint = 'https://fcm.googleapis.com/fcm/send/x';
  assert.equal((await post('api/suscripcion', { endpoint, keys: { p256dh: 'p', auth: 'a' } })).status, 204);
  assert.equal(JSON.parse((await post('api/suscripcion/prueba', { endpoint })).body).sent, 1);
  assert.equal((await post('api/suscripcion', { endpoint: 'https://evil.example/x', keys: { p256dh: 'p', auth: 'a' } })).status, 400);
  assert.equal((await inside('api/suscripcion', { method: 'POST', body: 'x' })).status, 400);
  assert.equal((await post('api/suscripcion', { endpoint: 'x'.repeat(20_000) })).status, 413);
});

/** Una web aparte, con los anuncios que se pidan en cada portal. */
async function webWith(stock: Record<string, Ad[]>, basePath = '/perfectcar') {
  const own = openDb(':memory:');
  const using = configWith(...Object.keys(stock));
  await runSearch(own, using, { http: noHttp, adapters: Object.fromEntries(Object.entries(stock).map(([id, ads]) => [id, fakeAdapter(() => ({ ads }))])) });
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => using, searchNow: () => 'iniciada', basePath });
  return async (path: string) => (await app.request(`/f/${code}/${path}`)).text();
}
const links = (body: string) => [...body.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)]
  .map(([, href, text]) => [text!.replace(/<[^>]*>/g, '').trim(), href!.replaceAll('&amp;', '&')] as const);
const linkTo = (body: string, text: string) => links(body).find(([label]) => label === text)?.[1];

test('las páginas y los filtros conservan el orden, con y sin prefijo', async () => {
  for (const prefix of ['/perfectcar', '']) {
    const open = await webWith({ uno: Array.from({ length: 45 }, (_, i) => ad({ externalId: String(i), km: 10_000 + i * 1_000 })) }, prefix);
    const base = `${prefix}/f/${code}/`;
    const second = await open('?ver=cumplen&orden=precio&p=2');
    assert.equal(second.match(/<article/g)!.length, 20);
    assert.match(second, /Página 2 de 3/);
    assert.equal(linkTo(second, 'Anterior'), `${base}?ver=cumplen&orden=precio`);
    assert.equal(linkTo(second, 'Siguiente'), `${base}?ver=cumplen&orden=precio&p=3`);
    assert.equal(linkTo(second, 'Cercanía'), `${base}?ver=cumplen&orden=cercania`);
    assert.equal(linkTo(second, 'Más reciente'), `${base}?ver=cumplen&orden=reciente`);
    assert.equal(linkTo(second, 'Sin abrir'), `${base}?ver=cumplen`);
    assert.equal(linkTo(second, 'Todos 45'), `${base}?orden=precio`);
    const last = await open('?orden=precio&p=99');
    assert.match(last, /Página 3 de 3/);
    assert.equal(linkTo(last, 'Siguiente'), undefined);
    assert.equal(linkTo(await open(''), 'Anterior'), undefined);
    const recent = await open('?ver=cumplen&orden=reciente&p=2');
    assert.equal(linkTo(recent, 'Anterior'), `${base}?ver=cumplen&orden=reciente`);
    assert.equal(linkTo(recent, 'Siguiente'), `${base}?ver=cumplen&orden=reciente&p=3`);
    assert.equal(linkTo(recent, 'Todos 45'), `${base}?orden=reciente`);
    assert.equal(linkTo(recent, 'Precio'), `${base}?ver=cumplen&orden=precio`);
    const byDefault = await open('?p=2');
    assert.equal(linkTo(byDefault, 'Anterior'), base);
    assert.equal(linkTo(byDefault, 'Siguiente'), `${base}?p=3`);
    assert.equal(linkTo(byDefault, 'Todos 45'), base);
    assert.match(byDefault, /Todos · Sin abrir/);
  }
});

test('la lista por defecto pone delante los coches sin abrir, y Precio no los reordena', async () => {
  const own = openDb(':memory:');
  await runSearch(own, config, { http: noHttp, adapters: { uno: fakeAdapter(() => ({ ads: [
    ad({ externalId: 'a', km: 10_000, title: 'EQB sin abrir antiguo', publishedAt: '2026-12-10T00:00:00.000Z', priceCash: 28_000 }),
    ad({ externalId: 'b', km: 20_000, title: 'EQB abierto reciente', publishedAt: '2026-12-28T00:00:00.000Z', priceCash: 22_000 }),
    ad({ externalId: 'c', km: 30_000, title: 'EQB sin abrir reciente', publishedAt: '2026-12-20T00:00:00.000Z', priceCash: 31_000 }),
  ] })) } });
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada' });
  const opened = listId(own, 20_000);
  assert.equal((await app.request(`/f/${code}/api/abiertos/${opened}`, { method: 'PUT' })).status, 204);
  const html = async (path: string) => (await app.request(`/f/${code}/${path}`)).text();
  const titles = (body: string) => [...body.matchAll(/<article[\s\S]*?<h2>[\s\S]*?<a\b[^>]*>([^<]+)/g)].map((match) => match[1]);
  assert.deepEqual(titles(await html('')), ['Mercedes-Benz EQB sin abrir reciente', 'Mercedes-Benz EQB sin abrir antiguo', 'Mercedes-Benz EQB abierto reciente']);
  assert.deepEqual(titles(await html('?orden=reciente')), ['Mercedes-Benz EQB abierto reciente', 'Mercedes-Benz EQB sin abrir reciente', 'Mercedes-Benz EQB sin abrir antiguo']);
  assert.deepEqual(titles(await html('?orden=precio')), ['Mercedes-Benz EQB abierto reciente', 'Mercedes-Benz EQB sin abrir antiguo', 'Mercedes-Benz EQB sin abrir reciente']);
  assert.match(await html(''), /Todos · Sin abrir/);
});

const listId = (db: ReturnType<typeof openDb>, km: number) => Number(db.prepare('SELECT id FROM listings WHERE km = ?').get(km)!.id);

test('el título abre el primer anuncio en otra pestaña y la ficha enseña todos', async () => {
  const open = await webWith({ uno: [ad()], dos: [ad({ externalId: 'z', url: 'https://dos.example/z', km: 30_050 })] });
  const list = await open('');
  assert.match(list, /<h2>.*<a href="https:\/\/portal\.example\/a1" target="_blank" rel="noopener noreferrer" data-opens="1">/);
  assert.equal(linkTo(list, 'Ver ficha'), `/perfectcar/f/${code}/coche/1`);
  assert.match(list, new RegExp(`class="photo" href="/perfectcar/f/${code}/coche/1"`));
  const car = await open('coche/1');
  assert.match(car, /https:\/\/portal\.example\/a1[\s\S]*https:\/\/dos\.example\/z/);
});

test('un coche nuevo lleva la etiqueta junto al nombre y su tarjeta otro fondo; los demás, no', async () => {
  const own = openDb(':memory:');
  const stock = [ad({ title: 'Mercedes-Benz EQB 250' })];
  const search = (at: string) => runSearch(own, config, { http: noHttp, now: () => new Date(at), adapters: { uno: fakeAdapter(() => ({ ads: stock })) } });
  await search('2026-12-28T07:00:00Z');
  stock.push(ad({ externalId: 'b', km: 60_000, title: 'Mercedes-Benz EQB 300' }));
  await search('2026-12-29T07:00:00Z');
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada' });
  const open = async (path: string) => (await app.request(`/f/${code}/${path}`)).text();

  const list = await open('');
  const card = (name: string) => list.match(/<article[\s\S]*?<\/article>/g)!.find((html) => html.includes(name))!;
  assert.match(card('EQB 300'), /<article class="card card-new" data-new="2">[\s\S]*<h2><span class="badge badge-new">Nuevo<\/span> <a /);
  assert.doesNotMatch(card('EQB 250'), /card-new|Nuevo/);
  assert.equal(linkTo(list, 'Nuevos 1'), `/f/${code}/?ver=nuevos`);
  const only = await open('?ver=nuevos');
  assert.match(only, /EQB 300/);
  assert.doesNotMatch(only, /EQB 250/);
});

test('abrir la ficha quita la marca y baja el número; pedir páginas con GET, no', async () => {
  const own = openDb(':memory:');
  const stock = [ad({ title: 'Mercedes-Benz EQB 250' })];
  const search = (at: string) => runSearch(own, config, { http: noHttp, now: () => new Date(at), adapters: { uno: fakeAdapter(() => ({ ads: stock })) } });
  await search('2026-12-27T07:00:00Z');
  stock.push(ad({ externalId: 'b', km: 60_000 }), ad({ externalId: 'c', km: 90_000 }));
  await search('2026-12-28T07:00:00Z');
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada' });
  const open = async (path: string) => (await app.request(`/f/${code}/${path}`)).text();
  const put = async (path: string, key = code) => (await app.request(`/f/${key}/api/${path}`, { method: 'PUT' })).status;
  const check = async (...ids: number[]) => {
    const list = await open('');
    assert.deepEqual([...list.matchAll(/card-new" data-new="(\d+)"/g)].map((match) => Number(match[1])).sort(), ids);
    assert.equal(list.match(/badge-new/g)?.length ?? 0, ids.length);
    assert.ok(linkTo(list, `Nuevos ${ids.length}`));
    assert.deepEqual((JSON.parse(await open('api/nuevos')) as number[]).sort(), ids);
    assert.equal((await open('?ver=nuevos')).match(/<article/g)?.length ?? 0, ids.length);
  };

  await check(2, 3);
  assert.match(await open('coche/2'), /<article class="car" data-car="2">/);
  for (const method of ['GET', 'HEAD', 'POST']) await app.request(`/f/${code}/api/abiertos/2`, { method });
  assert.equal(await put('abiertos/2', 'otro-codigo-000000000000000'), 404);
  assert.equal(await put('abiertos/99'), 404);
  await check(2, 3);

  assert.equal(await put('abiertos/2'), 204);
  await check(3);
  assert.equal(await put('abiertos/2'), 204, 'abrirla otra vez no cambia nada');
  assert.equal(await put('abiertos/1'), 204, 'un coche que no era nuevo también se puede abrir');
  await check(3);

  await search('2026-12-29T07:00:00Z');
  await check();
  assert.match(await open('?ver=nuevos'), /No queda ningún coche nuevo sin abrir/);
});

/** Ejecuta app.js con una página de mentira y apunta qué pide que se guarde. */
function browserWith({ car, visibilityState = 'visible' }: { car?: string; visibilityState?: string }) {
  const saved: string[] = [];
  const storage = new Map<string, string>();
  const listeners: [string, (event: unknown) => void][] = [];
  const document = {
    visibilityState, body: { dataset: { base: '/' } }, getElementById: () => null, querySelectorAll: () => [],
    querySelector: (selector: string) => (car && selector === '[data-car]' ? { dataset: { car } } : null),
    addEventListener: (type: string, listener: (event: unknown) => void) => { listeners.push([type, listener]); },
    removeEventListener: () => {},
  };
  runInNewContext(readFileSync(new URL('../app/public/app.js', import.meta.url), 'utf8'), {
    document, navigator: {}, window: { addEventListener: () => {} }, sessionStorage: { getItem: () => null, setItem: () => {} },
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); } },
    fetch: async (url: string, { method }: { method: string }) => { if (method !== 'GET') saved.push(`${method} ${url}`); return { ok: true, json: async () => [] }; },
  });
  const tap = (selector: string, dataset: Record<string, string>) => {
    const target = { closest: (asked: string) => (asked === selector ? { dataset } : null) };
    for (const [type, listener] of listeners) if (type === 'click') listener({ target });
  };
  return { saved, tap };
}

test('solo se marca al ver la ficha o al tocar el nombre, no al cargar la lista ni con la página oculta', async () => {
  const list = browserWith({});
  await setImmediate();
  assert.deepEqual(list.saved, []);
  list.tap('.photo', {});
  await setImmediate();
  assert.deepEqual(list.saved, []);
  list.tap('[data-opens]', { opens: '2' });
  await setImmediate();
  assert.deepEqual(list.saved, ['PUT /api/abiertos/2']);

  const page = browserWith({ car: '3' });
  await setImmediate();
  assert.deepEqual(page.saved, ['PUT /api/abiertos/3']);
  const hidden = browserWith({ car: '3', visibilityState: 'hidden' });
  await setImmediate();
  assert.deepEqual(hidden.saved, []);
});

test('un enlace raro en un anuncio no llega al título', async () => {
  const open = await webWith({ uno: [ad({ url: 'javascript:alert(1)' })] });
  assert.doesNotMatch(await open(''), /href="javascript/);
});

test('la fecha dice si es de publicación o de la primera vez que se vio', async () => {
  const open = await webWith({ uno: [ad({ publishedAt: '2026-11-05T10:00:00.000Z' }), ad({ externalId: 'b', km: 60_000, publishedAt: null })] });
  for (const body of [await open(''), await open('coche/1') + await open('coche/2')]) {
    assert.match(body, /Publicado el <time[^>]*>5 nov 2026/);
    assert.match(body, /Visto por primera vez el <time[^>]*>[^<]*\(hoy\)/);
  }
});

test('buscar ahora: solo con el código, y dice si ya hay una en marcha', async () => {
  assert.equal((await get('/f/otro-codigo-000000000000000/api/busqueda', { method: 'POST' })).status, 404);
  assert.equal(asked, 0);
  const started = await inside('api/busqueda', { method: 'POST' });
  assert.deepEqual([started.status, JSON.parse(started.body)], [202, { result: 'iniciada' }]);
  answer = 'buscando';
  const refused = await inside('api/busqueda', { method: 'POST' });
  assert.deepEqual([refused.status, JSON.parse(refused.body)], [200, { result: 'buscando' }]);

  assert.deepEqual(JSON.parse((await inside('api/busqueda')).body), { running: false, status: 'ok', newListings: 1 });
  const id = db.prepare('INSERT INTO runs (local_date, started_at) VALUES (?, ?)').run('2026-12-29', new Date().toISOString()).lastInsertRowid;
  assert.equal(JSON.parse((await inside('api/busqueda')).body).running, true);
  for (const path of ['', 'informe']) assert.match((await inside(path)).body, /data-running="true"[\s\S]*id="search-start" disabled[\s\S]*Buscando ahora/, path);
  db.prepare('DELETE FROM runs WHERE id = ?').run(id);
  assert.match((await inside('')).body, /data-running="false"/);
});

test('el aviso de lista incompleta va antes del título, y el botón de buscar dentro de la cabecera', async () => {
  for (const basePath of ['/perfectcar', '']) {
    const own = openDb(':memory:');
    const using = configWith('uno', 'dos');
    const open = async (path: string) => (await createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => using, searchNow: () => 'iniciada', basePath }).request(`/f/${code}/${path}`)).text();
    const search = (failing: boolean) => runSearch(own, using, { http: noHttp, adapters: {
      uno: fakeAdapter(() => ({ ads: [ad()] })),
      dos: fakeAdapter(() => { if (failing) throw new Error('HTTP 500'); return { ads: [] }; }),
    } });

    await search(true);
    const body = await open('');
    assert.match(body, new RegExp(`<main>\\s*<a class="banner" href="${basePath}/f/${code}/informe">Lista incompleta: 1 portal sin leer</a>[\\s\\S]*<h1>`));
    assert.match(body.match(/<header[\s\S]*?<\/header>/)![0], /<h1>Coches<\/h1>[\s\S]*id="search-start"/);
    assert.doesNotMatch(await open('favoritos'), /class="banner"|id="search-start"/);

    await search(false);
    assert.doesNotMatch(await open(''), /class="banner"/);

    using.sources[1]!.activa = false;
    await search(true);
    assert.doesNotMatch(await open(''), /class="banner"/, 'un portal inactivo no cuenta');
  }
});

test('los filtros y el orden empiezan plegados, con un resumen de lo elegido', async () => {
  for (const prefix of ['/perfectcar', '']) {
    const open = await webWith({ uno: [ad(), ad({ externalId: 'b', km: 60_000 })] }, prefix);
    for (const [path, summary] of [
      ['', 'Filtrar y ordenar Todos · Sin abrir'],
      ['?orden=reciente', 'Filtrar y ordenar Todos · Más reciente'],
      ['?ver=nuevos&orden=precio', 'Filtrar y ordenar Nuevos · Precio'],
      ['?ver=cerca&orden=preferencias', 'Filtrar y ordenar Cerca · Más preferencias'],
      ['?modelo=mercedes-eqb', 'Filtrar y ordenar Mercedes-Benz EQB · Todos · Sin abrir'],
      ['?modelo=audi-q4&modelo=tesla-model-y&orden=precio', 'Filtrar y ordenar 2 modelos · Todos · Precio'],
      ['?modelos=ninguno&ver=nuevos', 'Filtrar y ordenar Ningún modelo · Nuevos · Sin abrir'],
    ] as const) {
      const body = await open(path);
      const control = body.match(/<details class="filters">[\s\S]*?<\/details>/)![0];
      assert.equal(control.match(/<summary>([\s\S]*?)<\/summary>/)![1]!.replace(/<[^>]*>/g, '').trim(), summary);
      assert.match(control, /aria-label="Filtros"[\s\S]*aria-label="Ordenar"/);
      assert.doesNotMatch(body.replace(control, ''), /class="(chips|sorts)"/);
    }
    assert.doesNotMatch(await open('favoritos'), /<details/);
  }
});

const eqb = (over: Partial<Ad> = {}) => ad(over);
const q4 = (over: Partial<Ad> = {}) => ad({ make: 'Audi', model: 'Q4', title: 'Audi Q4 e-tron', ...over });
const modelY = (over: Partial<Ad> = {}) => ad({ make: 'Tesla', model: 'Model Y', title: 'Tesla Model Y', ...over });
const bz4x = (over: Partial<Ad> = {}) => ad({ make: 'Toyota', model: 'bZ4X', title: 'Toyota bZ4X', ...over });
const titlesIn = (body: string) => [...body.matchAll(/<article[\s\S]*?<h2>[\s\S]*?<a\b[^>]*>([^<]+)/g)].map((match) => match[1]);
const modelNav = (body: string) => body.match(/<nav class="chips models"[\s\S]*?<\/nav>/)![0];

test('el filtro de modelos sale de vehicles.yaml, también un modelo añadido después', async () => {
  const open = await webWith({ uno: [eqb()] });
  const body = await open('');
  const nav = modelNav(body);
  for (const vehicle of config.vehicles) assert.ok(nav.includes(`${vehicle.marca} ${vehicle.modelo}`), vehicle.id);
  assert.ok(nav.includes('Toyota bZ4X'));
  assert.match(nav, /<a href="[^"]*" aria-current="true">Todos los modelos<\/a>/);

  const extra = { ...config.vehicles[0]!, id: 'marca-nueva', marca: 'Marca', modelo: 'Modelo Nuevo', alias: ['modelo nuevo'] };
  const app = createWeb({
    db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h' }),
    loadConfig: () => ({ ...config, vehicles: [...config.vehicles, extra] }), searchNow: () => 'iniciada',
  });
  assert.match(await (await app.request(`/f/${code}/`)).text(), /Marca Modelo Nuevo/);
});

test('se puede dejar todos, ninguno, uno o varios modelos, y la elección sigue al paginar', async () => {
  const stock = [
    ...Array.from({ length: 22 }, (_, i) => eqb({ externalId: `e${i}`, km: 10_000 + i * 100 })),
    q4({ externalId: 'q1', km: 40_000 }),
    modelY({ externalId: 'y1', km: 50_000 }),
    bz4x({ externalId: 'b1', km: 60_000 }),
  ];
  const open = await webWith({ uno: stock });
  const base = `/perfectcar/f/${code}/`;

  const all = await open('');
  assert.equal(all.match(/<article/g)!.length, 20);
  assert.match(all, /Página 1 de 2/);
  assert.match(all, /Mercedes-Benz EQB/);
  assert.match(all, /Audi Q4/);

  const none = await open('?modelos=ninguno');
  assert.doesNotMatch(none, /<article/);
  assert.match(none, /No hay ningún modelo elegido/);
  assert.match(none, /Ningún modelo · Todos · Sin abrir/);
  assert.match(modelNav(none), /aria-current="true">Ninguno/);
  assert.match(none, /data-count="todos">0/);
  assert.match(none, /data-count="cumplen">0/);
  assert.match(none, /data-count="nuevos">0/);
  assert.match(none, /data-count="cerca">0/);

  const one = await open('?modelo=toyota-bz4x');
  assert.deepEqual(titlesIn(one), ['Toyota bZ4X']);
  assert.match(one, /Toyota bZ4X · Todos · Sin abrir/);
  assert.match(one, /data-count="todos">1/);
  assert.match(modelNav(one), /aria-current="true">Toyota bZ4X <b data-count-model="toyota-bz4x">1<\/b>/);
  assert.deepEqual(titlesIn(one), ['Toyota bZ4X']);

  const several = await open('?modelo=audi-q4&modelo=tesla-model-y');
  assert.equal(several.match(/<article/g)!.length, 2);
  assert.match(several, /Audi Q4/);
  assert.match(several, /Tesla Model Y/);
  assert.deepEqual(titlesIn(several).sort(), ['Audi Q4 e-tron', 'Tesla Model Y']);
  assert.match(several, /2 modelos · Todos · Sin abrir/);
  assert.match(several, /data-count="todos">2/);

  const page2 = await open('?modelo=mercedes-eqb&p=2');
  assert.equal(page2.match(/<article/g)!.length, 2);
  assert.match(page2, /Página 2 de 2/);
  assert.equal(linkTo(page2, 'Anterior'), `${base}?modelo=mercedes-eqb`);
  assert.equal(linkTo(page2, 'Cercanía'), `${base}?orden=cercania&modelo=mercedes-eqb`);
  assert.equal(linkTo(page2, 'Más reciente'), `${base}?orden=reciente&modelo=mercedes-eqb`);
  assert.equal(linkTo(page2, `Cumplen ${page2.match(/data-count="cumplen">(\d+)/)![1]}`), `${base}?ver=cumplen&modelo=mercedes-eqb`);
  assert.ok(titlesIn(page2).every((title) => title === 'Mercedes-Benz EQB 250'));

  const combined = await open('?ver=cumplen&orden=precio&modelo=mercedes-eqb&modelo=audi-q4');
  assert.match(combined, /2 modelos · Cumplen · Precio/);
  assert.ok([...combined.matchAll(/modelo=mercedes-eqb|modelo=audi-q4/g)].length >= 2);
  assert.equal(linkTo(combined, 'Más reciente'), `${base}?ver=cumplen&orden=reciente&modelo=mercedes-eqb&modelo=audi-q4`);
  assert.equal(linkTo(combined, 'Sin abrir'), `${base}?ver=cumplen&modelo=mercedes-eqb&modelo=audi-q4`);
});

test('los recuentos de Todos, Cumplen, Nuevos y Cerca siguen los modelos elegidos', async () => {
  const open = await webWith({
    uno: [
      eqb({ city: 'Murcia', province: 'Murcia' }),
      q4({ externalId: 'q', km: 41_000, city: 'Elche', province: 'Alicante' }),
      bz4x({ externalId: 'b', km: 22_000, city: 'Orihuela', province: 'Alicante' }),
    ],
  });
  const all = await open('');
  const onlyEqb = await open('?modelo=mercedes-eqb');
  const two = await open('?modelo=mercedes-eqb&modelo=toyota-bz4x');
  const count = (body: string, view: string) => Number(body.match(new RegExp(`data-count="${view}">(\\d+)`))![1]);
  assert.equal(count(all, 'todos'), 3);
  assert.equal(count(onlyEqb, 'todos'), 1);
  assert.equal(count(two, 'todos'), 2);
  assert.ok(count(onlyEqb, 'cumplen') <= 1);
  assert.equal(count(onlyEqb, 'nuevos'), 1);
  assert.equal(count(two, 'nuevos'), 2);
  assert.ok(count(all, 'cerca') >= count(two, 'cerca'));
  assert.equal(count(onlyEqb, 'cerca') + count(await open('?modelo=audi-q4'), 'cerca') + count(await open('?modelo=toyota-bz4x'), 'cerca'), count(all, 'cerca'));
  assert.deepEqual(JSON.parse(await open('api/nuevos?modelo=mercedes-eqb')).length, 1);
  assert.deepEqual(JSON.parse(await open('api/nuevos?modelos=ninguno')), []);
});

const modelCount = (body: string, id: string) => Number(modelNav(body).match(new RegExp(`data-count-model="${id}">(\\d+)`))![1]);
const viewCount = (body: string, view: string) => Number(body.match(new RegExp(`data-count="${view}">(\\d+)`))![1]);
const modelCountsOf = (body: string) => Object.fromEntries(config.vehicles.map((vehicle) => [vehicle.id, modelCount(body, vehicle.id)]));

test('junto a cada modelo se ve cuántos hay con el filtro de la lista, antes de elegir modelos', async () => {
  const own = openDb(':memory:');
  const first = [
    eqb({ city: 'Elche', province: 'Alicante' }),
    eqb({ externalId: 'e2', km: 41_000, city: 'Elche', province: 'Alicante' }),
    q4({ externalId: 'q1', km: 42_000, city: 'Lorca', province: 'Murcia' }),
    q4({ externalId: 'q2', km: 43_000, city: 'Elche', province: 'Alicante', priceCash: 40_000 }),
    modelY({ externalId: 'y1', km: 44_000, city: 'Elche', province: 'Alicante' }),
  ];
  const search = (at: string, ads: Ad[]) => runSearch(own, config, { http: noHttp, now: () => new Date(at), adapters: { uno: fakeAdapter(() => ({ ads })) } });
  await search('2026-12-28T07:00:00Z', first);
  await search('2026-12-29T07:00:00Z', [...first, bz4x({ externalId: 'b1', km: 45_000, city: 'Elche', province: 'Alicante' })]);
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada' });
  const open = async (path: string) => (await app.request(`/f/${code}/${path}`)).text();

  const todos = await open('');
  assert.equal(modelCount(todos, 'mercedes-eqb'), 2);
  assert.equal(modelCount(todos, 'audi-q4'), 2);
  assert.equal(modelCount(todos, 'tesla-model-y'), 1);
  assert.equal(modelCount(todos, 'toyota-bz4x'), 1);
  assert.equal(modelCount(todos, 'skoda-enyaq'), 0);
  assert.match(modelNav(todos), /href="[^"]*modelo=skoda-enyaq"[^>]*>Škoda Enyaq SUV <b data-count-model="skoda-enyaq">0<\/b>/);
  assert.equal(Object.values(modelCountsOf(todos)).reduce((sum, n) => sum + n, 0), viewCount(todos, 'todos'));

  const cumplen = await open('?ver=cumplen');
  assert.equal(modelCount(cumplen, 'mercedes-eqb'), 2);
  assert.equal(modelCount(cumplen, 'audi-q4'), 0, 'Lorca queda lejos y el Q4 caro no cumple');
  assert.equal(modelCount(cumplen, 'tesla-model-y'), 1);
  assert.equal(modelCount(cumplen, 'toyota-bz4x'), 1);
  assert.equal(Object.values(modelCountsOf(cumplen)).reduce((sum, n) => sum + n, 0), viewCount(cumplen, 'cumplen'));

  const nuevos = await open('?ver=nuevos');
  assert.equal(modelCount(nuevos, 'toyota-bz4x'), 1);
  assert.equal(modelCount(nuevos, 'mercedes-eqb'), 0);
  assert.equal(modelCount(nuevos, 'audi-q4'), 0);
  assert.equal(Object.values(modelCountsOf(nuevos)).reduce((sum, n) => sum + n, 0), viewCount(nuevos, 'nuevos'));

  const cerca = await open('?ver=cerca');
  assert.equal(modelCount(cerca, 'mercedes-eqb'), 2);
  assert.equal(modelCount(cerca, 'audi-q4'), 1, 'el Q4 de Lorca no está cerca');
  assert.equal(modelCount(cerca, 'tesla-model-y'), 1);
  assert.equal(Object.values(modelCountsOf(cerca)).reduce((sum, n) => sum + n, 0), viewCount(cerca, 'cerca'));

  const several = await open('?modelo=mercedes-eqb&modelo=toyota-bz4x');
  assert.deepEqual(modelCountsOf(several), modelCountsOf(todos));
  assert.equal(viewCount(several, 'todos'), 3);
  const severalCumplen = await open('?ver=cumplen&modelo=audi-q4&modelo=tesla-model-y');
  assert.deepEqual(modelCountsOf(severalCumplen), modelCountsOf(cumplen));
  const severalNuevos = await open('?ver=nuevos&modelo=mercedes-eqb&modelo=audi-q4');
  assert.deepEqual(modelCountsOf(severalNuevos), modelCountsOf(nuevos));
  const severalCerca = await open('?ver=cerca&modelo=audi-q4');
  assert.deepEqual(modelCountsOf(severalCerca), modelCountsOf(cerca));

  const none = await open('?modelos=ninguno');
  assert.deepEqual(modelCountsOf(none), modelCountsOf(todos));
  assert.equal(viewCount(none, 'todos'), 0);

  const zero = await open('?modelo=skoda-enyaq');
  assert.doesNotMatch(zero, /<article/);
  assert.match(modelNav(zero), /aria-current="true">Škoda Enyaq SUV <b data-count-model="skoda-enyaq">0<\/b>/);
  assert.equal(modelCount(zero, 'mercedes-eqb'), 2);
});

test('en favoritos el botón plegado es solo para ordenar', async () => {
  const own = openDb(':memory:');
  await runSearch(own, config, { http: noHttp, adapters: { uno: fakeAdapter(() => ({ ads: [ad(), ad({ externalId: 'b', km: 60_000 })] })) } });
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, searchNow: () => 'iniciada' });
  for (const id of [1, 2]) await app.request(`/f/${code}/api/favoritos/${id}`, { method: 'PUT' });
  const body = await (await app.request(`/f/${code}/favoritos?orden=precio`)).text();
  assert.match(body, /<summary>[\s\S]*>Ordenar<[\s\S]*>Precio<[\s\S]*<\/summary>/);
  assert.doesNotMatch(body, /class="chips"/);
  assert.doesNotMatch(body, /aria-label="Modelos"/);
});

test('al quitar un portal de la configuración, lo guardado se sigue abriendo y los informes nuevos no lo nombran', async () => {
  const own = openDb(':memory:');
  let using = { ...configWith('uno', 'antiguo'), candidates: [] };
  const app = createWeb({ db: own, code, push: createPush({ db: own, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => using, searchNow: () => 'iniciada' });
  const open = async (path: string) => {
    const response = await app.request(`/f/${code}/${path}`);
    assert.equal(response.status, 200, path);
    return response.text();
  };
  const search = () => runSearch(own, using, { http: noHttp, adapters: { uno: fakeAdapter(() => ({ ads: [] })), antiguo: fakeAdapter(() => ({ ads: [ad()] })) } });
  await search();
  await reviewSources(own, using, { http: noHttp, dataDir: tempDir() });
  assert.equal((await open('informe')).match(/antiguo/g)!.length, 3, 'en portales, y con su enlace en la revisión');

  using = { ...using, sources: using.sources.slice(0, 1) };
  assert.equal((await open('informe')).match(/antiguo/g)!.length, 1, 'el informe de una búsqueda pasada lo conserva');
  await open('coche/1');

  await search();
  assert.doesNotMatch(await open('informe'), /antiguo/);
  assert.match(await open('coche/1'), /antiguo: el anuncio ya no está/);
  assert.equal(own.prepare("SELECT COUNT(*) AS n FROM source_checks WHERE source_id = 'antiguo'").get()!.n, 1);
});

test('cada modelo con foto la enseña sin el crédito, con y sin prefijo; sin foto, la tarjeta no cambia', async () => {
  const [withPhoto, withoutPhoto] = [config.vehicles[0]!, { ...config.vehicles[1]!, foto: undefined }];
  for (const basePath of ['/perfectcar', '']) {
    const open = async (vehicles: typeof config.vehicles) => (await createWeb({ db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => ({ ...config, vehicles }), searchNow: () => 'iniciada', basePath }).request(`/f/${code}/modelos`)).text();
    const cards = (await open([withPhoto, withoutPhoto])).match(/<section class="panel">[\s\S]*?<\/section>/g)!;
    assert.equal(cards.length, 2);
    assert.match(cards[0]!, new RegExp(`<img class="model-photo" src="${basePath}/f/${code}/modelos/${withPhoto.id}.jpg"[^>]*loading="lazy"[\\s\\S]*<h3>`));
    for (const credit of Object.values(withPhoto.foto!)) assert.ok(!cards[0]!.includes(credit), credit);
    assert.match(cards[1]!, /^<section class="panel">\s*<h3>/);
    assert.doesNotMatch(cards[1]!, /<img|undefined/);
  }
});

test('las fotos de la configuración existen, se guardan en el móvil y solo se ven con el código', async () => {
  const photos = config.vehicles.filter((v) => v.foto);
  assert.ok(photos.length);
  for (const { id } of photos) {
    const { status, headers } = await inside(`modelos/${id}.jpg`);
    assert.deepEqual([status, headers.get('content-type'), headers.get('cache-control')], [200, 'image/jpeg', 'private, max-age=604800'], id);
    assert.equal((await get(`/f/otro-codigo-000000000000000/modelos/${id}.jpg`)).status, 404);
  }
  assert.equal((await inside('modelos/no-existe.jpg')).status, 404);
});
