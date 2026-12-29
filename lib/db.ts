import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY,
  model_id TEXT NOT NULL,
  title TEXT NOT NULL,
  portal TEXT NOT NULL,
  url TEXT NOT NULL,
  year INTEGER,
  km INTEGER,
  price_cash INTEGER,
  price_cash_confirmed INTEGER NOT NULL DEFAULT 0,
  price_financed INTEGER,
  previous_price INTEGER,
  price_changed_at TEXT,
  city TEXT,
  province TEXT,
  color TEXT,
  photo_url TEXT,
  photos TEXT NOT NULL DEFAULT '[]',
  height_cm REAL,
  length_cm REAL,
  trunk_l INTEGER,
  published_at TEXT NOT NULL,
  published_estimated INTEGER NOT NULL DEFAULT 0,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  baseline INTEGER NOT NULL DEFAULT 0,
  equipment TEXT NOT NULL DEFAULT '{}',
  fit TEXT NOT NULL,
  meets INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo', 'desaparecido')),
  gone_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS listings_order ON listings (status, published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS listings_dedupe ON listings (model_id, year);

-- Un coche puede estar en varios portales: aquí se guarda cada anuncio con su enlace.
CREATE TABLE IF NOT EXISTS listing_links (
  id INTEGER PRIMARY KEY,
  listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  portal TEXT NOT NULL,
  external_id TEXT NOT NULL,
  query_key TEXT NOT NULL,
  url TEXT NOT NULL,
  ad TEXT NOT NULL,
  detailed INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE (source_id, external_id)
) STRICT;
CREATE INDEX IF NOT EXISTS links_listing ON listing_links (listing_id);

CREATE TABLE IF NOT EXISTS favorites (
  listing_id INTEGER PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
) STRICT;

-- Coches de los que ya se ha abierto la ficha o el anuncio: dejan de ser nuevos.
CREATE TABLE IF NOT EXISTS opened (
  listing_id INTEGER PRIMARY KEY REFERENCES listings(id) ON DELETE CASCADE,
  opened_at TEXT NOT NULL
) STRICT;

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  subscription TEXT NOT NULL,
  -- Huella del código con el que se suscribió: al cambiar el código, deja de recibir avisos.
  access_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_ok_at TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  local_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL DEFAULT 'en_curso' CHECK (status IN ('en_curso', 'ok', 'incompleta', 'error')),
  summary TEXT,
  error TEXT
) STRICT;

CREATE TABLE IF NOT EXISTS source_checks (
  id INTEGER PRIMARY KEY,
  local_date TEXT NOT NULL,
  checked_at TEXT NOT NULL,
  source_id TEXT NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('ok', 'fallo', 'anadida', 'pendiente', 'sin_modelos')),
  message TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS source_checks_source ON source_checks (source_id, checked_at);

CREATE TABLE IF NOT EXISTS alarm_log (
  alarm_key TEXT NOT NULL,
  local_date TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  message TEXT,
  delivered INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (alarm_key, local_date)
) STRICT;
`;

/** Cambios en una base de datos que ya existía. Cada uno se aplica una sola vez, en orden. */
const MIGRATIONS = [
  // Las fichas leídas antes de fijarse en asientos y techo se vuelven a abrir en la siguiente búsqueda.
  'UPDATE listing_links SET detailed = 0',
  // Al estrenar la marca "Nuevo", todo lo guardado la lleva hasta que termine la siguiente búsqueda.
  `UPDATE runs SET summary = json_set(summary, '$.allNew', json('true'))
   WHERE id = (SELECT MAX(id) FROM runs WHERE status IN ('ok', 'incompleta'))`,
];

function migrate(db: Db) {
  const done = Number(db.prepare('PRAGMA user_version').get()!.user_version);
  if (done >= MIGRATIONS.length) return;
  transaction(db, () => {
    for (const change of MIGRATIONS.slice(done)) db.exec(change);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
}

export function openDb(pathOrDir: string): Db {
  const inMemory = pathOrDir === ':memory:';
  if (!inMemory) mkdirSync(pathOrDir, { recursive: true });
  const db = new DatabaseSync(inMemory ? ':memory:' : join(pathOrDir, 'perfectcar.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  migrate(db);
  return db;
}

export function transaction<T>(db: Db, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
