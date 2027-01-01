# PerfectCar

Buscador diario de SUV eléctricos de segunda mano en Alicante y Murcia, para uso familiar. Cada mañana lee los portales, junta los anuncios repetidos, descarta lo que no encaja y avisa al móvil. La lista y los favoritos son los mismos para toda la familia.

- **Coches**: 20 por página, con precio, fecha, km, distancia a casa, medidas e iconos. Por defecto salen primero los que nadie ha abierto, ni la ficha ni el anuncio, y en cada grupo el más reciente primero. También se pueden ordenar por más reciente, precio, cercanía o más preferencias (más iconos en color). Icono en color: cumple. En gris: no cumple o falta confirmarlo. En Filtrar y ordenar se pueden dejar todos los modelos, ninguno, uno o varios; la lista sale de `config/vehicles.yaml`. Junto a cada modelo se ve cuántos coches de ese modelo hay ahora con el filtro de la lista (Todos, Cumplen, Nuevos o Cerca), aunque no esté elegido. Un modelo sin coches sigue pudiéndose elegir y muestra 0.
- El **título** de un coche abre el anuncio original en otra pestaña. La **foto** y "Ver ficha" abren la ficha.
- **Ficha**: enlaces a todos los anuncios del coche y lo que hay que preguntar al vendedor (batería, asientos, techo, precio al contado).
- **Fecha**: la de publicación si el portal la da ("Publicado el…"). Si no, el día que apareció aquí ("Visto por primera vez el…").
- **Nuevo**, en azul: el coche apareció por primera vez en la última búsqueda terminada, sea la diaria o "Buscar ahora", y nadie ha abierto su ficha ni su anuncio. La marca se quita en todos los móviles al abrir la ficha o al tocar el nombre, y no vuelve. Las que queden se quitan solas cuando termina la siguiente búsqueda. El filtro "Nuevos" enseña solo los marcados.
- **Aviso de la mañana**: cuenta los coches que cumplen y que vio por primera vez esa última búsqueda, aunque ya se hayan abierto. Si no hay ninguno y quedan coches que cumplen sin abrir, dice que hoy no hay nuevos y cuántos faltan por revisar. Si no hay nada de eso, no suena. Al tocarlo se abre la lista.
- **Buscar ahora**, en la lista y en el informe: empieza una búsqueda sin esperar a la de cada mañana. Tarda varios minutos y no revisa las fuentes. Solo puede haber una a la vez.
- **Modelos, Preferencias y Avisos**: enseñan los criterios. Solo se cambian en los ficheros de `config/`.
- **Informe**: qué portales se leyeron, cuáles fallaron y qué fuentes se han añadido. Si falla alguno de los activos, la lista avisa de que ese día está incompleta.

El precio financiado se enseña aparte y nunca cuenta como bueno. La app no contacta con vendedores.

## El enlace secreto

No hay usuarios ni contraseñas. La app se abre solo en `https://<tu-servicio>/f/<código>/`; en cualquier otra dirección sale una página genérica. Los buscadores tienen prohibido indexarla.

- El código vive en la variable `ACCESS_CODE` del servidor. **No lo escribas en este repositorio, que es público**, ni en issues o capturas.
- Quien tenga el enlace puede ver la lista, tocar los favoritos, quitar la marca "Nuevo" al abrir un coche y empezar una búsqueda. Compártelo solo con la familia.
- **Para cambiarlo**: genera otro con `npm run new-code`, ponlo en `ACCESS_CODE` y reinicia. El enlace viejo deja de funcionar y los móviles antiguos dejan de recibir avisos. Los coches y los favoritos se conservan. Hay que volver a instalar la app con el enlace nuevo.

## Instalar en el iPhone

Hace falta iOS 16.4 o posterior.

1. Abre el enlace secreto en Safari.
2. Toca Compartir y luego "Añadir a pantalla de inicio".
3. Abre PerfectCar desde el icono nuevo, no desde Safari.
4. Entra en "Avisos", toca "Activar avisos" y acepta el permiso.
5. Toca "Enviar una prueba" para comprobarlo.

Cada móvil se activa por separado. En Android es igual desde Chrome.

## Cambiar los criterios

Edita el fichero en GitHub y guarda en `main`. Al publicarse, los cambios se aplican también a los coches ya guardados.

| Fichero | Qué contiene |
| --- | --- |
| `config/vehicles.yaml` | Modelos que se buscan, nombres, variantes excluidas, medidas de ficha y créditos de la foto |
| `config/preferences.yaml` | Umbrales, colores, zona, punto de casa y radio, y qué iconos hacen falta para "cumplir" |
| `config/notifications.yaml` | Alarmas: hora, días y el aviso de la mañana |
| `config/sources.yaml` | Portales, y si están activos o pendientes |
| `config/source-candidates.yaml` | Webs que el revisor probará por su cuenta |

`npm run check-config` dice si hay algún error y en qué fichero.

La búsqueda sale 30 minutos antes de la primera alarma. Después, el revisor vuelve a probar los portales inactivos que tienen adaptador, y el informe dice si alguno ya se puede leer: para usarlo hay que ponerlo activo en `config/sources.yaml`. También prueba las webs candidatas. Si una se lee bien, la añade a `sources.yaml` en el disco del servidor y lo cuenta en el informe. Con `npm run review -- --write-config` lo escribe en `config/sources.yaml`.

## Estado de los portales

Comprobado el 29/12/2026 desde un servidor en la nube; puede variar según desde dónde se lea.

