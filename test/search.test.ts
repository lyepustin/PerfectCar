import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countListings, getListing, lastRun, listListings, markOpened, PAGE_SIZE, setFavorite, type Sort } from '../app/data.ts';
import type { Config } from '../lib/config.ts';
import { openDb, type Db } from '../lib/db.ts';
import type { Ad } from '../lib/types.ts';
import type { Adapter } from '../worker/adapters/types.ts';
import { isRunning, runSearch } from '../worker/search.ts';
import { refreshAll } from '../worker/store.ts';
import { ad, configWith, fakeAdapter, noHttp, tempDir } from './helpers.ts';

const DAY = 86_400_000;
const START = Date.parse('2026-12-29T07:00:00Z');

/** Un buscador con portales de mentira: "stock" es lo que enseña cada uno ese día. */
function setup(...ids: string[]) {
  const db = openDb(':memory:');
  const config = configWith(...ids);
  const search = (day: number, stock: Record<string, Ad[] | string>, using: Config = config) => runSearch(db, using, {
    http: noHttp, now: () => new Date(START + day * DAY),
    adapters: Object.fromEntries(ids.map((id) => [id, fakeAdapter(() => {
      const ads = stock[id] ?? [];
      return typeof ads === 'string' ? { ads: [], pages: 0, complete: false, error: ads, blocked: true } : { ads };
    })])),
  });
  return { db, config, search };
}
const titles = (db: Db, view: Parameters<typeof listListings>[1] = 'todos') => listListings(db, view, 1).map((car) => car.km);

test('en la primera búsqueda todo es nuevo y la lista va de más nuevo a más antiguo', async () => {
  const { db, search } = setup('uno');
  const old = ad({ externalId: 'a', km: 10_000, publishedAt: '2026-12-01T00:00:00.000Z' });
  const recent = ad({ externalId: 'b', km: 20_000, publishedAt: '2026-12-28T00:00:00.000Z' });
  await search(0, { uno: [old, recent] });
  assert.deepEqual(titles(db), [20_000, 10_000]);
  assert.equal(countListings(db).nuevos, 2);
  await search(1, { uno: [old, recent, ad({ externalId: 'c', km: 30_000, publishedAt: '2026-12-15T00:00:00.000Z' })] });
  assert.deepEqual(titles(db), [20_000, 30_000, 10_000]);
  assert.deepEqual(titles(db, 'nuevos'), [30_000]);
});

test('la marca "Nuevo" dura hasta la siguiente búsqueda terminada, aunque sea del mismo día', async () => {
  const { db, search } = setup('uno');
  const [a, b, c, d] = [10_000, 20_000, 30_000, 40_000].map((km) => ad({ externalId: String(km), km }));
  const marked = () => listListings(db, 'todos', 1).filter((car) => car.isNew).map((car) => car.km);
  const check = (...expected: number[]) => {
    assert.deepEqual(marked().sort(), expected);
    assert.deepEqual(titles(db, 'nuevos').sort(), expected);
    assert.equal(countListings(db).nuevos, expected.length);
  };
  const HOUR = 1 / 24;
  await search(0, { uno: [a!] });
  await search(1, { uno: [a!, b!] });
  check(20_000);
  await search(1 + HOUR, { uno: [a!, b!, c!] });
  check(30_000);

  await search(1 + 2 * HOUR, { uno: 'HTTP 403' });
  assert.equal(lastRun(db)!.status, 'error');
  check(30_000);
  db.prepare('INSERT INTO runs (local_date, started_at) VALUES (?, ?)').run('2026-12-30', new Date(START + (1 + 3 * HOUR) * DAY).toISOString());
  check(30_000);

  await search(1 + 4 * HOUR, { uno: [a!, b!, c!] });
  check();
  await search(2, { uno: [a!, b!] });
  await search(3, { uno: [a!, b!, c!, d!] });
  check(40_000);
});

