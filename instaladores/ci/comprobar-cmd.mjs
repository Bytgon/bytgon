#!/usr/bin/env node
// instaladores/ci/comprobar-cmd.mjs — COMPROBADOR ESTÁTICO de los archivos por lotes de Windows (.cmd), sin Windows
// =====================================================================================================================
//   node instaladores/ci/comprobar-cmd.mjs [instaladores/instalar.cmd]        sale con 1 si encuentra algo
//
// instalar.cmd es el instalador para el símbolo del sistema (no usa PowerShell). Aquí no hay un cmd.exe de verdad en el que
// ejecutarlo, así que se escribe con MUY pocas formas (sin bloques de varias líneas, saltos con goto, todo entre comillas) y este
// comprobador exige esas formas y caza lo que rompe un archivo por lotes sin avisar:
//   1 · saltos de línea que no son CRLF (con LF, cmd no encuentra las etiquetas) y cualquier cosa que no sea ASCII
//   2 · «goto» o «call» a una etiqueta que no existe; etiquetas repetidas; una subrutina a la que se «cae» sin llamarla
//   3 · «%» que no forman una variable conocida (%VAR%, %VAR:~0,3%, %~dp0, %%X…): una variable mal escrita vale vacío y nadie avisa
//   4 · una variable que se lee con %VAR% en la misma línea en la que se le da valor (cmd sustituye ANTES de ejecutar la línea)
//   5 · «set» sin la forma set "NOMBRE=valor"; bloques de paréntesis que no cierran en su línea; «exit» sin /b (cerraría la ventana)
//   6 · !VAR! fuera de un tramo con «setlocal EnableDelayedExpansion»; «%» dentro de un «rem»
//   7 · órdenes que no son de la lista (una errata, o algo que no trae Windows): nada de PowerShell, wmic ni cscript
//   8 · marcas __BYTGON_…__ que el servicio de descargas no rellena
//   9 · (instalador) cada mensaje en sus dos idiomas, y el trozo de JavaScript del final: seguido, solo ASCII, con sintaxis válida
//       y con su marca solo en sus líneas (se saca con «findstr /c:», sin depender de más opciones de findstr)
// Vale también para los lanzadores que escribe local.mjs (bytgon.cmd, «Desinstalar Bytgon.cmd», el último paso de desinstalar):
//   node instaladores/ci/comprobar-cmd.mjs --lanzador <archivo.cmd>
// No sustituye a ejecutarlo en un Windows de verdad (eso lo hace el flujo de CI): caza lo que se puede cazar leyendo.
// =====================================================================================================================
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { fileURLToPath, pathToFileURL } from 'node:url';

const MARCAS = new Set(['ORIGEN', 'SEMILLA_VERSION', 'SEMILLA_SHA256', 'SEMILLA_BYTES', 'CLAVE', 'SESION_DOMINIO', 'HUEVO', 'LANG', 'SESION']);
const DEL_SISTEMA = new Set(['TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATH', 'PROCESSOR_ARCHITECTURE', 'PROCESSOR_ARCHITEW6432', 'ERRORLEVEL', 'CMDCMDLINE', 'RANDOM', 'CD', 'DATE', 'TIME']);
const ORDENES = new Set(['echo', 'rem', 'set', 'if', 'for', 'goto', 'call', 'shift', 'exit', 'setlocal', 'endlocal', 'pushd', 'popd', 'mkdir', 'rmdir', 'del', 'copy', 'move', 'pause', 'cd', 'ping', 'dir', 'reg', 'findstr', 'cmd', 'start', 'chcp']);
const PROHIBIDAS = /^(powershell|pwsh|wmic|cscript|wscript|mshta|bitsadmin)(\.exe)?$/i;
const ES = /(^|[^\p{L}])(el|la|los|las|del|que|para|con|una|uno|tu|tus|esta|ya|sin|hay|desde|aqui|puerto|carpeta|huevo|equipo|navegador|descargando|instalo|listo|arranque|mando|tienes|podido|vuelve|falta|hace|queda|quedan)($|[^\p{L}])/iu;
const JS = '/*BYTGONJS*/'; const JS_NUCLEO = 'BYTGONJS';      /* la marca de las líneas de JavaScript del final de instalar.cmd; se buscan por su núcleo, que es solo letras: vale igual como texto y como expresión */

