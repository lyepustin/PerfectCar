import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as autoscout from '../worker/adapters/autoscout24.ts';
import * as cochesCom from '../worker/adapters/coches-com.ts';
import * as cochesNet from '../worker/adapters/coches-net.ts';
import * as flexicar from '../worker/adapters/flexicar.ts';
import * as jsonld from '../worker/adapters/jsonld.ts';
import * as mercedes from '../worker/adapters/mercedes.ts';
import * as motorEs from '../worker/adapters/motor-es.ts';
import * as ocasionplus from '../worker/adapters/ocasionplus.ts';
import { matchingUrls } from '../worker/adapters/sitemap.ts';
import { queryUrls, searchPages } from '../worker/adapters/types.ts';
import { cashPriceInText, detectEquipment } from '../worker/extract.ts';
import { createHttp, ParseError } from '../worker/http.ts';
import { parseRobots } from '../worker/robots.ts';
import { flightPage, jsonLdPage, nextPage, pages, testConfig } from './helpers.ts';

const { sources, vehicles } = testConfig();

test('AutoScout24: listado y ficha', () => {
  const list = autoscout.parseList(nextPage({ numberOfPages: 2, listings: [{
    id: 'x1', url: '/anuncios/eqb-x1', images: ['https://p.example/a.jpg/250x188.webp'],
    vehicle: { make: 'Mercedes-Benz', model: 'EQB 250', modelGroup: 'EQB', modelVersionInput: '250+', offerType: 'U', fuel: 'Eléctrico' },
    location: { zip: '3820', city: 'CONCENTAINA' }, seller: { type: 'Dealer', companyName: 'Taller' },
    tracking: { firstRegistration: '01-2026', mileage: '18921', price: '39200' },
  }] }));
  assert.equal(list.totalPages, 2);
  const [first] = list.ads;
  assert.deepEqual([first!.year, first!.km, first!.priceAdvertised, first!.priceCash, first!.postalCode], [2026, 18921, 39200, null, null]);
  assert.equal(first!.photos![0], 'https://p.example/a.jpg/720x540.webp');

  const detail = autoscout.parseDetail(nextPage({ listingDetails: {
    description: '<b>Precio al contado: 41.800 €</b> con techo panorámico', location: { zip: '3820', latitude: 38.72, longitude: -0.45 },
    vehicle: { bodyColor: 'Blanco', equipment: { comfort: [{ id: { formatted: 'Asientos calefactables' } }] } },
    prices: { public: { priceRaw: 39200 } }, createdTimestampWithOffset: '2026-12-01T10:00:00Z',
  } }));
  assert.deepEqual([detail.priceCash, detail.priceFinanced, detail.postalCode], [41800, 39200, '03820']);
  assert.deepEqual(detail.equipment, { heatedSeats: true, panoramicRoof: true });
});

test('Coches.com: ignora la oferta de 1 € y trae las medidas', () => {
  const html = `${nextPage({ classifieds: { total: 21, classifiedList: [{
    id: 'c1', visibleId: '8-abc', make: { name: 'MERCEDES' }, model: { name: 'EQB' }, version: { name: '250+' }, fuel: { name: 'Eléctrico' },
    mileage: { amount: 17400 }, price: { amount: 42990 }, priceOffer: { amount: 1 }, currentProvince: { name: 'Murcia' }, registration: { year: '2026' },
    measures: { bodyLength: 4684, bodyHeight: 1654, bodyTrunk: 495 }, imageList: [{ name: 'a.jpg' }], createdAt: '2026-12-12T22:07:30+00:00',
  }] } })}<a href="https://www.coches.com/coches-segunda-mano/ocasion-eqb.htm?id=8-abc">x</a>`;
  const { ads, totalPages } = cochesCom.parseList(html);
  assert.equal(totalPages, 2);
  assert.deepEqual([ads[0]!.priceAdvertised, ads[0]!.heightCm, ads[0]!.lengthCm, ads[0]!.trunkL], [42990, 165.4, 468.4, 495]);
});

