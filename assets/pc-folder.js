/* assets/pc-folder.js — Bytgon v152 · 🖥 CARPETAS DEL PC DEL USUARIO
 * v156: rediseño UI día/noche — tokens de tema (día por defecto, noche bajo
 *       html[data-bytheme=night]), contraste WCAG AA, foco visible,
 *       tamaños táctiles, reduced-motion.
 * v157: convive con el ESCRITORIO Mac del admin (admin-desk.js): si el panel
 *       flota como ventana libre (clase adk-float), clic-fuera y Escape no lo
 *       cierran; nuevo BytgonPC.closePanel() para el semáforo 🔴.
 * ============================================================================
 * QUÉ ES:
 *   El puente que le da a Bytgon MANOS REALES sobre una carpeta del ordenador
 *   del usuario (no del VPS ni de GitHub — eso ya lo tiene). El usuario pulsa
 *   el botón 🖥 del chat (a la izquierda de Buscar), elige una carpeta con el
 *   selector nativo del navegador (File System Access API, permiso de LECTURA
 *   Y ESCRITURA) y desde ese momento el agente puede listar, leer, escribir,
 *   crear, mover, copiar, borrar y buscar dentro de ella.
 *
 * CÓMO FUNCIONA EL CIRCUITO COMPLETO (v152):
 *   1. admin.html envía en cada turno `pc_folders: [nombres]` al servidor.
 *   2. api/admin-ai.js declara al modelo las herramientas pc_* SOLO si hay
 *      carpetas conectadas. Cuando el modelo llama a una, el servidor NO la
 *      ejecuta (no puede: la carpeta vive en el PC del usuario): termina el
 *      turno limpio con `pc_pending` (mismo patrón que el presupuesto de
 *      tiempo v46.8).
 *   3. admin.html recibe pc_pending, llama a BytgonPC.exec() aquí, inserta
 *      los resultados en el hilo como tool-results y continúa solo.
 *
 * PRIVACIDAD Y ALCANCE:
 *   - Por defecto el acceso dura ESTA sesión del navegador (la conversación).
 *   - «Recordar siempre» guarda el acceso en IndexedDB para todas las
 *     sesiones (el navegador puede volver a pedir un clic de confirmación).
 *   - Solo se toca la carpeta elegida: la API del navegador hace IMPOSIBLE
 *     salir de ella (ni «..» ni rutas absolutas).
 *
 * 100% aditivo: si este archivo no carga, el chat sigue funcionando igual.
 * Requiere Chrome/Edge/Opera (escritorio) sobre https o localhost.
 * ========================================================================== */
