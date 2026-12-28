/* assets/panel/respuesta-core.js — v288 «RESPUESTAS» · el núcleo, sin DOM (lo usan el chat del panel y su banco en Node)
 * ============================================================================================================================
 * Convierte lo que escribe el agente (Markdown «de modelo») en una página que se entiende: títulos, negrita, listas, pasos, tablas,
 * avisos, bloques de código y de texto con su botón de copiar, enlaces con «abrir» y «copiar», y los archivos del servidor como fichas.
 *
 *   SEGURO POR CONSTRUCCIÓN: todo lo que viene del texto sale ESCAPADO; las únicas etiquetas y atributos del resultado son los que
 *   escribe este archivo. Un enlace solo lleva http(s), mailto, tel o una dirección de la propia casa; nunca javascript: ni data:.
 *   Las imágenes de otros sitios no se cargan solas (una página con instrucciones escondidas podría sacar datos por esa dirección).
 *
 *   render(texto, opciones) → { html, refs, titulos, opciones, n }
 *       opciones.vivo     el texto aún se está escribiendo (un bloque sin cerrar o una negrita a medias no parpadean)
 *       opciones.t        traduce una frase de interfaz        opciones.ico   dibuja un icono de la casa por su nombre
 *       opciones.medio    (dirección) → { k:'img'|'video'|'audio', src } si el panel sabe enseñarla tal cual (lo público de siempre)
 *       opciones.hosts    nombres de esta casa (para reconocer sus propias direcciones)   opciones.fiables  sitios cuyas imágenes sí se cargan
 *   plano(texto) → el mismo contenido como texto limpio (para copiar o leer en voz alta)
 *   resalta(codigo, lenguaje) → HTML escapado con colores      refDe(cadena) → ¿es un archivo del servidor?
 * ============================================================================================================================ */
