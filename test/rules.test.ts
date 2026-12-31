import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Ad } from '../lib/types.ts';
import { computeFit, distanceFromHome, meetsConditions, type FitInput } from '../worker/fit.ts';
import { detectEquipment } from '../worker/extract.ts';
import { matchAd } from '../worker/match.ts';
import { carTitle, placeName, tidyAd } from '../worker/tidy.ts';
import { ad, testConfig } from './helpers.ts';

const { vehicles, preferences } = testConfig();
const outcome = (over: Partial<Ad>) => {
  const result = matchAd(ad(over), vehicles, preferences);
  return 'vehicle' in result ? (result.unplaced ? 'sin sitio' : result.vehicle.id) : result.rejected;
};
const eqb = vehicles.find((v) => v.id === 'mercedes-eqb')!;
const input = (over: Partial<FitInput> = {}): FitInput => ({
  year: 2024, unregistered: false, priceCash: 33_000, priceCashConfirmed: true, city: 'Murcia', province: 'Murcia', postalCode: null, position: null,
  color: 'Blanco polar', heightCm: null, lengthCm: null, trunkL: null, equipment: {}, ...over,
});
const fit = (over: Partial<FitInput> = {}) => computeFit(input(over), eqb, preferences);

test('solo entran los modelos de vehicles.yaml y sus variantes buenas', () => {
  assert.equal(outcome({}), 'mercedes-eqb');
  assert.equal(outcome({ make: 'Audi', model: 'Q4 e-tron', title: 'Audi Q4 40 e-tron' }), 'audi-q4');
  assert.equal(outcome({ make: 'Audi', model: 'Q4 e-tron', title: 'Audi Q4 Sportback e-tron' }), 'variante excluida');
  assert.equal(outcome({ make: 'Skoda', model: 'Enyaq', title: 'Skoda Enyaq Coupé RS' }), 'variante excluida');
  assert.equal(outcome({ make: 'Audi', model: 'S6', title: 'Audi S6' }), 'otro modelo');
  for (const [make, model] of [['Volvo', 'XC40'], ['Volvo', 'EX40'], ['Ford', 'Explorer'], ['Volkswagen', 'ID.4']] as const) {
    assert.equal(outcome({ make, model, title: `${make} ${model}` }), 'otro modelo');
  }
  assert.equal(outcome({ year: 2022 }), 'anterior a 2023');
  assert.equal(outcome({ fuel: 'Híbrido enchufable' }), 'no es eléctrico');
});

test('del Tesla entra el Model Y, y del Grandland solo el eléctrico', () => {
  assert.equal(outcome({ make: 'Tesla', model: 'Model Y', title: 'TESLA Model Y Tracción Trasera RWD', fuel: null }), 'tesla-model-y');
  assert.equal(outcome({ make: 'Tesla', model: 'Model Y', title: 'Tesla Model Y', year: 2022 }), 'anterior a 2023');
  assert.equal(outcome({ make: 'Tesla', model: 'Model 3', title: 'Tesla Model 3' }), 'otro modelo');
  const grandland = (title: string, fuel: string | null) => outcome({ make: 'Opel', model: 'Grandland', title: `Opel Grandland ${title}`, fuel });
  assert.equal(grandland('Electric 73kWh GS', 'Eléctrico'), 'opel-grandland');
  assert.equal(grandland('1.2T GS', 'Gasolina'), 'no es eléctrico');
  assert.equal(grandland('GS', 'Híbrido Enchufable Gasolina'), 'no es eléctrico');
  assert.equal(grandland('GS', null), 'no es eléctrico');
  // Aunque el anuncio diga "eléctrico", el nombre delata al híbrido.
  assert.equal(grandland('1.6 Turbo Hybrid4', 'Eléctrico'), 'variante excluida');
});

