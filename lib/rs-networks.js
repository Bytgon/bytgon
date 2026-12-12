// lib/rs-networks.js — 🐲 Bytgon · v213 · REDES 2 · el catálogo de redes (qué es cada una, cómo se conecta y qué sabe publicar)
// =====================================================================
// Cada red tiene una o varias VÍAS de conexión (`ways`), de la más fácil a la más laboriosa:
//   · kind 'paste' — se pega un dato que la propia red da (bot de Telegram, webhook de Discord, contraseña de aplicación de Bluesky,
//                    token de Mastodon, el token que genera el panel de Meta para Instagram, el generador de tokens de LinkedIn).
//                    Sin ventanas ni dirección de retorno: sirve también en un ordenador sin https.
//   · kind 'oauth' — la red exige una «app de desarrollador» (identificador + secreto) y una ventana de autorización. Varias vías
//                    comparten app (`family`): la de Meta vale para Facebook y para Instagram «por la página de Facebook».
//   · kind 'broker' — (v212) un intermediario pone la app aprobada y guarda él los tokens: el usuario solo autoriza en una ventana. Hoy,
//                    Composio para YouTube, Facebook e Instagram (lib/rs-composio.js). TikTok NO: Composio no tiene app propia de TikTok
//                    («Composio-managed OAuth available? No», leído en su documentación el 19-nov-2026) y pide igualmente la del usuario.
//   · flow 'installed' — (v213) YouTube con el proyecto de Google del usuario SIN dominio ni dirección de retorno: cliente «App de
//                    escritorio» (Google vuelve a http://127.0.0.1 y el usuario pega esa dirección) o «TVs y dispositivos de entrada
//                    limitada» (Bytgon da un código que se escribe en google.com/device). Nace de dos hechos del 19-nov-2026: a un usuario le
//                    falló dos veces la vía con dirección de retorno, y por Composio YouTube rechazó su PRIMERA subida por cupo: el cupo de
//                    subidas es por proyecto de Google y el de Composio lo comparten todos sus usuarios.
// `kind` de la red ('token' | 'oauth') solo dice en qué grupo se enseña: «en un minuto, sin app» o «con app de desarrollador».
//
// Contrastado con la documentación oficial de cada red el 18-nov-2026 (`CHECKED`); el detalle y las fuentes están en
// preparacion-redes/investigacion/apis-oficiales-2026-11.md. Lo que cambió en 2026 y aquí ya está recogido:
//   · Meta: Graph API v27.0 (4-nov-2026); la v21.0 que usaba Bytgon se apaga el 21-ene-2027.
//   · Instagram: inicio de sesión propio (sin página de Facebook) y token de 60 días generado en el panel, sin programar nada.
//   · YouTube: desde el 2-nov-2026 ya NO deja en privado lo subido con una app sin auditar; cupo de 100 subidas al día; alta de
//     Google en «modo Personal» (un paso, sin revisión, sin caducidad a los 7 días).
//   · TikTok: con app propia solo es realista «enviar a borradores»; lo directo en público exige auditoría (y no auditan uso personal).
//   · X: pago por uso (0,015 $ por publicación; 0,20 $ si lleva un enlace). · Threads: dominios threads.com.
// =====================================================================
export const RS_NETWORKS_BUILD = '213.0';
export const CHECKED = '2026-11-18';
/** Versión de la Graph API de Meta para Facebook e Instagram: un solo sitio (RS_GRAPH_VERSION la cambia sin tocar código). */
export const GRAPH = /^v\d+\.\d+$/.test(String(process.env.RS_GRAPH_VERSION || '')) ? process.env.RS_GRAPH_VERSION : 'v27.0';

const META_APPS = { label: 'Abrir Meta for Developers', url: 'https://developers.facebook.com/apps/' };
/** Vía «con Composio»: la misma para las redes en las que Composio tiene app propia (comprobado en docs.composio.dev/toolkits/managed-auth). */
const viaComposio = (toolkit, extra) => ({ id: 'composio', kind: 'broker', broker: 'composio', toolkit, label: 'Con Composio', tag: 'un clic · sin crear ninguna app', minutes: 2, ...extra });

