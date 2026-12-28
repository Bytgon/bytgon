/* assets/bytgon-manifest.js — 🐲 EL MANIFIESTO DE BYTGON (v164)
 * ====================================================================
 * EL ÚNICO ORIGEN DE VERDAD sobre qué es cada archivo del proyecto:
 *
 *   'system'   → el CUERPO del agente: sin esto Bytgon no funciona.
 *                Protegido: los labs lo marcan con 🐲 y avisan al borrar.
 *   'secret'   → secretos y llaves (.env, tokens, identidad local).
 *                JAMÁS viajan en ninguna semilla/zip.
 *   'runtime'  → datos vivos personales (chats, memoria, media generada).
 *   'heavy'    → peso muerto (node_modules, backups, zips, builds…).
 *   'optional' → grupos que se eligen al replicar (web, desktop, móvil,
 *                companion, motores de vídeo, docs, changelogs, modelos
 *                entrenados, skills aprendidas, proyectos creativos).
 *   'otros'    → sin clasificar: visible en 🥚 Semilla Lab para revisarlo
 *                (por privacidad, NO viaja en las semillas por defecto).
 *
 * v223 · LO RETIRADO. Un archivo que deja de ser parte de Bytgon se apunta en
 * RETIRED (abajo) con las huellas de las versiones que llegaron a viajar. Desde
 * entonces: no entra en ninguna semilla ni actualización, pierde la etiqueta 🐲
 * y cada instalación lo GUARDA APARTE en .archivo/ (lib/retirados.js) — solo si
 * su contenido es exactamente el que se repartió: lo que el dueño cambió, no se
 * toca. classify() le conserva la categoría de siempre y añade `retired: true`.
 *
 * Lo usan: 🥚 Semilla Lab (lib/replica-engine.js + api/replica.js) para
 * replicar Bytgon, y los árboles de la casa (files-lab, admin, brain)
 * para la etiqueta 🐲 «archivo del sistema — no borrar».
 *
 * UMD sin dependencias: <script> en el navegador (window.BytgonManifest)
 * y require()/createRequire en Node. Un solo archivo, cero duplicación.
 * Regla de oro al añadir funciones nuevas a Bytgon: si creas un archivo
 * de sistema, añádelo aquí (o cae en 'otros' y las semillas no lo llevan).
 * ==================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module && module.exports) module.exports = factory();
  else if (root) root.BytgonManifest = factory();
})(typeof globalThis !== 'undefined' ? globalThis : (typeof self !== 'undefined' ? self : this), function () {
  'use strict';

  var VERSION = 252;   /* v252: la semilla pública (licencia, avisos y documentos del proyecto son del sistema, instaladores/, los changelogs y las herramientas de desarrollo dejan de viajar de fábrica, y 78 retirados más) · v227: más nombres de credencial y seis retirados más · v223: lo retirado (RETIRED) y los nombres de credencial · v170: registro de 🚀 actualizaciones (abajo, junto a SYS_PREFIX) */

  /* ------------------ grupos opcionales (elegibles al replicar) ------------------ */
  /* def = incluido por defecto en cada preset: clean (🌍 oficial), friend (🎁), backup (💾) */
  var GROUPS = {
    companion:  { emoji: '🧩', label: 'Extensión Companion (Chrome)', desc: 'Bytgon en cualquier pestaña del navegador.', def: { clean: true,  friend: true,  backup: true } },
    docs:       { emoji: '📚', label: 'Documentación y guías',        desc: 'Mapa maestro, guías de usuario, READMEs.',   def: { clean: true,  friend: true,  backup: true } },
    changelogs: { emoji: '📜', label: 'Changelogs (la historia)',     desc: 'Todos los CHANGELOG_v… — el diario del proyecto. (v252: de fábrica ya no viajan; enciéndelos aquí si los quieres llevar.)', def: { clean: false, friend: false, backup: true } },
    web:        { emoji: '🌐', label: 'Web pública propia',           desc: 'index.html, main.js y media del sitio (marca personal). Sin ella, la semilla genera una portada genérica de Bytgon.', def: { clean: false, friend: false, backup: true } },
    desktop:    { emoji: '💻', label: 'Bytgon Desktop (shell)',       desc: 'El escritorio .exe/.app (sin node_modules ni dist).', def: { clean: false, friend: false, backup: true } },
    mobile:     { emoji: '📱', label: 'Plantillas móvil',             desc: 'Plantillas Android/iOS y emparejamiento.',   def: { clean: true,  friend: true,  backup: true } },
    videoengine:{ emoji: '🎬', label: 'Motor de vídeo opcional (experimentos)', desc: 'Los laboratorios del motor de vídeo opcional (carpetas de la raíz).', def: { clean: false, friend: false, backup: true } },
    modelos:    { emoji: '🥚', label: 'Modelos Génesis entrenados',   desc: 'Los .bytgon con lo aprendido (tu linaje es personal; las SEMILLAS de saberes .md siempre van).', def: { clean: false, friend: false, backup: true } },
    aprendidas: { emoji: '🎓', label: 'Skills aprendidas',            desc: 'Recetas que TU agente destiló de tus tareas.', def: { clean: false, friend: false, backup: true } },
    creativo:   { emoji: '🎨', label: 'Proyectos creativos propios',  desc: 'Juego, dragón azul, guiones, blog, ideas, pruebas…', def: { clean: false, friend: false, backup: true } },
    /* v252 · lo que no hace falta para USAR Bytgon deja de viajar de fábrica (sigue en el respaldo; se enciende aquí) */
    desarrollo: { emoji: '🧪', label: 'Herramientas de desarrollo',   desc: 'Bancos de pruebas, guiones de parches de cada versión, generadores, copias antiguas y documentos internos o de versiones pasadas. No hacen falta para usar Bytgon.', def: { clean: false, friend: false, backup: true } },
    flujos:     { emoji: '🐙', label: 'Flujos de GitHub Actions del agente', desc: 'El corredor de tareas del agente y la plantilla de APK del 3D Studio, para quien guarda su Bytgon en SU repositorio de GitHub. En un ordenador o en un servidor no hacen falta.', def: { clean: false, friend: false, backup: true } },
  };

  /* ------------------ utilidades de patrón ------------------ */
  function norm(p) { return String(p || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''); }
  function seg0(p) { var i = p.indexOf('/'); return i < 0 ? p : p.slice(0, i); }
  function underAny(p, prefixes) {
    for (var i = 0; i < prefixes.length; i++) {
      var x = prefixes[i];
      if (p === x || p.indexOf(x + '/') === 0) return true;
    }
    return false;
  }
  function hasSeg(p, segs) {
    var parts = p.split('/');
    for (var i = 0; i < parts.length; i++) if (segs.indexOf(parts[i]) >= 0) return true;
    return false;
  }

  /* ------------------ las listas (curadas a mano, v164) ------------------ */

  var SECRET_EXACT = ['.env'];
  var SECRET_PREFIX = ['.skills', 'memory/.desktop', '.bytgon-sync/proxy.secret'];
  /* v223 · un archivo que SE LLAMA como una credencial no viaja, esté en la carpeta que esté (un testigo de una cuenta personal
     viajó meses dentro de una skill). Nombres exactos y extensiones de llave; `tokens.json` (colores de un diseño) no entra. */
  var SECRET_NAME_RE = /(^|\/)(token|credentials?|credenciales|client_secret[^\/]*|service[-_]?account[^\/]*)\.(json|ya?ml|txt)$|(^|\/)(id_(rsa|dsa|ecdsa|ed25519)[^\/]*|\.npmrc|\.netrc|\.pgpass|\.htpasswd)$|\.(pem|key|p12|p8|pfx|jks|keystore|mobileprovision|kdbx|ovpn)$|(^|\/)[^\/]*(session|sesion|secret|credential|keystore|cookies?)[^\/]*\.(b64|base64)$/i;   /* v227: + llaves de firma de apps y sesiones guardadas en base64 (una viajó meses en .github/) */


  var HEAVY_SEGS = ['node_modules', '.git', '_backups', 'updates', '.bytgon-video'];
  var HEAVY_PREFIX = [
    'versiones', 'downloads', 'builds', 'builds-ios', 'ios-builds', 'android-builds',
    'unity-ar-build', 'desktop/dist', 'desktop/node_modules', 'desktop/build-core',
    'desktop/build-node', 'assets/mobile-builds', 'assets/webs', 'assets/apps',
    'bytgon_vps_2026-07-21', '_PAQUETE_v65_GRID_FEDERADO', 'fable-method-main',
    '.archivo', /* v223 · lo guardado aparte: no se sirve, no se recorre y no viaja en ningún preajuste (tampoco en el respaldo) */
  ];
  var HEAVY_RE = [/^bytgon_v\d+.*(_SOLO_ARCHIVOS_CAMBIADOS|_UPDATE)/i, /\.zip$/i,
    /(^|\/)android\/(app\/)?build(\/|$)/i, /(^|\/)\.gradle(\/|$)/i,
    /\.(apk|aab|ipa)$/i,
    /^(HAZ_UPDATE|ARREGLA)[\w.\-]*\.bat$/i];

  var RUNTIME_PREFIX = [
    'history', 'memory', 'data', '.bytgon-sync', '.files-lab', 'tmp', 'temp', 'opt',
    'patch', 'research', '3d', 'music',
    'assets/generated', 'assets/3d', 'assets/music', 'assets/avatars', 'assets/uploads',
    'assets/dragons', 'assets/raperas', 'assets/testimonials',
  ];
  var RUNTIME_EXACT = ['bytgon-api.local.json', 'domain-auto.last.json', '_meta.json', 'aaae.txt', 'hqxwtdmn.gif'];

  /* --- grupos opcionales --- */
  var G_WEB_EXACT = ['index.html', 'main.js', 'thanks.html',
    'nuez.png', 'favicon_antiguo.ico'];
  var G_WEB_PREFIX = ['blog', 'images', 'assets/services', 'assets/growth', 'assets/steps', 'assets/logos'];

  var G_DESKTOP_PREFIX = ['desktop', 'desktop-3d', 'desktop-build'];
  var G_DESKTOP_EXACT = ['README_DESKTOP.md', '.github/workflows/build-desktop-exe.yml' /* v252 · compila el escritorio: sin su código no puede funcionar */];

  var G_MOBILE_PREFIX = ['mobile', 'android-template'];
  var G_MOBILE_EXACT = ['AndroidManifest.xml', 'README_MOBILE.md'];

  var G_COMPANION_PREFIX = ['extension'];
  var G_COMPANION_EXACT = ['README_BYTGON_COMPANION.md'];

  var G_VIDEOENGINE_PREFIX = ['remotion', 'remotion-engine', 'remotion-test', 'remotion-dragon-v1'];

  var G_MODELOS_RE = [/^models\/bytgon-genesis\/.*\.bytgon$/i, /^models\/bytgon-genesis\/eggs\//i];

  var G_APRENDIDAS_PREFIX = ['skills/aprendidas'];

  var G_CREATIVO_EXACT = ['juego.html', 'prueba-fuente-bytgon.html',
    'prueba-fuente-bytgon2.html', 'test-velocidad.html', 'UAL1_Standard.glb'];
  var G_CREATIVO_PREFIX = ['guiones', 'ideas', 'mejoras', 'prompts', 'bytgon-game-world'];

  var G_DOCS_RE = [/^BYTGON_[A-Z0-9_]+\.md$/, /^README[\w.\-]*\.md$/i, /^LEEME[\w.\-]*\.md$/i,
    /^(ADMIN_SETUP|SHIELD_SETUP|FUENTES_SONIDO_LIBRE|PLUGINS_GRATIS_PRO|PROGRESIONES_MAESTRAS)\.md$/];
  var G_DOCS_PREFIX = ['docs'];

  var G_CHANGELOG_RE = [/^CHANGELOG[\w.\-]*\.md$/i, /^CAMBIOS[\w.\-]*\.md$/i, /^PATCH_v[\w.\-]*\.diff$/i];

  /* v252 · DESARROLLO. De scripts/ solo es SISTEMA lo que una instalación necesita para funcionar: lo llama el servidor, una página,
     un instalador o una skill que viaja. Todo lo demás de scripts/ (bancos de pruebas, guiones de parches de cada versión,
     simuladores, generadores) es del grupo «desarrollo», apagado de fábrica. Para que un guion NUEVO viaje hay que apuntarlo aquí
     (si algo vivo nombra un guion que no viaja, la construcción de la semilla pública se para y lo dice). */
  var SCRIPTS_SISTEMA = [
    'scripts/instalar-bytgon.sh', /* el instalador de servidor: lo llaman instaladores/instalar.sh, api/replica.js (?action=instalador) y las guías del Semilla Lab y de la entrada */
    'scripts/plantar-bytgon.sh', /* plantar un Bytgon en otro servidor (lib/plantar.js lo envía) */
    'scripts/aplicar-update.sh', /* el reinicio desacoplado del actualizador (lib/updater.js lo lanza) */
    'scripts/otro-bytgon.sh', /* v271 · otro Bytgon en el mismo servidor, cada uno en su contenedor (lo llaman instaladores/instalar.sh --nombre y las guías) */
    'scripts/contenedor-entrada.sh', /* v271 · el vigilante de un Bytgon que vive en un contenedor (lo usan los contenedores de otro-bytgon.sh y los de Bytgon Hosting) */
    'scripts/direcciones.mjs', /* v272 · las direcciones que atiende este Bytgon, desde la consola (lo proponen la página 421 de lib/dr-hosts.js y el Pase de casa) */
    'scripts/retirar.mjs', /* «guardar aparte» desde la consola (lo proponen el Semilla Lab y lib/retirados.js) */
    'scripts/bytgon-domain.sh', /* los dominios desde la consola (envuelve lib/domain-cli.mjs; lo proponen Setup y api/domain-register.js) */
    'scripts/bytgon-add-domain.sh', /* añadir un dominio (lo ejecuta api/admin-domain-add.js) */
    'scripts/bytgon-analytics-inject.sh', /* el ayudante con permisos de Analytics (lo lanza lib/an-sites.js) */
    'scripts/bytgon-blog-inject.sh', /* el ayudante con permisos del Blog (lo lanza lib/bl-sites.js) */
    'scripts/bvs-render.mjs', /* el proceso de render del Video Studio (lo lanza lib/video-queue.js) */
    'scripts/flp2bytgon.py', /* importar proyectos .flp en el Music Studio (lo lanza api/_music-legacy.js) */
    'scripts/gen-music-pack.mjs', /* genera el pack de sonidos del Music Studio (la propia API pide lanzarlo si falta) */
    'scripts/build-sfz-from-notes.mjs', /* instrumento desde notas sueltas (lo usa la skill del Music Studio, que viaja) */
    'scripts/install-local-llm-vps.sh', /* modelos locales en el servidor (lo proponen el panel y api/local-llm.js) */
    'scripts/sg4-firma.mjs', /* la firma de las actualizaciones desde la consola (v254): crear la clave de quien publica, su respaldo, ver el estado y comprobar un paquete (lo proponen lib/sg-firma.js y la guía del Semilla Lab) */
  ];
  /* copias antiguas que nadie carga, y documentos internos o de versiones pasadas (lo vigente está en los README de cada pieza) */
  var G_DESARROLLO_PREFIX = [
    'assets/api', 'assets/lib', 'assets/scripts', 'assets/skills', 'assets/remotion-engine', 'icons',
  ];
  var G_DESARROLLO_EXACT = [
    'BYTGON_MAPA_MAESTRO.md', 'docs/INTEGRATION_v42.md', 'README_INSTALLER.md', 'README_VPS.md', 'README_AUTO_DOMAIN.md',
    'README_DOMINIOS_API_AUTO.md', 'AndroidManifest.xml',
  ];
  function isDesarrollo(p) {
    if (p.indexOf('scripts/') === 0) return SCRIPTS_SISTEMA.indexOf(p) < 0;
    return G_DESARROLLO_EXACT.indexOf(p) >= 0 || underAny(p, G_DESARROLLO_PREFIX);
  }
  /* v252 · FLUJOS de GitHub Actions que solo sirven en el repositorio privado de quien guarda su Bytgon en GitHub */
  var G_FLUJOS_EXACT = [
    '.github/workflows/agent-task.yml', '.github/workflows/build-apk-template.yml',
  ];

  /* --- sistema --- */
  var SYS_EXACT = [
    'THIRD_PARTY_LICENSES.md', /* v178: licencias de terceros (Lucide ISC) — viaja siempre con el código */
    'assets/bytgon-icons.svg', /* v182: hoja de iconos de línea horneados (sin ella no se ve ningún icono) */
    'assets/bytgon-brands.svg', /* v200: hoja de logos de fabricantes (proveedores y modelos en el selector, Nexus y keys); sin ella la semilla no ve ningún logo */
    'assets/bytgon-ui.js', 'assets/bytgon-ui.css', /* v200: capa de interfaz adaptable del panel (barras, compositor, cajón, ventanas en móvil) — .js ya es sistema por regla; se registran explícitos */
    'server.js', 'package.json', 'package-lock.json', 'vercel.json', '.gitignore',
    /* v171 · resolutor único de imagen (chat + Image Studio + Dragon Lab); lib/ ya es sistema, se registra explícito */
    'lib/image-gen.js',
    'server.patch.js', 'server.shield.js', 'shield-middleware.js', 'bytgon-api.json',
    'bytgon-bridge.js', 'bytgon-bridge.cjs', 'bytgon-bridge.bat', 'bytgon-bridge.command',
    '3d-studio.js', 'music-studio.js',
    /* v195 · Bytgon Analytics 2: panel, vistas, gráficos, script v3, grabador, motor lib/an-* y ayudante de inyección */
    'analytics.html', 'assets/analytics.js', 'assets/analytics-views.js', 'assets/analytics-viz.js', 'assets/analytics.css', 'assets/bytgon-a.js', 'assets/bytgon-r.js', 'scripts/bytgon-analytics-inject.sh',
    'lib/an-util.js', 'lib/an-ua.js', 'lib/an-geo.js', 'lib/an-store.js', 'lib/an-query.js', 'lib/an-sites.js', 'lib/an-alerts.js', 'lib/an-demo.js', 'api/analytics.js', 'api/analytics-collect.js', 'api/analytics-live.js', 'api/analytics-snapshot.js', 'api/analytics-public.js', 'README_ANALYTICS.md',
    'blog.html', 'assets/blog.js', 'assets/blog-editor.js', 'assets/blog-views.js', 'assets/blog.css', 'assets/bytgon-blog-nav.js', 'lib/bl-util.js', 'lib/bl-i18n.js', 'lib/bl-blocks.js', 'lib/bl-store.js', 'lib/bl-media.js', 'lib/bl-seo.js', 'lib/bl-skin.js', 'lib/bl-feeds.js', 'lib/bl-sites.js', 'lib/bl-render.js', 'lib/bl-notify.js', 'lib/bl-scheduler.js', 'lib/bl-ai.js', 'lib/bl-health.js', 'lib/bl-import.js', 'lib/bl-perf.js', 'lib/bl-demo.js', 'api/blog.js', 'api/blog-public.js', 'scripts/bytgon-blog-inject.sh',
    /* v197 · Image Studio 2: kit de estudio, motor del lienzo, plantillas, iconos de editor y librerías vendorizadas */
    'assets/image-studio.css', 'assets/bytgon-studio-icons.svg', 'lib/image-templates.js', 'README_IMAGE_STUDIO.md', 'scripts/st-test-lib.mjs',
    /* v198 · Video Studio 2: editor, compositor, compilador ffmpeg, cola de render y fuentes web */
    'video-render.html', 'assets/video-studio.css', 'assets/fonts/fonts.css', 'README_VIDEO_STUDIO.md', 'api/video-studio.js', 'lib/video-model.js', 'lib/video-graph.js', 'lib/video-png.js', 'lib/video-headless.js', 'lib/video-mask.js', 'lib/video-analysis.js', 'lib/video-layers.js', 'lib/video-queue.js', 'lib/video-templates.js', 'lib/video-store.js', 'lib/video-media.js', 'lib/video-ops.js', 'scripts/bvs-render.mjs',
    /* v199 · Music Studio 2: página de render, estilos, API antigua auxiliar, modelo, almacén, render, bancos */
    'music-render.html', 'assets/music-studio.css', 'README_MUSIC_STUDIO.md', 'api/_music-legacy.js', 'lib/music-model.js', 'lib/music-store.js', 'lib/music-render.js', 'scripts/test-bytgon-music-studio.mjs', 'scripts/test-bytgon-music-studio-chrome.mjs', 'scripts/st-music-model-test.mjs', 'scripts/st-music-fidelity.mjs',
    /* v201 · Bytgon Gestoría: gestoría, legal y finanzas (página, firma pública, service worker, manifiesto PWA, estilos, API, motor lib/ge-*, bancos, docs) */
    'tasklab-sw.js', 'README_TASK_LAB.md', /* v202 · Task Lab 2 (el resto va por los prefijos api/, lib/, scripts/ y assets/tasklab) */
    'motor.html', 'README_MOTOR.md', /* v204 · Motor 2 (el motor del agente; el resto va por los prefijos api/, lib/ y scripts/) */
    'README_PROVEEDORES.md', /* PV209 */ /* v209 · Proveedores 3: lib/pv-caps.js, pv-media.js, pv-video.js y pv-guide.js entran por el prefijo lib/pv- */ /* PV207 */ /* v207 · Proveedores 2 (suite nexus.html + assets/nexus; motor lib/pv-*.js y api/nexus.js por los prefijos) */
    'brain-classic.html', 'README_MEMORIA.md', /* v205 · Memoria 2 (suite brain.html + assets/memoria; motor lib/mm-*.js y api/memory.js por los prefijos) */
    'gestoria.html', 'gestoria-firma.html', 'gestoria-sw.js', 'gestoria.webmanifest', 'assets/gestoria.css', 'README_GESTORIA.md', 'api/gestoria.js', 'lib/ge-actions.js', 'lib/ge-ai.js', 'lib/ge-bank.js', 'lib/ge-calendar.js', 'lib/ge-docs.js', 'lib/ge-export.js', 'lib/ge-fx.js', 'lib/ge-invoice.js', 'lib/ge-legal.js', 'lib/ge-model.js', 'lib/ge-notify.js', 'lib/ge-packs.js', 'lib/ge-pdf.js', 'lib/ge-print.js', 'lib/ge-scheduler.js', 'lib/ge-store.js', 'lib/ge-webpush.js',
    'scripts/ge-model-test.mjs', 'scripts/test-bytgon-gestoria.mjs', 'scripts/test-bytgon-gestoria-chrome.mjs', 'scripts/ge-build-base-packs.mjs', 'scripts/ge-build-icons.mjs',
    'favicon.ico', 'apple-touch-icon.png', 'bytgon-logo.png', 'bvs-fonts.css',
    'assets/bytgon-mark.svg', 'assets/bytgon-favicon.png', 'assets/bytgon-icon-192.png', 'assets/bytgon-icon-512.png', 'assets/bytgon.webmanifest', 'README_INICIO.md', 'README_AVATAR_LAB.md', /* v220 */ 'README_TERMINAL.md', /* v219 */ 'README_FILES_LAB.md', /* v218 */ /* v216 · el logo oficial (el mismo de api, ai y chat), la app instalable y la guía del Inicio */
    /* el arte vivo del dragón (la mascota es parte del agente) */
    'assets/dragon.png', 'assets/dragon-cursor.gif', 'assets/dragon_animado.gif', 'assets/dragon_frame2.jpg',
    'assets/hola_design.svg',
    /* v167 · el HUEVO real del dragón: respaldo universal del avatar (api/asset.js) */
    'memory/avatars/bytgon_sphere.png', 'assets/dragons/bytgon_sphere.png', 'assets/dragons/egg.svg',
    /* v252 · la semilla pública: la licencia, sus avisos y los documentos del proyecto viajan SIEMPRE con el código */
    'LICENSE', 'NOTICE', 'MARCA.md', 'TRADEMARKS.md', 'SECURITY.md', 'CONTRIBUTING.md', 'CONTRIBUTING.es.md', 'CODE_OF_CONDUCT.md', 'CODE_OF_CONDUCT.es.md',
  ];
  var SYS_HTML = [
    'admin.html', 'files-lab.html', 'files-lab-classic.html', /* v218 · Files Lab 2 (el de siempre queda como «versión clásica») */ 'deploy-lab.html', 'deploy-lab-classic.html', /* v229 · Launch Lab 2 (la de siempre queda como «versión clásica») */ 'plataformas.html', /* v236 · Mis plataformas */ 'base-lab.html', 'base-lab-classic.html', /* v230 · Base Lab 2 (la de siempre queda como «versión clásica») */ 'seed-lab.html', 'seed-lab-classic.html', /* v227 · Semilla Lab 2 (la de siempre queda como «versión clásica») */
    'task-lab.html', 'nexus.html', /* v207 */ 'motor.html', /* v204 */ 'avatar-lab.html', 'pixel-lab.html', 'brain.html', 'brain-classic.html', /* v205 */ 'browser-lab.html',
    'image-studio.html', 'music-studio.html', 'video-studio.html', '3d-studio.html', 'analytics.html', 'blog.html', 'gestoria.html', 'gestoria-firma.html', /* v201 */
    'mobile-pair.html', 'setup.html', 'pase.html', 'shield.html', 'diagnostico.html', 'home.html', /* v216 · Inicio */ 'terminal.html', /* v219 · Terminal 2 */ 'pc2.html', /* v287 · Control 2: ver y manejar tus aparatos */ 'avatar-lab-classic.html', /* v220 · Avatar Lab 2: el laboratorio de antes (niveles y medallas) */ 'carta.html', /* v221 · la carta viva del avatar (pública por enlace) */ 'legal.html', /* v252 · avisos legales: licencia, atribución, sin garantía y dónde está el código (página estática) */
    'admin-check.html', 'admin-iconos.html', 'files-lab-iconos.html', 'preview-iconos-fase1.html',
    'dragon-editor.html', 'dragon-player.html', 'dragon-pixel.html',
  ];
  var SYS_PREFIX = [
    'api', 'lib', 'scripts', '.github', 'fonts', 'icons',
    'instaladores', /* v252 · los instaladores públicos: ordenador (Linux, macOS, Windows), servidor y Termux */
    'models/bytgon-cc',
    'assets/firebase', 'assets/fonts', 'assets/lib', 'assets/api', 'assets/scripts',
    'assets/skills', 'assets/branding', 'assets/css-pixelart', 'assets/remotion-engine',
    'assets/image-studio', 'assets/studio-kit', 'assets/vendor', 'assets/models', 'assets/fonts-ot', 'lib/vendor', /* v197 · estudios */
    'assets/video-studio', /* v198 · Video Studio 2 */
    'assets/music-studio', /* v199 · Music Studio 2 */
    'assets/gestoria', /* v201 · Bytgon Gestoría (módulos, vistas, packs de países) */
    'assets/home', /* v216 · Inicio (buscador + escritorio) */
    'assets/files', /* v218 · Files Lab 2 (escritorio de archivos, explorador, vista previa) */
    'assets/term', /* v219 · Terminal 2 (la página de la terminal; xterm.js va en assets/vendor/xterm) */
    'assets/avatar', /* v220 · Avatar Lab 2 (la página y el componente de pose; OJO: «assets/avatars», con s, son datos del usuario) */
    'assets/pixel', /* v226 · Pixel Lab 2 (la página y el núcleo de dibujo; los dibujos del dueño viven en data/pixel) */
    'assets/base', /* v230 · Base Lab 2 (la página nueva; los datos de cada proyecto viven en data/base) */
    'assets/launch', /* v229 · Launch Lab 2 (la página nueva; las apps viven fuera del árbol) */
    'assets/panel', /* v234 · Panel 2 (la hoja del sidebar del chat; sus preferencias viven en data/panel) */
    'assets/companion', /* v280 · Companion 2: el puente del panel con la extensión (assets/companion/puente.js; lo carga admin.html). La extensión en sí es el grupo opcional «companion» */
    'assets/pc2', /* v287 · Control 2: la página /pc2.html, la barra «Parar» que enlaza admin.html (assets/pc2/barra.js) y la pestaña que lleva un Puente local. Los aparatos y el registro de tareas viven en data/pc2 */
    'assets/i18n', /* v255 · Idiomas: diccionarios de la capa de traducción (assets/i18n/en/*.json); el idioma elegido vive en data/i18n */
    'assets/plataformas', /* v236 · Mis plataformas (la página; la clave del chat vive en el .env y las miniaturas en data/plataformas) */
    'assets/llamada', /* v235 · Llamada (hablar con el agente dentro del chat: núcleo de audio, barra y capturador) */
    'assets/semilla', /* v227 · Semilla Lab 2 (la página nueva; las semillas y versiones construidas viven en .bytgon-sync) */
    'assets/entrada', /* v222 · la puerta de entrada: pase de casa, emparejar y la tarjeta «Crea tu acceso» (el generador de QR va en assets/vendor/qrcode) */
    'assets/tasklab', /* v202 · Task Lab 2 (aplicación, diálogos, horarios compartidos con el servidor) */
    'assets/nexus', /* v207 · Proveedores 2 (aplicación, cuentas, enrutado, uso y salud) */
    'assets/memoria', /* v205 · Memoria 2 (aplicación, red de ideas, notas, hojas) */
  ];
  /* v170 🚀 ACTUALIZACIONES — archivos de sistema nuevos (ya cubiertos por los
   * prefijos api/, lib/, scripts/ y assets/*.js; se dejan escritos para que
   * conste): lib/updater.js · api/update.js · assets/bytgon-update.js ·
   * scripts/aplicar-update.sh · scripts/test-bytgon-update.mjs.
   * updates/ (staging de descargas) es PESO MUERTO (HEAVY_SEGS): jamás viaja
   * en ninguna semilla ni respaldo, y lib/updater.js jamás escribe ahí desde
   * un zip. Los releases viven en .bytgon-sync/releases/ (runtime). */
  /* skills/ es sistema SALVO aprendidas (grupo aparte, ya evaluado antes) */
  var SYS_PREFIX_LATE = ['skills'];
  var SYS_RE = [
    /^assets\/[^/]+\.(js|css|mjs)$/i,        // los motores JS/CSS de primer nivel
    /^models\/bytgon-genesis\/[^/]+\.md$/i,  // las SEMILLAS de saberes (corazón, lengua…)
  ];

  /* ------------------ v223 · LO RETIRADO («guardar aparte») ------------------
   * p = ruta · v = versión en la que se retiró · w = por qué · h = sha256 de cada forma en que viajó (la de la central, la saneada
   * y las de las actualizaciones y semillas anteriores). Añadir una línea aquí es lo ÚNICO que hace falta para retirar un archivo:
   * deja de viajar al momento y cada instalación lo guarda aparte en su siguiente arranque (lib/retirados.js; nunca en la central
   * que publica). Antes de añadirla: `node scripts/retirar.mjs --comprobar <ruta>` dice si algo vivo lo sigue nombrando. */
  var RETIRED = [
    { p: 'skills/deprecated_Sora/SKILL.md', v: 214, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f5e4f9b67b01be9436aecad72ca14d1c076c524447737e8dddf8f098cce09a8e'] },
    { p: 'skills/deprecated_Sora/_meta.json', v: 214, w: 'skill antigua que ya no forma parte de Bytgon', h: ['69cd74046dc471739f3d092abee8e3f6933cc5370823fe46b7fb0ec7b0e2a6f8'] },
    { p: 'skills/deprecated_Sora/poyo_video_guide.py', v: 214, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f0fff7be961c01680bb64930299cec6200bb3773e83eae2f505b26cd0da13157'] },
    { p: 'skills/deprecated_Sora/sora_gen_loop.py', v: 214, w: 'skill antigua que ya no forma parte de Bytgon', h: ['030c25c8d286a996423c9ea495ac2ba7827ea0ea80fe070f85f130dcf6ad17f3'] },
    { p: 'skills/Bytgon_Drive_Upload/token.json', v: 223, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['30bd11f31589d111d2b4e3382e243a76bd7f5aa6e7ac995346b345c59fb3613d'] },
    { p: 'skills/Bytgon_Drive_Upload/SKILL.md', v: 223, w: 'skill antigua que ya no forma parte de Bytgon', h: ['db2d46ed498514178587834bb9479d24ecb2fa4610239e6ee9283f514201139b'] },
    { p: 'skills/Bytgon_Drive_Upload/_meta.json', v: 223, w: 'skill antigua que ya no forma parte de Bytgon', h: ['cd58f5399c3b07a4c47a1974dc9b81d92b38fac88c2e8a7c3b1545a301fef9fd'] },
    { p: 'skills/Bytgon_Drive_Upload/uploader.py', v: 223, w: 'skill antigua que ya no forma parte de Bytgon', h: ['12c16fd4007c27da6629b4071d82cfa9b9c8e67661d7071e967f2952ee8bb8ec'] },
    { p: 'skills/Bytgon_Drive_Upload/imagenes/infografia.png', v: 223, w: 'skill antigua que ya no forma parte de Bytgon', h: ['24a55f4a75157e96369e988838947eecce22065a1e564390d8506e6ad52fcb7a'] },
    { p: 'admin-check.html', v: 223, w: 'verificador de una subida a mano de julio de 2026', h: ['cbef195c5cb20333862d0d473f6fe1ada61ab06785de26a4dd4ca343897ba808', '9f98a643e1fccfb61ecb70c48ce3ceec3c49da6f1bb830dd368107a525faa82b', 'dffb56a9ad25c05c3a99221fc12cf1105cee640ce5c4838882002a4df58fa4e4'] },
    { p: 'assets/bytgon-loader.js', v: 223, w: 'cargador antiguo: pide archivos que ya no existen y nada lo usa', h: ['7dc4281bf5acb67be1176aec3c164f91fa85e30a9a94bb2fd6ff843afb09a70d'] },
    { p: 'assets/welcome.js', v: 223, w: 'bienvenida antigua: nada la carga', h: ['f36234d3cae1b5fb666fa2706f1f89e2783ecec54775652779564d7e86a2c961', 'c2980a566ce112e18bc4d7e316be9eccafe65b2005689787bf37e8c2385fda18'] },
    { p: 'server.patch.js', v: 223, w: 'parche antiguo del servidor, incorporado hace meses', h: ['5726e202fc55cb59621acd79c386f270bb7a7992dd88d95e125f75c1527d8bf9'] },
    { p: 'PATCH_v18.diff', v: 223, w: 'parche de la versión 18', h: ['b78c116b00a6b3a44479b7cce7888ac8035e4ee5a1c2d683bbad02ae726f3791'] },
    { p: 'api/admin-diag.js', v: 223, w: 'diagnóstico antiguo: nada lo llama (el de ahora es /diagnostico.html)', h: ['284a1a8244391b52fb5adeea3ca6a7668993d37d94c9ac761855d650ec4480b3', 'f8f664c4b5f843cdd2c99294a631bdec0ed98dab8f0462ee164721a24bde15a0'] },
    { p: 'api/admin-cors.js', v: 223, w: 'ayudante antiguo que ya no importa nadie', h: ['4f5d2d0cb8b95184d38daee63977849cf675b1151053d2d78d0865c1ac315899'] },
    { p: 'api/contact.js.bak.20260907-114909', v: 223, w: 'copia de seguridad olvidada dentro de api/', h: ['3916620986dd82b0d020b28ffda4039f3e97bff19b660f8421c8c951b5d75c82'] },
    { p: 'scripts/deploy-v201-gestoria.sh', v: 223, w: 'instalador interno de una versión antigua', h: ['48d3dbe1626299146651e4aef18b6271a59fe85589acb25e4f092f31e500f89b'] },
    { p: 'scripts/deploy-v2011-gestoria.sh', v: 223, w: 'instalador interno de una versión antigua', h: ['2b57266d2d30076347a17b8271aa46e8cccf6d439607089beb6153f747af3c60'] },
    { p: 'scripts/deploy-v202-tasklab.sh', v: 223, w: 'instalador interno de una versión antigua', h: ['a2357b7cc03b443c92019f160064ab8a8010f0c61ed2459c6209a85fd9e77077'] },
    { p: 'LEEME_ANTES_DE_SUBIR.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['5a0c236617b720b8e59543410fb266c8deba7e0bb670b5296f89c275df4fe2c8'] },
    { p: 'LEEME_PAQUETE.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['f9d15127612ad759c7d754c58a7076f2be449d353afb740a5b78ff2ebaa2854c'] },
    { p: 'LEEME_SUBIR_AL_VPS.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['b5ead0842d54b250191ec4600edb62bd82f9c1dce8cddb6a124de882659a825e'] },
    { p: 'LEEME_SUBIR_v129.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['8189684d708101394d557f15f6fc9f980856763c813d0c7bf842b3a9b367b609'] },
    { p: 'LEEME_SUBIR_v163_v164.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['0cfd673f5df29b3b3c7aaf8e7b992027f1c58e1b00045038ecf3aa33c3f003f4'] },
    { p: 'LEEME_SUBIR_v65.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['26c8cfa86cfe43a41ead192580aea12463ea5a12cd57193dd0a97cefbd3c1a07'] },
    { p: 'LEEME_v66_COMO_SUBIR.md', v: 223, w: 'instrucciones de una subida a mano de 2026 (hoy se actualiza con un clic)', h: ['4a1253b08e8109ac98db66c8d6bdef290a8dbc6730e0f2f30f32d5ed9f984f8a'] },
    { p: 'ADMIN_SETUP.md', v: 223, w: 'guía de configuración de una etapa anterior del proyecto', h: ['9d75ee81b1ce847e6bb50d688aca99946deab75e1722fd52c9edb3a04df90d61'] },
    { p: 'README_CAMBIOS.md', v: 223, w: 'notas de un arreglo de una versión antigua', h: ['596a3188a0fc96d9607fcfa1d8e83949d1dc3b352250c0f48e1028004da821bf'] },
    { p: 'README_CAMBIOS_V2.md', v: 223, w: 'notas de un arreglo de una versión antigua', h: ['b4cf2dca6986326d95074a681cc7128a43042dc2ef1d2c77e0e26ad69b70ea93'] },
    { p: 'README_FIX_DOMINIO_API.md', v: 223, w: 'notas de un arreglo de una versión antigua', h: ['2dc96e96ae59e1691021e72bc02df87d2507cbacbdeec4ac31a743146f3d452f'] },
    { p: 'README_FIX_SUBDOMINIO.md', v: 223, w: 'notas de un arreglo de una versión antigua', h: ['efeb0bb9e5150981fa787adb6389cc52bd23308e65cb8da266c267f631f2465f'] },
    { p: 'README_FIX_VERCEL_ENV.md', v: 223, w: 'notas de un arreglo de una versión antigua', h: ['84a1d16dcc26b202f3ce2954e0e9d1798fe969d6c90c56dae8ed2181dc7a613b'] },
    { p: 'README_v23_AVATAR_STABLE_TOOLS.md', v: 223, w: 'notas del motor de avatar antiguo (retirado en la v220)', h: ['3ba087d581230238aa1790e7a81b00bd4e615a0d126a8d545411a60f53b6b247'] },
    { p: 'dragon-editor.html', v: 223, w: 'página de pruebas que no es parte del producto', h: ['460c2f79b2c8e4f7eb66d0d0f994ade2cf026c524ef50a5b0a36cdcf5488813f', '362fcc9b20f92654252b4948c7a42da18b822ba491438957c84192c963cb43b3', '852c12fc939dd6387db51c0038b2d8ddfbe60f467bbb92a536f0a3dce6720cfe'] },
    { p: 'dragon-player.html', v: 223, w: 'página de pruebas que no es parte del producto (pide vídeos que una instalación no tiene)', h: ['808a05b0dafecf8c2ddf5aee62c7b447e2af337e7f5d5d06ae76ad9f2b749353', '2ed667d3e9f7e9dcb350ca21cd18bd2dc76e60f68a870bdd3caedeac100268f2', '723a7841b54170cc9830364d07660315581bee3dec2bed2279b1897f19e1128b', '7c74a237ae4ae55ae01cc840aa0e0cd04d2e13e26fab6ad0c31a02fd0d3b5b6e'] },
    { p: 'dragon-pixel.html', v: 223, w: 'página de pruebas que no es parte del producto', h: ['d50f7384e2261b15b6b6309f7771c7b12064f62e8de3f70487b3819de4a96027', '394696e490cf5e17b847546c0a498d760b33f2ebecb554e9c03165d90a7fccdc', 'b771c55690a5c04bb71d8227f745b28312d7ef447c436e526f048d0950551e86', 'fb578c81cb03ae3df42ee01a7bc4a4e908c8e2245da8eb8c943ce54e629c5e55'] },
    { p: 'scripts/bytgon-fable-launch.sh', v: 223, w: 'herramienta interna de desarrollo, no del producto', h: ['d210992d67e22a99f977a5e5a3854387dcd2ccc2af3991e3458904803dd91d56'] },
    { p: 'READMEoriginal.md', v: 223, w: 'documento antiguo que ya no forma parte de Bytgon', h: ['f3f927e905d11b34f8dad4a209a3974ac1a346b8c186d7bcaea2edc2bc453369', '713319b78bf859ebfcf7fa4f4ed6e586a611f117ef01cc808c94d14b8756ed09'] },
    { p: 'BYTGON_CONTEXTO_PARA_NUEVAS_CONVERSACIONES.md', v: 223, w: 'notas antiguas que ya no forman parte de Bytgon', h: ['48488803ee79096dd64765c2e65891f3901bac595ebfaab9dc1a57946ac8ba3f'] },
    { p: 'BYTGON_ESTADO_Y_TRASPASO.md', v: 223, w: 'notas antiguas que ya no forman parte de Bytgon', h: ['3b8ad5179eb962d7281c4a2166301e16f6e7f12ab54d0bf0122c35e3639f4d01'] },
    /* v227 · archivos antiguos de scripts/ y .github/ que ya no forman parte de Bytgon */
    { p: 'scripts/sign-ios-fastlane.sh', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['6d67e222d675f1b99d2e5bb415417f235dfc85f39d1607c559969363d0dde645'] },
    { p: '.github/fastlane-session.b64', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['6efd623d5692e00970514adee546552e8184df12a9dd862b01620ecdbba46f24'] },
    { p: '.github/workflows/build-ios-hundtricket-signed.yml', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['db64276be459d978c568c61fb8d95d4b6e696ddf36c332a214f3078b0b0a630e'] },
    { p: '.github/workflows/build-ios-hundtricket.yml', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['6145605b1c8c872be7220f7eb191b07190741bd6e3c378bbee8eb53c73c70fc5'] },
    { p: '.github/workflows/build-hw-android-release.yml', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['cdc4de0d75f57d975900aef9507164fd3508981c91a4449f158c7594d7e3643e'] },
    { p: '.github/workflows/build-ios-lda.yml', v: 227, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['4b600d53eb24d3648d06a3f5bc01d9fb44ee060887271e1f6638b1dd9dbc1fb0'] },
    /* v252 · al abrir la semilla al público: skills y documentos antiguos que ya no forman parte de Bytgon */
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/Bitacora_Pipeline_Exito.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['656e7ded975de89e6cfdb4c5fd3d2f46a04e2415792f6f2e2bd783c792419456'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/EjemploCSV.csv', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['4e6f8ec5bc202a6ba1d11ef4d08c9f0469ed7296a0b171a7c177b424f374248f'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/Guia_Pasos_Exito.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['76a81381fb6445ecf536062f7cf23ad748738806b6282b4d8ef59657e90d7dc3'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/Manual_Scripts.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['edb3bc0b98d058b850e323a9ed886054ab4fcd59e5658df8a34e72f543372614'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/SKILL.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['31e0e8ccb3263e42b92232b2bff50de04e7037803bfb766d0e3fc3a46f61a315'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/_meta.json', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['e13167955d4afcc2b3d19bbcd53eb982f7616d8867242835a0274d5884b1eedc'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/csv_generator_maestro.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['8f1a9f88d2f501773c3f4d50a866939f95841b9ac11de8ba42fab5f8b6577a17'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/imagenes/image 2.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['ccaa457118bb4b2bbf416a9a9c891727de7a1a749476f38eb657cdbaf1d422f2'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/imagenes/image 3.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['e64647e1bac1ce8e75bd157cda666307718e9b0880733ee202fc60817c9b3e10'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/imagenes/image 4.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['bf3a0eaf1f92928ae7c24ff4e8931304a170fbb714056fb726b69331a8ce8590'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/imagenes/image 5.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['ed7e86415837216111bd95a5d9317ca10d5aa1277f7ff2fdf2b435200960a96b'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/imagenes/image.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f62572b03d45794c387aa8b2c9a17eb574d0c30bdce94394180793f27341e347'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/infografia.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['45a6ab143fff7d6c873750d8875a06a8de3875f5901bf95768845cfd37e2e271'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/infografia_csv_planner.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f05bcda178b787058a5aebc3f4f17742ad728b0db00440b2a8928894640d8c1d'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/scripts/csv_generator_base.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['be0333fa27749eea0cd495f7cb8086acb121ff0387edbacc27a80dbb68b4740b'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/scripts/inject_titles.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['322ce3715278ca2a1022733cbb43e6ab47be75e814f81549b5a3160dba08e6d2'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/scripts/programador_horario.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['6e1c5c7d88d1d83f20ed4a4bc4e742a22eaae6dd10d6869435151e49c1d707de'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/scripts/repair_drive_links.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['48be7fe2b72163c09ea313087455bbc9f49632ddb2f6d774df14b930b8af1c85'] },
    { p: 'skills/Bytgon-CSV-Post-Social-Planner/tittles/tituloslista2.txt', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['3f44f0574e78825822cf953d2594c752df102b397419d3f0bda9609b0631b051'] },
    { p: 'skills/Bytgon-Social-Post-Generator/DOCUMENTACION_MAESTRA.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['474567722d665d635a4fafcf057368452933b8bee96276ef39dcc848beb82eb5'] },
    { p: 'skills/Bytgon-Social-Post-Generator/SKILL.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['d02dbc22836d5d51412ccdf1b1d41493eee6d8678afe9552d80373e175600ce7'] },
    { p: 'skills/Bytgon-Social-Post-Generator/imagenes/infografia.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['2f58cd72e3522ec88537b1e611b6cfa36a65b1cd0d1c098c537beed34e54f903'] },
    { p: 'skills/Bytgon-Video-916-Cut/SKILL.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['fabb4be3125586edf2c61a97a2eb6e5d89718623111a143ae68771ea0cedb111'] },
    { p: 'skills/Bytgon-Video-916-Cut/_meta.json', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['b087222baf610be461b68e1d74328ceccf32707ea4b6d964417f4b02ce44ac40'] },
    { p: 'skills/Bytgon-Video-916-Cut/cutter.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['5968a459b55fee0d394f08faa7893e12460bb72c793963a66057516c8391df9d'] },
    { p: 'skills/Bytgon-Video-916-Cut/imagenes/infografia.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['96e0a108d58a065df55b0d5560e6bc7d8f9ffd2e7302dcc6d68775c021c6f672'] },
    { p: 'skills/Bytgon-Video-Music-Bulk/SKILL.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f97399577dfa2a2254aed0224d49bbaba0953c792fe953a14ee4157e08524dd1'] },
    { p: 'skills/Bytgon-Video-Music-Bulk/_meta.json', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['5ca3d5c83121ae9ee0b79ae406ae894508a177a167ca26ed9f1c8e8886770be4'] },
    { p: 'skills/Bytgon-Video-Music-Bulk/imagenes/infografia.png', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['09e7c1206bf823d9da0a8fdb7c967f750cf1f1180fcdb8bc64af7f210fee0219'] },
    { p: 'skills/Bytgon-Video-Music-Bulk/music_adder.py', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['97b294c46797c3229ca397c6accb5719a9d037175da1f8e6f970f61cfb4c4c39'] },
    { p: 'skills/Bytgon-sora-2-official-poyo-video-generator/SKILL.md', v: 252, w: 'receta de una etapa anterior (otra plataforma, servidor sin disco): hoy el vídeo lo hacen las herramientas del agente', h: ['d590567fd93764360d13e566ef9061de70c5c4ec4a01ca5fdbc2437e0cc48631'] },
    { p: 'skills/metricool-video-posting.md', v: 252, w: 'receta antigua que ya no forma parte de Bytgon', h: ['972ce87684a5fdf9a06e7c9b0e843887a1d002f5e9bc0b2ab5712b241ee75f9b'] },
    { p: 'skills/github-to-drive-uploader.md', v: 252, w: 'receta antigua que ya no forma parte de Bytgon', h: ['c227ae9f47a9f74b5d53330e1923e66a460c605e9ff14a334930a43c651c4d6d'] },
    { p: 'skills/send_image_to_chat.md', v: 252, w: 'receta antigua que ya no forma parte de Bytgon', h: ['b51eaf05f967d0c4bea6726ec1ed9ecbd44316c5274edabc7ee7a7e65b4f70d4'] },
    { p: 'skills/guia-definitiva-compilar-apk-expo-android/SKILL.md', v: 252, w: 'guía antigua que ya no forma parte de Bytgon', h: ['90a5e0c17feb8761b7a6ccbd27a2de39afa843cf5b9279969e12faf44c439173', 'fee6b449b452bb03acd78a3196556a2f9e2e9e53d4ec3fdf6b0ebb5b65713f78', '5e4e2201fcc92237d8f30c861c65c92620c9e86e93432d9caf6858f6af4ab624', 'aa12624fa1bce82b5659cf7db7ca227afb00b7c324b55528b48efc105afd1112'] },
    { p: 'skills/guia-definitiva-compilar-apk-expo-android/_meta.json', v: 252, w: 'guía antigua que ya no forma parte de Bytgon', h: ['4e09528cbead7488d7783d799634280c62275468ae96a9bfbac351a114ea677c'] },
    { p: 'skills/remotion-1.0.1/SKILL.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['94c893d93051dff9b856c4ab713ddb8065cde2070b1e7b735f190db3a060ac22'] },
    { p: 'skills/remotion-1.0.1/_meta.json', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['604caa1fd3ef4a1379433e53358196b961568aee21dab92985558df4f847ae43'] },
    { p: 'skills/remotion-1.0.1/rules/3d.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['2a5b1a72de35168bba08c7e78153fccd408ec7882fdd1778f2751162e1661378'] },
    { p: 'skills/remotion-1.0.1/rules/animations.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['99a6377d64061af5f7fcd1a179c0c8f6d7bcd0a515060a46db117a757ac3387a'] },
    { p: 'skills/remotion-1.0.1/rules/assets.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['664160a48fe6ef76c9b25ea51b3796d39d371cb3632f380b014492412902ad42'] },
    { p: 'skills/remotion-1.0.1/rules/assets/charts-bar-chart.tsx', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['6e5e219c596c8515336570a5bc89c233e32e695d5816dec88eb929e798eeea61'] },
    { p: 'skills/remotion-1.0.1/rules/assets/text-animations-typewriter.tsx', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['92b5f47d6d18387a0aa008ce9dceefd30f673ae5879e16892bd4b4ea97f5dddb'] },
    { p: 'skills/remotion-1.0.1/rules/assets/text-animations-word-highlight.tsx', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['5dbba688b875baaa62555c7a243f54739e81edbf34148c87048594a210c3ec2c'] },
    { p: 'skills/remotion-1.0.1/rules/audio.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['06d859b2f463d0e0e823655548e314b59a1d6321377857fca52a09c629170b12'] },
    { p: 'skills/remotion-1.0.1/rules/calculate-metadata.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['b258c788fb3337187245c814f2fd4ddf10f7330ec97cb8117202a0145d4d27a6'] },
    { p: 'skills/remotion-1.0.1/rules/can-decode.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['fb3f9933e45103d72530915b72a844b3454c6acc03289db5efe8f4541b088fad'] },
    { p: 'skills/remotion-1.0.1/rules/charts.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['2430705a627c468e0922e2f78ca1a2379537d378b5fe76292b69f44659a5d66e'] },
    { p: 'skills/remotion-1.0.1/rules/compositions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['58d92350fecc1cb57567615fd5e65f35df3e2893ea58e82768050d051e6e692d'] },
    { p: 'skills/remotion-1.0.1/rules/display-captions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['96abde72e0bcb88cdc5871b80b5d6eb0c6aedf0ea9611e6c5157cb0ee980ba99'] },
    { p: 'skills/remotion-1.0.1/rules/extract-frames.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['b7a63f6509a1a33d624f36d3f6772abbc364b0c883520803f3701c26541e7cd7'] },
    { p: 'skills/remotion-1.0.1/rules/fonts.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['1749e4cf82e8b157d4b0a26f46721152d3ef9e5e9a1686753b8bb6a1be83ddbc'] },
    { p: 'skills/remotion-1.0.1/rules/get-audio-duration.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['d5098e8d20b227464e3519c761cba1e03396c77da636d1893c7be3061a0a8e40'] },
    { p: 'skills/remotion-1.0.1/rules/get-video-dimensions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['839867aa115e09a719096a902a6ad5e304135f2053cce9928776fb4fcb5bf3e1'] },
    { p: 'skills/remotion-1.0.1/rules/get-video-duration.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['7b31fab3cbf9b0771bae41e2c41c9abed2b59d495ffac7160e562fdf86848726'] },
    { p: 'skills/remotion-1.0.1/rules/gifs.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['53d9d658e3093dba4a798945d5c1b7004688ed96a09521cfb22b4cec418a8ae7'] },
    { p: 'skills/remotion-1.0.1/rules/images.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['91d32f6e528b1f1cddc9a0cf70d0faa74491e3a2fe4a32933da0e21010e9aa74'] },
    { p: 'skills/remotion-1.0.1/rules/import-srt-captions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['38d33be5439714a2ddb577d8c8a6b7bf09bd10f66c0540415fb70536d4374e87'] },
    { p: 'skills/remotion-1.0.1/rules/lottie.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['6c0cb4babcff94e35ecc22ac63a44d2131db26e7e30b53bbae0a1eb0828c74a0'] },
    { p: 'skills/remotion-1.0.1/rules/measuring-dom-nodes.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['5270db465cb9eed1942b9970de101211f954b7802dfd92e957bdc7e3eebe6c5c'] },
    { p: 'skills/remotion-1.0.1/rules/measuring-text.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['88905cbd701e247306645c19f18e01aebe27c4eb0178a4e5d0377687f5ac1478'] },
    { p: 'skills/remotion-1.0.1/rules/sequencing.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['ecb74589c87da53d15230ffc669ca8de197c9748de2be7720acd54c1f777950c'] },
    { p: 'skills/remotion-1.0.1/rules/tailwind.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['bdd5162400cd20c6faebdc9d6d2ff9380f4f213f791b38eeb536c5231be34586'] },
    { p: 'skills/remotion-1.0.1/rules/text-animations.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['40ac6b1bccf1c57d9edd46c74e847ec6e86fe775d3ef4fd14e1338f4a2606171'] },
    { p: 'skills/remotion-1.0.1/rules/timing.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['f639ed8452767a7458a480c7d33b7126b57c70c3b5e061aeaaba382420fd8ad2'] },
    { p: 'skills/remotion-1.0.1/rules/transcribe-captions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['e7d3edf667e3b1f3c3ed93431cc7caf5e28786c7d1e547f33ee926480a01c0d0'] },
    { p: 'skills/remotion-1.0.1/rules/transitions.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['a42100803a1e5e679617ae7fb72e91431be2a0ca53e15437fa10bdd651921bfa'] },
    { p: 'skills/remotion-1.0.1/rules/trimming.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['40727aefd5939a42925f1ee1fcdfaf733f7fc098c26d7676f7fb69b418913375'] },
    { p: 'skills/remotion-1.0.1/rules/videos.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['d9d3032a57f92c759daf0bd60b3282f6810ecc9958e9093a6b828de623b05328'] },
    { p: 'skills/skill_video_remotion/references/components.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['6c46a448e40237c7c18f27056472558258a94578d742f8ee73b4a64d124dcaee'] },
    { p: 'skills/skill_video_remotion/references/composition-patterns.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['0119a405fedded7c572c1bb3376e927efc380a1eb491d60dd52ce9c3481117ba'] },
    { p: 'skills/skill_video_remotion/scripts/firecrawl.sh', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['49752b3a740bcedff2823cdf355ea1a9254005f6f1f29a0f9c4b1a726e7f7020'] },
    { p: 'skills/skill_video_remotion/scripts/remotion.sh', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['6baf1d00a69d0d9f2837c316f43fb65f42c3f8ee1b2b8a09c6ee32170c030654'] },
    { p: 'skills/skill_video_remotion/skill.md', v: 252, w: 'skill antigua que ya no forma parte de Bytgon', h: ['081cf3464297fd42ea00d7fa0487b1024f0a2c7f8e41b280ff6203457ee733d5'] },
    { p: 'docs/diagnostico_agente.txt', v: 252, w: 'archivo antiguo que ya no forma parte de Bytgon', h: ['67cf6efd3f67348bd69ad2c713b327139865d2c813192d7a795d8c820a2e24c6'] },
    { p: 'BYTGON_WORLD_MAPA_DESARROLLO.md', v: 252, w: 'notas antiguas que ya no forman parte de Bytgon', h: ['9a7462a4d3e50e8209c47f13c90ef8e13c3dd6c39ab6741e18d50417be3f19ff'] },
    { p: 'BYTGON_WORLD_PUENTE.md', v: 252, w: 'notas antiguas que ya no forman parte de Bytgon', h: ['9eaff2e5ed143fc4c2023bf6d8227f0148e13f1358b1ddf64872d512bdde5e89'] },
    { p: 'BYTGON_MAPA_CONTROL_PC_Y_CARPETAS.md', v: 252, w: 'notas antiguas que ya no forman parte de Bytgon', h: ['e9790b0815693982599ecc2e1675445752764b4c7816c3646cd150f2f4d13417'] },
    { p: 'skills/tripo-studio-mcp/SKILL.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['9c762a1775ccda3085f3644d8cec9b4ec1cd532a7cecd707af25712462f27698'] },
    { p: 'skills/tripo-studio-mcp/references/account-and-safety.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['dc284e4c7e8acf8a5e96cf2123e28862d7c5248aa64dbbb3948be207bf26eb1c'] },
    { p: 'skills/tripo-studio-mcp/references/credit-rules.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['f4e20c283ea53825814e93cb1866d6b3b08e124ef4c6949eac88271c5066d5b6'] },
    { p: 'skills/tripo-studio-mcp/references/delivery.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['17f832e9ad305ae8dcea1d7412c2fbda01972b2037806bbdfb9682854614b716'] },
    { p: 'skills/tripo-studio-mcp/references/generation.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['2cf18ec5d536dbfa560885d9cc9a99dfb0b9e1eca6fe7da444f767a60178a7bb'] },
    { p: 'skills/tripo-studio-mcp/references/model-processing.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['f96673aea609642c3084fae859d81b73439bb5d4e9eb5b1bd4e48401ff08c839'] },
    { p: 'skills/tripo-studio-mcp/references/recovery.md', v: 258, w: 'skill de otro servicio, sin licencia para redistribuirla: se instala al conectar ese servicio', h: ['9a1feb17ecf89f8f540b68185b7b503256a5cb841dd42ba3a7edf2be4b53b6af'] },
    { p: 'bytgon-logo.png', v: 282, w: 'logotipo anterior de la casa: el de ahora es assets/bytgon-mark.svg', h: ['9805826597bfea51e1c4cad4b356295d66a3442f25f5ff767cc1490019b9b25e'] },
    { p: 'assets/branding/bytgon-logo.png', v: 282, w: 'logotipo anterior de la casa: el de ahora es assets/bytgon-mark.svg', h: ['9805826597bfea51e1c4cad4b356295d66a3442f25f5ff767cc1490019b9b25e'] },
    { p: 'assets/branding/bytgon_256.png', v: 282, w: 'logotipo anterior de la casa: el de ahora es assets/bytgon-mark.svg', h: ['9a6a40171ea0dbc832fbfff04e95326bc3962be2bf3c608867fd313defe45327'] },
    { p: 'assets/branding/bytgon_icon.svg', v: 282, w: 'logotipo anterior de la casa: el de ahora es assets/bytgon-mark.svg', h: ['ed6189ab20dca2174a0a6c9ec6fc8fad48a02985f2050f09b5c6201593ad65b8'] },
    { p: 'assets/branding/favicon.ico', v: 282, w: 'logotipo anterior de la casa: el de ahora es assets/bytgon-mark.svg', h: ['c42bf1fdd53d5824a6392f9b4680c6e1b8f681b57546168ca6709ed1088c7c06'] },
  ];
  var RETIRED_MAP = {};
  (function () { for (var i = 0; i < RETIRED.length; i++) RETIRED_MAP[RETIRED[i].p] = RETIRED[i]; })();
  function retiredInfo(path) { var p = norm(path); return Object.prototype.hasOwnProperty.call(RETIRED_MAP, p) ? RETIRED_MAP[p] : null; }
  function isRetired(path) { return !!retiredInfo(path); }

  /* ------------------ clasificación ------------------ */
  /* v223 · lo retirado conserva su categoría (un servidor que aún no se haya reiniciado y una instalación con el actualizador
     anterior lo siguen entendiendo igual) y gana `retired`: quien construye semillas y actualizaciones lo salta, y deja de estar
     protegido. */
  function classify(path) {
    var c = classify0(path);
    var r = retiredInfo(path);
    if (r) { c.retired = true; c.since = r.v; c.protect = false; c.emoji = '📦'; c.label = 'Retirado en la v' + r.v + ' — ya no es parte de Bytgon: ' + r.w; }
    return c;
  }
  function classify0(path) {
    var p = norm(path);
    if (!p) return { cat: 'otros', protect: false };

    /* 1 · secretos */
    if (SECRET_EXACT.indexOf(p) >= 0 || underAny(p, SECRET_PREFIX) || SECRET_NAME_RE.test(p)) {
      return { cat: 'secret', protect: true, emoji: '🔑', label: 'Secretos — jamás salen en una semilla' };
    }
    /* 2 · peso muerto */
    if (hasSeg(p, HEAVY_SEGS) || underAny(p, HEAVY_PREFIX) || HEAVY_RE.some(function (r) { return r.test(p); })) {
      return { cat: 'heavy', protect: false, emoji: '🗿', label: 'Peso muerto (builds, backups, zips…)' };
    }
    /* 3 · grupos opcionales que viven DENTRO de zonas de sistema (antes que sistema) */
    if (isDesarrollo(p)) return opt('desarrollo');              /* v252 */
    if (G_FLUJOS_EXACT.indexOf(p) >= 0) return opt('flujos');   /* v252 */
    if (underAny(p, G_APRENDIDAS_PREFIX)) return opt('aprendidas');
    if (G_MODELOS_RE.some(function (r) { return r.test(p); })) return opt('modelos');
    /* 4 · datos vivos personales */
    if (underAny(p, RUNTIME_PREFIX) || RUNTIME_EXACT.indexOf(p) >= 0) {
      return { cat: 'runtime', protect: false, emoji: '💾', label: 'Datos personales vivos (chats, memoria, media…)' };
    }
    /* 5 · resto de grupos opcionales */
    if (G_WEB_EXACT.indexOf(p) >= 0 || underAny(p, G_WEB_PREFIX)) return opt('web');
    if (G_DESKTOP_EXACT.indexOf(p) >= 0 || underAny(p, G_DESKTOP_PREFIX)) return opt('desktop');
    if (G_MOBILE_EXACT.indexOf(p) >= 0 || underAny(p, G_MOBILE_PREFIX)) return opt('mobile');
    if (G_COMPANION_EXACT.indexOf(p) >= 0 || underAny(p, G_COMPANION_PREFIX)) return opt('companion');
    if (underAny(p, G_VIDEOENGINE_PREFIX)) return opt('videoengine');
    if (G_CREATIVO_EXACT.indexOf(p) >= 0 || underAny(p, G_CREATIVO_PREFIX)) return opt('creativo');
    if (p.indexOf('/') < 0 && G_CHANGELOG_RE.some(function (r) { return r.test(p); })) return opt('changelogs');
    if (underAny(p, G_DOCS_PREFIX) || (p.indexOf('/') < 0 && G_DOCS_RE.some(function (r) { return r.test(p); }))) return opt('docs');
    /* 6 · sistema */
    if (SYS_EXACT.indexOf(p) >= 0 || SYS_HTML.indexOf(p) >= 0 || underAny(p, SYS_PREFIX)
      || underAny(p, SYS_PREFIX_LATE) || SYS_RE.some(function (r) { return r.test(p); })) {
      return { cat: 'system', protect: true, emoji: '🐲', label: 'Sistema Bytgon — necesario, no lo borres' };
    }
    /* 7 · sin clasificar */
    return { cat: 'otros', protect: false, emoji: '❔', label: 'Sin clasificar (revísalo en 🥚 Semilla Lab)' };
  }
  function opt(id) {
    var g = GROUPS[id] || {};
    return { cat: 'optional', group: id, protect: false, emoji: g.emoji || '📦', label: 'Opcional · ' + (g.label || id) };
  }

  /* ¿Protegido? (para avisos al borrar y etiqueta 🐲) */
  function isProtected(path) { var c = classify(path); return !!c.protect; }
  function isSystem(path) { var c = classify(path); return c.cat === 'system' && !c.retired; }

  /* Etiqueta HTML lista para inyectar en los árboles (o '' si no toca).
   * mode 'sys' = solo sistema/secretos (la del día a día en los labs). */
  function badgeHtml(path) {
    var c = classify(path);
    if (c.retired) return '';
    if (c.cat === 'system') return '<span class="bysys" title="Archivo del SISTEMA Bytgon — necesario para su buen funcionamiento: no lo borres"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bytgon-dragon"/></svg></span>';
    if (c.cat === 'secret') return '<span class="bysys bysec" title="Secretos de tu Bytgon — no lo borres ni lo compartas JAMÁS"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-key-round"/></svg></span>';
    return '';
  }
  /* ¿Una CARPETA contiene sistema? (para etiquetar carpetas como api/, lib/…) */
  function dirHoldsSystem(path) {
    var p = norm(path);
    if (!p) return false;
    var c = classify(p);
    if (c.protect) return true;
    /* carpeta madre de zonas de sistema (p.ej. 'models', 'assets') */
    var all = SYS_PREFIX.concat(SYS_PREFIX_LATE);
    for (var i = 0; i < all.length; i++) { if (all[i] === p || all[i].indexOf(p + '/') === 0) return true; }
    return false;
  }
  function badgeForDir(path) {
    if (isProtected(path)) return badgeHtml(path);
    return dirHoldsSystem(path) ? '<span class="bysys" title="Esta carpeta contiene archivos del SISTEMA Bytgon — cuidado al borrar"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-bytgon-dragon"/></svg></span>' : '';
  }

  /* CSS de la etiqueta (lo inyecta cada página una sola vez) */
  var BADGE_CSS = '.bysys{display:inline-flex;align-items:center;font-size:10px;line-height:1;margin-left:5px;padding:1px 4px;border-radius:6px;border:1px solid rgba(240,159,31,.55);background:rgba(240,159,31,.13);vertical-align:middle;cursor:help}' +
    '.bysys.bysec{border-color:rgba(247,106,106,.6);background:rgba(247,106,106,.12)}';
  function injectCss(doc) {
    try {
      var d = doc || document;
      if (d.getElementById('bysysCss')) return;
      var s = d.createElement('style'); s.id = 'bysysCss'; BytgonEmoji.setText(s, BADGE_CSS);
      d.head.appendChild(s);
    } catch (e) {}
  }

  return {
    version: VERSION,
    GROUPS: GROUPS,
    classify: classify,
    isProtected: isProtected,
    isSystem: isSystem,
    badgeHtml: badgeHtml,
    badgeForDir: badgeForDir,
    dirHoldsSystem: dirHoldsSystem,
    injectCss: injectCss,
    RETIRED: RETIRED, isRetired: isRetired, retiredInfo: retiredInfo, /* v223 */
    _lists: { SYS_EXACT: SYS_EXACT, SYS_HTML: SYS_HTML, SYS_PREFIX: SYS_PREFIX, SYS_PREFIX_LATE: SYS_PREFIX_LATE, SCRIPTS_SISTEMA: SCRIPTS_SISTEMA /* v252 */ },
  };
});
