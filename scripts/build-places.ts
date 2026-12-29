// Genera lib/places-data.json con los códigos postales y pueblos de Alicante y Murcia.
// Uso: descarga https://download.geonames.org/export/zip/ES.zip, descomprímelo y ejecuta
//   node scripts/build-places.ts ruta/a/ES.txt
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { distanceKm, townKeys, type Point } from '../lib/places.ts';

const rows = readFileSync(process.argv[2]!, 'utf8').split('\n').map((line) => line.split('\t'))
  .filter((row) => /^(03|30)/.test(row[1] ?? ''))
  .map((row) => ({ code: row[1]!, place: row[2]!, town: row[7]!, point: [Number(row[9]), Number(row[10])] as Point, accuracy: Number(row[11]) }));

const average = (points: Point[]): Point => [0, 1].map((axis) => Number((points.reduce((sum, p) => sum + p[axis]!, 0) / points.length).toFixed(4))) as unknown as Point;
const group = (entries: [string, Point][]) => {
  const groups = new Map<string, Point[]>();
  for (const [key, point] of entries) groups.set(key, [...(groups.get(key) ?? []), point]);
  return groups;
};

const postal = Object.fromEntries([...group(rows.map((row) => [row.code, row.point]))].map(([code, points]) => [code, average(points)]));

const towns: Record<string, Point> = {};
const add = (entries: [string, Point][]) => {
  for (const [name, points] of group(entries)) {
    const centre = average(points);
    // Un nombre repetido en sitios alejados no sirve para situar un coche.
    if (!(name in towns) && points.every((point) => distanceKm(point, centre) < 10)) towns[name] = centre;
  }
};
const named = (row: (typeof rows)[number], name: string) => townKeys(name).map((key): [string, Point] => [key, row.point]);
add(rows.filter((row) => townKeys(row.place).some((key) => townKeys(row.town).includes(key)) && row.accuracy !== 3).flatMap((row) => named(row, row.town)));
add(rows.filter((row) => row.accuracy === 4).flatMap((row) => named(row, row.place)));
add(rows.flatMap((row) => named(row, row.town)));
towns['orihuela costa'] = postal['03189']!;

writeFileSync(join(import.meta.dirname, '..', 'lib', 'places-data.json'), `${JSON.stringify({ postal, towns })}\n`);
console.log(`${Object.keys(postal).length} códigos postales y ${Object.keys(towns).length} pueblos`);
