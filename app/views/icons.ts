import { html, raw } from 'hono/html';
import type { Criterion } from '../../lib/config.ts';
import type { Fit } from '../../lib/types.ts';

export const LABELS: Record<Criterion, string> = {
  altura: 'Altura', largo: 'Largo', maletero: 'Maletero', cola_alta: 'Cola alta', color: 'Color', precio: 'Precio al contado',
  zona: 'Alicante o Murcia', distancia: 'Cerca de casa', 
  asientos_ventilados: 'Asientos ventilados', asientos_calefactables: 'Asientos calefactables', techo_panoramico: 'Techo panorámico', camara_sensores: 'Cámara y sensores', ano: 'Año',
};

const CAR = '<path d="M3 15v-3l3-4h8l4 4 3 1v2.5h-2"/><path d="M9.5 15.5h5"/><circle cx="7" cy="16" r="1.8"/><circle cx="17" cy="16" r="1.8"/>';
const SEAT = '<path d="M4.5 3.5 7 14.5h9.5a2 2 0 0 1 2 2V17H8.5a3 3 0 0 1-2.9-2.3M9 17v4M17 17v4"/>';
const PATHS: Record<string, string> = {
  altura: '<path d="M12 4v16M8.5 7.5 12 4l3.5 3.5M8.5 16.5 12 20l3.5-3.5M4 3h16M4 21h16"/>',
  largo: '<path d="M4 12h16M7.5 8.5 4 12l3.5 3.5M16.5 8.5 20 12l-3.5 3.5M2 5v14M22 5v14"/>',
  maletero: '<rect x="4" y="8" width="16" height="12" rx="2"/><path d="M9 8V5h6v3M9 12v4M15 12v4"/>',
  cola_alta: '<path d="M3 17V8h11l5 5v4M3 17h2M9 17h6"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M3 4v2M1.5 5.5 3 4l1.5 1.5"/>',
  color: '<path d="M12 3s6.5 7 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10 12 3 12 3Z"/><path d="M9 14.5a3 3 0 0 0 3 3"/>',
  precio: '<path d="M17.5 6.5A7 7 0 1 0 17.5 17.5M4 10.5h9M4 13.5h8"/>',
  zona: '<path d="M12 21s7-6.2 7-11.5a7 7 0 0 0-14 0C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  distancia: '<path d="m3 11 7-6 7 6M5 9.5V18h4"/><path d="M12 20h9M18.5 17.5 21 20l-2.5 2.5"/>',
  asientos_ventilados: `${SEAT}<path d="M12 6.5h6a2 2 0 1 0-2-2M12.5 10h7"/>`,
  asientos_calefactables: `${SEAT}<path d="M13 10.5c-1.2-1.5 1.2-3 0-5M16.5 10.5c-1.2-1.5 1.2-3 0-5M20 10.5c-1.2-1.5 1.2-3 0-5"/>`,
  techo_panoramico: '<path d="M2.5 19v-4.5l4-6.5h11l4 6.5V19"/><path d="M8 11.5h8l1.5 3h-11ZM12 5V2.5M6.5 5.5 5 3.5M17.5 5.5l1.5-2"/>',
  camara_sensores: '<rect x="3" y="7" width="12" height="10" rx="2"/><circle cx="9" cy="12" r="2.5"/><path d="M18 9.5a4 4 0 0 1 0 5M20.5 7.5a7.5 7.5 0 0 1 0 9"/>',
  ano: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>',
  coches: CAR,
  estrella: '<path d="m12 3.5 2.6 5.4 5.9.800-4.3 4.1 1 5.900L12 16.900l-5.2 2.8 1-5.900L3.5 9.700l5.9-.800Z"/>',
  modelos: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.010M4 12h.010M4 18h.010"/>',
  preferencias: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  avisos: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15ZM10 20.5a2 2 0 0 0 4 0"/>',
  alerta: '<path d="M12 4 2.8 19.5h18.4ZM12 10v4.5M12 17v.01"/>',
  buscar: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/>',
  atras: '<path d="M15 5l-7 7 7 7"/>',
  fuera: '<path d="M14 4h6v6M20 4l-9 9M18 14v5H5V6h5"/>',
};

export const sprite = raw(`<svg width="0" height="0" class="sprite" aria-hidden="true">${
  Object.entries(PATHS).map(([id, body]) => `<symbol id="i-${id}" viewBox="0 0 24 24">${body}</symbol>`).join('')}</svg>`);

export const icon = (name: string) => html`<svg class="icon" aria-hidden="true"><use href="#i-${name}"></use></svg>`;

const STATE_TEXT = { si: 'cumple', no: 'no cumple', por_confirmar: 'por confirmar' } as const;

export function fitIcon(fit: Fit, criterion: Criterion) {
  const { state, value } = fit[criterion];
  const label = `${LABELS[criterion]}: ${STATE_TEXT[state]}${value === 'por confirmar' ? '' : ` (${value})`}`;
  return html`<span class="fit fit-${state}" role="img" aria-label="${label}" title="${label}">${icon(criterion)}</span>`;
}
