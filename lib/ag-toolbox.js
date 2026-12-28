// lib/ag-toolbox.js — 🐲 Bytgon · v204 «Motor 2» · CAJA DE HERRAMIENTAS: pocas a la vista, todas a un paso
// =====================================================================================================================
// El problema: el agente mandaba sus ~196 herramientas completas en CADA llamada (≈ 80.000 tokens de definiciones; con el
// prompt, 97.500 tokens fijos antes de leer una sola palabra del usuario). En el uso medido, 20 herramientas
// concentran el 92 % de los usos (shell_exec sola, el 65 %). Además, a partir de 30–50 herramientas visibles los modelos
// eligen peor.
//
// La solución:
//   · NÚCLEO: una veintena de herramientas de uso constante viajan cargadas siempre.
//   · EL RESTO, DIFERIDAS: siguen declaradas (el proveedor valida sus argumentos) pero no ocupan contexto hasta que el
//     agente las busca con `tool_search` (por palabras en español o inglés) y Bytgon las carga por referencia. En Claude
//     es nativo (`defer_loading` + `tool_reference`); en proveedores que no lo admiten hay dos modos: compacto (de fábrica
//     desde la v240 con catálogos grandes: `tool_search` devuelve la ficha y `tool_call` la ejecuta por nombre) o catálogo
//     completo y estable.
//   · ORDEN FIJO Y DEFINICIONES CONGELADAS por conversación: es lo que permite que la caché acierte y que el
//     razonamiento firmado siga siendo válido.
//   · MANUALES POR FAMILIA: el manual de un estudio (vídeo, música, gestoría…) no vive en el prompt de todas las
//     llamadas; se entrega una vez, en el momento en que el agente carga o usa por primera vez esa familia.
// Sin dependencias. Español.
// =====================================================================================================================

export const TOOLBOX_BUILD = 204;

/* Núcleo por defecto (orden = orden de envío). Sale del uso real medido. */
export const DEFAULT_CORE = [
  'shell_exec', 'local_files', 'read_file', 'read_file_lines', 'search_in_file', 'search_repo', 'list_dir', 'repo_map',
  'write_file', 'edit_file_lines', 'search_replace', 'append_file',
  'http_request', 'web_search', 'browser', 'view_image', 'generate_image',
  'remember', 'recall_memory', 'brain_search', 'brain_view', 'memory_core',   /* brain_view: v206 */
  'mission_plan', 'mission_update', 'mission_status', 'env_where',
];
/* Herramientas que atiende el propio motor (no pasan por el ejecutor general). */
export const ENGINE_TOOLS = ['tool_search', 'tool_call', 'result_read', 'conv_recall', 'subagent_run'];

/* Familia de cada herramienta (para el manual que se entrega en su primer uso). */
const FAMILY_RULES = [
  [/^(img_studio_|img_templates|img_vectorize|img_generate_pro|img_edit_pro|img_upscale|img_remove_bg|img_gallery|img_providers)/, 'image_studio'],
  [/^vid_/, 'video_studio'],
  [/^music_/, 'music_studio'],
  [/^gestoria_/, 'gestoria'],
  [/^studio3d_/, 'studio3d'],
  [/^game_/, 'game'],
  [/^(files_|sync_primary$|connections$)/, 'files_lab'],
  [/^(schedule_task|update_scheduled_task|list_scheduled_tasks|scheduled_task_runs|planner_overview|cancel_scheduled_task|pause_scheduled_task|resume_scheduled_task|run_scheduled_task_now)$/, 'task_lab'],
  [/^(avatar_|evolve_avatar$|update_personality$)/, 'dragon'],
  [/^(generate_video|generate_3d|generate_media|media_job|media_models|tts_generate|edit_image)$/, 'media'],
  [/^(ffmpeg_run|ffprobe_run)$/, 'ffmpeg'],
  [/^drive_/, 'drive'],
  [/^(delegate_task|council_deliberate|provider_status|list_provider_models|usage_report|get_routing_config|set_routing_config)$/, 'routing'],
  [/^(register_tool|list_custom_tools|delete_custom_tool|tools_audit)$/, 'tool_ext'],
  [/^(memory_log|memory_search|memory_read_chunk|memory_recent|memory_set|memory_get|memory_list|forget_memory|learn_from|list_skills|read_skill)$/, 'memory'],
  [/^deep_research$/, 'research'],
  [/^telegram_notify$/, 'telegram'],
  [/^terminal$/, 'terminal'],   /* v219 */
  [/^device_control$/, 'control'],   /* pc2 */
  [/^pixel_art$/, 'pixel'],   /* v226 */
  [/^bytgon_(account|chat)$/, 'plataformas'],   /* v236 */
  [/^bytgon_base$/, 'base'],   /* v232 */
  [/^deploy_lab$/, 'deploy'],
  [/^(pc_|sys_)/, 'pc'],
  [/^mcp_/, 'mcp'],
  [/^blog_/, 'blog'],
  [/^analytics_/, 'analytics'],
  [/^(dispatch_workflow|list_workflow_runs|get_workflow_run|wait_workflow_run|download_workflow_artifact|list_commits|read_self|propose_self_patch|list_proposals)$/, 'github'],
];
export function familyOf(name) { const n = String(name || ''); for (const [re, fam] of FAMILY_RULES) if (re.test(n)) return fam; return ''; }

