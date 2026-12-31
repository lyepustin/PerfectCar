import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { requireAccessCode } from '../lib/access.ts';
import { addedSourcesPath, CONFIG_DIR, loadConfig, searchClock } from '../lib/config.ts';
import { distanceKm, postalPoint, townPoint } from '../lib/places.ts';
import { hasPhrase, normalize, toInt } from '../lib/text.ts';
import { localTime } from '../lib/time.ts';
import { tempDir, testConfig } from './helpers.ts';

test('la config del repo es válida y busca 30 minutos antes de la primera alarma', () => {
  const config = testConfig();
  assert.deepEqual(config.vehicles.map((v) => v.id), ['mercedes-eqb', 'audi-q4', 'skoda-enyaq', 'mercedes-eqc', 'mg-s6', 'tesla-model-y', 'opel-grandland', 'leapmotor-c10', 'nissan-ariya', 'toyota-bz4x']);
  assert.equal(searchClock(config.notifications), '08:00');
});

test('un error en un fichero dice en cuál está', () => {
  const dir = join(tempDir(), 'config');
  cpSync(CONFIG_DIR, dir, { recursive: true });
  const path = join(dir, 'notifications.yaml');
  writeFileSync(path, readFileSync(path, 'utf8').replace('"08:30"', '"25:30"'));
  assert.throws(() => loadConfig(dir, tempDir()), /notifications\.yaml/);
});

test('las fuentes añadidas en el servidor se suman, pero manda el repo', () => {
  const dataDir = tempDir();
  const entry = (id: string) => `  - { id: ${id}, nombre: X, adaptador: jsonld, url: "https://x.example/", activa: true, alta: 2026-12-29 }\n`;
  writeFileSync(addedSourcesPath(dataDir), `fuentes:\n${entry('nueva')}${entry('autoscout24')}`);
  const { sources } = loadConfig(undefined, dataDir);
  assert.equal(sources.filter((s) => s.id === 'autoscout24').length, 1);
  assert.equal(sources.find((s) => s.id === 'autoscout24')!.nombre, 'AutoScout24');
  assert.ok(sources.some((s) => s.id === 'nueva'));
});

test('compara textos sin acentos, signos ni espacios de más', () => {
  assert.ok(hasPhrase(normalize('Škoda ENYAQ iV Coupé'), 'coupe'));
  assert.ok(hasPhrase(normalize('MG MGS6 EV'), 'mgs6'));
  assert.ok(!hasPhrase(normalize('Audi Q45'), 'q4'));
  assert.equal(toInt('36.990 €'), 36990);
  assert.equal(toInt('sin precio'), null);
});

test('la hora local respeta el cambio de verano', () => {
  assert.deepEqual(localTime(new Date('2026-07-01T06:30:00Z'), 'Europe/Madrid'), { date: '2026-07-01', weekday: 'miercoles', minutes: 510 });
  assert.equal(localTime(new Date('2026-12-29T07:30:00Z'), 'Europe/Madrid').minutes, 510);
});

test('sitúa códigos postales y pueblos', () => {
  const home = [37.931, -0.735] as const;
  assert.ok(distanceKm(home, townPoint('MURCIA')!) < 40);
  assert.ok(distanceKm(home, postalPoint('03501')!) > 80);
  assert.deepEqual(townPoint('San Vicente del Raspeig / Sant Vicent del Raspeig'), townPoint('Sant Vicent del Raspeig'));
  assert.ok(townPoint('La Unión'));
  assert.equal(townPoint('Madrid'), null);
});

test('sin un código largo la app no arranca', () => {
  assert.throws(() => requireAccessCode(''), /ACCESS_CODE/);
  assert.throws(() => requireAccessCode('corto'), /ACCESS_CODE/);
  assert.equal(requireAccessCode('a'.repeat(24)), 'a'.repeat(24));
});
