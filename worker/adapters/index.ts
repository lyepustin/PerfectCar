import { autoscout24 } from './autoscout24.ts';
import { cochesCom } from './coches-com.ts';
import { cochesNet } from './coches-net.ts';
import { flexicar } from './flexicar.ts';
import { jsonld } from './jsonld.ts';
import { mercedes } from './mercedes.ts';
import { motorEs } from './motor-es.ts';
import { ocasionplus } from './ocasionplus.ts';
import { sitemap } from './sitemap.ts';
import type { Adapter } from './types.ts';

export const adapters: Record<string, Adapter> = {
  autoscout24,
  'coches-com': cochesCom,
  'coches-net': cochesNet,
  flexicar,
  jsonld,
  mercedes,
  'motor-es': motorEs,
  ocasionplus,
  sitemap,
};
