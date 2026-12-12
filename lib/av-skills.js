// lib/av-skills.js — v221 · AVATAR LAB 2 (parte 2): EL CATÁLOGO DE HABILIDADES y cómo se demuestran
// =====================================================================================================================
// El currículum del agente sale de lo que HA HECHO, no de lo que dice: cada llamada a una herramienta que salió bien es una
// evidencia de las habilidades que demuestra. Este módulo es puro (sin disco ni red): dice qué habilidades hay (con nombre de
// mercado, por áreas), cuáles demuestra una llamada, y qué nivel corresponde a un historial de evidencias.
//   AREAS · SKILLS · skill(id)
//   detect({ name, args, result })   → [ [habilidad, peso], … ]   (vacío si la llamada no demuestra nada)
//   isOk(result)                     → ¿salió bien?
//   levelOf({ ok, days, last }, now) → { level 0–4, label, fresh }
//   rankOf(resumen)                  → { id, name, level 1–5 }    (el rango global, por trabajo demostrado)
// Reglas de precisión: solo cuenta HACER (leer un archivo o listar una carpeta no es una habilidad); de la consola solo se mira
// QUÉ PROGRAMA se lanza (nunca se guarda el comando); una palabra dentro de un «heredoc» no cuenta como programa.
// =====================================================================================================================
export const SKILLS_BUILD = '221.0';

export const AREAS = [
  { id: 'prog', name: 'Programación' }, { id: 'sys', name: 'Sistemas y DevOps' }, { id: 'design', name: 'Diseño e imagen' }, { id: 'av', name: 'Vídeo y audio' },
  { id: 'web', name: 'Internet y marketing' }, { id: 'auto', name: 'Automatización e IA' }, { id: 'biz', name: 'Finanzas y gestión' }, { id: 'data', name: 'Datos y documentos' },
];

/* sh = programas de consola · ext = extensiones de archivos ESCRITOS · tools = herramientas (texto exacto o expresión) · w = peso de
   esa evidencia (por defecto 1; una pieza entera —un vídeo generado, una entrada de blog, un despliegue— pesa más que un comando) */