/* ───────────── búsqueda ───────────── */
const SYN = {
  imagen: ['image', 'img', 'picture'], imagenes: ['image', 'img'], foto: ['image', 'photo'], logo: ['image', 'img', 'vector'], diseno: ['img', 'studio', 'design'], cartel: ['img', 'template'],
  video: ['video', 'vid', 'clip'], vídeo: ['video', 'vid'], subtitulos: ['captions', 'subtitle'], render: ['render', 'export'],
  musica: ['music', 'audio'], música: ['music', 'audio'], cancion: ['music', 'song'], voz: ['tts', 'voice', 'speech'], audio: ['audio', 'music', 'tts', 'ffmpeg'],
  factura: ['invoice', 'gestoria'], facturas: ['invoice', 'gestoria'], impuestos: ['tax', 'gestoria'], gasto: ['expense', 'gestoria'], gastos: ['expense', 'gestoria'], banco: ['bank', 'gestoria'], legal: ['legal', 'gestoria'], contabilidad: ['ledger', 'gestoria'],
  programar: ['schedule', 'scheduled', 'cron', 'task'], tarea: ['task', 'schedule', 'mission'], tareas: ['task', 'schedule'], recordatorio: ['schedule', 'reminder'], calendario: ['calendar', 'schedule', 'planner'],
  memoria: ['memory', 'remember', 'recall'], identidad: ['memory_core', 'memory'], instrucciones: ['memory_core', 'memory'], recordar: ['remember', 'memory'], olvidar: ['forget'], buscar: ['search', 'find'], busca: ['search', 'find'],
  archivo: ['file', 'files'], archivos: ['file', 'files'], carpeta: ['dir', 'folder', 'files'], subir: ['upload', 'push'], descargar: ['download'], borrar: ['delete'],
  blog: ['blog', 'post'], noticia: ['blog', 'post'], articulo: ['blog', 'post'], publicar: ['publish', 'blog', 'social'], analitica: ['analytics'], visitas: ['analytics'], estadisticas: ['analytics', 'usage'],
  navegador: ['browser'], web: ['web', 'http', 'browser'], pagina: ['browser', 'http', 'deploy'], desplegar: ['deploy'], dominio: ['deploy', 'domain'],
  modelo: ['model', 'provider', 'routing'], modelos: ['model', 'provider', 'routing'], proveedor: ['provider'], coste: ['usage', 'cost'], gasto_ia: ['usage'], delegar: ['delegate', 'subagent'], consejo: ['council'],
  telegram: ['telegram', 'notify'], avisar: ['notify', 'telegram'], notificar: ['notify', 'telegram'], correo: ['email', 'mail'],
  dragon: ['avatar'], mascota: ['avatar', 'pixel_art'], avatar: ['avatar'], evolucion: ['avatar', 'evolve'], evolucionar: ['avatar', 'evolve'], evoluciona: ['avatar', 'evolve'], pose: ['avatar_pose', 'pose'], poses: ['avatar_pose', 'pose'],   /* v220 */
  curriculum: ['avatar_resume', 'resume'], curriculo: ['avatar_resume', 'resume'], cv: ['avatar_resume', 'resume'], habilidades: ['avatar_resume', 'skill'], experiencia: ['avatar_resume', 'resume'], carta: ['avatar_resume', 'card'], tarjeta: ['avatar_resume', 'card'],   /* v221 */
  dispositivo: ['device_control', 'control'], dispositivos: ['device_control', 'control'], portatil: ['device_control', 'control', 'pc'], movil: ['device_control', 'control'], telefono: ['device_control', 'control'], android: ['device_control', 'control'], iphone: ['device_control', 'control'], captura: ['device_control', 'screenshot'], clic: ['device_control', 'click'], controlar: ['device_control', 'control'], controla: ['device_control', 'control'], manejar: ['device_control', 'control'], maneja: ['device_control', 'control'],   /* pc2 */
  pixel: ['pixel_art', 'pixel'], pixeles: ['pixel_art', 'pixel'], pixelart: ['pixel_art', 'pixel'], sprite: ['pixel_art', 'pixel'], sprites: ['pixel_art', 'pixel'], dibujo: ['pixel_art', 'img'], dibujos: ['pixel_art', 'img'], dibujar: ['pixel_art', 'img'], dibuja: ['pixel_art', 'img'], dibujame: ['pixel_art', 'img'], icono: ['pixel_art', 'img'],   /* v226 */
  saldo: ['bytgon_account', 'plataformas'], recargar: ['bytgon_account', 'plataformas'], recarga: ['bytgon_account', 'plataformas'], gastado: ['bytgon_account', 'plataformas'], creaciones: ['bytgon_account', 'plataformas'], balance: ['bytgon_account', 'plataformas'], soporte: ['bytgon_chat', 'plataformas'], bandeja: ['bytgon_chat', 'plataformas'], inbox: ['bytgon_chat', 'plataformas'], plataformas: ['plataformas'],   /* v236 */
  backend: ['bytgon_base', 'base'], firebase: ['bytgon_base', 'base'], supabase: ['bytgon_base', 'base'], database: ['bytgon_base', 'base'], login: ['bytgon_base', 'base'], signup: ['bytgon_base', 'base'], registrarse: ['bytgon_base', 'base'], coleccion: ['bytgon_base', 'base'], colecciones: ['bytgon_base', 'base'], despliega: ['deploy'], despliegue: ['deploy'], desplegado: ['deploy'],   /* v232 */
  '3d': ['studio3d', '3d', 'game'], juego: ['game', 'studio3d'], personaje: ['studio3d', 'character', 'img'],
  drive: ['drive'], github: ['workflow', 'commit', 'files', 'repo'], repositorio: ['repo', 'files', 'commit'], pc: ['pc', 'sys'], ordenador: ['pc', 'sys'], pantalla: ['sys', 'screenshot'], raton: ['sys', 'mouse'], teclado: ['sys', 'key'],
  mcp: ['mcp', 'connector'], conector: ['mcp', 'connector'], herramienta: ['tool', 'register'], investigar: ['research', 'web', 'search'], investigacion: ['research'], estudio: ['research', 'studio'],
  terminal: ['terminal', 'shell', 'session'], consola: ['terminal', 'shell'], sesion: ['terminal', 'session'], proceso: ['terminal', 'process'], servidor: ['terminal', 'server', 'deploy'], compilar: ['terminal', 'build'], instalar: ['terminal', 'install'],   /* v219 */
  ffmpeg: ['ffmpeg', 'ffprobe'], convertir: ['ffmpeg', 'convert'], recortar: ['ffmpeg', 'vid', 'img', 'crop'], mision: ['mission'], plan: ['mission', 'planner', 'plan'], skill: ['skill', 'learn'], aprender: ['learn', 'skill'],
};
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const words = (s) => fold(s).split(/[^a-z0-9_]+/).filter((w) => w.length >= 2);
function expand(query) {
  const out = new Map();
  for (const w of words(query)) {
    out.set(w, Math.max(out.get(w) || 0, 1));
    const syn = SYN[w] || SYN[w.replace(/s$/, '')];
    if (syn) for (const s of syn) out.set(s, Math.max(out.get(s) || 0, 0.8));
    if (w.length > 4 && w.endsWith('s')) out.set(w.slice(0, -1), Math.max(out.get(w.slice(0, -1)) || 0, 0.9));
  }
  return out;
}
function paramNames(schema, acc = [], depth = 0) {
  if (!schema || typeof schema !== 'object' || depth > 3) return acc;
  for (const [k, v] of Object.entries(schema.properties || {})) { acc.push(k); if (v && typeof v === 'object') { if (typeof v.description === 'string') acc.push(v.description); paramNames(v, acc, depth + 1); if (v.items) paramNames(v.items, acc, depth + 1); } }
  return acc;
}
/**
 * Busca herramientas por palabras (español o inglés). `tools` = [{name, description, parameters|input_schema}].
 * Devuelve nombres ordenados por relevancia. `usage` (opcional) = { nombre: usos } para desempatar por lo que más se usa.
 */
