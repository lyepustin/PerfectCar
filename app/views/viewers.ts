import { html } from 'hono/html';
import { PHOTO_LICENSES, searchClock, type Config, type Vehicle } from '../../lib/config.ts';
import type { Run, SourceCheck } from '../data.ts';
import { clock, day, euros, measure, plural, safeUrl } from './format.ts';
import { icon, LABELS } from './icons.ts';
import { searchBox } from './search-box.ts';

const DAY_NAMES = { lunes: 'lunes', martes: 'martes', miercoles: 'miércoles', jueves: 'jueves', viernes: 'viernes', sabado: 'sábado', domingo: 'domingo' } as const;
const readOnly = (file: string) => html`<p class="note">Solo lectura. Se cambia en <code>config/${file}</code>.</p>`;
const joined = (items: string[]) => new Intl.ListFormat('es', { type: 'conjunction' }).format(items);

const vehiclePhoto = ({ id, marca, modelo, foto }: Vehicle, base: string) => (foto ? html`<figure class="model-photo">
        <img src="${base}modelos/${id}.jpg" alt="${marca} ${modelo}" width="804" height="469" loading="lazy">
        <figcaption>Foto: <a href="${foto.fuente}" target="_blank" rel="noopener noreferrer">${foto.autor}</a> · <a href="${PHOTO_LICENSES[foto.licencia]}" target="_blank" rel="noopener noreferrer">${foto.licencia}</a>${foto.cambios ? ` · ${foto.cambios}` : ''}</figcaption>
      </figure>
      ` : '');

export function vehiclesPage({ vehicles }: Config, base: string) {
  const group = (title: string, priority: boolean) => html`<h2 class="group">${title}</h2>
    ${vehicles.filter((v) => v.prioritario === priority).map((v) => html`<section class="panel">
      ${vehiclePhoto(v, base)}<h3>${v.marca} ${v.modelo}</h3>
      <dl class="measures">
        <div><dt>Altura</dt><dd>${measure(v.medidas.altura_cm, 'cm')}</dd></div>
        <div><dt>Largo</dt><dd>${measure(v.medidas.largo_cm, 'cm')}</dd></div>
        <div><dt>Maletero</dt><dd>${measure(v.medidas.maletero_l, 'l')}</dd></div>
      </dl>
      ${v.variantes_excluidas.length ? html`<p class="facts">No vale: ${joined(v.variantes_excluidas.map((variant) => variant.nombre))}</p>` : ''}
    </section>`)}`;
  return html`<header class="top"><h1>Modelos</h1><p>Solo se buscan estos coches, todos eléctricos</p></header>
    ${group('Prioritarios', true)}${group('También valen', false)}${readOnly('vehicles.yaml')}`;
}

export function preferencesPage({ preferences: p }: Config) {
  const { encaje: fit } = p;
  const rows: [string, string, string][] = [
    ['altura', 'Altura', `Más de ${fit.altura_mas_de_cm} cm. Un ${fit.altura_referencia.modelo} mide ${measure(fit.altura_referencia.altura_cm, 'cm')}`],
    ['largo', 'Largo', `${fit.largo_desde_cm} cm o más`],
    ['maletero', 'Maletero', `${fit.maletero_desde_l} litros o más`],
    ['cola_alta', 'Cola alta', 'Trasera alta, no caída como un coupé'],
    ['color', 'Color', `${new Intl.ListFormat('es', { type: 'disjunction' }).format(p.color_claro)}. No es obligatorio`],
    ['precio', 'Precio al contado', `Hasta ${euros(fit.precio_contado_hasta_eur)}. El precio financiado no cuenta`],
    ['zona', LABELS.zona, `Provincias de ${joined(p.zona.provincias)}: ${joined(p.zona.localidades)} y alrededores`],
    ['distancia', LABELS.distancia, `Hasta ${p.casa.radio_km} km en línea recta desde ${p.casa.nombre}`],
    ...p.equipamiento.map((key): [string, string, string] => [key, LABELS[key], 'Si el anuncio lo menciona']),
    ['ano', 'Año', `${p.filtros.ano_minimo} o posterior`],
  ];
  return html`<header class="top"><h1>Preferencias</h1><p>Lo que enciende cada icono</p></header>
    <section class="panel"><ul class="criteria">${rows.map(([key, label, value]) => html`<li><span class="fit fit-si">${icon(key)}</span><span class="criterion">${label}<small>${value}</small></span></li>`)}</ul></section>
    <section class="panel"><h2>Para entrar en la lista</h2><p>Eléctrico, de ${p.filtros.ano_minimo} o posterior y de un modelo buscado.${p.filtros.solo_zona ? ` Tiene que estar en las provincias de ${joined(p.zona.provincias)}.` : ''}</p></section>
    <section class="panel"><h2>Para contar en el aviso</h2><p>Tiene que cumplir: ${joined(p.cumple_si.map((key) => (key === 'zona' ? LABELS[key] : LABELS[key].toLowerCase())))}.</p></section>
    <section class="panel legend"><h2>Colores</h2>
      <p><span class="fit fit-si">${icon('altura')}</span>Cumple</p><p><span class="fit fit-no">${icon('altura')}</span>No cumple</p><p><span class="fit fit-por_confirmar">${icon('altura')}</span>Falta confirmarlo</p></section>
    ${readOnly('preferences.yaml')}`;
}