| Estado | Portales |
| --- | --- |
| Con coches que entraron en la lista | AutoScout24, Coches.net, Coches.com, Motor.es, OcasionPlus, Flexicar, Mercedes-Benz Certified |
| Se leen, sin coches que entren ese día | Autohero, Crestanevada Alicante y Murcia, Carplus (la añade el revisor) |
| Inactivos, no se buscan | Autocasion, AutoUncle, Milanuncios y Audi (bloquean la lectura automática), HR Motor (su `robots.txt` no lo permite) |

La app se identifica, respeta `robots.txt`, va despacio y no intenta saltarse los bloqueos. Un portal que falla no afecta a los demás.

Coches.net se lee con 25 segundos entre páginas, porque corta si se le piden seguidas. Solo eso tarda unos 8 minutos. Además se consulta su búsqueda oficial, modelo a modelo, para sumar anuncios que el listado no enseña. Un anuncio que ya salió en el listado no se repite. Si esa búsqueda falla, el listado sigue y el informe lo dice; la lista no queda como incompleta solo por eso. El precio de Coches.net cuenta como precio al contado, igual que en el listado.

## Publicar en Render

[`render.yaml`](render.yaml) define un único servicio con un disco de 1 GB. Necesita un plan de pago porque el gratuito no permite disco. Render enseña el precio antes de confirmar.

1. En tu ordenador, genera el código con `npm run new-code` y guárdalo en tu gestor de contraseñas.
2. Crea una cuenta en [render.com](https://render.com), añade un método de pago y conecta GitHub con acceso a este repositorio.
3. Pulsa **New > Blueprint** y elige el repositorio y la rama `main`.
4. Cuando pida `ACCESS_CODE`, pega el código. Es el único secreto necesario.
5. Revisa el precio y pulsa **Deploy Blueprint**.
6. Abre `https://<tu-servicio>.onrender.com/f/<código>/`. La primera búsqueda empieza sola y tarda un par de minutos.

Las claves de los avisos se crean solas en el disco. Si se pierde el disco, se pierden los favoritos y hay que volver a activar los avisos.

## Publicar en tu propio servidor, detrás de nginx

Hace falta Node 24, un dominio con HTTPS (sin él no hay avisos ni instalación en el móvil) y que nginx y la app estén en la misma máquina. El ejemplo la publica en `https://tu-web.es/perfectcar`, junto a otras webs.

1. Descarga el repositorio en `/opt/perfectcar`, ejecuta `npm ci --omit=dev` y crea `/opt/perfectcar/.env`, legible solo para el usuario de la app (`chmod 600 .env`). El código sale de `npm run new-code`:

```bash
ACCESS_CODE=
HOST=127.0.0.1
PORT=3000
DATA_DIR=/opt/perfectcar/data
PUBLIC_URL=https://tu-web.es/perfectcar
SEARCH_PARALLEL=off
```

`HOST` evita que se pueda entrar sin pasar por nginx. La ruta de `PUBLIC_URL` se añade a todos los enlaces. `SEARCH_PARALLEL=off` lee los portales de uno en uno: tarda más, pero gasta menos memoria.

2. Crea `/etc/systemd/system/perfectcar.service`, con tu usuario y la ruta que dé `which node`, y actívalo con `sudo systemctl enable --now perfectcar`:

```ini
[Unit]
Description=PerfectCar
After=network-online.target
Wants=network-online.target

[Service]
User=perfectcar
WorkingDirectory=/opt/perfectcar
EnvironmentFile=/opt/perfectcar/.env
ExecStart=/usr/bin/node app/server.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

3. Añade esto al bloque `server` con HTTPS de tu web y recarga nginx con `sudo nginx -t && sudo systemctl reload nginx`:

```nginx
location /perfectcar/ {
    proxy_pass http://127.0.0.1:3000/;
    proxy_set_header Host $host;
    access_log off;
}
```

La barra final de `proxy_pass` es la que quita `/perfectcar` antes de llegar a la app; sin ella solo sale la página genérica. `access_log off` evita que el código secreto, que va en la dirección, quede escrito en los registros de nginx.

La app se abre en `https://tu-web.es/perfectcar/f/<código>/`. Para actualizarla o aplicar cambios de `config/`: `git pull && npm ci --omit=dev && sudo systemctl restart perfectcar`. Haz copia de seguridad de `DATA_DIR`: ahí están los favoritos y las claves de los avisos.

## Usarla en local

Con Node 24:

```bash
npm ci
cp .env.example .env
npm run new-code     # pega el resultado en ACCESS_CODE, dentro de .env
npm run dev          # http://localhost:3000/f/<código>/
```

| Orden | Qué hace |
| --- | --- |
| `npm run search` | Búsqueda completa ahora |
| `npm run review` | Revisa las fuentes y prueba las candidatas |
| `npm run alarms:test` | Manda un aviso de prueba a los móviles activados |
| `npm test` y `npm run typecheck` | Comprobaciones, sin red |

## Datos de terceros

Las distancias son en línea recta y usan códigos postales y localidades de [GeoNames](https://www.geonames.org/), con licencia [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). `scripts/build-places.ts` genera el fichero, recortado a Alicante y Murcia.

Las fotos de `app/public/modelos/` son de Wikimedia Commons y **no llevan la licencia MIT** del resto del repositorio. Cada una conserva la suya, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) o [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). El autor, la licencia, el enlace a la original y los cambios de cada una están en el campo `foto` de `config/vehicles.yaml`. La página Modelos no los enseña porque la app es de uso privado; si se abre a más gente, hay que volver a ponerlos a la vista.