/* v240 · `concept: true` (lo usa el modo compacto para decidir de qué herramientas se entrega la ficha entera): cada palabra de la búsqueda
   puntúa por su mejor variante (más la mitad de la segunda), así «programar tarea» no premia más a «update_scheduled_task» (que casa con
   «schedule» y con «scheduled») que a «schedule_task»; a igualdad de puntos, primero el nombre más corto; y solo entra lo que llega a la
   mitad de la mejor puntuación. El orden de siempre (sin `concept`) no cambia. */
function expandGroups(query) {
  const out = [];
  for (const w of words(query)) { const g = [[w, 1]]; const syn = SYN[w] || SYN[w.replace(/s$/, '')]; if (syn) for (const s of syn) g.push([s, 0.8]); if (w.length > 4 && w.endsWith('s')) g.push([w.slice(0, -1), 0.9]); out.push(g); }
  return out;
}
export function search(query, tools, { limit = 6, usage = null, exclude = null, family = true, concept = false } = {}) {
  const q = expand(query); if (!q.size) return [];
  const groups = concept ? expandGroups(query) : null;
  const scored = [];
  for (const t of (tools || [])) {
    if (!t || !t.name || (exclude && exclude.has(t.name))) continue;
    const nameW = words(t.name.replace(/_/g, ' ')); const nameSet = new Set(nameW); const fam = familyOf(t.name);
    const desc = fold(t.description || ''); const params = fold(paramNames(t.parameters || t.input_schema).join(' '));
    let s = 0;
    if (groups) { for (const g of groups) { let best = 0, second = 0; for (const [w, wt] of g) { let x = 0; if (nameSet.has(w)) x += 6 * wt; else if (fold(t.name).includes(w)) x += 4 * wt; if (fam && fam.includes(w)) x += 2 * wt; if (desc.includes(w)) { const first = desc.indexOf(w); x += (first < 160 ? 2.2 : 1.2) * wt; } if (params.includes(w)) x += 0.6 * wt; if (x > best) { second = best; best = x; } else if (x > second) second = x; } s += best + second * 0.5; } }
    else
    for (const [w, wt] of q) {
      if (nameSet.has(w)) s += 6 * wt;
      else if (fold(t.name).includes(w)) s += 4 * wt;
      if (fam && fam.includes(w)) s += 2 * wt;
      if (desc.includes(w)) { const first = desc.indexOf(w); s += (first < 160 ? 2.2 : 1.2) * wt; }
      if (params.includes(w)) s += 0.6 * wt;
    }
    if (s <= 0) continue;
    if (usage && usage[t.name]) s += Math.min(1.5, Math.log10(1 + usage[t.name]) * 0.5);
    scored.push({ name: t.name, s });
  }
  scored.sort((a, b) => b.s - a.s || (concept ? a.name.length - b.name.length : 0) || (a.name < b.name ? -1 : 1));
  const top = scored.length ? scored[0].s : 0;
  const cap = Math.max(1, Math.min(12, limit));
  const picked = scored.filter((x) => x.s >= top * (concept ? 0.5 : 0.34)).slice(0, cap).map((x) => x.name);
  if (!family || !picked.length) return picked;
  /* un estudio se usa entero (proyectos + operaciones + exportar): si lo mejor de la búsqueda pertenece a una familia,
     se carga la familia completa (hasta 14 herramientas en total), no seis piezas sueltas */
  const out = picked.slice(); const fams = [...new Set(picked.slice(0, 3).map((n) => familyOf(n)).filter(Boolean))];
  for (const f of fams) for (const t of (tools || [])) { if (out.length >= 14) break; if (t && t.name && familyOf(t.name) === f && !out.includes(t.name) && !(exclude && exclude.has(t.name))) out.push(t.name); }
  return out;
}


