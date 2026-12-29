import { html } from 'hono/html';
import { CRITERIA, type Vehicle } from '../../lib/config.ts';
import { PAGE_SIZE, type Link, type Listing, type Run, type View } from '../data.ts';
import { clock, day, euros, kilometres, plural, safeUrl } from './format.ts';
import { fitIcon, icon, LABELS } from './icons.ts';

const star = (car: Listing) => html`<button class="star" type="button" data-favorite="${car.id}" aria-pressed="${car.isFavorite ? 'true' : 'false'}" aria-label="Favorito: ${car.title}">${icon('estrella')}</button>`;
const place = (car: Listing) => [...new Set([car.city, car.province].filter(Boolean))].join(', ') || 'ubicación por confirmar';
const distance = (car: Listing) => (car.fit.distancia.state === 'por_confirmar' ? 'distancia por confirmar' : `a ${car.fit.distancia.value} de casa`);
const priceDrop = (car: Listing) => (car.previousPrice && car.priceCash && car.priceCash < car.previousPrice ? car.previousPrice - car.priceCash : 0);

const badges = (car: Listing) => html`
  ${car.active ? '' : html`<span class="badge badge-gone">Ya no está publicado</span>`}
  ${car.isNew ? html`<span class="badge badge-new">Nuevo</span>` : ''}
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

const card = (base: string, car: Listing) => html`
  <article class="card${car.active ? '' : ' card-gone'}">
    <a class="photo" href="${base}coche/${car.id}" tabindex="-1" aria-hidden="true">
      ${safeUrl(car.photo) ? html`<img src="${safeUrl(car.photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
      <span class="no-photo">Sin foto</span>
    </a>
    <div class="badges">${badges(car)}</div>
    ${star(car)}
    <div class="info">
      <h2><a href="${base}coche/${car.id}">${car.title}</a></h2>
      ${price(car)}
      <p class="facts">${car.year ?? (car.fit.ano.state === 'si' ? car.fit.ano.value : 'año por confirmar')} · ${kilometres(car.km)} · ${place(car)}</p>
      <p class="facts">${distance(car)[0]!.toUpperCase()}${distance(car).slice(1)}</p>
      ${measures(car)}
      <div class="fits">${CRITERIA.map((criterion) => fitIcon(car.fit, criterion))}</div>
      <p class="note">${car.publishedEstimated ? 'Visto por primera vez' : 'Publicado'} ${day(car.publishedAt)}</p>
    </div>
  </article>`;

const CHIPS: { view: View; label: string }[] = [
  { view: 'todos', label: 'Todos' }, { view: 'cumplen', label: 'Cumplen' }, { view: 'nuevos', label: 'Nuevos' }, { view: 'cerca', label: 'Cerca' },
];

const EMPTY: Record<View, string> = {
  todos: 'Aún no hay coches. La primera búsqueda tarda unos minutos.',
  cumplen: 'Ahora mismo ningún coche cumple todas las condiciones.',
  nuevos: 'En la última búsqueda no apareció ningún coche nuevo.',
  cerca: 'Ahora mismo no hay coches cerca de casa.',
  favoritos: 'Aún no hay favoritos. Toca la estrella de un coche para guardarlo aquí. Los veis todos.',
  retirados: 'Todavía no se ha retirado ningún anuncio.',
};
const TITLES: Partial<Record<View, string>> = { favoritos: 'Favoritos', retirados: 'Anuncios retirados' };

interface ListProps { base: string; view: View; page: number; cars: Listing[]; counts: Record<View, number>; run: Run | null; running: boolean }

export function listPage({ base, view, page, cars, counts, run, running }: ListProps) {
  const failed = run?.summary?.sources.filter((source) => source.status !== 'ok') ?? [];
  const isMain = !TITLES[view];
  const more = page * PAGE_SIZE < counts[view];
  const path = view === 'favoritos' ? 'favoritos?' : `?ver=${view}&`;
  return html`
    <header class="top">
      <h1>${TITLES[view] ?? 'Coches'}</h1>
      <p>${running ? 'Buscando ahora…' : run?.finishedAt ? `Última búsqueda: ${day(run.finishedAt)} a las ${clock(run.finishedAt)}` : ''}</p>
    </header>
    ${isMain ? html`<nav class="chips" aria-label="Filtros">${CHIPS.map((chip) => html`
      <a href="${base}${chip.view === 'todos' ? '' : `?ver=${chip.view}`}" ${chip.view === view ? html`aria-current="true"` : ''}>${chip.label} <b>${counts[chip.view]}</b></a>`)}</nav>` : ''}
    ${isMain && run?.status === 'error' ? html`<a class="notice" href="${base}informe">La última búsqueda falló. Ver informe</a>`
      : isMain && failed.length ? html`<a class="notice" href="${base}informe">Lista incompleta: ${plural(failed.length, 'portal no se pudo leer entero', 'portales no se pudieron leer enteros')}. Ver informe</a>` : ''}
    ${cars.length ? html`<div class="cards">${cars.map((car) => card(base, car))}</div>` : html`<p class="empty">${EMPTY[view]}</p>`}
    ${page > 1 || more ? html`<nav class="pages" aria-label="Páginas">
      ${page > 1 ? html`<a class="button" href="${base}${path}p=${page - 1}">Más recientes</a>` : ''}
      ${more ? html`<a class="button" href="${base}${path}p=${page + 1}">Más antiguos</a>` : ''}
    </nav>` : ''}`;
}

function pendingFacts(car: Listing): string[] {
  const { fit, equipment } = car;
  return [
    ...(equipment.sohPercent ? [] : ['Salud de la batería (SoH)']),
    ...(fit.acc.state === 'si' ? [] : ['ACC (control de crucero adaptativo)']),
    ...(fit.bomba_calor.state === 'si' ? [] : ['Bomba de calor']),
    ...(car.priceCashConfirmed ? [] : ['Precio al contado']),
    ...(['camara_sensores', 'color', 'zona', 'distancia', 'ano', 'altura', 'largo', 'maletero', 'cola_alta'] as const)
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
    <article class="car">
      ${photos.length ? html`<div class="gallery" tabindex="0" aria-label="Fotos">${photos.map((url, i) => html`<img src="${url}" alt="Foto ${i + 1} de ${car.title}" loading="${i < 2 ? 'eager' : 'lazy'}" referrerpolicy="no-referrer">`)}</div>` : html`<p class="empty">El anuncio no tiene fotos.</p>`}
      <div class="badges badges-inline">${badges(car)}</div>
      <h1>${car.title}</h1>
      ${price(car)}
      ${priceDrop(car) ? html`<p class="financed">Antes ${euros(car.previousPrice!)}. Bajó ${day(car.priceChangedAt!)}.</p>` : ''}
      <p class="facts">${vehicle ? `${vehicle.marca} ${vehicle.modelo} · ` : ''}${car.year ?? (car.fit.ano.state === 'si' ? car.fit.ano.value : 'año por confirmar')} · ${kilometres(car.km)} · ${place(car)}</p>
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
      <p class="note">${car.publishedEstimated ? 'El portal no dice cuándo se publicó' : `Publicado ${day(car.publishedAt)}`}. Visto por primera vez ${day(car.firstSeenAt)} y por última vez ${day(car.lastSeenAt)}.</p>
    </article>`;
}
