import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markOpened } from '../app/data.ts';
import type { Alarm, Config } from '../lib/config.ts';
import { openDb } from '../lib/db.ts';
import { alarmText } from '../worker/alarms.ts';
import { createPush, subscriptionSchema } from '../worker/push.ts';
import { createScheduler, needsSearch } from '../worker/scheduler.ts';
import { isRunning, runSearch } from '../worker/search.ts';
import { ad, configWith, fakeAdapter, noHttp, tempDir } from './helpers.ts';

const endpoint = 'https://web.push.apple.com/abc';
const subscription = { endpoint, keys: { p256dh: 'p', auth: 'a' } };

function setup(alarm: Partial<Alarm> = {}) {
  const db = openDb(':memory:');
  const config: Config = configWith('uno');
  config.notifications = { ...config.notifications, alarmas: [{ ...config.notifications.alarmas[0]!, ...alarm }] };
  const sent: string[] = [];
  const push = createPush({ db, dataDir: tempDir(), fingerprint: 'huella', send: (async (_: unknown, payload: string) => { sent.push(payload); }) as never });
  push.subscribe(subscription);
  let clock = new Date();
  const stock = [ad()];
  const scheduler = createScheduler({
    db, push, loadConfig: () => config, now: () => clock, log: () => {}, review: async () => {},
    search: (using) => runSearch(db, using, { http: noHttp, now: () => clock, adapters: { uno: fakeAdapter(() => ({ ads: [...stock] })) } }),
  });
  const at = async (iso: string) => { clock = new Date(iso); await scheduler.tick(); await scheduler.idle(); await scheduler.tick(); };
  const searchAgain = async (iso: string) => {
    clock = new Date(iso);
    await runSearch(db, config, { http: noHttp, now: () => clock, adapters: { uno: fakeAdapter(() => ({ ads: [...stock] })) } });
  };
  return { db, config, sent, stock, at, searchAgain };
}
const bodies = (sent: string[]) => sent.map((payload) => JSON.parse(payload).body as string);

test('textos del aviso', () => {
  assert.equal(alarmText(1, 0, true), 'He encontrado 1 vehículo nuevo que cumple tus condiciones.');
  assert.equal(alarmText(3, 4, true), 'He encontrado 3 vehículos nuevos que cumplen tus condiciones.');
  assert.equal(alarmText(0, 1, true), 'Hoy no hay vehículos nuevos. Queda 1 sin revisar.');
  assert.equal(alarmText(0, 4, true), 'Hoy no hay vehículos nuevos. Quedan 4 sin revisar.');
  assert.equal(alarmText(0, 0, true), null);
  assert.match(alarmText(0, 0, false)!, /no he podido/);
});

test('busca a las 8:00, avisa a las 8:30 una sola vez y sin el enlace secreto', async () => {
  const { sent, stock, at } = setup();
  await at('2026-12-28T12:00:00Z');
  stock.push(ad({ externalId: 'nuevo', km: 12_000 }));
  await at('2026-12-29T06:59:00Z');
  assert.deepEqual(sent, []);
  await at('2026-12-29T07:00:00Z');
  await at('2026-12-29T07:30:00Z');
  await at('2026-12-29T07:31:00Z');
  assert.deepEqual(bodies(sent), ['He encontrado 1 vehículo nuevo que cumple tus condiciones.']);
  assert.equal(JSON.parse(sent[0]!).path, '');
});

