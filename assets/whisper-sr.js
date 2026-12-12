/* assets/whisper-sr.js — v215 · Voz → texto con el motor del propio Bytgon
 * =====================================================================================================================
 * Implementa la MISMA interfaz que window.SpeechRecognition sobre MediaRecorder + /api/transcribe, para que el micrófono del panel
 * funcione donde el dictado del navegador no existe o no responde (Firefox, Bytgon Desktop, Chromium sin servicio de voz, redes que lo
 * bloquean). Desde la v215 /api/transcribe usa un solo servicio (Bytgon Router → keys propias → motor local).
 *
 * Novedades de la v215:
 *   · CORTA SOLO AL CALLAR: mide el nivel del micrófono y, tras ~1,3 s de silencio después de haber oído voz, cierra el trozo y lo
 *     pasa a texto. Si el panel sigue «escuchando», abre el siguiente. Si no se dice nada, no se envía nada (ni se gasta).
 *   · ERRORES CON SU NOMBRE (antes «faltan claves» llegaba al panel como «permiso denegado»):
 *       insecure-context · not-allowed · audio-capture · no-engine · no-credit · auth · busy · too-large · network
 *     y `message` con el texto que da el servidor.
 *   · Avisa mientras transcribe (onprocessing) y del nivel de entrada (onlevel), para el estado del botón y el Diagnóstico.
 *   · Ya no envía claves desde el navegador (desde la v190 no viven ahí).
 * ===================================================================================================================== */