test('Coches.net: datos incrustados', () => {
  const data = { loaderData: { r: { initialResults: { totalPages: 1, items: [{
    id: '7', url: '/eqb-7.aspx', make: 'MERCEDES-BENZ', model: 'EQB', title: 'EQB 250', year: 2025, km: 50279, fuelType: 'Eléctrico',
    price: 37900, financedPrice: 36900, location: { cityLiteral: 'Elche', mainProvince: 'Alicante' }, photos: ['https://p.example/1'], publicationDate: '2026-10-26T11:41:56Z',
  }] } } } };
  const html = `<script>window.__staticRouterHydrationData = JSON.parse(${JSON.stringify(JSON.stringify(data))});</script>`;
  const [item] = cochesNet.parseList(html).ads;
  assert.deepEqual([item!.priceCash, item!.priceFinanced, item!.province], [37900, 36900, 'Alicante']);
  assert.throws(() => cochesNet.parseList('<html></html>'), ParseError);
});

test('Motor.es y OcasionPlus: datos de servidor de Next.js', () => {
  const motor = motorEs.parseList(flightPage(`x"cars":${JSON.stringify({ totalRows: 34, size: 33, rows: [{
    id: 1, nombre: 'Mercedes EQB', marca: { nombre: 'Mercedes' }, modelo: { nombre: 'EQB' }, publicado: 1798486849, kilometros: 65977, url: 'https://www.motor.es/1',
    precio: { venta: 35995 }, financiacion: { precio: 32725 }, matriculacion: { anno: 2023 }, combustible: 'Eléctrico', vendedor: { poblacion: 'Elche', provincia: 'Alicante' },
  }] })}y`));
  assert.equal(motor.totalPages, 2);
  assert.deepEqual([motor.ads[0]!.priceCash, motor.ads[0]!.priceFinanced, motor.ads[0]!.city], [35995, 32725, 'Elche']);

  const plus = ocasionplus.parseList(flightPage(`"totalSize":21,"vehicleList":${JSON.stringify({ data: [{
    id: 'p1', slug: 'eqb', brand: 'Mercedes', model: 'EQB', dealer: { city: 'Elche', zip: '03205', province: 'Alicante' }, price: { cash: 34000, withFinancing: 32000 },
    characteristics: { kms: 10, registrationDate: '2024-05-31T00:00:00.000Z', engine: { fuel: 'Eléctrico' } }, images: [{ thumb: 'https://p.example/1' }],
  }] })}`));
  assert.deepEqual([plus.totalPages, plus.ads[0]!.priceCash, plus.ads[0]!.postalCode, plus.ads[0]!.year], [2, 34000, '03205', 2024]);
});

test('Flexicar: distingue contado y financiado, y avisa si no enseña todo', () => {
  const page = flexicar.parseList(nextPage({ countVehicles: 5, dealerships: [{ name: 'Elche', province: 'Alicante' }], initialVehicles: [
    { id: 1, slug: 's', brand: 'Audi', model: 'Q4', version: 'Q4 40', year: 2023, km: 1000, fuel: 'Eléctrico', cashPrice: 36990, price: 33490, carDealership: 'Elche' }] }));
  assert.deepEqual([page.ads[0]!.priceCash, page.ads[0]!.priceFinanced, page.ads[0]!.province], [36990, 33490, 'Alicante']);
  assert.match(page.note!, /1 de 5/);
});

test('Mercedes-Benz Certified: tarjeta y ficha', () => {
  const fact = (text: string) => `<p class="vc-vehicle-attribute-text">${text}</p>`;
  const html = `<b>1 vehículo</b><div id="resultListItem19253430"><span class="manufacturer">Mercedes-Benz</span><br> EQB 250 </div>
    <img data-src="https://img.autodo.eu/1.jpg"><div class="vehicle_price_headline" style="x">40.990&nbsp;&euro; <sup>[4]</sup></div>
    ${fact('30.01.2026')}${fact('12.875&nbsp;km')}${fact('Eléctrico')}
    <span class="a"><span>CONCESIONARIO</span></span><span class="a"><span>03015 Alicante</span></span>`;
  const { ads, totalPages } = mercedes.parseList(html);
  assert.equal(totalPages, 1);
  assert.deepEqual(
    [ads[0]!.externalId, ads[0]!.model, ads[0]!.year, ads[0]!.km, ads[0]!.priceAdvertised, ads[0]!.priceCash, ads[0]!.postalCode, ads[0]!.city],
    ['19253430', 'EQB 250', 2026, 12875, 40990, undefined, '03015', 'Alicante'],
  );
  assert.deepEqual(mercedes.parseList('<b>0 vehículos</b>').ads, []);
  assert.throws(() => mercedes.parseList('<b>otra web</b>'), ParseError);

  const detail = mercedes.parseDetail(`<div class="data-label"> Color exterior (gris) </div> <div class="data-value"><div>Gris montaña</div></div>
    <div class="eq-item eq-search-source"> Cámara de marcha atrás </div><div class="eq-item eq-search-source"> Asistente de estacionamiento activo incluido PARKTRONIC </div>`);
  assert.equal(detail.color, 'gris · Gris montaña');
  assert.deepEqual(detail.equipment, { camera: true, sensors: true });
});