/* ───────────── v240 · qué llamadas pueden ejecutarse A LA VEZ ─────────────
   Solo lo que no depende del orden: leer, buscar, descargar, consultar, generar medios (cada generación es un trabajo independiente) y
   los ayudantes. Todo lo demás —escribir, editar, publicar, programar, mover el navegador o el PC, conectores de terceros, herramientas
   personalizadas— va de una en una y en el orden en que el modelo lo escribió. `shell_exec` solo si TODO el comando es de consulta (shellReadOnly). */
const PAR_READ = /^(list_dir|read_file|read_file_lines|read_file_base64|search_in_file|search_repo|repo_map|web_search|web_fetch|view_image|recall_memory|brain_search|memory_search|memory_read_chunk|memory_recent|memory_get|memory_list|env_where|analytics_sites|analytics_query|blog_sites|blog_posts|blog_seo|media_models|list_provider_models|provider_status|usage_report|list_skills|read_skill|files_browse|files_history|files_diff|list_commits|read_self|planner_overview|list_scheduled_tasks|scheduled_task_runs|gestoria_legal|img_gallery|vid_assets|deep_research|ffprobe_run|mission_status|url_to_base64|result_read|conv_recall|subagent_run)$/;
const PAR_GEN = /^(generate_image|generate_video|generate_3d|generate_media|tts_generate|img_generate_pro)$/;
export function parallelSafe(name, args = {}) {
  const n = String(name || ''); const a = args && typeof args === 'object' ? args : {};
  if (PAR_READ.test(n) || PAR_GEN.test(n)) return true;
  if (n === 'http_request') { const m = String(a.method || 'GET').toUpperCase(); return m === 'GET' || m === 'HEAD'; }
  if (n === 'local_files') return /^(list|ls|read|cat|stat|tree|search|grep|find|exists|du)$/.test(String(a.op || '').toLowerCase());
  if (n === 'shell_exec') return shellReadOnly(a.command);
  if (n === 'tool_call') return a.name && a.name !== 'tool_call' ? parallelSafe(a.name, a.args && typeof a.args === 'object' ? a.args : {}) : false;   /* decide la herramienta de destino */
  return false;
}
/* Un comando de consola va A LA VEZ con otros solo si TODO él es de consulta: cada tramo (separado por | && || ;) empieza por un programa
   de lectura conocido, en una forma que no escribe, y no hay redirecciones a archivo, sustituciones ni segundo plano. Cualquier otra
   cosa —un guion propio, un intérprete, un gestor de paquetes, una compilación, git que cambia…— se ejecuta de una en una y en el orden
   escrito: dos pasos que dependen uno de otro («compila» y luego «prueba lo compilado») no se pisan nunca. */
