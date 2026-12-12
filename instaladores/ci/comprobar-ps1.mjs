#!/usr/bin/env node
// instaladores/ci/comprobar-ps1.mjs — COMPROBADOR ESTÁTICO de instalar.ps1 (sin PowerShell: vale en cualquier sistema con Node)
// =====================================================================================================================
//   node instaladores/ci/comprobar-ps1.mjs [instaladores/instalar.ps1]        sale con 1 si encuentra algo
//
// Por qué existe: PowerShell NO DISTINGUE MAYÚSCULAS. El instalador llevaba el parámetro [switch]$NodePortable y, más abajo,
// una variable $nodePortable con una ruta: son LA MISMA variable, con el tipo del parámetro, y asignarle un texto se para con
// «No se puede convertir el valor … al tipo SwitchParameter». El instalador no funcionó nunca y nadie lo vio hasta que una persona
// lo lanzó en su Windows. Aquí se mira eso y lo demás que rompe un instalador que se lanza con «irm … | iex»:
//   1 · un mismo nombre de variable escrito de dos maneras (son la misma: quien las escribió distintas creía que no)
//   2 · asignar algo que no sea $true / $false a un parámetro [switch] o [bool] (o un texto a un [int]…)
//   3 · asignar a una variable automática o de solo lectura ($HOME, $PID, $Host, $Error, $Input, $Matches, $IsWindows…)
//   4 · dos funciones que solo se diferencian en las mayúsculas; una función con nombre de alias de PowerShell (el alias gana)
//   5 · algo que no es ASCII (Windows PowerShell 5.1 lee un archivo sin marca como ANSI y lo estropea)
//   6 · «exit» (con «irm … | iex» cerraría la ventana de la persona) y redirecciones de la salida de errores (con
//       $ErrorActionPreference = 'Stop', en 5.1 un programa que escribe ahí con «2>» detiene el guion)
//   7 · sintaxis que solo entiende PowerShell 7 (&&, ||, ??, ?., el operador ternario, `e, `u{…}, -Parallel…)
//   8 · tipos de .NET, llamadas a métodos, Add-Type, New-Object: el instalador tiene que valer en «Constrained Language»
//   9 · llaves, paréntesis, comillas y bloques de texto sin cerrar; la forma «& { param(…) … } @args»
//  10 · marcas __BYTGON_…__ que el servicio de descargas no rellena
//  11 · las reglas de inglés ($TRAD_EN): expresiones que no compilan, «$3» sin tercer grupo, y MENSAJES SIN REGLA
// No sustituye a ejecutarlo en un Windows de verdad (eso lo hace el flujo de CI): caza lo que se puede cazar leyendo.
// =====================================================================================================================
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath, pathToFileURL } from 'node:url';

const ALIAS = new Set(('% ? ac asnp cat cd cfs chdir clc clear clhy cli clp cls clv cnsn compare copy cp cpi cpp curl cvpa dbp del diff dir dnsn ebp echo epal epcsv epsn erase etsn exsn fc fhx fl foreach ft fw gal gbp gc gcb gci gcm gcs gdr ghy gi gin gjb gl gm gmo gp gps gpv group gsn gsnp gsv gtz gu gv gwmi h history icm iex ihy ii ipal ipcsv ipmo ipsn irm ise iwmi iwr kill lp ls man md measure mi mount move mp mv nal ndr ni nmo npssc nsn nv ogv oh popd ps pushd pwd r rbp rcjb rcsn rd rdr ren ri rjb rm rmdir rmo rni rnp rp rsn rsnp rujb rv rvpa rwmi sajb sal saps sasv sbp sc scb select set shcm si sl sleep sls sort sp spjb spps spsv start stz sujb sv swmi tee trcm type wget where wjb write').split(' '));
const AUTOMATICAS = new Set(('home host pid error input args matches pwd event sender this pshome executioncontext psversiontable psculture psuiculture iswindows islinux ismacos iscoreclr true false null shellid nestedpromptlevel consolefilename psedition enabledexperimentalfeatures psstyle psitem foreach switch myinvocation psboundparameters pscmdlet psscriptroot pscommandpath stacktrace profile ofs').split(' '));
const MARCAS = new Set(['ORIGEN', 'SEMILLA_VERSION', 'SEMILLA_SHA256', 'SEMILLA_BYTES', 'CLAVE', 'SESION_DOMINIO', 'HUEVO', 'LANG', 'SESION']);
const ES = /(^|[^\p{L}])(el|la|los|las|del|que|para|con|una|uno|tu|tus|esta|ya|sin|hay|desde|aqui|puerto|carpeta|huevo|equipo|navegador|descargando|descargo|instalando|instalo|listo|arranque|mando|tienes|puedo|podido|vuelve|falta|hace)($|[^\p{L}])/iu;