test('un Model Y y un C10 con las medidas de Coches.com cumplen y cuentan para el aviso', async () => {
  const { db, sent, stock, at } = setup();
  await at('2026-12-28T12:00:00Z');
  stock.push(
    ad({ externalId: 'y', make: 'Tesla', model: 'Model Y', title: 'Tesla Model Y', heightCm: 160, lengthCm: 475.1 }),
    ad({ externalId: 'c10', make: 'Leapmotor', model: 'C10', title: 'Leapmotor C10 BEV', heightCm: 168, lengthCm: 473.9, trunkL: 435 }),
  );
  await at('2026-12-29T07:00:00Z');
  await at('2026-12-29T07:30:00Z');
  assert.deepEqual(bodies(sent), ['He encontrado 2 vehículos nuevos que cumplen tus condiciones.']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM listings WHERE meets = 1 AND model_id IN ('tesla-model-y', 'leapmotor-c10')").get()!.n, 2);
});

test('coches nuevos de la búsqueda de esta mañana, aunque ya se hayan abierto', async () => {
  const { db, sent, stock, at } = setup();
  await at('2026-12-28T12:00:00Z');
  stock.push(ad({ externalId: 'hoy', km: 12_000 }));
  await at('2026-12-29T07:00:00Z');
  const id = Number(db.prepare("SELECT id FROM listings WHERE km = 12000").get()!.id);
  assert.equal(markOpened(db, id), true);
  await at('2026-12-29T07:30:00Z');
  assert.deepEqual(bodies(sent), ['He encontrado 1 vehículo nuevo que cumple tus condiciones.']);
  assert.equal(JSON.parse(sent[0]!).path, '');
});

test('un coche visto ayer por la tarde no cuenta como nuevo esta mañana', async () => {
  const { db, sent, stock, at, searchAgain } = setup();
  await at('2026-12-28T12:00:00Z');
  await at('2026-12-28T13:00:00Z');
  stock.push(ad({ externalId: 'tarde', km: 14_000 }));
  await searchAgain('2026-12-28T16:00:00Z');
  await at('2026-12-29T07:00:00Z');
  await at('2026-12-29T07:30:00Z');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM listings WHERE km = 14000 AND meets = 1").get()!.n, 1);
  assert.deepEqual(bodies(sent), ['Hoy no hay vehículos nuevos. Quedan 2 sin revisar.']);
});

test('sin coches nuevos, avisa de los que cumplen y siguen sin abrir', async () => {
  const { sent, at } = setup();
  await at('2026-12-28T12:00:00Z');
  await at('2026-12-29T07:00:00Z');
  await at('2026-12-29T07:30:00Z');
  assert.deepEqual(bodies(sent), ['Hoy no hay vehículos nuevos. Queda 1 sin revisar.']);
});

test('sin coches nuevos ni pendientes, no suena', async () => {
  const { db, sent, at } = setup();
  await at('2026-12-28T12:00:00Z');
  await at('2026-12-29T07:00:00Z');
  const id = Number(db.prepare('SELECT id FROM listings').get()!.id);
  assert.equal(markOpened(db, id), true);
  await at('2026-12-29T07:30:00Z');
  assert.deepEqual(sent, []);
});

test('la alarma apagada o de otro día no suena, y una perdida hace horas tampoco', async () => {
  for (const alarm of [{ activa: false }, { dias: ['lunes'] as Alarm['dias'] }]) {
    const { sent, stock, at } = setup({ ...alarm, si_no_hay_novedades: 'avisar' } as Partial<Alarm>);
    await at('2026-12-28T12:00:00Z');
    stock.push(ad({ externalId: 'nuevo', km: 12_000 }));
    await at('2026-12-29T07:30:00Z');
    assert.deepEqual(sent, []);
  }
  const { sent, at } = setup({ si_no_hay_novedades: 'avisar' } as Partial<Alarm>);
  await at('2026-12-29T09:00:00Z');
  assert.deepEqual(sent, []);
});

test('la búsqueda pedida desde la app va en segundo plano, de una en una y sin revisar las fuentes', async () => {
  const db = openDb(':memory:');
  const config = configWith('uno');
  const push = createPush({ db, dataDir: tempDir(), fingerprint: 'h' });
  const open: (() => void)[] = [];
  const wait = () => new Promise<void>((resolve) => { open.push(resolve); });
  let searches = 0;
  let reviews = 0;
  const adapter = { search: async () => { searches++; await wait(); return [{ key: 'q', pages: 1, complete: true, ads: [ad()] }]; } };
  const scheduler = createScheduler({
    db, push, loadConfig: () => config, log: () => {},
    search: (using) => runSearch(db, using, { http: noHttp, adapters: { uno: adapter } }),
    review: async () => { reviews++; await wait(); },
  });

  assert.equal(scheduler.searchNow(), 'iniciada');
  assert.equal(isRunning(db), true);
  assert.equal(scheduler.searchNow(), 'buscando');
  await scheduler.tick();
  open.shift()!();
  await scheduler.idle();
  assert.deepEqual([searches, reviews, isRunning(db)], [1, 0, false]);

  // Con la tarea diaria, tras la búsqueda viene la revisión, y mientras dura no se empieza otra.
  db.exec('DELETE FROM runs');
  await scheduler.tick();
  assert.equal(scheduler.searchNow(), 'buscando');
  open.shift()!();
  while (!reviews) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(scheduler.searchNow(), 'revisando');
  open.shift()!();
  await scheduler.idle();
  assert.equal(searches, 2);

  // También cuenta la que se ha lanzado desde otro proceso.
  db.prepare('INSERT INTO runs (local_date, started_at) VALUES (?, ?)').run('2026-12-29', new Date().toISOString());
  assert.equal(scheduler.searchNow(), 'buscando');
});

test('reintenta una búsqueda fallida, pero no sin parar', () => {
  const { db, config } = setup();
  const now = new Date('2026-12-29T08:00:00Z');
  assert.equal(needsSearch(db, config, now), true);
  const fail = (at: string) => db.prepare("INSERT INTO runs (local_date, started_at, status) VALUES ('2026-12-29', ?, 'error')").run(at);
  fail('2026-12-29T07:55:00Z');
  assert.equal(needsSearch(db, config, now), false);
  assert.equal(needsSearch(db, config, new Date('2026-12-29T08:16:00Z')), true);
  fail('2026-12-29T08:16:00Z');
  fail('2026-12-29T08:40:00Z');
  assert.equal(needsSearch(db, config, new Date('2026-12-29T12:00:00Z')), false);
  assert.equal(needsSearch(db, config, new Date('2026-12-30T07:00:00Z')), true);
});

test('un móvil dado de baja se borra, y al cambiar el código dejan de salir avisos', async () => {
  const db = openDb(':memory:');
  const dataDir = tempDir();
  const gone = createPush({ db, dataDir, fingerprint: 'a', send: async () => { throw Object.assign(new Error('gone'), { statusCode: 410 }); } });
  gone.subscribe(subscription);
  const message = { title: 't', body: 'b', path: '' };
  assert.deepEqual(await createPush({ db, dataDir, fingerprint: 'otro' }).sendAll(message), { sent: 0, failed: 0, removed: 0 });
  assert.deepEqual(await gone.sendAll(message), { sent: 0, failed: 0, removed: 1 });
  assert.deepEqual(await gone.sendAll(message), { sent: 0, failed: 0, removed: 0 });
});

test('solo acepta servicios de avisos conocidos', () => {
  const valid = (value: string) => subscriptionSchema.safeParse({ ...subscription, endpoint: value }).success;
  assert.ok(valid(endpoint));
  assert.ok(valid('https://fcm.googleapis.com/fcm/send/x'));
  for (const bad of ['http://web.push.apple.com/a', 'https://localhost/a', 'https://evil.example/?.push.apple.com', 'https://fcm.googleapis.com:8443/a', 'https://xpush.apple.com/a']) assert.ok(!valid(bad), bad);
});
