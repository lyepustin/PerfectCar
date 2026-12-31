const base = document.body.dataset.base;
const api = (path, method = 'GET', body) => fetch(`${base}api/${path}`, {
  method,
  // Lo que se guarda llega al servidor aunque se cambie de página enseguida.
  keepalive: method === 'PUT',
  headers: body ? { 'content-type': 'application/json' } : undefined,
  body: body ? JSON.stringify(body) : undefined,
}).then((response) => {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
});

const stars = () => document.querySelectorAll('[data-favorite]');
const setStar = (button, on) => button.setAttribute('aria-pressed', String(on));

document.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-favorite]');
  if (!button) return;
  const on = button.getAttribute('aria-pressed') !== 'true';
  setStar(button, on);
  button.disabled = true;
  try {
    await api(`favoritos/${button.dataset.favorite}`, on ? 'PUT' : 'DELETE');
  } catch {
    setStar(button, !on);
    alert('No se ha podido guardar el favorito. Comprueba la conexión.');
  } finally {
    button.disabled = false;
  }
});

// Otra persona de la familia puede haber cambiado los favoritos mientras la app estaba en segundo plano.
async function refreshStars() {
  if (!stars().length) return;
  try {
    const ids = new Set(await (await api('favoritos')).json());
    for (const button of stars()) setStar(button, ids.has(Number(button.dataset.favorite)));
  } catch { /* sin conexión se queda lo que había */ }
}

// Coches abiertos (su ficha o su anuncio) que el servidor aún no ha confirmado. Si falla la conexión o se vuelve atrás muy deprisa, la lista los manda otra vez.
const OPENED = 'perfectcar-abiertos';
const unsent = () => JSON.parse(localStorage.getItem(OPENED) ?? '[]');
const setUnsent = (ids) => localStorage.setItem(OPENED, JSON.stringify(ids));
const addUnsent = (id) => setUnsent([...new Set([...unsent(), id])]);

async function sendOpened() {
  for (const id of unsent()) {
    try {
      await api(`abiertos/${id}`, 'PUT');
      setUnsent(unsent().filter((other) => other !== id));
    } catch { /* se queda para la próxima vez */ }
  }
}

const car = document.querySelector('[data-car]')?.dataset.car;
if (car) {
  // Una página que el navegador carga por adelantado o para una vista previa está oculta: no cuenta como abierta.
  const open = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', open);
    addUnsent(car);
    sendOpened();
  };
  document.addEventListener('visibilitychange', open);
  open();
}

/** Quita la marca "Nuevo" de lo que ya se ha abierto, aquí o en otro móvil, y pone al día el número del filtro. */
async function refreshNew() {
  const count = document.querySelector('[data-count="nuevos"]');
  const marked = document.querySelectorAll('[data-new]');
  if (!count && !marked.length) return;
  await sendOpened();
  try {
    const ids = new Set(await (await api(`nuevos${location.search}`)).json());
    const seen = [...marked].filter((card) => !ids.has(Number(card.dataset.new)));
    // Con el filtro "Nuevos" puesto, esos coches ya no salen.
    if (seen.length && count?.closest('[aria-current]')) { location.reload(); return; }
    for (const card of seen) {
      card.classList.remove('card-new');
      card.removeAttribute('data-new');
      card.querySelector('.badge-new')?.remove();
    }
    if (count) count.textContent = ids.size;
  } catch { /* sin conexión se queda lo que había */ }
}
if (unsent().length) refreshNew();

// El nombre abre el anuncio en otra pestaña, así que la lista sigue aquí y se pone al día al momento.
document.addEventListener('click', (event) => {
  const link = event.target.closest('[data-opens]');
  if (!link) return;
  addUnsent(link.dataset.opens);
  sendOpened().then(refreshNew);
});