(function () {
  'use strict';
  if (window.BytgonPC) return;

  /* ───────────────────────── configuración y límites ───────────────────────── */
  var DB_NAME = 'bytgon_pc_v1', STORE = 'folders';
  var MAX_FOLDERS = 8;
  var LIST_CAP = 1000;          // entradas máximas por listado
  var TREE_CAP_DEF = 600;       // entradas máximas del árbol
  var READ_CAP = 180000;        // caracteres máximos devueltos por lectura
  var B64_CAP = 4 * 1024 * 1024;      // binario máximo para base64 (4MB)
  var SEARCH_FILE_MAX = 2 * 1024 * 1024; // no se busca DENTRO de archivos >2MB
  var SEARCH_MAX_DEF = 60;      // resultados máximos de búsqueda
  var WALK_MS = 10000;          // presupuesto de tiempo para recorrer el árbol
  var SKIP_DIRS = { 'node_modules': 1, '.git': 1, '.cache': 1, '__pycache__': 1, '.Trash': 1, '$RECYCLE.BIN': 1, 'System Volume Information': 1 };

  var soportado = !!(window.showDirectoryPicker && window.isSecureContext);
  var sessId = (function () {
    try {
      var s = sessionStorage.getItem('bytgon_pc_sess');
      if (!s) { s = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); sessionStorage.setItem('bytgon_pc_sess', s); }
      return s;
    } catch (e) { return 's-mem'; }
  })();

  var carpetas = [];        // [{id, name, handle, persist, sess, added}]
  var avisoPermisoTs = 0;   // anti-spam del toast de permiso

  function toast(msg, kind) { try { if (window.toast) return window.toast(msg, kind); } catch (e) {} try { console.log('[BytgonPC]', msg); } catch (e) {} }

  /* ───────────────────────────── IndexedDB mínima ──────────────────────────── */
  function idb() {
    return new Promise(function (ok, ko) {
      var rq = indexedDB.open(DB_NAME, 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore(STORE, { keyPath: 'id' }); };
      rq.onsuccess = function () { ok(rq.result); };
      rq.onerror = function () { ko(rq.error); };
    });
  }
  function idbAll() {
    return idb().then(function (db) {
      return new Promise(function (ok, ko) {
        var rq = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        rq.onsuccess = function () { ok(rq.result || []); };
        rq.onerror = function () { ko(rq.error); };
      });
    });
  }
  function idbPut(rec) {
    return idb().then(function (db) {
      return new Promise(function (ok, ko) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(rec);
        tx.oncomplete = function () { ok(); };
        tx.onerror = function () { ko(tx.error); };
      });
    });
  }
  function idbDel(id) {
    return idb().then(function (db) {
      return new Promise(function (ok, ko) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { ok(); };
        tx.onerror = function () { ko(tx.error); };
      });
    });
  }

  /* ─────────────────────────── permisos del navegador ──────────────────────── */
  function permiso(h) {
    try { return h.queryPermission({ mode: 'readwrite' }); } catch (e) { return Promise.resolve('denied'); }
  }
  function pedirPermiso(h) {
    try { return h.requestPermission({ mode: 'readwrite' }); } catch (e) { return Promise.resolve('denied'); }
  }

  /* ──────────────────────────── restaurar al cargar ────────────────────────── */
  function restaurar() {
    if (!soportado) return Promise.resolve();
    return idbAll().then(function (recs) {
      var vivos = [];
      var borrar = [];
      recs.forEach(function (r) {
        if (!r || !r.handle) { if (r) borrar.push(r.id); return; }
        /* sin «recordar siempre» el acceso vive solo su sesión */
        if (!r.persist && r.sess !== sessId) { borrar.push(r.id); return; }
        vivos.push(r);
      });
      borrar.forEach(function (id) { idbDel(id).catch(function () {}); });
      carpetas = vivos;
      return Promise.all(vivos.map(function (r) {
        return permiso(r.handle).then(function (p) { r.perm = p; }).catch(function () { r.perm = 'denied'; });
      }));
    }).then(pintarBoton).catch(function (e) { try { console.warn('[BytgonPC] restaurar', e); } catch (_) {} });
  }

  /* ─────────────────────────── conectar una carpeta ────────────────────────── */
  async function pick() {
    if (!soportado) { toast('Tu navegador no permite conectar carpetas del PC (usa Chrome/Edge de escritorio sobre https).', 'warn'); return null; }
    if (carpetas.length >= MAX_FOLDERS) { toast('Máximo ' + MAX_FOLDERS + ' carpetas conectadas — quita alguna primero.', 'warn'); return null; }
    var h;
    try { h = await window.showDirectoryPicker({ mode: 'readwrite', id: 'bytgon-pc' }); }
    catch (e) { if (e && e.name === 'AbortError') return null; toast('No se pudo abrir el selector: ' + (e && e.message || e), 'err'); return null; }
    /* nombre único si ya hay otra con el mismo */
    var base = h.name || 'Carpeta', name = base, n = 2;
    while (carpetas.some(function (c) { return c.name === name; })) name = base + ' (' + (n++) + ')';
    var rec = { id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name, handle: h, persist: false, sess: sessId, added: Date.now(), perm: 'granted' };
    carpetas.push(rec);
    try { await idbPut(recPlano(rec)); } catch (e) { try { console.warn('[BytgonPC] idb', e); } catch (_) {} }
    pintarBoton(); pintarPanel();
    toast('🖥 Carpeta «' + name + '» conectada — el agente ya puede trabajar con ella en este chat.', 'ok');
    return rec;
  }
  function recPlano(r) { return { id: r.id, name: r.name, handle: r.handle, persist: !!r.persist, sess: r.sess, added: r.added }; }

  async function setPersist(id, val) {
    var r = carpetas.find(function (c) { return c.id === id; });
    if (!r) return;
    r.persist = !!val;
    if (r.persist) r.sess = sessId;
    try { await idbPut(recPlano(r)); } catch (e) {}
    toast(r.persist ? '💾 «' + r.name + '» se recordará en todas las sesiones.' : '«' + r.name + '» solo durará esta conversación.', 'ok');
  }
  async function disconnect(id) {
    var i = carpetas.findIndex(function (c) { return c.id === id; });
    if (i < 0) return;
    var name = carpetas[i].name;
    carpetas.splice(i, 1);
    try { await idbDel(id); } catch (e) {}
    pintarBoton(); pintarPanel();
    toast('Carpeta «' + name + '» desconectada.', 'ok');
  }
  async function ensurePermission(id) {
    var r = carpetas.find(function (c) { return c.id === id; });
    if (!r) return 'denied';
    var p = await pedirPermiso(r.handle);
    r.perm = p;
    pintarBoton(); pintarPanel();
    if (p === 'granted') toast('🔓 Acceso a «' + r.name + '» reactivado.', 'ok');
    return p;
  }

  /* ───────────────────────── resolución de rutas segura ────────────────────── */
  function listas() { return carpetas.slice(); }
  function nombres() { return carpetas.map(function (c) { return c.name; }); }

  function resolver(path) {
    var norm = String(path == null ? '' : path).replace(/\\/g, '/').replace(/^\/+/, '').trim();
    var parts = norm.split('/').filter(function (s) { return s && s !== '.'; });
    if (parts.some(function (s) { return s === '..'; })) throw new Error('Rutas con «..» no permitidas (la carpeta conectada es el límite).');
    if (!carpetas.length) throw new Error('No hay ninguna carpeta del PC conectada. Pide al usuario que pulse el botón 🖥 junto al buscador del chat.');
    var root = null, rest = parts;
    if (parts.length) {
      root = carpetas.find(function (c) { return c.name === parts[0]; }) || null;
      if (root) rest = parts.slice(1);
    }
    if (!root) {
      if (carpetas.length === 1) root = carpetas[0];
      else throw new Error('Hay varias carpetas conectadas (' + nombres().join(', ') + '): empieza la ruta por el nombre de una, ej. "' + carpetas[0].name + '/sub/archivo.txt".');
    }
    return { root: root, parts: rest, display: root.name + (rest.length ? '/' + rest.join('/') : '') };
  }

  async function conPermiso(root) {
    var p = await permiso(root.handle);
    if (p !== 'granted') {
      p = await pedirPermiso(root.handle).catch(function () { return 'prompt'; });
      root.perm = p;
      if (p !== 'granted') {
        var ahora = Date.now();
        if (ahora - avisoPermisoTs > 45000) {
          avisoPermisoTs = ahora;
          toast('🔒 El navegador pide confirmar el acceso a «' + root.name + '»: pulsa el botón 🖥 del chat y dale a Reactivar.', 'warn');
          try { abrirPanel(); } catch (e) {}
        }
        throw new Error('Permiso pendiente del navegador para «' + root.name + '». El usuario debe pulsar el botón 🖥 del chat y «Reactivar» (un clic). Después reintenta esta misma llamada.');
      }
    }
    return root;
  }

  async function dirDe(root, parts, create) {
    var d = root.handle;
    for (var i = 0; i < parts.length; i++) d = await d.getDirectoryHandle(parts[i], { create: !!create });
    return d;
  }
  async function padreY(root, parts, create) {
    if (!parts.length) throw new Error('Falta el nombre del archivo/carpeta en la ruta.');
    var dir = await dirDe(root, parts.slice(0, -1), create);
    return { dir: dir, name: parts[parts.length - 1] };
  }
  async function handleDe(root, parts) {
    /* devuelve {kind:'directory'|'file', handle} probando ambos */
    if (!parts.length) return { kind: 'directory', handle: root.handle };
    var py = await padreY(root, parts, false);
    try { return { kind: 'file', handle: await py.dir.getFileHandle(py.name) }; } catch (e) {}
    try { return { kind: 'directory', handle: await py.dir.getDirectoryHandle(py.name) }; } catch (e) {}
    throw new Error('No existe: ' + parts.join('/'));
  }

  function esTextoBuf(buf) {
    var b = new Uint8Array(buf), raros = 0, n = Math.min(b.length, 8192);
    if (!n) return true;
    for (var i = 0; i < n; i++) { var c = b[i]; if (c === 0) return false; if (c < 9 || (c > 13 && c < 32)) raros++; }
    return (raros / n) < 0.1;
  }
  function fmtKB(n) { return n < 1024 ? n + 'B' : n < 1048576 ? (n / 1024).toFixed(1) + 'KB' : (n / 1048576).toFixed(1) + 'MB'; }

  /* ═══════════════════════════ LAS 10 OPERACIONES ═══════════════════════════ */
  var OPS = {

    /* pc_list_dir {path} */
    pc_list_dir: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      var dir = await dirDe(r.root, r.parts, false);
      var out = [], mas = false;
      for await (var ent of dir.values()) {
        if (out.length >= LIST_CAP) { mas = true; break; }
        if (ent.kind === 'file') {
          var f = null; try { f = await ent.getFile(); } catch (e) {}
          out.push({ name: ent.name, kind: 'file', size: f ? f.size : null, modified: f ? new Date(f.lastModified).toISOString() : null });
        } else out.push({ name: ent.name, kind: 'dir' });
      }
      out.sort(function (x, y) { return x.kind === y.kind ? x.name.localeCompare(y.name) : (x.kind === 'dir' ? -1 : 1); });
      return { ok: true, path: r.display, entries: out, truncated: mas || undefined };
    },

    /* pc_tree {path?, max_entries?, include_all?} */
    pc_tree: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      var cap = Math.max(20, Math.min(parseInt(a.max_entries) || TREE_CAP_DEF, 3000));
      var t0 = Date.now(), lineas = [], saltadas = [], corto = false;
      async function walk(dir, pref) {
        if (lineas.length >= cap || Date.now() - t0 > WALK_MS) { corto = true; return; }
        var dirs = [], files = [];
        for await (var ent of dir.values()) {
          if (ent.kind === 'directory') dirs.push(ent); else files.push(ent);
          if (dirs.length + files.length > 4000) { corto = true; break; }
        }
        dirs.sort(function (x, y) { return x.name.localeCompare(y.name); });
        files.sort(function (x, y) { return x.name.localeCompare(y.name); });
        for (var i = 0; i < files.length; i++) {
          if (lineas.length >= cap) { corto = true; return; }
          var f = null; try { f = await files[i].getFile(); } catch (e) {}
          lineas.push(pref + files[i].name + (f ? ' (' + fmtKB(f.size) + ')' : ''));
        }
        for (var j = 0; j < dirs.length; j++) {
          if (lineas.length >= cap || Date.now() - t0 > WALK_MS) { corto = true; return; }
          if (!a.include_all && SKIP_DIRS[dirs[j].name]) { saltadas.push(pref + dirs[j].name + '/'); continue; }
          lineas.push(pref + dirs[j].name + '/');
          await walk(dirs[j], pref + dirs[j].name + '/');
        }
      }
      var dir0 = await dirDe(r.root, r.parts, false);
      await walk(dir0, '');
      return { ok: true, path: r.display, total: lineas.length, tree: lineas,
        skipped_dirs: saltadas.length ? saltadas : undefined,
        truncated: corto || undefined,
        hint: corto ? 'Árbol recortado (límite de entradas/tiempo). Baja a subcarpetas con pc_tree {path} o sube max_entries.' : undefined };
    },

    /* pc_read_file {path, start_line?, end_line?, encoding?} */
    pc_read_file: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      var py = await padreY(r.root, r.parts, false);
      var fh = await py.dir.getFileHandle(py.name);
      var f = await fh.getFile();
      if (a.encoding === 'base64') {
        if (f.size > B64_CAP) return { error: 'Archivo demasiado grande para base64 (' + fmtKB(f.size) + ' > 4MB).' };
        var buf = await f.arrayBuffer(); var b = new Uint8Array(buf), s = '';
        for (var i = 0; i < b.length; i += 32768) s += String.fromCharCode.apply(null, b.subarray(i, i + 32768));
        return { ok: true, path: r.display, size: f.size, mime: f.type || null, base64: btoa(s) };
      }
      var cab = await f.slice(0, 8192).arrayBuffer();
      if (!esTextoBuf(cab)) return { error: 'Archivo binario (' + (f.type || 'tipo desconocido') + ', ' + fmtKB(f.size) + '). Usa encoding:"base64" si lo necesitas (máx 4MB).', size: f.size };
      var txt = await f.text();
      var lineasArr = txt.split('\n'), total = lineasArr.length;
      var ini = Math.max(1, parseInt(a.start_line) || 1), fin = Math.min(total, parseInt(a.end_line) || total);
      if (ini > 1 || fin < total) {
        var trozo = lineasArr.slice(ini - 1, fin).join('\n');
        if (trozo.length > READ_CAP) trozo = trozo.slice(0, READ_CAP) + '\n…[recortado]';
        return { ok: true, path: r.display, size: f.size, total_lines: total, start_line: ini, end_line: fin, content: trozo };
      }
      if (txt.length > READ_CAP) {
        return { ok: true, path: r.display, size: f.size, total_lines: total, truncated: true,
          head: txt.slice(0, Math.floor(READ_CAP * 0.8)), tail: txt.slice(-Math.floor(READ_CAP * 0.15)),
          hint: 'Archivo grande: pide rangos con start_line/end_line o busca con pc_search.' };
      }
      return { ok: true, path: r.display, size: f.size, total_lines: total, content: txt };
    },

    /* pc_write_file {path, content, encoding?, append?} */
    pc_write_file: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      var py = await padreY(r.root, r.parts, true);
      var fh = await py.dir.getFileHandle(py.name, { create: true });
      var datos;
      if (a.encoding === 'base64') {
        var bin = atob(String(a.content || '').replace(/^data:[^,]*,/, ''));
        var arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        datos = arr;
      } else datos = String(a.content == null ? '' : a.content);
      var w;
      if (a.append) {
        var prev = await fh.getFile();
        w = await fh.createWritable({ keepExistingData: true });
        await w.seek(prev.size);
      } else w = await fh.createWritable();
      await w.write(datos);
      await w.close();
      var fin = await fh.getFile();
      return { ok: true, path: r.display, bytes: fin.size, appended: !!a.append || undefined };
    },

    /* pc_mkdir {path} */
    pc_mkdir: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      if (!r.parts.length) return { error: 'Indica la carpeta a crear, ej. "docs/nueva".' };
      await dirDe(r.root, r.parts, true);
      return { ok: true, path: r.display, created: true };
    },

    /* pc_delete {path, recursive?} */
    pc_delete: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      if (!r.parts.length) return { error: 'No se puede borrar la raíz de la carpeta conectada.' };
      var py = await padreY(r.root, r.parts, false);
      var h = await handleDe(r.root, r.parts);
      if (h.kind === 'directory' && !a.recursive) return { error: 'Es una carpeta: pasa recursive:true para borrarla con TODO su contenido (confirma antes con el usuario si dudas).' };
      await py.dir.removeEntry(py.name, { recursive: !!a.recursive });
      return { ok: true, path: r.display, deleted: true };
    },

    /* pc_move {from, to} · pc_copy {from, to} */
    pc_move: async function (a) { return moverOCopiar(a, true); },
    pc_copy: async function (a) { return moverOCopiar(a, false); },

    /* pc_search {query, path?, regex?, in_content?, max_results?} */
    pc_search: async function (a) {
      var q = String(a.query || '').trim();
      if (!q) return { error: 'Falta query.' };
      var r = resolver(a.path); await conPermiso(r.root);
      var max = Math.max(1, Math.min(parseInt(a.max_results) || SEARCH_MAX_DEF, 200));
      var rx = null;
      try { rx = a.regex ? new RegExp(q, 'i') : null; } catch (e) { return { error: 'Regex inválida: ' + e.message }; }
      var ql = q.toLowerCase();
      var t0 = Date.now(), hits = [], corto = false, buscarDentro = a.in_content !== false;
      function coincideNombre(nm) { return rx ? rx.test(nm) : nm.toLowerCase().indexOf(ql) >= 0; }
      async function walk(dir, pref) {
        if (hits.length >= max || Date.now() - t0 > WALK_MS) { corto = true; return; }
        for await (var ent of dir.values()) {
          if (hits.length >= max || Date.now() - t0 > WALK_MS) { corto = true; return; }
          var ruta = pref + ent.name;
          if (ent.kind === 'directory') {
            if (SKIP_DIRS[ent.name] && !a.include_all) continue;
            if (coincideNombre(ent.name)) hits.push({ path: r.root.name + '/' + ruta + '/', match: 'nombre' });
            await walk(ent, ruta + '/');
          } else {
            if (coincideNombre(ent.name)) hits.push({ path: r.root.name + '/' + ruta, match: 'nombre' });
            if (buscarDentro && hits.length < max) {
              var f = null; try { f = await ent.getFile(); } catch (e) { continue; }
              if (f.size > SEARCH_FILE_MAX) continue;
              var cab = await f.slice(0, 4096).arrayBuffer();
              if (!esTextoBuf(cab)) continue;
              var txt = await f.text(), lin = txt.split('\n');
              for (var i = 0; i < lin.length && hits.length < max; i++) {
                if (rx ? rx.test(lin[i]) : lin[i].toLowerCase().indexOf(ql) >= 0) {
                  hits.push({ path: r.root.name + '/' + ruta, line: i + 1, text: lin[i].slice(0, 300) });
                }
              }
            }
          }
        }
      }
      var dir0 = await dirDe(r.root, r.parts, false);
      await walk(dir0, r.parts.length ? r.parts.join('/') + '/' : '');
      return { ok: true, query: q, base: r.display, total: hits.length, hits: hits,
        truncated: corto || undefined,
        hint: corto ? 'Búsqueda recortada (tiempo/resultados). Restringe con path o sube max_results.' : undefined };
    },

    /* pc_stat {path} */
    pc_stat: async function (a) {
      var r = resolver(a.path); await conPermiso(r.root);
      var h = await handleDe(r.root, r.parts);
      if (h.kind === 'file') {
        var f = await h.handle.getFile();
        return { ok: true, path: r.display, kind: 'file', size: f.size, mime: f.type || null, modified: new Date(f.lastModified).toISOString() };
      }
      var nDirs = 0, nFiles = 0;
      for await (var ent of h.handle.values()) { if (ent.kind === 'directory') nDirs++; else nFiles++; if (nDirs + nFiles > 3000) break; }
      return { ok: true, path: r.display, kind: 'dir', dirs: nDirs, files: nFiles };
    }
  };

  async function moverOCopiar(a, mover) {
    var rf = resolver(a.from); await conPermiso(rf.root);
    var rt = resolver(a.to);
    if (rt.root !== rf.root) await conPermiso(rt.root);
    var src = await handleDe(rf.root, rf.parts);
    /* rename rápido nativo si el navegador lo soporta (solo archivos) */
    if (mover && src.kind === 'file' && typeof src.handle.move === 'function') {
      try {
        var pyDest = await padreY(rt.root, rt.parts, true);
        await src.handle.move(pyDest.dir, pyDest.name);
        return { ok: true, from: rf.display, to: rt.display, moved: true, native: true };
      } catch (e) { /* caída silenciosa al plan B copiar+borrar */ }
    }
    async function copiaFile(fh, destDir, destName) {
      var f = await fh.getFile();
      var nf = await destDir.getFileHandle(destName, { create: true });
      var w = await nf.createWritable();
      await w.write(f);
      await w.close();
    }
    async function copiaDir(dh, destDir) {
      for await (var ent of dh.values()) {
        if (ent.kind === 'file') await copiaFile(ent, destDir, ent.name);
        else await copiaDir(ent, await destDir.getDirectoryHandle(ent.name, { create: true }));
      }
    }
    var py = await padreY(rt.root, rt.parts, true);
    if (src.kind === 'file') await copiaFile(src.handle, py.dir, py.name);
    else { var nd = await py.dir.getDirectoryHandle(py.name, { create: true }); await copiaDir(src.handle, nd); }
    if (mover) {
      var pySrc = await padreY(rf.root, rf.parts, false);
      await pySrc.dir.removeEntry(pySrc.name, { recursive: src.kind === 'directory' });
    }
    return { ok: true, from: rf.display, to: rt.display, moved: mover || undefined, copied: !mover || undefined };
  }

  /* ejecutar una herramienta pc_* — SIEMPRE devuelve objeto (nunca lanza) */
  async function exec(name, args) {
    var fn = OPS[name];
    if (!fn) return { error: 'Herramienta desconocida: ' + name };
    try { return await fn(args || {}); }
    catch (e) { return { error: (e && e.message) ? e.message : String(e) }; }
  }

  /* ═══════════════════════════ INTERFAZ (botón + panel) ═══════════════════════════ */
  function css() {
    if (document.getElementById('bytgonPcCss')) return;
    var st = document.createElement('style');
    st.id = 'bytgonPcCss';
    st.textContent =
      /* ══ v156 · Sistema de diseño día/noche — tokens (DÍA por defecto,
         NOCHE bajo html[data-bytheme=night], el patrón de la casa).
         Antes se usaban var(--text)/var(--line) que NO existen en admin.html
         (la casa define --ink/--border) → en modo día el texto caía al
         respaldo nocturno #e9eff8 sobre panel blanco = ilegible. ══ */
      '#pczPanel{' +
        '--pcu-line-soft:rgba(96,130,180,.18);' +
        '--pcu-box:#F7FAFE;' +
        '--pcu-focus:#0E63B8;' +
        '--pcu-btn2-tx:#33587E;--pcu-btn2-line:#8FAECB;' +
        '--pcu-ok-tx:#1D7A45;' +
        '--pcu-danger:#CE2F39;--pcu-danger-bg:rgba(206,47,57,.07);' +
        '--pcu-warn-tx:#8A5300;' +
        '--pcu-acc-line:rgba(146,110,0,.35);--pcu-add-line:#C79A00;' +
        '--pcu-shadow:0 18px 48px rgba(15,33,54,.20);--pcu-border:rgba(30,60,110,.16)}' +
      'html[data-bytheme="night"] #pczPanel{' +
        '--pcu-line-soft:rgba(120,160,255,.15);' +
        '--pcu-box:rgba(120,165,255,.06);' +
        '--pcu-focus:#7FB8FF;' +
        '--pcu-btn2-tx:#AFC1DC;--pcu-btn2-line:#33456A;' +
        '--pcu-ok-tx:#7FE0A8;' +
        '--pcu-danger:#FF7B84;--pcu-danger-bg:rgba(255,93,93,.10);' +
        '--pcu-warn-tx:#FFB84D;' +
        '--pcu-acc-line:transparent;--pcu-add-line:#FFDA40;' +
        '--pcu-shadow:0 24px 70px rgba(0,0,0,.55);--pcu-border:rgba(120,160,255,.20)}' +
      /* ── botón del composer: contador de carpetas ── */
      '#ccPcFolder{position:relative}' +
      '#ccPcFolder .pcz-dot{position:absolute;top:3px;right:3px;min-width:15px;height:15px;border-radius:8px;background:#FFDA40;color:#0c0d0d;font:700 10px/15px system-ui;text-align:center;padding:0 3px;display:none;box-shadow:0 0 0 2px var(--panel,#fff)}' +
      /* ── panel ── */
      '#pczPanel{position:fixed;z-index:99990;width:min(400px,94vw);max-height:min(82vh,640px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--panel,#fff);border:1px solid var(--pcu-border);border-radius:16px;box-shadow:var(--pcu-shadow);padding:18px;font-size:13.5px;line-height:1.55;color:var(--ink,#16324F);animation:pczIn .16s ease-out}' +
      '#pczPanel h4{margin:0 0 12px;font-size:15.5px;font-weight:800;letter-spacing:.01em;display:flex;align-items:center;gap:9px;padding-bottom:10px;border-bottom:1px solid var(--pcu-line-soft)}' +
      '#pczPanel .pcz-desc{color:var(--muted,#4A6B8C);font-size:12.6px;line-height:1.6;margin-bottom:12px}' +
      '#pczPanel .pcz-desc b{color:var(--ink,#16324F)}' +
      '#pczPanel .pcz-warn{color:var(--pcu-warn-tx);font-weight:600}' +
      '#pczPanel .pcz-item{background:var(--pcu-box);border:1px solid var(--pcu-line-soft);border-radius:12px;padding:11px 13px;margin-bottom:9px}' +
      '#pczPanel .pcz-row1{display:flex;align-items:center;gap:9px}' +
      '#pczPanel .pcz-nm{font-weight:700;font-size:13.5px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#pczPanel .pcz-st{font-size:12px;font-weight:600;color:var(--pcu-ok-tx);flex:0 0 auto}' +
      '#pczPanel .pcz-re{font:inherit;font-size:12.3px;font-weight:700;background:#FFDA40;color:#0c0d0d;border:1px solid var(--pcu-acc-line);border-radius:9px;padding:6px 12px;min-height:32px;cursor:pointer;transition:background .12s;-webkit-tap-highlight-color:transparent}' +
      '#pczPanel .pcz-re:hover{background:#FFE875}' +
      '#pczPanel .pcz-x{font:inherit;font-size:12.3px;font-weight:600;background:transparent;color:var(--pcu-btn2-tx);border:1px solid var(--pcu-btn2-line);border-radius:9px;padding:6px 11px;min-height:32px;cursor:pointer;transition:background .12s,color .12s,border-color .12s;-webkit-tap-highlight-color:transparent}' +
      '#pczPanel .pcz-x:hover{color:var(--pcu-danger);border-color:var(--pcu-danger);background:var(--pcu-danger-bg)}' +
      '#pczPanel .pcz-row2{display:flex;align-items:center;gap:8px;margin-top:9px;font-size:12.3px;color:var(--muted,#4A6B8C);cursor:pointer;user-select:none}' +
      '#pczPanel .pcz-row2 input{width:15px;height:15px;accent-color:#FFDA40;margin:0;flex:0 0 auto}' +
      '#pczPanel .pcz-add{width:100%;font:inherit;font-size:13.5px;font-weight:700;background:transparent;color:var(--ink,#16324F);border:1.5px dashed var(--pcu-btn2-line);border-radius:12px;padding:12px;min-height:44px;cursor:pointer;transition:border-color .12s,background .12s;-webkit-tap-highlight-color:transparent}' +
      '#pczPanel .pcz-add:hover{border-color:var(--pcu-add-line);background:rgba(255,218,64,.10)}' +
      '#pczPanel .pcz-foot{margin-top:12px;padding-top:10px;border-top:1px solid var(--pcu-line-soft);font-size:11.6px;color:var(--muted,#4A6B8C);line-height:1.55}' +
      '#pczPanel button:focus-visible,#pczPanel input:focus-visible{outline:2px solid var(--pcu-focus);outline-offset:2px}' +
      /* ── movimiento (con respeto a reduced-motion) ── */
      '@keyframes pczIn{from{opacity:0;transform:translateY(6px) scale(.98)}to{opacity:1;transform:none}}' +
      '@media (prefers-reduced-motion:reduce){#pczPanel{animation:none}#pczPanel *{transition:none!important}}';
    document.head.appendChild(st);
  }

  function pintarBoton() {
    var btn = document.getElementById('ccPcFolder');
    if (!btn) return;
    var dot = btn.querySelector('.pcz-dot');
    if (dot) {
      if (carpetas.length) { dot.style.display = 'block'; BytgonEmoji.setText(dot, String(carpetas.length)); }
      else dot.style.display = 'none';
    }
    var pend = carpetas.some(function (c) { return c.perm && c.perm !== 'granted'; });
    btn.title = BytgonEmoji.text(carpetas.length
      ? ('Carpetas de tu PC conectadas: ' + nombres().join(', ') + (pend ? ' · ⚠ alguna necesita reactivar el permiso (clic aquí)' : '') + ' — el agente puede ver y editar dentro. Clic para gestionar.')
      : 'Conectar una carpeta de tu ordenador — el agente podrá ver, editar y trabajar con ella (solo esa carpeta, tú mandas).');
    try { btn.setAttribute('aria-label', btn.title); } catch (e) {}
  }

  function inyectarBoton() {
    if (document.getElementById('ccPcFolder')) return true;
    var ref = document.getElementById('ccSearch');
    if (!ref || !ref.parentNode) return false;
    css();
    var b = document.createElement('button');
    b.className = 'cc-btn';
    b.id = 'ccPcFolder';
    b.type = 'button';
    b.innerHTML = '<span class="bfi bfi-ln" style="font-size:1.85em" aria-hidden="true" data-bi="folder"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-folder"/></svg></span><span class="pcz-dot"></span>';
    b.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); togglePanel(b); });
    ref.parentNode.insertBefore(b, ref);
    pintarBoton();
    try { console.log('[BytgonPC] botón 🖥 listo junto al buscador'); } catch (e) {}
    return true;
  }

  var panelAbierto = false;
  function togglePanel(anchor) { if (panelAbierto) cerrarPanel(); else abrirPanel(anchor); }
  function cerrarPanel() {
    var p = document.getElementById('pczPanel');
    if (p) p.remove();
    panelAbierto = false;
    document.removeEventListener('mousedown', fueraPanel, true);
    document.removeEventListener('keydown', escPanel, true);
  }
  function fueraPanel(e) {
    if (document.getElementById('pccBack')) return; /* v156: el diálogo de confirmación tiene prioridad */
    var p = document.getElementById('pczPanel');
    if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v157: ventana libre o en el dock — no se cierra al clicar fuera */
    if (p && !p.contains(e.target) && e.target.id !== 'ccPcFolder' && !e.target.closest('#ccPcFolder')) cerrarPanel();
  }
  function escPanel(e) {
    if (document.getElementById('pccBack')) return;
    var p = document.getElementById('pczPanel');
    if (p && (p.classList.contains('adk-float') || p.classList.contains('adk-min'))) return; /* v157: se cierra con su 🔴, no con Escape */
    if (e.key === 'Escape') cerrarPanel();
  }

  function abrirPanel(anchor) {
    cerrarPanel();
    css();
    var p = document.createElement('div');
    p.id = 'pczPanel';
    p.setAttribute('role', 'dialog');
    p.setAttribute('aria-label', 'Carpetas de tu PC');
    document.body.appendChild(p);
    panelAbierto = true;
    pintarPanel();
    var a = anchor || document.getElementById('ccPcFolder');
    var rct = a ? a.getBoundingClientRect() : { left: 20, top: window.innerHeight - 80 };
    var w = Math.min(400, window.innerWidth * 0.94);
    var x = Math.max(8, Math.min(rct.left - 20, window.innerWidth - w - 8));
    p.style.left = x + 'px';
    var altura = p.offsetHeight || 260;
    var y = rct.top - altura - 10;
    if (y < 8) y = Math.min(rct.bottom + 10, window.innerHeight - altura - 8);
    p.style.top = Math.max(8, y) + 'px';
    setTimeout(function () {
      document.addEventListener('mousedown', fueraPanel, true);
      document.addEventListener('keydown', escPanel, true);
    }, 0);
  }

  function pintarPanel() {
    var p = document.getElementById('pczPanel');
    if (!p) return;
    var filas = carpetas.map(function (c) {
      var okP = c.perm === 'granted';
      return '<div class="pcz-item" data-id="' + c.id + '">' +
        '<div class="pcz-row1">' +
          '<span class="bfi bfi-ln" aria-hidden="true" data-bi="folder"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-folder"/></svg></span>' +
          '<span class="pcz-nm">' + escapeH(c.name) + '</span>' +
          (okP ? '<span class="pcz-st"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-circle-check"/></svg> activa</span>' : '<button type="button" class="pcz-re" data-act="re"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-lock-open"/></svg> Reactivar</button>') +
          '<button type="button" class="pcz-x" data-act="x" title="Desconectar esta carpeta">Quitar</button>' +
        '</div>' +
        '<label class="pcz-row2"><input type="checkbox" data-act="persist" ' + (c.persist ? 'checked' : '') + '/> Recordar siempre (todas las sesiones)</label>' +
      '</div>';
    }).join('');
    p.innerHTML =
      BytgonEmoji.html('<h4><span class="bfi bfi-ln" aria-hidden="true" data-bi="folder"><svg class="bgi" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-folder"/></svg></span> Carpetas de tu PC</h4>' +
      '<div class="pcz-desc">El agente puede <b>ver, crear, editar, mover y borrar</b> dentro de las carpetas que conectes — y solo dentro de ellas. Por defecto el acceso dura <b>esta conversación</b>.</div>' +
      (soportado ? '' : '<div class="pcz-desc pcz-warn"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-triangle-alert"/></svg> Este navegador no soporta el selector de carpetas. Usa Chrome, Edge u Opera de escritorio (sobre https).</div>') +
      filas +
      (soportado ? '<button type="button" class="pcz-add" id="pczAdd"><svg class="bgi bgi-e" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><use href="/assets/bytgon-icons.svg?v=200#bgi-plus"/></svg> Conectar carpeta de mi PC…</button>' : '') +
      '<div class="pcz-foot">Privado: el acceso vive en TU navegador (no se sube a ningún servidor). El agente solo recibe lo que lee para trabajar. Puedes quitar el acceso cuando quieras.</div>');
    var add = p.querySelector('#pczAdd');
    if (add) add.onclick = function () { pick().then(function () { pintarPanel(); }); };
    p.querySelectorAll('.pcz-item').forEach(function (item) {
      var id = item.getAttribute('data-id');
      item.querySelectorAll('[data-act]').forEach(function (el) {
        var act = el.getAttribute('data-act');
        if (act === 'x') el.onclick = function () { disconnect(id); };
        if (act === 're') el.onclick = function () { ensurePermission(id).then(pintarPanel); };
        if (act === 'persist') el.onchange = function () { setPersist(id, el.checked); };
      });
    });
  }
  function escapeH(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ───────────────────────────── arranque + vigilancia ─────────────────────── */
  function arrancar() {
    restaurar().then(function () {
      if (!inyectarBoton()) {
        var n = 0;
        var iv = setInterval(function () {
          if (inyectarBoton() || ++n > 120) clearInterval(iv);
        }, 1000);
      }
      /* si el composer se re-renderiza, el botón vuelve solo */
      setInterval(function () { if (!document.getElementById('ccPcFolder')) inyectarBoton(); }, 4000);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();

  /* ───────────────────────────────── API pública ───────────────────────────── */
  window.BytgonPC = {
    soportado: soportado,
    pick: pick,
    exec: exec,
    list: listas,
    names: nombres,
    /* solo carpetas utilizables se anuncian al agente */
    namesForAgent: function () { return carpetas.length ? nombres() : null; },
    ensurePermission: ensurePermission,
    setPersist: setPersist,
    disconnect: disconnect,
    openPanel: function () { abrirPanel(); },
    closePanel: function () { cerrarPanel(); } /* v157: para el 🔴 del escritorio */
  };
})();
