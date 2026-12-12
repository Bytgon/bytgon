# Redes sociales en Bytgon · «Redes 2» (v211 · v212 · v213)

Conectar tus redes y publicar en ellas desde el panel, desde el agente o desde el planificador.
Estado de cada red contrastado con su documentación oficial el **18 de noviembre de 2026**; la vía «Con Composio» (v212), con la de Composio el **19 de noviembre de 2026**; YouTube «Con tu proyecto de Google» (v213), con la de Google ese mismo día.

## Qué hace

- **11 redes**, ordenadas por lo que cuesta conectarlas:
  - *En un minuto, sin crear ninguna app:* **Telegram** (bot + canal), **Discord** (webhook), **Bluesky** (contraseña de aplicación), **Mastodon** (token).
  - *Con un clic, por Composio (v212):* **Facebook** (páginas) e **Instagram** — probado con cuentas reales el 19-nov-2026 —, y **YouTube** (con el cupo de subidas compartido: ver abajo).
  - *Con tu propio proyecto de Google, sin dominio ni dirección de retorno (v213, lo recomendado para YouTube):* **YouTube**.
  - *Con tu propia app de desarrollador, con guía paso a paso:* **Threads**, **TikTok** (o por Composio, si tu Composio lo ofrece: v213), **LinkedIn**, **X**.
- **Varias vías por red** cuando existen. Instagram: pegar el token que genera el panel de Meta (lo más rápido), ventana de Instagram, o por tu página de Facebook (la de antes). LinkedIn: ventana o pegar el token de su generador.
- **Un solo botón «Conectar»**: guarda lo que hayas escrito y abre la autorización. Ya no hay que «guardar» antes.
- **«Publicar ahora»** en el panel: un texto, un archivo si quieres (de tu dispositivo, del proyecto o una dirección https), las redes marcadas, y el enlace de cada publicación al terminar. Y, sin conectar nada, botones para **abrirlo ya escrito** en X, Threads, LinkedIn, Bluesky, Telegram o WhatsApp, y «Compartir» en el móvil.
- **El agente** puede ver qué hay conectado (`social_networks`) y publicar en el momento (`social_post`); antes solo podía programar.
- **El planificador** (Task Lab) programa publicaciones en cualquiera de las 11 redes y admite un archivo del proyecto como medio.

## Conectar con Composio (v212)

Crear una app de desarrollador en Google o en Meta es lo que más cuesta de todo esto. Composio tiene esas apps **ya aprobadas**: el usuario solo autoriza en una ventana. En YouTube, Facebook e Instagram la vía «Con Composio» es la primera pestaña; la vía con app propia sigue al lado.

**Qué hace falta:** una cuenta de Composio (gratis, sin tarjeta) y su **clave de API del proyecto** (empieza por `ak_`; está en `dashboard.composio.dev` → Settings → Project Settings → API Keys). Se pega **una vez**, en la propia pantalla, y vale para las tres redes. Quien ya tenía Composio puesto en *Conectores* no tiene que pegar nada: se usa esa misma clave.

**Cómo funciona.** Bytgon pide a Composio un enlace de conexión, lo abre en una ventana (en castellano) y, al volver, guarda solo **el identificador de la conexión**. Los permisos de la red los guarda Composio; Bytgon nunca ve un token. Para publicar:

| Red | Cómo sale |
|---|---|
| YouTube | Composio abre la sesión de subida y **el archivo va directo de tu equipo a YouTube**, sin tope de tamaño. La herramienta de subida de Composio queda solo de reserva, y comprobando después que el vídeo sigue ahí (tiene un fallo descrito en su repositorio: decía «subido» y YouTube lo descartaba). |
| Facebook | Con las herramientas de Composio (él pide el permiso de la página). Si alguna manda el token equivocado —también descrito en su repositorio—, Bytgon pide a Facebook el de la página y publica directamente; ese token no se guarda. |
| Instagram | Con las herramientas de Composio. **Publica también archivos de tu equipo aunque la instalación no sea accesible desde internet** (Composio los deja un momento en una dirección temporal). La cuenta tiene que ser profesional. |

El archivo: si la instalación tiene dirección pública, Facebook e Instagram lo descargan de ella; si no (o si no lo consiguen), viaja por el almacén de Composio, que lo borra a las 24 horas.