const SH_PLAIN = new Set(['ls', 'll', 'dir', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'wc', 'stat', 'du', 'df', 'file', 'which', 'whereis', 'type', 'echo', 'printf', 'pwd', 'uname', 'whoami', 'id', 'groups', 'uptime', 'free', 'nproc', 'lscpu', 'lsblk', 'ps', 'pgrep', 'printenv', 'cut', 'tr', 'nl', 'tac', 'rev', 'column', 'jq', 'diff', 'cmp', 'comm', 'md5sum', 'sha1sum', 'sha256sum', 'cksum', 'basename', 'dirname', 'realpath', 'readlink', 'true', 'test', 'sleep', 'ss', 'lsof', 'dig', 'nslookup', 'host']);
const SED_OK = /^(?:(?:\d+|\$)(?:,(?:\d+|\$|\+\d+))?)?(?:[pqd=]|s([^\w\s\\])(?:(?!\1).)*\1(?:(?!\1).)*\1[gIip0-9]*)$/;
const GIT = '^git(?:\\s+-C\\s+\\S+)?\\s+';
const SH_RULE = {   /* programas con una parte de consulta y otra que cambia cosas: solo estas formas van a la vez */
  git: (s) => (new RegExp(GIT + '(status|log|diff|show|rev-parse|ls-files|ls-tree|blame|describe|shortlog|cat-file|grep)\\b').test(s) && !/\s--output\b|\s--ext-diff\b|\s--textconv\b/.test(s)) || new RegExp(GIT + '(branch|remote|tag)(\\s+(-a|-r|-v|-vv|-l|--list|--show-current))*$').test(s) || new RegExp(GIT + 'config\\s+(--get|--list|-l)\\b').test(s),
  systemctl: (s) => /^systemctl\s+(status|show|is-active|is-enabled|is-failed|list-units|list-unit-files|list-timers|cat)\b/.test(s),
  docker: (s) => /^docker\s+(ps|images|logs|inspect|version|info)\b/.test(s),
  npm: (s) => /^npm\s+(ls|list|view|outdated|root|prefix|--version|-v)\b/.test(s),
  node: (s) => /^node\s+(--version|-v)$/.test(s), python: (s) => /^python\s+(--version|-V)$/.test(s), python3: (s) => /^python3\s+(--version|-V)$/.test(s),
  nginx: (s) => /^nginx\s+(-t|-T|-v|-V)$/.test(s),
  curl: (s) => { const x = s.replace(/\s(-o|--output)\s*\/dev\/null(?=\s|$)/g, ' '); return !/\s-X\s*(?!GET\b|HEAD\b)\S|\s--request\s+(?!GET\b|HEAD\b)\S|\s--(data|form|upload|output|remote-name|config|dump-header|cookie-jar|trace|libcurl|stderr|json)\b|\s-[A-Za-z]*[oOdFTKDcJ][A-Za-z]*(\s|$)/.test(x); },
  sed: (s, Q) => { const tk = s.split(/\s+/).slice(1); let script = null; for (let i = 0; i < tk.length; i++) { const t = tk[i]; if (/^-(n|E|r|nE|En|nr|rn|s)$/.test(t)) continue; if (t === '-e') { i++; if (script !== null || i >= tk.length) return false; script = tk[i]; continue; } if (t.startsWith('-')) return false; if (script === null) { script = t; continue; } } if (script === null) return false; const m = /^\u0001(\d+)\u0001$/.exec(script); const txt = m ? String(Q[Number(m[1])] || '') : script; return txt.split(';').map((x) => x.trim()).filter(Boolean).every((x) => SED_OK.test(x)) && txt.trim().length > 0; },
  find: (s) => !/\s-(delete|exec|execdir|ok|okdir|fprint|fprintf|fprint0|fls)\b/.test(s),
  fd: (s) => !/\s(-x|-X|--exec|--exec-batch)\b/.test(s),
  rg: (s) => !/\s--pre\b/.test(s),
  sort: (s) => !/\s--output\b|\s-[A-Za-z]*o[A-Za-z]*(\s|$)/.test(s),
  uniq: (s) => s.split(/\s+/).slice(1).filter((t) => !t.startsWith('-')).length <= 1,
  tree: (s) => !/\s-o\b/.test(s),
  date: (s) => !/\s(-s|--set)\b/.test(s),
  hostname: (s) => /^hostname(\s+-[a-zA-Z]+)?$/.test(s),
  journalctl: (s) => !/--vacuum|--rotate|--flush|\s-f\b|--follow|--setup-keys|--update-catalog/.test(s),
  ping: (s) => /\s-c\s*\d+/.test(s),
  ffprobe: (s) => !/\s-o\b/.test(s),
};
export function shellReadOnly(command) {
  const c = String(command || '').trim(); if (!c || c.length > 2000 || /[\r\n]/.test(c)) return false;
  if (/`|\$\(|<\(|>\(/.test(c)) return false;                   /* sustituciones: no se sabe qué ejecutan */
  /* las cadenas entre comillas se apartan (su contenido no decide nada, salvo el guion de sed); «2>&1» y «> /dev/null» no escriben archivos */
  const Q = []; const bare = c.replace(/'[^']*'|"[^"]*"/g, (m) => { Q.push(m.slice(1, -1)); return '\u0001' + (Q.length - 1) + '\u0001'; }).replace(/[12]?>>?\s*\/dev\/null|2>&1|&>\s*\/dev\/null/g, ' ');
  if (/['"<>]/.test(bare)) return false;                        /* comillas sin cerrar o cualquier otra redirección */
  if (/(^|[^&])&([^&]|$)/.test(bare)) return false;             /* segundo plano */
  for (let seg of bare.split(/\|\||&&|;|\|/)) {
    seg = seg.trim().replace(/\s+/g, ' '); if (!seg) return false;
    seg = seg.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S* )+/, '');   /* VAR=valor delante del programa */
    if (/^cd( \S+)?$/.test(seg)) continue;                      /* «cd carpeta && …»: decide el tramo siguiente */
    const prog = (/^([A-Za-z0-9_.-]+)( |$)/.exec(seg) || [])[1] || '';
    if (SH_PLAIN.has(prog)) continue;
    const rule = SH_RULE[prog]; if (!rule || !rule(seg, Q)) return false;
  }
  return true;
}

/* ───────────── v240 · modo compacto: lo que un modelo pequeño necesita para no perderse ───────────── */
/** Una línea por herramienta (nombre + primera frase): lo que tool_search enseña del resto de la familia sin gastar contexto. */
export function brief(t) {
  const d = String((t && t.description) || '').replace(/\s+/g, ' ').trim();
  let s = d; const m = /^(.{24,150}?[.;:])(\s|$)/.exec(d); if (m) s = m[1]; else if (d.length > 150) s = d.slice(0, 147) + '…';
  return `${t.name} — ${s}`;
}
/** Nombres parecidos a uno que no existe (un modelo pequeño escribe «search_web» por «web_search»). */
export function suggest(name, tools, { limit = 4 } = {}) {
  const raw = fold(name).replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, ''); if (!raw) return [];
  const parts = raw.split('_').filter((w) => w.length >= 2); const scored = [];
  for (const t of (tools || [])) {
    if (!t || !t.name) continue; const n = fold(t.name); const tp = n.split('_'); let s = 0;
    if (n === raw) s += 10; else if (n.includes(raw) || raw.includes(n)) s += 4;
    for (const w of parts) { if (tp.includes(w)) s += 3; else if (w.length >= 4 && n.includes(w)) s += 1.5; }
    if (s >= 3) scored.push({ name: t.name, s: s - Math.abs(tp.length - parts.length) * 0.2 });
  }
  scored.sort((a, b) => b.s - a.s || (a.name < b.name ? -1 : 1));
  const out = scored.slice(0, limit).map((x) => x.name);
  return out.length ? out : search(String(name || '').replace(/_/g, ' '), tools, { limit, family: false });
}

/* ───────────── herramientas del motor ───────────── */
export function engineToolDefs({ compact = false, subagents = true, families = [] } = {}) {
  const fam = families.length ? ' Families: ' + families.join(', ') + '.' : '';
  const defs = [
    { name: 'tool_search', description: 'Find more tools. Only the everyday tools are loaded; the rest of the toolbox (studios for image, video, music and 3D, bookkeeping and legal, blog, analytics, scheduler, deploy, Drive, MCP connectors, the user\'s PC, model routing, etc.) is loaded on demand. Pass a few keywords in Spanish or English (for example "factura gestoria", "video subtitles", "programar tarea") and the matching tools become callable right away. Search before concluding that something cannot be done.' + fam + (compact ? ' The result gives each matching tool with its parameters: run the one you need with tool_call {"name":"…","args":{…}}. Other tools of the same family come as one line each; search their exact name to get their parameters. One search is usually enough: do not repeat it.' : ''),
      parameters: { type: 'object', properties: { query: { type: 'string', description: 'Keywords for the capability you need.' }, limit: { type: 'integer', description: 'How many tools to load (default 6, max 12).' } }, required: ['query'] } },
    { name: 'result_read', description: 'Read more of a tool result that was shortened before it reached you. A shortened result ends with a line like «resultado completo: id R12 · 48.210 caracteres». Pass that id with either offset/length (characters) to page through it, or grep (a plain text or /regex/) to get only the matching lines with their context. Use it instead of running the tool again.',
      parameters: { type: 'object', properties: { id: { type: 'string' }, offset: { type: 'integer' }, length: { type: 'integer', description: 'Characters to return (default 12000, max 40000).' }, grep: { type: 'string', description: 'Text or /regex/ to filter lines.' }, context: { type: 'integer', description: 'Lines of context around each match (default 2).' } }, required: ['id'] } },
    { name: 'conv_recall', description: 'Look up the full record of THIS conversation, including parts that were summarized to save context. Use it when a summary mentions something whose exact detail you need (a value, a command, what the user literally wrote, a tool result). q searches every message and tool result; or pass seq to read around one entry. Nothing in this conversation is ever lost: the summary is a map, this tool is the territory.',
      parameters: { type: 'object', properties: { q: { type: 'string', description: 'Words to search for.' }, seq: { type: 'integer', description: 'Read the entries around this sequence number.' }, role: { type: 'string', enum: ['user', 'assistant', 'tool', 'any'] }, limit: { type: 'integer' } } } },
  ];
  if (compact) defs.push({ name: 'tool_call', description: 'Run a tool found with tool_search. Pass its exact name and, inside args, its arguments exactly as the search result describes them. The tools you were given directly (shell_exec, read_file, web_search…) are called by their own name, not through tool_call.', parameters: { type: 'object', properties: { name: { type: 'string', description: 'Exact tool name from the search result.' }, args: { type: 'object', description: 'Arguments of that tool.' } }, required: ['name'] } });
  if (subagents) defs.push({ name: 'subagent_run', description: 'Hand a self-contained chunk of READING or RESEARCH to a helper agent that works in its own context and returns a report. It costs a fraction of your own context because the pages, files and listings it reads never enter this conversation; the helper usually runs on a cheaper model. Worth it when the work is bulky and separable: study a site or a codebase, gather facts from many pages, compare options, audit many files. Not worth it for a quick lookup, for anything you must judge line by line yourself, or for steps that depend on each other. The helper knows nothing of this conversation: brief it like a colleague who just walked in (goal, what you already know, where to look, the exact shape of the answer you want, what to leave out). It can read and browse but cannot modify anything unless you set tools:"all". Independent chunks can go to several helpers launched together in ONE response: they work at the same time and all the reports come back at once. Launch a helper only when it is really needed: every helper spends tokens.',
    parameters: { type: 'object', properties: { task: { type: 'string', description: 'The full brief.' }, tools: { type: 'string', enum: ['read', 'all'], description: 'read (default): look, search and browse only. all: may also change things.' }, model: { type: 'string', enum: ['fast', 'balanced', 'same'], description: 'fast (default): cheapest capable model. balanced: mid tier for work that needs judgment. same: your own model.' }, max_steps: { type: 'integer' } }, required: ['task'] } });
  return defs;
}

/**
 * Catálogo congelado de una conversación.
 *   tools      → [{name, description, parameters}] (catálogo completo del agente + PC + personalizadas)
 *   mode       → 'defer' (núcleo cargado + resto diferido) | 'all' (todo cargado) | 'compact' (núcleo + buscador + ejecutor)
 *   coreNames  → nombres del núcleo, en orden
 * Devuelve { loaded[], deferred[], mode } con definiciones internas ya ordenadas (el adaptador las pasa al formato del proveedor).
 */
export function buildCatalog({ tools, mode = 'defer', coreNames = DEFAULT_CORE, subagents = true } = {}) {
  const seen = new Set(); const all = [];
  for (const t of (tools || [])) { if (!t || !t.name || seen.has(t.name) || ENGINE_TOOLS.includes(t.name)) continue; seen.add(t.name); all.push({ name: t.name, description: String(t.description || ''), parameters: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} } }); }
  const byName = new Map(all.map((t) => [t.name, t]));
  const families = [...new Set(all.map((t) => familyOf(t.name)).filter(Boolean))].sort();
  const eng = engineToolDefs({ compact: mode === 'compact', subagents, families });
  if (mode === 'all') {
    const rest = all.slice().sort((a, b) => (a.name < b.name ? -1 : 1));
    return { mode, loaded: [...eng.filter((t) => t.name !== 'tool_search' && t.name !== 'tool_call'), ...rest], deferred: [], families };
  }
  const core = []; for (const n of coreNames) { const t = byName.get(n); if (t) core.push(t); }
  const coreSet = new Set(core.map((t) => t.name));
  const deferred = all.filter((t) => !coreSet.has(t.name)).sort((a, b) => (a.name < b.name ? -1 : 1));
  return { mode, loaded: [...core, ...eng], deferred, families };
}

/** Texto de ayuda con las familias disponibles (va en el prompt fijo: orienta la búsqueda sin cargar definiciones). */
export function capabilityIndex(catalog) {
  const by = new Map();
  for (const t of (catalog.deferred || [])) { const f = familyOf(t.name) || 'otras'; if (!by.has(f)) by.set(f, []); by.get(f).push(t.name); }
  const LABEL = { image_studio: 'Image Studio (layered design editor, vector, templates, pro generation/edit)', video_studio: 'Video Studio (timeline editor, captions, render)', music_studio: 'Music Studio (DAW, render, stems)', gestoria: 'Gestoría (invoices, expenses, bank, taxes, legal search, documents)', studio3d: '3D Studio (scenes, characters, generation)', game: 'Game bridge (live game world)', files_lab: 'Files Lab (GitHub tree, diff/merge, sync central↔GitHub, connections)', task_lab: 'Task Lab scheduler (recurring and future tasks, social posts)', dragon: 'Avatar / dragon pet (identity sheet the user writes, pose videos, evolution with price and preview, levels & medals) · avatar_resume = the résumé of your DEMONSTRATED skills + its shareable card: use it when asked what you can do or have done', media: 'Media generation (video, 3D, voice, music models, image edit)', ffmpeg: 'ffmpeg / ffprobe', drive: 'Google Drive', routing: 'Model routing, delegates, council, usage report', tool_ext: 'Create and audit custom tools', memory: 'Diary memory, skills, forget', research: 'Deep research with citations', telegram: 'Telegram notifications', terminal: 'Terminal (persistent live sessions for long-running or interactive commands, visible to the user)', pixel: 'Pixel Lab (pixel_art: draw pixel-art sprites and animations as text grids in the user\'s own drawings; the flying pixel pet of the panel) — free, no image model', plataformas: 'The user\'s Bytgon account and platforms (bytgon_account: balance, what this Bytgon spent, everything the account created — also on ai.bytgon.com — and saving it, recharge link · bytgon_chat: the support chat on chat.bytgon.com — inbox, conversations, contacts, teaching the support agent)', base: 'Bytgon Base (bytgon_base: the user\'s own backend for THEIR sites and apps — visitor accounts and login, a document database, file storage and access rules; gives the snippet that connects a site) — free, self-hosted', deploy: 'Launch Lab (deploy sites/apps on the VPS with domains and HTTPS)', control: 'Control (device_control: see and operate one of the user\'s own paired devices — PC, browser or phone — as ONE task in this run; the user watches live and confirms risky steps)', pc: "The user's own computer (folders in their browser, apps, screen, mouse, keyboard) — only when connected", mcp: 'MCP connectors', blog: 'Blog (sites, posts, SEO, media, publishing)', analytics: 'Web analytics', github: 'GitHub workflows, commits, self-patch proposals', otras: 'Other' };
  const lines = [];
  for (const [f, names] of [...by.entries()].sort()) lines.push(`- ${LABEL[f] || f}: ${names.length <= 6 ? names.join(', ') : names.slice(0, 5).join(', ') + ', … (' + names.length + ')'}`);
  return lines.join('\n');
}

/** Ficha en texto de una herramienta (modo compacto: lo que devuelve tool_search). */
export function card(t) {
  return `### ${t.name}\n${String(t.description || '').slice(0, 1800)}\nparameters: ${JSON.stringify(t.parameters || t.input_schema || {}).slice(0, 4000)}`;
}

export default { TOOLBOX_BUILD, DEFAULT_CORE, ENGINE_TOOLS, familyOf, search, parallelSafe, shellReadOnly, brief, suggest, engineToolDefs, buildCatalog, capabilityIndex, card };