const N = {
  /* ═════════ conexión en un minuto, sin app ═════════ */
  telegram: {
    label: 'Telegram', color: '#26a5e4', kind: 'token', order: 1, minutes: 2, can: { text: true, image: true, video: true },
    limits: 'Fotos de hasta 10 MB y vídeos de hasta 50 MB (es el límite de los bots de Telegram).',
    ways: [{ id: 'token', kind: 'paste', connect: 'telegram',
      fields: [
        { key: 'bot_token', label: 'Token del bot', placeholder: '123456789:AA…', secret: true, help: 'Te lo da @BotFather al crear el bot.' },
        { key: 'chat', label: 'Canal o grupo', placeholder: '@micanal', help: 'El @nombre del canal (o el número del grupo). El bot tiene que ser administrador.' },
      ],
      steps: ['Abre Telegram, busca <b>@BotFather</b> y escribe <code>/newbot</code>. Ponle nombre y copia el token que te da.', 'Entra en tu canal → Administradores → Añadir administrador → busca tu bot y dale permiso de «Publicar mensajes».', 'Pega aquí el token y el @nombre del canal, y pulsa Conectar.'],
      links: [{ label: 'Abrir @BotFather', url: 'https://t.me/BotFather' }] }],
  },
  discord: {
    label: 'Discord', color: '#5865f2', kind: 'token', order: 2, minutes: 1, can: { text: true, image: true, video: true },
    limits: 'Archivos de hasta 20 MB (más si el servidor está mejorado). Los más grandes se publican como enlace.',
    ways: [{ id: 'token', kind: 'paste', connect: 'discord',
      fields: [{ key: 'webhook_url', label: 'URL del webhook', placeholder: 'https://discord.com/api/webhooks/…', secret: true, help: 'Ajustes del canal → Integraciones → Webhooks → Nuevo webhook → Copiar URL.' }],
      steps: ['En tu servidor de Discord: ajustes del canal donde quieres publicar → <b>Integraciones</b> → <b>Webhooks</b> → <b>Nuevo webhook</b>.', 'Pulsa «Copiar URL del webhook», pégala aquí y pulsa Conectar.'], links: [] }],
  },
  bluesky: {
    label: 'Bluesky', color: '#0a7aff', kind: 'token', order: 3, minutes: 2, can: { text: true, image: true, video: true },
    limits: 'Texto de 300 caracteres, con una imagen (se reduce sola a 1 MB) o un vídeo. Para subir vídeo, tu cuenta de Bluesky tiene que tener el correo verificado.',
    ways: [{ id: 'token', kind: 'paste', connect: 'bluesky',
      fields: [
        { key: 'handle', label: 'Tu usuario', placeholder: 'tunombre.bsky.social', help: 'Tu usuario completo, sin @.' },
        { key: 'app_password', label: 'Contraseña de aplicación', placeholder: 'xxxx-xxxx-xxxx-xxxx', secret: true, help: 'NO es tu contraseña normal: se crea en Ajustes → Privacidad y seguridad → Contraseñas de aplicación.' },
      ],
      steps: ['En Bluesky: <b>Ajustes</b> → <b>Privacidad y seguridad</b> → <b>Contraseñas de aplicación</b> → «Añadir contraseña de aplicación».', 'Copia la contraseña (se enseña una sola vez), pégala aquí con tu usuario y pulsa Conectar.'],
      links: [{ label: 'Crear contraseña de aplicación', url: 'https://bsky.app/settings/app-passwords' }] }],
  },
  mastodon: {
    label: 'Mastodon', color: '#6364ff', kind: 'token', order: 4, minutes: 2, can: { text: true, image: true, video: true },
    limits: 'Los límites (caracteres, tamaño de vídeo) los pone tu servidor; lo habitual son 500 caracteres.',
    ways: [{ id: 'token', kind: 'paste', connect: 'mastodon',
      fields: [
        { key: 'instance', label: 'Tu servidor', placeholder: 'mastodon.social', help: 'La dirección de tu instancia.' },
        { key: 'access_token', label: 'Token de acceso', placeholder: 'Pega aquí', secret: true, help: 'Preferencias → Desarrollo → Nueva aplicación → «Tu token de acceso».' },
      ],
      steps: ['En tu servidor de Mastodon: <b>Preferencias</b> → <b>Desarrollo</b> → <b>Nueva aplicación</b>. Ponle un nombre y deja marcados <code>write:statuses</code>, <code>write:media</code> y <code>read:accounts</code>.', 'Abre la aplicación creada, copia «Tu token de acceso», pégalo aquí con la dirección del servidor y pulsa Conectar.'], links: [] }],
  },

  /* ═════════ con app de desarrollador ═════════ */
  youtube: {
    label: 'YouTube', color: '#ff0000', kind: 'oauth', order: 10, minutes: 20, can: { video: true },
    limits: 'Los vídeos se publican en público. YouTube da un cupo de subidas al día POR PROYECTO de Google (100 por defecto): con tu proyecto es solo tuyo; con Composio es el de su app, compartido entre todos sus usuarios. Aparte, YouTube limita las subidas diarias de cada canal, y eso no depende de la app. Un vídeo vertical o cuadrado de hasta 3 minutos sale como Short.',
    ways: [
      { id: 'app', kind: 'oauth', flow: 'installed', prefer: true, family: 'google_app', exchange: 'youtube', label: 'Con tu proyecto de Google', tag: 'recomendado · sin dominio ni dirección de retorno',
        auth_url: 'https://accounts.google.com/o/oauth2/v2/auth', token_url: 'https://oauth2.googleapis.com/token', device_url: 'https://oauth2.googleapis.com/device/code',
        scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'], device_scopes: ['https://www.googleapis.com/auth/youtube'], scope_sep: ' ',
        extra_auth_params: { access_type: 'offline', prompt: 'consent' }, pkce: true,
        app_fields: { id: 'ID de cliente', secret: 'Secreto de cliente' },
        steps: ['Abre el <b>alta rápida en modo Personal</b> de Google Cloud (botón de abajo) con la MISMA cuenta de Google que tu canal. En «Tipo de aplicación» elige «<b>App de escritorio</b>» y crea el cliente. <b>No hay que escribir ningún dominio ni ninguna dirección de retorno.</b>',
          'Copia el <b>ID de cliente</b> y el <b>secreto de cliente</b> y pégalos aquí abajo (Google solo enseña el secreto al crear el cliente: cópialo entonces o descarga el JSON).',
          'Activa <b>YouTube Data API v3</b> en ese proyecto (botón de abajo → «Habilitar»).',
          'Pulsa <b>Conectar</b>: se abre Google, eliges tu canal y aceptas. Al terminar, el navegador intentará abrir una página que <b>no carga</b> (su dirección empieza por <code>http://127.0.0.1</code>): es lo esperado. Copia esa dirección entera de la barra del navegador y pégala en la casilla que aparecerá aquí.'],
        tip: 'Si Google no te deja en modo Personal (por ejemplo, porque el canal es de una cuenta de marca o de otra cuenta), usa el modo clásico: Público → «Externo» → «Publicar la app» (en «Pruebas» la conexión caduca cada 7 días y solo entran los usuarios de prueba) → Clientes → crear cliente. Vale «App de escritorio» o «TVs y dispositivos de entrada limitada»; con el de TV no hay que copiar ninguna dirección: Bytgon te da un código y lo escribes en google.com/device.',
        errors: [
          ['redirect_uri_mismatch', 'El cliente que has creado es de tipo «Aplicación web». Para esta vía tiene que ser «App de escritorio» (o «TVs y dispositivos de entrada limitada»): crea otro cliente y pega sus datos.'],
          ['invalid_client · «The OAuth client was not found»', 'El ID de cliente no está bien copiado. Cópialo otra vez en Google Auth Platform → Clientes.'],
          ['access_denied · «no ha completado el proceso de verificación de Google»', 'El proyecto está en «Pruebas» y tu cuenta no está entre sus usuarios de prueba. Añádela en Público → Usuarios de prueba, o pulsa «Publicar la app».'],
          ['client_user_mismatch', 'El proyecto es de modo Personal y estás entrando con otra cuenta de Google (o con una cuenta de marca). Entra con la cuenta que creó el proyecto, o usa el modo clásico.'],
          ['org_internal', 'El proyecto está como «Interno» de una organización. Cámbialo a «Externo» en Público.'],
          ['«Google no ha verificado esta aplicación»', 'Es el aviso normal de un proyecto propio en modo clásico. Pulsa «Configuración avanzada» y después «Ir a …».'],
        ],
        links: [{ label: 'Alta rápida (modo Personal)', url: 'https://console.cloud.google.com/auth/overview/personal' }, { label: 'Activar YouTube Data API v3', url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com' }, { label: 'Clientes', url: 'https://console.cloud.google.com/auth/clients' }, { label: 'Público (pruebas o publicar)', url: 'https://console.cloud.google.com/auth/audience' }] },
      viaComposio('youtube', { tag: 'un clic · cupo compartido',
        steps: ['Pulsa el botón: se abre la ventana de Google. Elige la cuenta de tu canal y acepta los permisos que pide «Composio».', 'Al terminar, la ventana se cierra sola y YouTube queda conectado. No hay que crear ningún proyecto en Google.'],
        notes: ['Ojo: por esta vía el cupo diario de subidas es el de la app de Composio y lo comparten TODOS sus usuarios. Si se agota —puede pasar a cualquier hora— YouTube rechaza la subida hasta la medianoche del Pacífico (8:00 UTC), y no es un límite tuyo ni de tu canal. Si publicas en YouTube con regularidad, usa «Con tu proyecto de Google»: el cupo (100 subidas al día) es solo para ti.'] }),
      { id: 'oauth', kind: 'oauth', family: 'google', exchange: 'youtube', label: 'Con dirección de retorno', tag: 'cliente «Aplicación web» · pide autorizar tu dominio',
        auth_url: 'https://accounts.google.com/o/oauth2/v2/auth', token_url: 'https://oauth2.googleapis.com/token',
        scopes: ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube.readonly'], scope_sep: ' ',
        extra_auth_params: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true' },
        app_fields: { id: 'ID de cliente', secret: 'Secreto de cliente' },
        steps: ['Abre el <b>alta rápida en modo Personal</b> de Google Cloud (botón de abajo) con la MISMA cuenta de Google que tu canal y crea el proyecto, con el tipo de aplicación «<b>Aplicación web</b>».',
          '<b>Autoriza tu dominio antes de pegar la dirección</b> (sin esto Google contesta que el dominio no está autorizado). En <b>Google Auth Platform → Branding</b> (Información de la marca) → «<b>Dominios autorizados</b>» añade {{dominio}}: es el dominio PRINCIPAL, sin subdominio, sin <code>https://</code> y sin rutas. En un ordenador con <code>localhost</code> no hace falta.',
          'En <b>Clientes</b> abre tu cliente web y, en «URIs de redireccionamiento autorizados», pega EXACTAMENTE la dirección de arriba (esta sí lleva el subdominio y la ruta). Google avisa de que puede tardar de 5 minutos a unas horas en aplicarlo.',
          'Copia el <b>ID de cliente</b> y el <b>secreto</b> (el secreto solo se enseña esa vez) y pégalos aquí.',
          'Activa <b>YouTube Data API v3</b> en ese proyecto (botón de abajo) y pulsa Conectar.'],
        tip: 'Esta vía es la que más se atasca (dominio, dirección exacta, esperas de Google). Si no sale, usa «Con tu proyecto de Google», que no necesita nada de eso.',
        links: [{ label: 'Alta rápida (modo Personal)', url: 'https://console.cloud.google.com/auth/overview/personal' }, { label: 'Dominios autorizados (Branding)', url: 'https://console.cloud.google.com/auth/branding' }, { label: 'Clientes', url: 'https://console.cloud.google.com/auth/clients' }, { label: 'Activar YouTube Data API v3', url: 'https://console.cloud.google.com/apis/library/youtube.googleapis.com' }] },
    ],
  },
  facebook: {
    label: 'Facebook', color: '#1877f2', kind: 'oauth', order: 11, minutes: 25, can: { text: true, image: true, video: true, link: true },
    warn: 'Mientras la app de Meta esté «en desarrollo», lo que publique solo lo ven las personas con un papel en la app. Cuando compruebes que funciona, publícala (modo «Activo»: te pedirá una dirección de política de privacidad). Para publicar en TUS páginas no hace falta la revisión de Meta.',
    limits: 'Publica en páginas (Meta no deja publicar en perfiles personales por API).',
    ways: [
      viaComposio('facebook', {
        steps: ['Pulsa el botón: se abre la ventana de Facebook. Marca la página (o las páginas) en las que quieres publicar: tienes que administrarlas.', 'Al terminar, la ventana se cierra sola. Si marcaste varias páginas, aquí eliges en cuál se publica.'],
        notes: ['Publica en páginas de Facebook (Meta no deja publicar en perfiles personales por ninguna vía).'] }),
      { id: 'oauth', kind: 'oauth', family: 'meta', exchange: 'facebook', label: 'Con tu propia app de Meta', minutes: 25,
      auth_url: 'https://www.facebook.com/' + GRAPH + '/dialog/oauth', token_url: 'https://graph.facebook.com/' + GRAPH + '/oauth/access_token',
      scopes: ['pages_show_list', 'pages_manage_posts', 'pages_read_engagement', 'public_profile'], scope_sep: ',', extra_auth_params: {},
      app_fields: { id: 'Identificador de la app', secret: 'Clave secreta de la app' },
        steps: ['En developers.facebook.com → <b>Mis apps</b> → <b>Crear app</b> (tipo «Empresa»). Si ya tienes una app de Meta, sirve la misma.', 'Añade el caso de uso de páginas («Administrar todo en tu página») o el producto <b>Inicio de sesión con Facebook para empresas</b>, con los permisos <code>pages_show_list</code>, <code>pages_manage_posts</code> y <code>pages_read_engagement</code>.', 'En Inicio de sesión con Facebook → <b>Configuración</b> → «URI de redireccionamiento de OAuth válidos»: pega EXACTAMENTE la dirección de arriba.', '<b>Configuración de la app → Básica</b>: copia el identificador y la clave secreta, pégalos aquí y pulsa Conectar.', 'En la ventana de Facebook marca la página en la que quieres publicar (tienes que administrarla).'],
        links: [META_APPS] },
    ],
  },
  instagram: {
    label: 'Instagram', color: '#e4405f', kind: 'oauth', order: 12, minutes: 15, can: { image: true, video: true }, needs_public_url: true,
    warn: 'Instagram descarga la imagen o el vídeo desde una dirección pública (https): para publicar archivos de este equipo, la instalación tiene que ser accesible desde internet.',
    limits: 'Imágenes JPEG (las demás se convierten solas) y vídeos MP4/MOV como Reels, de 3 segundos a 15 minutos. 100 publicaciones por API cada 24 h.',
    ways: [
      viaComposio('instagram', {
        steps: ['Tu cuenta de Instagram tiene que ser <b>profesional</b> (creador o empresa; es gratis: en Instagram, Ajustes → Tipo de cuenta y herramientas).', 'Pulsa el botón: se abre la ventana de Meta. Elige tu cuenta de Instagram y acepta los permisos que pide «Composio».', 'Al terminar, la ventana se cierra sola e Instagram queda conectado.'],
        notes: ['Por esta vía se publican también los archivos de este equipo aunque la instalación no sea accesible desde internet: Composio los deja un momento en una dirección temporal para que Instagram los recoja.'] }),
      { id: 'token', kind: 'paste', connect: 'instagram_token', label: 'Pegar un token', tag: 'con tu app de Meta', minutes: 15,
        fields: [{ key: 'access_token', label: 'Token de acceso de Instagram', placeholder: 'Pega aquí el token', secret: true, help: 'El que da el botón «Generar token» del panel de Meta.' }],
        steps: ['Tu cuenta de Instagram tiene que ser <b>profesional</b> (creador o empresa; es gratis: Ajustes → Tipo de cuenta) y <b>pública</b>. Ya NO hace falta enlazarla a una página de Facebook.', 'En developers.facebook.com → <b>Mis apps</b> → <b>Crear app</b> → caso de uso «<b>Otro</b>» → tipo «<b>Empresa</b>».', 'En el panel de la app busca el producto <b>Instagram</b> y pulsa «Configurar».', 'En «Configuración de la API con inicio de sesión de Instagram» añade tu cuenta de Instagram y pulsa <b>Generar token</b> junto a ella. Inicia sesión en Instagram y copia el token.', 'Pégalo aquí y pulsa Conectar. Dura 60 días y Bytgon lo renueva solo antes de que caduque.'],
        links: [META_APPS] },
      { id: 'login', kind: 'oauth', family: 'instagram', exchange: 'instagram', label: 'Con ventana de Instagram', tag: 'con tu app de Meta', minutes: 20,
        auth_url: 'https://www.instagram.com/oauth/authorize', token_url: 'https://api.instagram.com/oauth/access_token',
        scopes: ['instagram_business_basic', 'instagram_business_content_publish'], scope_sep: ',', extra_auth_params: {},
        app_fields: { id: 'Identificador de la app de Instagram', secret: 'Clave secreta de la app de Instagram' },
        steps: ['Cuenta de Instagram <b>profesional</b> y <b>pública</b>; app de Meta de tipo «Empresa» con el producto <b>Instagram</b> (como en «Pegar un token»).', 'En «3. Configurar el inicio de sesión de empresa de Instagram» pulsa Configurar y pega EXACTAMENTE la dirección de arriba como URL de redireccionamiento.', 'En esa misma pantalla copia el <b>identificador de la app de Instagram</b> y su <b>clave secreta</b> (NO son los de la app de Meta), pégalos aquí y pulsa Conectar.'],
        links: [META_APPS] },
      { id: 'facebook', kind: 'oauth', family: 'meta', exchange: 'instagram_fb', label: 'Con tu página de Facebook', tag: 'la de antes', minutes: 25,
        auth_url: 'https://www.facebook.com/' + GRAPH + '/dialog/oauth', token_url: 'https://graph.facebook.com/' + GRAPH + '/oauth/access_token',
        scopes: ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement', 'business_management'], scope_sep: ',', extra_auth_params: {},
        app_fields: { id: 'Identificador de la app', secret: 'Clave secreta de la app' },
        steps: ['Tu Instagram profesional tiene que estar enlazado a una <b>página de Facebook</b> que administres.', 'Sirve la misma app de Meta que para Facebook, con los permisos <code>instagram_basic</code>, <code>instagram_content_publish</code>, <code>pages_show_list</code>, <code>pages_read_engagement</code> y <code>business_management</code>.', 'En Inicio de sesión con Facebook → Configuración → «URI de redireccionamiento de OAuth válidos»: pega EXACTAMENTE la dirección de arriba.', 'Pega el identificador y la clave secreta de la app (Configuración → Básica) y pulsa Conectar. En la ventana marca la página y la cuenta de Instagram.'],
        links: [META_APPS] },
    ],
  },
  threads: {
    label: 'Threads', color: '#000000', kind: 'oauth', order: 13, minutes: 15, can: { text: true, image: true, video: true }, needs_public_url: true,
    warn: 'Las imágenes y los vídeos tienen que estar en una dirección pública (https) que Threads pueda descargar; el texto solo, no.',
    limits: 'Texto de 500 caracteres. 250 publicaciones por API cada 24 h.',
    ways: [{ id: 'oauth', kind: 'oauth', family: 'threads', exchange: 'threads',
      auth_url: 'https://threads.com/oauth/authorize', token_url: 'https://graph.threads.com/oauth/access_token',
      scopes: ['threads_basic', 'threads_content_publish'], scope_sep: ',', extra_auth_params: {},
      app_fields: { id: 'Identificador de la app de Threads', secret: 'Clave secreta de la app de Threads' },
      steps: ['En developers.facebook.com → <b>Mis apps</b> → <b>Crear app</b> → caso de uso «<b>Acceder a la API de Threads</b>».', 'En la configuración del caso de uso, en «URL de devolución de llamada de redireccionamiento», pega EXACTAMENTE la dirección de arriba.', 'En <b>Roles de la app → Roles → Añadir personas</b> añade tu cuenta como «<b>Evaluador de Threads</b>» y acepta la invitación en Threads: Ajustes de la cuenta → <b>Permisos del sitio web</b>.', 'Copia el <b>identificador de la app de Threads</b> y su <b>clave secreta</b> (no son los de la app de Meta), pégalos aquí y pulsa Conectar.'],
      links: [META_APPS] }],
  },
  tiktok: {
    label: 'TikTok', color: '#00f2ea', kind: 'oauth', order: 14, minutes: 30, can: { video: true },
    warn: 'Con tu propia app, TikTok solo deja ENVIAR EL VÍDEO A TU BANDEJA de TikTok como borrador: te llega una notificación, lo abres en la app y pulsas Publicar (hasta 5 pendientes al día). Publicar directamente en público exige que TikTok audite la app, y no audita herramientas de uso personal.',
    limits: 'Vídeos MP4, MOV o WebM de hasta 10 minutos. El archivo se sube desde este equipo (no hace falta dirección pública).',
    ways: [{ id: 'oauth', kind: 'oauth', family: 'tiktok', exchange: 'tiktok', label: 'Con tu propia app de TikTok',
      auth_url: 'https://www.tiktok.com/v2/auth/authorize/', token_url: 'https://open.tiktokapis.com/v2/oauth/token/',
      scopes: ['user.info.basic', 'video.upload'], scope_sep: ',', client_id_param: 'client_key', extra_auth_params: {},
      optional: [{ key: 'direct', scope: 'video.publish', label: 'Mi app tiene «Direct Post» (publicación directa)', help: 'Márcalo solo si añadiste el permiso video.publish. Sin auditoría de TikTok, lo directo sale en privado y en cuentas privadas.' }],
      app_fields: { id: 'Client key', secret: 'Client secret' },
      steps: ['En developers.tiktok.com → <b>Manage apps</b> → <b>Connect an app</b>. Junto al nombre de la app cambia a <b>Sandbox</b> y crea uno: no pide revisión.', 'En el Sandbox añade los productos <b>Login Kit</b> y <b>Content Posting API</b>, con los permisos <code>user.info.basic</code> y <code>video.upload</code>.', 'En Login Kit → <b>Redirect URI</b> pega EXACTAMENTE la dirección de arriba (tiene que ser https).', 'En <b>Sandbox settings → Target users</b> añade tu cuenta de TikTok y pulsa «Apply changes».', 'Copia el <b>Client key</b> y el <b>Client secret</b> del Sandbox, pégalos aquí y pulsa Conectar.'],
      links: [{ label: 'Abrir TikTok for Developers', url: 'https://developers.tiktok.com/apps' }] },
      /* v213 · Composio tiene el conector «Tiktok» (Upload video, Publish video, Post photo…). Lo que su documentación dice (19-nov-2026) es que
         para ESE conector no pone él la app («Composio-managed OAuth available? No») y pide la del usuario; la que sí conecta con un clic es
         «TikTok Ads», que es para anuncios. Aquí no se decide por documentación: se le pide el enlace a SU Composio y manda lo que conteste. */
      viaComposio('tiktok', { tag: 'según lo que ofrezca tu Composio', conditional: true,
        steps: ['Pulsa el botón: Bytgon le pide a tu Composio el enlace para conectar TikTok.', 'Si Composio te lleva a la pantalla de TikTok, autoriza y queda conectado. Si contesta que necesita los datos de tu propia app de TikTok (Client key y Client secret), es que para TikTok no pone él la app: entonces esta vía no ahorra nada frente a «Con tu propia app».'],
        notes: ['Que el vídeo salga publicado directamente depende de que la app de TikTok que haya detrás esté auditada por TikTok. Bytgon lo intenta directo y, si TikTok contesta que la app no está auditada, deja el vídeo en tu bandeja de TikTok como borrador.'] })],
  },
  linkedin: {
    label: 'LinkedIn', color: '#0a66c2', kind: 'oauth', order: 15, minutes: 10, can: { text: true, image: true, video: true, link: true },
    warn: 'LinkedIn caduca la conexión a los 60 días y no deja renovarla sola: habrá que conectar otra vez (el panel te avisa unos días antes).',
    limits: 'Publica en tu perfil. Para páginas de empresa LinkedIn exige una aprobación aparte, solo para empresas.',
    ways: [
      { id: 'oauth', kind: 'oauth', family: 'linkedin', exchange: 'linkedin', label: 'Con ventana de LinkedIn', minutes: 10,
        auth_url: 'https://www.linkedin.com/oauth/v2/authorization', token_url: 'https://www.linkedin.com/oauth/v2/accessToken',
        scopes: ['openid', 'profile', 'w_member_social'], scope_sep: ' ', extra_auth_params: {},
        app_fields: { id: 'Client ID', secret: 'Client Secret' },
        steps: ['En linkedin.com/developers → <b>Create app</b> (te pide asociarla a una página de LinkedIn: sirve cualquiera tuya).', 'Pestaña <b>Products</b>: pide «Share on LinkedIn» y «Sign In with LinkedIn using OpenID Connect» (se conceden al momento).', 'Pestaña <b>Auth</b>: en «Authorized redirect URLs» pega EXACTAMENTE la dirección de arriba.', 'Copia el Client ID y el Client Secret, pégalos aquí y pulsa Conectar.'],
        links: [{ label: 'Abrir LinkedIn Developers', url: 'https://www.linkedin.com/developers/apps' }] },
      { id: 'token', kind: 'paste', connect: 'linkedin_token', label: 'Pegar un token', tag: 'sin dirección de retorno', minutes: 8,
        fields: [{ key: 'access_token', label: 'Token de acceso de LinkedIn', placeholder: 'Pega aquí el token', secret: true, help: 'El que da el generador de tokens de LinkedIn.' }],
        steps: ['En linkedin.com/developers → <b>Create app</b> y, en <b>Products</b>, pide «Share on LinkedIn» y «Sign In with LinkedIn using OpenID Connect».', 'Abre el <b>generador de tokens</b> (botón de abajo): elige tu app, marca <code>openid</code>, <code>profile</code> y <code>w_member_social</code> y pide el token.', 'Copia el token, pégalo aquí y pulsa Conectar.'],
        links: [{ label: 'Generador de tokens de LinkedIn', url: 'https://www.linkedin.com/developers/tools/oauth/token-generator' }, { label: 'Abrir LinkedIn Developers', url: 'https://www.linkedin.com/developers/apps' }] },
    ],
  },
  x: {
    label: 'X', color: '#000000', kind: 'oauth', order: 16, minutes: 15, can: { text: true, image: true, video: true },
    warn: 'X cobra cada publicación a tu cuenta de desarrollador: 0,015 $ por publicación y 0,20 $ si el texto lleva un enlace (precios de X a 18-nov-2026). Sin créditos en la consola de X, la publicación se rechaza.',
    limits: 'Texto de 280 caracteres (más con X Premium), con una imagen o un vídeo.',
    ways: [{ id: 'oauth', kind: 'oauth', family: 'x', exchange: 'x', pkce: true,
      auth_url: 'https://x.com/i/oauth2/authorize', token_url: 'https://api.x.com/2/oauth2/token',
      scopes: ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'], scope_sep: ' ', extra_auth_params: {},
      app_fields: { id: 'Client ID (OAuth 2.0)', secret: 'Client Secret (OAuth 2.0)' },
      steps: ['Entra en <b>console.x.com</b> con tu cuenta de X, acepta el acuerdo y crea una app. X funciona con créditos de prepago: añade saldo.', 'En la app: <b>User authentication settings</b> → permisos «Read and write», tipo «Web App», y en «Callback URI» pega EXACTAMENTE la dirección de arriba.', 'Copia el <b>Client ID</b> y el <b>Client Secret</b> de OAuth 2.0, pégalos aquí y pulsa Conectar.'],
      links: [{ label: 'Abrir la consola de X', url: 'https://console.x.com' }] }],
  },
};

export const NETWORKS = Object.fromEntries(Object.entries(N).map(([id, n]) => [id, { id, ...n, ways: n.ways.map((w) => ({ label: w.kind === 'paste' ? 'Pegar los datos' : 'Con ventana de autorización', minutes: n.minutes, ...w })) }]));
export const ORDER = Object.values(NETWORKS).sort((a, b) => a.order - b.order).map((n) => n.id);
export const IDS = ORDER;
export function getNetwork(id) { const n = NETWORKS[String(id || '').toLowerCase()]; if (!n) { const e = new Error('No conozco la red «' + String(id || '').slice(0, 40) + '».'); e.status = 400; e.userFacing = true; throw e; } return n; }
export const isNetwork = (id) => !!NETWORKS[String(id || '').toLowerCase()];
/** La vía pedida de una red; sin pedir ninguna, la primera (la recomendada). */
export function wayOf(n, id) { const w = id ? n.ways.find((x) => x.id === String(id)) : n.ways[0]; if (!w) { const e = new Error(n.label + ' no tiene la vía de conexión «' + String(id).slice(0, 30) + '».'); e.status = 400; e.userFacing = true; throw e; } return w; }
/** La vía por un intermediario (Composio), si la red la tiene. */
export const brokerWay = (n) => n.ways.find((w) => w.kind === 'broker') || null;
/** La vía con ventana de autorización de siempre (para quien no dice cuál: las piezas antiguas hablan de «la app» de la red): la que vuelve a
 *  /api/social-oauth-callback. Si la red no tiene ninguna así, la primera con app. */
export const oauthWay = (n) => n.ways.find((w) => w.kind === 'oauth' && !w.flow) || n.ways.find((w) => w.kind === 'oauth') || null;
/** Lo que la interfaz necesita saber de una vía y de una red (sin direcciones internas). */
export function publicWay(w) { return { id: w.id, kind: w.kind, label: w.label, tag: w.tag || null, minutes: w.minutes, family: w.family || null, broker: w.broker || null, notes: w.notes || [], flow: w.flow || null, prefer: !!w.prefer, conditional: !!w.conditional, errors: w.errors || [], fields: w.fields || null, app_fields: w.app_fields || null, optional: (w.optional || []).map((o) => ({ key: o.key, label: o.label, help: o.help || '' })), steps: w.steps || [], tip: w.tip || null, links: w.links || [], scopes: w.scopes || null }; }
export function publicNetwork(n) { return { id: n.id, label: n.label, color: n.color, kind: n.kind, minutes: n.minutes, can: n.can, warn: n.warn || null, limits: n.limits || null, needs_public_url: !!n.needs_public_url, broker_note: n.broker_note || null, ways: n.ways.map(publicWay) }; }

export default { RS_NETWORKS_BUILD, CHECKED, GRAPH, NETWORKS, ORDER, IDS, getNetwork, isNetwork, wayOf, oauthWay, brokerWay, publicWay, publicNetwork };