**TikTok por Composio (v213): manda lo que conteste TU Composio.** El conector «Tiktok» existe en Composio (nueve herramientas: publicar vídeo, subir vídeo, publicar foto…), pero su documentación dice que para él Composio **no pone su propia app** («Composio-managed OAuth available? No»: pide el Client key y el Client secret de la app de TikTok del usuario); el que sí se conecta con un clic es «TikTok Ads», que es para anuncios. Como eso puede cambiar —o ser distinto en una cuenta—, Bytgon no lo da por sabido: la pestaña «Con Composio» de TikTok **se lo pregunta en vivo** al Composio del usuario (`GET /toolkits/tiktok`) y enseña la respuesta; si Composio da el enlace, se conecta con un clic como las demás; si no, enseña lo que ha contestado. Publicar: Bytgon lo intenta directo y, si TikTok contesta que la app que hay detrás no está auditada, deja el vídeo en la bandeja como borrador y lo dice. X y Threads no tienen vía de Composio.

**No es ilimitado**, pero el plan gratuito de Composio da de sobra para una persona (su página de precios, 19-nov-2026): 20.000 llamadas al mes en apps suyas, 10.000 ejecuciones directas y 1.000 por el proxy. Bytgon gasta una del proxy por vídeo de YouTube y una por publicación de Instagram; Facebook, ninguna; TikTok, de tres a ocho.

**YouTube por Composio: el cupo de subidas es compartido.** YouTube da un cupo de subidas al día **por proyecto de Google** (100 por defecto), no por usuario. Por esta vía el proyecto es el de Composio, y su cupo —no se sabe si Google se lo ha ampliado— se reparte entre **todos** sus usuarios: si se agota, YouTube rechaza la subida (`quotaExceeded`) hasta la medianoche del Pacífico (8:00 UTC), **aunque sea la primera subida de ese usuario**. Hay un segundo rechazo que no hay que confundir con ese: `uploadLimitExceeded`, el límite diario **del canal**, que pone YouTube y que ninguna app salta (la guía de Composio dice lo mismo: esperar 24 horas). En una prueba real (19-nov-2026) YouTube rechazó la primera subida; la v212 daba el mismo texto para los dos casos, así que no se sabe cuál fue. Desde la v213 cada uno tiene su mensaje y su código (`shared_quota`, `channel_limit`), con la razón literal de YouTube; la pantalla avisa antes y ofrece la salida, y el agente sabe que no tiene que quedarse esperando. Contra el cupo compartido, la salida es «Con tu proyecto de Google».

**Qué pasa por Composio:** el texto de lo que publicas en Facebook e Instagram, el archivo cuando viaja por su almacén, y los datos del vídeo de YouTube (el vídeo en sí, no). Quien no quiera intermediarios tiene la vía con app propia.

**Desconectar** olvida la conexión en Bytgon; la autorización sigue en la cuenta de Composio del usuario hasta que la quite allí. Por eso volver a conectar es un clic y sin ventana; para otra cuenta, «Conectar otra cuenta».

## YouTube con tu proyecto de Google (v213)

La vía recomendada para YouTube, y la primera pestaña. Cada usuario usa **su propio proyecto de Google**, así que las 100 subidas al día son solo suyas, y **no hay que configurar ningún dominio ni ninguna dirección de retorno**, que es donde se atascaba la vía de siempre.

El cliente que se crea en Google es de tipo **«App de escritorio»** (lo ofrece el alta rápida en modo Personal) o **«TVs y dispositivos de entrada limitada»** (modo clásico). Bytgon reconoce cuál es por la respuesta de Google:

| Cliente | Qué pasa al pulsar Conectar |
|---|---|
| TVs y dispositivos | Google da un **código**; la pantalla lo enseña, se escribe en `google.com/device`, y Bytgon se entera solo. |
| App de escritorio, Bytgon en un servidor | Se abre Google; al aceptar, el navegador va a `http://127.0.0.1:53682/?…`, **una página que no carga**. Se copia esa dirección y se pega en la casilla que aparece. Es el mismo método que usan las herramientas de línea de órdenes en servidores. |
| App de escritorio, Bytgon en este mismo equipo | Google vuelve solo a la instalación. Si no volviera, «Conectar pegando la dirección». |

Los errores que Google enseña en vez de pedir permiso (`redirect_uri_mismatch`, `invalid_client`, `access_denied`, `client_user_mismatch`, `org_internal`, «Google no ha verificado esta aplicación») están explicados uno a uno en la pantalla, con lo que hay que hacer.

La vía de antes sigue como tercera pestaña («Con dirección de retorno», cliente «Aplicación web»). Para ella, la pantalla enseña ya el **dominio autorizado** que pide Google, listo para copiar: es el dominio principal, sin subdominio (para `https://b.ejemplo.com` es `ejemplo.com`), mientras que la dirección de retorno sí lleva el subdominio y la ruta.

En modo clásico y con el proyecto en «Pruebas», Google caduca la conexión cada 7 días: hay que pulsar «Publicar la app» (la guía lo dice).

## Dónde está cada cosa

