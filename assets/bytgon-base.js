/* assets/bytgon-base.js — 🧡 BYTGON BASE · SDK del navegador (v163)
 * ====================================================================
 * El SDK que usan las apps contra /api/base (el backend nativo de la
 * casa). Dos maneras de usarlo:
 *
 * 1) API PROPIA (limpia y pequeña):
 *      const app = BytgonBase.init({ projectId:'demo', apiKey:'bb_…' });
 *      await app.auth.signIn(email, pass);       // o signUp / código al correo
 *      app.auth.onAuthStateChanged(u => …);
 *      await app.db.col('dragons').where('public','==',true)
 *                  .orderBy('createdAt','desc').limit(20).get();
 *      app.db.doc('users/'+uid).onSnapshot(snap => …);   // tiempo real (SSE)
 *      await app.storage.ref('users/'+uid+'/pic.jpg').put(blob);
 *
 * 2) CAPA COMPAT FIREBASE (API modular v9/v10) — para migrar una app ya
 *    hecha con Firebase cambiando solo la inicialización:
 *      const C = BytgonBase.firebaseCompat(app);
 *      const { getAuth, onAuthStateChanged, getFirestore, doc, getDoc,
 *              setDoc, collection, query, where, orderBy, limit,
 *              onSnapshot, getStorage, ref, uploadBytes, getDownloadURL } = C;
 *    Todo con las MISMAS firmas que los módulos de Firebase que usan las
 *    apps reales de la casa (bytgon-game-world). Notas honestas:
 *      · signInWithPopup/Redirect (Google) → rechazan con un error claro
 *        (en Base v1 se entra con email+contraseña o código al correo).
 *      · getRedirectResult() → resuelve null (no rompe el arranque).
 *      · sendPasswordResetEmail → envía un CÓDIGO de 6 dígitos; la app
 *        confirma con C.confirmPasswordReset(email, code, nueva).
 *
 * Timestamps: el servidor guarda { __ts: ms }; este SDK los convierte a
 * un objeto con .seconds/.nanoseconds/.toDate()/.toMillis() (compatible
 * con el uso real: createdAt?.seconds). Date → __ts al escribir.
 * Tiempo real: EventSource (SSE) con reintento y degradado a sondeo.
 * Cero dependencias. Funciona en cualquier web (CORS abierto en la API).
 * ==================================================================== */