test('schema.org y sitemaps', () => {
  const html = jsonLdPage({ '@type': 'ItemList', numberOfItems: 1, itemListElement: [{ item: {
    '@type': 'Car', name: 'Audi Q4 e-tron', brand: { name: 'Audi' }, model: 'Q4', url: '/coche/1', vehicleModelDate: '2024',
    mileageFromOdometer: { value: 5000 }, fuelType: 'Eléctrico', offers: { price: 34000, availableAtOrFrom: { address: { addressRegion: 'Murcia' } } },
  } }] });
  const [car] = jsonld.parseList(html, 'https://x.example/lista').ads;
  assert.deepEqual([car!.url, car!.priceAdvertised, car!.priceCash, car!.province], ['https://x.example/coche/1', 34000, undefined, 'Murcia']);
  assert.throws(() => jsonld.parseList('<html></html>', 'https://x.example/'), ParseError);
  const xml = '<urlset><loc>https://x.example/audi-q4-etron-123456</loc><loc>https://x.example/volvo-xc40-123456</loc><loc>https://x.example/audi-q4</loc></urlset>';
  assert.deepEqual(matchingUrls(xml, vehicles), ['https://x.example/audi-q4-etron-123456']);
});

test('ninguna fuente apunta ya a los modelos retirados', () => {
  for (const source of sources) for (const url of queryUrls(source)) assert.doesNotMatch(url, /xc40|ex40|explorer|id-?\.?4|\{/i, source.id);
  assert.equal(queryUrls(sources.find((s) => s.id === 'motor-es')!).length, 18);
});

test('si una página falla, se conservan las demás y se dice', async () => {
  const source = { id: 'x', nombre: 'X', adaptador: 'jsonld', url: 'https://x.example/{modelo}', activa: true, alta: '2026-12-29', modelos: { a: 'uno', b: 'dos' } };
  const results = await searchPages({ source, vehicles, http: pages({ 'https://x.example/uno': '' }) }, () => ({ ads: [], totalPages: 1 }), (url) => url);
  assert.deepEqual(results.map((r) => [r.complete, r.blocked ?? false]), [[true, false], [false, true]]);
});

test('lee equipamiento y precio al contado en textos libres', () => {
  assert.deepEqual(detectEquipment('Cámara trasera. Sensores de aparcamiento delanteros. SoH 94%'), { camera: true, sensors: true, sohPercent: 94 });
  assert.deepEqual(detectEquipment('35.980,00 € al contado LEAPMOTOR C10 REEV Design'), { rangeExtender: true });
  assert.deepEqual(detectEquipment('LEAPMOTOR C10 BEV 69.9KWH STYLE 5P. No es REEV'), {});
  assert.deepEqual(detectEquipment('Control de crucero. Sin techo panorámico'), {});
  assert.equal(cashPriceInText('Precio financiado 29.900 €. Precio al contado: 32.900 €'), 32900);
  assert.equal(cashPriceInText('Oferta 29.900 €'), null);
});

test('distingue asientos y techo de otras cosas parecidas', () => {
  const heated = { heatedSeats: true };
  const ventilated = { ventilatedSeats: true };
  const cases: [string, object][] = [
    ['Asientos calefactados para conductor y acompañante', heated],
    ['Asientos delanteros de cuero con calefacción', heated],
    ['Calefacción de los asientos delanteros', heated],
    ['Volante y asientos calefactables', heated],
    ['Asientos y volante calefactables', heated],
    ['Asientos ventilados', ventilated],
    ['Asientos delanteros climatizados', ventilated],
    ['Ventilación de asientos', ventilated],
    ['Asientos delanteros eléctricos, calefactables, ventilados y con memoria', { ...heated, ...ventilated }],
    ['Techo solar panorámico', { panoramicRoof: true }],
    ['Techo de cristal panorámico', { panoramicRoof: true }],
    ['Asientos deportivos, discos de freno ventilados', {}],
    ['Asientos deportivos - Volante calefactable', {}],
    ['Asientos de tela y volante calefactable', {}],
    ['Asientos de piel, calefacción, climatizador', {}],
    ['Asientos traseros. Climatizador', {}],
    ['Salidas de ventilación de los asientos traseros', {}],
    ['Luneta trasera calefactable', {}],
    ['Asientos sin calefacción', {}],
    ['Techo solar', {}],
    ['Techo interior de tela. Vista panorámica', {}],
    ['Alerón en el techo', {}],
  ];
  for (const [text, expected] of cases) assert.deepEqual(detectEquipment(text), expected, text);
});

test('las fichas de Coches.com, Motor.es, OcasionPlus y Crestanevada traen equipamiento', async () => {
  const expected = { heatedSeats: true, panoramicRoof: true };
  assert.deepEqual(cochesCom.parseDetail(nextPage({ data: { classified: { description: 'Techo panorámico<br>Asientos calefactables' } } })).equipment, expected);

  // El texto largo va aparte y su longitud está en bytes: "á" ocupa dos.
  const description = 'Techo panorámico. Asientos calefactables.';
  const vehicle = { id: '1', description: '$e0', sheet: { colors: { exterior: { color: 'Negro' } }, extras: [] } };
  const motor = motorEs.parseDetail(flightPage(`{"vehicle":${JSON.stringify(vehicle)}}\ne0:T${Buffer.byteLength(description).toString(16)},${description}d2:["Asientos ventilados"]`));
  assert.deepEqual([motor.color, motor.equipment], ['Negro', expected]);

  // Los textos de la web llevan otro "vehicle" antes que el coche.
  const plus = ocasionplus.parseDetail(flightPage(`"steps":{"vehicle":{"vehicle":"Vehículo"}},{"vehicle":${JSON.stringify({
    id: 'a06', color: 'Blanco', images: [{ medium: 'https://p.example/m' }], extras: [{ description: 'Techo panorámico', price: 499 }, { description: 'Asientos calefactables', price: 737 }],
  })}}`));
  assert.deepEqual([plus.color, plus.photos, plus.equipment], ['Blanco', ['https://p.example/m'], expected]);
  assert.throws(() => ocasionplus.parseDetail(flightPage('"vehicle":"Vehículo"')), ParseError);

  const url = 'https://x.example/eqb-12345';
  const car = { '@type': 'Car', name: 'EQB', brand: 'Mercedes-Benz', model: 'EQB', url, description: 'Destaca su techo panorámico.', offers: { price: 30000 } };
  const http = pages({ [url]: `<ul class="menu"><li>Asientos ventilados</li></ul>${jsonLdPage({ '@graph': [car] })}<div class="equipamiento-completo relative"><details><ul><li>Asientos calefactables</li></ul></details></div>` });
  const [listed] = jsonld.parseList(jsonLdPage(car), url).ads;
  assert.deepEqual(listed!.equipment, { panoramicRoof: true });
  assert.deepEqual((await jsonld.jsonLdDetail(listed!, http)).equipment, expected);
});

test('robots.txt: gana la regla más larga', () => {
  const robots = parseRobots('User-agent: *\nDisallow: /api/\nAllow: /api/publica\nDisallow: /*?q=', 'PerfectCar');
  assert.deepEqual(['/api/x', '/api/publica', '/lista?q=1', '/lista'].map((path) => robots.allows(path)), [false, true, false, true]);
  assert.ok(!parseRobots('User-agent: Googlebot\nAllow: /\nUser-agent: *\nDisallow: /', 'PerfectCar').allows('/'));
});

test('no insiste cuando un portal bloquea', async () => {
  const run = async (status: number, body: string) => {
    let calls = 0;
    const http = createHttp({ delayMs: 0, retryDelayMs: 0, fetch: (async (url: string) => {
      if (String(url).endsWith('/robots.txt')) return new Response('', { status: 404 });
      calls++;
      return new Response(body, { status });
    }) as typeof fetch });
    const message = await http.get('https://x.example/a').then(() => 'ok', (error: Error) => error.message);
    return [message, calls];
  };
  assert.deepEqual(await run(403, ''), ['bloquea la lectura automática (HTTP 403)', 1]);
  assert.deepEqual(await run(200, 'Algo nos hizo pensar que eres un bot'), ['bloquea la lectura automática (página antibots)', 1]);
  assert.deepEqual(await run(500, ''), ['HTTP 500 en /a', 2]);
  assert.deepEqual(await run(200, 'hola'), ['ok', 1]);
});