test('un coche abierto deja de ser nuevo y no vuelve a serlo; los demás, hasta la siguiente búsqueda', async () => {
  const dir = tempDir();
  const db = openDb(dir);
  const search = (day: number, ...kms: number[]) => runSearch(db, configWith('uno'), {
    http: noHttp, now: () => new Date(START + day * DAY), adapters: { uno: fakeAdapter(() => ({ ads: kms.map((km) => ad({ externalId: String(km), km })) })) },
  });
  const check = (using: Db, ...expected: number[]) => {
    assert.deepEqual(listListings(using, 'todos', 1).filter((car) => car.isNew).map((car) => car.km).sort(), expected);
    assert.deepEqual(titles(using, 'nuevos').sort(), expected);
    assert.equal(countListings(using).nuevos, expected.length);
  };
  const idOf = (km: number) => listListings(db, 'todos', 1).find((car) => car.km === km)!.id;
  await search(0, 10_000);
  await search(1, 10_000, 20_000, 30_000);
  check(db, 20_000, 30_000);
  const opened = idOf(20_000);
  assert.equal(markOpened(db, opened), true);
  assert.equal(markOpened(db, idOf(10_000)), true);
  assert.equal(markOpened(db, 99), false);
  check(db, 30_000);

  const again = openDb(dir);
  check(again, 30_000);
  again.close();

  await search(2, 10_000, 30_000, 40_000);
  check(db, 40_000);
  await search(3, 10_000, 20_000, 30_000, 40_000);
  assert.equal(idOf(20_000), opened);
  check(db);
  db.close();
});

test('al estrenar la marca, todo lo guardado es nuevo hasta la siguiente búsqueda, y solo una vez', async () => {
  const dir = tempDir();
  const old = openDb(dir);
  const search = (db: Db, day: number, ...kms: number[]) => runSearch(db, configWith('uno'), {
    http: noHttp, now: () => new Date(START + day * DAY), adapters: { uno: fakeAdapter(() => ({ ads: kms.map((km) => ad({ externalId: String(km), km })) })) },
  });
  await search(old, 0, 10_000, 15_000);
  await search(old, 1, 10_000, 20_000);
  await search(old, 2, 10_000, 20_000);
  const seen = (db: Db) => db.prepare('SELECT id, first_seen_at, baseline FROM listings ORDER BY id').all();
  const before = seen(old);
  assert.equal(countListings(old).nuevos, 0);
  old.exec('PRAGMA user_version = 1');
  old.close();

  const db = openDb(dir);
  assert.deepEqual(titles(db, 'nuevos').sort(), [10_000, 20_000]);
  assert.ok(listListings(db, 'todos', 1).every((car) => car.isNew));
  assert.equal(listListings(db, 'retirados', 1)[0]!.isNew, false, 'un anuncio retirado no lleva la marca');
  assert.deepEqual(seen(db), before, 'las fechas y los avisos no cambian');
  await search(db, 3, 10_000, 20_000, 30_000);
  assert.deepEqual(titles(db, 'nuevos'), [30_000]);
  db.close();

  const again = openDb(dir);
  assert.deepEqual(titles(again, 'nuevos'), [30_000], 'otro despliegue no vuelve a marcar todo');
  again.close();
});

test('ordena por precio, cercanía y preferencias', async () => {
  const { db, search } = setup('uno');
  const car = (km: number, day: string, over: Partial<Ad>) => ad({ externalId: String(km), km, publishedAt: `2026-12-${day}T00:00:00.000Z`, ...over });
  await search(0, { uno: [
    car(10_000, '01', { priceCash: 30_000, city: 'Benidorm', province: 'Alicante' }),
    car(20_000, '02', { priceCash: null, city: 'Pueblo Inventado', province: 'Alicante' }),
    car(30_000, '03', { priceCash: 45_000, city: 'Torrevieja', province: 'Alicante' }),
    car(40_000, '04', { priceCash: 32_000, city: 'Murcia', province: 'Murcia', color: 'Blanco', equipment: { heatedSeats: true } }),
  ] });
  const by = (sort: Sort) => listListings(db, 'todos', 1, sort).map((listing) => listing.km);
  assert.deepEqual(by('reciente'), [40_000, 30_000, 20_000, 10_000]);
  assert.deepEqual(by('precio'), [10_000, 40_000, 30_000, 20_000]);
  assert.deepEqual(by('cercania'), [30_000, 40_000, 10_000, 20_000]);
  assert.equal(by('preferencias')[0], 40_000);
  const lit = listListings(db, 'todos', 1, 'preferencias').map((listing) => Object.values(listing.fit).filter((item) => item.state === 'si').length);
  assert.deepEqual(lit, [...lit].sort((a, b) => b - a));
});

