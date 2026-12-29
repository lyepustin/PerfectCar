import { randomBytes } from 'node:crypto';
import { accessFingerprint, requireAccessCode } from '../lib/access.ts';
import { DATA_DIR, loadConfig, searchClock } from '../lib/config.ts';
import { openDb } from '../lib/db.ts';

const [command, ...flags] = process.argv.slice(2);
const log = (message: string) => console.log(message);

switch (command) {
  case 'search': {
    const { runSearch } = await import('./search.ts');
    const { sources: _sources, ...totals } = await runSearch(openDb(DATA_DIR), loadConfig(), { log });
    console.log(totals);
    break;
  }
  case 'review': {
    const { reviewSources } = await import('./review-sources.ts');
    await reviewSources(openDb(DATA_DIR), loadConfig(), { log, target: flags.includes('--write-config') ? 'repo' : 'data' });
    break;
  }
  case 'test-push': {
    const { createPush } = await import('./push.ts');
    const push = createPush({ db: openDb(DATA_DIR), dataDir: DATA_DIR, fingerprint: accessFingerprint(requireAccessCode()), publicUrl: process.env.PUBLIC_URL });
    console.log(await push.sendAll({ title: 'PerfectCar', body: 'Aviso de prueba: las notificaciones funcionan.', path: '' }));
    break;
  }
  case 'check-config': {
    const config = loadConfig();
    console.log(`Config correcta: ${config.vehicles.length} modelos, ${config.sources.filter((s) => s.activa).length} fuentes activas, búsqueda a las ${searchClock(config.notifications)}.`);
    break;
  }
  case 'new-code':
    console.log(randomBytes(24).toString('base64url'));
    break;
  default:
    console.error('Uso: node worker/cli.ts search | review [--write-config] | test-push | check-config | new-code');
    process.exitCode = 1;
}
