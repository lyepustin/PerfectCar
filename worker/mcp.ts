import { setTimeout as sleep } from 'node:timers/promises';
import { USER_AGENT, describeError, ParseError } from './http.ts';

export const COCHES_NET_MCP = 'https://llms-apps.gw.coches.net/coches/mcp';
const PROTOCOL = '2025-11-25';
const TIMEOUT_MS = 25_000;
/** Pausa entre consultas al MCP: una por modelo y provincia, sin ráfagas. */
export const MCP_PAUSE_MS = 2_000;

export interface McpItem {
  id?: string | number;
  title?: string;
  price?: string;
  priceValue?: number;
  financedPrice?: string;
  location?: string;
  year?: number;
  mileage?: string;
  fuelType?: string;
  imageUrl?: string;
  url?: string;
}

export interface McpSearch {
  items: McpItem[];
  totalResults: number;
  searchUrl?: string;
}

export interface CochesMcp {
  searchCars(query: string): Promise<McpSearch>;
}

interface Rpc {
  result?: { isError?: boolean; structuredContent?: { items?: McpItem[]; totalResults?: number; searchUrl?: string } };
  error?: { message?: string };
}

/** El servidor contesta en SSE (`data: {...}`) o, si lo pide, en JSON. */
export function parseMcpBody(body: string): Rpc {
  const data = body.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter(Boolean);
  const raw = data.at(-1) ?? body.trim();
  if (!raw) throw new ParseError('el MCP de Coches.net no devolvió datos');
  return JSON.parse(raw) as Rpc;
}

export function searchFromRpc(rpc: Rpc): McpSearch {
  if (rpc.error) throw new ParseError(rpc.error.message ?? 'el MCP de Coches.net devolvió un error');
  if (rpc.result?.isError) throw new ParseError('el MCP de Coches.net no pudo hacer la búsqueda');
  const content = rpc.result?.structuredContent;
  if (!content || !Array.isArray(content.items)) throw new ParseError('el MCP de Coches.net ya no trae la lista de anuncios');
  return { items: content.items, totalResults: content.totalResults ?? content.items.length, searchUrl: content.searchUrl };
}

/** Cliente del MCP oficial de Coches.net. Sin cuenta ni clave. */
export function createCochesMcp({ fetch: doFetch = fetch, pauseMs = MCP_PAUSE_MS, url = COCHES_NET_MCP }: { fetch?: typeof fetch; pauseMs?: number; url?: string } = {}): CochesMcp {
  let ready: Promise<void> | null = null;
  let session: string | null = null;
  let nextId = 1;
  let chain = Promise.resolve();

  const headers = () => ({
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'user-agent': USER_AGENT,
    'mcp-protocol-version': PROTOCOL,
    ...(session ? { 'mcp-session-id': session } : {}),
  });

  async function post(payload: unknown): Promise<Response> {
    const response = await doFetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(payload), signal: AbortSignal.timeout(TIMEOUT_MS) });
    const id = response.headers.get('mcp-session-id');
    if (id) session = id;
    return response;
  }

  async function initialize() {
    const response = await post({
      jsonrpc: '2.0', id: nextId++, method: 'initialize',
      params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'PerfectCar', version: '1.0.0' } },
    });
    const body = await response.text();
    if (!response.ok) throw new ParseError(`el MCP de Coches.net respondió HTTP ${response.status}`);
    const rpc = parseMcpBody(body);
    if (rpc.error) throw new ParseError(rpc.error.message ?? 'el MCP de Coches.net no aceptó la conexión');
    const notified = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    if (!notified.ok && notified.status !== 202) throw new ParseError(`el MCP de Coches.net respondió HTTP ${notified.status}`);
    await notified.text();
  }

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = chain.then(task, task);
    chain = run.then(() => sleep(pauseMs), () => sleep(pauseMs));
    return run;
  }

  return {
    searchCars: (query) => enqueue(async () => {
      ready ??= initialize().catch((error) => { ready = null; throw error; });
      await ready;
      const response = await post({
        jsonrpc: '2.0', id: nextId++, method: 'tools/call',
        params: { name: 'search_cars', arguments: { query, listingSection: 'segunda_mano' } },
      });
      const body = await response.text();
      if (!response.ok) throw new ParseError(`el MCP de Coches.net respondió HTTP ${response.status}`);
      return searchFromRpc(parseMcpBody(body));
    }),
  };
}

export const mcpError = (error: unknown) => describeError(error);