test('por defecto, los coches sin abrir van delante, cada grupo del más reciente, y otro orden no los reordena', async () => {
  const { db, search } = setup('uno');
  const car = (km: number, day: string, price: number) => ad({
    externalId: String(km), km, publishedAt: `2026-12-${day}T00:00:00.000Z`, priceCash: price, title: `EQB ${km}`,
  });
  await search(0, { uno: [
    car(10_000, '10', 28_000),
    car(20_000, '20', 31_000),
    car(30_000, '05', 25_000),
    car(40_000, '25', 35_000),
    car(50_000, '15', 29_000),
  ] });
  const idOf = (km: number) => listListings(db, 'todos', 1, 'reciente').find((listing) => listing.km === km)!.id;
  assert.equal(markOpened(db, idOf(20_000)), true);
  assert.equal(markOpened(db, idOf(40_000)), true);
  const by = (sort?: Sort) => (sort ? listListings(db, 'todos', 1, sort) : listListings(db, 'todos', 1)).map((listing) => listing.km);
  // Sin abrir: 50_000 (día 15), 10_000 (día 10), 30_000 (día 5). Abiertos: 40_000 (día 25), 20_000 (día 20).
  assert.deepEqual(by(), [50_000, 10_000, 30_000, 40_000, 20_000]);
  assert.deepEqual(by('sinabrir'), [50_000, 10_000, 30_000, 40_000, 20_000]);
  assert.deepEqual(by('reciente'), [40_000, 20_000, 50_000, 10_000, 30_000]);
  assert.deepEqual(by('precio'), [30_000, 10_000, 50_000, 20_000, 40_000]);
});

test('cada página trae 20 coches y ninguno se repite ni se pierde', async () => {
  const { db, search } = setup('uno');
  await search(0, { uno: Array.from({ length: 45 }, (_, i) => ad({ externalId: String(i), km: 10_000 + i * 1_000 })) });
  const found = [1, 2, 3].map((page) => listListings(db, 'todos', page, 'precio').map((car) => car.id));
  assert.equal(PAGE_SIZE, 20);
  assert.deepEqual(found.map((page) => page.length), [20, 20, 5]);
  assert.equal(new Set(found.flat()).size, 45);
});

test('un coche de un modelo retirado con el encaje antiguo se sigue pudiendo abrir', async () => {
  const { db, search } = setup('uno');
  await search(0, { uno: [ad()] });
  db.prepare(`UPDATE listings SET fit = '{"acc":{"state":"si","value":"sí"}}'`).run();
  const [car] = listListings(db, 'todos', 1, 'preferencias');
  assert.deepEqual(car!.fit.techo_panoramico, { state: 'por_confirmar', value: 'por confirmar' });
});

test('las fichas leídas con una versión anterior se vuelven a abrir una vez', async () => {
  const dir = tempDir();
  const old = openDb(dir);
  let opened = 0;
  const adapters = { uno: { ...fakeAdapter(() => ({ ads: [ad()] })), detail: async () => { opened++; return { equipment: { heatedSeats: true } }; } } };
  const search = (db: Db) => runSearch(db, configWith('uno'), { http: noHttp, adapters });
  await search(old);
  await search(old);
  assert.equal(opened, 1);
  old.exec('PRAGMA user_version = 0');
  old.close();
  const db = openDb(dir);
  await search(db);
  await search(db);
  assert.equal(opened, 2);
  assert.equal(listListings(db, 'todos', 1)[0]!.fit.asientos_calefactables.state, 'si');
  db.close();
});

test('una búsqueda que se cortó hace horas no cuenta como en marcha', () => {
  const db = openDb(':memory:');
  db.prepare("INSERT INTO runs (local_date, started_at) VALUES ('2026-12-29', '2026-12-29T07:00:00.000Z')").run();
  assert.equal(isRunning(db, new Date('2026-12-29T07:30:00Z')), true);
  assert.equal(isRunning(db, new Date('2026-12-29T11:00:00Z')), false);
});

test('lo de fuera de la zona se cuenta como descartado y no entra', async () => {
  const { db, search } = setup('uno');
  const summary = await search(0, { uno: [ad(), ad({ externalId: 'm', city: 'Madrid', province: 'Madrid' }), ad({ externalId: 'g', city: 'Granollers', province: null })] });
  assert.equal(countListings(db).todos, 1);
  assert.deepEqual(summary.sources[0]!.rejected, { 'fuera de la zona': 1, 'sin ubicación clara': 1 });
});

test('un coche en dos portales sale una vez, con los dos enlaces', async () => {
  const { db, search } = setup('uno', 'dos');
  await search(0, { uno: [ad()], dos: [ad({ externalId: 'z', url: 'https://dos.example/z', km: 30_050, priceCash: 33_200 })] });
  const [car] = listListings(db, 'todos', 1);
  assert.equal(countListings(db).todos, 1);
  assert.deepEqual(getListing(db, car!.id)!.links.map((link) => link.portal), ['uno', 'dos']);
});