export function alarmsPage({ notifications }: Config, vapidPublicKey: string, base: string) {
  const days = (value: Config['notifications']['alarmas'][number]['dias']) => (value === 'todos' || value.length === 7 ? 'Todos los días' : joined(value.map((d) => DAY_NAMES[d])));
  return html`<header class="top"><h1>Avisos</h1><p>Hora de ${notifications.zona_horaria.split('/').at(-1)!.replaceAll('_', ' ')}</p></header>
    ${notifications.alarmas.map((alarm) => html`<section class="panel alarm${alarm.activa ? '' : ' alarm-off'}">
      <p class="alarm-time">${alarm.hora}</p>
      <div><h2>${alarm.nombre}</h2><p>${days(alarm.dias)}</p><p class="note">${alarm.activa ? (alarm.si_no_hay_novedades === 'avisar' ? 'Si no hay novedades, también avisa' : 'Si no hay novedades, no suena') : 'Desactivada'}</p></div>
    </section>`)}
    <section class="panel" id="push" data-key="${vapidPublicKey}">
      <h2>En este móvil</h2>
      <p id="push-status" role="status">Comprobando…</p>
      <ol id="push-install" hidden><li>En Safari, toca Compartir.</li><li>Elige «Añadir a pantalla de inicio».</li><li>Abre PerfectCar desde el icono nuevo y vuelve a Avisos.</li></ol>
      <div class="links"><button class="button button-main" type="button" id="push-on" hidden>Activar avisos</button>
      <button class="button" type="button" id="push-test" hidden>Enviar una prueba</button>
      <button class="button" type="button" id="push-off" hidden>Desactivar en este móvil</button></div>
    </section>
    <p class="facts">La búsqueda diaria sale a las ${searchClock(notifications)}. <a href="${base}informe">Ver el informe</a></p>
    ${readOnly('notifications.yaml')}`;
}

const SOURCE_STATUS = { ok: 'Leído', parcial: 'A medias', bloqueada: 'Bloqueado', error: 'Falló' } as const;
const CHECK_RESULT: Record<string, string> = { ok: 'Funciona', fallo: 'Falla', anadida: 'Añadida', pendiente: 'Pendiente', sin_modelos: 'Sin modelos' };

export function reportPage({ base, run, running, checks, sellers, gone }: { base: string; run: Run | null; running: boolean; checks: SourceCheck[]; sellers: string[]; gone: number }) {
  const summary = run?.summary;
  return html`<header class="top"><h1>Informe</h1><p>${run?.finishedAt ? `Búsqueda de ${day(run.finishedAt)} a las ${clock(run.finishedAt)}` : 'Aún no hay búsquedas'}</p></header>
    ${searchBox(running, `${base}informe`)}
    ${run?.error ? html`<p class="notice">La búsqueda falló: ${run.error}</p>` : ''}
    ${summary ? html`
      <dl class="totals"><div><dt>En la lista</dt><dd>${summary.activeListings}</dd></div><div><dt>Nuevos</dt><dd>${summary.newListings}</dd></div><div><dt>Bajan de precio</dt><dd>${summary.priceDrops}</dd></div><div><dt>Retirados</dt><dd>${summary.gone}</dd></div></dl>
      <section class="panel"><h2>Portales</h2><ul class="report">${summary.sources.map((source) => html`<li>
        <span>${source.name}<small>${source.message ?? plural(source.read, 'anuncio leído', 'anuncios leídos')}${source.read ? ` · ${plural(source.admitted, 'entra', 'entran')} en la lista` : ''}</small></span>
        <em class="status-${source.status}">${SOURCE_STATUS[source.status]}</em></li>`)}</ul></section>` : ''}
    ${checks.length ? html`<section class="panel"><h2>Revisión de fuentes</h2><ul class="report">${checks.map((check) => html`<li>
      <span>${safeUrl(check.url) && !check.url.includes('{') ? html`<a href="${check.url}" target="_blank" rel="noopener noreferrer">${check.name}</a>` : check.name}<small>${check.message} · ${day(`${check.date}T12:00:00Z`)}</small></span>
      <em class="status-${check.result}">${CHECK_RESULT[check.result]}</em></li>`)}</ul></section>` : ''}
    ${sellers.length ? html`<section class="panel"><h2>Vendedores de la zona</h2><p>Tienen modelos buscados. Su web puede servir como fuente nueva.</p><p class="note">${sellers.join(' · ')}</p></section>` : ''}
    ${gone ? html`<p class="facts"><a href="${base}?ver=retirados">Ver ${plural(gone, 'anuncio retirado', 'anuncios retirados')}</a></p>` : ''}`;
}