(function () {
  'use strict';
  if (window.BytgonWhisperSR && window.BytgonWhisperSR.version === '215') return;

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { var s = String(fr.result || ''); resolve(s.slice(s.indexOf(',') + 1)); };
      fr.onerror = function () { reject(fr.error || new Error('read failed')); };
      fr.readAsDataURL(blob);
    });
  }
  async function getAuthToken() {
    try { if (window.BYTGON_LOCAL_SESSION && window.BYTGON_LOCAL_SESSION.token) return window.BYTGON_LOCAL_SESSION.token; } catch (e) {}
    try { if (window.firebase && window.firebase.auth) { var u = window.firebase.auth().currentUser; if (u) return await u.getIdToken(false); } } catch (e) {}
    try { return localStorage.getItem('cl_admin_id_token') || ''; } catch (e) { return ''; }
  }
  /* código del servidor → código que entiende el panel */
  function serverCode(j, status) {
    var c = (j && (j.code || j.legacy_code)) || '';
    if (c === 'no-engine' || c === 'no-keys') return 'no-engine';
    if (c === 'no-credit' || status === 402) return 'no-credit';
    if (c === 'auth') return 'auth';
    if (c === 'busy' || status === 503) return 'busy';
    if (c === 'too-large' || status === 413) return 'too-large';
    return 'network';
  }

  function BytgonWhisperSR() {
    this.lang = 'es-ES'; this.continuous = false; this.interimResults = true; this.maxAlternatives = 1;
    this.onresult = null; this.onerror = null; this.onend = null; this.onprocessing = null; this.onlevel = null; this.onspeechstart = null; this.onspeechend = null;
    this.autoStop = BytgonWhisperSR.autoStop !== false;      /* cortar solo al callar */
    this.silenceMs = BytgonWhisperSR.silenceMs || 1300;      /* silencio que cierra el trozo, una vez oída voz */
    this.maxMs = BytgonWhisperSR.maxMs || 60000;             /* trozo más largo */
    this.idleMs = BytgonWhisperSR.idleMs || 12000;           /* sin oír nada: se cierra sin enviar */
    this._rec = null; this._stream = null; this._chunks = []; this._stopping = false; this._started = false; this._spoke = false; this._ctx = null; this._timer = null; this._discard = false;
  }
  BytgonWhisperSR.version = '215';
  BytgonWhisperSR.available = function () { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.fetch); };
  BytgonWhisperSR.secure = function () { return window.isSecureContext !== false; };

  BytgonWhisperSR.prototype.start = function () {
    if (this._started) { throw new DOMException('recognition already started', 'InvalidStateError'); }
    this._started = true; this._stopping = false; this._spoke = false; this._discard = false;
    var self = this;
    if (!BytgonWhisperSR.secure() || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setTimeout(function () { self._emitError(BytgonWhisperSR.secure() ? 'audio-capture' : 'insecure-context', BytgonWhisperSR.secure() ? 'Este navegador no deja grabar audio.' : 'El micrófono solo funciona en páginas https.'); self._end(); }, 0);
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      if (self._stopping) { try { stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {} self._end(); return; }
      self._stream = stream;
      var opts = {};
      try {
        if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) opts = { mimeType: 'audio/webm;codecs=opus' };
        else if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm')) opts = { mimeType: 'audio/webm' };
        else if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/mp4')) opts = { mimeType: 'audio/mp4' };
      } catch (e) {}
      var rec;
      try { rec = new MediaRecorder(stream, opts); }
      catch (e) { try { rec = new MediaRecorder(stream); } catch (e2) { self._emitError('audio-capture', String(e2)); self._cleanup(); self._end(); return; } }
      self._rec = rec; self._chunks = [];
      rec.ondataavailable = function (ev) { if (ev.data && ev.data.size) self._chunks.push(ev.data); };
      rec.onstop = function () { self._finish(); };
      rec.onerror = function () { self._emitError('audio-capture'); };
      try { rec.start(250); } catch (e) { self._emitError('audio-capture', String(e)); self._cleanup(); self._end(); return; }
      self._watch(stream);
    }).catch(function (err) {
      var name = (err && err.name) || '';
      self._emitError(name === 'NotAllowedError' || name === 'SecurityError' ? 'not-allowed' : 'audio-capture', String(err && err.message || err));
      self._end();
    });
  };
  /* nivel del micrófono → detectar voz y silencio (no se envía nada a ningún sitio) */
  BytgonWhisperSR.prototype._watch = function (stream) {
    var self = this, AC = window.AudioContext || window.webkitAudioContext; var t0 = Date.now();
    if (!AC) { if (this.autoStop) this._timer = setTimeout(function () { self.stop(); }, Math.min(this.maxMs, 15000)); this._spoke = true; return; }
    try {
      var ctx = new AC(); this._ctx = ctx; var src = ctx.createMediaStreamSource(stream); var an = ctx.createAnalyser(); an.fftSize = 1024; src.connect(an);
      var buf = new Float32Array(an.fftSize), floor = 0.008, voiceMs = 0, quietSince = 0, last = Date.now();
      var tick = function () {
        if (!self._rec || self._stopping) return;
        var now = Date.now(), dt = now - last; last = now;
        an.getFloatTimeDomainData(buf); var sum = 0; for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i]; var rms = Math.sqrt(sum / buf.length);
        if (!self._spoke) floor = Math.min(0.03, floor * 0.95 + Math.min(rms, 0.03) * 0.05);          /* suelo de ruido, mientras no se habla */
        var thr = Math.max(0.014, floor * 2.6), voiced = rms > thr;
        try { if (self.onlevel) self.onlevel(Math.min(1, rms * 8), voiced); } catch (e) {}
        if (voiced) { voiceMs += dt; quietSince = 0; if (!self._spoke && voiceMs > 140) { self._spoke = true; try { if (self.onspeechstart) self.onspeechstart(); } catch (e) {} } }
        else { voiceMs = Math.max(0, voiceMs - dt / 2); if (!quietSince) quietSince = now; }
        if (self.autoStop) {
          if (self._spoke && quietSince && now - quietSince >= self.silenceMs) { try { if (self.onspeechend) self.onspeechend(); } catch (e) {} self.stop(); return; }
          if (!self._spoke && now - t0 >= self.idleMs) { self._discard = true; self.stop(); return; }
          if (now - t0 >= self.maxMs) { self.stop(); return; }
        }
        self._timer = setTimeout(tick, 60);
      };
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(function () {});
      this._timer = setTimeout(tick, 60);
    } catch (e) { this._spoke = true; if (this.autoStop) this._timer = setTimeout(function () { self.stop(); }, Math.min(this.maxMs, 15000)); }
  };
  BytgonWhisperSR.prototype.stop = function () {
    this._stopping = true; clearTimeout(this._timer);
    try { if (this._rec && this._rec.state !== 'inactive') this._rec.stop(); else if (this._started) { this._cleanup(); this._end(); } }
    catch (e) { this._cleanup(); this._end(); }
  };
  BytgonWhisperSR.prototype.abort = function () {
    this._stopping = true; this._discard = true; this._chunks = []; clearTimeout(this._timer);
    try { if (this._rec && this._rec.state !== 'inactive') this._rec.stop(); else { this._cleanup(); this._end(); } }
    catch (e) { this._cleanup(); this._end(); }
  };
  BytgonWhisperSR.prototype._cleanup = function () {
    clearTimeout(this._timer);
    try { if (this._stream) this._stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
    try { if (this._ctx && this._ctx.close) this._ctx.close(); } catch (e) {}
    this._stream = null; this._rec = null; this._ctx = null;
  };
  BytgonWhisperSR.prototype._finish = async function () {
    var mime = (this._rec && this._rec.mimeType) || 'audio/webm'; var chunks = this._chunks; this._chunks = [];
    var spoke = this._spoke, discard = this._discard; this._cleanup();
    var blob = new Blob(chunks, { type: mime });
    if (discard || !spoke || !blob.size || blob.size < 1200) { this._end(); return; }                 /* no se dijo nada: no se envía ni se gasta */
    if (blob.size > 24 * 1024 * 1024) { this._emitError('too-large', 'El audio es demasiado largo.'); this._end(); return; }
    try { if (this.onprocessing) this.onprocessing(true); } catch (e) {}
    try {
      var b64 = await blobToBase64(blob); var token = await getAuthToken();
      var r = await fetch('/api/transcribe', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: JSON.stringify({ audio_base64: b64, mime: blob.type || mime, lang: this.lang || '' }) });
      var j = await r.json().catch(function () { return {}; });
      if (r.ok && j && typeof j.text === 'string') {
        var txt = j.text.trim();
        if (txt && this.onresult) { var result = [{ transcript: txt + ' ', confidence: 0.95 }]; result.isFinal = true; result.length = 1; try { this.onresult({ resultIndex: 0, results: [result], engine: j.engine || '' }); } catch (e) { console.warn('[whisper-sr] onresult', e); } }
      } else {
        /* un servidor anterior a la v215 (instalado sin reiniciar) contesta «no-keys» con indicaciones antiguas: se usa el aviso al día del panel */
        var legacy = !!(j && j.code === 'no-keys');
        this._emitError(serverCode(j, r.status), legacy ? '' : ((j && j.error) || ('HTTP ' + r.status)));
        if (j && j.error) { try { console.warn('[whisper-sr]', j.error); } catch (e) {} }
      }
    } catch (e) { this._emitError('network', 'No se ha podido llegar al servidor de tu Bytgon.'); }
    try { if (this.onprocessing) this.onprocessing(false); } catch (e) {}
    this._end();
  };
  BytgonWhisperSR.prototype._emitError = function (code, message) { try { if (this.onerror) this.onerror({ error: code, message: message || '' }); } catch (e) {} };
  BytgonWhisperSR.prototype._end = function () { this._started = false; try { if (this.onend) this.onend(); } catch (e) {} };

  window.BytgonWhisperSR = BytgonWhisperSR;
})();