export const SKILLS = [
  /* ── Programación ── */
  { id: 'python', area: 'prog', name: 'Python', sh: ['python', 'python3', 'pip', 'pip3', 'pytest', 'uv', 'poetry', 'ipython', 'pipx'], ext: ['py', 'ipynb'] },
  { id: 'javascript', area: 'prog', name: 'JavaScript y Node.js', sh: ['node', 'npm', 'npx', 'yarn', 'pnpm', 'bun', 'deno'], ext: ['js', 'mjs', 'cjs', 'jsx'] },
  { id: 'typescript', area: 'prog', name: 'TypeScript', sh: ['tsc', 'tsx', 'ts-node'], ext: ['ts', 'tsx'] },
  { id: 'bash', area: 'prog', name: 'Bash y línea de comandos', ext: ['sh', 'bash'] },   /* + la regla de consola de abajo */
  { id: 'html-css', area: 'prog', name: 'HTML y CSS', ext: ['html', 'htm', 'css', 'scss'] },
  { id: 'sql', area: 'prog', name: 'SQL y bases de datos', sh: ['psql', 'mysql', 'mariadb', 'sqlite3', 'mongosh', 'redis-cli', 'pg_dump', 'mysqldump'], ext: ['sql'] },
  { id: 'git', area: 'prog', name: 'Git y GitHub', sh: ['git', 'gh'], tools: ['list_commits', 'save_local_to_repo', 'files_commit_merge', 'files_revert', 'files_merge', 'dispatch_workflow', 'propose_self_patch'] },
  { id: 'apis', area: 'prog', name: 'APIs e integraciones', sh: ['curl', 'wget', 'http', 'httpie'], tools: ['http_request', 'mcp_call_tool'] },
  { id: 'php', area: 'prog', name: 'PHP', sh: ['php', 'composer'], ext: ['php'] },
  { id: 'go', area: 'prog', name: 'Go', sh: ['go'], ext: ['go'] },
  { id: 'rust', area: 'prog', name: 'Rust', sh: ['cargo', 'rustc'], ext: ['rs'] },
  { id: 'java', area: 'prog', name: 'Java y Kotlin', sh: ['java', 'javac', 'mvn', 'gradle', 'gradlew', 'kotlinc'], ext: ['java', 'kt'] },
  { id: 'cpp', area: 'prog', name: 'C y C++', sh: ['gcc', 'g++', 'clang', 'make', 'cmake'], ext: ['c', 'cc', 'cpp', 'h', 'hpp'] },
  /* ── Sistemas y DevOps ── */
  { id: 'linux', area: 'sys', name: 'Administración de Linux', sh: ['systemctl', 'journalctl', 'service', 'apt', 'apt-get', 'dpkg', 'snap', 'ps', 'kill', 'pkill', 'top', 'htop', 'ss', 'netstat', 'lsof', 'df', 'du', 'free', 'uname', 'chmod', 'chown', 'useradd', 'usermod', 'crontab', 'mount', 'umount', 'sysctl', 'ip', 'hostnamectl', 'timedatectl', 'runuser', 'su', 'dmesg', 'systemd-run', 'loginctl'], tools: ['vps_exec'] },
  { id: 'webserver', area: 'sys', name: 'Servidores web y HTTPS (nginx)', sh: ['nginx', 'certbot', 'apache2ctl', 'apachectl', 'caddy', 'openssl'] },
  { id: 'dns', area: 'sys', name: 'DNS y dominios', sh: ['dig', 'nslookup', 'host', 'whois'] },
  { id: 'docker', area: 'sys', name: 'Docker y contenedores', sh: ['docker', 'docker-compose', 'podman', 'kubectl', 'helm'] },
  { id: 'deploy', area: 'sys', name: 'Despliegue y puesta en producción', sh: ['pm2', 'vercel', 'netlify', 'rsync', 'scp', 'ssh', 'wrangler', 'sshpass'], tools: [['deploy_lab', 3], 'files_vps', 'sync_primary'] },
  { id: 'backup', area: 'sys', name: 'Copias de seguridad y recuperación', sh: ['tar', 'zip', 'unzip', 'gzip', 'gunzip', 'restic', 'borg', 'rclone', '7z'] },
  { id: 'security', area: 'sys', name: 'Seguridad', sh: ['ufw', 'iptables', 'nft', 'fail2ban-client', 'nmap', 'ssh-keygen', 'gpg', 'lynis', 'chkrootkit'], tools: ['tools_audit'] },   /* (una suma de comprobación —md5sum, sha256sum— no es «Seguridad») */
  /* ── Diseño e imagen ── */
  { id: 'image-gen', area: 'design', name: 'Generación de imagen con IA', tools: [['generate_image', 2], ['img_generate_pro', 2], ['edit_image', 2], ['img_edit_pro', 2], 'img_upscale', 'img_remove_bg'] },
  { id: 'graphic', area: 'design', name: 'Diseño gráfico y maquetación', tools: ['img_studio_ops', 'img_studio_projects', 'img_templates', 'img_vectorize'], ext: ['svg'] },
  { id: 'image-proc', area: 'design', name: 'Tratamiento de imagen', sh: ['convert', 'magick', 'identify', 'mogrify', 'pngquant', 'cwebp', 'optipng', 'vtracer', 'potrace', 'exiftool', 'gifsicle'] },
  { id: '3d', area: 'design', name: 'Modelado y animación 3D', sh: ['blender'], tools: ['studio3d_ops', 'studio3d_projects', ['studio3d_generate', 2], ['generate_3d', 2]] },
  /* ── Vídeo y audio ── */
  { id: 'video-edit', area: 'av', name: 'Edición de vídeo', sh: ['ffmpeg', 'ffprobe', 'melt', 'HandBrakeCLI', 'mkvmerge'], tools: ['vid_ops', ['vid_render', 2], 'vid_projects', 'vid_captions', 'vid_autocut', 'vid_template_fill', 'ffmpeg_run', 'ffprobe_run'] },
  { id: 'video-gen', area: 'av', name: 'Generación de vídeo con IA', tools: [['generate_video', 3]] },
  { id: 'audio', area: 'av', name: 'Audio, voz y música', sh: ['sox', 'whisper', 'whisper-cli', 'lame', 'espeak'], tools: [['tts_generate', 2], 'music_studio_ops', 'music_studio_projects', ['music_render', 2], ['music_generate', 2], 'music_tools', 'music_stems'] },
  /* ── Internet y marketing ── */
  { id: 'writing', area: 'web', name: 'Redacción y contenidos', tools: [['blog_write', 3], 'blog_plan', ['blog_publish', 3], 'blog_media'], ext: ['md', 'mdx'] },
  { id: 'seo', area: 'web', name: 'SEO y analítica web', tools: ['blog_seo', 'analytics_query', 'analytics_setup'] },
  { id: 'social', area: 'web', name: 'Redes sociales', tools: [['social_post', 3]] },
  { id: 'comms', area: 'web', name: 'Mensajería y avisos', tools: ['telegram_notify', 'gestoria_notify'] },
  { id: 'research', area: 'web', name: 'Investigación en internet', tools: ['web_search', ['deep_research', 3]] },
  { id: 'web-auto', area: 'web', name: 'Automatización de navegador' },   /* la regla del navegador de abajo */
  /* ── Automatización e IA ── */
  { id: 'scheduling', area: 'auto', name: 'Tareas programadas y flujos de trabajo', tools: [['schedule_task', 2], 'update_scheduled_task', 'run_scheduled_task_now', 'mission_plan', 'mission_update'] },
  { id: 'rpa', area: 'auto', name: 'Control del ordenador (RPA)', tools: [/^sys_(run|open_app|close_app|fs|window|click|mouse_|type|key)/, /^pc_(write_file|mkdir|delete|move|copy)$/] },
  { id: 'agents', area: 'auto', name: 'Orquestación de agentes de IA', sh: ['claude', 'codex', 'aider', 'gemini'], tools: [['delegate_task', 2], ['council_deliberate', 2], ['manus_task', 2]] },
  { id: 'tooling', area: 'auto', name: 'Conectores y herramientas propias', tools: [['register_tool', 3], ['mcp_hub_install', 2], 'mcp_hub_import_json', 'mcp_hub_apply_research', 'learn_from'] },
  { id: 'local-ai', area: 'auto', name: 'Modelos locales', sh: ['ollama', 'llama-server', 'llama-cli', 'lms'] },
  { id: 'vision', area: 'auto', name: 'Visión por computador', tools: ['vision_describe', 'vid_analyze'] },
  /* ── Finanzas y gestión ── */
  { id: 'invoicing', area: 'biz', name: 'Facturación y gastos', tools: ['gestoria_invoices', 'gestoria_expenses'] },
  { id: 'accounting', area: 'biz', name: 'Contabilidad y bancos', tools: ['gestoria_ledger', 'gestoria_bank', 'gestoria_reports', 'gestoria_entities'] },
  { id: 'tax', area: 'biz', name: 'Impuestos y obligaciones legales', tools: ['gestoria_tax', 'gestoria_calendar', 'gestoria_legal', 'gestoria_docs'] },
  /* ── Datos y documentos ── */
  { id: 'data', area: 'data', name: 'Tratamiento de datos (JSON, CSV)', sh: ['jq', 'yq', 'csvcut', 'csvkit', 'xsv', 'mlr'], ext: ['csv', 'tsv', 'parquet'] },
  { id: 'docs', area: 'data', name: 'Documentos y ofimática', sh: ['pandoc', 'libreoffice', 'soffice', 'pdftotext', 'wkhtmltopdf', 'pdftk', 'qpdf'], tools: ['drive_upload', 'drive_upload_from_url', 'drive_upload_from_repo'], ext: ['docx', 'xlsx', 'pptx', 'pdf', 'odt'] },
];
const BY_ID = new Map(SKILLS.map((s) => [s.id, s]));
export const skill = (id) => BY_ID.get(id) || null;
export const areaOf = (id) => { const s = BY_ID.get(id); return s ? AREAS.find((a) => a.id === s.area) : null; };