(function (G) {
  'use strict';
  var BUILD = '288.0';
  var SPRITE = '/assets/bytgon-icons.svg?v=200';
  var AMP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return AMP[c]; }); }
  function icoDef(n) { return '<svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="' + SPRITE + '#bgi-' + n + '"/></svg>'; }

  /* ── de qué clase es un archivo, por su extensión ── */
  var EXT = {
    video: 'mp4 webm mov m4v mkv avi ogv mpg mpeg', audio: 'mp3 wav ogg oga m4a flac aac opus mid midi', imagen: 'png jpg jpeg gif webp svg bmp avif heic tif tiff',
    pdf: 'pdf', doc: 'doc docx xls xlsx ppt pptx odt ods odp rtf epub pages numbers', zip: 'zip tar gz tgz 7z rar bz2 xz apk aab ipa dmg exe msi deb rpm appimage iso',
    modelo: 'glb gltf obj fbx stl usdz blend',
    texto: 'txt md markdown log csv tsv json jsonl yaml yml xml html htm css js mjs cjs ts tsx jsx py sh bash ps1 bat cmd sql ini conf cfg toml srt vtt ass tex php rb go rs java kt c h cpp cs swift lua vue svelte'
  };
  var CLASE = {}; Object.keys(EXT).forEach(function (k) { EXT[k].split(' ').forEach(function (e) { CLASE[e] = k; }); });
  function extDe(p) { var m = /\.([A-Za-z0-9]{1,9})$/.exec(String(p || '').split(/[?#]/)[0]); return m ? m[1].toLowerCase() : ''; }
  function claseDe(p) { p = rutaDe(p); return /\/$/.test(String(p || '')) || /#\/c\//.test(String(arguments[0] || '')) ? 'carpeta' : (CLASE[extDe(p)] || 'otro'); }
  var ICO = { video: 'film', audio: 'music', imagen: 'image', pdf: 'file-text', doc: 'file-text', zip: 'archive', modelo: 'package', texto: 'file-text', otro: 'file', carpeta: 'folder' };
  var ENTREGABLE = { video: 1, audio: 1, imagen: 1, pdf: 1, doc: 1, zip: 1, modelo: 1 };
  /* la ruta que nombra una referencia: tal cual, o la que lleva dentro una dirección del Files Lab o de su API */
  function rutaDe(ref) {
    var s = String(ref || ''), m = /#\/(?:ver|c)\/[a-z]+\/(.+)$/.exec(s);
    if (m) { try { return m[1].split('/').map(decodeURIComponent).join('/'); } catch (e) { return m[1]; } }
    m = /[?&]path=([^&#]+)/.exec(s); if (m && /\/api\/(?:files|asset)/.test(s)) { try { return decodeURIComponent(m[1].replace(/\+/g, ' ')); } catch (e) { return m[1]; } }
    return s;
  }
  function nombreDe(p) { p = rutaDe(p); var s = String(p || '').split(/[?#]/)[0].replace(/[\\/]+$/, ''); var i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\')); var n = i >= 0 ? s.slice(i + 1) : s; try { n = decodeURIComponent(n); } catch (e) { /* tal cual */ } return n || s; }

  /* ── ¿es un archivo del servidor? ── */
  var RAIZ = /^(?:tmp|home|opt|root|var|etc|srv|mnt|media|usr|Users|Volumes|data|workspace|app|private)$/;
  var TOP = '(?:data\\/files\\/home|assets|memory|history|images|music|videos?|media|output|out|public|dragon|skills|scripts|lib|api|docs|downloads|3d|\\.bytgon-video|\\.bytgon-music)';
  var TOP_RE = new RegExp('^' + TOP + '\\/');
  var Y_URL = /(?:https?:\/\/|www\.)[^\s<>"'`]+/iy, Y_ABS = /~?\/[A-Za-z0-9._-]+\/[^\s<>"'`|*]+/y, Y_REL = new RegExp(TOP + '\\/[^\\s<>"\'`|*]+', 'y');
  var Y_DOM = /(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|es|org|net|io|ai|dev|co|eu|me|info|cloud|tv|xyz|online|store|tech|site|app)(?::\d{2,5})?(?:\/[^\s<>"'`]*)?/iy;
  var Y_WIN = /[A-Za-z]:\\[^\s<>"'`|*]+/y, Y_MAIL = /[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/y, Y_PAG = /\/[a-z0-9][a-z0-9-]*\.html(?:[?#][^\s<>"'`]*)?/y;
  function recorta(u, ruta) {   /* quita la puntuación que cierra la frase, no la que es de la dirección */
    for (;;) { var c = u.charAt(u.length - 1); if (!c) break;
      if (c === ')' || c === ']' || c === '}') { var a = c === ')' ? '(' : c === ']' ? '[' : '{'; if (u.split(a).length - 1 < u.split(c).length - 1) { u = u.slice(0, -1); continue; } break; }
      if ('.,;:!?…»”’\'"*_~|>'.indexOf(c) >= 0 || (c === '/' && !ruta && /[.,;:!?]\/$/.test(u))) { u = u.slice(0, -1); continue; }
      break; }
    return u;
  }
  /** la cadena ENTERA, ¿nombra un archivo o carpeta del servidor? → la referencia (tal cual) o '' */
  function refDe(s, enlace) {
    s = String(s || '').trim(); if (!s || s.length > 1024 || /[\n\r<>]/.test(s)) return '';
    if (/^file:\/\//i.test(s)) return s;
    if (/^[A-Za-z]:[\\/]/.test(s)) return s;
    if (/^~\//.test(s) && s.length > 2) return s;
    if (s.charAt(0) === '/' && s.charAt(1) !== '/') { var seg = s.split('/'); return seg.length >= 3 && RAIZ.test(seg[1]) && seg[2] ? s : ''; }
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) || s.charAt(0) === '#' || s.charAt(0) === '?' || s.charAt(0) === '/') return '';
    if (TOP_RE.test(s) && (/\.[A-Za-z0-9]{1,9}$/.test(s) || /\/$/.test(s))) return s;
    if (enlace && /^[^\s:*?"|]+(?:\/[^\s:*?"|]+)*\.[A-Za-z0-9]{1,9}$/.test(s) && !/^www\./i.test(s) && !/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?:\/|$)/.test(s.replace(/\.[A-Za-z0-9]{1,9}$/, '') + '/') ) return s;   /* destino de un enlace: una ruta relativa con extensión (no un dominio) */
    return '';
  }
  /* una dirección de ESTA casa que en realidad apunta a un archivo privado (el Files Lab, su API, o algo que el servidor no sirve) */
  function propia(u, O) {
    var m = /^(?:https?:\/\/([^\/?#]+))?(\/[^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(u); if (!m) return '';
    if (m[1]) { var h = m[1].toLowerCase(), hs = O.hosts || []; if (hs.indexOf(h) < 0) return ''; } else if (!m[2]) return '';
    var p = m[2] || '/', q = m[3] || '', f = m[4] || '';
    if (/^\/files-lab(?:-classic)?\.html$/.test(p) && /^#\/(?:ver|c)\/[a-z]+\/./.test(f)) return u;
    if (p === '/api/files' && /[?&]action=raw\b/.test(q)) return u;
    if (p === '/api/asset') { var mp = /[?&]path=([^&#]+)/.exec(q), pa = ''; if (mp) { try { pa = decodeURIComponent(mp[1].replace(/\+/g, ' ')); } catch (e) { pa = mp[1]; } } if (/^\/?(?:data|history|\.bytgon-video|\.bytgon-music)\//.test(pa)) return u; }   /* esa ruta solo sirve lo público: esto es privado */
    if (/^\/(?:data|memory|history|\.bytgon-video|\.bytgon-music)\//.test(p)) return u;
    return '';
  }
  function hrefSeguro(u) {
    u = String(u || '').trim(); if (!u) return '';
    if (/^https?:\/\/[^\s\/?#]/i.test(u)) return u;
    if (/^www\.[^\s\/?#]+\.[a-z]{2,}/i.test(u)) return 'https://' + u;
    if (/^mailto:[^\s]+@[^\s]+$/i.test(u) || /^tel:[+0-9()\s.-]{3,}$/i.test(u)) return u;
    if (u.charAt(0) === '/' && u.charAt(1) !== '/' && u.charAt(1) !== '\\') return u;   /* de la propia casa */
    return '';
  }
  function hostDe(u) { var m = /^https?:\/\/([^\/?#:]+)/i.exec(u); return m ? m[1].toLowerCase().replace(/^www\./, '') : ''; }
  function cortaUrl(u) { var m = /^https?:\/\/([^\/?#]+)([^?#]*)(.*)$/i.exec(u); if (!m) return u; var p = m[2] || ''; try { p = decodeURI(p); } catch (e) { /* tal cual */ } if (p.length > 46) p = p.slice(0, 22) + '…' + p.slice(-20); var r = m[3] ? (m[3].length > 18 ? m[3].slice(0, 16) + '…' : m[3]) : ''; return m[1].replace(/^www\./, '') + (p === '/' ? '' : p) + r; }

  /* ── resaltado de código (pequeño, sin dependencias) ── */
  function grupos(re, cls) { return { re: re, cls: cls }; }
  var KW_JS = 'async await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield true false null undefined';
  var KW_PY = 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield True False None self';
  var KW_SH = 'if then else elif fi for while until do done case esac function in select return exit export local readonly unset set source alias';
  var KW_SQL = 'select from where and or not insert into values update set delete create table alter drop index join left right inner outer on as group by order having limit offset union all distinct null is in like between exists primary key foreign references default';
  var KW_PS = 'if else elseif foreach for while do switch function param return try catch finally throw break continue in begin process end';
  function kw(l, i) { return new RegExp('\\b(?:' + l.split(' ').join('|') + ')\\b', i ? 'gi' : 'g').source; }
  var LENG = {
    sh: grupos(new RegExp('(^[ \\t]*#.*$|[ \\t]#.*$)|("(?:\\\\.|[^"\\\\])*"|\'[^\']*\')|(\\$\\{[^}\\n]*\\}|\\$[A-Za-z_][A-Za-z0-9_]*|\\$[0-9@#?*!$-])|(' + kw(KW_SH) + ')|((?:^|[ \\t])--?[A-Za-z][A-Za-z0-9-]*)|(\\b\\d+(?:\\.\\d+)?\\b)', 'gm'), ['c', 's', 'v', 'k', 'o', 'n']),
    ps: grupos(new RegExp('(#.*$|<#[\\s\\S]*?#>)|("(?:`.|[^"`])*"|\'[^\']*\')|(\\$[A-Za-z_][A-Za-z0-9_:.]*)|(\\b(?:' + KW_PS.split(' ').join('|') + ')\\b|\\b[A-Z][a-z]+-[A-Z][A-Za-z]+\\b)|((?:^|[ \\t])-[A-Za-z][A-Za-z0-9]*)|(\\b\\d+(?:\\.\\d+)?\\b)', 'gim'), ['c', 's', 'v', 'k', 'o', 'n']),
    cmd: grupos(/(^[ \t]*(?:rem\b|::).*$)|("[^"\n]*")|(%[A-Za-z0-9_~]+%?|![A-Za-z0-9_]+!)|(\b(?:echo|set|if|else|for|in|do|goto|call|exit|not|exist|defined|cd|del|copy|start|setlocal|endlocal)\b)|((?:^|[ \t])\/[A-Za-z?]+)|(\b\d+\b)/gim, ['c', 's', 'v', 'k', 'o', 'n']),
    json: grupos(/("(?:\\.|[^"\\\n])*"(?=\s*:))|("(?:\\.|[^"\\\n])*")|(\b(?:true|false|null)\b)|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)/g, ['a', 's', 'k', 'n']),
    js: grupos(new RegExp('(\\/\\/.*$|\\/\\*[\\s\\S]*?\\*\\/)|("(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\'|`(?:\\\\.|[^`\\\\])*`)|(' + kw(KW_JS) + ')|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b[A-Za-z_$][A-Za-z0-9_$]*(?=\\())', 'gm'), ['c', 's', 'k', 'n', 'f']),
    py: grupos(new RegExp('(#.*$)|("""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:\\\\.|[^"\\\\\\n])*"|\'(?:\\\\.|[^\'\\\\\\n])*\')|(' + kw(KW_PY) + ')|(\\b\\d+(?:\\.\\d+)?\\b)|(\\b[A-Za-z_][A-Za-z0-9_]*(?=\\()|^[ \\t]*@[A-Za-z_.]+)', 'gm'), ['c', 's', 'k', 'n', 'f']),
    html: grupos(/(<!--[\s\S]*?-->)|("[^"\n]*"|'[^'\n]*')|(<\/?[A-Za-z][A-Za-z0-9:-]*|\/?>)|(\b[A-Za-z_:][A-Za-z0-9_:.-]*(?==))/g, ['c', 's', 'k', 'a']),
    css: grupos(/(\/\*[\s\S]*?\*\/)|("[^"\n]*"|'[^'\n]*')|(@[a-z-]+|!important)|(#[0-9a-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s|ms|deg|fr)?\b)|(\b[a-z-]+(?=\s*:))/g, ['c', 's', 'k', 'n', 'a']),
    sql: grupos(new RegExp('(--.*$|\\/\\*[\\s\\S]*?\\*\\/)|(\'(?:\'\'|[^\'])*\')|(\\b(?:' + KW_SQL.split(' ').join('|') + ')\\b)|(\\b\\d+(?:\\.\\d+)?\\b)', 'gim'), ['c', 's', 'k', 'n']),
    yaml: grupos(/(#.*$)|("(?:\\.|[^"\\\n])*"|'[^'\n]*')|(^[ \t]*-?[ \t]*[A-Za-z0-9_."'\/-]+(?=:(?:[ \t]|$)))|(\b(?:true|false|null|yes|no|on|off)\b)|(-?\b\d+(?:\.\d+)?\b)/gim, ['c', 's', 'a', 'k', 'n']),
    ini: grupos(/(^[ \t]*[#;].*$)|("(?:\\.|[^"\\\n])*"|'[^'\n]*')|(^[ \t]*\[[^\]\n]*\])|(^[ \t]*[A-Za-z0-9_.-]+(?=[ \t]*=))|(\b\d+(?:\.\d+)?\b)/gm, ['c', 's', 'k', 'a', 'n'])
  };
  var ALIAS = { bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh', terminal: 'sh', sh: 'sh', shellscript: 'sh', powershell: 'ps', ps1: 'ps', pwsh: 'ps', ps: 'ps', cmd: 'cmd', bat: 'cmd', batch: 'cmd', dos: 'cmd',
    json: 'json', jsonc: 'json', json5: 'json', jsonl: 'json', javascript: 'js', js: 'js', mjs: 'js', jsx: 'js', typescript: 'js', ts: 'js', tsx: 'js', node: 'js', python: 'py', py: 'py', python3: 'py',
    html: 'html', xml: 'html', svg: 'html', vue: 'html', css: 'css', scss: 'css', less: 'css', sql: 'sql', mysql: 'sql', postgres: 'sql', postgresql: 'sql', sqlite: 'sql', yaml: 'yaml', yml: 'yaml',
    ini: 'ini', toml: 'ini', env: 'ini', dotenv: 'ini', conf: 'ini', properties: 'ini', nginx: 'ini', diff: 'diff', patch: 'diff' };
  /** código → HTML escapado con <span class="rp-k|s|c|n|v|o|a|f|mas|menos|loc"> */
  function resalta(code, lang) {
    code = String(code == null ? '' : code); var L = ALIAS[String(lang || '').toLowerCase()];
    if (!L || code.length > 60000) return esc(code);
    if (L === 'diff') return code.split('\n').map(function (l) { var c = /^\+(?!\+\+ )/.test(l) ? 'mas' : /^-(?!-- )/.test(l) ? 'menos' : /^@@/.test(l) ? 'loc' : /^(?:\+\+\+ |--- |diff |index )/.test(l) ? 'c' : ''; return c ? '<span class="rp-' + c + '">' + esc(l) + '</span>' : esc(l); }).join('\n');
    var g = LENG[L], re = g.re, out = '', last = 0, m; re.lastIndex = 0;
    while ((m = re.exec(code))) {
      if (!m[0]) { re.lastIndex++; continue; }
      var c = ''; for (var i = 1; i < m.length; i++) if (m[i] !== undefined) { c = g.cls[i - 1]; break; }
      out += esc(code.slice(last, m.index)) + '<span class="rp-' + c + '">' + esc(m[0]) + '</span>'; last = m.index + m[0].length;
    }
    return out + esc(code.slice(last));
  }
  var ETIQ = { sh: ['Comando', 'terminal'], ps: ['PowerShell', 'terminal'], cmd: ['Símbolo del sistema', 'terminal'], json: ['JSON', 'file-text'], js: ['JavaScript', 'file-text'], py: ['Python', 'file-text'], html: ['HTML', 'file-text'], css: ['CSS', 'file-text'], sql: ['SQL', 'file-text'], yaml: ['YAML', 'file-text'], ini: ['Configuración', 'file-text'], diff: ['Cambios', 'file-text'] };
  function etiquetaDe(lang) {
    var l = String(lang || '').toLowerCase();
    if (l === 'prompt') return ['Prompt', 'message-square-text'];
    if (!l || l === 'text' || l === 'txt' || l === 'plain' || l === 'plaintext' || l === 'texto' || l === 'markdown' || l === 'md') return ['Texto para copiar', 'file-text'];
    if (l === 'bytgon-browser-task') return ['Tarea para tu navegador', 'globe'];
    var a = ALIAS[l]; if (a && ETIQ[a]) return l === 'typescript' || l === 'ts' || l === 'tsx' ? ['TypeScript', 'file-text'] : l === 'xml' ? ['XML', 'file-text'] : l === 'toml' ? ['TOML', 'file-text'] : l === 'env' || l === 'dotenv' ? ['Variables', 'file-text'] : ETIQ[a];
    return [l.length <= 14 ? l.charAt(0).toUpperCase() + l.slice(1) : 'Código', 'file-text'];
  }

  /* ── texto en línea ── */
  var PUNT = /[!-\/:-@\[-`{-~]/;
  function esPalabra(c) { return !!c && /[A-Za-z0-9_À-￿]/.test(c); }
  function cierraCodigo(s, j, run) { var n = s.length; while (j < n) { var k = s.indexOf('`', j); if (k < 0) return -1; var e = k; while (e < n && s.charAt(e) === '`') e++; if (e - k === run) return k; j = e; } return -1; }
  /** [texto](destino "título") a partir de un «[» → { texto, dest, fin } o null */
  function enlaceEn(s, i) {
    var n = s.length, j = i + 1, prof = 1;
    while (j < n && prof) { var c = s.charAt(j);
      if (c === '\\') { j += 2; continue; } if (c === '\n' && s.charAt(j + 1) === '\n') return null;
      if (c === '`') { var e = j; while (e < n && s.charAt(e) === '`') e++; var k = cierraCodigo(s, e, e - j); if (k >= 0) { j = k + (e - j); continue; } j = e; continue; }
      if (c === '[') prof++; else if (c === ']') prof--; j++; }
    if (prof || s.charAt(j) !== '(') return null;
    var txt = s.slice(i + 1, j - 1), k2 = j + 1, dest = '';
    while (k2 < n && /[ \t]/.test(s.charAt(k2))) k2++;
    if (s.charAt(k2) === '<') { var g = s.indexOf('>', k2); if (g < 0 || s.slice(k2, g).indexOf('\n') >= 0) return null; dest = s.slice(k2 + 1, g); k2 = g + 1; }
    else { var p = 0, st = k2; while (k2 < n) { var ch = s.charAt(k2); if (ch === '\\' && k2 + 1 < n) { k2 += 2; continue; } if (ch === '(') p++; else if (ch === ')') { if (!p) break; p--; } else if (/\s/.test(ch)) break; k2++; } dest = s.slice(st, k2).replace(/\\([()\\ ])/g, '$1'); }
    while (k2 < n && /[ \t]/.test(s.charAt(k2))) k2++;
    if (s.charAt(k2) === '"' || s.charAt(k2) === "'") { var q = s.charAt(k2), f = s.indexOf(q, k2 + 1); if (f > 0 && s.slice(k2, f).indexOf('\n') < 0) { k2 = f + 1; while (k2 < n && /[ \t]/.test(s.charAt(k2))) k2++; } }
    if (s.charAt(k2) !== ')') {   /* una ruta con espacios escrita sin escapar: vale hasta el «)» que cierra la línea, si acaba en extensión */
      var fl = s.indexOf('\n', j); var linea = s.slice(j + 1, fl < 0 ? n : fl), c2 = -1;
      if (/^(?:\/|~\/|[A-Za-z]:\\|data\/files\/)/.test(linea.trim())) for (;;) { c2 = linea.indexOf(')', c2 + 1); if (c2 < 0) break; var cand = linea.slice(0, c2).trim(); if (cand.indexOf('](') >= 0) { c2 = -1; break; } if (/\.[A-Za-z0-9]{1,9}$/.test(cand)) return { texto: txt, dest: cand, fin: j + 1 + c2 + 1 }; }
      return null; }
    return { texto: txt, dest: dest.trim(), fin: k2 + 1 };
  }
  /** énfasis a partir de un «*» o «_» → { tag, inner, fin } o null */
  function enfasis(s, i, vivo) {
    var c = s.charAt(i), n = s.length, j = i; while (j < n && s.charAt(j) === c) j++; var run = j - i; if (run > 3) return null;
    var sig = s.charAt(j); if (!sig || /\s/.test(sig)) return null;
    if ((c === '_' || run === 1) && esPalabra(s.charAt(i - 1))) return null;   /* nombre_con_guiones y 2*3*4 no son cursiva */
    var marca = run === 3 ? c + c + c : run === 2 ? c + c : c, k = j;
    for (;;) { k = s.indexOf(marca, k); if (k < 0) break;
      var antes = s.charAt(k - 1), desp = s.charAt(k + run);
      if (antes === '\\') { k += 1; continue; }
      if (run === 1 && (desp === c || antes === c)) { var e = k; while (s.charAt(e) === c) e++; k = e; continue; }   /* un «**» de dentro no cierra una cursiva */
      if (/\s/.test(antes) || ((c === '_' || run === 1) && esPalabra(desp))) { k += run; continue; }
      if (s.slice(j, k).indexOf('\n\n') >= 0) return null;
      return { tag: run === 1 ? 'em' : 'strong', doble: run === 3, inner: s.slice(j, k), fin: k + run }; }
    if (vivo && run >= 2 && s.slice(j).indexOf('\n') < 0 && s.length - j < 400) return { tag: 'strong', doble: run === 3, inner: s.slice(j), fin: n };   /* a medio escribir: la negrita llega hasta donde va el texto */
    return null;
  }
  function par(s, i, marca) { var j = i + 2, k = s.indexOf(marca, j); if (k <= j || /\s/.test(s.charAt(j)) || /\s/.test(s.charAt(k - 1)) || s.slice(j, k).indexOf('\n') >= 0) return null; return { inner: s.slice(j, k), fin: k + 2 }; }

  function Ctx(O) { this.O = O; this.refs = []; this.vistas = {}; this.pend = []; this.tarj = 0; this.tit = []; this.n = { codigo: 0, enlaces: 0, archivos: 0, tablas: 0, medios: 0 }; }
  function tx(C, s) { return esc(C.O.t ? C.O.t(s) : s); }
  function ic(C, n) { return (C.O.ico || icoDef)(n); }
  function btn(C, accion, icono, texto, extra) { return '<button type="button" class="rp-btn' + (extra ? ' ' + extra : '') + '" data-rp="' + accion + '">' + ic(C, icono) + '<span>' + tx(C, texto) + '</span></button>'; }
  function btnIco(C, accion, icono, titulo, extra) { return '<button type="button" class="rp-bi' + (extra ? ' ' + extra : '') + '" data-rp="' + accion + '" title="' + tx(C, titulo) + '" aria-label="' + tx(C, titulo) + '">' + ic(C, icono) + '</button>'; }

  /* un archivo del servidor citado en el texto: ficha pequeña en su sitio; si es algo «para ti» (vídeo, imagen, PDF, zip…), además su ficha grande */
  function ficha(ref, C, modo, cola) {
    var cl = claseDe(ref), nom = nombreDe(ref); C.n.archivos++; if (C.refs.indexOf(ref) < 0) C.refs.push(ref);
    if (modo === 'tarjeta') return tarjetaArchivo(ref, C);
    if (ENTREGABLE[cl] && !C.vistas[ref] && C.tarj + C.pend.length < (C.O.maxTarjetas || 12)) { C.vistas[ref] = 1; C.pend.push(ref); }
    return '<span class="rp-f" data-rp-ref="' + esc(ref) + '" data-rp-clase="' + cl + '"' + (cola ? ' data-rp-cola="' + esc(cola) + '"' : '') + ' role="button" tabindex="0" title="' + tx(C, 'Ver las opciones de este archivo') + '"><span class="rp-f-i">' + ic(C, ICO[cl]) + '</span><span class="rp-f-n">' + esc(modo === 'nombre' ? nom : ref) + '</span></span>';
  }
  function tarjetaArchivo(ref, C) {
    var cl = claseDe(ref); C.tarj++; C.vistas[ref] = 1; if (C.refs.indexOf(ref) < 0) C.refs.push(ref);
    return '<div class="rp-arch" data-rp-ref="' + esc(ref) + '" data-rp-clase="' + cl + '" data-rp-tarjeta="1"><div class="rp-arch-v"></div><div class="rp-arch-c"><span class="rp-arch-i">' + ic(C, ICO[cl]) + '</span><div class="rp-arch-t"><b class="rp-arch-n">' + esc(nombreDe(ref)) + '</b><span class="rp-arch-d rp-ui">' + tx(C, 'Archivo de tu servidor') + '</span></div></div>' +
      '<div class="rp-arch-b rp-ui">' + btn(C, 'ruta', 'copy', 'Copiar ruta') + '</div></div>';
  }
  /* un enlace: en una frase, píldora con su botón de copiar; solo en su línea, tarjeta con «Abrir» y «Copiar enlace» */
  function enlaceHtml(href, etiquetaHtml, C, tarjeta, titulo) {
    C.n.enlaces++;
    var mail = /^mailto:/i.test(href), tel = /^tel:/i.test(href), fuera = /^https?:/i.test(href), copia = mail ? href.replace(/^mailto:/i, '').split('?')[0] : tel ? href.replace(/^tel:/i, '') : href;
    var at = ' href="' + esc(href) + '"' + (mail || tel ? '' : ' target="_blank" rel="noopener noreferrer"');
    if (tarjeta) {
      var sub = fuera ? cortaUrl(href) : copia;
      return '<div class="rp-enlace" data-rp-url="' + esc(copia) + '"><div class="rp-enlace-c"><span class="rp-enlace-i">' + ic(C, mail ? 'mail' : tel ? 'phone' : 'globe') + '</span><div class="rp-enlace-t"><b>' + (titulo || esc(fuera ? hostDe(href) : copia)) + '</b><span class="rp-enlace-u">' + esc(sub) + '</span></div></div>' +
        '<div class="rp-enlace-b rp-ui"><a class="rp-btn rp-btn-p"' + at + '>' + ic(C, mail ? 'mail' : tel ? 'phone' : 'external-link') + '<span>' + tx(C, mail ? 'Escribir' : tel ? 'Llamar' : 'Abrir') + '</span></a>' + btn(C, 'enlace', 'copy', mail ? 'Copiar correo' : tel ? 'Copiar número' : 'Copiar enlace') + '</div></div>';
    }
    return '<span class="rp-l" data-rp-url="' + esc(copia) + '"><a class="rp-l-a"' + at + '>' + etiquetaHtml + '<span class="rp-l-x">' + ic(C, mail ? 'mail' : tel ? 'phone' : 'arrow-up-right') + '</span></a>' + btnIco(C, 'enlace', 'copy', mail ? 'Copiar correo' : tel ? 'Copiar número' : 'Copiar enlace', 'rp-l-c rp-ui') + '</span>';
  }
  /* imagen, vídeo o audio que el panel ya sabe enseñar (lo público); lo de otros sitios no se carga solo */
  function medioHtml(med, original, alt, C) {
    C.n.medios++;
    var src = med.src, ext = /^https?:/i.test(src) && (C.O.hosts || []).indexOf(hostDe(src)) < 0 && (C.O.hosts || []).indexOf((/^https?:\/\/([^\/?#]+)/i.exec(src) || [])[1]) < 0;
    var fiable = !ext || fiableHost(src, C.O);
    var barra = '<figcaption class="rp-fig-b rp-ui">' + (alt ? '<span class="rp-fig-t" translate="no">' + esc(alt) + '</span>' : '<span class="rp-fig-t"></span>') + '<a class="rp-bi" href="' + esc(src) + '" target="_blank" rel="noopener noreferrer" title="' + tx(C, 'Abrir en otra pestaña') + '" aria-label="' + tx(C, 'Abrir en otra pestaña') + '">' + ic(C, 'external-link') + '</a>' + btnIco(C, 'baja', 'download', 'Descargar') + btnIco(C, 'enlace', 'copy', 'Copiar enlace') + '</figcaption>';
    if (med.k === 'img') {
      if (!fiable) return '<figure class="rp-fig rp-fig-espera" data-rp-url="' + esc(src) + '" data-rp-alt="' + esc(alt || '') + '"><div class="rp-fig-aviso rp-ui"><span class="rp-fig-ai">' + ic(C, 'image') + '</span><div><b>' + tx(C, 'Imagen de otro sitio') + '</b><span class="rp-fig-h" translate="no">' + esc(hostDe(src)) + '</span></div>' + btn(C, 'cargaimg', 'eye', 'Ver imagen', 'rp-btn-p') + '</div></figure>';
      return '<figure class="rp-fig rp-fig-img" data-rp-url="' + esc(src) + '"><img class="chat-inline-img rp-img" src="' + esc(src) + '" alt="' + esc(alt || '') + '" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-src-original="' + esc(original) + '" data-rp="luz">' + barra + '</figure>';
    }
    if (med.k === 'video') return '<figure class="rp-fig rp-fig-video" data-rp-url="' + esc(src) + '"><video class="chat-inline-video rp-video" controls playsinline preload="' + (fiable && !C.O.vivo ? 'metadata' : 'none') + '" src="' + esc(src) + '"></video>' + barra + '</figure>';
    return '<figure class="rp-fig rp-fig-audio" data-rp-url="' + esc(src) + '"><audio class="chat-inline-audio rp-audio" controls preload="' + (fiable && !C.O.vivo ? 'metadata' : 'none') + '" src="' + esc(src) + '"></audio>' + barra + '</figure>';
  }
  function fiableHost(u, O) { var h = hostDe(u); if (!h) return true; var L = O.fiables || []; for (var i = 0; i < L.length; i++) { var f = String(L[i]).toLowerCase(); if (h === f || (f.charAt(0) === '.' ? h.slice(-f.length) === f || h === f.slice(1) : false)) return true; } return false; }
  /* una dirección encontrada en el texto (desnuda, en un enlace o en código) */
  function direccion(u, etiquetaHtml, C, tarjeta, alt) {
    var p = propia(u, C.O); if (p) return ficha(p, C, tarjeta ? 'tarjeta' : 'nombre');
    var med = C.O.medio ? C.O.medio(u) : medioDef(u); if (med && med.k) return medioHtml(med, u, alt || '', C);
    var h = hrefSeguro(u); if (!h) return etiquetaHtml || esc(u);
    return enlaceHtml(h, etiquetaHtml || esc(cortaVista(u)), C, tarjeta, etiquetaHtml && tarjeta ? etiquetaHtml : '');
  }
  function cortaVista(u) { return u.length > 72 ? u.slice(0, 48) + '…' + u.slice(-18) : u; }
  function medioDef(u) { if (!/^https?:\/\//i.test(u)) return null; var c = claseDe(u); return c === 'imagen' ? { k: 'img', src: u } : c === 'video' ? { k: 'video', src: u } : c === 'audio' ? { k: 'audio', src: u } : null; }
  /* lo que sigue a una ruta en su misma línea, si tras ella hay un espacio: un nombre con espacios («…/clip final.mp4») se corta ahí.
     El servidor dice hasta dónde llega el archivo que existe de verdad; lo ya sabido lo da opciones.extiende(ruta, cola). */
  function colaDe(s, fin) { if (s.charAt(fin) !== ' ') return ''; var e = s.indexOf('\n', fin), c = s.slice(fin, Math.min(e < 0 ? s.length : e, fin + 140)); return /\S/.test(c) ? c : ''; }
  function alarga(ref, s, fin, C) { var cola = colaDe(s, fin), ex = cola && C.O.extiende ? String(C.O.extiende(ref, cola) || '') : ''; if (ex && cola.slice(0, ex.length) === ex) return { ref: ref + ex, mas: ex.length, cola: '' }; return { ref: ref, mas: 0, cola: cola }; }
  function codigoEnLinea(c, C) {
    if (c.length > 2 && c.charAt(0) === ' ' && c.charAt(c.length - 1) === ' ' && c.trim()) c = c.slice(1, -1);
    var t = c.trim();
    if (/^(?:https?:\/\/|www\.)[^\s<>"'`]+$/i.test(t) && hrefSeguro(t)) return direccion(t, '', C, false);
    var r = refDe(t); if (r) return ficha(r, C, '');
    return '<code class="rp-ci" data-rp="codigo" title="' + tx(C, 'Copiar') + '">' + esc(c) + '</code>';
  }
  function inl(s, C, prof) {
    var out = '', buf = '', i = 0, n = s.length, ch, m; prof = prof || 0;
    function suelta() { if (buf) { out += esc(buf); buf = ''; } }
    while (i < n) {
      ch = s.charAt(i);
      if (ch === '\\' && i + 1 < n && PUNT.test(s.charAt(i + 1))) { buf += s.charAt(i + 1); i += 2; continue; }
      if (ch === '\n') { suelta(); out += '<br>'; i++; while (i < n && /[ \t]/.test(s.charAt(i))) i++; continue; }
      if (ch === '`') { var j = i; while (j < n && s.charAt(j) === '`') j++; var run = j - i, cl = cierraCodigo(s, j, run);
        if (cl >= 0) { suelta(); out += codigoEnLinea(s.slice(j, cl), C); i = cl + run; continue; }
        if (C.O.vivo && s.indexOf('\n', j) < 0 && j < n) { suelta(); out += '<code class="rp-ci">' + esc(s.slice(j)) + '</code>'; i = n; continue; }
        buf += s.slice(i, j); i = j; continue; }
      if (prof < 6) {
        if (ch === '!' && s.charAt(i + 1) === '[' && (m = enlaceEn(s, i + 1))) { suelta(); out += imagen(m, C); i = m.fin; continue; }
        if (ch === '[' && (m = enlaceEn(s, i))) { suelta(); out += enlaceMd(m, C, prof); i = m.fin; continue; }
        if ((ch === '*' || ch === '_') && (m = enfasis(s, i, C.O.vivo))) { suelta(); var den = inl(m.inner, C, prof + 1); out += m.doble ? '<strong><em>' + den + '</em></strong>' : '<' + m.tag + '>' + den + '</' + m.tag + '>'; i = m.fin; continue; }
        if (ch === '~' && s.charAt(i + 1) === '~' && (m = par(s, i, '~~'))) { suelta(); out += '<del>' + inl(m.inner, C, prof + 1) + '</del>'; i = m.fin; continue; }
        if (ch === '=' && s.charAt(i + 1) === '=' && (m = par(s, i, '=='))) { suelta(); out += '<mark>' + inl(m.inner, C, prof + 1) + '</mark>'; i = m.fin; continue; }
      }
      if (ch === '<') {
        var a = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i.exec(s.slice(i, i + 2100)); if (a) { suelta(); out += direccion(a[1], '', C, false); i += a[0].length; continue; }
        var b = /^<br\s*\/?>/i.exec(s.slice(i, i + 8)); if (b) { suelta(); out += '<br>'; i += b[0].length; continue; }
      }
      var ant = s.charAt(i - 1);
      if (!ant || !/[A-Za-z0-9_\/.~%@\\-]/.test(ant)) {
        if (ch === 'h' || ch === 'H' || ch === 'w' || ch === 'W') { Y_URL.lastIndex = i; m = Y_URL.exec(s);
          if (m) { var u = recorta(m[0]); if (u.length > 8 && (/^https?:\/\/[^\s\/?#.]+(?:\.[^\s\/?#.]+|:\d+)|^https?:\/\/localhost/i.test(u) || /^www\.[^\s\/?#]+\.[a-z]{2,}/i.test(u))) { suelta(); out += direccion(u, '', C, false); i += u.length; continue; } } }
        if (ch === '/' && s.substr(i, 16) === '/api/asset?path=') { var fa = i + 16; while (fa < n && !/[\s<>"'`)\]]/.test(s.charAt(fa))) fa++; var ua = recorta(s.slice(i, fa)); if (ua.length > 16) { suelta(); out += direccion(ua, '', C, false); i += ua.length; continue; } }   /* la dirección de un archivo público del proyecto, escrita suelta */
        if (ch === '/' || ch === '~') { Y_ABS.lastIndex = i; m = Y_ABS.exec(s);
          if (m) { var r1 = recorta(m[0], true), r2 = refDe(r1); if (r2) { var x1 = alarga(r2, s, i + r1.length, C); suelta(); out += ficha(x1.ref, C, '', x1.cola); i += r1.length + x1.mas; continue; } }
          if (ch === '/') { Y_PAG.lastIndex = i; m = Y_PAG.exec(s); if (m) { var pg = recorta(m[0]); suelta(); out += direccion(pg, '', C, false); i += pg.length; continue; } } }
        if (/[A-Za-z.]/.test(ch)) {
          if (s.charAt(i + 1) === ':' && s.charAt(i + 2) === '\\') { Y_WIN.lastIndex = i; m = Y_WIN.exec(s); if (m) { var w = recorta(m[0], true), xw = alarga(w, s, i + w.length, C); suelta(); out += ficha(xw.ref, C, '', xw.cola); i += w.length + xw.mas; continue; } }
          Y_REL.lastIndex = i; m = Y_REL.exec(s);
          if (m) { var q1 = recorta(m[0], true), q2 = refDe(q1);
            if (q2) { var md = C.O.medio ? C.O.medio(q1) : null; suelta(); out += md && md.k ? medioHtml(md, q1, '', C) : ficha(q2, C, ''); i += q1.length; continue; }
            if (/^data\/files\/home\/./.test(q1) && colaDe(s, i + q1.length)) { var xq = alarga(q1, s, i + q1.length, C); suelta(); out += ficha(xq.ref, C, '', xq.cola); i += q1.length + xq.mas; continue; } }
        }
        if (/[A-Za-z0-9]/.test(ch) && s.indexOf('.', i) > i) { Y_DOM.lastIndex = i; m = Y_DOM.exec(s);   /* una dirección sin «https://» */
          if (m) { var dm = recorta(m[0]), tras = s.charAt(i + dm.length); if (dm.indexOf('.') > 0 && !/[A-Za-z0-9_@\\-]/.test(tras) && !(tras === '.' && /[A-Za-z0-9]/.test(s.charAt(i + dm.length + 1))) && /\.[a-z]{2,6}(?::\d+)?(?:\/|$)/i.test(dm) && (/\.(?:com|es|org|net|io|dev|eu)(?::\d+)?(?:\/|$)/i.test(dm) || /[\/:]/.test(dm))) { suelta(); out += direccion('https://' + dm, esc(cortaVista(dm)), C, false); i += dm.length; continue; } } }
        if (/[A-Za-z0-9]/.test(ch) && s.indexOf('@', i) > i) { Y_MAIL.lastIndex = i; m = Y_MAIL.exec(s); if (m && !/[\/:]/.test(s.charAt(i + m[0].length))) { suelta(); out += enlaceHtml('mailto:' + m[0], esc(m[0]), C, false); i += m[0].length; continue; } }
      }
      buf += ch; i++;
    }
    suelta(); return out;
  }
  function enlaceMd(m, C, prof) {
    var d = m.dest, r = refDe(d, true); if (r) return ficha(r, C, 'nombre');
    var p = propia(d, C.O); if (p) return ficha(p, C, 'nombre');
    var etiqueta = inl(m.texto, { O: C.O, refs: [], vistas: {}, pend: [], tarj: 99, tit: [], n: { codigo: 0, enlaces: 0, archivos: 0, tablas: 0, medios: 0 }, sinEnlaces: 1 }, 7).replace(/<\/?(?:a|button|span class="rp-l[^>]*)[^>]*>/g, '');
    var med = C.O.medio ? C.O.medio(d) : null; if (med && med.k && med.k !== 'img') return medioHtml(med, d, plano1(m.texto), C);
    var h = hrefSeguro(d); if (!h) return esc('[' + m.texto + '](' + d + ')');
    return enlaceHtml(h, etiqueta || esc(cortaVista(d)), C, false);
  }
  function imagen(m, C) {
    var d = m.dest, alt = plano1(m.texto), r = refDe(d, true) || propia(d, C.O);
    var med = C.O.medio ? C.O.medio(d) : medioDef(d); if (med && med.k) return medioHtml(med, d, alt, C);
    if (r) return ficha(r, C, 'tarjeta');
    if (/^https?:\/\//i.test(d)) return medioHtml({ k: 'img', src: d }, d, alt, C);
    return esc('![' + m.texto + '](' + d + ')');
  }
  function plano1(s) { return String(s || '').replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|\*|_|~~|==|`)/g, '').trim(); }

  /* ── bloques ── */
  function sangria(l) { var m = /^[ \t]*/.exec(l)[0], n = 0; for (var i = 0; i < m.length; i++) n += m.charAt(i) === '\t' ? 4 - (n % 4) : 1; return n; }
  function quita(l, k) { var n = 0, i = 0; while (i < l.length && n < k) { var c = l.charAt(i); if (c === ' ') n++; else if (c === '\t') n += 4 - (n % 4); else break; i++; } return l.slice(i); }
  var RE_VALLA = /^( {0,3})(`{3,}|~{3,})[ \t]*([^`\s]*)[^`]*$/, RE_TIT = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*#*[ \t]*$/, RE_REGLA = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/, RE_CITA = /^ {0,3}>/;
  function marca(l) {
    var m = /^([ \t]*)(?:([-*+•·‣▪–])|(\d{1,9})([.)]))(?:([ \t]+)(.*)|[ \t]*)$/.exec(l); if (!m) return null;
    if (m[2] && m[6] === undefined && !/^[ \t]*[-*+•]$/.test(l)) return null;
    var ind = sangria(m[1]), ancho = (m[2] ? 1 : m[3].length + 1) + (m[5] ? Math.min(m[5].replace(/\t/g, '    ').length, 4) : 1);
    if ((m[2] === '–' || m[2] === '·') && !m[6]) return null;
    return { ind: ind, ord: !!m[3], num: m[3] ? Number(m[3]) : 0, col: ind + ancho, txt: m[6] || '' };
  }
  function celdas(l) {
    var s = l.trim(); if (s.charAt(0) === '|') s = s.slice(1); if (/(^|[^\\])\|$/.test(s)) s = s.slice(0, -1);
    var out = [], cur = '', i = 0, n = s.length;
    while (i < n) { var c = s.charAt(i);
      if (c === '\\' && s.charAt(i + 1) === '|') { cur += '|'; i += 2; continue; }
      if (c === '`') { var e = i; while (e < n && s.charAt(e) === '`') e++; var k = cierraCodigo(s, e, e - i); if (k >= 0) { cur += s.slice(i, k + (e - i)); i = k + (e - i); continue; } cur += s.slice(i, e); i = e; continue; }
      if (c === '|') { out.push(cur.trim()); cur = ''; i++; continue; }
      cur += c; i++; }
    out.push(cur.trim()); return out;
  }
  function esGuia(l) { return /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(l) && l.indexOf('-') >= 0; }
  function empiezaBloque(l, sig, enParrafo) {
    if (RE_VALLA.test(l) || RE_TIT.test(l) || RE_REGLA.test(l) || RE_CITA.test(l)) return true;
    var mk = marca(l); if (mk && mk.txt && (!enParrafo || !mk.ord || mk.num === 1)) return true;
    if (l.indexOf('|') >= 0 && sig !== undefined && esGuia(sig) && (sig.indexOf('|') >= 0 || /^\s*\|/.test(l))) return true;
    return false;
  }
  var AVISOS = [
    [/^\[!(?:NOTE|NOTA|INFO)\]/i, 'nota'], [/^\[!(?:TIP|CONSEJO)\]/i, 'consejo'], [/^\[!(?:IMPORTANT|IMPORTANTE)\]/i, 'importante'], [/^\[!(?:WARNING|AVISO|ATENCI[OÓ]N)\]/i, 'aviso'], [/^\[!(?:CAUTION|DANGER|PELIGRO|CUIDADO)\]/i, 'peligro'],
    [/^(?:\*\*|__)?(?:ℹ️?\s*)?(?:nota|note|info|información)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'nota'], [/^(?:\*\*|__)?(?:💡\s*)?(?:consejo|tip|truco|sugerencia|idea)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'consejo'],
    [/^(?:\*\*|__)?(?:❗\s*)?(?:importante|important|clave)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'importante'], [/^(?:\*\*|__)?(?:⚠️?\s*)?(?:aviso|atención|ojo|advertencia|warning|cuidado)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'aviso'],
    [/^(?:\*\*|__)?(?:🚫\s*|⛔\s*|❌\s*)?(?:peligro|danger|no hagas|prohibido)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'peligro'], [/^(?:\*\*|__)?(?:✅\s*)?(?:hecho|listo|resultado|conclusión|resumen)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?/i, 'ok'],
    [/^(?:ℹ️|ℹ)\s/, 'nota'], [/^💡\s/, 'consejo'], [/^(?:⚠️|⚠)\s/, 'aviso'], [/^(?:❗|‼️)\s/, 'importante'], [/^(?:🚫|⛔|❌)\s/, 'peligro'], [/^✅\s/, 'ok']
  ];
  var AVISO_T = { nota: ['Nota', 'info'], consejo: ['Consejo', 'lightbulb'], importante: ['Importante', 'circle-alert'], aviso: ['Atención', 'triangle-alert'], peligro: ['Cuidado', 'triangle-alert'], ok: ['Hecho', 'check'] };

  function bloques(L, C, prof) {
    var out = [], i = 0, n = L.length, m; prof = prof || 0;
    while (i < n) {
      var l = L[i];
      if (!l.trim()) { i++; continue; }
      if ((m = RE_VALLA.exec(l))) {   /* bloque de código o de texto */
        var ind = m[1].length, car = m[2].charAt(0), lar = m[2].length, cuerpo = [], j = i + 1, cerr = false;
        var fin = new RegExp('^ {0,3}' + (car === '`' ? '`' : '~') + '{' + lar + ',}[ \\t]*$');
        while (j < n) { if (fin.test(L[j])) { cerr = true; break; } cuerpo.push(quita(L[j], ind)); j++; }
        out.push({ t: 'code', lang: m[3], text: cuerpo.join('\n'), abierta: !cerr }); i = cerr ? j + 1 : j; continue;
      }
      if ((m = RE_TIT.exec(l))) { out.push({ t: 'h', n: m[1].length, c: m[2] }); i++; continue; }
      if (RE_REGLA.test(l)) { out.push({ t: 'hr' }); i++; continue; }
      if (RE_CITA.test(l)) { var q = []; while (i < n && RE_CITA.test(L[i])) { q.push(L[i].replace(/^ {0,3}> ?/, '')); i++; }
        var tipo = '', prim = 0; while (prim < q.length && !q[prim].trim()) prim++;
        var rot = '';
        if (prim < q.length) for (var a = 0; a < AVISOS.length; a++) if (AVISOS[a][0].test(q[prim].trim())) { tipo = AVISOS[a][1]; var l0 = q[prim].trim(), mm = AVISOS[a][0].exec(l0);
          if (a >= 5 && a < 11) { rot = mm[0].replace(/[*_:]/g, '').replace(/^[^A-Za-zÁÉÍÓÚÑáéíóúñ¿¡]+/, '').trim(); rot = rot.charAt(0).toUpperCase() + rot.slice(1); }   /* la palabra que usó el agente es el título */
          q[prim] = l0.slice(mm[0].length).trim(); break; }
        out.push({ t: 'quote', kind: tipo, rot: rot, c: prof < 5 ? bloques(q, C, prof + 1) : [{ t: 'p', c: q.join('\n') }] }); continue; }
      if (l.indexOf('|') >= 0 && i + 1 < n && esGuia(L[i + 1]) && (L[i + 1].indexOf('|') >= 0 || /^\s*\|/.test(l))) {   /* tabla */
        var cab = celdas(l), guia = celdas(L[i + 1]);
        if (cab.length >= 1 && guia.length >= 1 && Math.abs(cab.length - guia.length) <= 1) {
          var al = guia.map(function (g) { var iz = g.charAt(0) === ':', de = g.charAt(g.length - 1) === ':'; return iz && de ? 'center' : de ? 'right' : iz ? 'left' : ''; });
          var filas = []; i += 2; while (i < n && L[i].trim() && L[i].indexOf('|') >= 0 && !RE_VALLA.test(L[i])) { filas.push(celdas(L[i])); i++; }
          out.push({ t: 'table', head: cab, align: al, rows: filas }); continue; }
      }
      var mk = marca(l);
      if (mk && (mk.txt || (i + 1 < n && sangria(L[i + 1]) > mk.ind && L[i + 1].trim()))) {   /* lista */
        var base = mk.ind, items = [], suelta = false, ord = mk.ord, ini = mk.num, esp = mk.num;
        while (i < n) {
          var k = marca(L[i]); if (!k || k.ind > base + 1 || k.ind < base - 1 || k.ord !== ord) break;
          if (ord && items.length && k.num !== esp && k.num !== ini) break; esp = k.num + 1;
          var cont = [k.txt], col = k.col; i++;
          while (i < n) {
            var x = L[i];
            if (!x.trim()) { var z = i + 1; while (z < n && !L[z].trim()) z++; if (z >= n) { i = z; break; }
              var sz = sangria(L[z]), kz = marca(L[z]);
              if (sz >= base + 2 && !(kz && kz.ind <= base + 1)) { cont.push(''); i++; continue; }
              if (kz && kz.ind >= base - 1 && kz.ind <= base + 1) { if (kz.ord === ord && (!ord || kz.num === esp || kz.num === ini)) suelta = true; i = z; }
              break; }
            var kx = marca(x), sx = sangria(x);
            if (kx && kx.ind <= base + 1) break;
            if (sx >= base + 2) { cont.push(quita(x, Math.min(sx, col))); i++; continue; }
            if (empiezaBloque(x, L[i + 1], true)) break;
            cont.push(x.trim()); i++;
          }
          var tarea = null, t0 = /^\[([ xX])\][ \t]+/.exec(cont[0]); if (t0) { tarea = t0[1] !== ' '; cont[0] = cont[0].slice(t0[0].length); }
          items.push({ tarea: tarea, c: prof < 8 ? bloques(cont, C, prof + 1) : [{ t: 'p', c: cont.join('\n') }] });
          if (i < n && !L[i].trim()) break;
        }
        out.push({ t: ord ? 'ol' : 'ul', start: ini, items: items, suelta: suelta }); continue;
      }
      /* párrafo (o bloque sangrado, que se respeta tal cual) */
      var p = [l]; i++;
      while (i < n && L[i].trim() && !empiezaBloque(L[i], L[i + 1], true)) {
        if (/^ {0,3}=+[ \t]*$/.test(L[i]) && p.length === 1) { out.push({ t: 'h', n: 1, c: p[0].trim() }); p = null; i++; break; }
        p.push(L[i]); i++; }
      if (!p) continue;
      if (p.length >= 2 && p.every(function (y) { return /^(?: {4,}|\t)/.test(y); })) { out.push({ t: 'code', lang: '', text: p.map(function (y) { return quita(y, 4); }).join('\n'), abierta: false, sangrado: true }); continue; }
      out.push({ t: 'p', c: p.map(function (y) { return y.replace(/^[ \t]+/, '').replace(/[ \t]+$/, ''); }).join('\n') });
    }
    return out;
  }

  /* un párrafo que es SOLO un enlace o SOLO un archivo: su tarjeta */
  function solo(txt, C) {
    var s = txt.trim(); if (!s || s.indexOf('\n') >= 0 || s.length > 1200) return '';
    var pre = /^(?:(?:\*\*|__)?(?:📎|🔗|👉|➡️|→|▶️?|🎬|🎥|📹|🖼️?|📄|📁|📂|🎵|🎧)\s*(?:\*\*|__)?\s*)/.exec(s); if (pre) s = s.slice(pre[0].length).trim();
    var m = /^(\*\*|__|\*|_)?(`+)?<?([^`<>*]+?)>?\2(\1)?[.]?$/.exec(s), c = m ? m[3].trim() : '';
    if (c && c.indexOf(' ') < 0) {
      if (/^(?:https?:\/\/|www\.)\S+$/i.test(c) && hrefSeguro(c)) return direccion(c, '', C, true);
      var r = refDe(c); if (r) return ficha(r, C, 'tarjeta');
    } else if (c && !m[1]) { var r3 = refDe(c); if (r3 && m[2]) return ficha(r3, C, 'tarjeta'); }
    if (/^(?:~?\/|[A-Za-z]:\\|data\/files\/home\/)[^<>|*"`\n]+\.[A-Za-z0-9]{1,9}$/.test(s) && !/\.[A-Za-z0-9]{1,9}\s/.test(s) && !/\s(?:~?\/|[A-Za-z]:\\)/.test(s)) { var r4 = refDe(s); if (r4) return ficha(r4, C, 'tarjeta'); }
    var e = s.charAt(0) === '[' ? enlaceEn(s, 0) : null;
    if (e && /^[.\s]*$/.test(s.slice(e.fin))) {
      var d = e.dest, r2 = refDe(d, true) || propia(d, C.O); if (r2) return ficha(r2, C, 'tarjeta');
      var med = C.O.medio ? C.O.medio(d) : null; if (med && med.k) return medioHtml(med, d, plano1(e.texto), C);
      var h = hrefSeguro(d); if (h) return enlaceHtml(h, '', C, true, esc(plano1(e.texto)) || '');
    }
    return '';
  }
  function parrafo(txt, C, envuelve) {
    var u = solo(txt, C); if (u) return u + pendientes(C);
    var h = inl(txt, C, 0);
    return (envuelve ? '<p class="rp-p">' + h + '</p>' : h) + pendientes(C);
  }
  function pendientes(C) { if (!C.pend.length) return ''; var h = ''; while (C.pend.length) { var r = C.pend.shift(); C.vistas[r] = 0; h += tarjetaArchivo(r, C); } return h; }
  var LARGO = 26;
  function codigoHtml(b, C) {
    C.n.codigo++;
    var et = etiquetaDe(b.lang), lineas = b.text ? b.text.split('\n').length : 0, prosa = et[0] === 'Texto para copiar' || et[0] === 'Prompt';
    var largo = !b.abierta && lineas > LARGO;
    return '<div class="rp-code' + (prosa ? ' rp-code-prosa' : '') + (largo ? ' rp-code-largo' : '') + (b.abierta ? ' rp-code-abierta' : '') + '" data-rp-lang="' + esc(String(b.lang || '').toLowerCase().slice(0, 24)) + '">' +
      '<div class="rp-code-h rp-ui"><span class="rp-code-l">' + ic(C, et[1]) + '<span>' + tx(C, et[0]) + '</span></span><span class="rp-code-n">' + (lineas > 1 ? lineas + ' ' + tx(C, 'líneas') : '') + '</span>' +
      (prosa ? '' : btnIco(C, 'ajusta', 'corner-down-left', 'Ajustar las líneas al ancho')) + btn(C, 'copia', 'copy', 'Copiar', 'rp-copia') + '</div>' +
      '<pre class="rp-pre" tabindex="0"><code>' + (prosa ? esc(b.text) : resalta(b.text, b.lang)) + '</code></pre>' +
      (largo ? '<button type="button" class="rp-code-mas rp-ui" data-rp="mas">' + ic(C, 'chevron-down') + '<span>' + tx(C, 'Ver todo') + '</span></button>' : '') + '</div>';
  }
  function tablaHtml(b, C) {
    C.n.tablas++;
    var cols = b.head.length; b.rows.forEach(function (r) { if (r.length > cols) cols = r.length; });
    function fila(r, tag) { var h = '<tr>'; for (var i = 0; i < cols; i++) { var a = b.align[i]; h += '<' + tag + (a ? ' style="text-align:' + a + '"' : '') + '>' + (r[i] ? inl(r[i], C, 1) : '') + '</' + tag + '>'; } return h + '</tr>'; }
    return '<div class="rp-tabla"><div class="rp-tabla-s" tabindex="0"><table><thead>' + fila(b.head, 'th') + '</thead><tbody>' + b.rows.map(function (r) { return fila(r, 'td'); }).join('') + '</tbody></table></div>' +
      '<div class="rp-tabla-b rp-ui"><span class="rp-tabla-n">' + b.rows.length + ' ' + tx(C, b.rows.length === 1 ? 'fila' : 'filas') + '</span>' + btn(C, 'tabla', 'copy', 'Copiar tabla') + '</div></div>' + pendientes(C);
  }
  function pinta(B, C, raiz) {
    var h = '';
    for (var i = 0; i < B.length; i++) {
      var b = B[i];
      if (b.t === 'p') h += parrafo(b.c, C, true);
      else if (b.t === 'h') { var id = C.tit.length; if (raiz) C.tit.push({ n: b.n, t: plano1(b.c) }); h += '<div class="rp-h rp-h' + Math.min(b.n, 4) + '" role="heading" aria-level="' + Math.min(b.n + 2, 6) + '"' + (raiz ? ' data-rp-sec="' + id + '"' : '') + '>' + inl(b.c, C, 0) + '</div>' + pendientes(C); }
      else if (b.t === 'code') h += codigoHtml(b, C);
      else if (b.t === 'hr') h += '<hr class="rp-hr">';
      else if (b.t === 'quote') { var av = AVISO_T[b.kind]; h += av ? '<div class="rp-aviso rp-aviso-' + b.kind + '"><div class="rp-aviso-t rp-ui">' + ic(C, av[1]) + (b.rot ? '<span translate="no">' + esc(b.rot) + '</span>' : '<span>' + tx(C, av[0]) + '</span>') + '</div><div class="rp-aviso-c">' + pinta(b.c, C, false) + '</div></div>' : '<blockquote class="rp-cita">' + pinta(b.c, C, false) + '</blockquote>'; }
      else if (b.t === 'table') h += tablaHtml(b, C);
      else if (b.t === 'ul' || b.t === 'ol') {
        var tareas = b.items.some(function (x) { return x.tarea !== null; });
        h += '<' + b.t + ' class="rp-lista' + (b.t === 'ol' ? ' rp-pasos' : '') + (b.suelta ? ' rp-suelta' : '') + (tareas ? ' rp-tareas' : '') + '"' + (b.t === 'ol' && b.start !== 1 ? ' start="' + b.start + '" style="counter-reset:rp-n ' + (b.start - 1) + '"' : '') + '>';
        for (var k = 0; k < b.items.length; k++) { var it = b.items[k], cu = '';
          for (var z = 0; z < it.c.length; z++) cu += it.c[z].t === 'p' ? (z === 0 ? '<div class="rp-li-p">' + parrafo(it.c[z].c, C, false) + '</div>' : parrafo(it.c[z].c, C, true)) : pinta([it.c[z]], C, false);
          h += '<li' + (it.tarea !== null ? ' class="rp-tarea' + (it.tarea ? ' rp-hecha' : '') + '"' : '') + '>' + (it.tarea !== null ? '<span class="rp-casilla" aria-hidden="true">' + (it.tarea ? ic(C, 'check') : '') + '</span>' : '') + cu + '</li>'; }
        h += '</' + b.t + '>';
      }
    }
    return h;
  }

  /* ── ¿termina preguntando algo que se contesta con un toque? ── */
  var SI_NO = /^¿\s*(?:quieres|te parece|lo hago|sigo|seguimos|continúo|continuo|continuamos|procedo|empiezo|empezamos|lo aplico|lo lanzo|lo publico|lo instalo|lo activo|lo cambio|lo borro|confirmas|te lo|deseas|avanzo|arranco|adelante|vamos|te va bien|está bien|de acuerdo|puedo|debo)\b/i;
  var SI_NO_EN = /^(?:do you want|shall i|should i|want me to|would you like|ready to|can i|may i|is that ok|sound good)\b/i;
  function textoDe(bl) { return bl && bl.t === 'p' ? bl.c : ''; }
  function opcionesDe(B) {
    var u = B.length - 1; while (u >= 0 && B[u].t === 'hr') u--; if (u < 0) return null;
    function cortas(L) { if (!L || (L.t !== 'ul' && L.t !== 'ol') || L.items.length < 2 || L.items.length > 6) return null; var o = [];
      for (var i = 0; i < L.items.length; i++) { var it = L.items[i]; if (it.c.length !== 1 || it.c[0].t !== 'p' || it.tarea !== null) return null; var t = plano1(it.c[0].c.replace(/\n/g, ' ')); if (!t || t.length > 110 || /[?¿]/.test(t) && L.items.length < 2) return null; o.push(t); }
      return o; }
    var ult = B[u], ant = u > 0 ? B[u - 1] : null, o;
    var pregunta = function (t) { t = String(t || '').trim(); return !!t && /\?\s*(?:\*\*|__)?$/.test(t.split('\n').pop().trim()); };
    if ((o = cortas(ult)) && ant && ant.t === 'p' && (pregunta(textoDe(ant)) || (/[¿?]/.test(textoDe(ant)) && /:\s*(?:\*\*|__)?$/.test(textoDe(ant).trim())))) return o.map(function (t) { return { e: t.length > 64 ? t.slice(0, 62) + '…' : t, r: t }; });
    if (ult.t === 'p' && pregunta(ult.c) && (o = cortas(ant)) && ult.c.length < 200) return o.map(function (t) { return { e: t.length > 64 ? t.slice(0, 62) + '…' : t, r: t }; });
    if (ult.t === 'p') { var fr = ult.c.trim().split('\n').pop().replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, '').trim(), ini = fr.lastIndexOf('¿'); var pr = fr; if (ini >= 0) pr = fr.slice(ini); else { var co = Math.max(fr.lastIndexOf('. '), fr.lastIndexOf('! ')); if (co >= 0) pr = fr.slice(co + 2); }
      if (/\?$/.test(pr) && pr.length < 180 && !/\s(?:o|u|or)\s/i.test(pr) && (SI_NO.test(pr) || SI_NO_EN.test(pr))) return [{ e: 'Sí, adelante', r: 'Sí, adelante.', si: 1 }, { e: 'No, espera', r: 'No, espera.', no: 1 }]; }
    return null;
  }

  /* ── v289 · las preguntas que el agente deja para la persona ──────────────────────────────────────────────────────────────────
     Devuelve [{ q, tipo: 'una' | 'varias' | 'sino' | 'libre', ops: [{ t, rec, e, nota, k }], libre }] o null. Prudente a propósito: ante la
     duda no hay ficha (y el chat se queda como en la v288). k = qué casilla del mensaje es esa opción (para poder marcarla ahí mismo).
       A · en la parte final del mensaje: una pregunta (o una línea de elegir que acaba en «:») seguida de una LISTA DE TAREAS sin marcar
           (- [ ]) → la lista son sus opciones. «(recomendada)» señala la que propone el agente; otro paréntesis al final de una opción
           es su nota (lo que cuesta, si no se puede deshacer…); «puedes marcar varias» en la pregunta deja marcar más de una; un
           elemento «___» (u «Otra») pide respuesta escrita. Una lista con algo ya marcado es un plan, no opciones.
       B · al FINAL del mensaje (solo puede seguirle una despedida corta), hacia atrás mientras todo sean preguntas:
           · una lista cuyos elementos son preguntas → una pregunta por elemento (con su sublista como opciones, si la trae);
           · una pregunta de elegir con una lista corta justo detrás, o «¿cuál prefieres?» con la lista justo delante → sus opciones;
           · preguntas sueltas («¿…?»; en otros idiomas, frases que acaban en «?») → sí o no, «A o B», o escrita.
         Una pregunta a la que le sigue una frase en su mismo párrafo se la contesta el propio agente, una entre comillas es una
         cita y «¿algo más?» es cortesía: no cuentan. Una sola pregunta abierta («¿qué nombre le pongo?») tampoco da ficha: para eso
         está la caja de escribir. */
  var RE_REC = /\s*[\(\[]\s*(?:recomendad[oa]s?|lo recomiendo|recommended|sugerid[oa])\s*[\)\]]\s*/i;
  var RE_VARIAS = /(?:puedes (?:marcar|elegir|escoger|seleccionar) (?:varias|m[aá]s de una)|varias opciones|una o varias|todas las que|select all|all that apply|one or more|more than one)/i;
  var RE_HUECO = /^(?:_{2,}|\.{3,}|…+|(?:otr[oa]s?|other|escribe|write|tu respuesta|your answer)\b.{0,40}?(?:_{2,}|\.{3,}|…|:)\s*)$/i;
  var RE_OTRA = /^(?:otr[oa]s?(?: cosa| opci[oó]n| respuesta)?|other|something else)$/i;
  var RE_ABIERTA = /^¿?\s*(?:qu[eé]|cu[aá]l(?:es)?|cu[aá]nt[oa]s?|c[oó]mo|d[oó]nde|cu[aá]ndo|qui[eé]n(?:es)?|por qu[eé]|para qu[eé]|a qu[eé]|con qu[eé]|en qu[eé]|what|which|how|where|when|who|why)(?=[\s,:;?]|$)/i;
  var RE_ELIGE = /(?:cu[aá]l(?:es)?|prefier|elig|elij|escog|escoj|opci[oó]n|opciones|camino|which|choose|prefer|option|pick)/i;
  var RE_ELIGE2 = /(?:elig|elij|escog|escoj|marca|selecciona|opci[oó]n|opciones|prefier|choose|pick|select|tick|option)/i;
  var RE_DECIDE = /(?:cu[aá]l(?:es)?|prefier|quier|elig|elij|escog|escoj|decid|opci[oó]n|opciones|camino|te (?:parece|gusta|va|viene)|(?:^|[\s¿])(?:hago|pongo|dejo|uso|sigo|seguimos|empiezo|publico|instalo|lanzo|activo|borro|cambio|aplico|quito|muevo|recargo|reinicio|mando|guardo|creo|compro|pago)(?=[\s,?]|$)|which|choose|prefer|option|pick|do you|would you|should i|shall i|want)/i;
  var RE_RETORICA = /^¿?\s*(?:sab[ií]as|te imaginas|y sabes|adivina|qui[eé]n lo dir[ií]a|did you know|guess what)/i;
  var RE_CORTESIA = /(?:algo m[aá]s|alguna otra cosa|otra cosa en la que|en qu[eé] (?:m[aá]s|otra cosa)|qu[eé] m[aá]s (?:necesitas|quieres|puedo)|te ayudo con|puedo ayudarte|te puedo ayudar|alguna duda|anything else|what else|help you with|any questions)/i;
  var RE_NO_CIERRE = /^(?:s[ií]|no|nada|todo|todos|todas|solo|s[oó]lo|ningun[oa]?|yes|nothing|all|only|none)(?=[\s,.:;!]|$)/i;
  var PQ_MAX = 8, PQ_COLA = 12;
  function fraseLimpia(s) { return plano1(String(s || '').replace(/\n/g, ' ')).replace(/\s+/g, ' ').trim(); }
  function ultimaLinea(t) { return String(t || '').trim().split('\n').pop().trim(); }
  function sinCola(t) { return ultimaLinea(t).replace(/(?:\*\*|__)\s*$/, '').trim().replace(/\s*[\(\[][^()\[\]]{1,70}[\)\]]\s*$/, '').replace(/(?:\*\*|__)\s*$/, '').trim(); }   /* sin la negrita ni un paréntesis final */
  function esPregunta(t) { return /\?$/.test(sinCola(t)); }
  function mayus(s) { s = String(s || '').trim(); return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function esLista(b) { return !!b && (b.t === 'ul' || b.t === 'ol'); }
  function esCierre(c) { var t = fraseLimpia(c); return t.length <= 90 && !/[?¿:]/.test(t) && !RE_NO_CIERRE.test(t); }     /* «Un abrazo.», «Dime y sigo.» */
  function opsDeLista(L) {
    if (!esLista(L) || !L.items.length || L.items.length > 9) return null;
    var o = [], hueco = false, tareas = 0, hechas = 0, hk = [];
    function hay(it) { hueco = true; if (typeof it.k === 'number') hk.push(it.k); }
    for (var i = 0; i < L.items.length; i++) {
      var it = L.items[i]; if (it.tarea !== null) tareas++; if (it.tarea === true) hechas++;
      if (!it.c.length) { hay(it); continue; }
      if (it.c.length === 1 && it.c[0].t === 'hr') { hay(it); continue; }           /* «___» solo: el analizador lo da como una raya */
      if (it.c.length > 1 || it.c[0].t !== 'p') return null;
      var t = fraseLimpia(it.c[0].c); if (!t || RE_HUECO.test(t)) { hay(it); continue; }
      if (t.length > 140) return null;
      var rec = RE_REC.test(t); if (rec) t = t.replace(RE_REC, ' ').replace(/\s+/g, ' ').trim();
      if (/^(?:⭐|✅|👉)\s*/.test(t)) { rec = true; t = t.replace(/^(?:⭐|✅|👉)\s*/, ''); }
      if (!t || RE_OTRA.test(t)) { hay(it); continue; }
      var op = { t: t, rec: rec }, mn = /^(.{1,110}?)\s*\(([^()]{2,70})\)$/.exec(t);                /* «Opción (nota)»: e = lo que se lee en el botón · nota = su aclaración */
      if (mn && mn[1].trim()) { op.e = mn[1].trim(); op.nota = mn[2].trim(); }
      if (typeof it.k === 'number') op.k = it.k;
      o.push(op);
    }
    return { ops: o, hueco: hueco, tareas: tareas === L.items.length, hechas: hechas, hk: hk };
  }
  function sonOpciones(r) { return !!r && r.ops.length >= 2 && r.ops.length <= 7 && !r.ops.every(function (o) { return /\?$/.test(o.t); }); }
  /** las preguntas directas que hay dentro de un texto (sin juzgarlas) */
  function preguntasEn(texto) {
    var t = String(texto || '').replace(/\n/g, ' '), out = [], m, re = /¿[^¿?]{3,400}\?/g;
    while ((m = re.exec(t))) out.push(m[0]);
    if (!out.length && /\?/.test(t) && !/¿/.test(t)) { var re2 = /[^.!?]{4,400}\?/g; while ((m = re2.exec(t))) out.push(m[0].trim()); }
    return out;
  }
  /** las preguntas de un párrafo que de verdad esperan respuesta: nada detrás (o solo una entradilla hacia la siguiente) y sin comillas */
  function sueltasEn(texto) {
    var t = String(texto || '').replace(/\n/g, ' '), L = [], out = [], m, re = /¿/.test(t) ? /¿[^¿?]{3,400}\?/g : /[^.!?]{4,400}\?/g;
    while ((m = re.exec(t))) L.push({ q: m[0].trim(), a: m.index + (m[0].length - m[0].replace(/^\s+/, '').length), b: m.index + m[0].length });
    for (var i = 0; i < L.length; i++) {
      var cola = plano1(t.slice(L[i].b, i + 1 < L.length ? L[i + 1].a : t.length)).replace(/^[\s)\]*_]+/, '').trim();
      if (/[«"“'‘]\s*(?:\*\*|__)?\s*$/.test(t.slice(0, L[i].a)) || /^[»"”'’]/.test(cola)) continue;                    /* una cita, no una pregunta suya */
      if (cola && (cola.length > 90 || /[.!…]$/.test(cola))) continue;                                              /* se la contesta él mismo */
      if (RE_RETORICA.test(L[i].q) || RE_CORTESIA.test(L[i].q)) continue;
      out.push(L[i].q);
    }
    return out;
  }
  function preguntasDe(B) {
    var out = [], usados = {}, i, j, n = B.length, kk = 0;
    (function anda(bs) { for (var a = 0; a < bs.length; a++) if (esLista(bs[a])) for (var c = 0; c < bs[a].items.length; c++) { var it = bs[a].items[c]; if (it.tarea !== null) it.k = kk++; anda(it.c || []); } })(B);   /* las casillas, en el orden en que se pintan (las de una cita no cuentan) */
    function mete(pos, q, tipo, ops, libre, hk, ab) {
      q = fraseLimpia(q); if (tipo === 'varias') q = q.replace(/\s*[\(\[][^()\[\]]{1,70}[\)\]]\s*$/, function (m) { return RE_VARIAS.test(m) ? '' : m; }).trim();   /* «(puedes marcar varias)» lo dice la ficha */
      if (!q || q.length > 400) return; q = q.replace(/^¿\s*([a-zñáéíóú])/, function (_, c) { return '¿' + c.toUpperCase(); });
      for (var k = 0; k < out.length; k++) if (out[k].q === q) return;
      out.push({ pos: pos, q: q, tipo: tipo, ops: ops || [], libre: !!libre, hk: hk && hk.length ? hk : null, ab: !!ab });
    }
    function suelta(pos, q, sub) {
      var t = fraseLimpia(q), r = sub ? opsDeLista(sub) : null;
      if (r && (r.ops.length >= 2 || (r.hueco && !r.ops.length))) return mete(pos, t, r.ops.length ? (RE_VARIAS.test(t) ? 'varias' : 'una') : 'libre', r.ops, r.hueco, r.hk);
      var pr = t.lastIndexOf('¿') >= 0 ? t.slice(t.lastIndexOf('¿')) : t, siNo = SI_NO.test(pr) || SI_NO_EN.test(pr), conO = /\s(?:o|u|or)\s/i.test(pr);
      if (RE_ABIERTA.test(pr)) return mete(pos, t, 'libre', [], true, null, true);
      if (conO && siNo) return mete(pos, t, 'libre', [], true);                 /* «¿quieres A o B?»: ni sí ni no */
      if (conO) {                                                               /* «¿A o B?», «¿A, o B?» → A y B (si se parten limpio) */
        var pa = pr.replace(/^¿\s*/, '').replace(/\?$/, '').split(/,?\s+(?:o|u|or)\s+/i), par = function (x) { return (x.match(/[«(]/g) || []).length === (x.match(/[»)]/g) || []).length && (x.match(/"/g) || []).length % 2 === 0; };
        if (pa.length === 2 && pa[0].trim().length >= 2 && pa[1].trim().length >= 2 && pa[0].length <= 110 && pa[1].length <= 110 && !/[;:]/.test(pr) && par(pa[0]) && par(pa[1])) return mete(pos, t, 'una', [{ t: mayus(pa[0].trim()), rec: false }, { t: mayus(pa[1].trim()), rec: false }], false);
        return mete(pos, t, 'libre', [], true);
      }
      mete(pos, t, 'sino', [], false);
    }
    /** una pregunta con su lista de opciones: de su párrafo se queda con la última pregunta (lo de antes es contexto) */
    function conLista(pos, p, r) { var ul = ultimaLinea(p.c), fq = esPregunta(p.c) ? preguntasEn(ul) : []; mete(pos, fq.length ? fq[fq.length - 1] : ul, r.ops.length ? (RE_VARIAS.test(p.c) ? 'varias' : 'una') : 'libre', r.ops, r.hueco, r.hk); }
    /* A · pregunta + lista de tareas sin marcar, en la parte final */
    for (i = Math.max(0, n - PQ_COLA); i < n - 1; i++) {
      var p = B[i], L = B[i + 1]; if ((p.t !== 'p' && p.t !== 'h') || !esLista(L)) continue;
      var r = opsDeLista(L); if (!r || !r.tareas || r.hechas || (!r.ops.length && !r.hueco)) continue;
      if (!esPregunta(p.c) && !(/:\s*(?:\*\*|__)?\s*$/.test(String(p.c).trim()) && RE_ELIGE2.test(ultimaLinea(p.c)))) continue;
      if (r.ops.length && r.ops.every(function (o) { return /\?$/.test(o.t); })) continue;       /* son preguntas, no opciones */
      conLista(i, p, r); usados[i] = usados[i + 1] = 1;
    }
    /* B · el final del mensaje, hacia atrás mientras todo sean preguntas */
    var fin = n - 1;
    if (fin > 0 && !usados[fin] && B[fin].t === 'p' && !preguntasEn(B[fin].c).length && esCierre(B[fin].c)) fin--;   /* una despedida corta */
    for (i = fin; i >= 0 && i >= n - PQ_COLA; i--) {
      var b = B[i]; if (usados[i] || b.t === 'hr') continue;
      if (esLista(b)) {
        var pr2 = [], bien = true, cu = 0;                                                          /* ¿una lista de preguntas? */
        for (j = 0; j < b.items.length; j++) { var c0 = b.items[j].c[0]; if (!c0 || c0.t !== 'p') { bien = false; break; } pr2.push({ q: c0.c, sub: b.items[j].c[1] || null, es: esPregunta(String(c0.c).split('\n')[0]) || esPregunta(c0.c) }); if (pr2[j].es) cu++; }
        if (bien && cu && cu >= Math.ceil(pr2.length * 0.6)) { for (j = 0; j < pr2.length; j++) if (pr2[j].es) { var fq = preguntasEn(pr2[j].q); suelta(i + j / 100, fq.length ? fq[fq.length - 1] : pr2[j].q, pr2[j].sub); } usados[i] = 1; continue; }
        var pa = B[i - 1], ro = opsDeLista(b);                                                      /* ¿las opciones de la pregunta de elegir que va justo delante? */
        if (i > 0 && !usados[i - 1] && pa && (pa.t === 'p' || pa.t === 'h') && esPregunta(pa.c) && RE_DECIDE.test(ultimaLinea(pa.c)) && sonOpciones(ro) && !ro.hechas) { conLista(i - 1, pa, ro); usados[i] = usados[i - 1] = 1; i--; continue; }
        break;
      }
      if (b.t !== 'p') break;
      var fr = sueltasEn(b.c); if (!fr.length) break;
      var pl = B[i - 1], rl = fr.length === 1 && i > 0 && !usados[i - 1] && esLista(pl) && RE_ELIGE.test(fr[0]) ? opsDeLista(pl) : null;   /* «(lista corta) ¿Cuál prefieres?» */
      if (sonOpciones(rl) && !rl.hechas) { mete(i, fr[0], RE_VARIAS.test(fr[0]) ? 'varias' : 'una', rl.ops, rl.hueco, rl.hk); usados[i] = usados[i - 1] = 1; i--; continue; }
      for (j = 0; j < fr.length; j++) suelta(i + j / 100, fr[j], null);
      usados[i] = 1;
    }
    if (!out.length || (out.length === 1 && out[0].ab && !out[0].ops.length && !out[0].hk)) return null;   /* una sola pregunta abierta: se contesta escribiendo, sin ficha */
    out.sort(function (a, b) { return a.pos - b.pos; }); if (out.length > PQ_MAX) out = out.slice(out.length - PQ_MAX);
    return out.map(function (x) { var y = { q: x.q, tipo: x.tipo, ops: x.ops, libre: x.libre }; if (x.hk) y.hk = x.hk; return y; });
  }

  var DEF = { t: null, ico: null, medio: null, extiende: null, hosts: [], fiables: [], vivo: false };
  function lineasDe(t) { return String(t == null ? '' : t).replace(/\r\n?/g, '\n').replace(/\u0000/g, '').split('\n'); }
  /** el texto del agente → { html, refs, titulos, opciones, n } */
  function render(texto, opciones) {
    var O = {}; for (var k in DEF) O[k] = DEF[k]; if (opciones) for (var k2 in opciones) O[k2] = opciones[k2];
    var C = new Ctx(O), B = bloques(lineasDe(texto), C, 0), cuerpo = pinta(B, C, true) + pendientes(C);
    var largo = String(texto || '').length, ind = '';
    if (!O.vivo && C.tit.length >= 3 && largo > 1800) {
      ind = '<nav class="rp-indice rp-ui" aria-label="' + tx(C, 'En esta respuesta') + '"><span class="rp-indice-t">' + ic(C, 'list') + '<span>' + tx(C, 'En esta respuesta') + '</span></span>';
      for (var i = 0; i < C.tit.length && i < 14; i++) if (C.tit[i].n <= 3) ind += '<button type="button" class="rp-indice-b" data-rp="ir" data-rp-a="' + i + '" translate="no">' + esc(C.tit[i].t.length > 44 ? C.tit[i].t.slice(0, 42) + '…' : C.tit[i].t) + '</button>';
      ind += '</nav>';
    }
    var op = null; if (!O.vivo) { try { op = opcionesDe(B); } catch (e) { op = null; } }
    var pq = null; if (!O.vivo) { try { pq = preguntasDe(B); } catch (e2) { pq = null; } }   /* v289 · las preguntas que deja para la persona */
    return { html: '<div class="rp' + (O.vivo ? ' rp-vivo' : '') + '" data-rp-v="' + BUILD + '">' + ind + cuerpo + '</div>', refs: C.refs, titulos: C.tit, opciones: op, preguntas: pq, n: C.n };
  }
  /** el mismo contenido, como texto limpio (sin asteriscos ni almohadillas) */
  function plano(texto) {
    function de(B, pre) { var o = [];
      B.forEach(function (b) {
        if (b.t === 'p') o.push(pre + p1(b.c).split('\n').join('\n' + pre));
        else if (b.t === 'h') o.push(pre + p1(b.c).toUpperCase());
        else if (b.t === 'code') o.push(b.text.split('\n').map(function (l) { return pre + l; }).join('\n'));
        else if (b.t === 'hr') o.push(pre + '———');
        else if (b.t === 'quote') o.push(de(b.c, pre + '  '));
        else if (b.t === 'table') o.push([b.head].concat(b.rows).map(function (r) { return pre + r.map(p1).join('\t'); }).join('\n'));
        else if (b.t === 'ul' || b.t === 'ol') o.push(b.items.map(function (it, i) { var m = b.t === 'ol' ? (b.start + i) + '. ' : (it.tarea === null ? '• ' : it.tarea ? '[x] ' : '[ ] '); var s = de(it.c, pre + '   ').replace(/\n\n(?=\s*(?:•|\d+\.|\[))/g, '\n'); return pre + m + s.replace(/^\s+/, ''); }).join('\n'));
      });
      return o.join('\n\n'); }
    function p1(s) { return String(s || '').replace(/!\[([^\]]*)\]\(([^)\s]*)[^)]*\)/g, '$1 ($2)').replace(/\[([^\]]+)\]\(<?([^)\s>]*)>?[^)]*\)/g, function (m, t, u) { return t === u ? u : t + ' (' + u + ')'; }).replace(/(\*\*\*|\*\*|__|~~|==)(\S(?:[\s\S]*?\S)?)\1/g, '$2').replace(/(^|[^\w*])\*(\S(?:[^*\n]*?\S)?)\*(?!\w)/g, '$1$2').replace(/`+([^`\n]+)`+/g, '$1').replace(/\\([!-\/:-@\[-`{-~])/g, '$1'); }
    return de(bloques(lineasDe(texto), new Ctx(DEF), 0), '').replace(/\n{3,}/g, '\n\n').trim();
  }

  G.BytgonRespuestaCore = { BUILD: BUILD, rutaDe: rutaDe, render: render, plano: plano, resalta: resalta, refDe: refDe, claseDe: claseDe, nombreDe: nombreDe, hrefSeguro: hrefSeguro, esc: esc, ICO: ICO, ENTREGABLE: ENTREGABLE, PQ: 289, _preguntas: function (t) { return preguntasDe(bloques(lineasDe(t), new Ctx(DEF), 0)); }, _bloques: function (t) { return bloques(lineasDe(t), new Ctx(DEF), 0); } };
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
