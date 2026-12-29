import { html } from 'hono/html';
import { icon, sprite } from './icons.ts';

export type Html = ReturnType<typeof html>;
export type Tab = 'coches' | 'favoritos' | 'modelos' | 'preferencias' | 'avisos';

const TABS: { id: Tab; label: string; path: string; icon: string }[] = [
  { id: 'coches', label: 'Coches', path: '', icon: 'coches' },
  { id: 'favoritos', label: 'Favoritos', path: 'favoritos', icon: 'estrella' },
  { id: 'modelos', label: 'Modelos', path: 'modelos', icon: 'modelos' },
  { id: 'preferencias', label: 'Preferencias', path: 'preferencias', icon: 'preferencias' },
  { id: 'avisos', label: 'Avisos', path: 'avisos', icon: 'avisos' },
];

export const layout = ({ base, title, tab, body }: { base: string; title: string; tab: Tab | null; body: Html }) => html`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex, nofollow">
  <meta name="referrer" content="no-referrer">
  <meta name="theme-color" content="#eef2f5">
  <meta name="mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="PerfectCar">
  <title>${title} · PerfectCar</title>
  <link rel="manifest" href="${base}manifest.webmanifest">
  <link rel="apple-touch-icon" href="${base}icono-180.png">
  <link rel="icon" type="image/png" href="${base}icono-192.png">
  <link rel="stylesheet" href="${base}estilo.css">
  <script src="${base}app.js" defer></script>
</head>
<body data-base="${base}">
  ${sprite}
  <main>${body}</main>
  <nav class="tabs" aria-label="Secciones">
    ${TABS.map((item) => html`<a href="${base}${item.path}" ${item.id === tab ? html`aria-current="page"` : ''}>${icon(item.icon)}<span>${item.label}</span></a>`)}
  </nav>
</body>
</html>`;

export const genericPage = html`<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>Página privada</title>
</head>
<body><p>Esta es una página privada.</p></body>
</html>`;