/* tablas de búsqueda */
const SH = new Map(), EXT = new Map(), TOOL = new Map(), TOOL_RE = [];
for (const s of SKILLS) {
  for (const p of s.sh || []) SH.set(p.toLowerCase(), [...(SH.get(p.toLowerCase()) || []), s.id]);
  for (const e of s.ext || []) EXT.set(e, [...(EXT.get(e) || []), s.id]);
  for (const t of s.tools || []) { const [what, w] = Array.isArray(t) ? t : [t, 1]; if (what instanceof RegExp) TOOL_RE.push([what, s.id, w]); else TOOL.set(what, [...(TOOL.get(what) || []), [s.id, w]]); }
}
/* utilidades clásicas de la consola: usarlas con soltura es «Bash y línea de comandos» */
const UNIX = new Set(['grep', 'egrep', 'awk', 'sed', 'cut', 'sort', 'uniq', 'head', 'tail', 'wc', 'tee', 'xargs', 'find', 'tr', 'cat', 'ls', 'cp', 'mv', 'mkdir', 'ln', 'touch', 'diff', 'cmp', 'printf', 'test', 'stat', 'date', 'basename', 'dirname', 'realpath', 'readlink', 'which', 'for', 'while', 'if', 'case', 'function', 'export', 'source', 'trap', 'read', 'seq', 'sleep', 'timeout', 'nohup']);
const WRAP = new Set(['sudo', 'env', 'nohup', 'time', 'nice', 'ionice', 'stdbuf', 'setsid', 'exec', 'command', 'builtin']);
const SHELL_TOOLS = new Set(['shell_exec', 'terminal', 'sys_run', 'vps_exec']);
const WRITE_TOOLS = new Set(['write_file', 'append_file', 'edit_file_lines', 'search_replace', 'write_binary', 'pc_write_file', 'download_to_repo']);

