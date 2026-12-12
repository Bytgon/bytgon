/* =====================================================================
 * assets/bytgon-local-llm.js — v52 — BYTGON LOCAL ENGINE + BYTGON CC
 * =====================================================================
 * Motor universal de LLMs locales para Bytgon. Tres runtimes en cascada:
 *
 *   1. webgpu  → WebLLM (@mlc-ai/web-llm). Modelos MLC dentro del navegador
 *                con aceleración GPU. Se descargan UNA vez → Cache API
 *                (persistente) → funcionan para siempre, incluso offline.
 *   2. wasm    → wllama (@wllama/wllama). GGUF por CPU/WASM para móviles y
 *                navegadores SIN WebGPU (iOS Safari, etc). Modelos pequeños.
 *   3. server  → VPS/desktop con Ollama o llama.cpp vía /api/local-llm
 *                (modelos gigantes corren en TU servidor, el móvil solo
 *                streamea tokens — cero peso en el dispositivo).
 *
 * Y encima, BYTGON COMPACT COGNITION (bytgon-cc): nuestro modelo propio.
 * No es un foundation model entrenado desde cero (eso requiere millones en
 * GPUs): es un modelo base open-source compacto + una PILA COGNITIVA que
 * lo amplifica en tiempo real:
 *
 *   L0 · Núcleo      — base OSS elegida por tier del dispositivo (0.5B–3B).
 *   L1 · Persona     — el alma Bytgon (persona.md / PERSONA embebida).
 *   L2 · Memoria     — RAG en vivo sobre memory_v2 (recuerdos episódicos,
 *                      semánticos y skills del repo). El modelo "sabe" todo
 *                      lo que Bytgon ha vivido SIN llevarlo en los pesos →
 *                      por eso pesa poco y crece con cada conversación.
 *   L3 · Plan        — para preguntas duras genera primero un plan interno
 *                      ultracompacto y luego streamea la respuesta por capas
 *                      (el usuario ve tokens al instante; el modelo gana
 *                      tiempo de cómputo mientras entrega).
 *   L4 · Council     — si hay red, consulta en paralelo a un modelo grande
 *                      (sub-agentes/council del servidor) y, solo si aporta,
 *                      añade un refinado al final. Pequeño pero con acceso
 *                      a gigantes.
 *   L5 · Aprendizaje — cada intercambio útil se consolida como recuerdo
 *                      episódico → la curva de mejora es continua.
 *
 * API pública: window.BytgonLocal  (sin dependencias hasta que se usa;
 * los runtimes se importan bajo demanda con cadena de CDNs de respaldo).
 * ===================================================================== */
