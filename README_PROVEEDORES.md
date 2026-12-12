# Bytgon Nexus — Proveedores (v207 «Proveedores 2» + v209 «Proveedores 3»)

La ventana **Proveedores & LLMs** del panel es ahora una suite propia (`/nexus.html`, con la misma piel que Task Lab y Memoria) y,
sobre todo, permite **usar lo que ya pagas**: tu plan de ChatGPT conectado con tu cuenta, sin gastar saldo de API.

- [Lo nuevo de la v209 (Proveedores 3)](#lo-nuevo-de-la-v209-proveedores-3)
- [Qué puedes hacer](#qué-puedes-hacer)
- [Tu plan de ChatGPT en tu Bytgon](#tu-plan-de-chatgpt-en-tu-bytgon)
- [Qué se puede conectar con lo que ya pagas (y qué no)](#qué-se-puede-conectar-con-lo-que-ya-pagas-y-qué-no)
- [Las vistas](#las-vistas)
- [Respaldo entre proveedores](#respaldo-entre-proveedores)
- [Lo que se ha corregido](#lo-que-se-ha-corregido)
- [Dónde vive cada cosa](#dónde-vive-cada-cosa)
- [Seguridad](#seguridad)
- [Bancos de prueba](#bancos-de-prueba)
- [Lo que no está probado con cuentas reales](#lo-que-no-está-probado-con-cuentas-reales)

## Lo nuevo de la v209 (Proveedores 3)

Encargo del 16-nov-2026.

### 1 · El Bytgon Router, siempre el primero

- En «automático» (cuando nadie ha elegido nada) manda el **⭐ Bytgon API Router**; una cuenta conectada va justo detrás.
- En la suite, el Router es la primera pastilla de la barra, el cartel resaltado de Inicio y de Cuentas y la primera tarjeta de Proveedores.
- **ChatGPT solo se ofrece cuando se ve ChatGPT**: su explicación y el botón oficial *Continue with ChatGPT* están dentro de su fila de
  Cuentas (plegada hasta que la abres, hasta que conectas una cuenta o hasta que «ChatGPT · tu plan» es lo seleccionado en el chat). En el
  panel, «Usando tu plan de ChatGPT» aparece solo con ese proveedor seleccionado; el aviso «Conecta un proveedor» ya no lo nombra, y en
  el selector va con las demás suscripciones, detrás de OpenAI.

### 2 · Lo seleccionado manda (y nunca gasta a escondidas)

Lo que eliges en el selector del chat decide también los **medios**:

| Tienes seleccionado… | Leer imágenes | Crear imágenes | Editar imágenes | Vídeo | Voz, música, 3D |
|---|---|---|---|---|---|
| **ChatGPT · tu plan** | por tu plan | **te pregunta** (OpenAI no lo admite por esta vía) | te pregunta | te pregunta | te pregunta |
| **Poe** | por Poe | por Poe (puntos) | por Poe (puntos) | por Poe (puntos) | te pregunta |
| **MiniMax** (M Plan) | por MiniMax | por MiniMax | te pregunta | por MiniMax | te pregunta |
| **NanoGPT** | por NanoGPT | por NanoGPT | por NanoGPT | te pregunta | te pregunta |
| Un proveedor de pago por uso (Router, Anthropic, OpenAI…) | como siempre | como siempre: Router → otras keys → gratis | como siempre | como siempre | como siempre |

- Si lo seleccionado **sabe** hacerlo, lo hace él, con el modelo que elijas para eso en **Medios** (va por delante de una ruta fija de Enrutado;
  se apaga por capacidad con su interruptor).
- Si **no sabe**, decide tu **norma** (Medios → «Si lo seleccionado no puede»):
  - *Automático* (de fábrica): con una suscripción seleccionada, preguntar; con un proveedor de pago por uso, como siempre.
  - *Preguntarme antes*: la herramienta devuelve `needs_choice` **sin generar ni gastar nada**; el agente te enseña las opciones (Router,
    gratis, otras) con su bolsillo y repite con la que elijas.
  - *Router y, si no, gratis* · *Solo gratis* · *Cualquiera con key* (lo de antes).
- Una **ruta fija** de Enrutado para ese medio siempre se respeta: es una elección tuya.
- Cada resultado de medios lleva `billing`: por dónde salió y de qué bolsillo (tu suscripción, tus puntos, tu saldo, gratis). El agente lo dice.

Por qué con el plan de ChatGPT no hay imágenes ni vídeo: la documentación de OpenAI para esta vía (re-leída el 16-nov-2026) lista entre las
herramientas **no admitidas** «Image generation, file search, Code Interpreter…»; admite texto, **entrada** de imágenes y archivos, y búsqueda
web «sujeta al modelo y a la política de la cuenta». Su API de vídeo (Sora) cerró el 24-sep-2026.
Fuente: https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations

**Búsqueda web del plan** (Medios, fila «Buscar en la web», apagada de fábrica): al activarla, el modelo busca por sí mismo con tu plan
(`{ "type": "web_search" }`). Si tu cuenta o el modelo no la permiten, se retira sola, el turno sigue y queda recordado: Medios lo dice en esa
fila («tu cuenta no la admitió») y apagar y encender el interruptor la vuelve a probar. No hay «modelo para buscar» que elegir: busca el
propio modelo del turno. Sin probar con una cuenta real.

### 3 · Vías nuevas de imagen y vídeo

| Vía | Qué | Coste | Se conecta con |
|---|---|---|---|
| **Poe** | Imágenes (GPT Image 2, Nano Banana, FLUX 2, Ideogram, **Seedream y Dreamina de ByteDance**) y vídeo (Veo 3.1, Kling 3, Runway Gen-4.5, Grok Imagine) | puntos de tu suscripción | `POE_API_KEY` |
| **MiniMax** | Texto, imágenes (H3 Image) y vídeo (H3) | cuota del M Plan, o pago por uso | `MINIMAX_API_KEY` |
| **NanoGPT** | Texto e imágenes | suscripción (100 imágenes/día) o pago por uso | `NANOGPT_API_KEY` |
| **BytePlus** (ByteDance oficial) | Seedream 5 (imagen, hasta 10 referencias) y Seedance 1.0 / 2.0 / 2.5 (vídeo) | desde 0,018 $/imagen y 0,10 $ por 5 s | `ARK_API_KEY` |
| **Pollinations con clave** | Z-Image Turbo, FLUX schnell, FLUX.2 klein; vídeo con saldo de pago | 0,002–0,005 $/imagen | `POLLINATIONS_API_KEY` |
| **AI Horde** | Imágenes y edición en una red de voluntarios | gratis (con cola) | nada, o `AIHORDE_API_KEY` |
| **BigModel** (Zhipu) | cogview-3-flash (imagen) y cogvideox-flash (vídeo) | gratis | `BIGMODEL_API_KEY` |
| **Pollinations sin clave** | Último recurso: 1 modelo, 768×768, logotipo, 1 imagen cada 45 s | gratis | nada |
| **xAI** | Vídeo con Grok Imagine | desde 0,02 $/s | `XAI_API_KEY` |
| **OpenRouter** | Vídeo (Seedance, Veo, Wan…) además de imágenes | créditos de tu cuenta | su key u OAuth |
| **Tu propio servidor** | LocalAI, sd-server (stable-diffusion.cpp)… con formato OpenAI | tu equipo | `BYTGON_IMAGE_BASE_URL` |
| **Z.ai** | Texto: GLM-4.7-Flash y hermanos | gratis | `ZAI_API_KEY` |

Todas las keys se ponen en **Proveedores** (las de solo medios, en «Servicios auxiliares»). La vista **Medios → Gratis y barato** las explica una
a una, con su límite, sus avisos y la **fuente oficial**; desde ahí se fija cualquiera como vía de imágenes o de vídeo.

**Conectores oficiales con tu suscripción** (Centro de conexiones del panel, con tu cuenta, sin key): **Runway, Luma, Pika, Krea, Magnific
(antes Freepik) y Suno**. Gastan los créditos de tu plan en ese servicio; el agente los usa con sus herramientas de conexiones.

**Dreamina / CapCut**: la suscripción no tiene API ni inicio de sesión para terceros, y sus condiciones prohíben automatizarla salvo por
sus propias vías. La vía permitida es su **CLI oficial para agentes** (https://dreamina.capcut.com/tools/dreamina-cli): se instala en el servidor,
se inicia sesión con un código y gasta los créditos de tu cuenta. Bytgon detecta si está instalado y el agente lo usa leyendo las instrucciones
que el propio CLI instala. Bytgon **no** lo instala por su cuenta: desde Medios, «Que me guíe el agente» te enseña el comando oficial y espera tu OK.

### 4 · «Proveedores» es una suite más

- Entrada **Proveedores** en el grupo *Estudios* del menú lateral: abre `/nexus.html` en su propia ventana.
- Dentro de la ventana del panel, el botón ↗ la abre aparte. En su propia ventana lleva «← Panel».
- Las dos ventanas se hablan (canal del mismo origen): «Usar» un modelo en la suite cambia el chat del panel abierto en otra pestaña.
- Vista nueva **Medios**: (1) por dónde sale hoy cada cosa con lo seleccionado, con interruptor y modelo por capacidad; (2) la norma de gasto;
  (3) la guía «Gratis y barato» con filtros; (4) lo que no se puede, y por qué.
- Enrutado: para imágenes y vídeo solo ofrece los proveedores que de verdad lo hacen (con las vías nuevas) y sus modelos.

### 5 · Correcciones de la v209

1. **El servicio se caía con una petición anónima.** `server.js` llamaba al manejador sin `await`: un fallo asíncrono quedaba sin dueño y Node
   cerraba el proceso. Pasó el 8-nov (dos veces) y el 14-nov-2026 a las 07:36 UTC con `POST /api/contact`. Ahora ese fallo es un 500 de esa
   petición. Además, un manejador de estilo «edge» que devuelve un `Response` (contact, domain) ya responde en vez de dejar la petición colgada.
2. **Pollinations**: su vía gratuita cambió en 2026 (un modelo, 768×768, logotipo, 45 s entre imágenes); el adaptador hablaba con la API antigua.
3. **Gemini** ya no se anuncia como «gratis» para imágenes (su capa gratuita no incluye imagen ni vídeo) y **Together** retiró su FLUX gratuito.
4. **Hugging Face** seleccionado o fijado en Enrutado no pintaba (el id `hf` no casaba con `huggingface`).
5. **Editar con referencias** no elegía el modelo de edición del proveedor fuera del Router (se leía otra clave de la que se pasaba).
6. Una pregunta (`needs_choice`) ya no se anota como una imagen hecha en el libro de uso.
7. El aviso «falta reiniciar» se decide comparando la hora de arranque del proceso con la fecha de los archivos (antes dependía de qué módulo
   se hubiera cargado ya, y podía salir sin motivo).

### 6 · Piezas

`lib/pv-caps.js` (perfiles, norma, `gate`, `needs_choice`, `billing`) · `lib/pv-media.js` (adaptadores) · `lib/pv-video.js` (planificador de vídeo) ·
`lib/pv-guide.js` (guía con fuentes) · `assets/nexus/medios.js` · `api/nexus.js` (acciones `media`, `caps`, `caps_save`, `policy_save`).
Las preferencias (`settings.selected`, `settings.media_policy`) viven en `data/providers/accounts.local.json` (0600, fuera de git).
`api/admin-ai.js` y `admin.html` se regeneran con la **parte B** de `scripts/pv-patch-admin-ai.py` y `scripts/pv-patch-panel.py`.

### 7 · Probado, y lo que no

| Banco | Resultado |
|---|---|
| `pv3-unit-test` (perfiles, norma, planificadores, cada adaptador contra el simulador) | 149 |
| `pv3-api-test` (instancia aislada + agente real) | 77 |
| `pv3-ui-test A` / `B` (Chrome: suite en su ventana · panel y puente entre ventanas) | 65 / 17 |
| `pv3-stale-test` (instalado sin reiniciar, dos variantes, y tras reiniciar) | 31 |
| Los de la v207, puestos al día: `pv-unit-test` · `pv-api-test` · `pv-ui-test A` / `B` | 212 · 100 · 88 / 87 |
| `pv3-live-probe` (servicios REALES: errores de credencial de las 13 rutas de pago, catálogos públicos, y una imagen de verdad por Pollinations y por AI Horde) | 19 |

**Sin probar con cuentas reales** (hacen falta las tuyas): Poe (el vídeo sigue su API documentada; las imágenes van por sus bots de chat,
cuyo formato de respuesta no está documentado: el lector acepta Markdown, partes, adjuntos o una URL), MiniMax, NanoGPT, BytePlus, BigModel,
xAI, OpenRouter vídeo, Pollinations con clave, los conectores (Runway, Luma…), el CLI de Dreamina y la búsqueda web del plan de ChatGPT.
Todas responden hoy a una key inventada con su error de credencial, con la forma que espera el código.

## Qué puedes hacer

| Quiero… | Dónde |
|---|---|
| Usar mi plan de ChatGPT sin saldo de API | **Cuentas** → fila de ChatGPT → *Continue with ChatGPT* |
| Saber por dónde saldrá una imagen o un vídeo, y de qué bolsillo | **Medios** |
| Que nunca se gaste saldo de otra API sin preguntarme | **Medios** → *Si lo seleccionado no puede* |
| Hacer imágenes o vídeo gratis o muy barato | **Medios** → *Gratis y barato* |
| Conectar api.bytgon.com u OpenRouter sin copiar claves | **Cuentas** → *Conectar* |
| Añadir, verificar o borrar una key | **Proveedores** → *Keys* |
| Ver los modelos de un proveedor y ponerlos en el chat | **Modelos** → *Usar* (★ = añadir al selector del chat) |
| Que programar lo haga un modelo y las imágenes otro | **Enrutado** → *Papeles* |
| Que varios modelos respondan y uno decida | **Enrutado** → *Consejo* |
| Que el agente no se pare si un proveedor llega a su límite | **Enrutado** → *Respaldo* |
| Saber cuánto gasto y en qué | **Uso** |
| Saber si todo responde | **Salud** → *Comprobar todo* (no gasta) |

## Tu plan de ChatGPT en tu Bytgon

Es **«Sign in with ChatGPT»**, la vía oficial que OpenAI ofrece para que las aplicaciones de **código
abierto y las que cada uno aloja** usen el plan de ChatGPT del usuario (Plus, Pro…) en lugar de una key de API. No se copia
ninguna clave y no se usa el cliente de otra aplicación: tu Bytgon se registra él mismo en tu cuenta la primera vez.

### Conectarlo

1. **Cuentas → Continue with ChatGPT.** Se abre ChatGPT en otra pestaña.
2. Inicias sesión, revisas los permisos (verás **«Usar tu plan de ChatGPT»**) y pulsas **Continuar**.
3. Según dónde esté tu Bytgon:
   - **En tu ordenador** (abres el panel en `localhost`): se completa solo. Verás «Cuenta de ChatGPT conectada».
   - **En un servidor** (lo abres por su dominio): ChatGPT te devuelve a una dirección de tu propio equipo
     (`http://127.0.0.1:…/auth/callback?code=…`) y esa pestaña dirá **«No se puede acceder a este sitio»**. Es lo esperado:
     copia la **dirección entera** de esa pestaña y pégala en el cuadro del panel. Vale una sola vez y caduca en unos minutos.

A partir de ahí, en el selector del chat aparece **ChatGPT · tu plan**, con los modelos de tu cuenta. Junto al compositor verás
«Usando tu plan de ChatGPT · Gestionar uso» mientras responda tu plan.

### Lo que conviene saber

- **Cuenta para los límites de tu plan.** No añade uso: es el mismo que gastas en ChatGPT. En *ChatGPT → Ajustes → Uso* ves lo que
  consume Bytgon y puedes ponerle un **tope semanal**. Si tienes tareas programadas con el plan, ese tope es tu cinturón.
- **OpenAI no dice cuándo se restablece un límite** ni expone el porcentaje usado por esta vía: Bytgon te avisa cuando llega el
  aviso de límite y te lleva a la página de uso; no inventa cifras.
- **Coste en el libro de uso: 0 $.** Las llamadas con el plan se anotan con sus tokens y marcadas como «tu plan».
- **Tu Bytgon no ve tus conversaciones ni tus memorias de ChatGPT.**
- **Es personal.** La conexión es para tu propio uso de tu Bytgon. Ofrecer el plan de otras personas desde un servicio alojado o
  de pago requiere que OpenAI lo apruebe antes (lo dice su documentación); Bytgon no lo hace.
- **Cerrar sesión** revoca la sesión en OpenAI y borra sus credenciales del servidor. También puedes cortar el acceso desde
  *ChatGPT → Ajustes → Seguridad e inicio de sesión → Sign in with ChatGPT*.
- **Lo que esta vía no admite** (lo decide OpenAI): generar imágenes, audio o vídeo, búsqueda en archivos y herramientas
  alojadas. Para eso sigue haciendo falta un proveedor por API (el enrutado de medios no cambia).

### Traer las credenciales desde otro equipo (avanzado)

Es el procedimiento que OpenAI describe para máquinas remotas: completas el inicio de sesión en un ordenador con Bytgon y pegas
en *Cuentas → Avanzado* el registro de credenciales de esa cuenta. El servidor las renueva en el acto y pasa a llevar la sesión
(en el otro equipo dejan de valer). El archivo está en `data/providers/accounts.local.json`.

## Qué se puede conectar con lo que ya pagas (y qué no)

Solo se implementa lo que cada compañía permite **por escrito** (fuentes leídas el 13-nov-2026).

| Compañía | ¿Vale tu suscripción? | Cómo en Bytgon |
|---|---|---|
| **OpenAI · ChatGPT** | Sí: «Sign in with ChatGPT» para apps de código abierto y autoalojadas | Cuentas → *Continue with ChatGPT* |
| **api.bytgon.com** | Tu cuenta y tu saldo | Cuentas → *Conectar con un clic* |
| **OpenRouter** | Sí: OAuth oficial; crea una key tuya | Cuentas → *Conectar con mi cuenta* (el canje lo hace el servidor) |
| **Poe** | Sí: su API gasta los puntos de tu suscripción | Proveedores → Poe → key de `poe.com/api/keys` |
| **Mistral** | Sí: el uso mensual del plan es compartido con la API | Proveedores → Mistral → key |
| **Anthropic · Claude Max / Ultra / Team** | Sí, por API: el plan incluye créditos mensuales (100 $ / 200 $ / hasta 500 $) | Se reclaman en *claude.ai → Ajustes → Facturación → API credits* y los gasta tu key de siempre |
| **Ollama** | Con su cuenta, por key | Proveedores → Ollama Cloud |
| **Google Gemini** | Key de AI Studio (nivel gratuito) | Proveedores → Gemini |
| **Anthropic · iniciar sesión con Claude.ai** | **No.** «Anthropic does not permit third-party developers to offer Claude.ai login… or to route requests through Free, Pro, Max, or Ultra plan credentials» | No se ofrece. Claude va solo por API |
| **Google · Gemini CLI / Antigravity** | **No.** Usarlo desde herramientas de terceros «is a violation of applicable terms» y puede suspender la cuenta | No se ofrece |
| **GitHub Copilot** | Vía oficial: Copilot SDK (motor propio) | Aún no integrado. GitHub Models cerró el 30-jul-2026 y se ha retirado |

## Las vistas

(Desde la v209 son ocho: se añade **Medios**, entre Modelos y Enrutado.)

- **Inicio** — qué hay conectado, con qué responde el chat y las tareas en «automático», gasto de 30 días, avisos.
- **Cuentas** — el plan de ChatGPT (una o varias cuentas), api.bytgon.com, OpenRouter y la tabla anterior.
- **Proveedores** — una ficha por proveedor: estado, keys (solo se ve el principio y el final), verificar, modelo, «usar en el
  chat»; tu propio servidor de modelos (`URL|modelo`); servicios auxiliares; retirados.
- **Modelos** — catálogo vivo con la credencial del servidor; filtros por capacidad; ★ favoritos del selector; «probar».
- **Enrutado** — *Papeles* (16 tipos de trabajo: General o Fijo, con propuestas y opciones fijas de medios), *Consejo* y *Respaldo*.
- **Uso** — libro del servidor: gasto exacto y estimado, por proveedor, modelo, tipo, propósito y conversación; lo que salió de tu plan; CSV.
- **Salud** — «Comprobar todo» (valida cada credencial y mide la latencia sin generar nada), últimos errores reales, equipos del enjambre, versión cargada.

En el teléfono las secciones van en pestañas abajo; nada se sale de la pantalla (comprobado en 360, 393, 820, 1366 y 1920 px).

## Respaldo entre proveedores

*Enrutado → Respaldo.* **Apagado de fábrica.** Si lo activas y el proveedor del chat **llega a su límite**, **rechaza la
credencial** o **se cae**, el agente sigue con el siguiente de tu lista:

- se avisa en el chat («↪ ChatGPT · tu plan llegó a su límite de uso: sigo con …») y cada llamada queda en el libro a nombre de quien respondió;
- nunca se cambia a mitad de una respuesta que ya se estaba escribiendo, ni por errores que otro proveedor no arreglaría;
- el proveedor que acaba de dar «límite» se salta durante 10 minutos (no se le pregunta en cada paso);
- aplica al bucle general del agente. **La ruta nativa de Anthropic (Motor 2) no se ha tocado.**

## Lo que se ha corregido

1. **Las tarjetas de proveedor del sidebar se salían de su margen** (rejillas sin `minmax(0,…)` y textos sin corte).
2. **En Enrutado, «Imágenes», «Visión», «Vídeo», «3D» salían dentro de un círculo gigante con el texto pisado**: la etiqueta de la
   fila compartía clase (`.nx-kind`) con las fichas redondas de «Uso». La vista nueva no usa esa matriz y la anterior está corregida.
3. **Hugging Face y Cloudflare «no tenían key» en el chat** aunque estuviera guardada (se buscaba `HF_API_KEY` en vez de `HF_TOKEN`…).
   Ahora el chat y los ayudantes leen el almacén del servidor, con todas sus keys en rotación.
4. **Una key vieja guardada en un navegador pisaba a la del servidor.** Ahora la del servidor manda. (No se toca Anthropic.)
5. **El enrutado guardado tardaba hasta un minuto en llegar al agente** y la copia de un navegador podía pisarlo o resucitar filas
   quitadas. Ahora manda el archivo del servidor y vale al instante.
6. **GitHub Models seguía en la lista** aunque GitHub cerró el servicio el 30-jul-2026 (devolvía una respuesta vacía). Retirado, con explicación.
7. **OpenRouter por OAuth dejaba la key en el navegador.** Ahora el canje lo hace el servidor y la key va al `.env`.
8. **El aviso «Conecta un proveedor» se quedaba puesto** si las keys tardaban en cargar.
9. Un `502` en la consola en cada carga con «Custom» u «Ollama» (no tienen catálogo): respuesta limpia.

## Dónde vive cada cosa

| Pieza | Archivo |
|---|---|
| Suite | `nexus.html`, `assets/nexus/{core,app,cuentas,rutas,uso}.js`, `assets/nexus/nexus.css` |
| API de la suite | `api/nexus.js` (estado, cuentas, respaldo, salud, propuestas). Keys: `api/admin-keys.js`. Modelos, enrutado y uso: `api/admin-providers.js` |
| «Sign in with ChatGPT» | `lib/pv-chatgpt.js` (flujo, renovación, modelos, llamada), `lib/pv-oauth.js` (PKCE, firma RS256), `lib/pv-store.js` (credenciales) |
| Responses API | `lib/pv-responses.js` (conversión, herramientas, flujo SSE, errores) |
| OpenRouter con tu cuenta | `lib/pv-connect.js` |
| Respaldo · Salud | `lib/pv-failover.js` · `lib/pv-health.js` |
| Registro único | `lib/ai-providers.js` (ids, alias, retirados, proveedores de cuenta, orden de preferencia) |
| Agente | `api/admin-ai.js`, **por parche**: `scripts/pv-patch-admin-ai.py` (después de los del Motor y la Memoria) |
| Panel | `admin.html` y `assets/bytgon-manifest.js`, **por parche**: `scripts/pv-patch-panel.py`; `assets/bytgon-keys.js`, `assets/bytgon-picker.js` |
| Datos | `data/providers/accounts.local.json` (credenciales), `data/providers/health.local.json`, `data/ai-routing.json`, `data/ai-usage/` |

Id del proveedor: **`chatgpt_plan`** (alias `chatgpt-plan`, `plan de chatgpt`, `siwc`). «chatgpt» a secas sigue siendo OpenAI por API.
El panel anterior sigue disponible: `Nexus.openClassic()` en la consola del navegador.

## Seguridad

- Los tokens de tu cuenta **no salen del servidor**: ni a la interfaz, ni a los registros, ni al libro de uso, ni a la memoria del agente.
- Archivo de credenciales con permisos `0600`, escritura atómica, **fuera de git** (`.gitignore`) y **fuera del espejo de GitHub**
  (el sincronizador ignora `*.local.json`); `/data/` nunca se sirve por web.
- Se verifica la firma del token de identidad (RS256 contra las claves publicadas por OpenAI), el emisor, la audiencia, la
  caducidad y el `nonce` de cada intento; PKCE S256; `state` de un solo uso.
- Conectar, importar, cambiar o cerrar una cuenta exige **una persona con sesión de administrador**: el agente y las tareas
  (secreto interno) no pueden.
- Los destinos (`auth.openai.com`, `api.openai.com`) son fijos; solo se pueden desviar a `127.0.0.1` para los bancos.
- Bytgon se identifica como Bytgon: no se hace pasar por ningún otro cliente.

## Bancos de prueba

Sin coste: simuladores en `127.0.0.1` e instancia efímera con **producción montada de solo lectura**.

```bash
node scripts/pv-unit-test.mjs        # 212 · almacén, OAuth, Responses, flujo completo contra el simulador
node scripts/pv-api-test.mjs         # 100 · API + agente real: turnos, ayudantes, respaldo, correcciones, permisos
node scripts/pv-ui-test.mjs A        #  86 · la suite en Chrome
node scripts/pv-ui-test.mjs B        #  87 · el panel en Chrome
node scripts/pv-stale-test.mjs       #  26 · instalado pero sin reiniciar (PV_STALE_FROM=…/pre-v207 tras instalar)
bash scripts/pv-aislado.sh node scripts/<banco>.mjs   # cualquier otro banco, con producción de solo lectura
```

## Lo que no está probado con cuentas reales

- **Una cuenta real de ChatGPT.** Todo está probado contra un simulador hecho siguiendo la documentación oficial, y contra los
  servicios reales solo hasta donde se puede sin credenciales (claves públicas, canje, renovación y API responden con la forma
  esperada). Lo único que la documentación no fija —en qué forma acepta hoy cada modelo las herramientas— se negocia solo en la
  primera petición y se recuerda.
- **OpenRouter por OAuth** contra su servicio real.