(function (global) {
  'use strict';

  /* ---------------- Timestamps y sentinelas ---------------- */

  function Timestamp(ms) {
    this.seconds = Math.floor(ms / 1000);
    this.nanoseconds = Math.round((ms % 1000) * 1e6);
  }
  Timestamp.prototype.toMillis = function () { return this.seconds * 1000 + Math.round(this.nanoseconds / 1e6); };
  Timestamp.prototype.toDate = function () { return new Date(this.toMillis()); };
  Timestamp.prototype.isEqual = function (o) { return !!o && this.seconds === o.seconds && this.nanoseconds === o.nanoseconds; };
  Timestamp.fromMillis = function (ms) { return new Timestamp(ms); };
  Timestamp.fromDate = function (d) { return new Timestamp(d.getTime()); };
  Timestamp.now = function () { return new Timestamp(Date.now()); };

  function isPlain(v) { return v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof Timestamp); }

  /* servidor → cliente: {__ts} → Timestamp */
  function wrap(v) {
    if (Array.isArray(v)) return v.map(wrap);
    if (v && typeof v === 'object') {
      if (typeof v.__ts === 'number' && Object.keys(v).length === 1) return new Timestamp(v.__ts);
      var out = {};
      for (var k in v) out[k] = wrap(v[k]);
      return out;
    }
    return v;
  }
  /* cliente → servidor: Date/Timestamp → {__ts}; sentinelas pasan tal cual */
  function unwrap(v) {
    if (v instanceof Date) return { __ts: v.getTime() };
    if (v instanceof Timestamp) return { __ts: v.toMillis() };
    if (Array.isArray(v)) return v.map(unwrap);
    if (v && typeof v === 'object') {
      if (typeof v.__op === 'string') {
        if (Array.isArray(v.values)) return { __op: v.__op, values: v.values.map(unwrap) };
        return v;
      }
      var out = {};
      for (var k in v) out[k] = unwrap(v[k]);
      return out;
    }
    return v;
  }

  var serverTimestamp = function () { return { __op: 'serverTimestamp' }; };
  var increment = function (n) { return { __op: 'increment', n: Number(n) || 0 }; };
  var arrayUnion = function () { return { __op: 'arrayUnion', values: Array.prototype.slice.call(arguments) }; };
  var arrayRemove = function () { return { __op: 'arrayRemove', values: Array.prototype.slice.call(arguments) }; };
  var deleteField = function () { return { __op: 'delete' }; };

  /* comparadores espejo del servidor (para tiempo real en cliente) */
  function tsMs(v) {
    if (v instanceof Timestamp) return v.toMillis();
    if (v && typeof v === 'object' && typeof v.__ts === 'number') return v.__ts;
    return null;
  }
  function cmp(a, b) {
    var ta = tsMs(a), tb = tsMs(b);
    if (ta !== null && tb !== null) return ta - tb;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    if (typeof a === 'boolean' && typeof b === 'boolean') return (a ? 1 : 0) - (b ? 1 : 0);
    return String(a == null ? '' : a).localeCompare(String(b == null ? '' : b));
  }
  function eq(a, b) {
    var ta = tsMs(a), tb = tsMs(b);
    if (ta !== null || tb !== null) return ta === tb;
    try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return a === b; }
  }
  function fieldOf(obj, dotted) {
    var v = obj, ks = String(dotted).split('.');
    for (var i = 0; i < ks.length; i++) { if (v == null) return undefined; v = v[ks[i]]; }
    return v;
  }
  function matchWhere(data, w) {
    var v = fieldOf(data, w[0]), op = w[1], val = w[2];
    switch (op) {
      case '==': return eq(v, val);
      case '!=': return !eq(v, val);
      case '<': return v !== undefined && cmp(v, val) < 0;
      case '<=': return v !== undefined && cmp(v, val) <= 0;
      case '>': return v !== undefined && cmp(v, val) > 0;
      case '>=': return v !== undefined && cmp(v, val) >= 0;
      case 'array-contains': return Array.isArray(v) && v.some(function (x) { return eq(x, val); });
      case 'array-contains-any': return Array.isArray(v) && Array.isArray(val) && v.some(function (x) { return val.some(function (y) { return eq(x, y); }); });
      case 'in': return Array.isArray(val) && val.some(function (y) { return eq(v, y); });
      case 'not-in': return Array.isArray(val) && !val.some(function (y) { return eq(v, y); });
      default: return false;
    }
  }

  /* ---------------- núcleo de la app ---------------- */

  function BaseError(msg, code, status) {
    var e = new Error(msg || 'Error de Bytgon Base');
    e.code = code || 'base/error';
    e.status = status || 0;
    return e;
  }

  function init(cfg) {
    cfg = cfg || {};
    var projectId = String(cfg.projectId || '');
    var apiKey = String(cfg.apiKey || '');
    var baseUrl = String(cfg.baseUrl || '').replace(/\/+$/, '');
    if (!projectId || !apiKey) throw BaseError('BytgonBase.init necesita { projectId, apiKey }', 'base/config');

    var SKEY = 'bb_sess_' + projectId;
    var sess = null;
    try { sess = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) {}
    var listeners = [];
    var refreshTimer = null;

    function saveSess(s) {
      sess = s;
      try { s ? localStorage.setItem(SKEY, JSON.stringify(s)) : localStorage.removeItem(SKEY); } catch (e) {}
      scheduleRefresh();
      var u = currentUser();
      for (var i = 0; i < listeners.length; i++) { listeners[i].fired = true; try { listeners[i].cb(u); } catch (e) {} }
    }

    /* sesión compartida entre pestañas */
    try {
      global.addEventListener('storage', function (ev) {
        if (ev.key !== SKEY) return;
        try { sess = JSON.parse(ev.newValue || 'null'); } catch (e) { sess = null; }
        var u = currentUser();
        for (var i = 0; i < listeners.length; i++) { listeners[i].fired = true; try { listeners[i].cb(u); } catch (e) {} }
      });
    } catch (e) {}

    function apiUrl(action, extra) {
      var u = baseUrl + '/api/base?action=' + encodeURIComponent(action)
        + '&project=' + encodeURIComponent(projectId) + '&k=' + encodeURIComponent(apiKey);
      if (extra) for (var k in extra) { if (extra[k] !== undefined && extra[k] !== null) u += '&' + k + '=' + encodeURIComponent(extra[k]); }
      return u;
    }

    async function rawReq(action, opts) {
      opts = opts || {};
      var headers = { };
      var init = { method: opts.method || (opts.body ? 'POST' : 'GET'), headers: headers };
      if (opts.body) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
      if (sess && sess.token && !opts.noAuth) headers['Authorization'] = 'Bearer ' + sess.token;
      var r = await fetch(apiUrl(action, opts.qs), init);
      var j = null; try { j = await r.json(); } catch (e) {}
      return { status: r.status, j: j };
    }

    async function req(action, opts) {
      var r = await rawReq(action, opts);
      /* token caducado → un intento de refresh transparente */
      if (r.status === 401 && sess && sess.refreshToken && !(opts && opts.noRetry)) {
        var ok = await tryRefresh();
        if (ok) r = await rawReq(action, opts);
      }
      if (!r.j || r.j.ok === false || r.status >= 400) {
        var msg = (r.j && r.j.error) || ('HTTP ' + r.status);
        throw BaseError(msg, (r.j && r.j.code) || 'base/' + r.status, r.status);
      }
      return r.j;
    }

    async function tryRefresh() {
      if (!sess || !sess.refreshToken) return false;
      try {
        var r = await rawReq('refresh', { body: { refreshToken: sess.refreshToken }, noAuth: true, noRetry: true });
        if (r.j && r.j.ok && r.j.token) {
          saveSess({ token: r.j.token, refreshToken: sess.refreshToken, user: r.j.user, exp: Date.now() + (r.j.expires_in || 3600) * 1000 });
          return true;
        }
      } catch (e) {}
      saveSess(null);
      return false;
    }
    function scheduleRefresh() {
      if (refreshTimer) { clearTimeout(refreshTimer); refreshTimer = null; }
      if (!sess || !sess.exp) return;
      var inMs = Math.max(15000, sess.exp - Date.now() - 120000);
      refreshTimer = setTimeout(function () { tryRefresh(); }, inMs);
      if (refreshTimer && refreshTimer.unref) refreshTimer.unref();
    }
    scheduleRefresh();

    function currentUser() {
      if (!sess || !sess.user) return null;
      var u = sess.user;
      return {
        uid: u.uid, email: u.email,
        displayName: u.displayName || null, photoURL: u.photoURL || null,
        emailVerified: !!u.emailVerified, isAnonymous: false,
        getIdToken: async function () {
          if (sess && sess.exp && Date.now() > sess.exp - 60000) await tryRefresh();
          if (!sess) throw BaseError('Sesión cerrada.', 'base/no-session', 401);
          return sess.token;
        },
        reload: async function () { var j = await req('me'); saveSess(Object.assign({}, sess, { user: j.user })); },
        toJSON: function () { return { uid: u.uid, email: u.email }; },
      };
    }

    function sessionFromAuth(j) {
      saveSess({ token: j.token, refreshToken: j.refreshToken, user: j.user, exp: Date.now() + (j.expires_in || 3600) * 1000 });
      return currentUser();
    }

    /* ---------- AUTH ---------- */
    var auth = {
      get currentUser() { return currentUser(); },
      onAuthStateChanged: function (cb) {
        var rec = { cb: cb, fired: false };
        listeners.push(rec);
        /* aviso inicial en el siguiente tick, SIN pisar un cambio de estado
           que haya llegado entre medias (se lee el estado FRESCO al disparar) */
        setTimeout(function () { if (!rec.fired) { rec.fired = true; try { cb(currentUser()); } catch (e) {} } }, 0);
        return function () { var i = listeners.indexOf(rec); if (i >= 0) listeners.splice(i, 1); };
      },
      signUp: async function (email, password, name) { return sessionFromAuth(await req('signup', { body: { email: email, password: password, name: name }, noAuth: true })); },
      signIn: async function (email, password) { return sessionFromAuth(await req('login', { body: { email: email, password: password }, noAuth: true })); },
      requestCode: async function (email, purpose) { return req('code-request', { body: { email: email, purpose: purpose || 'login' }, noAuth: true }); },
      signInWithCode: async function (email, code, name) { return sessionFromAuth(await req('code-login', { body: { email: email, code: code, name: name }, noAuth: true })); },
      verifyEmail: async function (email, code) { return req('verify-email', { body: { email: email, code: code }, noAuth: true }); },
      sendPasswordReset: async function (email) { return req('code-request', { body: { email: email, purpose: 'reset' }, noAuth: true }); },
      confirmPasswordReset: async function (email, code, newPassword) { return req('reset-confirm', { body: { email: email, code: code, newPassword: newPassword }, noAuth: true }); },
      updateProfile: async function (patch) {
        var j = await req('profile-update', { body: { name: patch && (patch.displayName !== undefined ? patch.displayName : patch.name), photoURL: patch && patch.photoURL } });
        saveSess(Object.assign({}, sess, { user: j.user }));
        return currentUser();
      },
      updatePassword: async function (newPassword, oldPassword) { return req('password-change', { body: { newPassword: newPassword, oldPassword: oldPassword } }); },
      deleteAccount: async function (password) { var r = await req('account-delete', { body: { password: password } }); saveSess(null); return r; },
      signOut: async function () {
        var rt = sess && sess.refreshToken;
        saveSess(null);
        if (rt) { try { await rawReq('logout', { body: { refreshToken: rt }, noAuth: true }); } catch (e) {} }
      },
      getConfig: async function () { return req('config', { noAuth: true }); },
    };

    /* ---------- DB ---------- */

    function DocSnap(id, path, raw) {
      var self = this;
      this.id = id;
      this.ref = docRef(path);
      this._exists = !!raw;
      this._data = raw ? wrap(raw.data || {}) : undefined;
      this.exists = function () { return self._exists; };   // modular: función
      try { Object.defineProperty(this.exists, 'valueOf', { value: function () { return self._exists; } }); } catch (e) {}
      this.data = function () { return self._data; };
      this.get = function (f) { return fieldOf(self._data, f); };
    }
    function QuerySnap(colPath, docs) {
      this.docs = docs;
      this.size = docs.length;
      this.empty = docs.length === 0;
      var self = this;
      this.forEach = function (fn) { self.docs.forEach(fn); };
    }

    function buildQuerySnap(colPath, rawDocs, q) {
      var arr = rawDocs.slice();
      if (q && q._where && q._where.length) arr = arr.filter(function (d) { return q._where.every(function (w) { return matchWhere(d.data, w); }); });
      if (q && q._orderBy && q._orderBy.length) {
        arr.sort(function (a, b) {
          for (var i = 0; i < q._orderBy.length; i++) {
            var f = q._orderBy[i][0], dir = (q._orderBy[i][1] || 'asc');
            var c = cmp(fieldOf(a.data, f), fieldOf(b.data, f));
            if (c !== 0) return String(dir).toLowerCase() === 'desc' ? -c : c;
          }
          return String(a.id).localeCompare(String(b.id));
        });
      } else { arr.sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); }); }
      if (q && q._limit) arr = arr.slice(0, q._limit);
      return new QuerySnap(colPath, arr.map(function (d) { return new DocSnap(d.id, colPath + '/' + d.id, d); }));
    }

    /* tiempo real: un canal SSE por colección, multiplexado a los oyentes */
    var channels = {}; // colPath -> { es, docs:{id:raw}, subs:[fn], ready, pollTimer, fails }
    function channel(colPath) {
      if (channels[colPath]) return channels[colPath];
      var ch = { es: null, docs: {}, subs: [], ready: false, fails: 0, pollTimer: null };
      channels[colPath] = ch;
      function emit() { for (var i = 0; i < ch.subs.length; i++) { try { ch.subs[i](); } catch (e) {} } }
      function connect() {
        if (typeof EventSource === 'undefined') return poll();
        var qs = { col: colPath };
        if (sess && sess.token) qs.t = sess.token;
        try { ch.es = new EventSource(apiUrl('watch', qs)); } catch (e) { return poll(); }
        ch.es.addEventListener('snapshot', function (ev) {
          try {
            var d = JSON.parse(ev.data); ch.docs = {};
            (d.docs || []).forEach(function (x) { ch.docs[x.id] = x; });
            ch.ready = true; ch.fails = 0; emit();
          } catch (e) {}
        });
        ch.es.addEventListener('change', function (ev) {
          try {
            var d = JSON.parse(ev.data);
            if (d.type === 'delete') delete ch.docs[d.id];
            else if (d.doc) ch.docs[d.id] = d.doc;
            emit();
          } catch (e) {}
        });
        ch.es.onerror = function () {
          ch.fails++;
          if (ch.fails >= 3) { try { ch.es.close(); } catch (e) {} ch.es = null; poll(); }
        };
      }
      function poll() {
        if (ch.pollTimer) return;
        var tick = async function () {
          try {
            var j = await req('db-query', { body: { col: colPath, where: [], limit: 1000 } });
            ch.docs = {};
            (j.docs || []).forEach(function (x) { ch.docs[x.id] = x; });
            ch.ready = true; emit();
          } catch (e) {}
        };
        tick();
        ch.pollTimer = setInterval(tick, 5000);
      }
      ch.close = function () {
        try { if (ch.es) ch.es.close(); } catch (e) {}
        if (ch.pollTimer) clearInterval(ch.pollTimer);
        delete channels[colPath];
      };
      connect();
      return ch;
    }
    function subscribeCol(colPath, fn) {
      var ch = channel(colPath);
      ch.subs.push(fn);
      if (ch.ready) { try { fn(); } catch (e) {} }
      return function () {
        var i = ch.subs.indexOf(fn); if (i >= 0) ch.subs.splice(i, 1);
        if (!ch.subs.length) ch.close();
      };
    }

    function colRef(colPath) {
      var q = { _col: colPath, _where: [], _orderBy: [], _limit: 0 };
      var self = {
        id: colPath.split('/').pop(), path: colPath, _q: q, _isCol: true,
        where: function (f, op, v) { q._where.push([f, op, unwrap(v)]); return self; },
        orderBy: function (f, dir) { q._orderBy.push([f, dir || 'asc']); return self; },
        limit: function (n) { q._limit = Number(n) || 0; return self; },
        doc: function (id) { return docRef(colPath + '/' + (id || null || autoLocalId())); },
        add: async function (data) {
          var j = await req('db-add', { body: { col: colPath, data: unwrap(data || {}) } });
          return docRef(colPath + '/' + j.id);
        },
        get: async function () {
          var j = await req('db-query', { body: { col: colPath, where: q._where, orderBy: q._orderBy, limit: q._limit || 100 } });
          return new QuerySnap(colPath, (j.docs || []).map(function (d) { return new DocSnap(d.id, colPath + '/' + d.id, d); }));
        },
        count: async function () {
          var j = await req('db-count', { body: { col: colPath, where: q._where } });
          return j.count;
        },
        onSnapshot: function (cb, onErr) {
          var un = subscribeCol(colPath, function () {
            var ch = channels[colPath];
            if (!ch) return;
            var raws = Object.keys(ch.docs).map(function (id) { return ch.docs[id]; });
            try { cb(buildQuerySnap(colPath, raws, q)); } catch (e) { if (onErr) onErr(e); }
          });
          return un;
        },
      };
      return self;
    }
    function autoLocalId() { return 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }

    function docRef(docPath) {
      var segs = docPath.split('/');
      var id = segs[segs.length - 1];
      var colPath = segs.slice(0, -1).join('/');
      return {
        id: id, path: docPath, _isDoc: true,
        parent: { path: colPath },
        collection: function (name) { return colRef(docPath + '/' + name); },
        get: async function () {
          var j = await req('db-get', { qs: { path: docPath } });
          return new DocSnap(id, docPath, j.doc);
        },
        set: async function (data, opts) {
          return req('db-set', { body: { path: docPath, data: unwrap(data || {}), merge: !!(opts && opts.merge) } });
        },
        update: async function (data) {
          return req('db-update', { body: { path: docPath, data: unwrap(data || {}) } });
        },
        delete: async function () { return req('db-delete', { body: { path: docPath } }); },
        onSnapshot: function (cb, onErr) {
          return subscribeCol(colPath, function () {
            var ch = channels[colPath];
            if (!ch) return;
            try { cb(new DocSnap(id, docPath, ch.docs[id] || null)); } catch (e) { if (onErr) onErr(e); }
          });
        },
      };
    }

    var db = {
      col: colRef, collection: colRef, doc: docRef,
      serverTimestamp: serverTimestamp, increment: increment,
      arrayUnion: arrayUnion, arrayRemove: arrayRemove, deleteField: deleteField,
    };

    /* ---------- STORAGE ---------- */
    function toBase64(fileOrBlob) {
      return new Promise(function (resolve, reject) {
        try {
          var fr = new FileReader();
          fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
          fr.onerror = function () { reject(BaseError('No se pudo leer el archivo.', 'base/read')); };
          fr.readAsDataURL(fileOrBlob);
        } catch (e) { reject(e); }
      });
    }
    var storage = {
      ref: function (p) {
        var clean = String(p || '').replace(/^\/+|\/+$/g, '');
        return {
          fullPath: clean, name: clean.split('/').pop(),
          put: async function (data, meta) {
            var b64, ct = (meta && meta.contentType) || (data && data.type) || 'application/octet-stream';
            if (typeof data === 'string') b64 = data;                       // ya en base64
            else b64 = await toBase64(data);                                // Blob/File
            return req('st-put', { body: { path: clean, base64: b64, contentType: ct } });
          },
          getDownloadURL: async function (opts) {
            var u = apiUrl('file', { path: clean });
            if (opts && opts.withToken && sess && sess.token) u += '&t=' + encodeURIComponent(sess.token);
            return u;
          },
          delete: async function () { return req('st-delete', { body: { path: clean } }); },
        };
      },
      list: async function (prefix) { var j = await req('st-list', { qs: { prefix: prefix || '' } }); return j.files; },
    };

    var app = {
      projectId: projectId, apiKey: apiKey, baseUrl: baseUrl,
      auth: auth, db: db, storage: storage,
      api: req,
      Timestamp: Timestamp,
    };
    return app;
  }

  /* ================= CAPA COMPAT FIREBASE (API modular) ================= */

  function firebaseCompat(app) {
    if (!app || !app.auth) throw new Error('firebaseCompat(app) necesita la app de BytgonBase.init');

    function toFbUser(u) { return u; }   // misma forma (uid/email/displayName/photoURL/emailVerified/getIdToken)
    var authObj = {
      get currentUser() { return toFbUser(app.auth.currentUser); },
      signOut: function () { return app.auth.signOut(); },
    };

    function GoogleAuthProvider() {}
    GoogleAuthProvider.PROVIDER_ID = 'google.com';

    function notSupported(op) {
      var e = new Error('Bytgon Base: "' + op + '" (proveedor externo) no está disponible en modo nativo — entra con email+contraseña o con código al correo.');
      e.code = 'auth/operation-not-supported-in-this-environment';
      return Promise.reject(e);
    }

    function refFromArgs(db, segs) {
      var parts = [];
      for (var i = 0; i < segs.length; i++) {
        var s = segs[i];
        if (s && (s._isCol || s._isDoc)) parts.push(s.path);
        else if (s !== undefined && s !== null && String(s).length) parts.push(String(s));
      }
      return parts.join('/').replace(/\/+/g, '/');
    }

    function applyConstraints(base, cons) {
      for (var i = 0; i < cons.length; i++) {
        var c = cons[i];
        if (!c || !c.__qc) continue;
        if (c.__qc === 'where') base.where(c.f, c.op, c.v);
        else if (c.__qc === 'orderBy') base.orderBy(c.f, c.dir);
        else if (c.__qc === 'limit') base.limit(c.n);
      }
      return base;
    }

    var C = {
      /* ---- app ---- */
      initializeApp: function () { return app; },
      getApps: function () { return [app]; },

      /* ---- auth (firmas modulares) ---- */
      getAuth: function () { return authObj; },
      onAuthStateChanged: function (_auth, cb) { return app.auth.onAuthStateChanged(function (u) { cb(toFbUser(u)); }); },
      onIdTokenChanged: function (_auth, cb) { return app.auth.onAuthStateChanged(function (u) { cb(toFbUser(u)); }); },
      signInWithEmailAndPassword: async function (_auth, email, pass) { var u = await app.auth.signIn(email, pass); return { user: toFbUser(u) }; },
      createUserWithEmailAndPassword: async function (_auth, email, pass) { var u = await app.auth.signUp(email, pass); return { user: toFbUser(u) }; },
      updateProfile: function (_user, patch) { return app.auth.updateProfile(patch); },
      signOut: function () { return app.auth.signOut(); },
      sendPasswordResetEmail: function (_auth, email) { return app.auth.sendPasswordReset(email); },
      confirmPasswordReset: function (email, code, newPassword) { return app.auth.confirmPasswordReset(email, code, newPassword); },
      updatePassword: function (_user, newPassword) { return app.auth.updatePassword(newPassword); },
      deleteUser: function (_user) { return app.auth.deleteAccount(); },
      GoogleAuthProvider: GoogleAuthProvider,
      signInWithPopup: function () { return notSupported('signInWithPopup'); },
      signInWithRedirect: function () { return notSupported('signInWithRedirect'); },
      getRedirectResult: function () { return Promise.resolve(null); },

      /* ---- firestore (firmas modulares) ---- */
      getFirestore: function () { return app.db; },
      collection: function (db) { return app.db.col(refFromArgs(db, Array.prototype.slice.call(arguments, 1))); },
      doc: function (db) { return app.db.doc(refFromArgs(db, Array.prototype.slice.call(arguments, 1))); },
      query: function (colOrQuery) { return applyConstraints(colOrQuery, Array.prototype.slice.call(arguments, 1)); },
      where: function (f, op, v) { return { __qc: 'where', f: f, op: op, v: v }; },
      orderBy: function (f, dir) { return { __qc: 'orderBy', f: f, dir: dir || 'asc' }; },
      limit: function (n) { return { __qc: 'limit', n: n }; },
      getDoc: function (ref) { return ref.get(); },
      getDocs: function (q) { return q.get(); },
      setDoc: function (ref, data, opts) { return ref.set(data, opts); },
      addDoc: function (colRef, data) { return colRef.add(data); },
      updateDoc: function (ref, data) { return ref.update(data); },
      deleteDoc: function (ref) { return ref.delete(); },
      onSnapshot: function (refOrQuery, cb, onErr) { return refOrQuery.onSnapshot(cb, onErr); },
      getCountFromServer: async function (q) { var n = await q.count(); return { data: function () { return { count: n }; } }; },
      serverTimestamp: serverTimestamp, increment: increment,
      arrayUnion: arrayUnion, arrayRemove: arrayRemove, deleteField: deleteField,
      Timestamp: Timestamp,

      /* ---- storage (firmas modulares) ---- */
      getStorage: function () { return app.storage; },
      ref: function (_storage, p) { return app.storage.ref(p); },
      uploadBytes: function (r, data, meta) { return r.put(data, meta); },
      getDownloadURL: function (r) { return r.getDownloadURL(); },
      deleteObject: function (r) { return r.delete(); },
      listAll: async function (r) {
        var files = await app.storage.list(r.fullPath);
        return { items: files.map(function (f) { return app.storage.ref(f.path); }) };
      },
    };
    return C;
  }

  global.BytgonBase = {
    version: '163',
    init: init,
    firebaseCompat: firebaseCompat,
    Timestamp: Timestamp,
    serverTimestamp: serverTimestamp,
    increment: increment,
    arrayUnion: arrayUnion,
    arrayRemove: arrayRemove,
    deleteField: deleteField,
  };
})(typeof window !== 'undefined' ? window : globalThis);
