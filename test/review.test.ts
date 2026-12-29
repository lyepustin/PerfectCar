import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Candidate } from '../lib/config.ts';
import { openDb } from '../lib/db.ts';
import { reviewSources, saveSource } from '../worker/review-sources.ts';
import { configWith, jsonLdPage, pages, tempDir } from './helpers.ts';

const car = (over = {}) => ({
  '@type': 'Car', name: 'Mercedes-Benz EQB 250', brand: { name: 'Mercedes-Benz' }, model: 'EQB', url: '/eqb', vehicleModelDate: '2024', fuelType: 'Eléctrico',
  offers: { price: 33000, availableAtOrFrom: { address: { addressLocality: 'Murcia', addressRegion: 'Murcia' } } }, ...over,
});
const candidate = (id: string): Candidate => ({ id, nombre: id, url: `https://${id}.example/` });

test('añade la web que se lee, deja pendiente la que no y apunta la que bloquea', async () => {
  const dataDir = tempDir();
  const db = openDb(':memory:');
  const config = { ...configWith(), candidates: ['buena', 'opaca', 'vacia', 'cerrada'].map(candidate) };
  const http = pages({
    'https://buena.example/': '<a href="/coches-ocasion">Ocasión</a>',
    'https://buena.example/coches-ocasion': jsonLdPage(car()),
    'https://opaca.example/': '<h2>Mercedes-Benz EQB 250 en oferta</h2>',
    'https://vacia.example/': '<h2>Seat Ibiza</h2>',
  });
  const checks = await reviewSources(db, config, { http, dataDir });
  assert.deepEqual(checks.map((check) => check.result), ['anadida', 'pendiente', 'sin_modelos', 'fallo']);
  const saved = readFileSync(join(dataDir, 'sources.yaml'), 'utf8');
  assert.match(saved, /id: buena[\s\S]*activa: true[\s\S]*id: opaca[\s\S]*activa: false/);
  assert.doesNotMatch(saved, /vacia|cerrada/);
  assert.deepEqual(await reviewSources(db, config, { http, dataDir }), [], 'no insiste hasta pasados unos días');
});

test('un portal inactivo con adaptador se prueba en cada revisión y avisa si vuelve a leerse', async () => {
  const configDir = tempDir();
  const db = openDb(':memory:');
  const source = { id: 'cerrado', nombre: 'Cerrado', adaptador: 'jsonld', url: 'https://cerrado.example/', activa: false, alta: '2026-12-29', pendiente: 'bloquea' };
  saveSource(join(configDir, 'sources.yaml'), source);
  const review = (byUrl: Record<string, string>) => reviewSources(db, { ...configWith(), sources: [source], candidates: [] }, { http: pages(byUrl), configDir, dataDir: tempDir() });
  const results = [...await review({}), ...await review({ [source.url]: jsonLdPage(car()) })];
  assert.deepEqual(results.map((check) => [check.result, check.message]), [
    ['pendiente', 'bloquea la lectura automática (HTTP 403)'],
    ['pendiente', 'ya se puede leer: ponla activa en config/sources.yaml'],
  ]);
});

test('añadir una fuente conserva los comentarios del fichero', () => {
  const path = join(tempDir(), 'sources.yaml');
  writeFileSync(path, '# Nota de la familia\nfuentes:\n  - id: a # la buena\n    nombre: A\n    adaptador: jsonld\n    url: https://a.example/\n    activa: true\n    alta: 2026-12-29\n');
  saveSource(path, { id: 'b', nombre: 'B', adaptador: null, url: 'https://b.example/', activa: false, alta: '2026-12-29', pendiente: 'sin adaptador' });
  const text = readFileSync(path, 'utf8');
  assert.match(text, /# Nota de la familia[\s\S]*# la buena[\s\S]*id: b/);
});