| Pieza | Archivo |
|---|---|
| Catálogo de redes, vías y guías (lo que lee el usuario) | `lib/rs-networks.js` |
| Conectar: ventana, datos pegados, renovación de tokens | `lib/rs-oauth.js` |
| Publicar en cada red (y por Composio) | `lib/rs-publish.js` |
| Composio: la clave, el enlace de conexión, el proxy, las herramientas y la subida de archivos | `lib/rs-composio.js` |
| Credenciales y cuentas (privado) | `lib/rs-store.js` → `data/social/accounts.local.json` |
| Utilidades: leer el cuerpo de la petición, quién llama, medios | `lib/rs-core.js` |
| Rutas | `lib/rs-api.js`, `api/social.js` y las de siempre (`api/social-*.js`) |
| Herramientas del agente | `lib/rs-agent.js` (+ `api/admin-ai.js` por parche) |
| Pantalla del panel | `assets/social-connect.js` |

### Rutas

- `GET /api/social` — estado para el panel (sesión del dueño). `GET /api/social?go=<pase>` — la ventana de autorización.
- `POST /api/social { action }` — `begin`, `connect`, `save_app`, `forget_app`, `disconnect`, `select`, `check`, `publish`, `post` (varias redes); por Composio, `broker_key`, `broker_forget`, `broker_poll` y (v213) `broker_info` (qué ofrece el Composio del usuario para esa red); para YouTube con proyecto propio (v213), `device_poll` (¿ya escribió el código?) y `paste_return` (la dirección que se pega).
- `GET /api/social-oauth-callback` — el retorno de la red. **Es la misma dirección de siempre**: quien ya la registró en su app no tiene que cambiar nada.
- `POST /api/social-publish` — la que usa el planificador (con su secreto interno) y cualquier integración anterior. Acepta `network` o `networks: […]`.
- `/api/social-config`, `/api/social-keys`, `/api/social-disconnect`, `/api/social-oauth-start` siguen existiendo sobre la misma lógica.

Todo exige la **sesión del dueño**, salvo `social-config` (solo dice «conectada sí/no») y el retorno de la red. Publicar admite además el secreto interno del servidor (planificador y agente).

### Datos

- `data/social/accounts.local.json` (permisos 600, carpeta 700, con su `.gitignore`): apps, cuentas, autorizaciones en curso y un diario corto de publicaciones. **No se copia, no va a git ni a las actualizaciones. No borrar.**
- `assets/generated/social/`: los archivos que se eligen en «Publicar ahora» y las imágenes convertidas a JPEG para Instagram. Fuera de git. No se borran solos.
- Lo que una instalación anterior tuviera en variables de entorno (`YOUTUBE_CLIENT_ID`, `FACEBOOK_PAGE_ACCESS_TOKEN`…) se sigue leyendo.

## Lo que hay que saber de cada red (nov-2026)

| Red | Qué publica | Aviso |
|---|---|---|
| Telegram | texto, foto, vídeo | Fotos hasta 10 MB y vídeos hasta 50 MB. El bot tiene que ser administrador del canal. |
| Discord | texto, archivos | 20 MB por archivo; lo que no cabe se publica como enlace. |
| Bluesky | texto, imagen, vídeo | 300 caracteres; las imágenes se reducen solas a 1 MB. |
| Mastodon | texto, imagen, vídeo | Los límites los pone tu servidor. |
| YouTube | vídeo | **Con tu proyecto de Google (v213): sin dominio ni dirección de retorno, y 100 subidas al día solo tuyas.** Con Composio: un clic, pero el cupo es el de su app, compartido entre todos sus usuarios (puede estar agotado en tu primera subida). Con cliente «Aplicación web» hay que autorizar el dominio principal (Branding → Dominios autorizados) antes de pegar la dirección de retorno. Publica en público (YouTube quitó el bloqueo el 2-nov-2026). |
| Facebook | texto, foto, vídeo, enlace | Solo páginas. **Con Composio: un clic.** Con app propia «en desarrollo» lo publicado solo lo ves tú: hay que pasarla a «Activa». |
| Instagram | imagen, vídeo (Reel), historia | **Con Composio: un clic, y sin necesidad de dirección pública.** Con app propia necesita que el archivo esté en una dirección https pública. Solo JPEG (se convierte solo). Por la vía «página de Facebook» el vídeo sí se sube desde el equipo. |
| Threads | texto, imagen, vídeo | Imagen y vídeo por dirección pública; el texto no la necesita. |
| TikTok | vídeo | **Con app propia va a tu bandeja de TikTok como borrador** y lo publicas desde la app (el texto no viaja con el borrador: «Publicar ahora» deja copiarlo). Lo directo en público exige que TikTok audite la app, y no audita herramientas de uso personal. Por Composio (v213): solo si tu Composio ofrece TikTok con su propia app; la pantalla se lo pregunta y lo dice. |
| LinkedIn | texto, imagen, vídeo, enlace | Tu perfil. La conexión caduca a los 60 días y hay que repetirla. |
| X | texto, imagen, vídeo | **De pago por uso**: 0,015 $ por publicación y 0,20 $ si lleva un enlace, a cargo de tu cuenta de desarrollador. El botón «abrirlo ya escrito» no cuesta nada. |

