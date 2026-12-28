/* assets/bytgon-apps.js — v216 · REGISTRO ÚNICO de lo que hay en Bytgon (estudios, labs, herramientas del panel, servicios)
 * =====================================================================================================================
 * Hasta la v215 esta lista vivía escrita a mano dentro del sidebar del chat (y otra distinta en el compañero). Ahora hay UNA, y de
 * ella salen: el escritorio y el buscador del Inicio (/home.html), «Todo Bytgon» del sidebar y lo que el agente sabe que puede abrir.
 *
 * Cada entrada:  id · t (nombre) · d (para qué sirve, corto) · i (icono de la hoja de la casa, assets/bytgon-icons.svg) · g (grupo)
 * y UNA forma de abrirse:
 *     href → página propia                          tab → pestaña del panel            (desde fuera: /admin.html?tab=…)
 *     act  → acción dentro del chat del panel       (desde fuera: /admin.html?abrir=…; el panel la ejecuta al terminar de cargar)
 * Opcionales:  k (palabras para el buscador) · win (se abre como ventana compañera) · ext (servicio externo, otra web)
 *     star (viene en el escritorio de fábrica) · personal (página del dueño de ESTA instalación, no del producto)
 *
 * Solo se enseña lo que existe: /api/panel?action=boot devuelve qué páginas hay de verdad en esta instalación (una página personal
 * o un lab que no viajó en la semilla no sale). Sin esa respuesta (panel antiguo en memoria) se enseña todo lo que no es personal.
 *
 * API: BytgonApps.groups · .all · .byId(id) · .url(app) → dirección para abrirla desde cualquier página · .inPanel(app)
 *      .list({ exist, personal }) · .search(texto, { exist }) · .defaults() → ids del escritorio de fábrica · .version
 * ===================================================================================================================== */
