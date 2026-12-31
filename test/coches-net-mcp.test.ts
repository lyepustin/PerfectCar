import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDb } from '../lib/db.ts';
import { lastRun, listListings } from '../app/data.ts';
import { adFromMcp, cochesNet, mcpQuery, placeFromMcp, searchMcp } from '../worker/adapters/coches-net.ts';
import { queryUrls } from '../worker/adapters/types.ts';
import { createCochesMcp, parseMcpBody, searchFromRpc, type CochesMcp, type McpSearch } from '../worker/mcp.ts';
import { matchAd } from '../worker/match.ts';
import { runSearch } from '../worker/search.ts';
import { pages, testConfig } from './helpers.ts';

const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures/coches-net-mcp', name), 'utf8');
const searchOf = (name: string): McpSearch => searchFromRpc(parseMcpBody(fixture(name)));
const { sources, vehicles, preferences } = testConfig();
const source = sources.find((item) => item.id === 'coches-net')!;

const recorded = (byQuery: Record<string, string | McpSearch | Error>): CochesMcp => ({
  searchCars: async (query) => {
    const found = byQuery[query];
    if (found instanceof Error) throw found;
    if (!found) return { items: [], totalResults: 0 };
    return typeof found === 'string' ? searchOf(found) : found;
  },
});

const listHtml = (items: object[] = []) => {
  const data = { loaderData: { r: { initialResults: { totalPages: 1, items } } } };
  return `<script>window.__staticRouterHydrationData = JSON.parse(${JSON.stringify(JSON.stringify(data))});</script>`;
};

test('el MCP grabado trae los tres coches que el listado no tenía', () => {
  const eqc = adFromMcp(searchOf('eqc-alicante.sse').items[0]!, 'alicante')!;
  const tesla = searchOf('model-y-alicante.sse').items.map((item) => adFromMcp(item, 'alicante')!);
  const grandland = adFromMcp(searchOf('grandland-alicante.sse').items[0]!, 'alicante')!;
  assert.deepEqual(
    [eqc.externalId, eqc.priceCash, eqc.city, eqc.province, eqc.year, eqc.km, eqc.url.includes('utm_')],
    ['71476781', 33500, 'Torrevieja', 'Alicante', 2023, 103_000, false],
  );
  const guardamar = tesla.find((ad) => ad.externalId === '72191239')!;
  assert.deepEqual([guardamar.priceCash, guardamar.city, guardamar.province, guardamar.km], [29888, 'Guardamar del Segura', 'Alicante', 97_100]);
  assert.deepEqual([grandland.externalId, grandland.priceCash, grandland.city, grandland.fuel], ['71704838', 30500, 'Alicante', 'Eléctrico']);
  assert.equal(searchOf('mg-s6-alicante.sse').items.length, 0);
  assert.equal(searchOf('model-y-alicante.sse').totalResults, 3);
});

test('el precio del MCP cuenta como al contado, igual que el listado, y pasan los mismos filtros', () => {
  const eqc = adFromMcp(searchOf('eqc-alicante.sse').items[0]!, 'alicante')!;
  assert.equal(eqc.priceCash, 33500);
  assert.equal(eqc.priceAdvertised, undefined);
  const admitted = (ad: typeof eqc) => {
    const result = matchAd(ad, vehicles, preferences);
    return 'vehicle' in result ? result.vehicle.id : result.rejected;
  };
  assert.equal(admitted(eqc), 'mercedes-eqc');
  assert.equal(admitted({ ...eqc, year: 2022 }), 'anterior a 2023');
  assert.equal(admitted({ ...eqc, fuel: 'Híbrido' }), 'no es eléctrico');
  assert.equal(admitted({ ...eqc, city: 'Madrid', province: 'Madrid' }), 'fuera de la zona');
  const model3 = adFromMcp({ id: '1', title: 'TESLA Model 3 RWD', url: 'https://www.coches.net/1', priceValue: 30000, location: 'Alicante', year: 2024, fuelType: 'Eléctrico' }, 'alicante')!;
  assert.equal(admitted(model3), 'otro modelo');
});

test('un pueblo de la zona entra con la provincia de la búsqueda; uno de fuera no', () => {
  assert.deepEqual(placeFromMcp('Torrevieja', 'alicante'), { city: 'Torrevieja', province: 'Alicante' });
  assert.deepEqual(placeFromMcp('Alicante / Alacant', 'alicante'), { city: 'Alicante / Alacant', province: 'Alicante' });
  assert.deepEqual(placeFromMcp('Alzira', 'alicante'), { city: 'Alzira', province: null });
});

test('se pregunta al MCP por cada modelo y provincia, con los filtros del listado', async () => {
  const asked: string[] = [];
  const mcp: CochesMcp = { searchCars: async (query) => { asked.push(query); return { items: [], totalResults: 0 }; } };
  await searchMcp({ source, vehicles, http: pages({}), preferences, mcp }, new Set());
  assert.equal(asked.length, 20);
  assert.ok(asked.includes(mcpQuery(vehicles.find((vehicle) => vehicle.id === 'mercedes-eqc')!, 'alicante', 2023)));
  assert.ok(asked.includes(mcpQuery(vehicles.find((vehicle) => vehicle.id === 'toyota-bz4x')!, 'alicante', 2023)));
  assert.ok(asked.every((query) => /eléctrico de segunda mano en (Alicante|Murcia) desde 2023$/.test(query)));
  assert.ok(asked.every((query) => !/35000|precio/i.test(query)));
});