/** El texto de una línea que queda FUERA de las comillas (lo de dentro, en blanco) y sin los caracteres escapados con ^. */
function fuera(l) { let o = ''; let q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '"') { q = !q; o += '"'; continue; } if (q) { o += ' '; continue; } if (c === '^' && i + 1 < l.length) { o += '  '; i++; continue; } o += c; } return o; }
/** Trocea una línea por los «&» que están fuera de las comillas. */
function trozos(l) { const f = fuera(l); const r = []; let a = 0; for (let i = 0; i < f.length; i++) if (f[i] === '&' && f[i - 1] !== '>') { r.push(l.slice(a, i)); a = i + 1; while (f[a] === '&') a++; } r.push(l.slice(a));       /* «2>&1» es una redirección, no dos órdenes */ return r.map((x) => x.trim()).filter(Boolean); }
/** Quita por delante los «if …» (y «else») y devuelve la orden que queda:  if /i not "a"=="b" echo hola  →  echo hola */
function trasLosIf(t) {
  let s = t.trim();
  for (let n = 0; n < 6; n++) {
    let m = /^@?if\s+(\/i\s+)?(not\s+)?/i.exec(s); if (!m) break; let r = s.slice(m[0].length);
    if ((m = /^(defined\s+\S+|exist\s+("[^"]*"|\S+)|errorlevel\s+\d+)\s*/i.exec(r))) r = r.slice(m[0].length);
    else if ((m = /^("[^"]*"|\S+?)\s*==\s*("[^"]*"|\S+)\s*/i.exec(r))) r = r.slice(m[0].length);
    else if ((m = /^(\S+)\s+(equ|neq|lss|leq|gtr|geq)\s+(\S+)\s*/i.exec(r))) r = r.slice(m[0].length);
    else return null;
    s = r;
  }
  return s;
}
const palabra = (s) => { const m = /^@?("[^"]*"|[^\s(]+\(?)/.exec(s.trim()); return m ? m[1] : ''; };

export function comprobarCmd(src, { nombre = 'instalar.cmd', estilo = 'instalador' } = {}) {
  const errores = []; const avisos = []; const E = (l, t) => errores.push(`${nombre}:${l} · ${t}`); const inst = estilo === 'instalador';
  /* 1 · CRLF y ASCII */
  const sinCr = src.replace(/\r\n/g, '');
  if (/\n/.test(sinCr)) E(src.slice(0, src.search(/(^|[^\r])\n/) + 1).split('\n').length, 'hay saltos de línea LF sin CR: un .cmd tiene que llevar CRLF en TODAS sus líneas (con LF, cmd no encuentra las etiquetas)');
  if (/\r/.test(sinCr)) E(1, 'hay un retorno de carro suelto (CR sin LF)');
  if (src.length && !src.endsWith('\r\n')) E(src.split('\n').length, 'la última línea no termina en CRLF');
  if (src.charCodeAt(0) === 0xfeff) E(1, 'el archivo empieza con una marca de orden de bytes (BOM): cmd la toma por una orden');
  const lineas = src.split(/\r?\n/); if (lineas[lineas.length - 1] === '') lineas.pop();
  lineas.forEach((l, i) => { const m = /[^\x09\x20-\x7e]/.exec(l); if (m) E(i + 1, `carácter que no es ASCII (U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}) en la columna ${m.index + 1}: cmd lo leería con la página de códigos de esa consola`); });
  if (!/^@echo off$/i.test(lineas[0] || '')) E(1, 'la primera línea tiene que ser «@echo off»');

  /* clasificar */
  const tipo = lineas.map((l) => { const t = l.trim(); if (!t) return 'blanco'; if (l.startsWith(JS)) return 'js'; if (/^rem(\s|$)/i.test(t)) return 'rem'; if (/^::/.test(t)) return 'rem'; if (/^:[^:]/.test(t)) return 'etiqueta'; return 'orden'; });
  const primeraJs = tipo.indexOf('js');
  /* etiquetas */
  const etiquetas = new Map();
  lineas.forEach((l, i) => { if (tipo[i] !== 'etiqueta') return; const m = /^:([A-Za-z0-9_]+)\s*$/.exec(l.trim()); if (!m) { E(i + 1, `etiqueta con una forma rara: «${l.trim().slice(0, 40)}» (solo letras, cifras y _; nada detrás)`); return; } const k = m[1].toLowerCase(); if (k === 'eof') E(i + 1, '«:eof» es una etiqueta reservada de cmd'); if (etiquetas.has(k)) E(i + 1, `la etiqueta :${m[1]} está repetida (línea ${etiquetas.get(k) + 1}): cmd usaría la primera que encuentre`); else etiquetas.set(k, i); });
  const usadas = new Set(); const llamadas = new Set();
  /* variables a las que el archivo da valor */
  const puestas = new Set();
  for (const l of lineas) { for (const m of l.matchAll(/\bset\s+(?:\/[ap]\s+)?"?([A-Za-z_][A-Za-z0-9_]*)\s*[-+*\/]?=/gi)) puestas.add(m[1].toUpperCase()); for (const m of l.matchAll(/\bfor\s+(?:\/[a-z]\s+)?(?:"([^"]*)"\s+)?%%([A-Za-z])\s+in\b/gi)) { let n = 1; const tk = /tokens=([0-9,*-]+)/i.exec(m[1] || ''); if (tk) { n = 0; for (const x of tk[1].split(',')) { const r = /^(\d+)-(\d+)$/.exec(x); n += r ? Number(r[2]) - Number(r[1]) + 1 : 1; } } for (let k = 0; k < n; k++) puestas.add('%%' + String.fromCharCode(m[2].charCodeAt(0) + k)); } }

  let retardada = false; let localOk = !inst;
  lineas.forEach((l, i) => {
    const L = i + 1; const t = tipo[i];
    for (const m of l.matchAll(/__BYTGON_([A-Z0-9_]+?)__/g)) if (!MARCAS.has(m[1])) E(L, `la marca __BYTGON_${m[1]}__ no la rellena el servicio de descargas`);
    if (t === 'js') { if (l.length > 4000) E(L, 'línea de JavaScript de más de 4.000 caracteres'); return; }
    if (primeraJs >= 0 && i > primeraJs && t !== 'blanco') E(L, 'detrás del trozo de JavaScript no puede haber nada más (cmd no llega nunca ahí, y quien lo saca solo coge sus líneas)');
    if (t === 'etiqueta') { retardada = false; return; }
    if (t === 'blanco') return;
    if (l.length > 2000) E(L, 'línea de más de 2.000 caracteres (cmd corta en 8.191 después de sustituir las variables)');
    if (t === 'rem') { if (/%/.test(l)) E(L, '«%» dentro de un rem: cmd sustituye las variables también en los comentarios (y «%~» da error)'); return; }
    const f = fuera(l);
    if (/^\s*setlocal\s+EnableExtensions\s+DisableDelayedExpansion\s*$/i.test(l)) localOk = true;
    if (/\bsetlocal\s+EnableDelayedExpansion\b/i.test(f)) retardada = true;
    /* 6 · expansión retardada */
    if (/![A-Za-z_~%][^!\s]*!/.test(l) && !retardada) E(L, '!VAR! fuera de un tramo con «setlocal EnableDelayedExpansion»');
    if (/\bendlocal\b/i.test(f)) retardada = false;
    /* 3 · los «%» */
    const leidas = [];
    for (let k = 0; k < l.length; k++) {
      if (l[k] !== '%') continue; const r = l.slice(k); let m;
      if ((m = /^%%~?[a-z$:A-Z]*?([A-Za-z])(?![A-Za-z0-9_])/.exec(r)) && r[1] === '%') { const v = /^%%(?:~(?:\$[A-Z]+:)?[a-z]*)?([A-Za-z])/.exec(r); if (v && !puestas.has('%%' + v[1])) E(L, `%%${v[1]} no es la variable de ningún «for» de este archivo`); k += (v ? v[0].length : m[0].length) - 1; continue; }
      if ((m = /^%(\*|~[a-z]*\d|\d)/.exec(r))) { k += m[0].length - 1; continue; }
      if ((m = /^%([A-Za-z_][A-Za-z0-9_]*)(:~-?\d+(,-?\d+)?|:[^%=]+=[^%]*)?%/.exec(r))) { leidas.push([m[1].toUpperCase(), k]); k += m[0].length - 1; continue; }
      E(L, `«%» que no forma una variable (columna ${k + 1}): «${r.slice(0, 24)}». En un .cmd, un % suelto se escribe %%`);
    }
    for (const [v] of leidas) if (!puestas.has(v) && !DEL_SISTEMA.has(v) && !/^BYTGON_[A-Z_]+$/.test(v)) E(L, `%${v}% no recibe valor en ningún sitio de este archivo ni es una variable de Windows: ¿una errata? (valdría vacío sin avisar)`);
    /* 4 · leer en la misma línea lo que se acaba de poner */
    { const sets = [...l.matchAll(/\bset\s+"([A-Za-z_][A-Za-z0-9_]*)=/gi)]; const partes = trozos(l); if (partes.length > 1) for (let p = 1; p < partes.length; p++) for (const s of sets) { const v = s[1].toUpperCase(); const antes = partes.slice(0, p).join(' & '); if (new RegExp('\\bset\\s+"' + v + '=', 'i').test(antes) && new RegExp('%' + v + '(:[^%]*)?%', 'i').test(partes[p])) E(L, `%${v}% se lee en la misma línea en la que se le da valor: cmd sustituye antes de ejecutar y saldría el valor de ANTES`); } }
    if (/%ERRORLEVEL%/i.test(l) && trozos(l).length > 1 && !/^\s*set\s+"[A-Za-z_]+=%ERRORLEVEL%"\s*$/i.test(l)) E(L, '%ERRORLEVEL% en una línea con varias órdenes: se sustituye antes de ejecutar ninguna (usa «if errorlevel N» o léelo en la línea siguiente)');
    /* órdenes de la línea */
    for (const parte of trozos(l)) {
      let o = trasLosIf(parte); if (o === null) { E(L, `no entiendo la condición de «${parte.slice(0, 60)}»`); continue; }
      if (/^\(goto\)(\s|$)/i.test(o)) { if (inst) E(L, '«(goto)» solo vale en el último paso de la desinstalación'); continue; }       /* termina el archivo por lotes y deja seguir la línea: así puede borrarse a sí mismo */
      o = o.replace(/^\(+\s*/, '').replace(/\s*\)+$/, '');
      let m = /^for\s+(?:\/[a-z]\s+)?(?:"[^"]*"\s+)?%%[A-Za-z]\s+in\s+\((.*)\)\s+do\s+(.*)$/i.exec(o);
      if (/^for\b/i.test(o)) { if (!m) { E(L, 'un «for» con una forma que no entiendo (tiene que ser  for [/f "…"] %%X in (…) do orden  en una sola línea)'); continue; }
        const dentro = m[1].trim(); const q = /^(['`])(.*)\1$/.exec(dentro); if (q) { const pw = palabra(q[2]).replace(/^"|"$/g, ''); const base = pw.replace(/^.*[\\/]/, ''); if (PROHIBIDAS.test(base)) E(L, `usa ${base}: este instalador no puede depender de PowerShell ni de herramientas que Windows está retirando`); if ((q[2].match(/"/g) || []).length > 2 && !/^[A-Za-z]/.test(q[2])) E(L, 'la orden de un «for /f» empieza por comillas y lleva más de dos: cmd /c le quitaría la primera y la última'); }
        o = trasLosIf(m[2]) || m[2]; }
      const pw = palabra(o); if (!pw) continue; const base = pw.replace(/^"|"$/g, '').replace(/^.*[\\/]/, '').toLowerCase();
      if (pw.startsWith('"')) { if (PROHIBIDAS.test(base)) E(L, `usa ${base}: este instalador no puede depender de PowerShell ni de herramientas que Windows está retirando`); continue; }
      const orden = pw.replace(/\($/, '').toLowerCase();
      if (PROHIBIDAS.test(orden)) { E(L, `usa ${orden}: este instalador no puede depender de PowerShell ni de herramientas que Windows está retirando`); continue; }
      if (!ORDENES.has(orden)) { E(L, `«${pw}» no es una orden de la lista de este comprobador: ¿una errata? (las órdenes externas van por su ruta entre comillas: "%CURL%")`); continue; }
      if (orden === 'exit' && !/^exit\s+\/b(\s|$)/i.test(o) && !/^cmd\s/i.test(parte)) E(L, '«exit» sin /b cerraría la ventana de quien lo lanzó: tiene que ser «exit /b N»');
      if (orden === 'set' && !/^set\s+("[A-Za-z_][A-Za-z0-9_]*=[^"]*"|\/a\s+[A-Za-z_][A-Za-z0-9_]*\s*[-+*\/]?=\s*[-\d\sA-Za-z_+*\/]+)\s*$/i.test(o)) E(L, `«${o.slice(0, 50)}»: los «set» van siempre como  set "NOMBRE=valor"  (así no entran espacios del final ni signos sueltos)`);
      if (orden === 'goto') { const g = /^goto\s+:?([A-Za-z0-9_]+)\s*$/i.exec(o); if (!g) E(L, `«${o.slice(0, 40)}»: un goto lleva una sola etiqueta`); else if (g[1].toLowerCase() !== 'eof') { usadas.add(g[1].toLowerCase()); if (!etiquetas.has(g[1].toLowerCase())) E(L, `goto ${g[1]}: esa etiqueta no existe`); } }
      if (orden === 'call') { const g = /^call\s+:([A-Za-z0-9_]+)(\s|$)/i.exec(o); if (g) { usadas.add(g[1].toLowerCase()); llamadas.add(g[1].toLowerCase()); if (!etiquetas.has(g[1].toLowerCase())) E(L, `call :${g[1]}: esa etiqueta no existe`); } else if (inst) E(L, `«${o.slice(0, 50)}»: en este archivo «call» solo se usa con una etiqueta propia (call :nombre)`); }
    }
    /* 5 · paréntesis: nada de bloques de varias líneas */
    const o1 = trasLosIf(l) || l; const esEcho = /^@?echo(\(|\s|$)/i.test(o1.trim()) && trozos(l).length === 1;
    if (!esEcho) { const g = f.replace(/\becho\(/gi, 'echo '); let h = 0; let mal = false; for (const c of g) { if (c === '(') h++; else if (c === ')') { h--; if (h < 0) mal = true; } } if (h !== 0 || mal) E(L, 'paréntesis que no cierran en su línea: este archivo no usa bloques de varias líneas (dentro de ellos las variables se sustituyen todas a la vez y un «)» de una ruta los corta)'); }
  });
  if (inst && !localOk) E(2, 'falta «setlocal EnableExtensions DisableDelayedExpansion» (sin él, lo que este archivo cambia se queda en la consola de la persona, y un «!» de una ruta se pierde)');
  for (const [k, i] of etiquetas) if (!usadas.has(k)) avisos.push(`${nombre}:${i + 1} · la etiqueta :${k} no la usa nadie`);
  /* 6 · «shift» sin número también desplaza %0: después, %~dp0 o %~f0 ya no son este archivo (se guardan antes de leer las opciones).
     Pasó en instalar.cmd (11-dic-2026, visto en Windows de verdad): con cualquier opción, la copia del código no se reconocía y el
     archivo no podía copiarse a sí mismo para sacar su trozo de Node. */
  { const s = lineas.findIndex((l, i) => tipo[i] === 'orden' && trozos(l).some((p) => /^shift(\s*$|\s+[^\s\/])/i.test((trasLosIf(p) || p).trim())));
    if (s >= 0) lineas.forEach((l, i) => { if (i > s && tipo[i] === 'orden' && /%(~[a-z$:]*)?0/i.test(l.replace(/%%/g, ''))) E(i + 1, `lee %0 (o %~dp0, %~f0…) después del «shift» de la línea ${s + 1}: shift sin número también lo desplaza y ya no es este archivo (guárdalo en una variable antes de leer las opciones, o usa «shift /1»)`); }); }
  /* 2 · no se «cae» dentro de una subrutina, y toda subrutina vuelve */
  for (const k of llamadas) { const i = etiquetas.get(k); if (i === undefined) continue;
    let p = i - 1; while (p >= 0 && (tipo[p] === 'blanco' || tipo[p] === 'rem')) p--;
    if (p >= 0 && !(tipo[p] === 'orden' && /^\s*(exit\s+\/b|goto\s)/i.test(lineas[p]))) E(i + 1, `se «cae» dentro de la subrutina :${k} desde la línea ${p + 1} (delante tiene que haber un «exit /b» o un «goto» sin condición)`);
    let q = i + 1; let vuelve = false; while (q < lineas.length && tipo[q] !== 'etiqueta' && tipo[q] !== 'js') { if (tipo[q] === 'orden' && /^\s*(exit\s+\/b|goto\s+:eof)/i.test(lineas[q])) vuelve = true; q++; }
    if (!vuelve) E(i + 1, `la subrutina :${k} no termina con «exit /b»`); }

  /* 9 · el instalador: mensajes en los dos idiomas y el JavaScript del final */
  if (inst) {
    const ordenes = lineas.map((l, i) => [l, i]).filter(([, i]) => tipo[i] === 'orden');
    ordenes.forEach(([l, i], n) => {
      const m = /^if "%IDIOMA%"=="(es|en)"\s+(.*)$/.exec(l.trim());
      if (m && m[1] === 'es') { const sig = ordenes[n + 1]; const s = sig && /^if "%IDIOMA%"=="en"\s+(.*)$/.exec(sig[0].trim()); if (!s || sig[1] !== i + 1) E(i + 1, 'un mensaje en español sin su línea en inglés justo debajo (if "%IDIOMA%"=="en" …)'); else { if (palabra(m[2]).toLowerCase() !== palabra(s[1]).toLowerCase()) E(i + 1, 'las dos líneas del mensaje no hacen lo mismo (una escribe con echo y la otra no)'); if (ES.test(fuera(s[1]).replace(/--[\w-]+/g, ' ').replace(/\b(agua|fuego|tierra|viento)\b/g, ' ')) && !/call :di/.test(s[1])) E(sig[1] + 1, `la línea en inglés lleva palabras en español: «${s[1].slice(0, 70)}»`); } }
      if (m && m[1] === 'en') { const ant = ordenes[n - 1]; if (!ant || !/^if "%IDIOMA%"=="es"\s/.test(ant[0].trim()) || ant[1] !== i - 1) E(i + 1, 'un mensaje en inglés sin su línea en español justo encima'); }
      if (!m) { const o = trasLosIf(l) || ''; const e = /^echo\s+(.*)$/i.exec(o.trim()); if (e && !/^[A-Z_]+=/.test(e[1]) && ES.test(e[1])) E(i + 1, `un mensaje que solo está en español: «${e[1].slice(0, 60)}» (van de dos en dos: if "%IDIOMA%"=="es" … / =="en" …)`); }
    });
    if (primeraJs < 0) E(lineas.length, `falta el trozo de JavaScript del final (las líneas que empiezan por ${JS})`);
    else {
      if (!lineas.some((l, i) => tipo[i] === 'orden' && /^set "MARCA=BYTGON"$/.test(l.trim())) || !lineas.some((l, i) => tipo[i] === 'orden' && /^"%FINDSTR%" \/c:"%MARCA%JS" instalar\.cmd > paso2\.js$/.test(l.trim()))) E(1, 'ninguna orden saca el trozo de JavaScript (set "MARCA=BYTGON" y "%FINDSTR%" /c:"%MARCA%JS" instalar.cmd > paso2.js)');
      lineas.forEach((l, i) => { if (tipo[i] !== 'js' && l.includes(JS_NUCLEO)) E(i + 1, `«${JS_NUCLEO}» aparece en una línea que no es del trozo de JavaScript: findstr la sacaría también`); });
      const js = lineas.filter((_, i) => tipo[i] === 'js').join('\n') + '\n'; const d = fs.mkdtempSync(path.join(os.tmpdir(), 'byt-cmd-')); const fjs = path.join(d, 'paso2.js'); fs.writeFileSync(fjs, js);
      const r = spawnSync(process.execPath, ['--check', fjs], { encoding: 'utf8' }); fs.rmSync(d, { recursive: true, force: true });
      if (r.status !== 0) E(primeraJs + 1, 'el trozo de JavaScript no pasa la comprobación de sintaxis: ' + String(r.stderr || '').split('\n').filter(Boolean).slice(0, 3).join(' ¦ ').slice(0, 300));
      if (/\bimport\s|\bexport\s/.test(js)) E(primeraJs + 1, 'el trozo de JavaScript usa import/export: se ejecuta como un guion suelto (.js), no como módulo');
    }
  }
  return { errores, avisos, etiquetas: etiquetas.size, lineas: lineas.length, js: tipo.filter((x) => x === 'js').length };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const a = process.argv.slice(2); const lanzador = a.includes('--lanzador'); const f = a.find((x) => !x.startsWith('--')) || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'instalar.cmd');
  const r = comprobarCmd(fs.readFileSync(f, 'latin1'), { nombre: path.basename(f), estilo: lanzador ? 'lanzador' : 'instalador' });
  for (const x of r.avisos) console.log('  ! ' + x); for (const e of r.errores) console.log('  ✗ ' + e);
  console.log(r.errores.length ? `\n${path.basename(f)}: ${r.errores.length} problema(s)` : `${path.basename(f)}: sin problemas (${r.lineas} líneas, ${r.etiquetas} etiquetas${r.js ? ', ' + r.js + ' de JavaScript' : ''}, todo CRLF y ASCII)`);
  process.exit(r.errores.length ? 1 : 0);
}