## Cuánto se puede publicar (lo que dice cada red, nov-2026)

| Red | Tope | De quién es el tope |
|---|---|---|
| Instagram | 100 publicaciones cada 24 h | de la cuenta de Instagram (da igual la vía) |
| Facebook | 30 Reels cada 24 h por página; el resto, sin tope práctico | de la página |
| YouTube | 100 subidas al día por defecto | **del proyecto de Google**: con el tuyo, tuyas; por Composio, las de su proyecto, compartidas con todos sus usuarios. Aparte, YouTube limita las subidas diarias de cada canal (no publica la cifra; es más baja en canales nuevos) y eso no depende de la app |
| TikTok | unas 15 publicaciones al día por cuenta, con app auditada; con app sin auditar, borradores (5 pendientes cada 24 h) | de la cuenta y de la app |
| Composio (plan gratuito) | 20.000 llamadas al mes; 1.000 por el proxy | de la cuenta de Composio de cada usuario |

Para una persona, Facebook e Instagram por Composio no tienen un tope que se note. YouTube por Composio **sí**: no depende de lo que publique ese usuario.

## Probar

```bash
cd /opt/bytgon
bash scripts/pv-aislado.sh node scripts/rs-test.mjs            # piezas + servidor real + Chrome
bash scripts/pv-aislado.sh node scripts/rs-test.mjs --solo=A    # A piezas · B servidor · C Chrome
bash scripts/pv-aislado.sh node scripts/rs-composio-test.mjs    # v212 · la vía «Con Composio» (mismas tres partes)
node scripts/rs-live-probe.mjs                                  # servicios REALES, sin credenciales ni coste
```

En los bancos nada sale de la máquina: todas las redes —y Composio— las hace un simulador (`scripts/rs-sim.mjs`) escrito con su documentación, y cualquier otra salida a internet se bloquea. `scripts/rs-stale-test.mjs` («instalado sin reiniciar») solo tiene sentido antes de instalar o con `RS_STALE_FROM=<carpeta con la versión anterior>`. El simulador hace también de Google para los tres tipos de cliente (web, escritorio y TV).

La sonda (`rs-live-probe.mjs`) sí sale a internet, con datos inventados: comprueba que cada dirección que usa el código existe hoy, que Meta atiende con la versión esperada y —para Composio— que su especificación publicada tiene los campos que el código manda y lee, y que sus herramientas siguen llamándose igual.

**Lo que los bancos no pueden decir:** que una red real acepte la publicación. No hay cuentas de prueba. Con cuentas reales, a 19-nov-2026: Facebook e Instagram por Composio conectan y publican; YouTube por Composio conecta, y la subida depende del cupo compartido; TikTok con app propia deja el vídeo en la bandeja. **Sin probar con cuenta real:** YouTube «Con tu proyecto de Google» (las direcciones de Google que usa sí se han sondeado en vivo) y TikTok por Composio.

## Archivos que se regeneran con un parche (nunca a mano)

| Archivo | Parche | Orden |
|---|---|---|
| `admin.html` | `scripts/rs-patch-panel.py` | el último: ag → pv → ml → **rs** |
| `api/admin-ai.js` | `scripts/rs-patch-admin-ai.py` | el último: ag → mm → pv → vs3 → **rs** |
| `lib/tl-model.js`, `assets/tasklab/dialogs.js`, `assets/tasklab/app.js`, `task-lab.html` | `scripts/rs-patch-tasklab.py` | — |

Los tres son idempotentes y tienen `--check`.

## Ajustes por entorno

- `BYTGON_PUBLIC_URL` — la dirección pública de la instalación, si el panel no se abre por ella.
- `RS_GRAPH_VERSION` — versión de la Graph API de Meta (por defecto `v27.0`).
- `RS_LINKEDIN_VERSION` — versión de la API de LinkedIn (por defecto, la de hace dos meses).
- `RS_KEEPALIVE=0` — apaga el reloj que alarga los tokens de 60 días de Instagram y Threads.
- `COMPOSIO_API_KEY` (o `COMPOSIO_PROJECT_API_KEY`) — la clave de Composio, si se prefiere dejarla en el entorno en vez de pegarla en la pantalla; `COMPOSIO_USER_ID`, el «usuario» de Composio al que se cuelgan las conexiones (por defecto, el del conector de Conectores o `default`).