/** El texto «solo código»: igual de largo y con las mismas líneas, pero con los comentarios y el contenido de las cadenas en
 *  blanco. Devuelve también las cadenas (con su texto) y los errores de cierre. */
export function soloCodigo(src) {
  const out = src.split(''); const cadenas = []; const errores = []; const n = src.length; let i = 0;
  const linea = (p) => src.slice(0, p).split('\n').length;
  const borra = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };
  function simple(p) {   /* '…' ('' es una comilla) → posición tras el cierre */
    let k = p + 1; for (;;) { if (k >= n) { errores.push([linea(p), 'cadena entre comillas simples sin cerrar']); return n; } if (src[k] === "'") { if (src[k + 1] === "'") { k += 2; continue; } break; } k++; }
    cadenas.push({ ini: p, fin: k + 1, tipo: "'", texto: src.slice(p + 1, k).replace(/''/g, "'"), linea: linea(p) }); borra(p + 1, k); return k + 1;
  }
  function doble(p) {   /* "…" (`x escapa; "" es una comilla; $( … ) es código) → posición tras el cierre */
    let k = p + 1; let texto = '';
    for (;;) {
      if (k >= n) { errores.push([linea(p), 'cadena entre comillas dobles sin cerrar']); return n; }
      const c = src[k];
      if (c === '`') { texto += src.slice(k, k + 2); out[k] = ' '; if (src[k + 1] !== '\n') out[k + 1] = ' '; k += 2; continue; }
      if (c === '"') { if (src[k + 1] === '"') { texto += '"'; out[k] = out[k + 1] = ' '; k += 2; continue; } break; }
      if (c === '$' && src[k + 1] === '(') { texto += '$(…)'; k = codigo(k + 2, ')'); continue; }
      texto += c; if (c !== '\n' && c !== '\r') out[k] = c === '$' || /[A-Za-z0-9_:{}]/.test(c) ? c : ' '; k++;       /* se conservan las variables que se interpolan */
    }
    cadenas.push({ ini: p, fin: k + 1, tipo: '"', texto, linea: linea(p) }); return k + 1;
  }
  function aqui(p, q) {   /* @' … '@  o  @" … "@ (el cierre, al principio de una línea) */
    const fin = src.indexOf('\n' + q + '@', p); if (fin < 0) { errores.push([linea(p), 'bloque de texto @' + q + ' sin cerrar']); return n; }
    const ini = src.indexOf('\n', p) + 1; cadenas.push({ ini: p, fin: fin + 3, tipo: '@' + q, texto: src.slice(ini, fin), linea: linea(p) }); borra(p + 2, fin + 1); return fin + 3;
  }
  function codigo(p, hasta) {   /* recorre código hasta el cierre «hasta» (o el final) → posición tras él */
    let k = p; const pila = [];
    while (k < n) {
      const c = src[k]; const d = src[k + 1];
      if (c === '<' && d === '#') { const f = src.indexOf('#>', k + 2); if (f < 0) { errores.push([linea(k), 'comentario <# sin cerrar']); borra(k, n); return n; } borra(k, f + 2); k = f + 2; continue; }
      if (c === '#' && (k === 0 || /[\s({;,|=]/.test(src[k - 1]))) { let f = src.indexOf('\n', k); if (f < 0) f = n; borra(k, f); k = f; continue; }
      if (c === '@' && (d === "'" || d === '"') && /^[ \t]*\r?\n/.test(src.slice(k + 2, k + 40))) { k = aqui(k, d); continue; }
      if (c === "'") { k = simple(k); continue; }
      if (c === '"') { k = doble(k); continue; }
      if (c === '`') { k += 2; continue; }
      if (c === '(' || c === '{' || c === '[') { pila.push([c, k]); k++; continue; }
      if (c === ')' || c === '}' || c === ']') {
        if (!pila.length) { if (c === hasta) return k + 1; errores.push([linea(k), `«${c}» que no abre nadie`]); k++; continue; }
        const [a, pa] = pila.pop(); if ({ '(': ')', '{': '}', '[': ']' }[a] !== c) errores.push([linea(k), `«${c}» cierra un «${a}» abierto en la línea ${linea(pa)}`]);
        k++; continue;
      }
      k++;
    }
    for (const [a, pa] of pila) errores.push([linea(pa), `«${a}» sin cerrar`]);
    if (hasta) errores.push([linea(p), `falta «${hasta}»`]);
    return n;
  }
  codigo(i, '');
  return { codigo: out.join(''), cadenas, errores };
}

/** Los parámetros de una lista «[tipo]$Nombre = …, [switch]$Otro» → [{ nombre, tipo }] */
function parametros(lista) { const r = []; for (const m of lista.matchAll(/(?:\[\s*([A-Za-z_.\[\]]+)\s*\]\s*)*\$([A-Za-z_][A-Za-z0-9_]*)/g)) { const antes = lista.slice(0, m.index); const hondo = (antes.match(/\(/g) || []).length - (antes.match(/\)/g) || []).length; if (hondo > 0) continue; const ult = /^[^=]*$/.test(antes.slice(antes.lastIndexOf(',') + 1)); if (!ult) continue; r.push({ nombre: m[2], tipo: (m[1] || '').toLowerCase() }); } return r; }
const cierre = (t, p) => { const a = t[p]; const b = { '(': ')', '{': '}' }[a]; let h = 0; for (let k = p; k < t.length; k++) { if (t[k] === a) h++; else if (t[k] === b && --h === 0) return k; } return -1; };

export function comprobarPs1(src, { nombre = 'instalar.ps1' } = {}) {
  const errores = []; const avisos = []; const E = (l, t) => errores.push(`${nombre}:${l} · ${t}`); const lineaDe = (p) => src.slice(0, p).split('\n').length;
  /* 5 · ASCII */
  src.split('\n').forEach((l, i) => { const m = /[^\x09\x0d\x20-\x7e]/.exec(l); if (m) E(i + 1, `carácter que no es ASCII (U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}) en la columna ${m.index + 1}: Windows PowerShell 5.1 lo leería mal`); });
  if (src.charCodeAt(0) === 0xfeff) E(1, 'el archivo empieza con una marca de orden de bytes (BOM)');
  const { codigo, cadenas, errores: cierres } = soloCodigo(src); for (const [l, t] of cierres) E(l, t);
  /* 9 · la forma: & { param( … ) … } @args */
  const limpio = codigo.trim();
  if (!/^&\s*\{/.test(limpio)) E(1, 'el guion tiene que ser un solo bloque «& { … } @args» (así «irm … | iex» no deja nada en la sesión de la persona)');
  if (!/\}\s*@args$/.test(limpio)) E(lineaDe(src.length), 'el guion tiene que terminar en «} @args»');
  if (!/^&\s*\{\s*param\s*\(/.test(limpio)) E(1, 'lo primero dentro del bloque tiene que ser «param( … )»');

  /* funciones y ámbitos */
  const funs = [];
  for (const m of codigo.matchAll(/(^|[\s;{}])function\s+([A-Za-z_][\w-]*)\s*/g)) {
    let p = m.index + m[0].length; let params = [];
    if (codigo[p] === '(') { const c = cierre(codigo, p); if (c < 0) continue; params = parametros(codigo.slice(p + 1, c)); p = c + 1; while (/\s/.test(codigo[p])) p++; }
    if (codigo[p] !== '{') { E(lineaDe(m.index), `la función ${m[2]} no tiene cuerpo`); continue; }
    const c = cierre(codigo, p); if (c < 0) continue;
    const dentro = /^\{\s*param\s*\(/.exec(codigo.slice(p, c)); if (dentro) { const a = p + dentro[0].length - 1; const z = cierre(codigo, a); if (z > 0) params = params.concat(parametros(codigo.slice(a + 1, z))); }
    funs.push({ nombre: m[2], ini: p, fin: c, params, linea: lineaDe(m.index) });
  }
  const pm = /^&\s*\{\s*param\s*\(/.exec(limpio); let principales = [];
  if (pm) { const a = codigo.indexOf('(', codigo.search(/param\s*\(/)); const z = cierre(codigo, a); if (z > 0) principales = parametros(codigo.slice(a + 1, z)); }
  const ambito = (p) => funs.filter((f) => p > f.ini && p < f.fin).sort((a, b) => (a.fin - a.ini) - (b.fin - b.ini))[0] || null;

  /* 4 · funciones */
  const vistas = new Map();
  for (const f of funs) { const k = f.nombre.toLowerCase(); if (vistas.has(k)) E(f.linea, `la función ${f.nombre} repite el nombre de ${vistas.get(k).nombre} (línea ${vistas.get(k).linea}): PowerShell no distingue mayúsculas y la segunda sustituye a la primera`); else vistas.set(k, f);
    if (ALIAS.has(k)) E(f.linea, `la función ${f.nombre} se llama como un alias de PowerShell («${k}»): el alias gana y la función no se ejecutaría`); }

  /* 1 · un mismo nombre de variable, escrito de dos maneras */
  const formas = new Map();
  for (const m of codigo.matchAll(/\$(?:(global|script|local|private|using|env|function|variable|alias):)?(?:\{([^}]+)\}|([A-Za-z_][A-Za-z0-9_]*))/gi)) {
    if (m[1] && /^(env|function|variable|alias)$/i.test(m[1])) continue;
    const nom = m[2] || m[3]; const k = nom.toLowerCase(); if (!formas.has(k)) formas.set(k, new Map()); const f = formas.get(k); if (!f.has(nom)) f.set(nom, []); f.get(nom).push(lineaDe(m.index));
  }
  for (const [, f] of formas) if (f.size > 1) { const l = [...f.entries()].map(([nom, ls]) => `$${nom} (línea${ls.length > 1 ? 's' : ''} ${[...new Set(ls)].slice(0, 6).join(', ')})`); E(Math.min(...[...f.values()].flat()), `un mismo nombre escrito de ${f.size} maneras: ${l.join(' y ')}. PowerShell no distingue mayúsculas: son LA MISMA variable`); }

  /* 2 y 3 · asignaciones */
  const tipados = new Map();   /* ámbito → Map(nombre en minúsculas → tipo) */
  const pon = (amb, nom, tipo) => { if (!tipados.has(amb)) tipados.set(amb, new Map()); tipados.get(amb).set(nom.toLowerCase(), tipo); };
  for (const p of principales) if (p.tipo) pon(null, p.nombre, p.tipo); for (const f of funs) for (const p of f.params) if (p.tipo) pon(f, p.nombre, p.tipo);
  for (const m of codigo.matchAll(/\[\s*([A-Za-z_.]+)\s*\]\s*\$([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/g)) { const a = ambito(m.index); const ya = (tipados.get(a) || new Map()).get(m[2].toLowerCase()); if (!ya) pon(a, m[2], m[1].toLowerCase()); }
  for (const p of [...principales, ...funs.flatMap((f) => f.params)]) if (AUTOMATICAS.has(p.nombre.toLowerCase())) E(1, `el parámetro $${p.nombre} se llama como una variable automática de PowerShell`);
  for (const m of codigo.matchAll(/(?<![\w:])\$([A-Za-z_][A-Za-z0-9_]*)\s*(?:[-+*\/%]|\?\?)?=(?![=~])/g)) {
    const nom = m[1]; const k = nom.toLowerCase(); const l = lineaDe(m.index); const antes = codigo.slice(Math.max(0, m.index - 40), m.index);
    if (/\]\s*$/.test(antes)) continue;                                                   /* «[tipo]$x = …»: es su declaración */
    if (AUTOMATICAS.has(k)) { E(l, `asigna a $${nom}, que es una variable automática de PowerShell`); continue; }
    const a = ambito(m.index); const tipo = (tipados.get(a) || new Map()).get(k); if (!tipo) continue;
    let fin = m.index + m[0].length; let h = 0; while (fin < src.length) { const c = codigo[fin]; if (c === '(' || c === '{') h++; else if (c === ')' || c === '}') { if (h === 0) break; h--; } else if ((c === ';' || c === '\n') && h === 0) break; fin++; }
    const valor = src.slice(m.index + m[0].length, fin).trim();
    if (/^(switch|bool|boolean|switchparameter)$/.test(tipo.replace(/^system\./, '')) && !/^\$(true|false)$/i.test(valor)) E(l, `asigna «${valor.slice(0, 60)}» a $${nom}, que en este ámbito es un parámetro [${tipo}] (PowerShell no distingue mayúsculas): daría «No se puede convertir el valor … al tipo SwitchParameter». Usa otro nombre`);
    if (/^(int|int32|int64|long|double|decimal)$/.test(tipo) && /^['"]/.test(valor) && !/^['"]\d+['"]$/.test(valor)) E(l, `asigna un texto a $${nom}, que en este ámbito es [${tipo}]`);
  }

  /* 6, 7 y 8 · lo que no puede estar */
  codigo.split('\n').forEach((l, i) => {
    const L = i + 1;
    if (/(^|[\s;{(])exit(\s|;|\)|\}|$)/i.test(l)) E(L, '«exit»: con «irm … | iex» cerraría la ventana de PowerShell de la persona (usa return o throw)');
    if (/(^|[^\w$])\d?\*?>\s*(&1|\$null)|(^|\s)2>/.test(l)) E(L, 'redirección de la salida de errores: con $ErrorActionPreference = \'Stop\', en PowerShell 5.1 un programa que escribe ahí detiene el guion');
    if (/&&|\|\|/.test(l)) E(L, '«&&» o «||»: solo los entiende PowerShell 7 (Windows trae el 5.1)');
    if (/\?\?|\?\.[A-Za-z_]/.test(l)) E(L, '«??» o «?.»: solo los entiende PowerShell 7');
    if (/\)\s*\?\s*[^{\s|]/.test(l)) E(L, 'operador ternario «? :»: solo lo entiende PowerShell 7');
    for (const m of l.matchAll(/\s-(Parallel|AsHashtable|SkipHttpErrorCheck|AdditionalChildPath|SkipCertificateCheck|ThrottleLimit|Depth)\b/gi)) E(L, `«-${m[1]}» no existe en Windows PowerShell 5.1`);
    if (/\]\s*::/.test(l)) E(L, 'tipo de .NET («[…]::»): no vale en «Constrained Language»');
    if (/\b(Add-Type|New-Object)\b/i.test(l)) E(L, 'Add-Type / New-Object: no valen en «Constrained Language»');
    for (const m of l.matchAll(/[\w)\]]\.([A-Za-z_]\w*)\(/g)) E(L, `llamada al método .${m[1]}(): en «Constrained Language» solo se pueden llamar métodos de los tipos básicos; usa operadores (-replace, -match, -split) y cmdlets`);
    if (/\bSet-StrictMode\b/i.test(l)) avisos.push(`${nombre}:${L} · Set-StrictMode cambia cómo se leen las variables sin valor`);
  });
  for (const c of cadenas) if (c.tipo === '"' && /`(e|u\{)/.test(c.texto)) E(c.linea, 'secuencia `e o `u{…}: solo las entiende PowerShell 7');

  /* 10 · marcas */
  for (const m of src.matchAll(/__BYTGON_([A-Z0-9_]+?)__/g)) if (!MARCAS.has(m[1])) E(lineaDe(m.index), `la marca __BYTGON_${m[1]}__ no la rellena el servicio de descargas`);

  /* 11 · las reglas de inglés y los mensajes */
  const a = src.indexOf('# >>> TRAD_EN'); const b = src.indexOf('# <<< TRAD_EN'); const reglas = [];
  if (a < 0 || b < a) E(1, 'no encuentro la tabla de reglas de inglés (entre «# >>> TRAD_EN» y «# <<< TRAD_EN»)');
  else for (const l of src.slice(a, b).split('\n').slice(1)) { if (!l.trim()) continue; const m = /^\s*@\('((?:[^']|'')*)',\s*'((?:[^']|'')*)'\),?\s*$/.exec(l); const L = lineaDe(a + src.slice(a, b).indexOf(l));
    if (!m) { E(L, 'regla de inglés con una forma que no entiendo (tiene que ser  @(\'expresión\', \'texto\')  sin comillas simples dentro)'); continue; }
    let rx = null; try { rx = new RegExp(m[1].replace(/''/g, "'"), 'u'); } catch (e) { E(L, 'la expresión de la regla no compila: ' + e.message); continue; }
    const grupos = new RegExp(rx.source + '|').exec('').length - 1; for (const g of m[2].matchAll(/\$(\d+|.?)/g)) { if (!/^\d+$/.test(g[1])) E(L, `«$${g[1]}» en el texto de la regla: en .NET «$» seguido de otra cosa que no sea un número inserta trozos del original`); else if (Number(g[1]) > grupos || Number(g[1]) === 0) E(L, `la regla usa $${g[1]} y su expresión solo tiene ${grupos} grupo(s)`); }
    reglas.push([rx, m[2].replace(/''/g, "'")]);
  }
  const traducir = (t) => { for (const [rx, r] of reglas) t = t.replace(rx, r); return t; };
  const cadenaEn = (p) => cadenas.find((c) => c.ini === p);
  /** el valor de una expresión hecha de textos y otras cosas unidas con «+»: lo que no es un texto se pone como «7» */
  function muestra(ini, fin) {
    let t = ''; let k = ini; let hueco = false;
    while (k < fin) { const c = cadenaEn(k); if (c) { if (c.tipo === "'") t += c.texto; else t += '7'; k = c.fin; hueco = false; continue; }
      if (/[\s+()]/.test(codigo[k])) { k++; continue; }
      if (!hueco) { t += '7'; hueco = true; } let h = 0; while (k < fin && !(h === 0 && codigo[k] === '+') && !cadenaEn(k)) { if (codigo[k] === '(') h++; if (codigo[k] === ')') { if (h === 0) break; h--; } k++; } hueco = false; }
    return t;
  }
  for (const m of codigo.matchAll(/(^|[\s;{(])(Decir|Bien|Nota|Aviso|Fallo|Tr)\s+(?=[('"])/g)) {
    const p = m.index + m[0].length; let fin; if (codigo[p] === '(') { fin = cierre(codigo, p); if (fin < 0) continue; fin++; } else { const c = cadenaEn(p); if (!c) continue; fin = c.fin; }
    if (ambito(m.index) && /^(Decir|Bien|Nota|Aviso|Fallo)$/.test(ambito(m.index).nombre)) continue;       /* la propia definición: (Tr $t) */
    const t = muestra(p, fin); if (!t || t === '7') continue; const en = traducir(t);
    if (ES.test(t) && en === t) E(lineaDe(m.index), `mensaje sin regla de inglés: «${t.slice(0, 90)}» (añádela en idiomas/poner-idiomas-ps1.py)`);
    else if (ES.test(en.replace(/"[^"]*"|\$env:\w+|agua|fuego|tierra|viento/g, ' '))) avisos.push(`${nombre}:${lineaDe(m.index)} · el mensaje «${t.slice(0, 70)}» queda a medias en inglés: «${en.slice(0, 90)}»`);
  }
  return { errores, avisos, reglas: reglas.length, funciones: funs.map((f) => f.nombre), parametros: principales.map((p) => p.nombre), variables: formas.size };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const f = process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'instalar.ps1'); const r = comprobarPs1(fs.readFileSync(f, 'utf8'), { nombre: path.basename(f) });
  for (const a of r.avisos) console.log('  ! ' + a); for (const e of r.errores) console.log('  ✗ ' + e);
  console.log(r.errores.length ? `\n${path.basename(f)}: ${r.errores.length} problema(s)` : `${path.basename(f)}: sin problemas (${r.parametros.length} parámetros, ${r.funciones.length} funciones, ${r.variables} variables, ${r.reglas} reglas de inglés)`);
  process.exit(r.errores.length ? 1 : 0);
}