(function () {
  'use strict';
  if (window.BytgonApps) return;
  var GROUPS = [
    { id: 'chat', t: 'Chat y panel' }, { id: 'dentro', t: 'Dentro del chat' }, { id: 'labs', t: 'Labs' }, { id: 'estudios', t: 'Estudios' },
    { id: 'apps', t: 'Apps y extensiones' }, { id: 'juego', t: 'Juego y dragón' }, { id: 'web', t: 'Web pública' },
    { id: 'servicios', t: 'Servicios Bytgon' }, { id: 'docs', t: 'Documentación' } ];
  var A = [
    /* ── chat y panel ── */
    { id: 'inicio', g: 'chat', t: 'Inicio', d: 'buscador y escritorio', i: 'home', href: '/home.html', k: 'home portada escritorio buscar' },
    { id: 'chat', g: 'chat', t: 'Chat con Bytgon', d: 'el agente', i: 'bot', act: 'chat', k: 'agente conversación hablar preguntar' },
    { id: 'actividad', g: 'chat', t: 'Actividad del agente', d: 'pasos en vivo', i: 'activity', act: 'click:#laToggleTop', k: 'pasos registro' },
    { id: 'contexto', g: 'chat', t: 'Contexto de la respuesta', d: 'qué entra', i: 'lightbulb', act: 'ctx' },
    { id: 'documento', g: 'chat', t: 'Modo documento', d: 'escribir a tus anchas', i: 'file-text', act: 'click:#ccExpand' },
    { id: 'buscar-central', g: 'chat', t: 'Buscar en la central', d: 'Ctrl+K', i: 'search', act: 'search', k: 'archivos grep' },
    { id: 'sitio-visual', g: 'chat', t: 'Editor visual del sitio', d: 'WYSIWYG', i: 'layout-template', tab: 'visual', k: 'web página editar' },
    { id: 'sitio-textos', g: 'chat', t: 'Textos y traducciones', d: 'i18n', i: 'languages', tab: 'i18n', k: 'web idiomas' },
    { id: 'sitio-planes', g: 'chat', t: 'Planes y precios', d: 'Stripe', i: 'credit-card', tab: 'plans' },
    { id: 'sitio-enlaces', g: 'chat', t: 'Enlaces y navegación', d: 'botones, nav, footer', i: 'link', tab: 'links' },
    { id: 'sitio-seo', g: 'chat', t: 'SEO y metadatos', d: '', i: 'search', tab: 'meta' },
    { id: 'sitio-video', g: 'chat', t: 'Vídeo del hero', d: 'portada', i: 'film', tab: 'video' },
    { id: 'sitio-imagenes', g: 'chat', t: 'Imágenes del sitio', d: '', i: 'image', tab: 'images' },
    { id: 'sitio-html', g: 'chat', t: 'Editar HTML', d: 'avanzado', i: 'code-xml', tab: 'raw' },
    { id: 'repo', g: 'chat', t: 'Repo y deploy', d: 'GitHub · Vercel', i: 'git-branch', tab: 'repo' },
    { id: 'galeria', g: 'chat', t: 'Galería de imágenes', d: 'generadas', i: 'image', tab: 'gallery' },
    { id: 'skills', g: 'chat', t: 'Skills', d: 'recetas del agente', i: 'puzzle', tab: 'skills', k: 'habilidades' },
    { id: 'propuestas', g: 'chat', t: 'Propuestas auto-edit', d: 'cambios propuestos', i: 'wand-sparkles', tab: 'proposals' },
    { id: 'tareas-panel', g: 'chat', t: 'Tareas programadas', d: 'cron del agente', i: 'calendar-clock', tab: 'scheduler' },
    { id: 'memoria-panel', g: 'chat', t: 'Memoria viva', d: 'ideas, hechos, notas', i: 'book-open', tab: 'brain' },
    { id: 'vercel-keys', g: 'chat', t: 'Sync Vercel keys', d: 'variables de entorno', i: 'cloud-upload', tab: 'vercel' },
    /* ── dentro del chat ── */
    { id: 'proveedor', g: 'dentro', t: 'Proveedor de IA', d: 'keys y modelo', i: 'cpu', act: 'section:csProviderSection', k: 'modelo clave api' },
    { id: 'nexus-panel', g: 'dentro', t: 'Proveedores & LLMs', d: 'nexus, uso, enrutado', i: 'cpu', act: 'click:#nexusOpenBtn' },
    { id: 'conversaciones', g: 'dentro', t: 'Conversaciones', d: 'guardadas en tu central', i: 'messages-square', act: 'section:csConversationsSection', k: 'historial chats' },
    { id: 'modelos-locales', g: 'dentro', t: 'Modelos locales', d: 'offline · Grid', i: 'hard-drive', act: 'section:csLocalLLMSection' },
    { id: 'genesis', g: 'dentro', t: 'Bytgon Génesis', d: 'modelos originales', i: 'egg', act: 'section:bggSection' },
    { id: 'mcp', g: 'dentro', t: 'Conectores MCP', d: 'herramientas externas', i: 'plug', act: 'section:mcpConnectorsSection', k: 'conectores composio' },
    { id: 'hub', g: 'dentro', t: 'Hub de Conexiones', d: 'apps, packs, suites', i: 'plug-zap', act: 'click:#bhubLauncher' },
    { id: 'redes', g: 'dentro', t: 'Redes sociales', d: 'YouTube, Facebook…', i: 'share-2', act: 'section:csSocialSection', star: 1, k: 'instagram tiktok publicar youtube facebook telegram' },
    { id: 'keys', g: 'dentro', t: 'Keys de herramientas', d: 'Drive, Telegram…', i: 'key-round', act: 'section:csToolKeysSection', k: 'claves' },
    { id: 'opciones', g: 'dentro', t: 'Opciones del chat', d: '', i: 'settings', act: 'section:csOptionsSection', k: 'configuración ajustes' },
    { id: 'terminal-panel', g: 'dentro', t: 'Terminal en el panel', d: 'la misma, al lado del chat', i: 'square-terminal', act: 'section:adkTermSec', k: 'consola shell' },   /* v219 */
    { id: 'pc-control', g: 'dentro', t: 'Control del PC', d: 'puente local', i: 'mouse-pointer-click', act: 'click:#ccPcCtrl' },
    { id: 'pc-carpetas', g: 'dentro', t: 'Carpetas del PC', d: 'tus archivos locales', i: 'folder', act: 'click:#ccPcFolder' },
    { id: 'pc-remoto', g: 'dentro', t: 'Control remoto', d: 'móvil → PC de casa', i: 'radio-tower', act: 'click:#ccPcRelay' },
    { id: 'voz', g: 'dentro', t: 'Hablar por voz', d: 'micrófono', i: 'mic', act: 'click:#ccMic' },
    { id: 'adjuntar', g: 'dentro', t: 'Adjuntar archivos', d: 'imagen, pdf, csv…', i: 'paperclip', act: 'click:#ccAttach' },
    { id: 'ventanas', g: 'dentro', t: 'Escritorio de ventanas', d: 'activar / desactivar', i: 'app-window', act: 'click:#adkToggle' },
    /* ── labs ── */
    { id: 'files', g: 'labs', t: 'Files Lab', d: 'archivos, GitHub, VPS', i: 'folder-tree', href: '/files-lab.html', star: 1, k: 'archivos carpetas subir explorador' },
    { id: 'terminal', g: 'labs', t: 'Terminal', d: 'en directo, sesiones que no se cortan', i: 'square-terminal', href: '/terminal.html', star: 1, k: 'consola shell comandos ssh vps servidor claude code tareas' },   /* v219 · Terminal 2 */
    { id: 'control', g: 'labs', t: 'Control', d: 'en directo: mira, confirma y para lo que Bytgon hace en tus aparatos', i: 'mouse-pointer-click', href: '/pc2.html', k: 'control pc ordenador portatil movil telefono navegador dispositivos emparejar parar pantalla raton teclado voz en directo' },   /* v287 · Control 2 */
    { id: 'launch', g: 'labs', t: 'Launch Lab', d: 'deploys en tu VPS', i: 'rocket', href: '/deploy-lab.html', k: 'desplegar dominios apps' },
    { id: 'tasks', g: 'labs', t: 'Task Lab', d: 'calendario y tablero', i: 'calendar-days', href: '/task-lab.html', star: 1, k: 'tareas programadas cron agenda recordatorios' },
    { id: 'memoria', g: 'labs', t: 'Memoria', d: 'esencial, recuerdos, cerebro y notas', i: 'book-open', href: '/brain.html', star: 1, k: 'recuerdos notas cerebro' },
    { id: 'cerebro', g: 'labs', t: 'Cerebro en vivo', d: 'mira pensar al agente y guíale', i: 'activity', href: '/brain.html?vivo=1#/red', win: 'bytgon-cerebro' },
    { id: 'motor', g: 'labs', t: 'Motor del agente', d: 'cómo trabaja y cuánto gasta', i: 'cog', href: '/motor.html', k: 'coste gasto caché tope' },
    { id: 'semilla', g: 'labs', t: 'Semilla Lab', d: 'réplicas y updates', i: 'egg', href: '/seed-lab.html', k: 'actualizar publicar instalar' },
    { id: 'base', g: 'labs', t: 'Bytgon Base', d: 'backend de tus apps', i: 'database', href: '/base-lab.html', k: 'base de datos tablas' },
    { id: 'browser', g: 'labs', t: 'Browser', d: 'navegador de Bytgon', i: 'globe', href: '/browser-lab.html', star: 1, k: 'navegar web internet' },
    { id: 'dragon', g: 'labs', t: 'Avatar Lab', d: 'identidad, poses con vídeo, evolución', i: 'bytgon-dragon', href: '/avatar-lab.html', k: 'avatar dragon dragón mascota evolución evolucionar pose vídeo ficha' },   /* v220 · Avatar Lab 2 */
    { id: 'curriculum', g: 'labs', t: 'Currículum del agente', d: 'lo que ha demostrado, con pruebas', i: 'briefcase', href: '/avatar-lab.html#/curriculum', k: 'curriculum currículo cv habilidades skills experiencia nivel rango linkedin trabajo demostrado' },   /* v221 · Avatar Lab 2, parte 2 */
    { id: 'carta', g: 'labs', t: 'Carta del avatar', d: 'se descarga y se comparte viva', i: 'contact', href: '/avatar-lab.html#/carta', k: 'carta tarjeta card cromo compartir exportar imprimir ilustración enlace viva' },
    { id: 'dragon-niveles', g: 'labs', t: 'Niveles y medallas', d: 'el laboratorio clásico del dragón', i: 'medal', href: '/avatar-lab-classic.html', k: 'dragon lab nivel niveles medallas pericia xp' },
    { id: 'pixel', g: 'labs', t: 'Pixel Lab', d: 'dragón pixel-art', i: 'gamepad-2', href: '/pixel-lab.html' },
    { id: 'escudo', g: 'labs', t: 'Escudo', d: 'seguridad de la casa', i: 'shield', href: '/shield.html', k: 'seguridad cortafuegos' },
    { id: 'instalador', g: 'labs', t: 'Instalador', d: 'tu acceso y las opciones avanzadas', i: 'package', href: '/setup.html', k: 'configurar instalación setup dominio https correo claves' },
    { id: 'pase', g: 'labs', t: 'Pase de casa', d: 'quién puede entrar', i: 'ticket', href: '/pase.html', k: 'entrar dispositivos accesos correos contraseña google seguridad sesión cerrar actividad' },   /* v222 · la puerta de entrada */
    { id: 'movil', g: 'labs', t: 'Emparejar otro aparato', d: 'con un código QR', i: 'smartphone', href: '/mobile-pair.html', k: 'emparejar móvil teléfono tableta ordenador qr código cámara app' },
    { id: 'diagnostico', g: 'labs', t: 'Diagnóstico', d: 'tu aparato, toques y micrófono', i: 'stethoscope', href: '/diagnostico.html', k: 'prueba táctil voz' },
    { id: 'velocidad', g: 'labs', t: 'Medidor de velocidad', d: 'test real', i: 'zap', href: '/test-velocidad.html' },
    /* ── estudios ── */
    { id: 'plataformas', g: 'estudios', t: 'Mis plataformas', d: 'Tu cuenta Bytgon: saldo y gasto, lo creado (también en ai.bytgon.com) y tu chat de soporte', i: 'wallet', href: '/plataformas.html', k: 'saldo recargar cuenta api ai chat soporte creaciones bandeja clientes' },
    { id: 'proveedores', g: 'estudios', t: 'Proveedores', d: 'Bytgon Router, cuentas, modelos, medios, enrutado, gasto y salud', i: 'plug', href: '/nexus.html', star: 1, k: 'nexus keys modelos router chatgpt' },
    { id: 'imagen', g: 'estudios', t: 'Image Studio', d: 'vectores, píxeles, texto e IA en un lienzo', i: 'palette', href: '/image-studio.html', star: 1, k: 'imágenes diseño dibujar' },
    { id: 'video', g: 'estudios', t: 'Video Studio', d: 'corte a fotograma, capas, color, subtítulos y render fiel', i: 'clapperboard', href: '/video-studio.html', star: 1, k: 'vídeo editor reels' },
    { id: 'musica', g: 'estudios', t: 'Music Studio', d: 'DAW: afinación 432/440, piano roll, rack, mixer', i: 'music', href: '/music-studio.html', star: 1, k: 'música canción audio' },
    { id: '3d', g: 'estudios', t: '3D Studio', d: 'modelado y motor', i: 'box', href: '/3d-studio.html' },
    { id: 'analytics', g: 'estudios', t: 'Analytics', d: 'visitas, grabaciones y por qué, de tus webs', i: 'chart-bar', href: '/analytics.html', star: 1, k: 'estadísticas visitas' },
    { id: 'blog', g: 'estudios', t: 'Blog', d: 'el blog dentro de tus webs: escribir, SEO e IA, medir', i: 'newspaper', href: '/blog.html', star: 1, k: 'artículos noticias' },
    { id: 'gestoria', g: 'estudios', t: 'Gestoría', d: 'facturas, impuestos, calendario fiscal, buscador legal y firma', i: 'landmark', href: '/gestoria.html', star: 1, k: 'facturas impuestos legal' },
    /* ── apps y extensiones ── */
    { id: 'companion', g: 'apps', t: 'Pixel Companion', d: 'Chrome · bookmarklet', i: 'blocks', href: '/downloads/bytgon-bookmarklet.html' },
    { id: 'desktop', g: 'apps', t: 'Bytgon Desktop', d: 'carpeta desktop/ del repo', i: 'monitor', href: '/files-lab.html#/c/project/desktop' },
    { id: 'app-movil', g: 'apps', t: 'App móvil', d: 'conectarla con un código', i: 'smartphone', href: '/mobile-pair.html' },
    { id: 'telegram', g: 'apps', t: 'Telegram', d: 'Bytgon en tu bolsillo', i: 'brand-telegram', act: 'section:csToolKeysSection' },
    { id: 'drive', g: 'apps', t: 'Google Drive', d: 'subidas desde el chat', i: 'brand-googledrive', act: 'section:csToolKeysSection' },
    /* ── juego y dragón ── */
    { id: 'world', g: 'juego', t: 'Bytgon World', d: 'conectar el juego', i: 'gamepad-2', href: '/juego.html', personal: 1 },
    { id: 'dragon-pixel', g: 'juego', t: 'Dragón pixel', d: '', i: 'bytgon-dragon', href: '/dragon-pixel.html', personal: 1 },
    { id: 'dragon-player', g: 'juego', t: 'Dragon Player', d: '', i: 'play', href: '/dragon-player.html', personal: 1 },
    /* ── web pública ── */
    { id: 'web', g: 'web', t: 'Tu web', d: 'la portada pública', i: 'globe', href: '/index.html', personal: 1 },
    /* ── servicios ── */
    { id: 'router', g: 'servicios', t: 'API Router', d: 'api.bytgon.com', i: 'route', href: 'https://api.bytgon.com', ext: 1, k: 'saldo modelos api' },
    { id: 'ai', g: 'servicios', t: 'Bytgon AI', d: 'ai.bytgon.com', i: 'sparkles', href: 'https://ai.bytgon.com', ext: 1, k: 'crear vídeo imagen' },
    { id: 'chat-bytgon', g: 'servicios', t: 'Bytgon Chat', d: 'chat.bytgon.com', i: 'message-circle', href: 'https://chat.bytgon.com', ext: 1, k: 'soporte atención clientes' },
    /* ── documentación ── */
    { id: 'esquema', g: 'docs', t: 'Esquema completo v183', d: 'todo lo que hay', i: 'map', href: '/BYTGON_ESQUEMA_v183.md' },
    { id: 'mapa', g: 'docs', t: 'Mapa maestro', d: 'arquitectura y guía', i: 'book', href: '/BYTGON_MAPA_MAESTRO.md' },
    { id: 'changelogs', g: 'docs', t: 'Changelogs', d: 'la historia (Files Lab)', i: 'scroll-text', href: '/files-lab.html#/buscar/project/CHANGELOG' }
  ];
  var BY = {}; A.forEach(function (a) { BY[a.id] = a; });
  var norm = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); };
  /* el archivo local que hace falta para que la entrada exista en esta instalación ('' = siempre existe: acciones del panel, servicios) */
  function file(a) { if (!a || !a.href || a.ext) return ''; var p = String(a.href).split(/[?#]/)[0].replace(/^\/+/, ''); return p; }
  /* ¿existe? `exist` = { 'files-lab.html': true, … } tal como lo devuelve /api/panel?action=boot (sin él: todo lo que no es personal) */
  function exists(a, exist) { var f = file(a); if (!f) return true; if (!exist) return !a.personal; return !!exist[f]; }
  function inPanel(a) { return !!(a && (a.act || a.tab)); }
  /* dirección para abrir la entrada desde CUALQUIER página */
  function url(a) {
    if (!a) return '/admin.html?chat=1';
    if (a.href) return a.href;
    if (a.tab) return '/admin.html?tab=' + encodeURIComponent(a.tab);
    if (a.act === 'chat') return '/admin.html?chat=1';
    return '/admin.html?abrir=' + encodeURIComponent(a.id);
  }
  function list(o) { o = o || {}; return A.filter(function (a) { return exists(a, o.exist) && (o.personal !== false || !a.personal); }); }
  /* buscador: todas las palabras de la consulta tienen que estar en nombre + descripción + palabras + grupo; primero lo que empieza igual */
  function search(q, o) {
    var words = norm(q).split(/\s+/).filter(Boolean); if (!words.length) return [];
    var G = {}; GROUPS.forEach(function (g) { G[g.id] = g.t; });
    var out = [];
    list(o).forEach(function (a) {
      var name = norm(a.t), hay = name + ' ' + norm(a.d) + ' ' + norm(a.k) + ' ' + norm(G[a.g]);
      /* v255 · con la interfaz en inglés también se busca por los nombres traducidos */
      var I18 = window.BytgonI18n; if (I18 && I18.lang === 'en') { var en = norm(I18.t(a.t || '')); hay += ' ' + en + ' ' + norm(I18.t(a.d || '')) + ' ' + norm(I18.t(G[a.g] || '')); if (en.indexOf(words[0]) >= 0 && name.indexOf(words[0]) < 0) name = en; }
      for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return;
      var score = name.indexOf(words[0]) === 0 ? 0 : name.indexOf(words[0]) > 0 ? 1 : 2; if (a.href && !a.ext) score -= 0.5;
      out.push({ a: a, s: score });
    });
    out.sort(function (x, y) { return x.s - y.s; });
    return out.map(function (x) { return x.a; });
  }
  function defaults() { return A.filter(function (a) { return a.star; }).map(function (a) { return a.id; }); }
  window.BytgonApps = { version: '216', groups: GROUPS, all: A, byId: function (id) { return BY[id] || null; }, url: url, file: file, exists: exists, inPanel: inPanel, list: list, search: search, defaults: defaults,
    files: function () { var s = {}; A.forEach(function (a) { var f = file(a); if (f) s[f] = 1; }); return Object.keys(s); } };
})();