const refresh = () => { refreshStars(); refreshNew(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
window.addEventListener('pageshow', (event) => { if (event.persisted) refresh(); });

// Si una foto ya no existe, queda el texto "Sin foto" que hay debajo.
document.addEventListener('error', (event) => { if (event.target.tagName === 'IMG') event.target.remove(); }, true);

document.querySelector('[data-back]')?.addEventListener('click', (event) => {
  // Sin "referrer", el historial es la única pista de que se viene de la lista.
  if (history.length > 1 && sessionStorage.getItem('list')) { event.preventDefault(); history.back(); }
});
if (document.querySelector('.cards')) sessionStorage.setItem('list', '1');

const search = document.getElementById('search');
if (search) setUpSearch();

function setUpSearch() {
  const start = document.getElementById('search-start');
  const status = document.getElementById('search-status');
  const reload = document.getElementById('search-reload');
  let timer;

  function watch(text) {
    status.textContent = text;
    start.disabled = true;
    reload.hidden = true;
    clearTimeout(timer);
    timer = setTimeout(check, 5000);
  }

  async function check() {
    // En segundo plano no se pregunta: al volver a la app se mira de nuevo.
    if (document.visibilityState !== 'visible') return;
    clearTimeout(timer);
    try {
      const run = await (await api('busqueda')).json();
      if (run.running) { timer = setTimeout(check, 5000); return; }
      search.dataset.running = 'false';
      start.disabled = false;
      reload.hidden = false;
      const found = run.newListings === 1 ? '1 coche nuevo' : run.newListings ? `${run.newListings} coches nuevos` : 'sin coches nuevos';
      status.textContent = run.status === 'error' ? 'La búsqueda ha fallado.' : `Búsqueda terminada: ${found}.`;
    } catch { timer = setTimeout(check, 15000); }
  }

  start.addEventListener('click', async () => {
    start.disabled = true;
    try {
      const { result } = await (await api('busqueda', 'POST')).json();
      if (result === 'revisando') {
        status.textContent = 'Ahora se están revisando las fuentes. Prueba dentro de unos minutos.';
        start.disabled = false;
        return;
      }
      search.dataset.running = 'true';
      watch(result === 'iniciada' ? 'Buscando ahora. Puede tardar varios minutos.' : 'Ya hay una búsqueda en marcha. Puede tardar varios minutos.');
    } catch {
      status.textContent = 'No se ha podido empezar. Comprueba la conexión.';
      start.disabled = false;
    }
  });
  document.addEventListener('visibilitychange', () => { if (search.dataset.running === 'true') check(); });
  if (search.dataset.running === 'true') watch(status.textContent);
}

const worker = 'serviceWorker' in navigator ? navigator.serviceWorker.register(`${base}sw.js`, { scope: base }).then(() => navigator.serviceWorker.ready) : null;
worker?.catch(() => {});

function decodeKey(key) {
  const text = atob(key.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (key.length % 4)) % 4));
  return Uint8Array.from(text, (char) => char.charCodeAt(0));
}

const panel = document.getElementById('push');
if (panel) setUpPush(panel);

async function setUpPush() {
  const find = (id) => document.getElementById(`push-${id}`);
  const say = (text) => { find('status').textContent = text; };
  const show = (...visible) => { for (const id of ['install', 'on', 'test', 'off']) find(id).hidden = !visible.includes(id); };
  const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  if (isApple && !installed) {
    say('En iPhone los avisos solo llegan si la app está en la pantalla de inicio:');
    show('install');
    return;
  }
  if (!worker || !('PushManager' in window)) { say('Este navegador no admite avisos.'); return; }

  const { pushManager } = await worker;
  const key = decodeKey(panel.dataset.key);

  async function render() {
    const subscription = await pushManager.getSubscription();
    if (Notification.permission === 'denied') {
      say('Los avisos están bloqueados. Actívalos en los ajustes del móvil.');
      show();
    } else if (subscription) {
      say('Los avisos están activados.');
      show('test', 'off');
    } else {
      say('Los avisos no están activados.');
      show('on');
    }
    return subscription;
  }

  async function subscribe() {
    const subscription = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await api('suscripcion', 'POST', subscription.toJSON());
  }

  const action = (id, work) => find(id).addEventListener('click', async () => {
    find(id).disabled = true;
    try { await work(); } catch { say('No se ha podido completar. Inténtalo otra vez.'); } finally { find(id).disabled = false; }
  });

  action('on', async () => {
    if (await Notification.requestPermission() === 'granted') await subscribe();
    await render();
  });
  action('off', async () => {
    const subscription = await pushManager.getSubscription();
    if (subscription) {
      await api('suscripcion', 'DELETE', { endpoint: subscription.endpoint });
      await subscription.unsubscribe();
    }
    await render();
  });
  action('test', async () => {
    const { endpoint } = await pushManager.getSubscription();
    const { sent } = await (await api('suscripcion/prueba', 'POST', { endpoint })).json();
    say(sent ? 'Prueba enviada. Tiene que llegar en unos segundos.' : 'La prueba no ha salido. Desactiva y vuelve a activar los avisos.');
  });

  const current = await render();
  if (!current) return;
  const used = current.options.applicationServerKey && new Uint8Array(current.options.applicationServerKey);
  const sameKey = !used || (used.length === key.length && used.every((byte, i) => byte === key[i]));
  // Repetir el alta cura una suscripción que el servidor haya perdido o que use claves viejas.
  try {
    if (sameKey) await api('suscripcion', 'POST', current.toJSON());
    else { await current.unsubscribe(); await subscribe(); }
  } catch { await render(); }
}