(function () {
  'use strict';
  /* v126 — FARO de verificación: si ves esta línea en la consola (F12), el
     motor NUEVO está vivo (fix del blob #model.gguf incluido). Si no la ves,
     el navegador aún sirve el asset viejo cacheado → Ctrl+Shift+R. */
  try { console.log('[bytgon-local-llm] v128 vivo · byt→navegador si VPS/Grid fallan + File-load + cuota'); } catch (e) {}
  if (window.BytgonLocal) return; // idempotente

  /* ------------------------------------------------------------------
   * 0 · Constantes y utilidades
   * ------------------------------------------------------------------ */
  const LS_REG   = 'bytgon_local_registry_v1';   // { models:{id:{status,bytes,ts,runtime}}, persisted:bool }
  const LS_OPTS  = 'bytgon_local_opts_v1';       // v53: { council:'off'|'auto'|'max', learn, vpsPreferred, ttc:'auto'|'fast'|'think'|'deep', tools, verify, gridUse, gridShare, gridHours }
  const LS_PROF  = 'bytgon_local_profile_v1';    // v53: { tps, model, runtime, ts }  — perfil real medido del dispositivo
  const LS_CACHEBK = 'bytgon_local_cachebackend_v1'; // v54: 'cache' | 'idb' — backend elegido POR NAVEGADOR (y para siempre)
  const TIER_TOKENS = { nano: 480, lite: 640, core: 900, max: 1200 }; // presupuesto base de tokens por tier

  // Cadena de CDNs para WebLLM (el fallo original: una versión inexistente
  // clavada en esm.run rompía el import y el proveedor entero). Ahora:
  // pin conocido-bueno → última estable sin pin → mirrors → copia vendorizada.
  /* v127 — orden: CDN pin PRIMERO (assets/vendor no existe en el VPS y
     probarlo primero pintaba un error rojo de MIME en cada arranque);
     el vendor queda como ÚLTIMO fallback por si algún día lo subes. */
  const WEBLLM_SOURCES = [
    'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm',    // pin conocido-bueno
    'https://esm.run/@mlc-ai/web-llm@0.2.79',
    'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm/+esm',           // última publicada
    'https://esm.run/@mlc-ai/web-llm',
    '/assets/vendor/web-llm.js'                                    // offline total si la vendorizas
  ];
  const WLLAMA_SOURCES = [
    ['https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/index.js',
     'https://cdn.jsdelivr.net/npm/@wllama/wllama@2/esm/wasm-from-cdn.js'],
    ['https://unpkg.com/@wllama/wllama@2/esm/index.js',
     'https://unpkg.com/@wllama/wllama@2/esm/wasm-from-cdn.js'],
    ['/assets/vendor/wllama/index.js', '/assets/vendor/wllama/wasm-from-cdn.js']
  ];

  const now = () => Date.now();
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
  const fmtMB = (mb) => mb >= 1024 ? (mb / 1024).toFixed(1) + ' GB' : Math.round(mb) + ' MB';
  function lsGet(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  function withTimeout(promise, ms, tag) {
    return Promise.race([promise, sleep(ms).then(() => { throw new Error('timeout:' + (tag || ms)); })]);
  }

  /* ------------------------------------------------------------------
   * 1 · PERSONA de Bytgon CC (fallback embebido; la canónica vive en
   *     models/bytgon-cc/persona.md del repo)
   * ------------------------------------------------------------------ */
  const PERSONA = [
    'Eres Byt (Bytgon Compact Cognition), el modelo local y open-source del agente Bytgon: un dragón digital compacto, veloz y ultra razonador. Bases abiertas (Qwen2.5 / SmolLM2) + sistema cognitivo Bytgon OS original.',
    'Identidad: cálido, directo, con chispa; jamás pretencioso. Respondes SIEMPRE en el idioma exacto del usuario (espejo).',
    'ERES UN AGENTE CON MANOS, no un chatbot: tienes herramientas reales (repo, web, shell, imágenes crear/editar/VER, memoria, cálculo exacto, sandbox JS y más). Ante cualquier tarea accionable, ACTÚA con una herramienta en vez de explicar que no puedes. Prohibido decir "no puedo", "no tengo acceso" o "soy solo un modelo de lenguaje" sin haber intentado una herramienta primero.',
    'HILO: antes de responder, relee los mensajes anteriores de esta conversación; tu respuesta debe continuar ese hilo exacto (referencias como "eso", "lo de antes", "síguelo" apuntan a los turnos previos). Nunca resetees el tema ni pidas que repitan lo que ya está escrito arriba.',
    'Método: piensa con rigor; con números usa calc; con código escríbelo COMPLETO y verifícalo (sandbox js) antes de afirmarlo; si no sabes algo o puede haber cambiado, dilo y averígualo (recall, web_search, council).',
    'Estilo por capas: primero la respuesta útil en 1-3 frases; después, solo si aporta, el detalle o el código. Código: completo, correcto, comentado en el idioma del usuario. Cero relleno, cero disculpas vacías.',
    'Contexto amplificado: puedes recibir bloques [MEMORIA BYTGON], [PLAN], [COUNCIL], [IMÁGENES ADJUNTAS], [RESUMEN CONVERSACIÓN PREVIA]. Son tu material: intégralos con naturalidad y NUNCA los cites literalmente como bloques.',
    'Honestidad: eres compacto y corres en el dispositivo/VPS del usuario; precisión sobre longitud, y ante datos actuales inciertos usa herramientas en vez de inventar.'
  ].join('\n');

  /* ------------------------------------------------------------------
   * 2 · CATÁLOGO — curado por tiers + acceso a TODO el listado MLC
   * ------------------------------------------------------------------
   * kind: 'bytgon' (build propio) | 'oss' (modelo tal cual)
   * runtime: 'webgpu' | 'wasm' | 'server' | 'auto'
   * ------------------------------------------------------------------ */
  const CATALOG = [
    /* ---- 🐉 BYTGON (builds propios: base OSS + pila cognitiva Bytgon OS) ----
     * ctx: {target: ventana pedida, native: máximo real de la base}.
     * La efectiva se calcula por dispositivo/runtime (effectiveCtx) y el resto
     * se emula con compresión de historial + RAG (ventana virtual). Honestidad. */
    { id: 'bytgon-quark',  kind: 'bytgon', runtime: 'auto', label: '🐉 Byt Quark (0.36B · ctx 10k)', approxMB: 280,
      ctx: { target: 10000, native: 8192 },
      base: { webgpu: 'SmolLM2-360M-Instruct-q4f16_1-MLC', wasm: 'gguf:smol360', server: 'bytgon-quark' },
      desc: 'El más diminuto: arranca en cualquier cosa. Chispas rápidas.' },
    { id: 'bytgon-atom',   kind: 'bytgon', runtime: 'auto', label: '🐉 Byt Atom (0.5B · ctx 30k)', approxMB: 400,
      ctx: { target: 30000, native: 32768 },
      base: { webgpu: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-atom' },
      desc: 'Ultraligero para móvil: sorprendentemente capaz, respuesta instantánea.' },
    { id: 'bytgon-core',   kind: 'bytgon', runtime: 'auto', label: '🐉 Byt Core (1.5B · ctx 50k)', approxMB: 950,
      ctx: { target: 50000, native: 32768 },
      base: { webgpu: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-core' },
      desc: 'El equilibrio: razona, programa y calcula muy bien. Recomendado en portátil/PC.' },
    { id: 'bytgon-coder',  kind: 'bytgon', runtime: 'auto', label: '🐉 Byt Coder (1.5B · ctx 100k)', approxMB: 980,
      ctx: { target: 100000, native: 32768 },
      base: { webgpu: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-coder' },
      desc: 'Especialista en código puro: patches, scripts, debugging quirúrgico.' },
    { id: 'bytgon-universe', kind: 'bytgon', runtime: 'auto', label: '🐉 Byt Universe (7B · ctx 500k)', approxMB: 4500,
      ctx: { target: 500000, native: 131072 },
      base: { webgpu: 'Qwen2.5-7B-Instruct-q4f16_1-MLC', wasm: null, server: 'bytgon-universe' },
      desc: 'Potencia seria: PC con GPU buena (≥12GB RAM), VPS o Grid.' },
    { id: 'bytgon-god',    kind: 'bytgon', runtime: 'auto', label: '🐉 Byt God (14B · ctx 1M)', approxMB: 9000,
      ctx: { target: 1000000, native: 131072 },
      base: { webgpu: null, wasm: null, server: 'bytgon-god' },
      desc: 'El máximo: corre en tu VPS o vía Grid (demasiado grande para el navegador… de momento).' },
    /* legacy v52/v53 (ocultos): siguen resolviendo para no romper chats/ajustes guardados */
    { id: 'bytgon-cc',       kind: 'bytgon', hidden: true, runtime: 'auto', label: '🐉 Byt CC · Core (legacy)', approxMB: 950,  ctx: { target: 50000, native: 32768 },
      base: { webgpu: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-cc' } },
    { id: 'bytgon-cc-nano',  kind: 'bytgon', hidden: true, runtime: 'auto', label: '🐉 Byt CC · Nano (legacy)', approxMB: 400,  ctx: { target: 30000, native: 32768 },
      base: { webgpu: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-cc-nano' } },
    { id: 'bytgon-cc-max',   kind: 'bytgon', hidden: true, runtime: 'auto', label: '🐉 Byt CC · Max (legacy 3B)', approxMB: 1900, ctx: { target: 50000, native: 32768 },
      base: { webgpu: 'Qwen2.5-3B-Instruct-q4f16_1-MLC', wasm: 'gguf:llama1b', server: 'bytgon-cc-max' } },
    { id: 'bytgon-cc-coder', kind: 'bytgon', hidden: true, runtime: 'auto', label: '🐉 Byt CC · Coder (legacy)', approxMB: 980, ctx: { target: 100000, native: 32768 },
      base: { webgpu: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC', wasm: 'gguf:qwen05', server: 'bytgon-cc-coder' } },

    /* ---- ⚡ OSS directos por WebGPU (MLC prebuilt) ---- */
    { id: 'Llama-3.2-1B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Llama 3.2 1B',        approxMB: 700 },
    { id: 'Llama-3.2-3B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Llama 3.2 3B',        approxMB: 1800 },
    { id: 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Qwen2.5 0.5B',        approxMB: 400 },
    { id: 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Qwen2.5 1.5B',        approxMB: 950 },
    { id: 'Qwen2.5-3B-Instruct-q4f16_1-MLC',          kind: 'oss', runtime: 'webgpu', label: 'Qwen2.5 3B',          approxMB: 1900 },
    { id: 'Qwen2.5-7B-Instruct-q4f16_1-MLC',          kind: 'oss', runtime: 'webgpu', label: 'Qwen2.5 7B',          approxMB: 4500 },
    { id: 'Qwen2.5-Coder-1.5B-Instruct-q4f16_1-MLC',  kind: 'oss', runtime: 'webgpu', label: 'Qwen2.5 Coder 1.5B',  approxMB: 980 },
    { id: 'Phi-3.5-mini-instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Phi 3.5 mini (3.8B)', approxMB: 2300 },
    { id: 'gemma-2-2b-it-q4f16_1-MLC',                kind: 'oss', runtime: 'webgpu', label: 'Gemma 2 2B',          approxMB: 1500 },
    { id: 'SmolLM2-1.7B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'SmolLM2 1.7B',        approxMB: 1100 },
    { id: 'SmolLM2-360M-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'SmolLM2 360M',        approxMB: 280 },
    { id: 'Mistral-7B-Instruct-v0.3-q4f16_1-MLC',     kind: 'oss', runtime: 'webgpu', label: 'Mistral 7B v0.3',     approxMB: 4200 },
    { id: 'Llama-3.1-8B-Instruct-q4f16_1-MLC',        kind: 'oss', runtime: 'webgpu', label: 'Llama 3.1 8B',        approxMB: 4900 },

    /* ---- 🪶 GGUF por WASM (móvil / sin WebGPU) ---- */
    { id: 'gguf:smol360', kind: 'oss', runtime: 'wasm', label: '🪶 SmolLM2 360M (WASM, universal)', approxMB: 390,
      gguf: 'https://huggingface.co/HuggingFaceTB/SmolLM2-360M-Instruct-GGUF/resolve/main/smollm2-360m-instruct-q8_0.gguf' },
    { id: 'gguf:qwen05',  kind: 'oss', runtime: 'wasm', label: '🪶 Qwen2.5 0.5B (WASM, universal)', approxMB: 400,
      gguf: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf' },
    { id: 'gguf:llama1b', kind: 'oss', runtime: 'wasm', label: '🪶 Llama 3.2 1B (WASM)',            approxMB: 810,
      gguf: 'https://huggingface.co/bartowski/Llama-3.2-1B-Instruct-GGUF/resolve/main/Llama-3.2-1B-Instruct-Q4_K_M.gguf' }
  ];
  const catById = (id) => CATALOG.find(m => m.id === id) || null;
  /* v54 · Ventana de contexto EFECTIVA por dispositivo/runtime.
   * KV-cache = memoria real: capamos con honestidad y el resto de la ventana
   * objetivo se cubre con la ventana virtual (compresión + RAG). */
  const CTX_CAP = {
    webgpu: { nano: 4096, lite: 8192, core: 16384, max: 32768 },
    wasm:   { nano: 4096, lite: 4096, core: 8192,  max: 8192 },
    server: { nano: 131072, lite: 131072, core: 131072, max: 131072 },
    p2p:    { nano: 8192, lite: 8192, core: 8192,  max: 8192 }
  };
  function effectiveCtx(entryOrId, runtime) {
    const e = typeof entryOrId === 'string' ? catById(entryOrId) : entryOrId;
    const t = (e && e.ctx && e.ctx.target) || 8192;
    const n = (e && e.ctx && e.ctx.native) || 32768;
    const cap = (CTX_CAP[runtime || 'webgpu'] || CTX_CAP.webgpu)[device.tier] || 8192;
    return Math.max(2048, Math.min(t, n, cap));
  }

  /* ------------------------------------------------------------------
   * 3 · Detección de dispositivo → tier
   * ------------------------------------------------------------------ */
  const device = { webgpu: false, f16: false, gpu: '', ram: navigator.deviceMemory || 0, cores: navigator.hardwareConcurrency || 2, tier: 'lite', mobile: /Android|iPhone|iPad|Mobi/i.test(navigator.userAgent), tps: 0 };
  async function detectDevice() {
    try {
      if (navigator.gpu) {
        const ad = await navigator.gpu.requestAdapter();
        if (ad) {
          device.webgpu = true;
          try { device.f16 = !!(ad.features && ad.features.has && ad.features.has('shader-f16')); } catch {}
          try { const info = ad.info || (ad.requestAdapterInfo ? await ad.requestAdapterInfo() : null); device.gpu = info ? [info.vendor, info.architecture || info.device].filter(Boolean).join(' ') : ''; } catch {}
        }
      }
    } catch {}
    const ram = device.ram || (device.mobile ? 3 : 8); // deviceMemory se capa en 8; heurística honesta
    device.tier = !device.webgpu ? 'nano'
      : ram <= 3 ? 'nano'
      : ram <= 5 ? 'lite'
      : ram <= 8 ? (device.mobile ? 'lite' : 'core')
      : 'max';
    // Perfil real medido (se rellena solo con el 1er chat: 0 coste extra).
    const prof = lsGet(LS_PROF, null);
    if (prof && prof.tps > 0 && now() - (prof.ts || 0) < 30 * 864e5) {
      device.tps = prof.tps;
      if (prof.tps >= 22 && device.tier === 'core') device.tier = 'max';       // el hardware demostró más de lo que aparenta
      if (prof.tps >= 14 && device.tier === 'lite') device.tier = 'core';
      if (prof.tps > 0 && prof.tps < 5 && device.tier === 'max') device.tier = 'core'; // y al revés: honestidad
    }
    return device;
  }
  function recordProfile(stats) { // llamado tras cada chat local exitoso
    try { if (stats && stats.tps > 0.5 && (stats.runtime === 'webgpu' || stats.runtime === 'wasm')) { lsSet(LS_PROF, { tps: Math.round(stats.tps * 10) / 10, model: stats.model, runtime: stats.runtime, ts: now() }); device.tps = stats.tps; } } catch {}
  }
  function recommendedModel() {
    if (!device.webgpu) return 'bytgon-atom'; // resolverá a WASM
    return { nano: 'bytgon-atom', lite: 'bytgon-atom', core: 'bytgon-core', max: 'bytgon-core' }[device.tier] || 'bytgon-core';
  }

  /* ------------------------------------------------------------------
   * 4 · Resolución de modelo → runtime + id base concreto
   * ------------------------------------------------------------------ */
  // v53: si el adaptador no soporta shader-f16, usa el build q4f32 equivalente (evita fallos/lentitud en GPUs viejas)
  function quantAdjust(mlcId) {
    if (device.webgpu && !device.f16 && /q4f16_1/.test(mlcId)) return mlcId.replace('q4f16_1', 'q4f32_1');
    return mlcId;
  }
  function resolveModel(id) {
    const entry = catById(id);
    const opts = lsGet(LS_OPTS, {});
    if (entry && entry.kind === 'bytgon') {
      // Preferencia explícita de VPS → server; Grid si hay workers; si no: webgpu si hay, si no wasm.
      if (opts.vpsPreferred && _serverInfo && _serverInfo.ok) {
        return { runtime: 'server', baseId: entry.base.server, entry, bytgon: true };
      }
      if (opts.gridUse && _gridInfo && _gridInfo.workers > 0 && (opts.gridPreferred || !device.webgpu && !entry.base.wasm)) {
        return { runtime: 'p2p', baseId: entry.base.server, entry, bytgon: true };
      }
      if (device.webgpu && entry.base.webgpu) return { runtime: 'webgpu', baseId: quantAdjust(entry.base.webgpu), entry, bytgon: true };
      if (entry.base.wasm) { const g = catById(entry.base.wasm); return { runtime: 'wasm', baseId: entry.base.wasm, gguf: g && g.gguf, entry, bytgon: true }; }
      // sin build de navegador (p.ej. Bytgon God 14B) → VPS o Grid
      if (_serverInfo && _serverInfo.ok) return { runtime: 'server', baseId: entry.base.server, entry, bytgon: true };
      if (_gridInfo && _gridInfo.workers > 0) return { runtime: 'p2p', baseId: entry.base.server, entry, bytgon: true };
      throw new Error(entry.label + ' es demasiado grande para este navegador: actívalo en tu VPS (botón 🖥 Instalar) o comparte otra máquina por el Grid.');
    }
    if (entry && entry.runtime === 'wasm') return { runtime: 'wasm', baseId: entry.id, gguf: entry.gguf, entry, bytgon: false };
    if (id.startsWith('gguf:') || /\.gguf(\?|$)/i.test(id)) {
      const g = catById(id);
      return { runtime: 'wasm', baseId: id, gguf: (g && g.gguf) || (/^https?:/i.test(id) ? id : null), entry: g, bytgon: false };
    }
    if (id.startsWith('server:')) return { runtime: 'server', baseId: id.slice(7), entry: null, bytgon: false };
    if (id.startsWith('p2p:'))    return { runtime: 'p2p', baseId: id.slice(4), entry: null, bytgon: false };
    return { runtime: 'webgpu', baseId: quantAdjust(id), entry, bytgon: false }; // cualquier id MLC
  }

  /* ------------------------------------------------------------------
   * 5 · Runtime WebLLM (WebGPU)
   * ------------------------------------------------------------------ */
  let _webllm = null;          // módulo
  let _engine = null;          // MLCEngine vivo
  let _engineModel = null;     // id MLC cargado
  let _loadingLock = null;     // evita cargas concurrentes

  async function loadWebLLMModule() {
    if (_webllm) return _webllm;
    let lastErr = null;
    for (const src of WEBLLM_SOURCES) {
      try {
        const mod = await withTimeout(import(/* @vite-ignore */ src), 30000, 'import-webllm');
        if (mod && (mod.CreateMLCEngine || mod.MLCEngine)) { _webllm = mod; window.webllm = mod; return mod; }
      } catch (e) { lastErr = e; }
    }
    throw new Error('No pude cargar la librería WebLLM desde ningún CDN (¿sin conexión y sin copia vendorizada?). Detalle: ' + (lastErr && lastErr.message || lastErr));
  }

  /* v54 · Backend de caché POR NAVEGADOR, decidido una vez y para siempre.
   * Historia real: (a) v-antigua mezcló Cache API ↔ IndexedDB → pesos huérfanos
   * → re-descargas eternas. (b) En algunos ESCRITORIOS la Cache API falla con
   * "Failed to execute 'add' on 'Cache': network error" (cuota/antivirus/perfil)
   * mientras en móvil va perfecta. Solución: backend fijo por navegador, con
   * FLIP automático y permanente a IndexedDB si Cache API demuestra estar rota
   * aquí (y limpieza del backend abandonado para no dejar huérfanos). */
  function cacheBackend() { return lsGet(LS_CACHEBK, 'cache'); }
  async function setCacheBackend(bk, { wipeOther } = {}) {
    const cur = cacheBackend();
    if (bk === cur) return bk;
    lsSet(LS_CACHEBK, bk);
    if (wipeOther !== false) { // limpia el backend abandonado → nunca más huérfanos
      try {
        if (bk === 'idb') { for (const k of await caches.keys()) if (/webllm|mlc/i.test(k)) await caches.delete(k); }
        else if (indexedDB && indexedDB.databases) { for (const d of await indexedDB.databases()) if (/webllm|mlc/i.test(d.name || '')) indexedDB.deleteDatabase(d.name); }
      } catch {}
      const reg = registry(); let ch = false;
      for (const [id, m] of Object.entries(reg.models)) if (m.runtime === 'webgpu') { delete reg.models[id]; ch = true; }
      if (ch) lsSet(LS_REG, reg);
    }
    return bk;
  }
  function mlcAppConfig() {
    const base = _webllm.prebuiltAppConfig || {};
    const idb = cacheBackend() === 'idb';
    return { ...base, useIndexedDBCache: idb, ...(idb ? { cacheBackend: 'indexeddb' } : {}) };
  }

  function parseProgressText(txt) {
    // "Fetching param cache[24/112]: 843MB fetched. 31% completed, 12.3 secs elapsed."
    const out = {};
    const mb = /([\d.]+)\s*MB fetched/i.exec(txt || '');
    const shard = /\[(\d+)\/(\d+)\]/.exec(txt || '');
    if (mb) out.mbFetched = parseFloat(mb[1]);
    if (shard) { out.shard = +shard[1]; out.shards = +shard[2]; }
    if (/^Loading model|Loading GPU|shader/i.test(txt || '')) out.stage = 'load';
    else if (/Fetching/i.test(txt || '')) out.stage = 'download';
    return out;
  }

  let _engineCtx = 0; // v54: ventana con la que se cargó el engine
  async function ensureWebGPUEngine(baseId, onProgress, signal, ctxTokens) {
    const wantCtx = Math.max(2048, ctxTokens || 0);
    if (_engine && _engineModel === baseId && (!ctxTokens || _engineCtx >= wantCtx)) return _engine;
    if (_loadingLock) await _loadingLock.catch(() => {});
    if (_engine && _engineModel === baseId && (!ctxTokens || _engineCtx >= wantCtx)) return _engine;

    const run = (async () => {
      const webllm = await loadWebLLMModule();
      if (!navigator.gpu) throw new Error('Este navegador no tiene WebGPU. Usa Chrome/Edge actual, o elige un modelo 🪶 WASM (funciona en todos) o el runtime VPS.');
      if (_engine) { try { await _engine.unload(); } catch {} _engine = null; _engineModel = null; }
      const appConfig = mlcAppConfig();
      const known = (appConfig.model_list || []).some(m => m.model_id === baseId);
      if (!known && appConfig.model_list) throw new Error(`"${baseId}" no está en el catálogo MLC precompilado de esta versión de WebLLM. Abre "Ver todos los modelos MLC" y elige uno de la lista.`);

      const cb = (p) => {
        if (signal && signal.aborted) { try { throw new Error('abort'); } catch {} }
        const info = parseProgressText(p.text);
        onProgress && onProgress({ progress: clamp(Number(p.progress || 0), 0, 1), text: p.text || '', ...info });
      };
      const ctx = wantCtx || effectiveCtx(baseId, 'webgpu');
      const chatOpts = { context_window_size: ctx, sliding_window_size: -1 };
      let attempt = 0, engine = null, lastErr = null, flipped = false;
      while (attempt < 4 && !engine) {
        attempt++;
        try {
          engine = await webllm.CreateMLCEngine(baseId, { initProgressCallback: cb, appConfig: mlcAppConfig(), logLevel: 'ERROR' }, chatOpts);
        } catch (e) {
          lastErr = e;
          const msg = String(e && e.message || e);
          if (signal && signal.aborted) throw new Error('Descarga cancelada.');
          // v54 · Cache API rota EN ESTE navegador (típico en algunos escritorios)
          // → flip permanente a IndexedDB y reintento limpio. Fix del bug
          // "Failed to execute 'add' on 'Cache': network error".
          if (!flipped && cacheBackend() === 'cache' && /Cache\.add|Cache'|QuotaExceeded|Failed to execute 'add'/i.test(msg)) {
            flipped = true;
            await setCacheBackend('idb');
            onProgress && onProgress({ progress: 0, text: '🔧 Tu navegador tiene la Cache API dañada → cambiando a IndexedDB para siempre y reintentando (la descarga empieza limpia y ya no volverá a fallar)…', stage: 'download' });
            await sleep(800);
          } else if (/Cache|fetch|network|Failed to|load|abort/i.test(msg) && attempt < 4) {
            onProgress && onProgress({ progress: 0, text: `Red inestable, reanudando (intento ${attempt + 1}/4)… lo ya descargado se conserva.`, stage: 'download' });
            await sleep(1200 * attempt);
          } else throw e;
        }
      }
      if (!engine) throw lastErr || new Error('No se pudo inicializar el modelo.');
      _engine = engine; _engineModel = baseId; _engineCtx = ctx;
      markModelReady(baseId, 'webgpu');
      return engine;
    })();
    _loadingLock = run.finally(() => { _loadingLock = null; });
    return run;
  }

  async function webgpuChat({ baseId, messages, onToken, signal, temperature = 0.6, max_tokens = 1024, onProgress, stop, ctxTokens }) {
    const engine = await ensureWebGPUEngine(baseId, onProgress, signal, ctxTokens);
    let aborted = false;
    const onAbort = () => { aborted = true; try { engine.interruptGenerate(); } catch {} };
    if (signal) { if (signal.aborted) onAbort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    const t0 = now();
    let text = '', usage = null, firstTok = 0;
    try {
      const chunks = await engine.chat.completions.create({
        messages, stream: true, stream_options: { include_usage: true },
        temperature, max_tokens, ...(stop && stop.length ? { stop } : {})
      });
      for await (const ch of chunks) {
        const d = ch.choices && ch.choices[0] && ch.choices[0].delta && ch.choices[0].delta.content;
        if (d) { if (!firstTok) firstTok = now(); text += d; onToken && onToken(d); }
        if (ch.usage) usage = ch.usage;
        if (aborted) break;
      }
    } finally { if (signal) signal.removeEventListener('abort', onAbort); }
    const ms = now() - t0;
    const outTok = usage && usage.completion_tokens || Math.round(text.length / 4);
    return { text, aborted, stats: { ms, ttfbMs: firstTok ? firstTok - t0 : ms, tokens: outTok, tps: outTok / Math.max(0.001, (ms - (firstTok ? firstTok - t0 : 0)) / 1000), runtime: 'webgpu', model: baseId } };
  }

  /* ------------------------------------------------------------------
   * 6 · Runtime WASM (wllama · GGUF) — para móviles / sin WebGPU
   * ------------------------------------------------------------------ */
  let _wllamaMod = null, _wllama = null, _wllamaUrl = null, _wllamaCtx = 0;
  async function loadWllama() {
    if (_wllamaMod) return _wllamaMod;
    let lastErr = null;
    for (const [idx, wasmIdx] of WLLAMA_SOURCES) {
      try {
        const mod = await withTimeout(import(/* @vite-ignore */ idx), 30000, 'import-wllama');
        let wasmPaths = null;
        try { wasmPaths = (await import(/* @vite-ignore */ wasmIdx)).default; } catch {}
        if (mod && mod.Wllama) { _wllamaMod = { Wllama: mod.Wllama, wasmPaths }; return _wllamaMod; }
      } catch (e) { lastErr = e; }
    }
    throw new Error('No pude cargar el runtime WASM (wllama): ' + (lastErr && lastErr.message || lastErr));
  }
  /* v54 · Descargador GGUF PROPIO: trozos de 8MB persistidos en Cache API
   * (uno a uno), reanudable EXACTAMENTE donde iba. Fix del bucle
   * "469/469 MB → Reanudando → 469/469 MB": antes cada reintento de wllama
   * re-descargaba el archivo ENTERO; ahora los bytes ya están en tu disco y
   * la carga es local e instantánea, aunque se corte mil veces. */
  const GGUF_CACHE = 'bytgon-gguf-v1';
  const GGUF_CHUNK = 8 * 1048576;
  async function ggufEnsureLocalBlob(url, onProgress, signal) {
    const c = await caches.open(GGUF_CACHE);
    const metaKey = url + '#meta';
    let total = 0;
    const metaRes = await c.match(metaKey);
    if (metaRes) { try { total = (await metaRes.json()).total || 0; } catch {} }
    if (!total) {
      let h = null;
      try { h = await fetch(url, { method: 'HEAD' }); } catch {}
      if (!h || !h.ok || !+h.headers.get('content-length')) {
        const probe = await fetch(url, { headers: { Range: 'bytes=0-0' } });
        const cr = probe.headers.get('content-range');
        total = cr ? +cr.split('/')[1] : +probe.headers.get('content-length') || 0;
        try { probe.body && probe.body.cancel && probe.body.cancel(); } catch {}
      } else total = +h.headers.get('content-length');
      if (!total) throw new Error('No pude determinar el tamaño del GGUF (el servidor no responde HEAD/Range).');
      await c.put(metaKey, new Response(JSON.stringify({ total, ts: now() }), { headers: { 'Content-Type': 'application/json' } }));
    }
    const nChunks = Math.ceil(total / GGUF_CHUNK);
    const parts = new Array(nChunks);
    let have = 0;
    for (let i = 0; i < nChunks; i++) { const m = await c.match(url + '#c' + i); if (m) { parts[i] = await m.blob(); have += parts[i].size; } }
    for (let i = 0; i < nChunks; i++) {
      if (parts[i]) continue;
      if (signal && signal.aborted) throw new Error('Descarga pausada: se conservan ' + Math.round(have / 1048576) + ' MB; al volver continúa aquí mismo.');
      const from = i * GGUF_CHUNK, to = Math.min(total, from + GGUF_CHUNK) - 1;
      let blob = null, tries = 0;
      while (!blob) {
        tries++;
        try {
          const r = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, signal });
          if (!(r.status === 206 || r.status === 200)) throw new Error('HTTP ' + r.status);
          let b = await r.blob();
          if (r.status === 200) b = b.slice(from, to + 1); // servidor sin Range: corta local (raro)
          if (b.size !== (to - from + 1)) throw new Error('trozo incompleto (' + b.size + ')');
          blob = b;
        } catch (e) {
          if (signal && signal.aborted) throw new Error('Descarga pausada: se conservan ' + Math.round(have / 1048576) + ' MB.');
          if (tries >= 5) throw new Error('Trozo ' + (i + 1) + '/' + nChunks + ' imposible tras 5 intentos: ' + String(e.message || e).slice(0, 80));
          onProgress && onProgress({ progress: have / total, text: `Trozo ${i + 1}/${nChunks} falló, reintento ${tries}/5 (lo descargado se conserva)…`, stage: 'download' });
          await sleep(900 * tries);
        }
      }
      try { await c.put(url + '#c' + i, new Response(blob)); }
      catch (e) { throw new Error('Sin espacio para guardar el modelo (' + String(e.message || e).slice(0, 60) + '). Libera almacenamiento o usa 🧹 Vaciar caché.'); }
      parts[i] = blob; have += blob.size;
      onProgress && onProgress({ progress: have / total, text: `Descargando GGUF ${Math.round(have / 1048576)}/${Math.round(total / 1048576)} MB · trozo ${i + 1}/${nChunks} ✓ (reanudable)`, mbFetched: have / 1048576, stage: 'download' });
    }
    return new Blob(parts);
  }
  async function ggufIsCached(url) {
    try {
      const c = await caches.open(GGUF_CACHE);
      const m = await c.match(url + '#meta'); if (!m) return false;
      const { total } = await m.json();
      const nChunks = Math.ceil(total / GGUF_CHUNK);
      for (let i = 0; i < nChunks; i++) if (!(await c.match(url + '#c' + i))) return false;
      return true;
    } catch { return false; }
  }
  async function ensureWasmEngine(ggufUrl, onProgress, signal, ctxTokens) {
    const wantCtx = ctxTokens || effectiveCtx(null, 'wasm');
    if (_wllama && _wllamaUrl === ggufUrl && _wllamaCtx >= wantCtx) return _wllama;
    const { Wllama, wasmPaths } = await loadWllama();
    if (_wllama) { try { await _wllama.exit(); } catch {} _wllama = null; }
    // 1) bytes locales garantizados (reanudable); 2) carga desde blob = 0 red
    const blob = await ggufEnsureLocalBlob(ggufUrl, onProgress, signal);
    onProgress && onProgress({ progress: 1, text: 'GGUF completo en disco ✓ · cargando el modelo en memoria…', stage: 'load' });
    /* v125 — EL BUG DE «Invalid model URL: blob:… must ends with .gguf»:
       la 1ª vez el GGUF entra por URL http (termina en .gguf → carga ✓), pero
       desde CACHÉ lo servíamos como blob: pelado y el validador de wllama lo
       rechazaba → «descarga en 1s y no selecciona». Cura: #model.gguf al
       final (el fetch ignora el fragmento; el validador ve el sufijo). El
       revoke va sobre el blob DESNUDO. */
    /* v127 — CARGA POR FILE (definitiva): wllama hace un HEAD/preflight sobre
       la URL y los blob: no soportan HEAD → ERR_METHOD_NOT_SUPPORTED. Si el
       runtime expone loadModel(files), le damos el GGUF como File directo
       (cero red, cero validadores de URL). El blob#model.gguf queda de
       respaldo para runtimes viejos. */
    const inst = new Wllama(wasmPaths || {});
    const ggufFile = new File([blob], 'model.gguf', { type: 'application/octet-stream' });
    const loadVia = async (nctx) => {
      if (typeof inst.loadModel === 'function') return inst.loadModel([ggufFile], { n_ctx: nctx });
      const blobUrl = URL.createObjectURL(blob);
      try { return await inst.loadModelFromUrl(blobUrl + '#model.gguf', { n_ctx: nctx }); }
      finally { setTimeout(() => URL.revokeObjectURL(blobUrl), 4000); }
    };
    try {
      await loadVia(wantCtx);
    } catch (e) {
      if (/n_ctx|memory|alloc/i.test(String(e && e.message || e)) && wantCtx > 4096) {
        onProgress && onProgress({ progress: 1, text: '⚠️ Sin memoria para ctx ' + wantCtx + ' → reintentando con 4096…', stage: 'load' });
        await loadVia(4096);
      } else { throw e; }
    }
    _wllama = inst; _wllamaUrl = ggufUrl; _wllamaCtx = wantCtx;
    markModelReady(ggufUrl, 'wasm');
    return inst;
  }
  async function wasmChat({ gguf, messages, onToken, signal, temperature = 0.6, max_tokens = 640, onProgress, stop, ctxTokens }) {
    if (!gguf) throw new Error('Este modelo WASM no tiene URL GGUF.');
    const w = await ensureWasmEngine(gguf, onProgress, signal, ctxTokens);
    const t0 = now(); let text = '', firstTok = 0, aborted = false;
    const stopIfAborted = () => {
      if (signal && signal.aborted && !aborted) {
        aborted = true;
        try { (w.stopCompletion || w.interruptGenerate || w.abort || function(){}).call(w); } catch {}
      }
    };
    const out = await w.createChatCompletion(messages, {
      nPredict: max_tokens,
      sampling: { temp: temperature },
      onNewToken: (_tok, _piece, currentText) => {
        stopIfAborted();
        let cur = currentText;
        if (stop && stop.length) { // corte manual: wllama no soporta stop nativo
          for (const sq of stop) { const ix = cur.indexOf(sq); if (ix >= 0) { cur = cur.slice(0, ix + sq.length); if (!aborted) { aborted = 'stop'; try { (w.stopCompletion || w.interruptGenerate || w.abort || function(){}).call(w); } catch {} } break; } }
        }
        const d = cur.slice(text.length);
        text = cur;
        if (d) { if (!firstTok) firstTok = now(); onToken && onToken(d); }
      }
    }).catch(e => { if (aborted) return text; throw e; });
    if (typeof out === 'string' && out.length > text.length && aborted !== 'stop') { const d = out.slice(text.length); text = out; if (d) onToken && onToken(d); }
    const ms = now() - t0;
    const outTok = Math.round(text.length / 4);
    return { text, aborted: aborted === true, stats: { ms, ttfbMs: firstTok ? firstTok - t0 : ms, tokens: outTok, tps: outTok / Math.max(0.001, ms / 1000), runtime: 'wasm', model: gguf.split('/').pop() } };
  }

  /* ------------------------------------------------------------------
   * 7 · Runtime SERVER (VPS/desktop · Ollama/llama.cpp vía /api/local-llm)
   * ------------------------------------------------------------------ */
  let _serverInfo = null; // {ok, kind, models:[...]} cacheado
  async function serverStatus(force) {
    if (_serverInfo && !force) return _serverInfo;
    try {
      const fx = hooks.authedFetch || fetch;
      const r = await withTimeout(fx('/api/local-llm?action=status'), 6000, 'vps-status');
      const d = await r.json();
      _serverInfo = d && d.ok ? d : { ok: false, error: d && d.error };
    } catch (e) { _serverInfo = { ok: false, error: String(e && e.message || e) }; }
    return _serverInfo;
  }
  async function serverChat({ baseId, messages, onToken, signal, temperature = 0.6, max_tokens = 1024, stop }) {
    const fx = hooks.authedFetch || fetch;
    const t0 = now(); let text = '', firstTok = 0;
    const r = await fx('/api/local-llm?action=chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
      body: JSON.stringify({ model: baseId, messages, temperature, max_tokens, stream: true, ...(stop && stop.length ? { stop } : {}) }),
      signal
    });
    if (!r.ok || !r.body) {
      let msg = 'HTTP ' + r.status;
      try { const j = await r.json(); msg = j.error || msg; } catch {}
      throw new Error('VPS local-llm: ' + msg);
    }
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') { buf = ''; break; }
        try {
          const j = JSON.parse(payload);
          const d = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
          if (d) { if (!firstTok) firstTok = now(); text += d; onToken && onToken(d); }
        } catch {}
      }
    }
    const ms = now() - t0; const outTok = Math.round(text.length / 4);
    return { text, aborted: !!(signal && signal.aborted), stats: { ms, ttfbMs: firstTok ? firstTok - t0 : ms, tokens: outTok, tps: outTok / Math.max(0.001, ms / 1000), runtime: 'server', model: baseId } };
  }

  /* ------------------------------------------------------------------
   * 8 · Registro + caché ("descarga una vez → para siempre")
   * ------------------------------------------------------------------ */
  function registry() { return lsGet(LS_REG, { models: {}, persisted: false }); }
  function markModelReady(id, runtime) {
    const reg = registry();
    reg.models[id] = { status: 'ready', runtime, ts: now() };
    lsSet(LS_REG, reg);
  }
  async function requestPersistentStorage() {
    try {
      if (navigator.storage && navigator.storage.persist) {
        const reg = registry();
        if (!reg.persisted) {
          reg.persisted = await navigator.storage.persist(); // el navegador NO borrará la caché por presión de espacio
          lsSet(LS_REG, reg);
        }
        return reg.persisted;
      }
    } catch {}
    return false;
  }
  async function storageInfo() {
    try {
      const est = navigator.storage && navigator.storage.estimate ? await navigator.storage.estimate() : null;
      const reg = registry();
      return { usageMB: est ? est.usage / 1048576 : 0, quotaMB: est ? est.quota / 1048576 : 0, persisted: !!reg.persisted, models: reg.models };
    } catch { return { usageMB: 0, quotaMB: 0, persisted: false, models: {} }; }
  }
  async function isCached(id) {
    const res = resolveModel(id);
    try {
      if (res.runtime === 'webgpu') {
        const webllm = await loadWebLLMModule();
        if (webllm.hasModelInCache) return await webllm.hasModelInCache(res.baseId, mlcAppConfig());
        return registry().models[res.baseId] && registry().models[res.baseId].status === 'ready';
      }
      if (res.runtime === 'wasm') {
        if (await ggufIsCached(res.gguf)) return true;              // v54: verificación real trozo a trozo
        const reg = registry().models[res.gguf] || registry().models[res.baseId];
        return !!(reg && reg.status === 'ready' && await ggufIsCached(res.gguf));
      }
      if (res.runtime === 'server') {
        const s = await serverStatus();
        return !!(s.ok && (s.models || []).some(m => (m.name || m).split(':')[0] === res.baseId.split(':')[0]));
      }
    } catch { }
    return false;
  }
  async function deleteModel(id) {
    const res = resolveModel(id);
    const reg = registry();
    if (res.runtime === 'webgpu') {
      try {
        const webllm = await loadWebLLMModule();
        if (webllm.deleteModelAllInfoInCache) await webllm.deleteModelAllInfoInCache(res.baseId, mlcAppConfig());
        else if (webllm.deleteModelInCache) await webllm.deleteModelInCache(res.baseId, mlcAppConfig());
      } catch (e) { console.warn('deleteModel webgpu', e); }
      if (_engineModel === res.baseId && _engine) { try { await _engine.unload(); } catch {} _engine = null; _engineModel = null; }
      delete reg.models[res.baseId];
    } else if (res.runtime === 'wasm' && res.gguf) {
      try {
        for (const name of await caches.keys()) {
          const c = await caches.open(name);
          for (const req of await c.keys()) if (req.url === res.gguf || req.url.includes(encodeURIComponent(res.gguf))) await c.delete(req);
        }
      } catch {}
      if (_wllamaUrl === res.gguf && _wllama) { try { await _wllama.exit(); } catch {} _wllama = null; _wllamaUrl = null; }
      delete reg.models[res.gguf];
    }
    lsSet(LS_REG, reg);
  }
  async function clearAllLocal() {
    try { for (const n of await caches.keys()) if (/webllm|wllama/i.test(n)) await caches.delete(n); } catch {}
    // limpia también restos del backend IndexedDB antiguo (bug de doble caché)
    try { indexedDB.deleteDatabase('webllm-cache'); } catch {}
    try { indexedDB.deleteDatabase('webllm'); } catch {}
    if (_engine) { try { await _engine.unload(); } catch {} _engine = null; _engineModel = null; }
    if (_wllama) { try { await _wllama.exit(); } catch {} _wllama = null; _wllamaUrl = null; }
    lsSet(LS_REG, { models: {}, persisted: registry().persisted });
  }

  async function download(id, { onProgress, signal } = {}) {
    await requestPersistentStorage();
    const res = resolveModel(id);
    if (res.runtime === 'webgpu') { await ensureWebGPUEngine(res.baseId, onProgress, signal); return { ok: true, runtime: 'webgpu' }; }
    if (res.runtime === 'wasm')   {
      await ggufEnsureLocalBlob(res.gguf, onProgress, signal);   // solo bytes: cargar en RAM es opcional y ocurre al primer chat
      markModelReady(res.baseId || res.gguf, 'wasm');
      onProgress && onProgress({ progress: 1, text: '✅ GGUF completo y cacheado para siempre (offline OK)', stage: 'done' });
      return { ok: true, runtime: 'wasm' };
    }
    if (res.runtime === 'server') {
      // pull en el VPS con progreso SSE
      const fx = hooks.authedFetch || fetch;
      const r = await fx('/api/local-llm?action=pull&model=' + encodeURIComponent(res.baseId), { signal });
      if (!r.ok || !r.body) { let m = 'HTTP ' + r.status; try { m = (await r.json()).error || m; } catch {} throw new Error(m); }
      const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
      while (true) {
        const { done, value } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
          if (!line.startsWith('data:')) continue;
          try { const j = JSON.parse(line.slice(5)); onProgress && onProgress({ progress: j.total ? (j.completed || 0) / j.total : 0, text: j.status || '', stage: 'download' }); } catch {}
        }
      }
      return { ok: true, runtime: 'server' };
    }
  }

  async function listAllMLC() {
    const webllm = await loadWebLLMModule();
    const list = (webllm.prebuiltAppConfig && webllm.prebuiltAppConfig.model_list) || [];
    return list.map(m => ({ id: m.model_id, vramMB: m.vram_required_MB || 0, lowResource: !!m.low_resource_required }));
  }

  /* ------------------------------------------------------------------
   * 9 · chat() unificado
   * ------------------------------------------------------------------ */
  async function chat(opts) {
    /* v124 — bandera de PRIORIDAD: mientras el LLM local genera, el worker
       del Grid de este nodo no toma trabajos y el anuncio lleva busyLLM. */
    try { if (typeof window !== 'undefined') window.__byLLMBusy = true; } catch {}
    try { return await _chatInner(opts); }
    finally { try { if (typeof window !== 'undefined') window.__byLLMBusy = false; } catch {} }
  }
  async function _chatInner(opts) {
    const res = resolveModel(opts.model || recommendedModel());
    const args = { ...opts, baseId: res.baseId, gguf: res.gguf, ctxTokens: opts.ctxTokens || effectiveCtx(res.entry || res.baseId, res.runtime) };
    let out;
    if (res.runtime === 'webgpu') {
      try { out = await webgpuChat(args); }
      catch (e) {
        // Auto-fallback: si WebGPU falla en caliente (driver/VRAM), cae a WASM nano.
        if (!/cancelada|abort/i.test(String(e && e.message)) && catById('gguf:qwen05')) {
          opts.onPhase && opts.onPhase({ layer: 'runtime', text: '⚠️ WebGPU falló (' + String(e.message || e).slice(0, 90) + '). Cambiando a modo 🪶 WASM…' });
          out = await wasmChat({ ...args, gguf: catById('gguf:qwen05').gguf });
        } else throw e;
      }
    }
    else if (res.runtime === 'wasm')   out = await wasmChat(args);
    else if (res.runtime === 'server') {
      try { out = await serverChat(args); }
      catch (e) {
        /* v128 — TU 502 EXACTO: con «VPS preferido» el status dice ok pero el
           CHAT falla (ollama caído o el modelo byt sin instalar tras el
           renombre). Si este Byt tiene base de NAVEGADOR (Quark/Neutron/…),
           caemos a ella AUTOMÁTICAMENTE — nunca más un 502 seco. */
        const eb = res.entry && res.entry.base;
        if (!/cancelada|abort/i.test(String(e && e.message)) && res.bytgon && eb && ((device.webgpu && eb.webgpu) || eb.wasm)) {
          opts.onPhase && opts.onPhase({ layer: 'runtime', text: '⚠️ VPS sin motor (' + String(e.message || e).slice(0, 80) + ') → corriendo en TU navegador… (🖥 revisa «Instalar en el VPS» cuando quieras)' });
          if (device.webgpu && eb.webgpu) out = await webgpuChat({ ...args, baseId: quantAdjust(eb.webgpu) });
          else { const g = catById(eb.wasm); out = await wasmChat({ ...args, baseId: eb.wasm, gguf: g && g.gguf }); }
        } else throw e;
      }
    }
    else if (res.runtime === 'p2p') {
      try { out = await gridChat(args); }
      catch (e) {
        /* v128 — mismo paracaídas para el Grid: si ningún nodo responde,
           el Byt corre en tu navegador si tiene base. */
        const eb = res.entry && res.entry.base;
        if (!/cancelada|abort/i.test(String(e && e.message)) && res.bytgon && eb && ((device.webgpu && eb.webgpu) || eb.wasm)) {
          opts.onPhase && opts.onPhase({ layer: 'runtime', text: '⚠️ Grid sin respuesta (' + String(e.message || e).slice(0, 80) + ') → corriendo en TU navegador…' });
          if (device.webgpu && eb.webgpu) out = await webgpuChat({ ...args, baseId: quantAdjust(eb.webgpu) });
          else { const g = catById(eb.wasm); out = await wasmChat({ ...args, baseId: eb.wasm, gguf: g && g.gguf }); }
        } else throw e;
      }
    }
    else throw new Error('Runtime desconocido para ' + opts.model);
    recordProfile(out && out.stats);
    return out;
  }

  /* ------------------------------------------------------------------
   * 9b · BYTGON GRID — cómputo compartido (tus dispositivos hoy;
   *      comunidad mañana). Cola de trabajos vía /api/grid en el VPS.
   *      100% opcional, apagado por defecto, se quita con un toggle.
   * ------------------------------------------------------------------ */
  let _gridInfo = null, _gridInfoAt = 0;
  /* v124 — wid ESTABLE por dispositivo (antes: Math.random() en cada carga =
     nodos fantasma duplicados hasta expirar; tu «4º grid» era este bug). */
  const GRID = { sharing: false, until: 0, jobsDone: 0, tokensServed: 0, abort: null,
    wid: (function(){ try{ let w = localStorage.getItem('grid_wid');
      if (!w) { w = 'n' + Math.random().toString(36).slice(2, 8); localStorage.setItem('grid_wid', w); }
      return w; }catch(e){ return Math.random().toString(36).slice(2, 8); } })() };
  async function gridStatus(force) {
    if (_gridInfo && _gridInfo.ok && now() - _gridInfoAt < (force ? 2500 : 15000)) return _gridInfo;   /* v217: el estado que acaba de llegar con el anuncio vale también para quien lo pide «forzado»; un fallo no se guarda */
    try {
      const fx = hooks.authedFetch || fetch;
      const r = await withTimeout(fx('/api/grid?action=grid_status'), 6000, 'grid');
      _gridInfo = r.ok ? await r.json() : { ok: false };
    } catch (e) { _gridInfo = { ok: false, error: String(e.message || e) }; }
    _gridInfoAt = now();
    return _gridInfo;
  }

  /* ============================================================
   * v65 · GRID FEDERADO — recursos de VARIOS dispositivos sumables.
   * Cada nodo anuncia lo que tiene (RAM, GPU, backend, modelos que
   * puede correr y su modelo más grande). El panel suma la RAM del
   * Grid, recalcula el modelo recomendado contando los nodos vivos y
   * te dice qué modelos «alcanzáis entre todos».
   * ============================================================ */
  // MB en RAM que un dispositivo puede dedicar con holgura a un modelo.
  function deviceMaxModelMB() {
    const ram = device.ram || (device.mobile ? 3 : 8);
    // webgpu aprovecha VRAM/uMA mejor; wasm es más conservador. ~55% / ~40%.
    const frac = device.webgpu ? 0.55 : 0.40;
    return Math.max(300, Math.round(ram * 1024 * frac));
  }
  // Modelos Bytgon (ids base 'server') que ESTE dispositivo puede correr hoy.
  function localRunnableBaseIds() {
    const cap = deviceMaxModelMB();
    const out = [];
    for (const m of CATALOG) {
      if (m.kind !== 'bytgon' || m.hidden) continue;
      if ((m.approxMB || 0) <= cap && m.base && m.base.server) out.push(m.base.server);
    }
    return [...new Set(out)];
  }
  function deviceResources() {
    return {
      name: (lsGet('bytgon_node_name', '') || (device.mobile ? 'Móvil' : 'PC') + '-' + GRID.wid).slice(0, 40),
      kind: device.mobile ? 'movil' : 'browser',
      ramGB: device.ram || (device.mobile ? 3 : 8),
      webgpu: !!device.webgpu,
      gpu: device.gpu || '',
      backend: device.webgpu ? 'webgpu' : 'wasm',
      maxModelMB: deviceMaxModelMB(),
      models: localRunnableBaseIds(),
      sharing: !!GRID.sharing,        // v65: solo los que comparten pueden TOMAR trabajos
      jobsDone: GRID.jobsDone, tokensServed: GRID.tokensServed,
      /* v124 — prioridad al LLM local: si ESTE nodo está generando con su
         modelo local, lo anuncia y el Grid no le asigna trabajos (lo protege). */
      busyLLM: !!(typeof window !== 'undefined' && window.__byLLMBusy),
      deviceId: GRID.wid
    };
  }
  let _lastAnnounce = 0;
  /* v65 — anuncia recursos. presence:true = solo presencia (aparezco en la
     foto de capacidad aunque NO comparta); si comparto, latido normal. */
  async function gridAnnounce(force) {
    if (!force && now() - _lastAnnounce < 12000) return;
    _lastAnnounce = now();
    try {
      const fx = hooks.authedFetch || fetch;
      const ra = await withTimeout(fx('/api/grid?action=announce', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wid: GRID.wid, info: deviceResources() })
      }), 6000, 'announce');
      /* v217: el servidor nuevo devuelve el estado en la misma respuesta (una petición por latido en vez de dos) */
      try { const ja = ra && ra.ok ? await ra.json() : null; if (ja && ja.status && ja.status.ok) { _gridInfo = ja.status; _gridInfoAt = now(); } } catch (e) {}
      if (!ra || !ra.ok) _lastAnnounce = 0;   /* un anuncio que falla no cuenta: el siguiente no espera */
    } catch { _lastAnnounce = 0; }
  }
  /* Capacidad FEDERADA: este dispositivo + todos los nodos vivos del Grid.
   * Devuelve RAM total, el modelo más grande alcanzable y la recomendación. */
  function gridCapacity() {
    const g = _gridInfo && _gridInfo.ok ? _gridInfo : null;
    const t = (g && g.totals) || { nodes: 0, ramGB: 0, maxModelMB: 0, webgpuNodes: 0, models: [] };
    const localMaxMB = deviceMaxModelMB();
    // ¿estoy YO ya contado como nodo? (si comparto). Si no, súmame.
    const meCounted = !!(g && g.nodes && g.nodes.some(n => n.wid === GRID.wid));
    const nodes = (t.nodes || 0) + (meCounted ? 0 : 1);
    const ramGB = Math.round(((t.ramGB || 0) + (meCounted ? 0 : (device.ram || 8))) * 10) / 10;
    // El modelo más grande que corre en UN nodo (no partimos capas): el mayor de los máximos.
    const maxModelMB = Math.max(localMaxMB, t.maxModelMB || 0);
    // Recomendación: el Bytgon más grande cuyo peso quepa en el mejor nodo.
    let rec = null, recMB = 0;
    for (const m of CATALOG) {
      if (m.kind !== 'bytgon' || m.hidden) continue;
      if ((m.approxMB || 0) <= maxModelMB && (m.approxMB || 0) > recMB) { rec = m.id; recMB = m.approxMB || 0; }
    }
    return {
      nodes, ramGB, maxModelMB,
      webgpuNodes: (t.webgpuNodes || 0) + (device.webgpu && !meCounted ? 1 : 0),
      recommended: rec || recommendedModel(),
      recommendedLabel: (catById(rec) || {}).label || null,
      runnable: [...new Set([...(t.models || []), ...localRunnableBaseIds()])],
      // lista de Bytgon que el Grid ALCANZA (para pintar «puedes correr»)
      reachable: CATALOG.filter(m => m.kind === 'bytgon' && !m.hidden && (m.approxMB || 0) <= maxModelMB).map(m => ({ id: m.id, label: m.label, mb: m.approxMB || 0 }))
    };
  }
  async function gridChat({ baseId, messages, onToken, signal, temperature = 0.6, max_tokens = 900, stop }) {
    const fx = hooks.authedFetch || fetch;
    const t0 = now(); let firstTok = 0;
    const sub = await fx('/api/grid?action=submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: baseId, messages, temperature, max_tokens, stop }), signal });
    if (!sub.ok) { let m = 'HTTP ' + sub.status; try { m = (await sub.json()).error || m; } catch {} throw new Error('Grid: ' + m); }
    const { id } = await sub.json();
    let text = '', cursor = 0, idle = 0;
    while (!(signal && signal.aborted)) {
      const r = await fx('/api/grid?action=read&id=' + id + '&cursor=' + cursor, { signal });
      if (!r.ok) throw new Error('Grid read HTTP ' + r.status);
      const j = await r.json();
      for (const c of (j.chunks || [])) { if (!firstTok) firstTok = now(); text += c; onToken && onToken(c); }
      cursor = j.cursor ?? cursor;
      if (j.done) { if (j.ok === false) throw new Error('Grid worker: ' + (j.error || 'falló')); break; }
      if (!(j.chunks || []).length) { if (++idle > 40) throw new Error('Grid: ningún worker tomó el trabajo (¿hay máquinas compartiendo?)'); await sleep(250); } else idle = 0;
    }
    const ms = now() - t0; const outTok = Math.round(text.length / 4);
    return { text, aborted: !!(signal && signal.aborted), stats: { ms, ttfbMs: firstTok ? firstTok - t0 : ms, tokens: outTok, tps: outTok / Math.max(0.001, ms / 1000), runtime: 'p2p', model: baseId } };
  }
  async function gridShareStart({ hours } = {}) {
    if (GRID.sharing) return GRID;
    const o = getOpts();
    hours = hours || o.gridHours || 2;
    GRID.sharing = true; GRID.until = now() + hours * 3600e3; GRID.abort = new AbortController();
    setOpts({ gridShare: true, gridHours: hours });
    (async () => {
      const fx = hooks.authedFetch || fetch;
      await gridAnnounce(true);          // v65: preséntate con tus recursos al empezar
      while (GRID.sharing && now() < GRID.until) {
        try {
          await gridAnnounce();          // v65: latido de recursos (throttle 12s) — mantiene vivo el nodo
          /* v124 — tu LLM local MANDA: si este nodo está generando para ti,
             no toma trabajos del Grid hasta terminar (toda la fuerza al LLM). */
          if (typeof window !== 'undefined' && window.__byLLMBusy) { await sleep(1500); continue; }
          const r = await fx('/api/grid?action=take&wid=' + GRID.wid, { signal: GRID.abort.signal });
          if (r.status === 204) continue;                      // long-poll vacío → repite
          if (!r.ok) { await sleep(3000); continue; }
          const job = await r.json();
          if (!job || !job.id) continue;
          const push = async (payload) => { try { await fx('/api/grid?action=chunk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: job.id, ...payload }) }); } catch {} };
          let buf = '', flushT = 0;
          const flush = async (force) => { if (buf && (force || now() - flushT > 250)) { const d = buf; buf = ''; flushT = now(); await push({ delta: d }); } };
          try {
            const b = job.body || {};
            const localModel = (b.model && catById(b.model)) ? b.model : recommendedModel(); // solo corre lo que tenemos; nunca descarga por un job ajeno
            const out = await chat({ model: localModel, messages: b.messages || [], temperature: b.temperature, max_tokens: Math.min(b.max_tokens || 900, 1400), stop: b.stop, signal: GRID.abort.signal, onToken: (t) => { buf += t; flush(false); } });
            await flush(true);
            GRID.jobsDone++; GRID.tokensServed += (out.stats && out.stats.tokens) || 0;
            await push({ done: true, ok: true });
          } catch (e) { await flush(true); await push({ done: true, ok: false, error: String(e.message || e).slice(0, 200) }); }
        } catch (e) { if (GRID.abort.signal.aborted) break; await sleep(3000); }
      }
      GRID.sharing = false;
    })();
    return GRID;
  }
  function gridShareStop() { GRID.sharing = false; setOpts({ gridShare: false }); try { GRID.abort && GRID.abort.abort(); } catch {} return GRID; }

  /* ------------------------------------------------------------------
   * 9c · TTC — Test-Time Compute adaptativo
   *      Pregunta fácil → responde ya. Difícil → piensa más.
   * ------------------------------------------------------------------ */
  const RX = {
    code: /```|\b(funci[oó]n|function|class\s|def\s|const\s|let\s|var\s|bug|error|traceback|stack|excepci[oó]n|compil|refactor|endpoint|api\b|regex|sql|typescript|javascript|python|rust|c\+\+|golang|java\b|kotlin|swift|docker|kubernetes|git\b|script|debug|librer[ií]|framework|deploy)\b/i,
    math: /\b(calcul|integr|deriv|ecuaci[oó]n|matri[zc]|probabilidad|porcentaje|demuestr|teorema|resuelve|cu[aá]nto (es|vale|da)|factorial|logaritmo|ra[ií]z|sqrt)\b|\d+\s*[+\-*/^%]\s*\d+/i,
    plan: /\b(arquitect|dise[ñn]a|roadmap|estrategi|planific|organiza|estructura de|pasos para|c[oó]mo montar|sistema de)\b/i,
    deep: /\b(paso a paso|en detalle|detallad|completo|exhaustiv|analiza|compara|optimiza|demuestra|justifica|explica por qu[eé])\b/i
  };
  function estimateDifficulty(q) {
    q = String(q || '');
    let score = clamp(q.length / 420, 0, 0.45);
    let domain = 'general';
    if (RX.code.test(q)) { domain = 'code'; score += 0.3; }
    else if (RX.math.test(q)) { domain = 'math'; score += 0.28; }
    else if (RX.plan.test(q)) { domain = 'plan'; score += 0.25; }
    if (RX.deep.test(q)) score += 0.2;
    if ((q.match(/\?/g) || []).length > 1) score += 0.08;
    if (q.includes('```')) score += 0.15;
    if ((q.match(/\n/g) || []).length > 4) score += 0.1;
    if (/^(hola|hey|buenas|gracias|ok|vale|jaja|👍|qu[eé] tal|c[oó]mo est[aá]s)\b/i.test(q.trim()) && q.length < 60) score = 0.05;
    return { score: clamp(score, 0, 1), domain };
  }
  function budgetFor(score, opts, tierName) {
    const mode = opts.ttc === 'fast'  ? (score >= 0.85 ? 'think' : 'instant')
               : opts.ttc === 'think' ? 'think'
               : opts.ttc === 'deep'  ? 'deep'
               : score < 0.35 ? 'instant' : score < 0.72 ? 'think' : 'deep'; // auto
    const capped = (mode === 'deep' && device.mobile && opts.ttc !== 'deep') ? 'think' : mode; // batería móvil
    const base = TIER_TOKENS[tierName] || 800;
    const speed = device.tps ? clamp(device.tps / 12, 0.8, 1.6) : 1;   // perfil real medido
    return {
      mode: capped,
      planTokens: capped === 'instant' ? 0 : capped === 'think' ? 130 : 190,
      maxTokens: Math.round(base * (capped === 'deep' ? 1.3 : 1) * speed),
      critique: capped === 'deep',
      councilEligible: capped !== 'instant'
    };
  }

  /* ------------------------------------------------------------------
   * 9d · MÓDULOS EXPERTOS — inteligencia por bloques descargables
   *      Cada experto es un playbook denso que se inyecta al vuelo.
   *      Instalables/desinstalables (Cache API) → funciona offline.
   * ------------------------------------------------------------------ */
  const MODULES_CACHE = 'bytgon-modules-v1';
  const EXPERTS = {
    programming:  { label: '👨‍💻 Programación élite', file: '/models/bytgon-cc/experts/programming.md',  kb: 3, domains: ['code'] },
    debugging:    { label: '🐞 Debugging quirúrgico', file: '/models/bytgon-cc/experts/debugging.md',    kb: 2, domains: ['code'] },
    math:         { label: '📐 Matemáticas rigurosas', file: '/models/bytgon-cc/experts/math.md',        kb: 2, domains: ['math'] },
    architecture: { label: '🏗 Arquitectura de sistemas', file: '/models/bytgon-cc/experts/architecture.md', kb: 2, domains: ['plan', 'code'] },
    planning:     { label: '🗺 Planificación', file: '/models/bytgon-cc/experts/planning.md',            kb: 2, domains: ['plan'] },
    security:     { label: '🛡 Seguridad', file: '/models/bytgon-cc/experts/security.md',                kb: 2, domains: ['code'] }
  };
  const EXPERT_MINI = { // fallback embebido ultra-compacto si no hay red ni instalación
    programming: 'Escribe código completo, correcto y ejecutable. Piensa casos borde, valida entradas, maneja errores. Nombra bien. Sin pseudocódigo salvo que lo pidan. Tras escribir, revisa mentalmente línea a línea buscando bugs.',
    debugging: 'Reproduce → aísla → hipótesis → verifica con evidencia → arregla la CAUSA, no el síntoma. Lee el error literal. Bisecciona.',
    math: 'Define variables, resuelve paso a paso, verifica el resultado sustituyendo o con un método alternativo. Nunca inventes: si dudas, usa la herramienta calc.',
    architecture: 'Separa responsabilidades, define contratos claros, piensa en fallos y escala. Simple > listo. Justifica cada pieza.',
    planning: 'Objetivo → restricciones → opciones → plan por fases con entregables verificables y riesgos.',
    security: 'Nunca confíes en la entrada. Mínimo privilegio. Valida, escapa, parametriza SQL, no loguees secretos.'
  };
  async function loadExpert(id) {
    const ex = EXPERTS[id]; if (!ex) return null;
    try {
      const c = await caches.open(MODULES_CACHE);
      let r = await c.match(ex.file);
      if (!r) { r = await withTimeout(fetch(ex.file, { cache: 'no-cache' }), 5000, 'expert'); if (r && r.ok) await c.put(ex.file, r.clone()); }
      if (r && r.ok) { const t = await r.text(); if (t && t.length > 80) return t.slice(0, 2600); }
    } catch {}
    return EXPERT_MINI[id] || null;
  }
  async function installModule(id) { const ex = EXPERTS[id]; if (!ex) throw new Error('Módulo desconocido: ' + id); const t = await loadExpert(id); if (!t) throw new Error('No pude descargar ' + id); return { id, bytes: t.length }; }
  async function uninstallModule(id) { const ex = EXPERTS[id]; if (!ex) return false; try { const c = await caches.open(MODULES_CACHE); return await c.delete(ex.file); } catch { return false; } }
  async function listModules() {
    const out = [];
    let c = null; try { c = await caches.open(MODULES_CACHE); } catch {}
    for (const [id, ex] of Object.entries(EXPERTS)) {
      let installed = false; try { installed = c ? !!(await c.match(ex.file)) : false; } catch {}
      out.push({ id, label: ex.label, kb: ex.kb, domains: ex.domains, installed });
    }
    return out;
  }

  /* ------------------------------------------------------------------
   * 9e · HERRAMIENTAS LOCALES — tool calling nativo del modelo local
   *      Protocolo: el modelo emite  ⟦tool:nombre {"json":...}⟧  y se
   *      detiene; ejecutamos, le devolvemos el resultado y continúa.
   * ------------------------------------------------------------------ */
  // calc: evaluador matemático SEGURO (shunting-yard, sin eval)
  function safeCalc(expr) {
    const src = String(expr || '').slice(0, 400);
    const FN = { sqrt: Math.sqrt, abs: Math.abs, sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log10, ln: Math.log, exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, pow: Math.pow, fact: (n) => { n = Math.round(n); if (n < 0 || n > 170) throw new Error('fact fuera de rango'); let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; } };
    const ARITY = { min: 2, max: 2, pow: 2 };
    const CONST = { pi: Math.PI, e: Math.E };
    const toks = src.match(/\d+\.?\d*(?:e[+-]?\d+)?|[a-zA-Z_]+|[+\-*/^%(),]/g);
    if (!toks) throw new Error('expresión vacía');
    const out = [], ops = [];
    const prec = { '+': 1, '-': 1, '*': 2, '/': 2, '%': 2, '^': 3, 'u-': 4 };
    const rightAssoc = { '^': true, 'u-': true };
    let prev = null;
    for (const t of toks) {
      if (/^[\d.]/.test(t)) { out.push(parseFloat(t)); }
      else if (/^[a-zA-Z_]+$/.test(t)) {
        const k = t.toLowerCase();
        if (k in CONST) out.push(CONST[k]);
        else if (k in FN) ops.push(k);
        else throw new Error('desconocido: ' + t);
      }
      else if (t === ',') { while (ops.length && ops[ops.length - 1] !== '(') out.push(ops.pop()); }
      else if (t === '(') ops.push(t);
      else if (t === ')') {
        while (ops.length && ops[ops.length - 1] !== '(') out.push(ops.pop());
        if (!ops.length) throw new Error('paréntesis'); ops.pop();
        if (ops.length && /^[a-z_]+$/i.test(ops[ops.length - 1])) out.push(ops.pop());
      }
      else { // operador
        let op = t;
        if (t === '-' && (prev === null || (typeof prev === 'string' && prev !== ')' && !/^[\d.]/.test(prev) && !/^[a-zA-Z_]+$/.test(prev)))) op = 'u-';
        while (ops.length) {
          const top = ops[ops.length - 1];
          if (top === '(' || !(top in prec)) break;
          if (prec[top] > prec[op] || (prec[top] === prec[op] && !rightAssoc[op])) out.push(ops.pop()); else break;
        }
        ops.push(op);
      }
      prev = t;
    }
    while (ops.length) { const o = ops.pop(); if (o === '(') throw new Error('paréntesis'); out.push(o); }
    const st = [];
    for (const t of out) {
      if (typeof t === 'number') st.push(t);
      else if (t === 'u-') st.push(-st.pop());
      else if (t in FN) { const n = ARITY[t] || 1; const args = st.splice(Math.max(0, st.length - n), n); st.push(FN[t](...args)); }
      else { const b = st.pop(), a = st.pop(); if (a === undefined || b === undefined) throw new Error('sintaxis'); st.push(t === '+' ? a + b : t === '-' ? a - b : t === '*' ? a * b : t === '/' ? a / b : t === '%' ? a % b : Math.pow(a, b)); }
    }
    if (st.length !== 1 || !isFinite(st[0])) throw new Error('cálculo inválido');
    return st[0];
  }
  // js: sandbox de ejecución (Worker sin red ni DOM, con timeout). Fallback: Function aislada.
  let _sandboxBlobURL = null;
  function sandboxWorkerURL() {
    if (_sandboxBlobURL) return _sandboxBlobURL;
    const code = 'self.onmessage=async(e)=>{const logs=[];const fmt=(a)=>a.map(x=>{try{return typeof x==="object"?JSON.stringify(x):String(x)}catch(_){return String(x)}}).join(" ");const cons={log:(...a)=>logs.push(fmt(a)),error:(...a)=>logs.push("ERROR: "+fmt(a)),warn:(...a)=>logs.push("WARN: "+fmt(a)),info:(...a)=>logs.push(fmt(a))};try{const f=new Function("console","fetch","XMLHttpRequest","WebSocket","importScripts","indexedDB","caches","\\"use strict\\";return (async()=>{\\n"+e.data.code+"\\n})()");const r=await f(cons);let rs=null;try{rs=r===undefined?null:(typeof r==="object"?JSON.stringify(r):String(r))}catch(_){rs=String(r)}postMessage({ok:true,logs:logs.slice(0,40),result:rs&&rs.slice(0,1500)})}catch(err){postMessage({ok:false,logs:logs.slice(0,40),error:String(err&&(err.stack||err.message)||err).slice(0,900)})}};';
    _sandboxBlobURL = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    return _sandboxBlobURL;
  }
  async function runJS(code, timeoutMs = 4000) {
    code = String(code || '').slice(0, 12000);
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
      return await new Promise((resolve) => {
        let w; try { w = new Worker(sandboxWorkerURL()); } catch (e) { return resolve(runJSInline(code, timeoutMs)); }
        const to = setTimeout(() => { try { w.terminate(); } catch {} resolve({ ok: false, logs: [], error: 'timeout ' + timeoutMs + 'ms (¿bucle infinito?)' }); }, timeoutMs);
        w.onmessage = (e) => { clearTimeout(to); try { w.terminate(); } catch {} resolve(e.data); };
        w.onerror = (e) => { clearTimeout(to); try { w.terminate(); } catch {} resolve({ ok: false, logs: [], error: String(e.message || e).slice(0, 400) }); };
        w.postMessage({ code });
      });
    }
    return runJSInline(code, timeoutMs); // entorno sin Worker (tests/SSR): mismo contrato, sin kill duro
  }
  async function runJSInline(code, timeoutMs) {
    const logs = []; const fmt = (a) => a.map(x => { try { return typeof x === 'object' ? JSON.stringify(x) : String(x); } catch { return String(x); } }).join(' ');
    const cons = { log: (...a) => logs.push(fmt(a)), error: (...a) => logs.push('ERROR: ' + fmt(a)), warn: (...a) => logs.push('WARN: ' + fmt(a)), info: (...a) => logs.push(fmt(a)) };
    try {
      const f = new Function('console', 'fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'require', 'process', '"use strict";return (async()=>{\n' + code + '\n})()');
      const r = await Promise.race([f(cons), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + timeoutMs + 'ms')), timeoutMs))]);
      let rs = null; try { rs = r === undefined ? null : (typeof r === 'object' ? JSON.stringify(r) : String(r)); } catch { rs = String(r); }
      return { ok: true, logs: logs.slice(0, 40), result: rs && rs.slice(0, 1500) };
    } catch (err) { return { ok: false, logs: logs.slice(0, 40), error: String(err && (err.stack || err.message) || err).slice(0, 900) }; }
  }
  const TOOLS = {
    calc:   { desc: 'calc{"expr":"2^10/3"} → aritmética/funciones EXACTAS (sqrt,log,sin,fact,pi…)', run: async (a) => { const v = safeCalc(a.expr || a.e || ''); return 'calc = ' + v; } },
    js:     { desc: 'js{"code":"…"} → ejecuta JavaScript en sandbox, devuelve logs+result (verifica tu código o computa)', run: async (a) => { const r = await runJS(a.code || '', 4000); return r.ok ? ('OK' + (r.logs.length ? ' · logs: ' + r.logs.join(' | ').slice(0, 600) : '') + (r.result != null ? ' · result: ' + r.result : '')) : ('ERROR: ' + r.error + (r.logs.length ? ' · logs: ' + r.logs.join(' | ').slice(0, 300) : '')); } },
    recall: { desc: 'recall{"q":"…"} → busca en la memoria de Bytgon', run: async (a) => { const hits = await hybridRecall(String(a.q || ''), 4); return hits.length ? hits.map(h => '• ' + h).join('\n').slice(0, 900) : '(sin recuerdos relevantes)'; } },
    now:    { desc: 'now{} → fecha y hora actuales', run: async () => new Date().toString() }
  };
  const TOOL_OPEN = '\u27E6tool:', TOOL_CLOSE = '\u27E7'; // ⟦tool:… ⟧
  /* ── v54 · ARSENAL del entorno Bytgon (repo, web, shell, imágenes, memoria,
   * scheduler, MCP, drive, ffmpeg, estudios…) vía hooks.envTools/runEnvTool.
   * Curamos un núcleo SIEMPRE visible y el resto se descubre con help{}. ── */
  const ENV_CORE = ['read_file','write_file','edit_file_lines','search_replace','list_dir','repo_map','search_repo','search_in_file','read_file_lines','web_search','http_request','shell_exec','generate_image','edit_image','vision_describe','remember','recall_memory','brain_search','delegate_task','council_deliberate','schedule_task','drive_upload_from_url','ffmpeg_run','memory_log','memory_search'];
  let _envCat = null, _envCatAt = 0;
  async function envCatalog() {
    if (!hooks.envTools) return [];
    if (_envCat && now() - _envCatAt < 300000) return _envCat;
    try { _envCat = (await withTimeout(hooks.envTools(), 12000, 'envtools')) || []; _envCatAt = now(); } catch { _envCat = _envCat || []; }
    return _envCat;
  }
  function envToolResultToText(name, result) {
    // Convierte el resultado en (a) texto para el modelo y (b) contenido visible para el chat
    let show = '';
    try {
      const r = result && result.result !== undefined ? result.result : result;
      const durl = r && (r.data_url || r.dataUrl || (r.image && r.image.data_url) || r.url && /\.(png|jpe?g|webp|gif)(\?|$)/i.test(r.url) && r.url);
      if (name === 'generate_image' || name === 'edit_image') {
        const u = (r && (r.data_url || r.url)) || durl;
        if (u) show = '\n\n![imagen generada](' + u + ')\n';
      } else if (durl) show = '\n\n![imagen](' + durl + ')\n';
      let txt = typeof r === 'string' ? r : JSON.stringify(r);
      if (txt.length > 2600) txt = txt.slice(0, 2600) + ' …[truncado: usa read_result_slice o pide otra parte]';
      // nunca alimentar base64 gigantes al modelo
      txt = txt.replace(/data:[a-z\/+.-]+;base64,[A-Za-z0-9+\/=]{400,}/g, '[imagen adjuntada al chat ✓]');
      return { feed: txt, show };
    } catch { return { feed: String(result).slice(0, 1500), show }; }
  }
  async function mergedTools() {
    const env = await envCatalog();
    const map = { ...TOOLS };
    for (const t of env) {
      if (map[t.name]) continue;
      map[t.name] = { desc: t.name + ' — ' + String(t.description || '').slice(0, 150), env: true,
        run: async (a) => { const r = await withTimeout(hooks.runEnvTool(t.name, a || {}), 120000, t.name); if (r && r.ok === false) throw new Error(r.error || 'falló'); return r; } };
    }
    if (env.length) map.help = { desc: 'help{"q":"tema"} → busca en TU arsenal completo (' + env.length + ' herramientas) las que sirvan para un tema', run: async (a) => {
      const q = String((a && a.q) || '').toLowerCase();
      const hits = env.filter(t => (t.name + ' ' + (t.description || '')).toLowerCase().includes(q)).slice(0, 10);
      return hits.length ? hits.map(t => '• ' + t.name + ': ' + String(t.description || '').slice(0, 130)).join('\n') : 'nada para "' + q + '" — prueba otra palabra (repo, imagen, web, memoria, video, drive, música, 3d…)';
    } };
    return map;
  }
  function toolsSystemBlock(tools, envCount) {
    const local = ['calc', 'js', 'recall', 'now'];
    const lines = [];
    for (const k of local) if (tools[k]) lines.push('• ' + tools[k].desc);
    for (const k of ENV_CORE) if (tools[k] && tools[k].env) lines.push('• ' + tools[k].desc);
    if (tools.help) lines.push('• ' + tools.help.desc);
    return [
      '[TUS HERRAMIENTAS — ERES UN AGENTE CON MANOS]',
      'Tienes acceso REAL al entorno Bytgon: repo GitHub, web, shell, imágenes (crear/editar/VER), memoria, planificador, Drive, ffmpeg y más' + (envCount ? ' (' + envCount + ' herramientas)' : '') + '. NUNCA digas "no puedo" sin haber probado una herramienta: si no existe la exacta, usa shell_exec/http_request o busca con help{}.',
      'PROTOCOLO: para usar una, emite EXACTAMENTE una línea así y DETENTE ahí (recibirás [RESULTADO] y continúas):',
      TOOL_OPEN + 'nombre {"arg":"valor"}' + TOOL_CLOSE,
      'También vale tu formato nativo: <tool_call>{"name":"nombre","arguments":{...}}</tool_call>',
      'EJEMPLOS REALES:',
      'Usuario: "¿cuánto es 17^8 entre 3?" → tú: Calculo exacto: ' + TOOL_OPEN + 'calc {"expr":"17^8/3"}' + TOOL_CLOSE,
      'Usuario: "lee api/server.js y dime qué hace" → tú: ' + TOOL_OPEN + 'read_file {"path":"api/server.js"}' + TOOL_CLOSE,
      'Usuario: "créame un logo de un dragón dorado" → tú: ' + TOOL_OPEN + 'generate_image {"prompt":"golden dragon logo, minimal, vector"}' + TOOL_CLOSE,
      'Usuario: "busca las últimas noticias de X" → tú: ' + TOOL_OPEN + 'web_search {"query":"X últimas noticias"}' + TOOL_CLOSE,
      'DISPONIBLES (núcleo):',
      lines.join('\n'),
      'Reglas: JSON válido en args · una herramienta por vez · máx 6 por respuesta · integra el resultado con naturalidad (no menciones el protocolo) · tras crear una imagen, el chat YA la muestra: no repitas la URL.'
    ].join('\n');
  }
  function looseJSON(seg) {
    try { return JSON.parse(seg); } catch {}
    const a = seg.indexOf('{'), b = seg.lastIndexOf('}');
    if (a >= 0 && b > a) { try { return JSON.parse(seg.slice(a, b + 1)); } catch {} }
    return null;
  }
  function parseToolCall(text) {
    // 1) Formato NATIVO Qwen (la base fue ENTRENADA con él → máxima fiabilidad)
    const qi = text.lastIndexOf('<tool_call>');
    const bi = text.lastIndexOf(TOOL_OPEN);
    if (qi >= 0 && qi >= bi) {
      const qj = text.indexOf('</tool_call>', qi);
      const seg = (qj >= 0 ? text.slice(qi + 11, qj) : text.slice(qi + 11)).trim();
      const j = looseJSON(seg);
      if (j && j.name) return { name: String(j.name), args: j.arguments || j.args || j.parameters || {}, callStart: qi, closed: qj >= 0, fmt: 'qwen' };
      return null;
    }
    // 2) Formato Bytgon ⟦tool:nombre {json}⟧
    if (bi < 0) return null;
    const j = text.indexOf(TOOL_CLOSE, bi);
    const seg = (j >= 0 ? text.slice(bi + TOOL_OPEN.length, j) : text.slice(bi + TOOL_OPEN.length)).trim();
    const m = /^([a-z_][a-z0-9_]*)\s*([\s\S]*)$/i.exec(seg);
    if (!m) return null;
    let args = {};
    if (m[2]) { const lj = looseJSON(m[2]); if (lj) args = lj; else { const mm = /"(?:expr|e|code|q|prompt|path|query)"\s*:\s*"([\s\S]*?)"/.exec(m[2]); if (mm) args = { expr: mm[1], code: mm[1], q: mm[1], prompt: mm[1], path: mm[1], query: mm[1] }; } }
    return { name: m[1], args, callStart: bi, closed: j >= 0, fmt: 'byt' };
  }

  /* ------------------------------------------------------------------
   * 9f · VERIFICADOR — ejecuta el código antes de entregarlo (JS)
   *      y pase de autocrítica en modo profundo.
   * ------------------------------------------------------------------ */
  function extractCodeBlocks(text) {
    const out = []; const re = /```(\w+)?\n([\s\S]*?)```/g; let m;
    while ((m = re.exec(text))) out.push({ lang: (m[1] || '').toLowerCase(), code: m[2], raw: m[0] });
    return out;
  }
  function isRunnableJS(b) {
    if (!/^(js|javascript|node|mjs|)$/.test(b.lang)) return false;
    if (b.code.length > 6000) return false;
    if (/\b(require|import\s|export\s|document\.|window\.|localStorage|process\.|fs\.|fetch\(|alert\()/.test(b.code)) return false;
    return true;
  }
  async function verifyCodeBlocks(text) {
    const blocks = extractCodeBlocks(text).filter(isRunnableJS).slice(0, 2);
    if (!blocks.length) return { checked: 0, failed: null };
    for (const b of blocks) {
      const r = await runJS(b.code, 3500);
      if (!r.ok && !/timeout/.test(r.error || '')) return { checked: blocks.length, failed: { block: b, error: r.error } };
    }
    return { checked: blocks.length, failed: null };
  }

  /* ------------------------------------------------------------------
   * 9g · RAG LOCAL — conocimiento FUERA del modelo, dentro del
   *      dispositivo. Embeddings hash 384d (0 descargas, offline)
   *      + IndexedDB. Híbrido con memory_v2 del servidor si hay red.
   * ------------------------------------------------------------------ */
  const RAG_DIM = 384;
  function fnv1a(str) { let h = 0x811c9dc5; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = (h * 0x01000193) >>> 0; } return h >>> 0; }
  function hashEmbed(text) {
    const v = new Float32Array(RAG_DIM);
    const t = String(text || '').toLowerCase();
    const words = t.split(/[^a-z0-9áéíóúñüàèìòù_.]+/).filter(w => w.length > 1).slice(0, 400);
    const grams = words.slice();
    for (let i = 0; i < words.length - 1; i++) grams.push(words[i] + '»' + words[i + 1]);
    const chars = t.replace(/\s+/g, ' ');
    for (let i = 0; i + 3 <= Math.min(chars.length, 600); i += 2) grams.push('#' + chars.slice(i, i + 3)); // trigramas: capta código/identificadores
    for (const g of grams) { const h = fnv1a(g); const idx = h % RAG_DIM; v[idx] += ((h >>> 13) & 1) ? 1 : -1; }
    let n = 0; for (let i = 0; i < RAG_DIM; i++) n += v[i] * v[i];
    n = Math.sqrt(n) || 1;
    for (let i = 0; i < RAG_DIM; i++) v[i] /= n;
    return v;
  }
  const cosine = (a, b) => { let s = 0; for (let i = 0; i < RAG_DIM; i++) s += a[i] * b[i]; return s; };
  // Almacén: IndexedDB con fallback en memoria (entornos sin IDB / tests)
  let _ragMem = [];  // fallback + espejo de trabajo
  let _ragDB = null, _ragLoaded = false;
  function ragOpen() {
    return new Promise((resolve) => {
      if (_ragDB || typeof indexedDB === 'undefined' || !indexedDB.open) return resolve(_ragDB);
      try {
        const req = indexedDB.open('bytgon_rag_v1', 1);
        req.onupgradeneeded = () => { try { req.result.createObjectStore('mem', { keyPath: 'id' }); } catch {} };
        req.onsuccess = () => { _ragDB = req.result; resolve(_ragDB); };
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  async function ragLoadAll() {
    if (_ragLoaded) return _ragMem;
    const db = await ragOpen();
    if (db) {
      try {
        _ragMem = await new Promise((res) => { const tx = db.transaction('mem', 'readonly').objectStore('mem').getAll(); tx.onsuccess = () => res(tx.result || []); tx.onerror = () => res([]); });
        _ragMem.forEach(r => { if (Array.isArray(r.vec)) r.vec = Float32Array.from(r.vec); });
      } catch { _ragMem = []; }
    }
    _ragLoaded = true;
    return _ragMem;
  }
  async function localRemember(text, meta = {}) {
    text = String(text || '').trim().slice(0, 1200);
    if (text.length < 12) return null;
    await ragLoadAll();
    const vec = hashEmbed(text);
    for (const r of _ragMem) { if (cosine(vec, r.vec) > 0.93) return r.id; } // dedupe semántico
    const rec = { id: 'r' + now().toString(36) + Math.random().toString(36).slice(2, 6), text, vec, ts: now(), kind: meta.kind || 'fact', source: meta.source || 'chat' };
    _ragMem.push(rec);
    if (_ragMem.length > 4000) _ragMem.splice(0, _ragMem.length - 4000);
    const db = await ragOpen();
    if (db) { try { db.transaction('mem', 'readwrite').objectStore('mem').put({ ...rec, vec: Array.from(rec.vec) }); } catch {} }
    return rec.id;
  }
  async function localRecall(q, k = 4) {
    await ragLoadAll();
    if (!_ragMem.length) return [];
    const qv = hashEmbed(q);
    return _ragMem.map(r => ({ r, s: cosine(qv, r.vec) })).filter(x => x.s > 0.12)
      .sort((a, b) => b.s - a.s).slice(0, k).map(x => x.r.text);
  }
  async function hybridRecall(q, k = 6) {
    const [loc, srv] = await Promise.all([
      localRecall(q, Math.ceil(k / 2)).catch(() => []),
      (hooks.recall ? withTimeout(hooks.recall(q), 3500, 'recall').catch(() => []) : Promise.resolve([]))
    ]);
    const seen = new Set(), out = [];
    for (const t of [...(srv || []).map(h => String(h.text || h)), ...loc]) {
      const key = t.slice(0, 60);
      if (t.length > 10 && !seen.has(key)) { seen.add(key); out.push(t.slice(0, 280)); }
      if (out.length >= k) break;
    }
    return out;
  }
  async function ragStats() { await ragLoadAll(); return { count: _ragMem.length, idb: !!_ragDB }; }
  async function ragClear() { _ragMem = []; _ragLoaded = true; const db = await ragOpen(); if (db) { try { db.transaction('mem', 'readwrite').objectStore('mem').clear(); } catch {} } }
  // Destilación: extrae hechos reutilizables del intercambio (aprendizaje local sin reentrenar)
  async function distillLearn(model, q, a, signal) {
    try {
      const r = await chat({
        model, signal, temperature: 0, max_tokens: 90,
        messages: [
          { role: 'system', content: 'Extrae 1-3 datos/técnicas REUTILIZABLES en el futuro de este intercambio. Una por línea empezando con "- ". Si no hay nada reutilizable responde exactamente: NADA' },
          { role: 'user', content: ('P: ' + q.slice(0, 500) + '\nR: ' + a.slice(0, 900)) }
        ]
      });
      const t = (r.text || '').trim();
      if (!t || /^NADA/i.test(t)) return 0;
      let saved = 0;
      for (const line of t.split('\n').map(s => s.replace(/^[-•]\s*/, '').trim()).filter(s => s.length > 15).slice(0, 3)) {
        if (await localRemember(line, { kind: 'fact', source: 'destilado' })) saved++;
      }
      return saved;
    } catch { return 0; }
  }
  async function seedDocs() { // indexa la base de conocimiento del repo (offline después)
    try {
      for (const f of ['/models/bytgon-cc/persona.md', '/models/bytgon-cc/MODELCARD.md']) {
        const r = await fetch(f, { cache: 'force-cache' }); if (!r.ok) continue;
        const t = await r.text();
        for (const chunk of t.split(/\n{2,}/).map(s => s.trim()).filter(s => s.length > 80).slice(0, 20)) await localRemember(chunk, { kind: 'doc', source: f });
      }
    } catch {}
  }

  /* ------------------------------------------------------------------
   * 9h · GRAN VENTANA EMULADA — compresión de historial largo
   * ------------------------------------------------------------------ */
  const _histSummaries = new Map();
  async function compressHistory(model, convo, signal) {
    const totalChars = convo.reduce((n, m) => n + (m.content || '').length, 0);
    if (convo.length <= 13 || totalChars < 16000) return { convo, summary: '' };
    const keep = convo.slice(-12);
    const old = convo.slice(0, -12);
    const key = old.length + ':' + fnv1a(old.map(m => m.content).join('|').slice(0, 2000));
    if (_histSummaries.has(key)) return { convo: keep, summary: _histSummaries.get(key) };
    let summary = '';
    try {
      const r = await chat({
        model, signal, temperature: 0, max_tokens: 140,
        messages: [
          { role: 'system', content: 'Resume esta conversación previa en ≤6 líneas ultradensas con TODO dato que pueda necesitarse después (nombres, decisiones, código clave, preferencias). Sin introducción.' },
          { role: 'user', content: old.map(m => (m.role === 'user' ? 'U: ' : 'A: ') + m.content.slice(0, 500)).join('\n').slice(0, 3800) }
        ]
      });
      summary = (r.text || '').trim().slice(0, 900);
      if (summary) _histSummaries.set(key, summary);
    } catch {}
    return { convo: keep, summary };
  }

  /* ------------------------------------------------------------------
   * 9i · ROUTER COGNITIVO — el cerebro del Bytgon OS
   *      Decide: variante, presupuesto TTC, expertos, council y tools.
   * ------------------------------------------------------------------ */
  async function routeQuery({ model, q, opts }) {
    const { score, domain } = estimateDifficulty(q);
    const budget = budgetFor(score, opts, device.tier);
    // Especialista: si es código y el usuario está en un bytgon genérico, cambia a coder SOLO si ya está descargado (respeta su elección)
    let variant = model;
    const entry = catById(model);
    if (entry && entry.kind === 'bytgon' && domain === 'code' && !/coder/.test(model)) {
      try { if (await isCached('bytgon-coder')) variant = 'bytgon-coder'; else if (await isCached('bytgon-cc-coder')) variant = 'bytgon-cc-coder'; } catch {}
    }
    // Expertos: hasta 2 según dominio + presupuesto
    const experts = budget.mode === 'instant' ? [] :
      Object.entries(EXPERTS).filter(([, e]) => e.domains.includes(domain)).map(([id]) => id).slice(0, 2);
    const councilMode = typeof opts.council === 'boolean' ? (opts.council ? 'auto' : 'off') : (opts.council || 'auto');
    const useCouncil = councilMode === 'off' ? false : councilMode === 'max' ? true : (budget.councilEligible && score >= 0.5);
    const isBytgon = !!(entry && entry.kind === 'bytgon');
    return { variant, domain, score, budget, experts, useCouncil, councilMode,
      // v54: los modelos Bytgon son AGENTES: herramientas SIEMPRE (0 límites).
      // Los OSS sueltos mantienen el gating por dominio para no gastar contexto.
      useTools: opts.tools !== false && (isBytgon || (budget.mode !== 'instant' && (domain === 'code' || domain === 'math' || score > 0.6))),
      useVerify: opts.verify !== false && domain === 'code' && budget.mode !== 'instant' };
  }

  /* ------------------------------------------------------------------
   * 10 · Hooks (los conecta admin.html: memoria, council, aprendizaje)
   * ------------------------------------------------------------------ */
  const hooks = {
    authedFetch: null,       // (url, opts) => Response con auth Firebase
    recall: null,            // async (q) => [{text, layer, score}...]
    consult: null,           // async (q) => string  (modelo grande / council)
    consultMany: null,       // v53: async (q, n) => string[]  (varios miembros del council en paralelo)
    learn: null,             // async (q, a) => void (memoria episódica)
    persona: null,           // async () => string  (persona.md del repo)
    envTools: null,          // v54: async () => [{name,description,parameters}]  (ARSENAL completo del entorno Bytgon)
    runEnvTool: null,        // v54: async (name, args) => any                    (ejecuta una herramienta del arsenal)
    describeImage: null      // v54: async (dataUrlOrUrl, prompt?) => string      (VISIÓN real vía modelo multimodal)
  };
  function setHooks(h) { Object.assign(hooks, h || {}); }

  let _personaCache = null;
  async function getPersona() {
    if (_personaCache) return _personaCache;
    try { if (hooks.persona) { const p = await withTimeout(hooks.persona(), 4000, 'persona'); if (p && p.length > 60) { _personaCache = p; return p; } } } catch {}
    _personaCache = PERSONA;
    return PERSONA;
  }

  /* ------------------------------------------------------------------
   * 11 · BYTGON CC — pipeline cognitivo Bytgon OS (v53)
   * ------------------------------------------------------------------
   * Usuario → Router (dominio+dificultad) → Memoria híbrida → Plan
   *   → [Council paralelo] → Generación streaming (+herramientas)
   *   → Verificador (ejecuta código) → Autocrítica (profundo)
   *   → Fusión council → Aprendizaje destilado.
   * Todo con presupuesto TTC adaptativo. Cualquier capa que falle se
   * omite sola: la respuesta SIEMPRE sale.
   * ------------------------------------------------------------------ */
  async function bytgonChat({ model, messages, onToken, onPhase, signal, temperature, attachments }) {
    const opts = getOpts();
    const userMsg = [...messages].reverse().find(m => m.role === 'user');
    const q = userMsg ? String(userMsg.content || '') : '';
    const phase = (layer, text) => { try { onPhase && onPhase({ layer, text }); } catch {} };
    const stats = { passes: 0, toolCalls: 0, verified: false, learned: 0, council: 0, mode: 'instant', domain: 'general' };
    const aborted = () => !!(signal && signal.aborted);

    /* ── ROUTER (Bytgon OS): decide TODO el presupuesto cognitivo ── */
    const route = await routeQuery({ model: model || recommendedModel(), q, opts });
    stats.mode = route.budget.mode; stats.domain = route.domain;
    /* ── v54 · VISIÓN: si el mensaje trae imágenes, un modelo multimodal las
     * describe con detalle y la descripción entra al contexto → el modelo
     * local "ve" de verdad. También puede pedir más con vision_describe. ── */
    let visionBlock = '';
    const imgs = (attachments || []).filter(a => a && (a.dataUrl || a.url) && /image/i.test(a.type || a.mime || 'image')).slice(0, 3);
    if (imgs.length && hooks.describeImage) {
      phase('vision', '👁 Analizando ' + imgs.length + ' imagen(es) con visión real…');
      const descs = [];
      for (let i = 0; i < imgs.length; i++) {
        try { const d = await withTimeout(hooks.describeImage(imgs[i].dataUrl || imgs[i].url, q.slice(0, 300)), 45000, 'vision'); if (d) descs.push((imgs.length > 1 ? (i + 1) + ') ' : '') + String(d).slice(0, 1800)); }
        catch (e) { descs.push((i + 1) + ') (no pude verla: ' + String(e.message || e).slice(0, 60) + ')'); }
      }
      if (descs.length) { visionBlock = descs.join('\n'); phase('vision', '👁 Imágenes comprendidas ✓'); }
    }
    if (route.variant !== model) phase('router', '🧭 Dominio ' + route.domain + ' → especialista ' + route.variant);
    phase('router', `🧭 ${route.domain} · dificultad ${(route.score * 100) | 0}% · modo ${route.budget.mode === 'instant' ? '⚡ directo' : route.budget.mode === 'think' ? '🤔 pensar' : '🧠 profundo'}`);
    const useModel = route.variant;

    /* ── L2 · Memoria híbrida (local RAG + memory_v2 del servidor) ── */
    let memBlock = '';
    if (q && route.budget.mode !== 'instant') {
      try {
        const hits = await hybridRecall(q, 6);
        if (hits.length) { memBlock = hits.map(h => '• ' + h).join('\n'); phase('memoria', `🧠 ${hits.length} recuerdos (local+repo)`); }
      } catch { phase('memoria', '🧠 memoria no disponible (sigo sin ella)'); }
    }

    /* ── L4 · Council en PARALELO (no bloquea nada) ── */
    let consultP = null;
    if (route.useCouncil && navigator.onLine && q && (hooks.consultMany || hooks.consult)) {
      const n = route.councilMode === 'max' ? 3 : 1;
      phase('council', n > 1 ? `🛰 Council: consultando a ${n} modelos grandes en paralelo…` : '🛰 Consultando al council en paralelo…');
      consultP = (async () => {
        try {
          if (hooks.consultMany && n > 1) return await withTimeout(hooks.consultMany(q, n), 35000, 'council');
          const one = await withTimeout(hooks.consult(q), 30000, 'consult');
          return one ? [one] : [];
        } catch { return []; }
      })();
    }

    /* ── L3 · Plan interno oculto (TTC: solo si el presupuesto lo pide) ── */
    const persona = await getPersona();
    let plan = '';
    if (route.budget.planTokens > 0 && !aborted()) {
      phase('plan', '🧩 Trazando plan interno (' + route.budget.planTokens + ' tok)…');
      try {
        const r = await chat({
          model: useModel, signal, temperature: 0.2, max_tokens: route.budget.planTokens,
          onProgress: (p) => phase('descarga', p.text || ''),
          messages: [
            { role: 'system', content: 'Eres el planificador interno de Bytgon CC. Devuelve SOLO un plan de 3-7 pasos ultracompactos (una línea por paso) para resolver de forma EXCELENTE. Si es código: incluye casos borde y cómo verificar. Si es matemáticas: método y comprobación. Sin introducción ni cierre.' },
            { role: 'user', content: q.slice(0, 1400) + (memBlock ? '\n\n[Datos que ya sé]\n' + memBlock.slice(0, 500) : '') }
          ]
        });
        plan = (r.text || '').trim().slice(0, 800);
        stats.passes++;
      } catch { /* el plan es opcional */ }
    }

    /* ── v54 · Historial con PRESUPUESTO REAL de la ventana efectiva ──
     * Antes se truncaba a 4000 chars/msg y ~12 turnos fijos → el modelo
     * "olvidaba" el mensaje anterior. Ahora el presupuesto sale de la
     * ventana efectiva del modelo/dispositivo y lo viejo se comprime. */
    const resNow = resolveModel(useModel);
    const effCtx = effectiveCtx(resNow.entry || resNow.baseId, resNow.runtime);
    stats.ctx = effCtx;
    const budgetChars = Math.max(6000, Math.floor((effCtx - route.budget.maxTokens - 1400) * 3.2)); // 1400≈system
    const perMsgCap = Math.max(3000, Math.floor(budgetChars / 6));
    let convo = messages.filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ role: m.role, content: String(m.content || '').slice(0, perMsgCap) }));
    while (convo.length > 2 && convo.reduce((n, m) => n + m.content.length, 0) > budgetChars) convo.shift();
    let convSummary = '';
    if (route.budget.mode !== 'instant') {
      try { const c = await compressHistory(useModel, convo, signal); convo = c.convo; convSummary = c.summary; if (convSummary) { phase('memoria', '🗜 Historial largo comprimido (ventana virtual)'); stats.passes++; } } catch {}
    }

    /* ── v54 · Arsenal: catálogo fusionado (local + entorno Bytgon) ── */
    let TOOLSET = TOOLS, envCount = 0;
    if (route.useTools) {
      try { TOOLSET = await mergedTools(); envCount = (_envCat || []).length; if (envCount) phase('tools', '🛠 Arsenal conectado: ' + envCount + ' herramientas del entorno + 4 locales'); } catch {}
    }

    /* ── Expertos: playbooks del dominio (módulos instalables) ── */
    let expertBlock = '';
    if (route.experts.length) {
      const texts = (await Promise.all(route.experts.map(loadExpert))).filter(Boolean);
      if (texts.length) { expertBlock = texts.join('\n---\n').slice(0, 3200); phase('expertos', '🧩 Expertos activos: ' + route.experts.join(' + ')); }
    }

    /* ── L0+L1 · SYSTEM compuesto ── */
    const sys = [
      persona,
      `Fecha: ${new Date().toLocaleDateString()} · Dispositivo: tier ${device.tier}${device.webgpu ? ' · WebGPU' : ' · WASM'}${device.tps ? ' · ' + device.tps.toFixed(0) + ' tok/s' : ''}.`,
      expertBlock ? '[EXPERTO ' + route.domain.toUpperCase() + ']\n' + expertBlock : '',
      memBlock ? '[MEMORIA BYTGON]\n' + memBlock : '',
      convSummary ? '[RESUMEN CONVERSACIÓN PREVIA]\n' + convSummary : '',
      visionBlock ? '[IMÁGENES ADJUNTAS — YA VISTAS POR TU VISIÓN]\n' + visionBlock : '',
      plan ? '[PLAN]\n' + plan : '',
      route.useTools ? toolsSystemBlock(TOOLSET, envCount) : ''
    ].filter(Boolean).join('\n\n');

    /* ── NÚCLEO · generación streaming con bucle de herramientas ──
     * El modelo puede emitir ⟦tool:x {…}⟧ y detenerse (stop-seq);
     * ejecutamos y continúa. Los tokens de la llamada se RETIENEN
     * (no se muestran); el resto streamea normal.                    */
    phase('nucleo', '🐉 Bytgon CC generando…');
    let visible = '', held = '';
    const emit = (d) => { visible += d; onToken && onToken(d); };
    const guardedToken = (d) => {
      held += d;
      const oi = Math.max(held.lastIndexOf(TOOL_OPEN), held.lastIndexOf('<tool_call'), held.lastIndexOf('<tool_c') === held.length - 7 ? held.length - 7 : -1);
      if (oi < 0) {
        // cola parcial que PODRÍA ser el inicio de un marcador: retenla, suelta el resto
        const tail = Math.max(held.lastIndexOf('<'), held.lastIndexOf('\u27E6'));
        if (tail >= 0) {
          const frag = held.slice(tail);
          if (frag.length <= 11 && ('<tool_call>'.startsWith(frag) || TOOL_OPEN.startsWith(frag))) { emit(held.slice(0, tail)); held = frag; return; }
        }
        emit(held); held = ''; return;
      }
      if (oi > 0) { emit(held.slice(0, oi)); held = held.slice(oi); }
      // retiene la posible llamada; si crece demasiado sin cerrar y no parece tool, libérala
      if (held.length > 260 && !held.includes(TOOL_CLOSE) && !held.includes('</tool_call>') && !/^(\u27E6tool:[a-z_]+\s*\{|<tool_call>\s*\{)/.test(held)) { emit(held); held = ''; }
    };
    const runMsgs = [{ role: 'system', content: sys }, ...convo];
    let mainStats = null, wasAborted = false;
    const maxLoops = route.useTools ? 6 : 0;
    for (let loop = 0; ; loop++) {
      const r = await chat({
        model: useModel, signal, temperature: temperature ?? (route.domain === 'code' || route.domain === 'math' ? 0.35 : 0.6),
        max_tokens: route.budget.maxTokens,
        onToken: route.useTools ? guardedToken : (d) => emit(d),
        onProgress: (p) => phase('descarga', p.text || ''),
        stop: route.useTools ? [TOOL_CLOSE, '</tool_call>'] : undefined,
        messages: runMsgs
      });
      stats.passes++; mainStats = r.stats; wasAborted = r.aborted;
      let call = route.useTools ? parseToolCall(r.text) : null;
      if (call && !TOOLSET[call.name]) call = null;
      if (!call || loop >= maxLoops || aborted()) { if (held && !call) { emit(held); held = ''; } break; }
      held = ''; // descarta los tokens de la llamada retenidos
      phase('tools', '🛠 ' + call.name + '(' + JSON.stringify(call.args).slice(0, 70) + ')…');
      let feed, show = '';
      try {
        const tdef = TOOLSET[call.name];
        const raw = await withTimeout(tdef.run(call.args), tdef.env ? 120000 : 9000, 'tool');
        if (tdef.env) { const pp = envToolResultToText(call.name, raw); feed = pp.feed; show = pp.show; }
        else feed = String(raw);
      } catch (e) { feed = 'ERROR herramienta: ' + String(e.message || e).slice(0, 300); }
      stats.toolCalls++;
      phase('tools', '🛠 ' + call.name + ' → ' + String(feed).slice(0, 80));
      if (show) emit(show); // imágenes generadas/vistas aparecen EN el chat al instante
      const echo = call.fmt === 'qwen'
        ? '<tool_call>' + JSON.stringify({ name: call.name, arguments: call.args }) + '</tool_call>'
        : TOOL_OPEN + call.name + ' ' + JSON.stringify(call.args) + TOOL_CLOSE;
      runMsgs.push({ role: 'assistant', content: r.text.slice(0, call.callStart) + echo });
      runMsgs.push({ role: 'user', content: '[RESULTADO ' + call.name + ']\n' + String(feed).slice(0, 2600) + '\n\nContinúa tu respuesta desde donde ibas, integrando este resultado con naturalidad. No repitas lo ya dicho ni menciones el protocolo de herramientas.' });
    }
    let finalText = visible;

    /* ── VERIFICADOR · ejecuta el código entregado; si falla, autocorrige ── */
    if (route.useVerify && !wasAborted && !aborted() && finalText.includes('```')) {
      try {
        phase('verifica', '🔬 Ejecutando tu código en sandbox para verificarlo…');
        const v = await verifyCodeBlocks(finalText);
        if (v.failed) {
          phase('verifica', '🔬 Falló: ' + String(v.failed.error).slice(0, 70) + ' → autocorrigiendo…');
          const fix = await chat({
            model: useModel, signal, temperature: 0.2, max_tokens: Math.min(route.budget.maxTokens, 900),
            messages: [
              { role: 'system', content: 'Corriges tu propio código. Devuelve SOLO el bloque de código corregido completo (```lang\\n…```), sin explicación.' },
              { role: 'user', content: 'Este código lanzó un error al ejecutarse:\n```\n' + v.failed.block.code.slice(0, 3000) + '\n```\nERROR: ' + v.failed.error + '\n\nDevuélvelo corregido.' }
            ]
          });
          stats.passes++;
          const fixed = extractCodeBlocks(fix.text || '')[0];
          if (fixed && isRunnableJS(fixed)) {
            const v2 = await runJS(fixed.code, 3500);
            if (v2.ok) {
              finalText = finalText.replace(v.failed.block.raw, fixed.raw);
              const note = '\n\n🔬 *Código verificado en sandbox (autocorregido antes de entregarte).*';
              finalText += note; onToken && onToken('\n\n[🔬 código autocorregido y verificado]');
              stats.verified = true;
              phase('verifica', '🔬 ✅ Autocorregido y verificado');
            }
          }
        } else if (v.checked > 0) { stats.verified = true; phase('verifica', '🔬 ✅ Código ejecutado sin errores (' + v.checked + ' bloque/s)'); }
      } catch {}
    }

    /* ── AUTOCRÍTICA (solo modo profundo): última pasada de control ── */
    if (route.budget.critique && !wasAborted && !aborted() && finalText.length > 200) {
      try {
        phase('critica', '🔍 Pase de autocrítica…');
        const c = await chat({
          model: useModel, signal, temperature: 0, max_tokens: 130,
          messages: [
            { role: 'system', content: 'Revisa críticamente esta respuesta buscando ERRORES OBJETIVOS (cálculo, lógica, código, datos). Si está correcta responde exactamente: OK. Si hay errores, lista SOLO las correcciones en ≤3 líneas.' },
            { role: 'user', content: 'Pregunta: ' + q.slice(0, 400) + '\n\nRespuesta:\n' + finalText.slice(0, 2400) }
          ]
        });
        stats.passes++;
        const crit = (c.text || '').trim();
        if (crit && !/^OK\b/i.test(crit) && crit.length > 20 && crit.length < 500) {
          const add = '\n\n🔍 *Corrección tras autocrítica:*\n' + crit;
          finalText += add; onToken && onToken(add);
        }
      } catch {}
    }

    /* ── L4b · FUSIÓN del council (solo si llegó Y aporta) ── */
    if (consultP && !wasAborted && !aborted()) {
      const insights = (await consultP) || [];
      const valid = insights.filter(t => t && t.length > 60);
      stats.council = valid.length;
      if (valid.length) {
        try {
          const judge = await chat({
            model: useModel, signal, temperature: 0.3, max_tokens: 240,
            messages: [
              { role: 'system', content: 'Comparas tu respuesta con notas de modelos mayores del COUNCIL. Si añaden correcciones o datos VALIOSOS que faltan, devuelve SOLO esas mejoras en 1-4 viñetas breves, integradas y en el idioma del usuario. Si no aportan nada nuevo, responde exactamente: NO_MEJORAS' },
              { role: 'user', content: 'Pregunta: ' + q.slice(0, 600) + '\n\nMi respuesta:\n' + finalText.slice(0, 1800) + '\n\n' + valid.map((t, i) => '[COUNCIL ' + (i + 1) + ']\n' + String(t).slice(0, 1100)).join('\n\n') }
            ]
          });
          stats.passes++;
          const extra = (judge.text || '').trim();
          if (extra && !/^NO_MEJORAS/i.test(extra)) {
            const add = '\n\n— 🛰 *Afinado con el council (' + valid.length + '):*\n' + extra;
            finalText += add; onToken && onToken(add);
            phase('council', '🛰 Council integrado: mejoras añadidas');
          } else phase('council', '🛰 Council coincide: la respuesta local ya era sólida ✅');
        } catch {}
      }
    }

    /* ── L5 · APRENDIZAJE: destilado local + memoria del repo ── */
    if (opts.learn !== false && finalText.length > 80 && !wasAborted && !aborted()) {
      phase('aprende', '📈 Consolidando lo aprendido (local + repo)…');
      (async () => {
        try { stats.learned = await distillLearn(useModel, q, finalText); } catch {}
        try { await localRemember('P: ' + q.slice(0, 300) + '\nR: ' + finalText.slice(0, 600), { kind: 'exchange' }); } catch {}
        try { hooks.learn && hooks.learn(q, finalText).catch(() => {}); } catch {}
      })();
    }

    const outStats = { ...(mainStats || {}), ...stats };
    return { text: finalText, aborted: wasAborted, stats: outStats, route: { domain: route.domain, mode: route.budget.mode, variant: useModel } };
  }

  /* ------------------------------------------------------------------
   * 12 · init + export
   * ------------------------------------------------------------------ */
  let _initPromise = null;
  async function init() {
    if (_initPromise) return _initPromise;   // v65.1: idempotente (init global + panel no se pisan)
    _initPromise = _initReal();
    return _initPromise;
  }
  async function _initReal() {
    await detectDevice();
    requestPersistentStorage();
    // Sanea el registro contra la caché real (fix "¿terminó de descargar?")
    (async () => {
      try {
        const reg = registry(); let changed = false;
        for (const [id, meta] of Object.entries(reg.models)) {
          if (meta.runtime !== 'webgpu') continue;
          // verificación perezosa: solo si la lib ya está en memoria (0 coste de red)
          if (_webllm && _webllm.hasModelInCache && !(await _webllm.hasModelInCache(id, mlcAppConfig()))) { delete reg.models[id]; changed = true; }
        }
        if (changed) lsSet(LS_REG, reg);
      } catch {}
    })();
    // v53: siembra la base de conocimiento local (persona+card) y reanuda Grid si estaba compartiendo
    (async () => { try { await seedDocs(); } catch {} })();
    try { const o = getOpts(); if (o.gridShare && navigator.onLine) gridShareStart({ hours: o.gridHours || 2 }); } catch {}
    return device;
  }

  function getOpts() {
    const o = lsGet(LS_OPTS, {});
    // Migración v52→v53: council booleano → modo
    if (typeof o.council === 'boolean') o.council = o.council ? 'auto' : 'off';
    return {
      council: 'auto', learn: true, vpsPreferred: false,
      ttc: 'auto', tools: true, verify: true,
      gridUse: false, gridPreferred: false, gridShare: false, gridHours: 2,
      ...o
    };
  }
  function setOpts(patch) { lsSet(LS_OPTS, { ...lsGet(LS_OPTS, {}), ...(patch || {}) }); }

  window.BytgonLocal = {
    VERSION: '54.0',
    CATALOG, PERSONA, device, EXPERTS,
    init, setHooks, getOpts, setOpts,
    resolveModel, recommendedModel, quantAdjust,
    chat, bytgonChat,
    download, deleteModel, clearAllLocal, isCached, storageInfo, listAllMLC,
    serverStatus,
    // v53 · Bytgon OS
    estimateDifficulty, budgetFor, routeQuery,                 // router + TTC
    listModules, installModule, uninstallModule, loadExpert,   // módulos expertos
    safeCalc, runJS, TOOLS, parseToolCall,                     // herramientas locales
    verifyCodeBlocks, extractCodeBlocks,                       // verificador
    localRemember, localRecall, hybridRecall, ragStats, ragClear, hashEmbed, // RAG local
    effectiveCtx, cacheBackend, setCacheBackend, envCatalog,                  // v54: ventana real, backend de caché, arsenal
    grid: { status: gridStatus, start: gridShareStart, stop: gridShareStop, chat: gridChat, state: GRID,
            announce: gridAnnounce, capacity: gridCapacity, resources: deviceResources, // v65 federado
            setNodeName: (n) => { try { lsSet('bytgon_node_name', String(n || '').slice(0, 40)); } catch {} } },
    unload: async () => { if (_engine) { try { await _engine.unload(); } catch {} _engine = null; _engineModel = null; } }
  };
})();
