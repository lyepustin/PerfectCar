import { html } from 'hono/html';
import { icon } from './icons.ts';

/** Botón "Buscar ahora" y estado de la búsqueda. `href` es la página que se vuelve a abrir al terminar. */
export const searchBox = (running: boolean, href: string) => html`
  <div class="search" id="search" data-running="${running ? 'true' : 'false'}">
    <button class="button" type="button" id="search-start" ${running ? html`disabled` : ''}>${icon('buscar')}Buscar ahora</button>
    <p class="note" id="search-status" role="status">${running ? 'Buscando ahora. Puede tardar varios minutos.' : ''}</p>
    <a class="button button-main" id="search-reload" href="${href}" hidden>Ver el resultado</a>
  </div>`;