test('del Leapmotor C10 solo entra el BEV, aunque el portal llame eléctrico al REEV', () => {
  const c10 = (title: string, over: Partial<Ad> = {}) => outcome({ make: 'Leapmotor', model: 'C10', title: `Leapmotor C10 ${title}`, ...over });
  assert.equal(c10('BEV 69.9kWh Auto Style'), 'leapmotor-c10');
  assert.equal(c10('Design Pro Max 430kW AWD'), 'leapmotor-c10');
  for (const title of ['DESIGN REEV Design', 'REEV 1.5 28.8KWH DESIGN', 'Design 160kW Autonomía extendida', 'Design 28.4 kWh Auto']) assert.equal(c10(title), 'variante excluida', title);
  assert.equal(c10('Design 160kW', { version: 'B11 LEAPMOTOR 1.5 EREV 18.8KWH DESIGN 218 5P' }), 'variante excluida');
  assert.equal(c10('BEV 69.9kWh Auto Design', { equipment: detectEquipment('LEAPMOTOR C10 REEV Design') }), 'no es eléctrico');
  assert.equal(c10('Design', { fuel: 'Electro/Gasolina' }), 'no es eléctrico');
  assert.equal(c10('Design', { fuel: null }), 'no es eléctrico');
});

test('del Nissan Ariya entra el 4x2 y no el 4x4, que no llega de maletero', () => {
  const ariya = (title: string) => outcome({ make: 'Nissan', model: 'Ariya', title: `Nissan Ariya ${title}` });
  for (const title of ['Advance 63 kWh 4x2', '5p 87 kWh 4x2 Evolve CAR. 22kW', 'BEV 91KWH EVOLVE 22KW CHAR']) assert.equal(ariya(title), 'nissan-ariya', title);
  for (const title of ['5p 87kWh Perf e-4ORCE Evolve+', 'Advance 87 kWh 4x4', 'NISMO 320kW 87 kWh']) assert.equal(ariya(title), 'variante excluida', title);
});

test('del Toyota bZ4X entran el 4x2 y el 4x4', () => {
  const bz4x = (title: string) => outcome({ make: 'Toyota', model: 'bZ4X', title: `Toyota bZ4X ${title}` });
  for (const title of ['200E 4x2 Style Plus', '220E 4x4 Advance', 'BZ4X 230E 4X2 Advance']) assert.equal(bz4x(title), 'toyota-bz4x', title);
});

test('las medidas de ficha de cada modelo cumplen los mínimos', () => {
  for (const vehicle of vehicles) {
    const { altura, largo, maletero, cola_alta } = computeFit(input(), vehicle, preferences);
    assert.deepEqual([altura.state, largo.state, maletero.state, cola_alta.state], ['si', 'si', 'si', 'si'], vehicle.id);
  }
});

test('fuera de Alicante y Murcia no entra nada', () => {
  assert.equal(outcome({ city: 'Benidorm', province: 'Alicante' }), 'mercedes-eqb');
  assert.equal(outcome({ city: null, province: null, postalCode: '30110' }), 'mercedes-eqb');
  assert.equal(outcome({ city: 'Madrid', province: 'Madrid' }), 'fuera de la zona');
  assert.equal(outcome({ city: null, province: null, postalCode: '46980' }), 'fuera de la zona');
  assert.equal(outcome({ city: 'Elche de la Sierra', province: 'Albacete' }), 'fuera de la zona');
  assert.equal(outcome({ city: 'Granollers', province: null }), 'sin sitio');
});

test('la distancia a casa llega hasta 60 km', () => {
  const at = (city: string, province: string) => fit({ city, province }).distancia;
  assert.deepEqual(at('Murcia', 'Murcia'), { state: 'si', value: '35 km' });
  assert.equal(at('Benidorm', 'Alicante').state, 'no');
  assert.equal(at('Pueblo Inventado', 'Alicante').state, 'por_confirmar');
  assert.equal(distanceFromHome(input({ city: 'San Isidro', province: 'Santa Cruz de Tenerife' }), preferences), null);
});

test('las medidas del anuncio mandan salvo que sean absurdas', () => {
  assert.deepEqual(fit().largo, { state: 'si', value: '468,4 cm', origin: 'ficha' });
  assert.deepEqual(fit({ heightCm: 165.4 }).altura, { state: 'si', value: '165,4 cm', origin: 'anuncio' });
  assert.equal(fit({ lengthCm: 46.8 }).largo.origin, 'ficha');
  const unknown = { ...eqb, medidas: { ...eqb.medidas, maletero_l: null } };
  assert.deepEqual(computeFit(input(), unknown, preferences).maletero, { state: 'por_confirmar', value: 'por confirmar' });
});

