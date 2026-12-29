import { setTimeout as sleep } from 'node:timers/promises';
import { parseRobots, type Robots } from './robots.ts';

export const USER_AGENT = 'PerfectCar/1.0 (+https://github.com/lyepustin/PerfectCar)';
const AGENT_NAME = 'PerfectCar';
const TIMEOUT_MS = 25_000;
const MAX_CRAWL_DELAY_MS = 10_000;
const MAX_BYTES = 15_000_000;

/** El portal impide la lectura automática. No se intenta esquivar. */
export class BlockedError extends Error {}
export class HttpError extends Error {
  status: number;
  constructor(status: number, url: string) {
    super(`HTTP ${status} en ${new URL(url).pathname}`);
    this.status = status;
  }
}
/** La página se abre, pero no tiene la forma que espera el adaptador. */
export class ParseError extends Error {}

export interface Page { url: string; body: string }

export interface Http {
  get(url: string): Promise<Page>;
  robots(url: string): Promise<Robots>;
  /** Va más despacio en un dominio. */
  slowDown(url: string, seconds: number): void;
}

const CHALLENGE = /hizo pensar que eres un bot|<title>\s*(Just a moment|Pardon Our Interruption|Access Denied|Attention Required)|cf-chl-|_Incapsula_Resource|geo\.captcha-delivery\.com/i;

interface HttpOptions { delayMs?: number; retryDelayMs?: number; fetch?: typeof fetch }

/** Cliente que respeta robots.txt, se identifica y va de una en una petición por dominio. */
export function createHttp({ delayMs = 1500, retryDelayMs = 4000, fetch: doFetch = fetch }: HttpOptions = {}): Http {
  const queues = new Map<string, Promise<unknown>>();
  const slower = new Map<string, number>();
  const robotsByOrigin = new Map<string, Promise<Robots>>();

  function enqueue<T>(host: string, pause: number, task: () => Promise<T>): Promise<T> {
    const previous = queues.get(host) ?? Promise.resolve();
    const result = previous.then(task);
    queues.set(host, result.catch(() => {}).then(() => sleep(pause)));
    return result;
  }

  async function request(url: string): Promise<{ status: number; url: string; body: string }> {
    const response = await doFetch(url, {
      headers: { 'user-agent': USER_AGENT, 'accept-language': 'es-ES,es;q=0.9', accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();
    if (body.length > MAX_BYTES) throw new ParseError(`respuesta demasiado grande en ${new URL(url).pathname}`);
    return { status: response.status, url: response.url || url, body };
  }

  function robots(url: string): Promise<Robots> {
    const { origin, host } = new URL(url);
    let pending = robotsByOrigin.get(origin);
    if (!pending) {
      pending = enqueue(host, delayMs, () => request(`${origin}/robots.txt`)).then(
        ({ status, body }) => {
          if (status >= 500) throw new HttpError(status, `${origin}/robots.txt`);
          return parseRobots(status === 200 && !/^\s*</.test(body) ? body : '', AGENT_NAME);
        },
      );
      robotsByOrigin.set(origin, pending);
    }
    return pending;
  }

  async function get(url: string): Promise<Page> {
    const target = new URL(url);
    const rules = await robots(url);
    if (!rules.allows(target.pathname + target.search)) {
      throw new BlockedError('su robots.txt no permite leer esta página');
    }
    const pause = Math.max(delayMs, slower.get(target.host) ?? 0, Math.min(rules.crawlDelayMs, MAX_CRAWL_DELAY_MS));
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await enqueue(target.host, pause, () => request(url));
      } catch (error) {
        if (error instanceof ParseError || attempt === 2) throw error;
        await sleep(retryDelayMs);
        continue;
      }
      const { status, body } = response;
      if ([401, 403, 405, 429].includes(status) || CHALLENGE.test(body.slice(0, 20_000))) {
        throw new BlockedError(`bloquea la lectura automática (${status === 200 ? 'página antibots' : `HTTP ${status}`})`);
      }
      if (status >= 500 && attempt === 1) { await sleep(retryDelayMs); continue; }
      if (status !== 200) throw new HttpError(status, url);
      return { url: response.url, body };
    }
  }

  return { get, robots, slowDown: (url, seconds) => { slower.set(new URL(url).host, seconds * 1000); } };
}

export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return 'no respondió a tiempo';
  if (error.message === 'fetch failed') return 'no se pudo conectar';
  return error.message;
}
