import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generateVAPIDKeys, sendNotification, type PushSubscription, type VapidKeys } from 'web-push';
import { z } from 'zod';
import type { Db } from '../lib/db.ts';

export interface PushMessage { title: string; body: string; /** Relativo al enlace secreto, que nunca viaja en el aviso. */ path: string }
export interface PushResult { sent: number; failed: number; removed: number }

// Solo servicios de avisos conocidos: así nadie puede usar el servidor para llamar a otras direcciones.
const PUSH_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];

export const subscriptionSchema = z.object({
  endpoint: z.url().max(2000).refine((value) => {
    const url = new URL(value);
    return url.protocol === 'https:' && url.port === '' && PUSH_HOSTS.some((host) => host.test(url.hostname));
  }, 'servicio de avisos desconocido'),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

function vapidKeys(dataDir: string): VapidKeys {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey } = process.env;
  if (publicKey && privateKey) return { publicKey, privateKey };
  const path = join(dataDir, 'vapid.json');
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8')) as VapidKeys;
  const keys = generateVAPIDKeys();
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(path, JSON.stringify(keys), { mode: 0o600 });
  return keys;
}

export interface PushOptions {
  db: Db;
  dataDir: string;
  fingerprint: string;
  publicUrl?: string;
  send?: typeof sendNotification;
}

export function createPush({ db, dataDir, fingerprint, publicUrl, send = sendNotification }: PushOptions) {
  const keys = vapidKeys(dataDir);
  // Apple rechaza los avisos cuyo contacto no sea una dirección pública.
  const subject = publicUrl?.startsWith('https://') ? publicUrl : 'https://github.com/lyepustin/PerfectCar';

  async function deliver(subscriptions: PushSubscription[], message: PushMessage): Promise<PushResult> {
    const result: PushResult = { sent: 0, failed: 0, removed: 0 };
    await Promise.all(subscriptions.map(async (subscription) => {
      try {
        await send(subscription, JSON.stringify(message), {
          vapidDetails: { subject, ...keys }, TTL: 12 * 3600, urgency: 'high', timeout: 15_000,
        });
        db.prepare('UPDATE push_subscriptions SET last_ok_at = ? WHERE endpoint = ?').run(new Date().toISOString(), subscription.endpoint);
        result.sent++;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(subscription.endpoint);
          result.removed++;
        } else {
          result.failed++;
          console.error(`Aviso no entregado (${status ?? (error as Error).message})`);
        }
      }
    }));
    return result;
  }

  const stored = (where = '', ...params: string[]) =>
    db.prepare(`SELECT subscription FROM push_subscriptions WHERE access_fingerprint = ? ${where}`).all(fingerprint, ...params)
      .map((row) => JSON.parse(String(row.subscription)) as PushSubscription);

  return {
    publicKey: keys.publicKey,
    subscribe(subscription: PushSubscription) {
      db.prepare(`
        INSERT INTO push_subscriptions (endpoint, subscription, access_fingerprint, created_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (endpoint) DO UPDATE SET subscription = excluded.subscription, access_fingerprint = excluded.access_fingerprint`)
        .run(subscription.endpoint, JSON.stringify(subscription), fingerprint, new Date().toISOString());
    },
    unsubscribe(endpoint: string) {
      db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    },
    sendAll: (message: PushMessage) => deliver(stored(), message),
    sendTo: (endpoint: string, message: PushMessage) => deliver(stored('AND endpoint = ?', endpoint), message),
  };
}

export type Push = ReturnType<typeof createPush>;