test('la altura del Model Y y el maletero del C10 salen siempre de la ficha, y nada más', () => {
  assert.deepEqual(vehicles.filter((v) => v.manda_ficha).map((v) => [v.id, v.manda_ficha]), [['tesla-model-y', ['altura_cm']], ['leapmotor-c10', ['maletero_l']]]);
  const wrong = { heightCm: 160, lengthCm: 450, trunkL: 435 };
  const measures = (id: string, over: Partial<FitInput>) => {
    const { altura, largo, maletero } = computeFit(input(over), vehicles.find((v) => v.id === id)!, preferences);
    return [altura, largo, maletero].map((item) => `${item.value} ${item.origin} ${item.state}`);
  };
  assert.deepEqual(measures('tesla-model-y', { ...wrong, trunkL: 800 }), ['162,4 cm ficha si', '450,0 cm anuncio no', '800 l anuncio si']);
  assert.deepEqual(measures('leapmotor-c10', wrong), ['160,0 cm anuncio no', '450,0 cm anuncio no', '485 l ficha si']);
  assert.deepEqual(measures('nissan-ariya', wrong), ['160,0 cm anuncio no', '450,0 cm anuncio no', '435 l anuncio no']);
});

test('un precio que no se sabe si es al contado no enciende el icono', () => {
  assert.equal(fit().precio.state, 'si');
  assert.equal(fit({ priceCashConfirmed: false }).precio.state, 'por_confirmar');
  assert.equal(fit({ priceCashConfirmed: false, priceCash: 40_000 }).precio.state, 'no');
});

test('color, equipamiento y año', () => {
  for (const color of ['Blanco polar', 'blanca', 'Negro', 'negro · Negro cosmos', 'Blanco, techo negro']) assert.equal(fit({ color }).color.state, 'si', color);
  for (const color of ['plata · Plata High-Tech', 'Plateado', 'Beige', 'Gris', 'Rojo, techo negro']) assert.equal(fit({ color }).color.state, 'no', color);
  assert.equal(fit({ color: null }).color.state, 'por_confirmar');
  assert.equal(fit({ equipment: { camera: true } }).camara_sensores.state, 'por_confirmar');
  assert.equal(fit({ equipment: { camera: true, sensors: true } }).camara_sensores.state, 'si');
  assert.equal(fit().asientos_ventilados.state, 'por_confirmar');
  const { asientos_ventilados, asientos_calefactables, techo_panoramico } = fit({ equipment: { ventilatedSeats: true, heatedSeats: true, panoramicRoof: true } });
  assert.deepEqual([asientos_ventilados.state, asientos_calefactables.state, techo_panoramico.state], ['si', 'si', 'si']);
  assert.deepEqual(fit({ year: null, unregistered: true }).ano, { state: 'si', value: 'sin matricular' });
});

test('cumple las condiciones solo si están todas', () => {
  assert.ok(meetsConditions(fit({ color: 'Rojo' }), preferences));
  assert.ok(!meetsConditions(fit({ city: 'Benidorm', province: 'Alicante' }), preferences));
  assert.ok(!meetsConditions(fit({ priceCash: 36_000 }), preferences));
});

test('corrige precios de reclamo, mayúsculas y códigos postales imposibles', () => {
  const tidy = tidyAd(ad({ priceCash: 1, city: 'SAN MIGUEL DE ABONA', province: null, postalCode: '38639' }));
  assert.deepEqual([tidy.priceCash, tidy.city, tidy.province], [null, 'San Miguel de Abona', 'Santa Cruz de Tenerife']);
  // AutoScout24 escribe "3007" para un coche de Murcia (30007), que parece Alicante.
  assert.equal(tidyAd(ad({ city: 'MURCIA', province: null, postalCode: '03007' })).postalCode, null);
  assert.equal(tidyAd(ad({ city: 'CONCENTAINA', province: null, postalCode: '03820', position: [38.72, -0.45] })).province, 'Alicante');
  assert.equal(placeName("L'HOSPITALET DE LLOBREGAT"), "L'Hospitalet de Llobregat");
});

test('el equipamiento también se lee en el título', () => {
  assert.deepEqual(tidyAd(ad({ title: 'EQB 250 techo panorámico', equipment: { camera: true } })).equipment, { panoramicRoof: true, camera: true });
});

test('limpia títulos repetidos', () => {
  assert.equal(carTitle('MERCEDES-BENZ EQB EQB 250', eqb), 'Mercedes-Benz EQB 250');
  assert.equal(carTitle('Mercedes-Benz EQB 250 250+', eqb), 'Mercedes-Benz EQB 250+');
  assert.equal(carTitle('Mercedes 250+ AMG', eqb), 'Mercedes-Benz EQB 250+ AMG');
});
