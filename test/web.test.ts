import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWeb, publicPath } from '../app/web.ts';
import { openDb } from '../lib/db.ts';
import { createPush } from '../worker/push.ts';
import { runSearch } from '../worker/search.ts';
import { ad, configWith, fakeAdapter, noHttp, tempDir } from './helpers.ts';

const code = 'codigo-de-prueba-000000000';
const db = openDb(':memory:');
const config = configWith('uno');
await runSearch(db, config, { http: noHttp, adapters: { uno: fakeAdapter(() => ({ ads: [ad({ title: 'EQB <script>alert(1)</script>' })] })) } });
const web = createWeb({ db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h', send: (async () => {}) as never }), loadConfig: () => config });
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
  for (const path of ['', '?ver=cumplen', '?ver=nuevos', '?ver=cerca', '?ver=retirados', '?ver=raro&p=-4', 'favoritos', 'coche/1', 'modelos', 'preferencias', 'avisos', 'informe', 'manifest.webmanifest', 'sw.js', 'estilo.css']) {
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
  const prefixed = createWeb({ db, code, push: createPush({ db, dataDir: tempDir(), fingerprint: 'h' }), loadConfig: () => config, basePath: '/perfectcar' });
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
