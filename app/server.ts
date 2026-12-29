import { serve } from '@hono/node-server';
import { accessFingerprint, requireAccessCode } from '../lib/access.ts';
import { DATA_DIR, loadConfig } from '../lib/config.ts';
import { openDb, transaction } from '../lib/db.ts';
import { createPush } from '../worker/push.ts';
import { reviewSources } from '../worker/review-sources.ts';
import { createScheduler } from '../worker/scheduler.ts';
import { refreshAll } from '../worker/store.ts';
import { runSearch } from '../worker/search.ts';
import { createWeb, publicPath } from './web.ts';

const code = requireAccessCode();
const config = loadConfig();
const db = openDb(DATA_DIR);
// Un cambio en config/ se nota al desplegar, sin esperar a la búsqueda del día siguiente.
transaction(db, () => refreshAll(db, config, new Date().toISOString()));
const log = (message: string) => console.log(message);
const publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
const basePath = publicPath(publicUrl);
const push = createPush({ db, dataDir: DATA_DIR, fingerprint: accessFingerprint(code), publicUrl });

const scheduler = createScheduler({
  db, push, log,
  loadConfig: () => loadConfig(),
  search: (config) => runSearch(db, config, { log }),
  review: (config) => reviewSources(db, config, { log }),
});

const server = serve({
  fetch: createWeb({ db, code, push, loadConfig: () => loadConfig(), searchNow: scheduler.searchNow, basePath }).fetch,
  port: Number(process.env.PORT) || 3000,
  hostname: process.env.HOST || undefined,
}, ({ port }) => {
  log(`PerfectCar escucha en el puerto ${port}. Se abre en ${basePath}/f/<ACCESS_CODE>/`);
});

const timer = process.env.SCHEDULER === 'off' ? undefined : scheduler.start();

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    clearInterval(timer);
    server.close();
    db.close();
    process.exit(0);
  });
}
