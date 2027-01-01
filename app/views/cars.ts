import { html } from 'hono/html';
import { CRITERIA, type Vehicle } from '../../lib/config.ts';
import { DEFAULT_SORT, type Link, type Listing, type Models, type Run, type Sort, type View } from '../data.ts';
import { clock, day, euros, fullDate, kilometres, plural, safeUrl } from './format.ts';
import { fitIcon, icon, LABELS } from './icons.ts';
import { searchBox } from './search-box.ts';

const star = (car: Listing) => html`<button class="star" type="button" data-favorite="${car.id}" aria-pressed="${car.isFavorite ? 'true' : 'false'}" aria-label="Favorito: ${car.title}">${icon('estrella')}</button>`;
const place = (car: Listing) => [...new Set([car.city, car.province].filter(Boolean))].join(', ') || 'ubicación por confirmar';
const distance = (car: Listing) => (car.fit.distancia.state === 'por_confirmar' ? 'distancia por confirmar' : `a ${car.fit.distancia.value} de casa`);
const priceDrop = (car: Listing) => (car.previousPrice && car.priceCash && car.priceCash < car.previousPrice ? car.previousPrice - car.priceCash : 0);

const dated = (car: Listing) => html`<p class="dated">${car.publishedEstimated ? 'Visto por primera vez' : 'Publicado'} el <time datetime="${car.publishedAt}">${fullDate(car.publishedAt)}</time></p>`;

const newLabel = (car: Listing) => (car.isNew ? html`<span class="badge badge-new">Nuevo</span> ` : '');
const badges = (car: Listing) => html`
  ${car.active ? '' : html`<span class="badge badge-gone">Ya no está publicado</span>`}
  ${priceDrop(car) ? html`<span class="badge badge-drop">Baja ${euros(priceDrop(car))}</span>` : ''}`;

const price = (car: Listing) => html`
  <p class="price">
    <strong>${car.priceCash === null ? 'Precio por confirmar' : euros(car.priceCash)}</strong>
    <span>${car.priceCash === null ? '' : car.priceCashConfirmed ? 'al contado' : 'sin aclarar si es al contado'}</span>
  </p>
  ${car.priceFinanced && car.priceFinanced !== car.priceCash ? html`<p class="financed">${euros(car.priceFinanced)} si lo financias</p>` : ''}`;

const measures = (car: Listing) => html`
  <dl class="measures">
    ${(['altura', 'largo', 'maletero'] as const).map((key) => html`<div><dt>${LABELS[key]}</dt><dd>${car.fit[key].value}</dd></div>`)}
  </dl>
  ${(['altura', 'largo', 'maletero'] as const).some((key) => car.fit[key].origin === 'ficha') ? html`<p class="note">Medidas: dato de ficha</p>` : ''}`;

/** El título lleva al anuncio original. Si ya no está publicado, a nuestra ficha: el enlace del portal estaría roto. */
function titleLink(base: string, car: Listing) {
  const original = car.active ? safeUrl(car.url) : null;
  return original
    ? html`<a href="${original}" target="_blank" rel="noopener noreferrer" data-opens="${car.id}">${car.title}<span class="hidden-text"> (abre el anuncio original en otra pestaña)</span></a>${icon('fuera')}`
    : html`<a href="${base}coche/${car.id}">${car.title}</a>`;
}