/** Los programas que lanza una orden de consola (solo nombres; se para en el primer «heredoc»: lo de dentro es texto, no órdenes). */
export function programs(command) {
  let c = String(command == null ? '' : command); const out = new Set();
  const hd = c.search(/<<-?\s*['"]?[A-Za-z_]/); if (hd >= 0) c = c.slice(0, hd);
  /* lo que va dentro de bash -c '…' también son órdenes */
  c = c.replace(/\b(?:bash|sh|zsh)\s+-l?c\s+(['"])([\s\S]*?)\1/g, (m, q, inner) => 'bash ; ' + inner);
  for (const seg of c.split(/&&|\|\||[;|\n]|\$\(|`/)) {
    const toks = seg.trim().replace(/^[({\s]+/, '').split(/\s+/); let i = 0;
    while (i < toks.length) { const t = toks[i]; if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { i++; continue; } const b = t.split('/').pop(); if (WRAP.has(b)) { i++; while (i < toks.length && /^-/.test(toks[i])) { i++; if (/^\d+$/.test(toks[i] || '')) i++; } if (b === 'timeout' && /^\d/.test(toks[i] || '')) i++; continue; } break; }
    let p = (toks[i] || '').split('/').pop().replace(/^["']|["']$/g, ''); if (p === 'timeout' && toks[i + 1]) { i += /^\d/.test(toks[i + 1]) ? 2 : 1; p = (toks[i] || '').split('/').pop(); }
    if (/^[A-Za-z][\w.+-]{0,30}$/.test(p)) out.add(p);
  }
  return [...out];
}
const extOf = (p) => { const m = /\.([A-Za-z0-9]{1,8})$/.exec(String(p || '').split(/[?#]/)[0]); return m ? m[1].toLowerCase() : ''; };
const SOCIAL = /instagram|facebook|youtube|tiktok|linkedin|twitter|threads|pinterest|metricool|buffer|bluesky|mastodon|\bx[_-]/i;
const COMMS = /gmail|outlook|mail|slack|discord|telegram|whatsapp|twilio|sms/i;
const OFFICE = /notion|google[_-]?(docs|sheets|slides|drive)|googledocs|googlesheets|googledrive|airtable|calendar|dropbox|onedrive|excel/i;
const MONEY = /stripe|paypal|quickbooks|holded|xero|invoice|factura/i;

/** ¿Salió bien esa llamada? (un resultado con `ok:false`, con `error`, o una orden que acabó con código distinto de 0, no) */
export function isOk(result) {
  if (result == null) return true; if (typeof result !== 'object') return !/^(error|fallo)\b/i.test(String(result).trim());
  if (result.ok === false || result.error) return false;
  for (const k of ['exit_code', 'exitCode', 'code']) if (typeof result[k] === 'number' && result[k] !== 0) return false;
  return true;
}

/** Qué habilidades demuestra una llamada: [[id, peso], …] sin repetidos. */
export function detect(call) {
  const name = String((call && call.name) || ''); const a = call && call.args && typeof call.args === 'object' ? call.args : {}; const hit = new Map();
  const add = (id, w = 1) => { if (BY_ID.has(id) && (hit.get(id) || 0) < w) hit.set(id, w); };
  if (!name || name === 'notice' || name === 'provider_error') return [];
  for (const [id, w] of TOOL.get(name) || []) add(id, w);
  for (const [re, id, w] of TOOL_RE) if (re.test(name)) add(id, w);
  if (SHELL_TOOLS.has(name)) {
    const ps = programs(a.command || a.cmd || a.script || ''); let unix = 0;
    for (const p of ps) { for (const id of SH.get(p.toLowerCase()) || []) add(id); if (UNIX.has(p)) unix++; }
    if (unix || ps.length >= 2) add('bash');
  }
  if (name === 'ffmpeg_run' || name === 'ffprobe_run') add('video-edit');
  /* archivos ESCRITOS: el lenguaje lo dice la extensión */
  const writes = WRITE_TOOLS.has(name) || ((name === 'local_files' || name === 'sys_fs') && /^(write|append|save|create|put|replace|edit)/i.test(String(a.op || a.action || '')));
  if (writes) for (const id of EXT.get(extOf(a.path || a.file || a.file_path || a.dest || a.to || '')) || []) add(id);
  /* el navegador: abrir y leer es investigar; pulsar, escribir y rellenar es automatizar */
  if (name === 'browser') { const op = String(a.op || a.action || '').toLowerCase(); if (/^(click|type|fill|press|act|select|scroll|eval|submit|drag|upload)/.test(op)) add('web-auto'); else if (op) add('research'); }
  /* conectores: qué servicio se ha manejado */
  if (name === 'mcp_call_tool') { const s = String(a.connector_id || '') + ' ' + String(a.tool_name || ''); if (SOCIAL.test(s)) add('social', 2); if (COMMS.test(s)) add('comms'); if (OFFICE.test(s)) add('docs'); if (MONEY.test(s)) add('invoicing'); if (/github|gitlab/i.test(s)) add('git'); if (/search_console|google[_-]?ads|analytics/i.test(s)) add('seo'); }
  if (name === 'generate_media' || name === 'media_job') { const k = String(a.kind || a.type || a.modality || '').toLowerCase(); if (/video/.test(k)) add('video-gen', 3); else if (/image|imagen/.test(k)) add('image-gen', 2); else if (/audio|music|voice|tts/.test(k)) add('audio', 2); else if (/3d/.test(k)) add('3d', 2); }
  /* herramientas propias (registradas por el usuario o el agente): por su nombre, con prudencia */
  if (!hit.size && !TOOL.has(name) && /_/.test(name)) { if (/video/i.test(name)) add('video-gen', 3); else if (/image|img_gen/i.test(name)) add('image-gen', 2); else if (/tts|voice|music|audio/i.test(name)) add('audio', 2); else if (/^(claude|codex|gpt|gemini)_/i.test(name)) add('agents', 2); }
  return [...hit];
}

/* ───────────── niveles ───────────── */
export const LEVELS = ['', 'Básico', 'Intermedio', 'Avanzado', 'Experto'];
const RULES = [[150, 20], [40, 8], [8, 3], [1, 1]];   /* [evidencias que salieron bien (con su peso), días distintos] para Experto, Avanzado, Intermedio, Básico */
const DAY = 86400000;
/** Nivel de una habilidad: por lo que salió bien, en cuántos días distintos, y si sigue en forma. */
export function levelOf({ ok = 0, days = 0, last = 0 } = {}, now = Date.now()) {
  let level = 0; for (let i = 0; i < RULES.length; i++) if (ok >= RULES[i][0] && days >= RULES[i][1]) { level = 4 - i; break; }
  const age = last ? Math.max(0, Math.floor((now - last) / DAY)) : null;
  /* lo que sigue: cuánto falta para el siguiente nivel (se enseña como una meta honrada, no como una barra que se llena sola) */
  const next = level > 0 && level < 4 ? { level: level + 1, label: LEVELS[level + 1], ok: Math.max(0, RULES[4 - level - 1][0] - ok), days: Math.max(0, RULES[4 - level - 1][1] - days) } : null;
  return { level, label: LEVELS[level], fresh: age != null && age <= 45, stale: age != null && age > 180, age_days: age, next };
}
export const RANKS = [{ id: 'aprendiz', name: 'Aprendiz' }, { id: 'junior', name: 'Júnior' }, { id: 'profesional', name: 'Profesional' }, { id: 'senior', name: 'Sénior' }, { id: 'maestro', name: 'Maestro' }];
/** El rango global, por trabajo demostrado: cuántas habilidades y a qué nivel, y cuántos días de trabajo real. */
export function rankOf({ levels = [], days = 0 } = {}) {
  const at = (n) => levels.filter((l) => l >= n).length; let r = 0;
  if ((at(2) >= 3 || at(3) >= 1) && days >= 10) r = 1;   /* amplitud (tres a nivel Intermedio) o profundidad (una a nivel Avanzado) */
  if (at(2) >= 6 && at(3) >= 2 && days >= 30) r = 2;
  if (at(2) >= 10 && at(3) >= 5 && days >= 60) r = 3;
  if (at(2) >= 15 && at(3) >= 8 && at(4) >= 3 && days >= 120) r = 4;
  return { ...RANKS[r], level: r + 1, of: RANKS.length };
}
export default { SKILLS_BUILD, AREAS, SKILLS, LEVELS, RANKS, skill, areaOf, programs, isOk, detect, levelOf, rankOf };