test('no junta coches distintos que se parecen', async () => {
  const { db, search } = setup('uno', 'dos');
  await search(0, {
    uno: [ad({ externalId: 'a', km: 10 }), ad({ externalId: 'b', km: 10 }), ad({ externalId: 'c', km: 50_000 })],
    dos: [ad({ externalId: 'd', km: 50_000, priceCash: 27_000 }), ad({ externalId: 'e', km: 52_000 })],
  });
  assert.equal(countListings(db).todos, 5);
});

test('un precio financiado no pasa por precio al contado', async () => {
  const { db, search } = setup('uno');
  await search(0, { uno: [ad({ priceCash: 36_500, priceFinanced: 33_000 })] });
  const [car] = listListings(db, 'todos', 1);
  assert.deepEqual([car!.priceCash, car!.fit.precio.state, car!.meets], [36_500, 'no', false]);
});

test('guarda la bajada de precio', async () => {
  const { db, search } = setup('uno');
  await search(0, { uno: [ad()] });
  const summary = await search(1, { uno: [ad({ priceCash: 31_000 })] });
  const [car] = listListings(db, 'todos', 1);
  assert.deepEqual([summary.priceDrops, car!.priceCash, car!.previousPrice], [1, 31_000, 33_000]);
});

test('si un portal falla, el resto sigue y sus coches no desaparecen', async () => {
  const { db, search } = setup('uno', 'dos');
  const other = ad({ externalId: 'z', km: 60_000 });
  await search(0, { uno: [ad()], dos: [other] });
  const summary = await search(1, { uno: 'bloquea la lectura automática (HTTP 403)', dos: [other] });
  assert.equal(countListings(db).todos, 2);
  assert.equal(lastRun(db)!.status, 'incompleta');
  assert.deepEqual(summary.sources.map((s) => s.status), ['bloqueada', 'ok']);
  await search(2, { uno: 'x', dos: 'x' });
  assert.equal(lastRun(db)!.status, 'error');
  assert.equal(isRunning(db), false);
});

test('un anuncio que ya no está se retira, sigue en favoritos y vuelve si reaparece', async () => {
  const { db, search } = setup('uno');
  const other = ad({ externalId: 'z', km: 60_000 });
  await search(0, { uno: [ad(), other] });
  const { id } = listListings(db, 'todos', 1).find((car) => car.km === 30_000)!;
  setFavorite(db, id, true);
  await search(1, { uno: [other] });
  assert.deepEqual([titles(db), titles(db, 'favoritos'), titles(db, 'retirados')], [[60_000], [30_000], [30_000]]);
  await search(2, { uno: [other, ad({ externalId: 'republicado' })] });
  assert.equal(listListings(db, 'favoritos', 1)[0]!.active, true);
  assert.equal(countListings(db).todos, 2);
});

test('un listado que se queda vacío de golpe se trata como fallo', async () => {
  const { db, search } = setup('uno');
  await search(0, { uno: [1, 2, 3].map((n) => ad({ externalId: String(n), km: n * 10_000 })) });
  const summary = await search(1, { uno: [] });
  assert.equal(summary.sources[0]!.status, 'error');
  assert.equal(countListings(db).todos, 3);
});

test('cambiar los criterios se nota en lo que ya estaba guardado', async () => {
  const { db, config, search } = setup('uno');
  await search(0, { uno: [ad(), ad({ externalId: 'q', make: 'Audi', model: 'Q4 e-tron', title: 'Audi Q4 40 e-tron', km: 9_000 })] });
  const now = new Date(START).toISOString();
  refreshAll(db, { ...config, vehicles: config.vehicles.filter((v) => v.id !== 'audi-q4') }, now);
  assert.deepEqual(titles(db), [30_000]);
  refreshAll(db, { ...config, preferences: { ...config.preferences, encaje: { ...config.preferences.encaje, precio_contado_hasta_eur: 30_000 } } }, now);
  assert.equal(countListings(db).cumplen, 0);
});

test('sin búsqueda en paralelo, los portales se leen de uno en uno', async () => {
  let reading = 0;
  let most = 0;
  const slow: Adapter = {
    search: async () => {
      most = Math.max(most, ++reading);
      await new Promise((resolve) => setTimeout(resolve, 5));
      reading--;
      return [{ key: 'q', pages: 1, complete: true, ads: [] }];
    },
  };
  const adapters = { uno: slow, dos: slow, tres: slow };
  const run = (parallel: boolean) => runSearch(openDb(':memory:'), configWith('uno', 'dos', 'tres'), { http: noHttp, adapters, parallel });

  const { sources } = await run(false);
  assert.equal(most, 1);
  assert.deepEqual(sources.map((s) => s.id), ['uno', 'dos', 'tres']);

  most = 0;
  await run(true);
  assert.equal(most, 3);
});