const card = (base: string, car: Listing) => html`
  <article class="card${car.active ? '' : ' card-gone'}${car.isNew ? ' card-new' : ''}"${car.isNew ? html` data-new="${car.id}"` : ''}>
    <a class="photo" href="${base}coche/${car.id}" tabindex="-1" aria-hidden="true">
      ${safeUrl(car.photo) ? html`<img src="${safeUrl(car.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <span class="no-photo">Sin foto</span>
    </a>
    <div class="badges">${badges(car)}</div>
    ${star(car)}
    <div class="info">
      <h2>${newLabel(car)}${titleLink(base, car)}</h2>
      ${price(car)}
      ${dated(car)}
      <p class="facts">${car.year ?? (car.fit.ano.state === 'si' ? car.fit.ano.value : 'año por confirmar')} · ${kilometres(car.km)} · ${place(car)}</p>
      <p class="facts">${distance(car)[0]!.toUpperCase()}${distance(car).slice(1)}</p>
      ${measures(car)}
      <div class="fits">${CRITERIA.map((criterion) => fitIcon(car.fit, criterion))}</div>
      <a class="button more" href="${base}coche/${car.id}" aria-label="Ver ficha: ${car.title}">Ver ficha</a>
    </div>
  </article>`;

const CHIPS: { view: View; label: string }[] = [
  { view: 'todos', label: 'Todos' }, { view: 'cumplen', label: 'Cumplen' }, { view: 'nuevos', label: 'Nuevos' }, { view: 'cerca', label: 'Cerca' },
];

const SORT_LABELS: { sort: Sort; label: string }[] = [
  { sort: 'sinabrir', label: 'Sin abrir' }, { sort: 'reciente', label: 'Más reciente' }, { sort: 'precio', label: 'Precio' }, { sort: 'cercania', label: 'Cercanía' }, { sort: 'preferencias', label: 'Más preferencias' },
];

/** Dirección de la lista. Lo que es por defecto no se escribe. */
function listUrl(base: string, view: View, sort: Sort, page = 1, models: Models = null): string {
  const query = new URLSearchParams({
    ...(view === 'todos' || view === 'favoritos' ? {} : { ver: view }),
    ...(sort === DEFAULT_SORT ? {} : { orden: sort }),
    ...(page === 1 ? {} : { p: String(page) }),
  });
  if (view !== 'favoritos' && models) {
    if (!models.length) query.set('modelos', 'ninguno');
    else for (const id of models) query.append('modelo', id);
  }
  const encoded = query.toString();
  return `${base}${view === 'favoritos' ? 'favoritos' : ''}${encoded ? `?${encoded}` : ''}`;
}

const modelName = (vehicle: Vehicle) => `${vehicle.marca} ${vehicle.modelo}`;

/** Tras tocar un modelo: desde todos o ninguno queda solo ese; si no, se añade o se quita. */
function afterTap(models: Models, id: string, known: string[]): Models {
  if (models === null || !models.length) return [id];
  const next = new Set(models);
  if (next.has(id)) next.delete(id); else next.add(id);
  if (!next.size) return [];
  if (next.size === known.length) return null;
  return known.filter((other) => next.has(other));
}

function modelsSummary(models: Models, vehicles: Vehicle[]): string | null {
  if (models === null) return null;
  if (!models.length) return 'Ningún modelo';
  if (models.length === 1) return modelName(vehicles.find((vehicle) => vehicle.id === models[0])!);
  return plural(models.length, 'modelo', 'modelos');
}

const EMPTY: Record<View, string> = {
  todos: 'Aún no hay coches. La primera búsqueda tarda unos minutos.',
  cumplen: 'Ahora mismo ningún coche cumple todas las condiciones.',
  nuevos: 'No queda ningún coche nuevo sin abrir.',
  cerca: 'Ahora mismo no hay coches cerca de casa.',
  favoritos: 'Aún no hay favoritos. Toca la estrella de un coche para guardarlo aquí. Los veis todos.',
  retirados: 'Todavía no se ha retirado ningún anuncio.',
};
const TITLES: Partial<Record<View, string>> = { favoritos: 'Favoritos', retirados: 'Anuncios retirados' };

const banner = (base: string, text: string) => html`<a class="banner" href="${base}informe">${text}</a>`;

/** Plegado al cargar: el resumen dice qué hay elegido sin tener que abrirlo. */
function filters(base: string, view: View, sort: Sort, counts: Record<View, number>, models: Models, vehicles: Vehicle[], modelCounts: Record<string, number>) {
  const chip = CHIPS.find((item) => item.view === view);
  const sortLabel = SORT_LABELS.find((item) => item.sort === sort)!.label;
  const chosen = modelsSummary(models, vehicles);
  const summary = [chosen, chip?.label, sortLabel].filter(Boolean).join(' · ');
  const known = vehicles.map((vehicle) => vehicle.id);
  const on = (id: string) => models !== null && models.includes(id);
  return html`<details class="filters">
      <summary><span class="filters-text"><span>${chip ? 'Filtrar y ordenar' : 'Ordenar'}</span> <small>${summary}</small></span>${icon('abajo')}</summary>
      ${chip ? html`<nav class="chips" aria-label="Filtros">${CHIPS.map((item) => html`
        <a href="${listUrl(base, item.view, sort, 1, models)}" ${item.view === view ? html`aria-current="true"` : ''}>${item.label} <b data-count="${item.view}">${counts[item.view]}</b></a>`)}</nav>
      <nav class="chips models" aria-label="Modelos">
        <a href="${listUrl(base, view, sort)}" ${models === null ? html`aria-current="true"` : ''}>Todos los modelos</a>
        <a href="${listUrl(base, view, sort, 1, [])}" ${models !== null && !models.length ? html`aria-current="true"` : ''}>Ninguno</a>
        ${vehicles.map((vehicle) => html`<a href="${listUrl(base, view, sort, 1, afterTap(models, vehicle.id, known))}" ${on(vehicle.id) ? html`aria-current="true"` : ''}>${modelName(vehicle)} <b data-count-model="${vehicle.id}">${modelCounts[vehicle.id] ?? 0}</b></a>`)}
      </nav>` : ''}
      <nav class="sorts" aria-label="Ordenar"><span>Ordenar por</span><div>${SORT_LABELS.map((item) => html`
        <a href="${listUrl(base, view, sort === item.sort ? sort : item.sort, 1, models)}" ${item.sort === sort ? html`aria-current="true"` : ''}>${item.label}</a>`)}</div></nav>
    </details>`;
}

interface ListProps { base: string; view: View; sort: Sort; page: number; pages: number; cars: Listing[]; counts: Record<View, number>; run: Run | null; running: boolean; models: Models; vehicles: Vehicle[]; modelCounts: Record<string, number> }

export function listPage({ base, view, sort, page, pages, cars, counts, run, running, models, vehicles, modelCounts }: ListProps) {
  const failed = run?.summary?.sources.filter((source) => source.status !== 'ok') ?? [];
  const isMain = !TITLES[view];
  const empty = models !== null && !models.length ? 'No hay ningún modelo elegido.'
    : models !== null && !cars.length ? 'No hay coches de los modelos elegidos.'
    : EMPTY[view];
  return html`
    ${isMain && run?.status === 'error' ? banner(base, 'La última búsqueda falló')
      : isMain && failed.length ? banner(base, `Lista incompleta: ${plural(failed.length, 'portal', 'portales')} sin leer`) : ''}
    <header class="top${isMain ? ' top-search' : ''}">
      <h1>${TITLES[view] ?? 'Coches'}</h1>
      <p>${run?.finishedAt ? `Última búsqueda: ${day(run.finishedAt)} a las ${clock(run.finishedAt)}` : ''}</p>
      ${isMain ? searchBox(running, listUrl(base, view, sort, 1, models)) : ''}
    </header>
    ${isMain || counts[view] > 1 ? filters(base, view, sort, counts, models, vehicles, modelCounts) : ''}
    ${cars.length ? html`<div class="cards">${cars.map((car) => card(base, car))}</div>` : html`<p class="empty">${empty}</p>`}
    ${pages > 1 ? html`<nav class="pages" aria-label="Páginas">
      ${page > 1 ? html`<a class="button" rel="prev" href="${listUrl(base, view, sort, page - 1, models)}">Anterior</a>` : html`<span></span>`}
      <span>Página ${page} de ${pages}</span>
      ${page < pages ? html`<a class="button" rel="next" href="${listUrl(base, view, sort, page + 1, models)}">Siguiente</a>` : html`<span></span>`}
    </nav>` : ''}`;
}

function pendingFacts(car: Listing): string[] {
  const { fit, equipment } = car;
  return [
    ...(equipment.sohPercent ? [] : ['Salud de la batería (SoH)']),
    ...(car.priceCashConfirmed ? [] : ['Precio al contado']),
    ...(['asientos_ventilados', 'asientos_calefactables', 'techo_panoramico', 'camara_sensores', 'color', 'zona', 'distancia', 'ano', 'altura', 'largo', 'maletero', 'cola_alta'] as const)
      .filter((key) => fit[key].state === 'por_confirmar').map((key) => LABELS[key]),
  ];
}

const STATES = { si: 'Cumple', no: 'No cumple', por_confirmar: 'Por confirmar' } as const;

export function carPage({ base, car, links, vehicle }: { base: string; car: Listing; links: Link[]; vehicle: Vehicle | undefined }) {
  const photos = car.photos.map(safeUrl).filter((url): url is string => url !== null);
  const pending = pendingFacts(car);
  const places = new Set(links.filter((link) => link.active).map((link) => link.city));
  return html`
    <header class="top top-car"><a class="back" href="${base}" data-back>${icon('atras')}Coches</a>${star(car)}</header>
    <article class="car" data-car="${car.id}">
      ${photos.length ? html`<div class="gallery" tabindex="0" aria-label="Fotos">${photos.map((url, i) => html`<img src="${url}" alt="Foto ${i + 1} de ${car.title}" loading="${i < 2 ? 'eager' : 'lazy'}" referrerpolicy="no-referrer">`)}</div>` : html`<p class="empty">El anuncio no tiene fotos.</p>`}
      <div class="badges badges-inline">${badges(car)}</div>
      <h1>${car.title}</h1>
      ${price(car)}
      ${priceDrop(car) ? html`<p class="financed">Antes ${euros(car.previousPrice!)}. Bajó ${day(car.priceChangedAt!)}.</p>` : ''}
      <p class="facts">${vehicle ? `${vehicle.marca} ${vehicle.modelo} · ` : ''}${car.year ?? (car.fit.ano.state === 'si' ? car.fit.ano.value : 'año por confirmar')} · ${kilometres(car.km)} · ${place(car)}</p>
      ${dated(car)}
      <div class="links">${links.map((link) => {
        const url = safeUrl(link.url);
        return url && link.active ? html`<a class="button button-main" href="${url}" target="_blank" rel="noopener noreferrer">Ver en ${link.portal}${places.size > 1 && link.city ? ` (${link.city})` : ''}${icon('fuera')}</a>`
          : html`<p class="note">${link.portal}: el anuncio ya no está</p>`;
      })}</div>
      ${pending.length ? html`<section class="panel panel-pending"><h2>Falta confirmar</h2><ul>${pending.map((fact) => html`<li>${fact}</li>`)}</ul></section>` : ''}
      <section class="panel"><h2>Encaje</h2><ul class="criteria">
        ${CRITERIA.map((key) => html`<li>${fitIcon(car.fit, key)}<span class="criterion">${LABELS[key]}<small>${car.fit[key].value}${car.fit[key].origin === 'ficha' ? ' · dato de ficha' : ''}</small></span><em class="state-${car.fit[key].state}">${STATES[car.fit[key].state]}</em></li>`)}
      </ul></section>
      ${car.equipment.sohPercent ? html`<p class="facts">Salud de la batería según el anuncio: ${car.equipment.sohPercent} %</p>` : ''}
      <p class="note">${car.publishedEstimated ? 'El anuncio no dice cuándo se publicó. ' : `Visto por primera vez el ${fullDate(car.firstSeenAt)}. `}Visto por última vez el ${fullDate(car.lastSeenAt)}.</p>
    </article>`;
}