test('un anuncio que ya trajo el listado no se repite, y el informe dice cómo fue el MCP', async () => {
  const eqcItem = searchOf('eqc-alicante.sse').items[0]!;
  const mcp = recorded({
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'mercedes-eqc')!, 'alicante', 2023)]: 'eqc-alicante.sse',
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'tesla-model-y')!, 'alicante', 2023)]: 'model-y-alicante.sse',
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'opel-grandland')!, 'alicante', 2023)]: 'grandland-alicante.sse',
  });
  const already = new Set(['71476781']);
  const results = await searchMcp({ source, vehicles, http: pages({}), preferences, mcp }, already);
  const ids = results.flatMap((result) => result.ads.map((ad) => ad.externalId));
  assert.ok(!ids.includes('71476781'));
  assert.ok(ids.includes('72191239'));
  assert.ok(ids.includes('71704838'));
  assert.match(results[0]!.note!, /MCP: 5 anuncios, 4 que no estaban en el listado/);
  assert.equal(eqcItem.id, '71476781');
});

test('si el MCP falla, el listado sigue y la lista no queda incompleta solo por eso', async () => {
  const db = openDb(':memory:');
  const config = { ...testConfig(), sources: [source] };
  const eqb = {
    id: '7', url: '/eqb-7.aspx', make: 'MERCEDES-BENZ', model: 'EQB', title: 'EQB 250', year: 2025, km: 50279, fuelType: 'Eléctrico',
    price: 31500, location: { cityLiteral: 'San Vicente del Raspeig', mainProvince: 'Alicante' }, photos: [],
  };
  const http = pages(Object.fromEntries(queryUrls(source).map((url) => [url, listHtml(url.includes('/eqb/') && url.includes('/alicante/') ? [eqb] : [])])));
  const summary = await runSearch(db, config, {
    http, parallel: false, adapters: { 'coches-net': cochesNet },
    mcp: { searchCars: async () => { throw new Error('no respondió a tiempo'); } },
  });
  assert.equal(summary.sources[0]!.status, 'ok');
  assert.match(summary.sources[0]!.message!, /MCP: no se pudo consultar \(no respondió a tiempo\)/);
  assert.equal(lastRun(db)!.status, 'ok');
  assert.equal(listListings(db, 'todos', 1).length, 1);
});

test('el listado y el MCP juntos no duplican y sí suman los anuncios nuevos', async () => {
  const db = openDb(':memory:');
  const config = { ...testConfig(), sources: [source] };
  const listed = {
    id: '71476781', url: '/eqc.aspx', make: 'MERCEDES-BENZ', model: 'EQC', title: 'EQC 400', year: 2023, km: 103000, fuelType: 'Eléctrico',
    price: 33500, location: { cityLiteral: 'Torrevieja', mainProvince: 'Alicante' }, photos: [],
  };
  const http = pages(Object.fromEntries(queryUrls(source).map((url) => [url, listHtml(url.includes('/eqc/') && url.includes('/alicante/') ? [listed] : [])])));
  const mcp = recorded({
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'mercedes-eqc')!, 'alicante', 2023)]: 'eqc-alicante.sse',
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'tesla-model-y')!, 'alicante', 2023)]: 'model-y-alicante.sse',
    [mcpQuery(vehicles.find((vehicle) => vehicle.id === 'opel-grandland')!, 'alicante', 2023)]: 'grandland-alicante.sse',
  });
  const summary = await runSearch(db, config, { http, parallel: false, adapters: { 'coches-net': cochesNet }, mcp });
  const cars = listListings(db, 'todos', 1);
  assert.equal(cars.filter((car) => car.title.includes('EQC')).length, 1);
  assert.ok(cars.some((car) => car.priceCash === 29888));
  assert.ok(cars.some((car) => car.priceCash === 30500));
  assert.equal(summary.sources[0]!.status, 'ok');
  assert.match(summary.sources[0]!.message!, /MCP:/);
  assert.equal(lastRun(db)!.status, 'ok');
});

test('el cliente del MCP lee la respuesta grabada y no sale a la red en los tests', async () => {
  const bodies = [fixture('eqc-alicante.sse')];
  let calls = 0;
  const mcp = createCochesMcp({
    pauseMs: 0,
    fetch: (async (_url, init) => {
      calls++;
      const payload = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
      if (payload.method === 'initialize') {
        return new Response('event: message\ndata: {"result":{"protocolVersion":"2025-11-25"},"jsonrpc":"2.0","id":1}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      if (payload.method === 'notifications/initialized') return new Response('', { status: 202 });
      return new Response(bodies.shift() ?? '', { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }) as typeof fetch,
  });
  const found = await mcp.searchCars('Mercedes EQC');
  assert.equal(found.items[0]!.id, '71476781');
  assert.equal(calls, 3);
});
