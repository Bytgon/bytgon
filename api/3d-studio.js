// api/3d-studio.js
// ============================================================================
// BYTGON 3D STUDIO — backend (v52.0)
// El estudio 3D de Bytgon: colaborativo humano + agente.
// Escenas 3D declarativas (objetos, materiales, luces, personajes riggeados,
// animaciones, keyframes) que el usuario edita en 3d-studio.html y el agente
// edita al milímetro con operaciones quirúrgicas (action=project_ops)
// + describe + control de revisiones (mismo patrón que music/image-studio.js).
//
// Incluye además:
//   · Generación IA texto→3D e imagen→3D multi-proveedor con fallback:
//     Meshy → Tripo → Hyper3D/Rodin → Stability (Fast 3D, imagen) → Replicate.
//     Sin ninguna key: fallback "local" → el Studio construye el modelo con su
//     generador procedural (casa, árbol, cohete, robot, ciudad, bosque… con seed).
//   · Biblioteca de assets: catálogo curado de modelos GLB libres (Khronos
//     Sample Assets — pato, zorro animado, casco, CesiumMan riggeado…),
//     importación de CUALQUIER GLB por URL al repo, y assets del proyecto.
//   · Personajes (esqueleto compatible con Mixamo): el doc guarda characters con clip de la
//     biblioteca de animaciones (walk/run/jump/dance/punch…) que la UI
//     reproduce; el agente los añade y anima con ops.
//
// Persistencia (GitHub repo, igual patrón que music-studio.js):
//   3d/projects/<id>.json   → documento del proyecto
//   assets/3d/models/*      → GLB importados/generados  (servibles vía /api/asset)
//   assets/3d/textures/*    → imágenes para relieve/extrusión/texturas
//   assets/3d/renders/*     → renders PNG exportados desde el Studio
//
// Auth: Firebase bearer + ADMIN_EMAILS (idéntico al resto de endpoints).
//
// POST /api/3d-studio { action, ... } — acciones:
//   ping
//   providers {user_keys?} | provider_test {provider, api_key?, user_keys?}
//   project_list | project_get {id, brief?} | project_describe {id}
//   project_create {name?, template?}
//   project_save {id, project, if_rev?, note?}   (UI: documento completo)
//   project_ops {id, ops:[...], if_rev?}          (agente: quirúrgico)
//   project_delete {id} | project_duplicate {id, name?}
//   ops_help
//   library_list {dirs?, limit?} | library_save {path?, base64|data_url, message?}
//   library_delete {path}
//   asset_catalog                      → catálogo curado de GLB libres
//   asset_import {url, name?, folder?} → descarga un GLB/imagen al repo
//   gen3d {prompt?, image?(path|url|dataURL), provider?, art_style?,
//          save_to?, user_keys?, insert_into_project?, at?}
//        → guarda el GLB en assets/3d/models/ y (opcional) lo inserta en escena.
//        Si ningún proveedor tiene key → {local:true, spec:{gen,seed,params}}
//        para que el Studio lo construya proceduralmente al instante.
//   gen3d_status {provider, task, user_keys?}  (para sondeos largos desde la UI)
// ============================================================================

import crypto from 'node:crypto';
import zlib from 'node:zlib'; // v55.1 fix: era require('zlib') (CommonJS) y este módulo es ESM

/* ====================== Firebase token verifier (mirror music-studio.js) */
const JWKS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let _jwksCache = { at: 0, keys: {} };
async function _getJwks() {
  if (Date.now() - _jwksCache.at < 60*60*1000 && Object.keys(_jwksCache.keys).length) return _jwksCache.keys;
  const r = await fetch(JWKS_URL); const k = await r.json();
  _jwksCache = { at: Date.now(), keys: k }; return k;
}
function _b64uDecode(s){ s = s.replace(/-/g,'+').replace(/_/g,'/'); while (s.length % 4) s += '='; return Buffer.from(s, 'base64'); }
async function verifyFirebaseIdToken(idToken, projectId) {
  const [h, p, s] = String(idToken||'').split('.');
  if (!h || !p || !s) throw new Error('Bad token');
  const head = JSON.parse(_b64uDecode(h).toString('utf8'));
  const payload = JSON.parse(_b64uDecode(p).toString('utf8'));
  const jwks = await _getJwks(); const cert = jwks[head.kid];
  if (!cert) throw new Error('No matching key');
  const pubKey = crypto.createPublicKey(cert);
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${h}.${p}`), pubKey, _b64uDecode(s));
  if (!ok) throw new Error('Bad signature');
  if (payload.aud !== projectId) throw new Error('Bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new Error('Bad issuer');
  if (Math.floor(Date.now()/1000) > payload.exp) throw new Error('Token expired');
  return payload;
}

/* ====================== GitHub helpers (self-contained, mirror music-studio.js) */
async function gh(path, { method='GET', body, token, raw } = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': raw ? 'application/vnd.github.raw' : 'application/vnd.github+json',
      'User-Agent': 'bytgon-3d-studio',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  if (raw && r.ok) return Buffer.from(await r.arrayBuffer());
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) {
    const msg = typeof data==='string' ? data.slice(0,300) : (data?.message || JSON.stringify(data).slice(0,300));
    const e = new Error(`GitHub ${method} ${path} -> ${r.status}: ${msg}`);
    e.status = r.status;
    throw e;
  }
  return data;
}
/* v55.1 fix: aquí había `const crypto = require('crypto')` — redeclaraba el
   import de la línea 51 y `require` no existe en ESM → el módulo no cargaba y
   tumbaba TODO admin-ai.js (HTTP 500 en el chat) por la cadena de imports. */
const ghEnc = p => encodeURIComponent(p).replace(/%2F/g,'/');
async function ghGetSha(repo, branch, path, token) {
  try { const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token }); return d.sha || null; }
  catch (e) { if (e.status === 404) return null; throw e; }
}
async function ghWriteB64(repo, branch, path, contentB64, msg, token) {
  const sha = await ghGetSha(repo, branch, path, token);
  return gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'PUT', token, body: {
    message: msg, branch, content: contentB64, ...(sha?{sha}:{})
  }});
}
async function ghWriteText(repo, branch, path, text, msg, token) {
  return ghWriteB64(repo, branch, path, Buffer.from(text,'utf8').toString('base64'), msg, token);
}
async function ghReadText(repo, branch, path, token) {
  const d = await gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token });
  if (Array.isArray(d)) throw new Error('dir');
  return d.encoding === 'base64' ? Buffer.from(d.content,'base64').toString('utf8') : (d.content || '');
}
async function ghReadRaw(repo, branch, path, token) {
  return gh(`/repos/${repo}/contents/${ghEnc(path)}?ref=${encodeURIComponent(branch)}`, { token, raw:true });
}
async function ghDelete(repo, branch, path, msg, token) {
  const sha = await ghGetSha(repo, branch, path, token);
  if (!sha) return { ok:true, missing:true };
  return gh(`/repos/${repo}/contents/${ghEnc(path)}`, { method:'DELETE', token, body:{ message: msg, branch, sha } });
}
async function ghList(repo, branch, dir, token) {
  try {
    const d = await gh(`/repos/${repo}/contents/${ghEnc(dir)}?ref=${encodeURIComponent(branch)}`, { token });
    return Array.isArray(d) ? d : [];
  } catch (e) { if (e.status === 404) return []; throw e; }
}

/* ====================== misc helpers */
const newId = pfx => pfx + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const clamp = (v, a, b) => Math.min(b, Math.max(a, Number(v)||0));
const num = (v, d=0) => (v==null || isNaN(Number(v))) ? d : Number(v);
const arr3 = (v, d) => Array.isArray(v) && v.length===3 ? v.map(x=>num(x,0)) : (d || [0,0,0]);
const safeName = s => String(s||'').replace(/[^\w.\- ]+/g,'_').slice(0,80) || 'sin_nombre';
const projectPath = id => `3d/projects/${id}.json`;
const MODELS_DIR = 'assets/3d/models', TEX_DIR = 'assets/3d/textures', RENDERS_DIR = 'assets/3d/renders';

function dataUrlToBuf(s) {
  const m = String(s||'').match(/^data:([^;,]+)?(;base64)?,(.*)$/s);
  if (!m) return null;
  return { mime: m[1] || 'application/octet-stream', buf: m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3]), 'utf8') };
}
/* Resuelve "image"/"asset": ruta del repo, URL https o dataURL → Buffer */
async function resolveBinary(repo, branch, token, src) {
  if (!src) return null;
  const d = dataUrlToBuf(src);
  if (d) return d.buf;
  if (/^https?:\/\//i.test(src)) {
    const r = await fetch(src, { headers: { 'User-Agent': 'bytgon-3d-studio' } });
    if (!r.ok) throw new Error('fetch '+src.slice(0,80)+' → '+r.status);
    return Buffer.from(await r.arrayBuffer());
  }
  return ghReadRaw(repo, branch, String(src).replace(/^\/+/, ''), token);
}

/* ====================== modelo del proyecto (declarativo — la UI construye las mallas) */
const PRIM_TYPES = ['box','sphere','ico','cyl','cone','torus','knot','plane','circle','capsule'];
const PROC_ANIMALS = ['dog','cat','horse','cow','pig','sheep','rabbit','bear','elephant','giraffe','lion','fox','wolf','deer','bird','duck','chicken','penguin','owl','fish','shark','dolphin','whale','turtle','frog','snake','spider','dragon','dino','octopus','crab','butterfly','bee'];
const PROC_GENS = ['house','tree','pine','rock','terrain','mountain','car','rocket','robotprop','sword','table','chair','cup','lamp','tower','castle','planet','crystal','barrel','crate','cactus','mushroom','snowman','well','fence','bridge','building','city','forest','village','ship','ufo',
  ...PROC_ANIMALS,
  'flower','grass','bush','palm','log','campfire','tent','torch','bed','sofa','bookshelf','door','stairs','bench','guitar','tv','laptop','phone','clock','book','bottle','chest','key','crown','coin','potion','shield','axe','hammer','pickaxe','wand','balloon','umbrella','windmill','lighthouse','igloo','pyramid','volcano','cloud','star','heart','streetlight','trafficcone','signpost','plane','helicopter','train','truck','bike','burger','cake','donut','apple'];
const LIGHT_TYPES = ['point','dir','spot','ambient','hemi'];
const CHAR_STYLES = ['robot','toon','alien','wood'];
const CHAR_CLIPS = ['idle','walk','run','jump','wave','dance','dance2','punch','kick','sit','die','cheer','look','fly','tpose',
  'sneak','swim','crawl','climb','clap','bow','salute','yes','no','zombie','shoot','slash'];
const PROP_CLIPS = ['spin','bounce','float','shake','orbit','pulse','swing','wobble','flip','hop','none'];
const MAT_TEX = [null,'checker','bricks','noise','wood','grid','dots','stripes'];

function defaultMat(color) {
  return { color: color || '#8FB7FF', metal: 0.05, rough: 0.6, emissive: '#000000', emissiveI: 0,
           opacity: 1, flat: false, wire: false, tex: null, texScale: 1, side: 'front' };
}
function baseObj(kind, name) {
  return { id: newId('o'), name: name || kind, kind, parent: null, visible: true, shadow: true,
    t: { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] },
    mat: defaultMat(),
    anim: { clip: null, speed: 1, loop: true, inPlace: false, mirror: false, playing: true, amp: 1 },
    keys: { p: [], r: [], s: [] } };
}
function newProject(name, template) {
  const p = {
    id: newId('td'), name: String(name || 'Escena sin título').slice(0, 120), rev: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), log: [],
    meta: { background: '#0B1020', envIntensity: 1, grid: true, shadows: true,
            fps: 30, duration: 10, camera: { p: [6, 5, 9], target: [0, 1, 0] } },
    objects: [],
    counters: {}
  };
  applyTemplate(p, template);
  return p;
}
function nameFor(p, base) {
  p.counters = p.counters || {};
  const n = (p.counters[base] = (p.counters[base] || 0) + 1);
  return n === 1 ? base : `${base}.${String(n-1).padStart(3,'0')}`;
}
function applyTemplate(p, template) {
  const t = String(template || 'vacio');
  const add = o => { p.objects.push(o); return o; };
  // luces base en todas las plantillas
  const sun = baseObj('light', 'Sol'); sun.light = { type: 'dir', color: '#FFF4E0', intensity: 2.6 };
  sun.t.p = [6, 10, 4]; add(sun);
  const amb = baseObj('light', 'Ambiente'); amb.light = { type: 'hemi', color: '#BFD4FF', color2: '#3A2F26', intensity: 0.55 };
  amb.t.p = [0, 8, 0]; add(amb);
  if (t === 'vacio') return;
  const ground = baseObj('prim', 'Suelo'); ground.prim = { type: 'plane', params: { w: 40, h: 40 } };
  ground.t.r = [-90, 0, 0]; ground.mat = defaultMat('#22314A'); ground.mat.rough = 0.95; add(ground);
  if (t === 'basico') {
    const cube = baseObj('prim', 'Cubo'); cube.prim = { type: 'box', params: {} }; cube.t.p = [0, 0.5, 0];
    cube.mat = defaultMat('#F6B84B'); add(cube);
  } else if (t === 'personaje') {
    const c = baseObj('character', 'Personaje'); c.character = { style: 'robot', seed: 7 };
    c.anim.clip = 'idle'; add(c);
  } else if (t === 'isla') {
    ground.prim = { type: 'circle', params: { r: 14 } }; ground.mat.color = '#7BC47F';
    const terr = baseObj('proc', 'Colinas'); terr.proc = { gen: 'terrain', seed: 3, params: { size: 28, height: 2.2 } };
    terr.t.p = [0, -0.05, 0]; add(terr);
    for (let i = 0; i < 6; i++) {
      const tr = baseObj('proc', nameFor(p, 'Árbol')); tr.proc = { gen: 'tree', seed: 10 + i, params: {} };
      const a = i / 6 * Math.PI * 2; tr.t.p = [Math.cos(a) * (5 + i % 3), 0, Math.sin(a) * (5 + (i+1) % 3)]; add(tr);
    }
    const c = baseObj('character', 'Explorador'); c.character = { style: 'toon', seed: 4 };
    c.anim.clip = 'look'; c.t.p = [0, 0, 2]; add(c);
  } else if (t === 'ciudad') {
    ground.mat.color = '#2A2F3A';
    const city = baseObj('proc', 'Ciudad'); city.proc = { gen: 'city', seed: 11, params: { blocks: 4, size: 26 } }; add(city);
  } else if (t === 'escenario') {
    const stage = baseObj('prim', 'Tarima'); stage.prim = { type: 'cyl', params: { r1: 4, r2: 4.4, h: 0.4, seg: 48 } };
    stage.t.p = [0, 0.2, 0]; stage.mat = defaultMat('#3A2F52'); stage.mat.metal = 0.3; add(stage);
    const spot = baseObj('light', 'Foco'); spot.light = { type: 'spot', color: '#EE6FA8', intensity: 60, angle: 35, distance: 30 };
    spot.t.p = [4, 7, 4]; add(spot);
    const c = baseObj('character', 'Bailarín'); c.character = { style: 'robot', seed: 2 };
    c.anim.clip = 'dance'; c.t.p = [0, 0.4, 0]; add(c);
  }
}
const TEMPLATES = {
  vacio:      { name: 'Vacío',       desc: 'Solo luces. Lienzo en blanco.' },
  basico:     { name: 'Básico',      desc: 'Suelo + cubo (la escena de partida).' },
  personaje:  { name: 'Personaje',   desc: 'Suelo + personaje riggeado en idle, listo para animar.' },
  isla:       { name: 'Isla',        desc: 'Isla con colinas, árboles y un explorador.' },
  ciudad:     { name: 'Ciudad',      desc: 'Manzana de edificios procedurales.' },
  escenario:  { name: 'Escenario',   desc: 'Tarima, foco de color y bailarín.' }
};

/* ====================== describe (para el agente) */
const f2 = v => Math.round(Number(v)*100)/100;
const vec = v => `[${(v||[]).map(f2).join(', ')}]`;
function describe3DProject(p) {
  const L = [];
  L.push(`Proyecto "${p.name}" (id ${p.id}, rev ${p.rev}) — ${p.objects.length} objetos, fondo ${p.meta.background}, timeline ${p.meta.duration}s @ ${p.meta.fps}fps.`);
  const byParent = {};
  for (const o of p.objects) (byParent[o.parent || ''] = byParent[o.parent || ''] || []).push(o);
  const line = (o, depth) => {
    const pad = '  '.repeat(depth);
    let desc = '';
    if (o.kind === 'prim') desc = `prim ${o.prim?.type}`;
    else if (o.kind === 'proc') desc = `proc ${o.proc?.gen} (seed ${o.proc?.seed})`;
    else if (o.kind === 'asset') desc = `asset ${o.asset?.path||o.asset?.url||''}`;
    else if (o.kind === 'light') desc = `luz ${o.light?.type} ${o.light?.color||''} i=${f2(o.light?.intensity||1)}`;
    else if (o.kind === 'character') desc = `personaje ${o.character?.style} (seed ${o.character?.seed})`;
    else if (o.kind === 'text') desc = `texto3d "${(o.text?.text||'').slice(0,24)}"`;
    else if (o.kind === 'image3d') desc = `imagen→3d ${o.image3d?.mode} ${o.image3d?.asset||''}`;
    else if (o.kind === 'svg3d') desc = `svg→3d ${o.svg3d?.asset||''}`;
    else desc = o.kind;
    const bits = [`${pad}- ${o.name} [${o.id}] · ${desc} · p${vec(o.t.p)} r${vec(o.t.r)} s${vec(o.t.s)}`];
    if (o.kind !== 'light' && o.mat) bits.push(`mat ${o.mat.color} met${f2(o.mat.metal)} rug${f2(o.mat.rough)}${o.mat.tex ? ' tex:' + o.mat.tex : ''}${o.mat.opacity < 1 ? ' op' + f2(o.mat.opacity) : ''}`);
    if (o.anim?.clip) bits.push(`anim ${o.anim.clip} x${f2(o.anim.speed)}${o.anim.loop === false ? ' 1vez' : ''}${o.anim.inPlace ? ' inPlace' : ''}${o.anim.mirror ? ' mirror' : ''}`);
    const nk = (o.keys?.p?.length||0) + (o.keys?.r?.length||0) + (o.keys?.s?.length||0);
    if (nk) bits.push(`${nk} keyframes`);
    if (o.rigged) bits.push('riggeado🦴');
    if (!o.visible) bits.push('oculto');
    L.push(bits.join(' · '));
    for (const c of byParent[o.id] || []) line(c, depth + 1);
  };
  for (const o of byParent[''] || []) line(o, 0);
  L.push(`Clips de personaje: ${CHAR_CLIPS.join(', ')}. Clips de objeto: ${PROP_CLIPS.filter(Boolean).join(', ')}.`);
  L.push(`Generadores procedurales: ${PROC_GENS.join(', ')}. Primitivas: ${PRIM_TYPES.join(', ')}.`);
  return L.join('\n');
}

/* ====================== store */
async function loadProject(repo, branch, token, id) {
  try { return JSON.parse(await ghReadText(repo, branch, projectPath(id), token)); }
  catch (e) { if (e.status === 404) return null; throw e; }
}
async function saveProject(repo, branch, token, p, note) {
  p.rev = (p.rev || 0) + 1;
  p.updatedAt = new Date().toISOString();
  p.log = p.log || [];
  p.log.push({ rev: p.rev, at: p.updatedAt, note: String(note || '').slice(0, 140) });
  if (p.log.length > 60) p.log = p.log.slice(-60);
  await ghWriteText(repo, branch, projectPath(p.id), JSON.stringify(p), `3d-studio: ${p.name} rev${p.rev} — ${note||''}`.slice(0, 100), token);
  return p;
}
async function list3DProjects(repo, branch, token) {
  const files = await ghList(repo, branch, '3d/projects', token);
  const out = [];
  for (const f of files.filter(f => f.name.endsWith('.json')).slice(0, 80)) {
    try {
      const p = JSON.parse(await ghReadText(repo, branch, `3d/projects/${f.name}`, token));
      if (p) out.push({ id: p.id, name: p.name, rev: p.rev, updatedAt: p.updatedAt, objects: (p.objects||[]).length });
    } catch {}
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

/* ====================== ops del agente (quirúrgicas, sin three.js: JSON puro) */
const OBJ_KINDS_HELP = 'kind: prim{type,params} | proc{gen,seed,params} | asset{path|url} | light{type,color,intensity,...} | character{style,seed} | text{text,size,depth} | clay{balls:[{p:[x,y,z 0..1],r 0.02-0.34,neg?}],res 24-72,size m,color} | group';
function findObj(p, ref) {
  if (!ref) return null;
  return p.objects.find(o => o.id === ref) || p.objects.find(o => o.name === ref) ||
         p.objects.find(o => o.name.toLowerCase() === String(ref).toLowerCase()) || null;
}
function applyMatSet(mat, set) {
  const m = { ...mat };
  if (set.color != null) m.color = String(set.color);
  if (set.metal != null) m.metal = clamp(set.metal, 0, 1);
  if (set.rough != null) m.rough = clamp(set.rough, 0, 1);
  if (set.emissive != null) m.emissive = String(set.emissive);
  if (set.emissiveI != null) m.emissiveI = clamp(set.emissiveI, 0, 20);
  if (set.opacity != null) m.opacity = clamp(set.opacity, 0, 1);
  if (set.flat != null) m.flat = !!set.flat;
  if (set.wire != null) m.wire = !!set.wire;
  if (set.tex !== undefined) m.tex = set.tex == null ? null : String(set.tex);
  if (set.texScale != null) m.texScale = clamp(set.texScale, 0.05, 40);
  if (set.side != null) m.side = String(set.side);
  return m;
}
function sanitizeClay(c = {}) {
  const balls = (Array.isArray(c.balls) && c.balls.length ? c.balls : [{ p: [0.5, 0.55, 0.5], r: 0.16 }]).slice(0, 400).map(b2 => ({
    p: [clamp(num(b2.p?.[0], 0.5), 0.02, 0.98), clamp(num(b2.p?.[1], 0.5), 0.02, 0.98), clamp(num(b2.p?.[2], 0.5), 0.02, 0.98)],
    r: clamp(num(b2.r, 0.12), 0.02, 0.34),
    ...(b2.neg ? { neg: true } : {})
  }));
  return { balls, res: clamp(num(c.res, 44), 24, 72) | 0, size: clamp(num(c.size, 2), 0.3, 8), color: /^#[0-9a-fA-F]{6}$/.test(String(c.color || '')) ? c.color : '#B98A5A' };
}
function makeObjFromArgs(p, a) {
  const kind = String(a.kind || (a.prim ? 'prim' : a.proc ? 'proc' : a.asset ? 'asset' : a.light ? 'light' : a.character ? 'character' : a.text ? 'text' : 'prim'));
  const o = baseObj(kind, a.name ? String(a.name).slice(0, 80) : null);
  if (kind === 'prim') {
    const t = String(a.prim?.type || a.type || 'box');
    if (!PRIM_TYPES.includes(t)) throw new Error(`prim.type inválido (${PRIM_TYPES.join('|')})`);
    o.prim = { type: t, params: a.prim?.params || a.params || {} };
    if (!a.name) o.name = nameFor(p, { box:'Cubo', sphere:'Esfera', ico:'Icoesfera', cyl:'Cilindro', cone:'Cono', torus:'Toro', knot:'Nudo', plane:'Plano', circle:'Círculo', capsule:'Cápsula' }[t] || t);
  } else if (kind === 'proc') {
    const g = String(a.proc?.gen || a.gen || '');
    if (!PROC_GENS.includes(g)) throw new Error(`proc.gen inválido (${PROC_GENS.join('|')})`);
    o.proc = { gen: g, seed: num(a.proc?.seed ?? a.seed, Math.floor(Math.random() * 9999)), params: a.proc?.params || a.params || {} };
    if (!a.name) o.name = nameFor(p, g.charAt(0).toUpperCase() + g.slice(1));
  } else if (kind === 'asset') {
    o.asset = { path: a.asset?.path || a.path || null, url: a.asset?.url || a.url || null };
    if (!o.asset.path && !o.asset.url) throw new Error('asset necesita path (repo) o url');
    if (!a.name) o.name = nameFor(p, safeName((o.asset.path || o.asset.url).split('/').pop().replace(/\.\w+$/, '')));
  } else if (kind === 'light') {
    const t = String(a.light?.type || a.type || 'point');
    if (!LIGHT_TYPES.includes(t)) throw new Error(`light.type inválido (${LIGHT_TYPES.join('|')})`);
    o.light = { type: t, color: String(a.light?.color || a.color || '#FFFFFF'),
      intensity: num(a.light?.intensity ?? a.intensity, t === 'ambient' ? 0.5 : t === 'dir' ? 2.5 : 30),
      distance: num(a.light?.distance ?? a.distance, 0), angle: clamp(a.light?.angle ?? a.angle ?? 40, 1, 89),
      color2: a.light?.color2 || a.color2 || '#26221C' };
    o.t.p = arr3(a.position || a.p, [2, 4, 2]);
    if (!a.name) o.name = nameFor(p, { point:'Luz', dir:'Sol', spot:'Foco', ambient:'Ambiente', hemi:'Cielo' }[t]);
  } else if (kind === 'character') {
    const st = String(a.character?.style || a.style || 'robot');
    if (!CHAR_STYLES.includes(st)) throw new Error(`character.style inválido (${CHAR_STYLES.join('|')})`);
    o.character = { style: st, seed: num(a.character?.seed ?? a.seed, Math.floor(Math.random() * 9999)) };
    o.anim.clip = CHAR_CLIPS.includes(a.clip) ? a.clip : 'idle';
    if (!a.name) o.name = nameFor(p, 'Personaje');
  } else if (kind === 'clay') {
    o.clay = sanitizeClay(a.clay || a);
    if (!a.name) o.name = nameFor(p, 'Arcilla');
  } else if (kind === 'text') {
    o.text = { text: String(a.text?.text ?? a.text ?? 'Bytgon').slice(0, 120), size: num(a.text?.size ?? a.size, 1), depth: num(a.text?.depth ?? a.depth, 0.25) };
    if (!a.name) o.name = nameFor(p, 'Texto3D');
  } else if (kind === 'group') {
    if (!a.name) o.name = nameFor(p, 'Grupo');
  } else throw new Error('kind desconocido: ' + kind);
  if (a.position || a.p) o.t.p = arr3(a.position || a.p, o.t.p);
  if (a.rotation || a.r) o.t.r = arr3(a.rotation || a.r, o.t.r);
  if (a.scale != null || a.s != null) { const s = a.scale ?? a.s; o.t.s = Array.isArray(s) ? arr3(s, [1,1,1]) : [num(s,1), num(s,1), num(s,1)]; }
  if (a.material || a.mat) o.mat = applyMatSet(o.mat, a.material || a.mat);
  if (a.color && kind !== 'light') o.mat.color = String(a.color);
  if (a.parent) { const par = findObj(p, a.parent); if (par) o.parent = par.id; }
  if (a.visible != null) o.visible = !!a.visible;
  return o;
}
const rnd = seed => { let t = seed >>> 0; return () => (t = (t * 1664525 + 1013904223) >>> 0, (t >>> 8) / 16777216); };
function apply3DOp(p, op) {
  const name = String(op.op || op.type || '');
  const r = { op: name };
  switch (name) {
    case 'set_meta': {
      const m = op.set || op;
      if (m.background != null) p.meta.background = String(m.background);
      if (m.envIntensity != null) p.meta.envIntensity = clamp(m.envIntensity, 0, 5);
      if (m.grid != null) p.meta.grid = !!m.grid;
      if (m.shadows != null) p.meta.shadows = !!m.shadows;
      if (m.duration != null) p.meta.duration = clamp(m.duration, 1, 600);
      if (m.fps != null) p.meta.fps = clamp(m.fps, 6, 60);
      if (m.camera) p.meta.camera = { p: arr3(m.camera.p, p.meta.camera.p), target: arr3(m.camera.target, p.meta.camera.target) };
      break;
    }
    case 'add_object': { const o = makeObjFromArgs(p, op); p.objects.push(o); r.id = o.id; r.name = o.name; break; }
    case 'add_objects': {
      r.ids = [];
      for (const spec of (op.objects || [])) { const o = makeObjFromArgs(p, spec); p.objects.push(o); r.ids.push(o.id); }
      break;
    }
    case 'clay_edit': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado: ' + (op.id || op.target));
      if (o.kind !== 'clay' || !o.clay) throw new Error('ese objeto no es arcilla (kind:"clay") — créala con add_object kind:"clay"');
      const c = o.clay;
      if (Array.isArray(op.add) && op.add.length) { const extra = sanitizeClay({ balls: op.add }).balls; c.balls = c.balls.concat(extra).slice(0, 400); }
      const rl = num(op.remove_last, 0) | 0;
      if (rl > 0) c.balls = c.balls.slice(0, Math.max(1, c.balls.length - rl));
      if (op.set && typeof op.set === 'object') o.clay = sanitizeClay({ ...c, ...op.set, balls: Array.isArray(op.set.balls) ? op.set.balls : c.balls });
      r.balls = o.clay.balls.length;
      break;
    }
    case 'game_component': {
      const GC_TYPES = ['rotator', 'mover', 'follow_player', 'collectible', 'damage_zone', 'goal', 'script'];
      if (op.rules && typeof op.rules === 'object') {
        p.game = p.game || {};
        if (op.rules.lives != null) p.game.lives = Math.max(1, Math.min(9, Number(op.rules.lives) | 0));
        if (op.rules.killY != null) p.game.killY = Number(op.rules.killY);
        r.rules = { lives: p.game.lives, killY: p.game.killY };
      }
      if (op.add || op.remove != null || op.id || op.target) {
        const o = findObj(p, op.id || op.target);
        if (!o && (op.add || op.remove != null)) throw new Error('objeto no encontrado: ' + (op.id || op.target));
        if (o) {
          o.game = o.game || {}; o.game.components = o.game.components || [];
          if (op.remove != null) { const idx = Number(op.remove) | 0; if (idx >= 0 && idx < o.game.components.length) o.game.components.splice(idx, 1); }
          if (op.add && typeof op.add === 'object') {
            const t = op.add.type;
            if (!GC_TYPES.includes(t)) throw new Error('componente inválido (' + GC_TYPES.join('|') + ')');
            o.game.components.push({ type: t, props: (op.add.props && typeof op.add.props === 'object') ? op.add.props : {} });
          }
          r.components = o.game.components.length;
        }
      }
      break;
    }
    case 'update_object': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado: ' + (op.id || op.target));
      const s = op.set || {};
      if (s.name != null) o.name = String(s.name).slice(0, 80);
      if (s.position || s.p) o.t.p = arr3(s.position || s.p, o.t.p);
      if (s.rotation || s.r) o.t.r = arr3(s.rotation || s.r, o.t.r);
      if (s.scale != null || s.s != null) { const sc = s.scale ?? s.s; o.t.s = Array.isArray(sc) ? arr3(sc, o.t.s) : [num(sc,1), num(sc,1), num(sc,1)]; }
      if (s.dp) o.t.p = o.t.p.map((v, i) => v + num(arr3(s.dp)[i]));
      if (s.dr) o.t.r = o.t.r.map((v, i) => v + num(arr3(s.dr)[i]));
      if (s.visible != null) o.visible = !!s.visible;
      if (s.shadow != null) o.shadow = !!s.shadow;
      if (s.parent !== undefined) { const par = s.parent == null ? null : findObj(p, s.parent); o.parent = par ? par.id : null; }
      if (s.params && o.prim) o.prim.params = { ...o.prim.params, ...s.params };
      if (s.params && o.proc) o.proc.params = { ...o.proc.params, ...s.params };
      if (s.seed != null && o.proc) o.proc.seed = num(s.seed, o.proc.seed);
      if (s.seed != null && o.character) o.character.seed = num(s.seed, o.character.seed);
      if (s.style != null && o.character) { if (!CHAR_STYLES.includes(s.style)) throw new Error('style inválido'); o.character.style = s.style; }
      if (s.text != null && o.text) o.text.text = String(s.text).slice(0, 120);
      if (s.light && o.light) o.light = { ...o.light, ...s.light, intensity: s.light.intensity != null ? num(s.light.intensity, o.light.intensity) : o.light.intensity };
      r.id = o.id;
      break;
    }
    case 'set_material': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      o.mat = applyMatSet(o.mat || defaultMat(), op.set || op.material || op);
      r.id = o.id; break;
    }
    case 'remove_object': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      const kill = new Set([o.id]);
      let grew = true;
      while (grew) { grew = false; for (const x of p.objects) if (x.parent && kill.has(x.parent) && !kill.has(x.id)) { kill.add(x.id); grew = true; } }
      p.objects = p.objects.filter(x => !kill.has(x.id));
      r.removed = kill.size; break;
    }
    case 'duplicate_object': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      const c = JSON.parse(JSON.stringify(o)); c.id = newId('o'); c.name = nameFor(p, o.name.replace(/\.\d+$/, ''));
      const off = arr3(op.offset, [1.2, 0, 0]); c.t.p = c.t.p.map((v, i) => v + off[i]);
      p.objects.push(c); r.id = c.id; break;
    }
    case 'animate_object': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      const clip = op.clip === null ? null : String(op.clip || '');
      const pool = o.kind === 'character' ? CHAR_CLIPS : PROP_CLIPS;
      const isDataClip = /^(file:assets\/3d\/clips\/[\w.\/\-]+\.json|data:[\w.\-]{1,60})$/.test(clip || '');
      if (clip != null && clip !== 'none' && !pool.includes(clip) && !isDataClip) throw new Error(`clip inválido para ${o.kind} (${pool.join('|')} — o un clip de DATOS "file:assets/3d/clips/<pack>/<n>.json" / "data:<nombre>" para personajes, mallas auto-riggeadas y GLB Mixamo)`);
      o.anim = { ...o.anim, clip: (clip === 'none' ? null : clip),
        speed: op.speed != null ? clamp(op.speed, 0.05, 8) : o.anim.speed,
        loop: op.loop != null ? !!op.loop : o.anim.loop,
        inPlace: op.inPlace != null ? !!op.inPlace : o.anim.inPlace,
        mirror: op.mirror != null ? !!op.mirror : o.anim.mirror,
        amp: op.amp != null ? clamp(op.amp, 0.1, 4) : (o.anim.amp || 1),
        playing: op.playing != null ? !!op.playing : true };
      r.id = o.id; break;
    }
    case 'set_keys': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      const ch = String(op.channel || 'p'); if (!['p','r','s'].includes(ch)) throw new Error('channel p|r|s');
      if (op.keys === null) { o.keys[ch] = []; }
      else {
        const ks = (op.keys || []).map(k => ({ t: clamp(k.t, 0, 600), v: arr3(k.v, ch === 's' ? [1,1,1] : [0,0,0]) }));
        ks.sort((a, b) => a.t - b.t);
        if (op.merge) {
          const m = new Map(o.keys[ch].map(k => [k.t, k]));
          for (const k of ks) m.set(k.t, k);
          o.keys[ch] = [...m.values()].sort((a, b) => a.t - b.t);
        } else o.keys[ch] = ks;
      }
      r.id = o.id; r.count = o.keys[ch].length; break;
    }
    case 'arrange': {
      const ids = (op.ids || []).map(x => findObj(p, x)).filter(Boolean);
      const list = ids.length ? ids : null;
      const mode = String(op.mode || 'grid');
      const rng = rnd(num(op.seed, 1));
      if (!list && !op.generate) throw new Error('arrange necesita ids[] o generate{}');
      let objs = list;
      if (op.generate) {
        objs = [];
        const count = clamp(op.count || 6, 1, 120);
        for (let i = 0; i < count; i++) {
          const spec = JSON.parse(JSON.stringify(op.generate));
          if (spec.proc && spec.proc.seed == null) spec.proc = { ...spec.proc, seed: Math.floor(rng() * 99999) };
          const o = makeObjFromArgs(p, spec); p.objects.push(o); objs.push(o);
        }
      }
      const n = objs.length, area = num(op.size, 12), y = num(op.y, 0), center = arr3(op.center, [0, 0, 0]);
      objs.forEach((o, i) => {
        if (mode === 'grid') {
          const cols = Math.ceil(Math.sqrt(n)), gap = area / Math.max(1, cols - 1 || 1);
          o.t.p = [center[0] + (i % cols) * gap - area / 2, y, center[2] + Math.floor(i / cols) * gap - area / 2];
        } else if (mode === 'circle') {
          const a = i / n * Math.PI * 2; const rr = num(op.radius, area / 2);
          o.t.p = [center[0] + Math.cos(a) * rr, y, center[2] + Math.sin(a) * rr];
          if (op.face_center) o.t.r = [0, -a * 180 / Math.PI + 90, 0];
        } else if (mode === 'scatter') {
          o.t.p = [center[0] + (rng() - 0.5) * area, y, center[2] + (rng() - 0.5) * area];
          o.t.r = [0, rng() * 360, 0];
          if (op.vary_scale) { const s = 0.7 + rng() * 0.8; o.t.s = [s, s, s]; }
        } else if (mode === 'line') {
          const gap = area / Math.max(1, n - 1);
          o.t.p = [center[0] + i * gap - area / 2, y, center[2]];
        }
      });
      r.count = objs.length; r.ids = objs.map(o => o.id); break;
    }
    case 'add_from_prompt': {
      const parsed = parsePrompt3D(op.prompt || op.text || '');
      if (!parsed.text) throw new Error('add_from_prompt necesita prompt (ej. "3 perros marrones bailando y una casa roja")');
      const ops2 = opsFromParsed(parsed, op.at || op.position);
      let lastIds = []; const created = [];
      for (const o2 of ops2) {
        if (o2.op === '_anim_last') { for (const id of lastIds) { try { apply3DOp(p, { op: 'animate_object', id, clip: o2.clip }); } catch {} } continue; }
        const r2 = apply3DOp(p, o2);
        lastIds = r2.ids || (r2.id ? [r2.id] : []);
        created.push(...lastIds);
      }
      r.ids = created;
      r.parsed = parsed.items.map(i => (i.kind === 'character' ? 'character:' + (i.style || 'toon') : i.gen) + (i.count > 1 ? '×' + i.count : '') + (i.clip ? '·' + i.clip : ''));
      break;
    }
    case 'auto_rig': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      if (o.kind === 'character') throw new Error('los personajes ya vienen riggeados');
      if (o.kind === 'light') throw new Error('una luz no se puede riggear');
      let J = null;
      if (op.joints && typeof op.joints === 'object' && Object.keys(op.joints).length) { J = {}; for (const [k, v] of Object.entries(op.joints)) J[k] = arr3(v, [0, 0, 0]); }
      o.rigged = J ? { joints: J } : { auto: true };
      const clip = op.clip && CHAR_CLIPS.includes(op.clip) ? op.clip : 'idle';
      o.anim = { ...o.anim, clip, playing: true };
      r.id = o.id; r.rig = J ? 'joints dados' : 'auto';
      r.note = 'la UI vincula (bind) el esqueleto Mixamo al cargar; ya acepta los ' + CHAR_CLIPS.length + ' clips de personaje';
      break;
    }
    case 'apply_texture': {
      const o = findObj(p, op.id || op.target); if (!o) throw new Error('objeto no encontrado');
      const tex = op.tex ?? op.texture ?? op.path;
      if (tex != null && tex !== '') {
        const t = String(tex);
        if (!MAT_TEX.includes(t) && !/^assets\//.test(t)) throw new Error('tex debe ser integrada (' + MAT_TEX.filter(Boolean).join('|') + ') o una ruta assets/… del repo (sube la imagen con asset_import/library_save)');
        o.mat = applyMatSet(o.mat || defaultMat(), { tex: t, ...(op.texScale != null ? { texScale: op.texScale } : {}) });
      } else o.mat = applyMatSet(o.mat || defaultMat(), { tex: null });
      if (op.color) o.mat.color = String(op.color);
      r.id = o.id; r.tex = o.mat.tex;
      break;
    }
    case 'rename': { p.name = String(op.name || p.name).slice(0, 120); break; }
    case 'clear': {
      const scope = String(op.scope || 'objects');
      if (scope === 'all') p.objects = [];
      else if (scope === 'objects') p.objects = p.objects.filter(o => o.kind === 'light');
      else if (scope === 'lights') p.objects = p.objects.filter(o => o.kind !== 'light');
      else if (scope === 'keys') for (const o of p.objects) o.keys = { p: [], r: [], s: [] };
      break;
    }
    case '_anim_last': { const o = p.objects[p.objects.length - 1]; if (!o) throw new Error('proyecto vacío'); return apply3DOp(p, { op: 'animate_object', id: o.id, clip: op.clip }); }
    default: throw new Error('op desconocida: ' + name + '. Consulta ops_help.');
  }
  return r;
}
const TD_OP_NAMES = ['set_meta','add_object','add_objects','add_from_prompt','update_object','set_material','apply_texture','remove_object','duplicate_object','animate_object','auto_rig','clay_edit','game_component','set_keys','arrange','rename','clear'];

export async function agent3DProjects(repo, branch, token, args) {
  const op = String(args.op || 'list');
  if (op === 'list') return { ok: true, projects: await list3DProjects(repo, branch, token), templates: Object.entries(TEMPLATES).map(([k, v]) => ({ id: k, ...v })) };
  if (op === 'create') {
    const p = newProject(args.name, args.template);
    await saveProject(repo, branch, token, p, 'creado' + (args.template ? ' (' + args.template + ')' : ''));
    return { ok: true, project_id: p.id, rev: p.rev, describe: describe3DProject(p), open_url: `/3d-studio.html?project=${p.id}` };
  }
  const p = await loadProject(repo, branch, token, args.project_id || args.id);
  if (!p) return { error: 'proyecto no encontrado' };
  if (op === 'describe') return { ok: true, id: p.id, rev: p.rev, describe: describe3DProject(p), open_url: `/3d-studio.html?project=${p.id}` };
  if (op === 'get') return { ok: true, project: p };
  if (op === 'delete') { await ghDelete(repo, branch, projectPath(p.id), '3d-studio: eliminar ' + p.name, token); return { ok: true, deleted: p.id }; }
  if (op === 'duplicate') {
    const c = JSON.parse(JSON.stringify(p)); c.id = newId('td'); c.name = args.name || (p.name + ' (copia)'); c.rev = 0; c.log = [];
    await saveProject(repo, branch, token, c, 'duplicado de ' + p.id);
    return { ok: true, project_id: c.id, describe: describe3DProject(c), open_url: `/3d-studio.html?project=${c.id}` };
  }
  return { error: 'op desconocida: ' + op };
}
export async function agent3DOps(repo, branch, token, { project_id, id, ops, if_rev }) {
  const p = await loadProject(repo, branch, token, project_id || id);
  if (!p) return { error: 'proyecto no encontrado' };
  if (if_rev != null && Number(if_rev) !== p.rev) return { error: 'conflicto de revisión', rev: p.rev, hint: 'relee con op:"describe" y reintenta' };
  const results = [];
  for (const op of (ops || [])) {
    try { results.push(apply3DOp(p, op)); }
    catch (e) { results.push({ op: op.op || op.type, error: e.message }); }
  }
  await saveProject(repo, branch, token, p, `agente: ${(ops || []).length} ops`);
  return { ok: true, rev: p.rev, results, describe: describe3DProject(p), open_url: `/3d-studio.html?project=${p.id}` };
}

/* ====================== proveedores IA 3D */
function tdProvidersStatus(userKeys = {}, customs = []) {
  const k = name => process.env[name] || userKeys[name.toLowerCase()] || userKeys[name] || null;
  const meshy = k('MESHY_API_KEY') || userKeys.meshy, tripo = k('TRIPO_API_KEY') || userKeys.tripo,
        rodin = k('RODIN_API_KEY') || k('HYPER3D_API_KEY') || userKeys.rodin || userKeys.hyper3d,
        stab = k('STABILITY_API_KEY') || userKeys.stability, repl = k('REPLICATE_API_TOKEN') || userKeys.replicate;
  const rows = [
    { id: 'meshy',     name: 'Meshy AI',            has_key: !!meshy, can: 'texto→3D e imagen→3D con texturas PBR (recomendado)' },
    { id: 'tripo',     name: 'Tripo AI',            has_key: !!tripo, can: 'texto→3D e imagen→3D muy rápido' },
    { id: 'hyper3d',   name: 'Hyper3D (Rodin)',     has_key: !!rodin, can: 'texto→3D e imagen→3D calidad producción' },
    { id: 'stability', name: 'Stability Fast 3D',   has_key: !!stab,  can: 'imagen→3D en segundos (SPAR3D)' },
    { id: 'replicate', name: 'Replicate (Trellis)', has_key: !!repl,  can: 'imagen→3D (Trellis) y texto→3D (Shap-E)' },
    { id: 'local',     name: 'Generador procedural',has_key: true,    can: 'SIN KEY: casa, árbol, cohete, robot, ciudad, bosque… al instante con seed' },
    { id: 'catalog',   name: 'Catálogo libre',      has_key: true,    can: 'SIN KEY: GLB libres (Soldado y CesiumMan riggeados, zorro/caballo/loros animados…) + búsqueda en GitHub/Sketchfab/Poly Haven' },
    { id: 'sketchfab', name: 'Sketchfab (descargas)',has_key: !!customKeyFor('sketchfab', userKeys), can: 'buscar 800k+ modelos CC gratis; descargar GLB requiere TU token de Sketchfab' }
  ];
  for (const cp of customs) rows.push({ id: cp.id, name: cp.name + (cp.beta ? ' (beta)' : ''), has_key: !!customKeyFor(cp.id, userKeys),
    can: (cp.note || 'texto→3D — proveedor personalizado (motor genérico)'), custom: true, base_url: cp.base_url });
  return rows;
}
function pickKey(userKeys, ...names) {
  for (const n of names) { const v = process.env[n] || userKeys[n] || userKeys[n.toLowerCase()]; if (v) return v; }
  for (const n of names) { const short = n.replace(/_API_KEY|_API_TOKEN/,'').toLowerCase(); if (userKeys[short]) return userKeys[short]; }
  return null;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* multipart manual (sin dependencias) */
function multipart(fields) {
  const boundary = '----bytgon3d' + Math.random().toString(36).slice(2);
  const parts = [];
  for (const f of fields) {
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${f.name}"`;
    if (f.filename) head += `; filename="${f.filename}"`;
    head += '\r\n';
    if (f.type) head += `Content-Type: ${f.type}\r\n`;
    head += '\r\n';
    parts.push(Buffer.from(head), Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data)), Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), type: 'multipart/form-data; boundary=' + boundary };
}
async function jfetch(url, opts) {
  const r = await fetch(url, opts);
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  if (!r.ok) throw new Error(`${url.split('/').slice(2,3)} ${r.status}: ${typeof data==='string'?data.slice(0,200):(data?.message||data?.error||JSON.stringify(data).slice(0,200))}`);
  return data;
}

/* --- Meshy: texto→3D / imagen→3D --- */
async function genMeshy(key, { prompt, imageBuf, imageMime, art_style }) {
  const H = { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' };
  let taskUrl;
  if (imageBuf) {
    const dataUri = `data:${imageMime||'image/png'};base64,` + imageBuf.toString('base64');
    const t = await jfetch('https://api.meshy.ai/openapi/v1/image-to-3d', { method: 'POST', headers: H,
      body: JSON.stringify({ image_url: dataUri, should_texture: true, enable_pbr: true }) });
    taskUrl = 'https://api.meshy.ai/openapi/v1/image-to-3d/' + (t.result || t.id);
  } else {
    const t = await jfetch('https://api.meshy.ai/openapi/v2/text-to-3d', { method: 'POST', headers: H,
      body: JSON.stringify({ mode: 'preview', prompt: String(prompt).slice(0, 600), art_style: art_style || 'realistic', should_remesh: true }) });
    taskUrl = 'https://api.meshy.ai/openapi/v2/text-to-3d/' + (t.result || t.id);
  }
  for (let i = 0; i < 90; i++) {
    await sleep(3000);
    const st = await jfetch(taskUrl, { headers: { 'Authorization': 'Bearer ' + key } });
    if (st.status === 'SUCCEEDED') {
      const glb = st.model_urls?.glb || st.model_url;
      if (!glb) throw new Error('Meshy sin GLB en la respuesta');
      const bin = await fetch(glb); if (!bin.ok) throw new Error('descarga GLB Meshy ' + bin.status);
      return Buffer.from(await bin.arrayBuffer());
    }
    if (st.status === 'FAILED' || st.status === 'CANCELED') throw new Error('Meshy: ' + (st.task_error?.message || st.status));
  }
  throw new Error('Meshy: timeout esperando el modelo');
}
/* --- Tripo: texto→3D / imagen→3D --- */
async function genTripo(key, { prompt, imageBuf, imageMime }) {
  const H = { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' };
  let payload;
  if (imageBuf) {
    const mp = multipart([{ name: 'file', filename: 'input.' + ((imageMime||'').includes('jpeg') ? 'jpg' : 'png'), type: imageMime || 'image/png', data: imageBuf }]);
    const up = await jfetch('https://api.tripo3d.ai/v2/openapi/upload', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': mp.type }, body: mp.body });
    payload = { type: 'image_to_model', file: { type: (imageMime||'').includes('jpeg') ? 'jpg' : 'png', file_token: up.data?.image_token || up.image_token } };
  } else payload = { type: 'text_to_model', prompt: String(prompt).slice(0, 600) };
  const t = await jfetch('https://api.tripo3d.ai/v2/openapi/task', { method: 'POST', headers: H, body: JSON.stringify(payload) });
  const id = t.data?.task_id || t.task_id;
  for (let i = 0; i < 90; i++) {
    await sleep(3000);
    const st = await jfetch('https://api.tripo3d.ai/v2/openapi/task/' + id, { headers: { 'Authorization': 'Bearer ' + key } });
    const d = st.data || st;
    if (d.status === 'success') {
      const glb = d.output?.pbr_model || d.output?.model || d.result?.pbr_model?.url || d.result?.model?.url;
      if (!glb) throw new Error('Tripo sin GLB en la respuesta');
      const bin = await fetch(glb); if (!bin.ok) throw new Error('descarga GLB Tripo ' + bin.status);
      return Buffer.from(await bin.arrayBuffer());
    }
    if (['failed', 'cancelled', 'banned', 'expired'].includes(d.status)) throw new Error('Tripo: ' + d.status);
  }
  throw new Error('Tripo: timeout esperando el modelo');
}
/* --- Hyper3D / Rodin --- */
async function genRodin(key, { prompt, imageBuf, imageMime }) {
  const fields = [{ name: 'tier', data: 'Sketch' }, { name: 'geometry_file_format', data: 'glb' }];
  if (prompt) fields.push({ name: 'prompt', data: String(prompt).slice(0, 600) });
  if (imageBuf) fields.push({ name: 'images', filename: 'input.' + ((imageMime||'').includes('jpeg') ? 'jpg' : 'png'), type: imageMime || 'image/png', data: imageBuf });
  const mp = multipart(fields);
  const t = await jfetch('https://api.hyper3d.com/api/v2/rodin', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': mp.type }, body: mp.body });
  const subKey = t.jobs?.subscription_key, taskUuid = t.uuid;
  if (!subKey || !taskUuid) throw new Error('Rodin: respuesta sin uuid/subscription_key');
  for (let i = 0; i < 90; i++) {
    await sleep(3500);
    const st = await jfetch('https://api.hyper3d.com/api/v2/status', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription_key: subKey }) });
    const jobs = st.jobs || [];
    if (jobs.length && jobs.every(j => j.status === 'Done')) {
      const dl = await jfetch('https://api.hyper3d.com/api/v2/download', { method: 'POST', headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify({ task_uuid: taskUuid }) });
      const file = (dl.list || []).find(f => /\.glb$/i.test(f.name || f.url || ''));
      if (!file) throw new Error('Rodin sin GLB en la descarga');
      const bin = await fetch(file.url); if (!bin.ok) throw new Error('descarga GLB Rodin ' + bin.status);
      return Buffer.from(await bin.arrayBuffer());
    }
    if (jobs.some(j => j.status === 'Failed')) throw new Error('Rodin: job failed');
  }
  throw new Error('Rodin: timeout esperando el modelo');
}
/* --- Stability Fast 3D (solo imagen→3D, devuelve GLB directo) --- */
async function genStability(key, { imageBuf, imageMime }) {
  if (!imageBuf) throw new Error('Stability Fast 3D requiere imagen');
  const mp = multipart([{ name: 'image', filename: 'input.' + ((imageMime||'').includes('jpeg') ? 'jpg' : 'png'), type: imageMime || 'image/png', data: imageBuf }]);
  const r = await fetch('https://api.stability.ai/v2beta/3d/stable-fast-3d', { method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': mp.type }, body: mp.body });
  if (!r.ok) throw new Error('Stability ' + r.status + ': ' + (await r.text()).slice(0, 200));
  return Buffer.from(await r.arrayBuffer());
}
/* --- Replicate: Trellis (imagen) / Shap-E (texto) --- */
async function genReplicate(key, { prompt, imageBuf, imageMime }) {
  const H = { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' };
  let url, input;
  if (imageBuf) {
    url = 'https://api.replicate.com/v1/models/firtoz/trellis/predictions';
    input = { images: [`data:${imageMime||'image/png'};base64,` + imageBuf.toString('base64')], generate_model: true, texture_size: 1024 };
  } else {
    url = 'https://api.replicate.com/v1/models/cjwbw/shap-e/predictions';
    input = { prompt: String(prompt).slice(0, 400), save_mesh: true };
  }
  let pred = await jfetch(url, { method: 'POST', headers: H, body: JSON.stringify({ input }) });
  for (let i = 0; i < 90 && !['succeeded', 'failed', 'canceled'].includes(pred.status); i++) {
    await sleep(3000);
    pred = await jfetch(pred.urls?.get || ('https://api.replicate.com/v1/predictions/' + pred.id), { headers: { 'Authorization': 'Bearer ' + key } });
  }
  if (pred.status !== 'succeeded') throw new Error('Replicate: ' + (pred.error || pred.status));
  const out = pred.output;
  const flat = []; (function walk(v){ if (!v) return; if (typeof v === 'string') flat.push(v); else if (Array.isArray(v)) v.forEach(walk); else if (typeof v === 'object') Object.values(v).forEach(walk); })(out);
  const glb = flat.find(u => /\.glb(\?|$)/i.test(u)) || flat.find(u => /\.(gltf|obj|ply)(\?|$)/i.test(u));
  if (!glb) throw new Error('Replicate sin GLB en la salida');
  const bin = await fetch(glb); if (!bin.ok) throw new Error('descarga Replicate ' + bin.status);
  return Buffer.from(await bin.arrayBuffer());
}

/* ====================== PROVEEDORES PERSONALIZADOS (motor genérico + auto-config) ======================
   Guardados en 3d/providers.json. Cada spec: { id, name, base_url, auth{type:bearer|header|query,name?,prefix?},
   create{method,url,body,image_field?}, task_path[], poll{url('{{task}}'),status_path[],done[],fail[]}, beta, note }.
   El motor sustituye {{prompt}}/{{task}}, tolera respuestas síncronas y hace deep-scan de URLs .glb/.gltf/.obj. */
const PROVIDERS_PATH = '3d/providers.json';
const DEFAULT_CUSTOM_PROVIDERS = [
  { id: 'neural4d', name: 'Neural4D', base_url: 'https://api.neural4d.com', doc_url: 'https://www.neural4d.com/', beta: true, builtin: true,
    auth: { type: 'bearer' },
    create: { method: 'POST', url: '/v2/text-to-3d', body: { prompt: '{{prompt}}', format: 'glb' }, image_field: 'image' },
    poll: { url: '/v2/tasks/{{task}}' },
    note: 'API gratuita texto→3D. Endpoints beta auto-tolerantes (deep-scan): si Neural4D cambia rutas, re-configúralo con provider_add {doc_url} o edítalo en 🔌 Conexiones.' }
];
async function loadCustomProviders(repo, branch, token) {
  let arr = [];
  try { arr = JSON.parse(await ghReadText(repo, branch, PROVIDERS_PATH, token)); if (!Array.isArray(arr)) arr = []; }
  catch (e) { if (e.status !== 404) throw e; }
  const have = new Set(arr.map(p => p.id));
  for (const d of DEFAULT_CUSTOM_PROVIDERS) if (!have.has(d.id)) arr.unshift(d);
  return arr.filter(p => !p.removed);
}
async function providerAdd(repo, branch, token, body) {
  let spec = body.spec && typeof body.spec === 'object' ? { beta: true, ...body.spec } : null;
  if (!spec) spec = await autoConfigProvider({ name: body.name, base_url: body.base_url, doc_url: body.doc_url });
  if (body.id) spec.id = String(body.id).toLowerCase().replace(/[^a-z0-9_-]+/g, '');
  if (!spec.id) spec.id = safeName(spec.name || 'custom').toLowerCase().replace(/[^a-z0-9_-]+/g, '') || 'custom';
  if (body.name) spec.name = String(body.name).slice(0, 60);
  if (body.base_url) spec.base_url = String(body.base_url).replace(/\/+$/, '');
  if (body.doc_url) spec.doc_url = String(body.doc_url);
  if (body.auth && typeof body.auth === 'object') spec.auth = body.auth;
  if (!spec.base_url) throw new Error('no pude deducir base_url: pásame base_url (ej. https://api.proveedor.com) o su doc_url');
  let stored = [];
  try { stored = JSON.parse(await ghReadText(repo, branch, PROVIDERS_PATH, token)); if (!Array.isArray(stored)) stored = []; } catch (e) { if (e.status !== 404) throw e; }
  const i = stored.findIndex(p2 => p2.id === spec.id);
  if (i >= 0) stored[i] = { ...stored[i], ...spec, removed: false };
  else stored.push(spec);
  await saveCustomProviders(repo, branch, token, stored);
  return { ok: true, provider: spec, key_hint: 'pega su API key en 🔌 Conexiones (campo "' + spec.id + '") o como env ' + spec.id.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_API_KEY', all: await loadCustomProviders(repo, branch, token) };
}
async function providerRemove(repo, branch, token, id) {
  const pid = String(id || '').toLowerCase();
  if (!pid) throw new Error('id requerido');
  let stored = [];
  try { stored = JSON.parse(await ghReadText(repo, branch, PROVIDERS_PATH, token)); if (!Array.isArray(stored)) stored = []; } catch (e) { if (e.status !== 404) throw e; }
  const isDefault = DEFAULT_CUSTOM_PROVIDERS.some(d => d.id === pid);
  const i = stored.findIndex(p2 => p2.id === pid);
  if (isDefault) { if (i >= 0) stored[i] = { id: pid, removed: true }; else stored.push({ id: pid, removed: true }); }
  else if (i >= 0) stored.splice(i, 1);
  else return { ok: true, missing: true };
  await saveCustomProviders(repo, branch, token, stored);
  return { ok: true, removed: pid, all: await loadCustomProviders(repo, branch, token) };
}
async function saveCustomProviders(repo, branch, token, list) {
  await ghWriteText(repo, branch, PROVIDERS_PATH, JSON.stringify(list, null, 1), '3d-studio: proveedores personalizados', token);
}
function deepGet(obj, paths) {
  for (const p of paths) {
    let v = obj, ok = true;
    for (const k of String(p).split('.')) { if (v && typeof v === 'object' && k in v) v = v[k]; else { ok = false; break; } }
    if (ok && v != null && typeof v !== 'object') return v;
  }
  return null;
}
function deepUrls(v, out = []) {
  if (!v) return out;
  if (typeof v === 'string') { if (/^https?:\/\//i.test(v)) out.push(v); }
  else if (Array.isArray(v)) v.forEach(x => deepUrls(x, out));
  else if (typeof v === 'object') Object.values(v).forEach(x => deepUrls(x, out));
  return out;
}
function customKeyFor(id, userKeys = {}) {
  const raw = userKeys[id] ?? userKeys[String(id).toLowerCase()];
  const v = typeof raw === 'object' ? raw?.api_key : raw;
  return v || process.env[String(id).toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_API_KEY'] || null;
}
const tmplStr = (str, vars) => String(str || '').replace(/\{\{(\w+)\}\}/g, (_, k) => vars[k] ?? '');
function subVars(o, vars) {
  if (typeof o === 'string') return tmplStr(o, vars);
  if (Array.isArray(o)) return o.map(x => subVars(x, vars));
  if (o && typeof o === 'object') { const r = {}; for (const [k, v] of Object.entries(o)) r[k] = subVars(v, vars); return r; }
  return o;
}
async function genCustom(prov, key, { prompt, imageBuf, imageMime }) {
  // v53: motor universal — prueba escaleras de auth y endpoints hasta dar con la combinación buena
  const base = String(prov.base_url || '').replace(/\/+$/, '');
  const vars = { prompt: String(prompt || '').slice(0, 600) };
  const mkAuth = a => {
    const H = { 'Content-Type': 'application/json', 'User-Agent': 'bytgon-3d-studio' };
    let qfn = null;
    if (a.type === 'header') H[a.name || 'x-api-key'] = key;
    else if (a.type === 'query') qfn = u => u + (u.includes('?') ? '&' : '?') + (a.name || 'api_key') + '=' + encodeURIComponent(key);
    else H['Authorization'] = (a.prefix || 'Bearer') + ' ' + key;
    return { H, withQ: u => qfn ? qfn(u) : u, label: a.type + (a.name ? ':' + a.name : '') };
  };
  const auths = [prov.auth || { type: 'bearer' }];
  for (const a of [{ type: 'bearer' }, { type: 'header', name: 'x-api-key' }, { type: 'header', name: 'api-key' }, { type: 'query', name: 'api_key' }])
    if (!auths.some(x => x.type === a.type && (x.name || '') === (a.name || ''))) auths.push(a);
  const cre = prov.create || {};
  const paths = [...new Set([cre.url, '/v1/text-to-3d', '/v2/text-to-3d', '/api/v1/text-to-3d', '/v1/generations', '/v1/generation', '/v1/tasks', '/text-to-3d'].filter(Boolean))];
  const bodies = [subVars(cre.body || { prompt: '{{prompt}}' }, vars)];
  if (!cre.body) bodies.push({ prompt: vars.prompt, mode: 'preview' }, { input: { prompt: vars.prompt } }, { text: vars.prompt });
  if (imageBuf) for (const bd of bodies) bd[cre.image_field || 'image'] = `data:${imageMime || 'image/png'};base64,` + imageBuf.toString('base64');
  const attempts = [];
  let t = null, okAuth = null, usedPath = null;
  outer:
  for (const a of auths) {
    const A = mkAuth(a);
    for (const p of paths) {
      const url = A.withQ(/^https?:/i.test(p) ? p : base + p);
      for (const bd of bodies) {
        let r;
        try { r = await fetch(url, { method: cre.method || 'POST', headers: A.H, body: JSON.stringify(bd), signal: AbortSignal.timeout(20000) }); }
        catch (e) { attempts.push(A.label + ' ' + p + '→red'); continue; }
        if (r.status === 401 || r.status === 403) { attempts.push(A.label + ' ' + p + '→' + r.status); break; } // otra auth
        if (!r.ok) { attempts.push(A.label + ' ' + p + '→' + r.status); if (attempts.length > 26) break outer; continue; }
        try { t = await r.json(); } catch { t = null; }
        if (t) { okAuth = A; usedPath = p; break outer; }
      }
    }
  }
  if (!t) throw new Error(prov.name + ': ningún endpoint aceptó la petición · probé: ' + attempts.slice(0, 9).join(' | ') + (attempts.length > 9 ? ' …' : '') + ' · abre 🔌 Conexiones → ✏️ y ajusta base_url/create con su documentación' + (prov.doc_url ? ' (' + prov.doc_url + ')' : ''));
  const { H, withQ } = okAuth;
  const fmt = /\.(glb|gltf|obj|ply|fbx|stl|usdz)(\?|$)/i;
  let urls = deepUrls(t).filter(u => fmt.test(u));
  const task = deepGet(t, prov.task_path || ['task_id', 'id', 'data.task_id', 'data.id', 'uuid', 'result', 'taskId', 'request_id', 'data.uuid', 'job_id', 'data.job_id', 'generation_id', 'task', 'data.task']);
  if (!urls.length && task != null) {
    const poll = prov.poll || {};
    const cands = [...new Set([poll.url, (usedPath && !/^https?:/i.test(usedPath)) ? usedPath.replace(/\/+$/, '') + '/{{task}}' : null, '/v1/tasks/{{task}}', '/v2/text-to-3d/{{task}}', '/api/v1/tasks/{{task}}', '/v1/generations/{{task}}', '/v1/status/{{task}}', '/v1/jobs/{{task}}'].filter(Boolean))];
    const done = (poll.done || ['succeeded', 'success', 'done', 'completed', 'finished', 'ok', 'complete']).map(x => String(x).toLowerCase());
    const fail = (poll.fail || ['failed', 'error', 'canceled', 'cancelled', 'banned', 'expired']).map(x => String(x).toLowerCase());
    let pollUrl = null;
    for (const c of cands) {
      const pu = withQ(/^https?:/i.test(c) ? tmplStr(c, { task }) : base + tmplStr(c, { task }));
      try { const r2 = await fetch(pu, { headers: H, signal: AbortSignal.timeout(10000) }); if (r2.status < 400) { pollUrl = c; break; } } catch {}
    }
    if (!pollUrl) pollUrl = cands[0];
    for (let i = 0; i < 90; i++) {
      await sleep(3200);
      const pu = withQ(/^https?:/i.test(pollUrl) ? tmplStr(pollUrl, { task }) : base + tmplStr(pollUrl, { task }));
      let st = null;
      try { st = await jfetch(pu, { headers: H }); } catch (e) { if (i > 4) throw new Error(prov.name + ' (sondeo): ' + e.message); continue; }
      const status = String(deepGet(st, poll.status_path || ['status', 'data.status', 'state', 'task_status', 'data.state']) || '').toLowerCase();
      urls = deepUrls(st).filter(u => fmt.test(u));
      if (urls.length && (!status || done.includes(status))) break;
      if (status && fail.includes(status)) throw new Error(prov.name + ': la tarea terminó en "' + status + '"');
      if (urls.length && i > 6) break;
    }
  }
  const glb = urls.find(u => /\.glb(\?|$)/i.test(u)) || urls[0];
  if (!glb) throw new Error(prov.name + ': respondió pero sin URL de modelo (glb/obj/fbx…) — ajusta task_path/poll de su spec en 🔌 Conexiones');
  let bin = null;
  try { bin = await fetch(glb, { headers: H }); } catch {}
  if (!bin || !bin.ok) bin = await fetch(glb);
  if (!bin.ok) throw new Error('descarga ' + prov.name + ' ' + bin.status);
  return Buffer.from(await bin.arrayBuffer());
}
/* Auto-configuración: lee OpenAPI/doc del proveedor y propone la spec (marca beta si es heurística) */
async function autoConfigProvider({ name, base_url, doc_url }) {
  const base = String(base_url || '').replace(/\/+$/, '');
  const out = { id: (safeName(name || base.replace(/^https?:\/\/(www\.|api\.)?/, '').split(/[/.]/)[0]).toLowerCase().replace(/[^a-z0-9_-]+/g, '') || 'custom'),
    name: name || base || doc_url || 'Proveedor', base_url: base || null, doc_url: doc_url || null, beta: true,
    auth: { type: 'bearer' }, create: { method: 'POST', url: '/v1/text-to-3d', body: { prompt: '{{prompt}}' }, image_field: 'image' },
    poll: { url: '/v1/tasks/{{task}}' }, confidence: 'baja' };
  const candidates = [];
  if (doc_url) candidates.push(doc_url);
  for (const b of [base, base.replace(/\/v\d+$/, '')]) if (b) candidates.push(b + '/openapi.json', b + '/swagger.json', b + '/v1/openapi.json', b + '/docs/openapi.json', b + '/api-docs');
  for (const u of [...new Set(candidates)]) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'bytgon-3d-studio', 'Accept': 'application/json,text/html;q=0.8' }, redirect: 'follow' });
      if (!r.ok) continue;
      const text = await r.text();
      let spec = null; try { spec = JSON.parse(text); } catch {}
      if (spec && (spec.openapi || spec.swagger) && spec.paths) {
        if (!out.base_url && spec.servers?.[0]?.url) out.base_url = String(spec.servers[0].url).replace(/\/+$/, '');
        const paths = Object.keys(spec.paths);
        const genP = paths.find(p2 => /text.?to.?3d|generat|create.*(model|mesh)|3d/i.test(p2) && spec.paths[p2].post);
        const pollP = paths.find(p2 => /\{(id|task|task_id|uuid)\}/i.test(p2) && spec.paths[p2].get) || null;
        if (genP) { out.create.url = genP.replace(/\{(\w+)\}/g, '{{$1}}'); out.confidence = 'alta'; }
        if (pollP) out.poll.url = pollP.replace(/\{(id|task|task_id|uuid)\}/i, '{{task}}');
        out.note = 'Configurado desde OpenAPI (' + u + ').';
        return out;
      }
      const apiBase = text.match(/https?:\/\/api\.[a-z0-9.-]+/i);
      if (apiBase && !out.base_url) out.base_url = apiBase[0];
      const ep = text.match(/["'`](\/(?:v\d+\/)?[a-z0-9\/_-]*(?:text-?to-?3d|generate|generation)[a-z0-9\/_-]*)["'`]/i);
      if (ep) { out.create.url = ep[1]; out.confidence = 'media'; out.note = 'Endpoints deducidos de la documentación (' + u + '). Revísalos si falla.'; return out; }
    } catch {}
  }
  out.note = 'No pude leer la doc: spec genérica beta. El motor deep-scan tolera variaciones; edítala si falla.';
  return out;
}

/* --- PARSER v2 (fallback local + add_from_prompt): entiende ~120 generadores,
       sinónimos ES/EN, categorías, verbos→animación, adjetivos, cantidades y
       varios ítems por prompt. MISMO código vive en 3d-studio.html (parser local). --- */
const COLOR_WORDS = { rojo:'#E05252', roja:'#E05252', red:'#E05252', azul:'#4E8FE0', blue:'#4E8FE0', verde:'#4CAF6D', green:'#4CAF6D',
  amarillo:'#F2C744', amarilla:'#F2C744', yellow:'#F2C744', rosa:'#EE6FA8', pink:'#EE6FA8', morado:'#A78BFA', morada:'#A78BFA', violeta:'#A78BFA', purple:'#A78BFA', lila:'#A78BFA',
  naranja:'#F08A3C', orange:'#F08A3C', blanco:'#EFEFEF', blanca:'#EFEFEF', white:'#EFEFEF', negro:'#1B1E26', negra:'#1B1E26', black:'#1B1E26',
  dorado:'#E8C36A', dorada:'#E8C36A', gold:'#E8C36A', oro:'#E8C36A', plateado:'#C9CDD6', plata:'#C9CDD6', silver:'#C9CDD6',
  gris:'#8A8F98', gray:'#8A8F98', grey:'#8A8F98', marron:'#8A5A33', brown:'#8A5A33', cafe:'#8A5A33',
  cian:'#27D3F5', cyan:'#27D3F5', turquesa:'#27D3F5', celeste:'#8FD0FF', beige:'#D9C6A5' };
const PROMPT_WORDS = [
  /* compuestos / escenas primero (más específico gana) */
  [/bosque|forest|selva|jungle/, 'forest'], [/ciudad|city|urban|metropoli/, 'city'], [/pueblo|aldea|village/, 'village'],
  [/rascacielos|edificio|building|skyscraper/, 'building'], [/molino|windmill/, 'windmill'], [/\bfaro(e?s)?\b|lighthouse/, 'lighthouse'],
  [/iglu|igloo/, 'igloo'], [/piramide|pyramid/, 'pyramid'], [/volcan|volcano/, 'volcano'],
  [/castillo|castle|fortaleza/, 'castle'], [/\btorre(e?s)?\b|tower/, 'tower'], [/casa|house|caba(ñ|n)a|hogar|cottage/, 'house'],
  /* animales (motor de criaturas) */
  [/perr[oa]|cachorro|\bdog(e?s)?\b|puppy/, 'dog'], [/gat[oa]|\bcat(e?s)?\b|kitten|minino/, 'cat'], [/caballo|yegua|poni|pony|horse/, 'horse'],
  [/\bvacas?\b|\btoros?\b|\bcows?\b|\bbulls?\b/, 'cow'], [/cerd[oa]|\bpig(e?s)?\b|cochino/, 'pig'], [/oveja|cordero|sheep|lamb/, 'sheep'],
  [/conej[oa]|rabbit|bunny/, 'rabbit'], [/\bos[oa]s?\b|\bbears?\b/, 'bear'], [/elefante|elephant/, 'elephant'],
  [/jirafa|giraffe/, 'giraffe'], [/\bleon(a|es|as)?\b|\blions?\b/, 'lion'], [/zorr[oa]|\bfox(e?s)?\b/, 'fox'], [/lobo|loba|wolf/, 'wolf'],
  [/cierv[oa]|venado|deer|reno|reindeer/, 'deer'], [/pinguino|penguin/, 'penguin'], [/buho|lechuza|\bowl(e?s)?\b/, 'owl'],
  [/\bpat[oa]s?\b|\bducks?\b/, 'duck'], [/gallina|pollo|chicken|hen|gallo|rooster/, 'chicken'], [/pajaro|\bave(e?s)?\b|\bbird(e?s)?\b|loro|parrot|paloma/, 'bird'],
  [/tiburon|shark/, 'shark'], [/delfin|dolphin/, 'dolphin'], [/ballena|whale/, 'whale'], [/\bpez(e?s)?\b|peces|\bfish(e?s)?\b/, 'fish'],
  [/tortuga|turtle/, 'turtle'], [/\branas?\b|\bsapos?\b|frog|toad/, 'frog'], [/serpiente|snake|culebra/, 'snake'],
  [/ara(ñ|n)a|spider/, 'spider'], [/dragon/, 'dragon'], [/dinosaurio|\bdino(e?s)?\b|t-?rex|tiranosaurio/, 'dino'],
  [/pulpo|octopus/, 'octopus'], [/cangrejo|crab/, 'crab'], [/mariposa|butterfly/, 'butterfly'], [/abeja|\bbee(e?s)?\b|avispa/, 'bee'],
  /* vehículos */
  [/cohete|rocket/, 'rocket'], [/helicoptero|helicopter/, 'helicopter'], [/avion|aeroplano|\bplane(e?s)?\b|airplane|jet/, 'plane'],
  [/\btren(e?s)?\b|train|locomotora/, 'train'], [/camion|truck|lorry/, 'truck'], [/bici|bicicleta|\bbike(e?s)?\b|bicycle/, 'bike'],
  [/coche|carro|auto\b|\bcar(e?s)?\b/, 'car'], [/ovni|\bufo(e?s)?\b|platillo/, 'ufo'], [/barco|\bboat(e?s)?\b|velero|\bship(e?s)?\b|nave/, 'ship'],
  /* naturaleza */
  [/\bpino(e?s)?\b|pine|abeto/, 'pine'], [/palmera|\bpalm(e?s)?\b/, 'palm'], [/arbol|\btree(e?s)?\b/, 'tree'], [/arbusto|\bbush(e?s)?\b|matorral/, 'bush'],
  [/flor(es)?|flower|rosa\b(?! \w)/, 'flower'], [/hierba|cesped|grass/, 'grass'], [/roca|piedra|rock|stone/, 'rock'],
  [/monta(ñ|n)a|mountain/, 'mountain'], [/terreno|terrain|colina|hill/, 'terrain'], [/nube|cloud/, 'cloud'],
  [/tronco|\blog(e?s)?\b/, 'log'], [/cactus/, 'cactus'], [/seta|hongo|mushroom/, 'mushroom'],
  /* objetos / props */
  [/hoguera|fogata|campfire|bonfire/, 'campfire'], [/tienda de campa|carpa|\btent(e?s)?\b/, 'tent'], [/antorcha|torch/, 'torch'],
  [/\bcamas?\b|\bbeds?\b/, 'bed'], [/sofa|couch/, 'sofa'], [/estanteria|libreria|bookshelf|shelf/, 'bookshelf'],
  [/puerta|\bdoor(e?s)?\b/, 'door'], [/escalera|stairs|steps/, 'stairs'], [/\bbancos?\b|bench/, 'bench'],
  [/guitarra|guitar/, 'guitar'], [/\btele(e?s)?\b|television|\btv(e?s)?\b/, 'tv'], [/portatil|laptop|ordenador|computer/, 'laptop'],
  [/movil|telefono|\bphone(e?s)?\b|smartphone/, 'phone'], [/reloj|clock|watch/, 'clock'], [/libro|\bbook(e?s)?\b/, 'book'],
  [/botella|bottle/, 'bottle'], [/cofre|chest\b/, 'chest'], [/llave|\bkey(e?s)?\b/, 'key'], [/corona|crown/, 'crown'],
  [/moneda|\bcoin(e?s)?\b/, 'coin'], [/pocion|potion|pocima/, 'potion'], [/escudo|shield/, 'shield'],
  [/hacha|\baxe(e?s)?\b/, 'axe'], [/martillo|hammer/, 'hammer'], [/\bpico(e?s)?\b|pickaxe/, 'pickaxe'], [/varita|\bwand(e?s)?\b/, 'wand'],
  [/globo|balloon/, 'balloon'], [/paraguas|sombrilla|umbrella/, 'umbrella'], [/farola|streetlight|lamppost/, 'streetlight'],
  [/\bcono(e?s)?\b de trafico|trafficcone|cone naranja/, 'trafficcone'], [/cartel|se(ñ|n)al|signpost|letrero/, 'signpost'],
  [/estrella|\bstar(e?s)?\b/, 'star'], [/corazon|heart/, 'heart'],
  [/espada|sword|katana/, 'sword'], [/\bmesas?\b|table|escritorio|desk/, 'table'], [/\bsillas?\b|chair/, 'chair'],
  [/\btazas?\b|\bcopas?\b|\bcups?\b|\bmugs?\b/, 'cup'], [/lampara|\blamp(e?s)?\b/, 'lamp'], [/farol\b|lantern/, 'lamp'],
  [/planeta|planet|saturno/, 'planet'], [/cristal|gema|crystal|\bgem(e?s)?\b|diamante|diamond/, 'crystal'],
  [/barril|barrel/, 'barrel'], [/caja|crate|\bbox(e?s)?\b/, 'crate'], [/mu(ñ|n)eco de nieve|snowman/, 'snowman'],
  [/pozo|\bwell(e?s)?\b/, 'well'], [/valla|cerca|fence/, 'fence'], [/puente|bridge/, 'bridge'],
  /* comida */
  [/hamburguesa|burger/, 'burger'], [/tarta|pastel|\bcake(e?s)?\b/, 'cake'], [/donut|dona|rosquilla|doughnut/, 'donut'], [/manzana|apple/, 'apple'],
  /* robots como prop si no hay verbo (el parser decide personaje si hay acción) */
  [/robot|androide|android/, 'robotprop']
];
const CATEGORY_POOLS = {
  animal: PROC_ANIMALS, mascota: ['dog','cat','rabbit','bird'], criatura: PROC_ANIMALS, monstruo: ['dragon','dino','spider','octopus'],
  vehiculo: ['car','truck','plane','helicopter','train','bike','ship','rocket'], mueble: ['table','chair','sofa','bed','bookshelf','bench','lamp'],
  arma: ['sword','axe','hammer','shield','wand','pickaxe'], comida: ['burger','cake','donut','apple'],
  planta: ['tree','pine','palm','flower','bush','cactus','grass'], edificio: ['house','building','tower','castle','windmill','lighthouse'],
  naturaleza: ['tree','rock','mountain','flower','cloud','mushroom'], juguete: ['balloon','robotprop','car','bike'], tesoro: ['chest','crown','coin','crystal','key']
};
const CATEGORY_ALIASES = [ [/animal(es)?|animals?/, 'animal'], [/mascota|pet\b/, 'mascota'], [/criatura|creature/, 'criatura'], [/monstruo|monster/, 'monstruo'],
  [/vehiculo|vehicle/, 'vehiculo'], [/mueble|furniture/, 'mueble'], [/arma|weapon/, 'arma'], [/comida|food/, 'comida'],
  [/planta|plant/, 'planta'], [/edificio(s)? variados|buildings?/, 'edificio'], [/naturaleza|nature/, 'naturaleza'], [/juguete|toy\b/, 'juguete'], [/tesoro|treasure/, 'tesoro'] ];
const VERB_CLIPS = [ [/bail|danc/, 'dance'], [/corr(e|iendo)|runn|sprint/, 'run'], [/salt|jump/, 'jump'], [/vol(ando|ar)|fly|flying/, 'fly'],
  [/camin|andando|walk/, 'walk'], [/salud(a|ando)|wav(e|ing)/, 'wave'], [/pele|pu(ñ|n)etazo|punch|box/, 'punch'], [/patad|kick/, 'kick'],
  [/sentad|sit/, 'sit'], [/celebr|cheer|festej/, 'cheer'], [/nad(a|ando)|swim/, 'swim'], [/aplaud|clap/, 'clap'], [/reverenc|bow\b/, 'bow'],
  [/salute|saludo militar/, 'salute'], [/zombi/, 'zombie'], [/trep|escal|climb/, 'climb'], [/gate(a|ando)|crawl/, 'crawl'],
  [/sigilo|sneak/, 'sneak'], [/dispar|shoot/, 'shoot'], [/espadazo|slash|acuchill/, 'slash'], [/muert[oa]|dying|die\b/, 'die'],
  [/mirando|look(ing)? around|observ/, 'look'], [/gira(ndo)?|spinning|rotando/, 'spin'], [/flot(a|ando)|float/, 'float'], [/rebota|bounc/, 'bounce'], [/orbita|orbit/, 'orbit'] ];
const CHAR_CLIP_SET = new Set(CHAR_CLIPS), PROP_CLIP_SET = new Set(PROP_CLIPS);
const CHARACTER_WORDS = /person(a|aje)|humano|human\b|chic[oa]|ni(ñ|n)[oa]|hombre|mujer|se(ñ|n)or|guerrer|soldad|caballero|knight|bailar[íi]n|bailarina|explorad|hero|heroe|amig[oa]|gente|\bguy\b|\bgirl\b|\bboy\b|\bman\b|\bwoman\b|warrior|dancer|zombie|zombi|alien|extraterrestre|mago|wizard|brujo/;
const NUM_WORDS = { un:1, una:1, uno:1, one:1, dos:2, two:2, tres:3, three:3, cuatro:4, four:4, cinco:5, five:5, seis:6, six:6, siete:7, seven:7, ocho:8, eight:8, nueve:9, nine:9, diez:10, ten:10, docena:12 };
const norm3d = s => String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
function hashSeed3d(s) { return Math.abs([...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 7)) % 99999; }
function parseItem3d(frag, fullSeed) {
  const s = norm3d(frag);
  const it = { kind: 'proc', gen: null, seed: hashSeed3d(frag) || fullSeed, params: {}, count: 1, arrangement: null, clip: null, name: frag.trim().slice(0, 26) || null };
  /* color / material / tamaño */
  const hexm = s.match(/#[0-9a-f]{6}/); if (hexm) it.params.color = hexm[0];
  for (const [w, hex] of Object.entries(COLOR_WORDS)) if (new RegExp('\\b' + w + '(e?s)?\\b').test(s)) { it.params.color = hex; break; }
  if (/gigante|enorme|colosal|huge|giant/.test(s)) it.params.scale = 2.3;
  else if (/grande|\bbig\b|large/.test(s)) it.params.scale = 1.7;
  else if (/bebe|baby|mini|diminut|tiny/.test(s)) it.params.scale = 0.45;
  else if (/peque(ñ|n)|small/.test(s)) it.params.scale = 0.6;
  if (/metalic|metal\b|cromado|chrome/.test(s)) { it.params.metal = 0.9; it.params.rough = 0.25; }
  if (/dorad|de oro|golden/.test(s)) { it.params.color = COLOR_WORDS.dorado; it.params.metal = 0.95; it.params.rough = 0.25; }
  if (/brillante|neon|glow|luminos|fluorescente/.test(s)) it.params.glow = 1.4;
  if (/de madera|wooden/.test(s)) it.params.tex = 'wood';
  if (/de ladrillo|brick/.test(s)) it.params.tex = 'bricks';
  if (/de cristal|de vidrio|transparente|glass/.test(s)) it.params.opacity = 0.55;
  /* cantidad */
  const nm = s.match(/\b(\d{1,3})\b/); if (nm) it.count = Math.min(60, Math.max(1, +nm[1]));
  else { for (const [w, n] of Object.entries(NUM_WORDS)) if (new RegExp('\\b' + w + '\\b').test(s)) { it.count = n; break; } }
  if (/muchos|muchas|\bmany\b|monton|crowd|multitud|rebano|manada|bandada|enjambre/.test(s)) it.count = Math.max(it.count, 8);
  else if (/varios|varias|algunos|algunas|several|\bfew\b|grupo|group/.test(s)) it.count = Math.max(it.count, 5);
  /* verbo → clip */
  for (const [re, clip] of VERB_CLIPS) if (re.test(s)) { it.clip = clip; break; }
  /* ¿personaje humano? */
  if (CHARACTER_WORDS.test(s) || (/robot/.test(s) && it.clip && CHAR_CLIP_SET.has(it.clip))) {
    it.kind = 'character';
    it.style = /robot|androide|android/.test(s) ? 'robot' : /alien|extraterrestre/.test(s) ? 'alien' : /madera|wood/.test(s) ? 'wood' : 'toon';
    if (/zombi/.test(s) && (!it.clip || it.clip === 'walk')) it.clip = 'zombie';
    if (!it.clip) it.clip = 'idle';
    return it;
  }
  /* keyword directa */
  for (const [re, g] of PROMPT_WORDS) if (re.test(s)) { it.gen = g; break; }
  /* categoría → elige del pool con la seed */
  if (!it.gen) for (const [re, cat] of CATEGORY_ALIASES) if (re.test(s)) { const pool = CATEGORY_POOLS[cat]; it.gen = pool[it.seed % pool.length]; break; }
  /* fuzzy: tokens vs nombres de generadores */
  if (!it.gen) {
    const toks = s.split(/[^a-z0-9]+/).filter(t => t.length > 3);
    outer: for (const t of toks) for (const g of PROC_GENS) if (g.startsWith(t.slice(0, 4)) || t.startsWith(g.slice(0, 4))) { it.gen = g; break outer; }
  }
  /* fallback vistoso variado (nunca más "siempre una roca") */
  if (!it.gen) { const SHOW = ['crystal','planet','robotprop','dragon','castle','rocket','tree','house']; it.gen = SHOW[it.seed % SHOW.length]; }
  /* plural del sustantivo → varios */
  if (it.count === 1 && /\b(arboles|pinos|rocas|casas|flores|estrellas|monedas|nubes|perros|gatos|peces|pajaros|caballos|arbustos|setas|edificios|coches|trees|rocks|houses|flowers|stars|coins|clouds|dogs|cats|birds|horses|cars|fishes)\b/.test(s)) it.count = 5;
  /* clip solo si es compatible con props */
  if (it.clip && !PROP_CLIP_SET.has(it.clip)) {
    const MAP = { dance: 'shake', run: 'orbit', walk: 'orbit', jump: 'bounce', fly: 'float', swim: 'float', cheer: 'bounce' };
    it.clip = MAP[it.clip] || null;
  }
  return it;
}
function parsePrompt3D(prompt) {
  const raw = String(prompt || '').trim();
  const frags = raw.split(/\s+con\s+|\s+y\s+|\s+junto a\s+|\s+and\s+|\s+with\s+|\s*\+\s*|,/i).map(x => x.trim()).filter(Boolean).slice(0, 4);
  const seed = hashSeed3d(raw);
  const items = (frags.length ? frags : [raw]).map(f => parseItem3d(f, seed));
  const s = norm3d(raw);
  for (const it of items) if (it.count > 1 && !it.arrangement) it.arrangement = /fila|linea|line|row/.test(s) ? 'line' : /circulo|circle|corro/.test(s) ? 'circle' : /cuadricula|grid/.test(s) ? 'grid' : 'scatter';
  return { items, seed, text: raw };
}
function localSpecFromPrompt(prompt) { /* compat v51: primer ítem procedural */
  const { items } = parsePrompt3D(prompt);
  const it = items.find(i => i.kind === 'proc') || items[0];
  const params = { ...it.params };
  return { gen: it.gen || 'crystal', seed: it.seed, params };
}
/* Convierte los ítems del parser en ops del proyecto (usado por gen3d local y add_from_prompt) */
function opsFromParsed(parsed, at) {
  const ops = [], base = arr3(at, [0, 0, 0]);
  parsed.items.forEach((it, idx) => {
    const off = [base[0] + idx * 2.2, base[1], base[2]];
    const mat = {};
    if (it.params.metal != null) mat.metal = it.params.metal;
    if (it.params.rough != null) mat.rough = it.params.rough;
    if (it.params.opacity != null) mat.opacity = it.params.opacity;
    if (it.params.tex) mat.tex = it.params.tex;
    if (it.params.glow) { mat.emissive = it.params.color || '#7FE0D8'; mat.emissiveI = it.params.glow; }
    const spec = it.kind === 'character'
      ? { kind: 'character', character: { style: it.style || 'toon', seed: it.seed % 9999 }, clip: it.clip || 'idle' }
      : { kind: 'proc', proc: { gen: it.gen, seed: it.seed, params: (() => { const q = { ...it.params }; delete q.scale; return q; })() } };
    if (it.params.color) spec.color = it.params.color;
    if (it.params.scale) spec.scale = it.params.scale;
    if (Object.keys(mat).length) spec.material = mat;
    if (it.count > 1) ops.push({ op: 'arrange', mode: it.arrangement || 'scatter', generate: spec, count: it.count, size: Math.max(6, it.count * 1.6), center: off, seed: it.seed, vary_scale: it.kind === 'proc' });
    else ops.push({ op: 'add_object', ...spec, name: it.name || undefined, position: off });
    if (it.clip && it.kind !== 'character') ops.push({ op: '_anim_last', clip: it.clip });
    if (it.clip && it.kind === 'character' && it.count > 1) ops.push({ op: '_anim_last', clip: it.clip });
  });
  return ops;
}

async function gen3D(repo, branch, token, body) {
  const userKeys = body.user_keys || {};
  const prompt = body.prompt ? String(body.prompt) : null;
  let imageBuf = null, imageMime = 'image/png';
  if (body.image) {
    const d = dataUrlToBuf(body.image);
    if (d) { imageBuf = d.buf; imageMime = d.mime; }
    else { imageBuf = await resolveBinary(repo, branch, token, body.image); imageMime = /\.jpe?g(\?|$)/i.test(body.image) ? 'image/jpeg' : 'image/png'; }
  }
  if (!prompt && !imageBuf) throw new Error('gen3d necesita prompt o image');
  const want = body.provider && body.provider !== 'auto' ? String(body.provider) : null;
  const chain = [];
  const kMeshy = pickKey(userKeys, 'MESHY_API_KEY'), kTripo = pickKey(userKeys, 'TRIPO_API_KEY'),
        kRodin = pickKey(userKeys, 'RODIN_API_KEY', 'HYPER3D_API_KEY'), kStab = pickKey(userKeys, 'STABILITY_API_KEY'),
        kRepl = pickKey(userKeys, 'REPLICATE_API_TOKEN');
  if (kMeshy) chain.push({ id: 'meshy', fn: () => genMeshy(kMeshy, { prompt, imageBuf, imageMime, art_style: body.art_style }) });
  if (kTripo) chain.push({ id: 'tripo', fn: () => genTripo(kTripo, { prompt, imageBuf, imageMime }) });
  if (kRodin) chain.push({ id: 'hyper3d', fn: () => genRodin(kRodin, { prompt, imageBuf, imageMime }) });
  if (kStab && imageBuf) chain.push({ id: 'stability', fn: () => genStability(kStab, { imageBuf, imageMime }) });
  if (kRepl) chain.push({ id: 'replicate', fn: () => genReplicate(kRepl, { prompt, imageBuf, imageMime }) });
  /* proveedores personalizados (Neural4D y los que añada el usuario) — se auto-encadenan si tienen key */
  let customProviders = [];
  try { customProviders = await loadCustomProviders(repo, branch, token); } catch {}
  for (const cp of customProviders) {
    const ck = customKeyFor(cp.id, userKeys);
    if (ck) chain.push({ id: cp.id, fn: () => genCustom(cp, ck, { prompt, imageBuf, imageMime }) });
  }
  const order = want ? chain.filter(c => c.id === want) : chain;
  if (want && !order.length && want !== 'local') throw new Error(`proveedor ${want} sin key (pégala en 3D Studio → 🔌 Conexiones o en Vercel env)`);
  const tried = [];
  for (const c of order) {
    try {
      const glb = await c.fn();
      const base = safeName((prompt || 'imagen').slice(0, 42)).replace(/ /g, '_');
      const path = (body.save_to && String(body.save_to).startsWith('assets/')) ? String(body.save_to)
                 : `${MODELS_DIR}/${Date.now().toString(36)}_${base}.glb`;
      await ghWriteB64(repo, branch, path, glb.toString('base64'), `3d-studio: IA ${c.id} — ${base}`.slice(0, 90), token);
      const out = { ok: true, provider: c.id, path, url: '/api/asset?path=' + encodeURIComponent(path), bytes: glb.length, tried };
      if (body.insert_into_project) {
        const ins = await agent3DOps(repo, branch, token, { project_id: body.insert_into_project, ops: [
          { op: 'add_object', kind: 'asset', asset: { path }, name: body.name || base, position: arr3(body.at, [0, 0, 0]) } ] });
        out.inserted = { project_id: body.insert_into_project, rev: ins.rev, id: ins.results?.[0]?.id };
      }
      return out;
    } catch (e) { tried.push({ provider: c.id, error: String(e.message).slice(0, 240) }); }
  }
  /* fallback local: la UI construye el/los modelos con el generador procedural (parser v2, multi-ítem) */
  if (prompt && (!want || want === 'local')) {
    const parsed = parsePrompt3D(prompt);
    const spec = localSpecFromPrompt(prompt); // compat v51 (primer ítem)
    const out = { ok: true, provider: 'local', local: true, spec, items: parsed.items, tried,
      note: 'Sin key de IA 3D: construido al instante con el generador procedural v2 (~' + PROC_GENS.length + ' generadores + personajes, gratis, con seed). Pega una key (Meshy/Tripo/Hyper3D/Neural4D…) en 🔌 Conexiones para modelos IA reales.' };
    if (body.insert_into_project) {
      const ins = await agent3DOps(repo, branch, token, { project_id: body.insert_into_project, ops: [
        { op: 'add_from_prompt', prompt, at: arr3(body.at, [0, 0, 0]) } ] });
      out.inserted = { project_id: body.insert_into_project, rev: ins.rev, ids: ins.results?.[0]?.ids, parsed: ins.results?.[0]?.parsed };
    }
    return out;
  }
  const err = new Error('Todos los proveedores fallaron o faltan keys'); err.tried = tried; throw err;
}
export async function agent3DGenerate(repo, branch, token, args) { return gen3D(repo, branch, token, args); }

/* ====================== catálogo libre + biblioteca */
const KHR = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models';
const TJS = 'https://raw.githubusercontent.com/mrdoob/three.js/r160/examples/models/gltf';
const ASSET_CATALOG = [
  { id: 'fox',      name: 'Zorro (animado: Survey/Walk/Run)', emoji: '🦊', url: `${KHR}/Fox/glTF-Binary/Fox.glb`, animated: true },
  { id: 'cesium',   name: 'CesiumMan (riggeado + walk)',      emoji: '🚶', url: `${KHR}/CesiumMan/glTF-Binary/CesiumMan.glb`, rigged: true },
  { id: 'brain',    name: 'BrainStem (robot animado)',        emoji: '🤖', url: `${KHR}/BrainStem/glTF-Binary/BrainStem.glb`, animated: true },
  { id: 'duck',     name: 'Pato clásico',                     emoji: '🦆', url: `${KHR}/Duck/glTF-Binary/Duck.glb` },
  { id: 'helmet',   name: 'Casco dañado (PBR pro)',           emoji: '🪖', url: `${KHR}/DamagedHelmet/glTF-Binary/DamagedHelmet.glb` },
  { id: 'avocado',  name: 'Aguacate',                          emoji: '🥑', url: `${KHR}/Avocado/glTF-Binary/Avocado.glb` },
  { id: 'boombox',  name: 'BoomBox',                           emoji: '📻', url: `${KHR}/BoomBox/glTF-Binary/BoomBox.glb` },
  { id: 'bottle',   name: 'Botella de agua',                   emoji: '🍼', url: `${KHR}/WaterBottle/glTF-Binary/WaterBottle.glb` },
  { id: 'lantern',  name: 'Farol',                             emoji: '🏮', url: `${KHR}/Lantern/glTF-Binary/Lantern.glb` },
  { id: 'toycar',   name: 'Coche de juguete',                  emoji: '🏎️', url: `${KHR}/ToyCar/glTF-Binary/ToyCar.glb` },
  { id: 'fish',     name: 'Pez payaso (barba)',                emoji: '🐠', url: `${KHR}/BarramundiFish/glTF-Binary/BarramundiFish.glb` },
  { id: 'corset',   name: 'Corsé (PBR)',                       emoji: '🎀', url: `${KHR}/Corset/glTF-Binary/Corset.glb` },
  { id: 'milktruck',name: 'Camión de leche (ruedas animadas)', emoji: '🚚', url: `${KHR}/CesiumMilkTruck/glTF-Binary/CesiumMilkTruck.glb`, animated: true },
  { id: 'soldier',  name: 'Soldado (riggeado: Idle/Walk/Run)', emoji: '🪖', url: `${TJS}/Soldier.glb`, rigged: true, animated: true },
  { id: 'xbot',     name: 'X Bot (riggeado, 6 clips Mixamo)',  emoji: '🤖', url: `${TJS}/Xbot.glb`, rigged: true, animated: true },
  { id: 'robotx',   name: 'Robot expresivo (14 clips)',        emoji: '🦾', url: `${TJS}/RobotExpressive/RobotExpressive.glb`, animated: true },
  { id: 'horse',    name: 'Caballo (galope)',                  emoji: '🐎', url: `${TJS}/Horse.glb`, animated: true },
  { id: 'flamingo', name: 'Flamenco (vuelo)',                  emoji: '🦩', url: `${TJS}/Flamingo.glb`, animated: true },
  { id: 'parrot',   name: 'Loro (vuelo)',                      emoji: '🦜', url: `${TJS}/Parrot.glb`, animated: true },
  { id: 'stork',    name: 'Cigüeña (vuelo)',                   emoji: '🦢', url: `${TJS}/Stork.glb`, animated: true }
];
/* ---------- Búsqueda de modelos en internet (sin gastar tokens de IA) ---------- */
async function assetSearch(repo, branch, token, { query, source = 'all', limit = 18 } = {}) {
  const q = String(query || '').trim();
  if (!q) throw new Error('query requerida (ej. "dragon", "sword", "low poly tree") — fuentes: all|curated|github|sketchfab|polyhaven|animations|packs');
  const lim = clamp(limit, 1, 40);
  const items = [], errors = [];
  const want = s => source === 'all' || source === s;
  if (want('curated')) {
    const ql = q.toLowerCase();
    for (const it of ASSET_CATALOG) if ((it.name + ' ' + it.id).toLowerCase().includes(ql))
      items.push({ source: 'curated', name: it.name, url: it.url, emoji: it.emoji, license: 'libre', animated: !!it.animated, rigged: !!it.rigged });
  }
  if (want('animations') || want('packs')) {
    // packs y clips del propio repo
    try {
      const repoFiles = await libraryList(repo, branch, token, { dirs: ['assets/3d/packs', 'assets/3d/clips'], limit: 200 });
      const ql2 = q.toLowerCase();
      for (const f of repoFiles) if (f.name.toLowerCase().includes(ql2) || ql2 === 'all' || ql2 === '*')
        items.push({ source: 'repo', kind: 'anim', name: f.name, path: f.path, url: f.url, license: 'según el pack' });
    } catch (e) { errors.push('repo: ' + String(e.message).slice(0, 120)); }
  }
  if (want('animations')) {
    // bibliotecas de animación libres en GitHub (.fbx / .bvh / .glb)
    for (const ext of ['fbx', 'bvh']) {
      try {
        const d = await gh(`/search/code?q=${encodeURIComponent(q + ' animation')}+extension:${ext}&per_page=${Math.min(lim, 8)}`, { token });
        for (const it of (d.items || [])) {
          const raw = `https://raw.githubusercontent.com/${it.repository.full_name}/HEAD/${it.path.split('/').map(encodeURIComponent).join('/')}`;
          items.push({ source: 'github', kind: 'anim', name: it.name, url: raw, page: it.html_url, repo: it.repository.full_name, license: 'ver licencia del repo' });
        }
      } catch (e) { errors.push('github ' + ext + ': ' + String(e.message).slice(0, 120)); }
    }
  }
  if (want('github')) {
    try {
      const d = await gh(`/search/code?q=${encodeURIComponent(q)}+in:path+extension:glb&per_page=${Math.min(lim, 15)}`, { token });
      for (const it of (d.items || [])) {
        const raw = `https://raw.githubusercontent.com/${it.repository.full_name}/HEAD/${it.path.split('/').map(encodeURIComponent).join('/')}`;
        items.push({ source: 'github', name: it.name, url: raw, page: it.html_url, repo: it.repository.full_name, license: 'ver licencia del repo' });
      }
    } catch (e) { errors.push('github: ' + String(e.message).slice(0, 140)); }
  }
  if (want('sketchfab')) {
    try {
      const r = await fetch(`https://api.sketchfab.com/v3/search?type=models&downloadable=true&q=${encodeURIComponent(q)}&count=${Math.min(lim, 16)}`, { headers: { 'User-Agent': 'bytgon-3d-studio' } });
      const d = await r.json();
      for (const m of (d.results || [])) items.push({ source: 'sketchfab', name: m.name, sketchfab_uid: m.uid, page: m.viewerUrl,
        thumb: (m.thumbnails?.images || []).slice().sort((a, b) => (a.width || 0) - (b.width || 0))[0]?.url || null,
        license: m.license?.label || 'CC (ver página)', note: 'importar requiere tu token de Sketchfab (🔌 Conexiones)' });
    } catch (e) { errors.push('sketchfab: ' + String(e.message).slice(0, 140)); }
  }
  if (want('polyhaven')) {
    try {
      const r = await fetch('https://api.polyhaven.com/assets?t=models', { headers: { 'User-Agent': 'bytgon-3d-studio' } });
      const d = await r.json();
      const ql = q.toLowerCase(); let n = 0;
      for (const [id, a] of Object.entries(d)) {
        const hay = (id + ' ' + (a.name || '') + ' ' + (a.tags || []).join(' ') + ' ' + (a.categories || []).join(' ')).toLowerCase();
        if (!hay.includes(ql)) continue;
        items.push({ source: 'polyhaven', name: a.name || id, polyhaven_id: id, page: 'https://polyhaven.com/a/' + id,
          thumb: `https://cdn.polyhaven.com/asset_img/thumbs/${id}.png?width=128`, license: 'CC0' });
        if (++n >= Math.min(lim, 12)) break;
      }
    } catch (e) { errors.push('polyhaven: ' + String(e.message).slice(0, 140)); }
  }
  return { ok: true, query: q, source, count: items.length, items: items.slice(0, lim + 24), errors,
    hint: 'importa con asset_import {url} (github/curated), {sketchfab_uid} (+token en 🔌) o {polyhaven_id}; o añade directo con studio3d_ops add_object kind:"asset" asset:{url}' };
}
async function sketchfabDownloadUrl(uid, tokenSk) {
  if (!tokenSk) throw new Error('Sketchfab requiere tu API token (pégalo en 🔌 Conexiones → Sketchfab)');
  const d = await jfetch(`https://api.sketchfab.com/v3/models/${encodeURIComponent(uid)}/download`, { headers: { Authorization: 'Token ' + tokenSk, 'User-Agent': 'bytgon-3d-studio' } });
  const url = d.glb?.url || null;
  if (!url) throw new Error('ese modelo de Sketchfab no ofrece GLB directo (solo gltf.zip)');
  return url;
}
async function polyhavenGltfUrl(id) {
  const f = await jfetch('https://api.polyhaven.com/files/' + encodeURIComponent(id), { headers: { 'User-Agent': 'bytgon-3d-studio' } });
  const g = f.gltf || {};
  const res = g['1k'] || g['2k'] || g[Object.keys(g)[0]];
  const entry = res?.gltf || res;
  if (!entry?.url) throw new Error('Poly Haven: ' + id + ' no publica glTF');
  return entry.url;
}
async function assetImport(repo, branch, token, args) {
  let { url, name, folder } = args;
  if (args.sketchfab_uid) { url = await sketchfabDownloadUrl(args.sketchfab_uid, customKeyFor('sketchfab', args.user_keys || {})); name = name || 'sketchfab_' + args.sketchfab_uid; }
  else if (args.polyhaven_id) { url = await polyhavenGltfUrl(args.polyhaven_id); name = name || args.polyhaven_id; }
  if (!/^https?:\/\//i.test(String(url||''))) throw new Error('url inválida');
  const r = await fetch(url, { headers: { 'User-Agent': 'bytgon-3d-studio' }, redirect: 'follow' });
  if (!r.ok) throw new Error('descarga ' + r.status);
  let buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 24 * 1024 * 1024) throw new Error('archivo > 24MB (usa un GLB más ligero)');
  const extM = String(url).match(/\.(glb|gltf|obj|stl|fbx|png|jpe?g|webp|svg)(\?|$)/i);
  const ext = extM ? extM[1].toLowerCase().replace('jpeg', 'jpg') : 'glb';
  if (ext === 'gltf') {
    /* glTF con recursos externos (.bin/texturas): reescribe uris relativas a absolutas → cargan desde su CDN */
    try {
      const j = JSON.parse(buf.toString('utf8'));
      const abs = u => /^(https?:|data:)/i.test(u) ? u : new URL(u, url).href;
      for (const b of j.buffers || []) if (b.uri) b.uri = abs(b.uri);
      for (const im of j.images || []) if (im.uri) im.uri = abs(im.uri);
      buf = Buffer.from(JSON.stringify(j), 'utf8');
    } catch {}
  }
  const dir = folder && String(folder).startsWith('assets/') ? String(folder).replace(/\/+$/, '')
            : (['png','jpg','webp','svg'].includes(ext) ? TEX_DIR : MODELS_DIR);
  const base = safeName(name || decodeURIComponent(String(url).split('/').pop().split('?')[0]).replace(/\.\w+$/, '')).replace(/ /g, '_');
  const path = `${dir}/${Date.now().toString(36)}_${base}.${ext}`;
  await ghWriteB64(repo, branch, path, buf.toString('base64'), `3d-studio: importar ${base}.${ext}`, token);
  return { ok: true, path, url: '/api/asset?path=' + encodeURIComponent(path), bytes: buf.length };
}
async function libraryList(repo, branch, token, { dirs, limit } = {}) {
  const roots = Array.isArray(dirs) && dirs.length ? dirs : [MODELS_DIR, TEX_DIR, RENDERS_DIR];
  const out = [];
  const push = (d, f) => out.push({ path: `${d}/${f.name}`, name: f.name, size: f.size, url: '/api/asset?path=' + encodeURIComponent(`${d}/${f.name}`) });
  for (const d of roots) {
    let ls = [];
    try { ls = await ghList(repo, branch, d, token); } catch { continue; }
    for (const f of ls) {
      if (f.type === 'dir') { // un nivel de subcarpetas (clips/<pack>, packs/<autor>)
        try {
          for (const f2 of await ghList(repo, branch, `${d}/${f.name}`, token)) {
            if (f2.type !== 'file') continue;
            push(d, { name: `${f.name}/${f2.name}`, size: f2.size });
            if (out.length >= (limit || 200)) return out;
          }
        } catch {}
        continue;
      }
      if (f.type !== 'file') continue;
      push(d, f);
      if (out.length >= (limit || 200)) return out;
    }
  }
  return out;
}
export async function agent3DAssets(repo, branch, token, args) {
  const op = String(args.op || 'library');
  if (op === 'catalog') return { ok: true, catalog: ASSET_CATALOG, hint: 'usa op:"import" con la url para guardarlo en el repo, o añádelo directo a un proyecto con studio3d_ops add_object kind:"asset" asset:{url}' };
  if (op === 'import') {
    const r = await assetImport(repo, branch, token, args);
    if (args.insert_into_project) {
      const ins = await agent3DOps(repo, branch, token, { project_id: args.insert_into_project, ops: [
        { op: 'add_object', kind: 'asset', asset: { path: r.path }, name: args.name, position: arr3(args.at, [0, 0, 0]) } ] });
      r.inserted = { project_id: args.insert_into_project, rev: ins.rev, id: ins.results?.[0]?.id };
    }
    return r;
  }
  if (op === 'library') return { ok: true, files: await libraryList(repo, branch, token, args) };
  if (op === 'delete') { if (!/^assets\/3d\//.test(args.path||'')) throw new Error('solo assets/3d/*'); await ghDelete(repo, branch, args.path, '3d-studio: borrar asset', token); return { ok: true }; }
  if (op === 'search') { const r = await assetSearch(repo, branch, token, args); if (args.insert_first && r.items[0]?.url) { const imp = await assetImport(repo, branch, token, { url: r.items[0].url, name: r.items[0].name }); r.imported = imp; } return r; }
  if (op === 'providers') { let customs = []; try { customs = await loadCustomProviders(repo, branch, token); } catch {} return { ok: true, providers: tdProvidersStatus(args.user_keys || {}, customs) }; }
  if (op === 'providers_custom') return { ok: true, providers: await loadCustomProviders(repo, branch, token) };
  if (op === 'provider_add') return providerAdd(repo, branch, token, args);
  if (op === 'provider_remove') return providerRemove(repo, branch, token, args.id || args.provider);
  if (op === 'providers_discover') return providersDiscover(repo, branch, token, args);
  return { error: 'op desconocida (catalog|import|search|library|delete|providers|providers_custom|provider_add|provider_remove|providers_discover)' };
}
/* v53: descubre integraciones de 3D-IA aún no instaladas (registro curado + GitHub) */
async function providersDiscover(repo, branch, token, args = {}) {
  let customs = []; try { customs = await loadCustomProviders(repo, branch, token); } catch {}
  const installed = new Set(['meshy', 'tripo', 'rodin', 'hyper3d', 'stability', 'replicate', 'sketchfab', 'local', 'catalog', ...customs.map(c => c.id)]);
  const REG = [
    { id: 'csm', name: 'CSM.ai (Common Sense Machines)', base_url: 'https://api.csm.ai', doc_url: 'https://docs.csm.ai', note: 'texto/imagen→3D; el motor v53 sondea sus endpoints', auth: { type: 'header', name: 'x-api-key' } },
    { id: 'sloyd', name: 'Sloyd', base_url: 'https://api.sloyd.ai', doc_url: 'https://www.sloyd.ai', note: 'props y edificios paramétricos', auth: { type: 'bearer' } },
    { id: 'alpha3d', name: 'Alpha3D', base_url: 'https://api.alpha3d.io', doc_url: 'https://www.alpha3d.io', note: 'imagen→3D (e-commerce)', auth: { type: 'bearer' } },
  ];
  const found = REG.filter(r => !installed.has(r.id)).map(r => ({ name: r.name, beta: true, note: r.note, doc_url: r.doc_url, spec: { id: r.id, name: r.name, base_url: r.base_url, doc_url: r.doc_url, auth: r.auth, beta: true } }));
  if (args.github !== false) {
    try {
      const d = await gh('/search/repositories?q=' + encodeURIComponent('text-to-3d api') + '&sort=stars&per_page=4', { token });
      for (const it of (d.items || [])) found.push({ name: 'GitHub: ' + it.full_name, note: (it.description || '').slice(0, 90), doc_url: it.html_url, beta: true });
    } catch {}
  }
  return { ok: true, found, hint: 'los que traen spec se añaden con provider_add {spec}; luego pega su API key en 🔌 Conexiones' };
}
async function tdProviderTest(body) {
  const prov = String(body.provider || ''); const key = body.api_key || null; const uk = body.user_keys || {};
  const withKey = key ? { [prov]: key } : uk;
  try {
    if (prov === 'meshy') { await jfetch('https://api.meshy.ai/openapi/v2/text-to-3d?page_size=1', { headers: { 'Authorization': 'Bearer ' + (key || pickKey(uk, 'MESHY_API_KEY')) } }); return { ok: true, provider: prov }; }
    if (prov === 'tripo') { await jfetch('https://api.tripo3d.ai/v2/openapi/user/balance', { headers: { 'Authorization': 'Bearer ' + (key || pickKey(uk, 'TRIPO_API_KEY')) } }); return { ok: true, provider: prov }; }
    if (prov === 'replicate') { await jfetch('https://api.replicate.com/v1/account', { headers: { 'Authorization': 'Bearer ' + (key || pickKey(uk, 'REPLICATE_API_TOKEN')) } }); return { ok: true, provider: prov }; }
    if (prov === 'stability') { await jfetch('https://api.stability.ai/v1/user/account', { headers: { 'Authorization': 'Bearer ' + (key || pickKey(uk, 'STABILITY_API_KEY')) } }); return { ok: true, provider: prov }; }
    if (prov === 'hyper3d' || prov === 'rodin') { return { ok: !!(key || pickKey(uk, 'RODIN_API_KEY', 'HYPER3D_API_KEY')), provider: 'hyper3d', note: 'key presente (Rodin no expone endpoint de ping; se validará al generar)' }; }
    if (prov === 'sketchfab') { return { ok: !!(key || customKeyFor('sketchfab', uk)), provider: prov, note: 'token presente; se valida al descargar un modelo' }; }
    if (body._custom) {
      const cp = body._custom;
      const k2 = key || customKeyFor(cp.id, uk);
      const base2 = String(cp.base_url || '').replace(/\/+$/, '');
      const steps = [];
      const probe = async (url, opt = {}) => { try { const r2 = await fetch(url, { signal: AbortSignal.timeout(7000), method: opt.method || 'GET', headers: { 'User-Agent': 'bytgon-3d-studio', ...(opt.headers || {}) } }); return r2.status; } catch (e) { return 'red'; } };
      const s0 = await probe(base2);
      steps.push('GET ' + base2 + ' → ' + s0);
      let authOk = null;
      if (k2) {
        const variants = [cp.auth || { type: 'bearer' }, { type: 'bearer' }, { type: 'header', name: 'x-api-key' }, { type: 'query', name: 'api_key' }];
        for (const a of variants) {
          const Hd = {}; let q = '';
          if (a.type === 'header') Hd[a.name || 'x-api-key'] = k2;
          else if (a.type === 'query') q = (a.name || 'api_key') + '=' + encodeURIComponent(k2);
          else Hd['Authorization'] = (a.prefix || 'Bearer') + ' ' + k2;
          for (const ep of ['/v1/models', '/v1/tasks', '/v1/me', '/v1/account', '/health']) {
            const st2 = await probe(base2 + ep + (q ? '?' + q : ''), { headers: Hd });
            if (typeof st2 === 'number' && st2 !== 401 && st2 !== 403 && st2 < 500) { authOk = (a.type + (a.name ? ':' + a.name : '')) + ' → ' + ep + ' (' + st2 + ')'; break; }
          }
          if (authOk) break;
        }
        steps.push(authOk ? '🔓 auth ' + authOk : '🔒 ninguna variante de auth pasó (¿key válida? ¿otro header?)');
      } else steps.push('sin API key: pégala en 🔌 Conexiones (campo "' + cp.id + '") o env ' + cp.id.toUpperCase().replace(/[^A-Z0-9]/g, '_') + '_API_KEY');
      return { ok: !!k2 && (!!authOk || (typeof s0 === 'number' && s0 < 500)), provider: cp.id, beta: !!cp.beta, steps, note: authOk ? 'pinta bien — la prueba definitiva es generar (el motor v53 prueba varios endpoints solo)' : 'se validará al generar; si falla, edita su spec con la doc' + (cp.doc_url ? ' → ' + cp.doc_url : '') };
    }
    return { ok: ['local', 'catalog'].includes(prov), provider: prov, note: 'proveedor local — siempre disponible' };
  } catch (e) { return { ok: false, provider: prov, error: e.message, keys_seen: Object.keys(withKey) }; }
}

/* ====================== handler */

/* ============================================================================
   ⚒ BYTGON FORGE — compilador de APK nativo, SIN Unity ni Android Studio.
   Toma una plantilla WebView precompilada (classes.dex + AndroidManifest.axml),
   le inyecta el juego (assets/game/**), reescribe package/label/versión y FIRMA
   la APK con esquema v2 (RSA-2048 + SHA-256) en Node puro. Resultado: .apk
   instalable en cualquier Android. Todo en memoria; nada externo.
   ============================================================================ */

// ---- ZIP mínimo (store + deflate-raw) con soporte APK Signing Block v2 ----
// (zlib llega por import ESM desde la cabecera — v55.1 fix)
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
  }
  return (~c) >>> 0;
}
// Lee entradas de un zip/apk (solo lo necesario: nombre + datos crudos + método)
function zipRead(buf) {
  // localizar End Of Central Directory
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 65536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('APK/ZIP inválido (sin EOCD)');
  const cdCount = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let n = 0; n < cdCount; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const usize = buf.readUInt32LE(off + 24);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commLen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nameLen);
    // datos: en el local header, saltar su propio nombre+extra
    const lnameLen = buf.readUInt16LE(lho + 26);
    const lextraLen = buf.readUInt16LE(lho + 28);
    const dstart = lho + 30 + lnameLen + lextraLen;
    const cdata = buf.slice(dstart, dstart + csize);
    let data;
    if (method === 0) data = cdata;
    else data = zlib.inflateRawSync(cdata);
    entries.push({ name, data });
    off += 46 + nameLen + extraLen + commLen;
  }
  return entries;
}
// Construye un APK (zip) con alineado a 4 bytes de las entradas STORED y hueco
// para el Signing Block. Devuelve { apk, cdStart, cdEnd, eocdOff } antes de firmar.
function zipBuild(entries) {
  const STORE_ALIGN = 4;
  const locals = [];
  const central = [];
  let offset = 0;
  const parts = [];
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const raw = e.data;
    const store = raw.length < 64 || /\.(png|glb|jpg|jpeg|webp|apk|arsc|ogg|mp3)$/i.test(e.name) || e.name === 'resources.arsc';
    let method, comp;
    if (store) { method = 0; comp = raw; }
    else { method = 8; comp = zlib.deflateRawSync(raw, { level: 9 }); }
    const crc = crc32(raw);
    // local file header
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6); // UTF-8 nombres
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); // time/date 0
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    // alineado: para STORED, el inicio de los datos debe caer en múltiplo de 4
    let extra = Buffer.alloc(0);
    if (method === 0) {
      const dataStart = offset + 30 + nameBuf.length;
      const pad = (STORE_ALIGN - (dataStart % STORE_ALIGN)) % STORE_ALIGN;
      if (pad) extra = Buffer.alloc(pad);
    }
    lh.writeUInt16LE(extra.length, 28);
    parts.push(lh, nameBuf, extra, comp);
    // central directory record
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32); cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36); cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += lh.length + nameBuf.length + extra.length + comp.length;
  }
  const filesBuf = Buffer.concat(parts);
  const cdBuf = Buffer.concat(central);
  return { filesBuf, cdBuf, count: entries.length };
}
// APK Signing Block v2 -------------------------------------------------------
function u32(n) { const b2 = Buffer.alloc(4); b2.writeUInt32LE(n >>> 0, 0); return b2; }
function u64(n) { const b2 = Buffer.alloc(8); b2.writeBigUInt64LE(BigInt(n)); return b2; }
function lenPrefixed32(buf) { return Buffer.concat([u32(buf.length), buf]); }
// SHA-256 en chunks de 1 MB según el esquema v2 (digest de digests)
function apkV2ChunkDigests(sections) {
  const CHUNK = 1024 * 1024;
  const chunks = [];
  for (const sec of sections) {
    for (let i = 0; i < sec.length; i += CHUNK) chunks.push(sec.slice(i, Math.min(sec.length, i + CHUNK)));
  }
  const top = crypto.createHash('sha256');
  const totalHeader = Buffer.concat([Buffer.from([0x5a]), u32(chunks.length)]);
  top.update(totalHeader);
  for (const ch of chunks) {
    const h = crypto.createHash('sha256');
    h.update(Buffer.concat([Buffer.from([0xa5]), u32(ch.length), ch]));
    top.update(h.digest());
  }
  return top.digest();
}
function buildV2Block(digest, certDer, privateKeyPem) {
  // Estructura APK Signature Scheme v2 (todas las longitudes uint32 LE).
  // Una "lista length-prefixed" = u32(total_bytes_restantes) + concat(elementos),
  // y cada elemento va a su vez precedido de u32(su_longitud).
  const SIG_ALGO = 0x0103; // RSASSA-PKCS1-v1_5 + SHA2-256
  const list = (elems) => {
    const inner = Buffer.concat(elems.map(e => lenPrefixed32(e)));
    return Buffer.concat([u32(inner.length), inner]);
  };
  // digests: lista de (u32 algo + lenPrefixed digest)
  const digestRecord = Buffer.concat([u32(SIG_ALGO), lenPrefixed32(digest)]);
  const digests = list([digestRecord]);
  // certificates: lista de (cert DER)
  const certificates = list([certDer]);
  // additional attributes: lista vacía
  const additionalAttrs = Buffer.concat([u32(0)]);
  // signed data = lenPrefixed(digests) + lenPrefixed(certs) + lenPrefixed(attrs)
  const signedData = Buffer.concat([lenPrefixed32(digests), lenPrefixed32(certificates), lenPrefixed32(additionalAttrs)]);
  // firma RSA sobre signed-data
  const signature = crypto.sign('sha256', signedData, { key: privateKeyPem, padding: crypto.constants.RSA_PKCS1_PADDING });
  const sigRecord = Buffer.concat([u32(SIG_ALGO), lenPrefixed32(signature)]);
  const signatures = list([sigRecord]);
  // public key (SubjectPublicKeyInfo DER)
  const pubDer = crypto.createPublicKey(privateKeyPem).export({ type: 'spki', format: 'der' });
  // signer = lenPrefixed(signedData) + lenPrefixed(signatures) + lenPrefixed(publicKey)
  const signer = Buffer.concat([lenPrefixed32(signedData), lenPrefixed32(signatures), lenPrefixed32(pubDer)]);
  // signers = lista de (signer)
  const signers = list([signer]);
  // par del bloque: u64(len de [id+value]) + u32(id) + value(signers)
  const v2pair = Buffer.concat([u64(signers.length + 4), u32(0x7109871a), signers]);
  const magic = Buffer.from('APK Sig Block 42', 'utf8');
  const sizeOfBlock = v2pair.length + 8 + 16; // pairs + trailing size(8) + magic(16)
  const head = u64(sizeOfBlock);
  const tail = Buffer.concat([u64(sizeOfBlock), magic]);
  return Buffer.concat([head, v2pair, tail]);
}
// certificado X.509 autofirmado mínimo (RSA) en DER — válido para firmar APK
function makeSelfSignedCert(cn) {
  const { generateKeyPairSync } = crypto;
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privPem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const pubDer = publicKey.export({ type: 'spki', format: 'der' });
  // ASN.1 helpers
  const asn = {
    seq: (...c) => asn.tlv(0x30, Buffer.concat(c)),
    set: (...c) => asn.tlv(0x31, Buffer.concat(c)),
    tlv: (tag, v) => Buffer.concat([Buffer.from([tag]), asn.len(v.length), v]),
    len: (n) => n < 0x80 ? Buffer.from([n]) : (() => { const a = []; let x = n; while (x > 0) { a.unshift(x & 0xff); x >>= 8; } return Buffer.from([0x80 | a.length, ...a]); })(),
    int: (b2) => { if (b2[0] & 0x80) b2 = Buffer.concat([Buffer.from([0]), b2]); return asn.tlv(0x02, b2); },
    intNum: (n) => asn.int(Buffer.from([n])),
    oid: (str) => { const p = str.split('.').map(Number); const first = 40 * p[0] + p[1]; const bytes = [first]; for (let i = 2; i < p.length; i++) { let v = p[i]; const stack = [v & 0x7f]; v >>= 7; while (v > 0) { stack.unshift((v & 0x7f) | 0x80); v >>= 7; } bytes.push(...stack); } return asn.tlv(0x06, Buffer.from(bytes)); },
    utf8: (s) => asn.tlv(0x0c, Buffer.from(s, 'utf8')),
    utctime: (d) => asn.tlv(0x17, Buffer.from(d, 'ascii')),
    bit: (b2) => asn.tlv(0x03, Buffer.concat([Buffer.from([0]), b2])),
    null: () => Buffer.from([0x05, 0x00]),
    ctx: (tag, v) => asn.tlv(0xa0 | tag, v),
  };
  const rsaSha256 = asn.seq(asn.oid('1.2.840.113549.1.1.11'), asn.null());
  const rdn = asn.seq(asn.set(asn.seq(asn.oid('2.5.4.3'), asn.utf8(cn || 'Bytgon Forge'))));
  const notBefore = '250101000000Z', notAfter = '350101000000Z';
  const validity = asn.seq(asn.utctime(notBefore), asn.utctime(notAfter));
  const serial = asn.int(crypto.randomBytes(8));
  const tbs = asn.seq(
    asn.ctx(0, asn.intNum(2)),           // version v3
    serial,
    rsaSha256,
    rdn,                                  // issuer
    validity,
    rdn,                                  // subject (self)
    pubDer                                // SubjectPublicKeyInfo
  );
  const sig = crypto.sign('sha256', tbs, { key: privateKey, padding: crypto.constants.RSA_PKCS1_PADDING });
  const cert = asn.seq(tbs, rsaSha256, asn.bit(sig));
  return { certDer: cert, privPem };
}
// Reemplazo binario de longitud EXACTA en un Buffer (para package/label del AXML)
function replaceExactUtf16(haystack, fromStr, toStr) {
  const from = Buffer.from(fromStr, 'utf16le');
  const to = Buffer.from(toStr.padEnd(fromStr.length, ' ').slice(0, fromStr.length), 'utf16le');
  const idx = haystack.indexOf(from);
  if (idx >= 0) { to.copy(haystack, idx); return true; }
  return false;
}
function replaceExactUtf8(haystack, fromStr, toStr) {
  const from = Buffer.from(fromStr, 'utf8');
  const to = Buffer.from(toStr.padEnd(fromStr.length, ' ').slice(0, fromStr.length), 'utf8');
  const idx = haystack.indexOf(from);
  if (idx >= 0) { to.copy(haystack, idx); return true; }
  return false;
}

async function forgeSignApk({ templateB64, gameFiles, appName, pkgSuffix, versionName, versionCode }) {
  const template = Buffer.from(templateB64, 'base64');
  const entries = zipRead(template).filter(e => !e.name.startsWith('META-INF/') && e.name !== 'assets/game/placeholder.txt');
  // reescribir manifest binario (package + label) manteniendo longitudes
  const suffix = (pkgSuffix || '0000000000').replace(/[^0-9a-z]/g, '0').padEnd(10, '0').slice(0, 10);
  const label24 = (appName || 'Bytgon Game');
  for (const e of entries) {
    if (e.name === 'AndroidManifest.xml') {
      const buf = Buffer.from(e.data);
      replaceExactUtf16(buf, 'g0000000000', 'g' + suffix);
      replaceExactUtf16(buf, 'BYTGON_GAME_NAME_24_____', label24);
      e.data = buf;
    }
  }
  // inyectar juego bajo assets/game/
  const seen = new Set(entries.map(e => e.name));
  for (const gf of gameFiles) {
    const name = 'assets/game/' + gf.path.replace(/^\/+/, '');
    const data = Buffer.from(gf.b64, 'base64');
    if (seen.has(name)) { const it = entries.find(x => x.name === name); it.data = data; }
    else { entries.push({ name, data }); seen.add(name); }
  }
  // orden: resources/manifest primero por convención
  entries.sort((a, b2) => (a.name === 'AndroidManifest.xml' ? -1 : b2.name === 'AndroidManifest.xml' ? 1 : a.name < b2.name ? -1 : 1));
  // construir zip base
  const { filesBuf, cdBuf, count } = zipBuild(entries);
  // firmar v2: digest sobre (contents | centralDir | EOCD) con EOCD apuntando tras el signing block
  const { certDer, privPem } = makeSelfSignedCert('Bytgon Forge · ' + label24);
  // primero necesitamos el tamaño del signing block → lo calculamos con un digest provisional del contenido "sin bloque"
  // Estrategia v2: el bloque se inserta entre files y centralDir; EOCD.cdOffset = filesBuf.length + blockLen
  // El digest se calcula sobre: contents(files) + centralDir + EOCD(con offset corregido). Como blockLen depende del digest
  // (tamaño fijo de firma), lo resolvemos en 2 pasadas idénticas en longitud.
  const mkEocd = (cdOffset) => {
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(count, 8); eocd.writeUInt16LE(count, 10);
    eocd.writeUInt32LE(cdBuf.length, 12);
    eocd.writeUInt32LE(cdOffset, 16);
    return eocd;
  };
  const signOnce = () => {
    // El signing block se inserta entre filesBuf y cdBuf.
    // blockStart = filesBuf.length; el CD real irá en filesBuf.length + blockLen.
    // Android calcula el digest con un EOCD cuyo cdOffset APUNTA A blockStart.
    const provDigest = Buffer.alloc(32);
    const blockLen = buildV2Block(provDigest, certDer, privPem).length;
    const blockStart = filesBuf.length;
    const realCdOffset = blockStart + blockLen;
    // EOCD que se escribe en el archivo (apunta al CD real)
    const eocdReal = mkEocd(realCdOffset);
    // EOCD que se usa para el digest (apunta al inicio del signing block)
    const eocdForDigest = mkEocd(blockStart);
    const digest = apkV2ChunkDigests([filesBuf, cdBuf, eocdForDigest]);
    const block = buildV2Block(digest, certDer, privPem);
    // el tamaño del bloque es determinista (firma RSA-2048 y cert de tamaño fijo dentro de la misma corrida)
    if (block.length !== blockLen) {
      const realCd2 = blockStart + block.length;
      const eocdReal2 = mkEocd(realCd2);
      const eocdForDigest2 = mkEocd(blockStart);
      const digest2 = apkV2ChunkDigests([filesBuf, cdBuf, eocdForDigest2]);
      const block2 = buildV2Block(digest2, certDer, privPem);
      return Buffer.concat([filesBuf, block2, cdBuf, eocdReal2]);
    }
    return Buffer.concat([filesBuf, block, cdBuf, eocdReal]);
  };
  const apk = signOnce();
  return apk;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Methods', 'POST,GET,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    return res.status(204).end();
  }
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const ghToken = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPO;
  const branch = process.env.GITHUB_BRANCH || 'main';
  if (!projectId || !ghToken || !repo) return res.status(500).json({ error: 'Server not configured (FIREBASE_PROJECT_ID / GITHUB_TOKEN / GITHUB_REPO)' });
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });

  const authH = req.headers.authorization || '';
  const m = authH.match(/^Bearer\s+(.+)$/i);
  if (!m) return res.status(401).json({ error: 'Missing bearer token' });
  let claims;
  try { claims = await verifyFirebaseIdToken(m[1], projectId); }
  catch (e) { return res.status(401).json({ error: 'Invalid token: ' + e.message }); }
  const allowed = (process.env.ADMIN_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
  const email = (claims.email || '').toLowerCase();
  if (!claims.email_verified || (allowed.length && !allowed.includes(email))) return res.status(403).json({ error: 'Not allowed: ' + email });

  let body;
  try { if (req.body && typeof req.body === 'object') body = req.body;
    else { const chunks = []; for await (const c of req) chunks.push(c); body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
  } catch { return res.status(400).json({ error: 'Bad JSON body' }); }

  const action = body?.action;
  try {
    switch (action) {
      case 'ping': return res.json({ ok: true, ts: Date.now() });
      case 'forge_template_status': {
        // ¿existe ya la plantilla compilada en el repo?
        try { const raw = await ghReadRaw(repo, branch, 'assets/apk/bytgon-webview-template.apk', ghToken); const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw); return res.json({ ok: true, ready: buf.length > 800, bytes: buf.length }); }
        catch (e) { return res.json({ ok: true, ready: false, bytes: 0 }); }
      }
      case 'forge_apk': {
        // { app_name, pkg_suffix, version_name, version_code, files:[{path,b64}], save? }
        let templateB64 = body.template_b64;
        if (!templateB64) {
          try { const raw = await ghReadRaw(repo, branch, 'assets/apk/bytgon-webview-template.apk', ghToken); const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw); if (buf.length > 800) templateB64 = buf.toString('base64'); }
          catch {}
        }
        if (!templateB64) return res.status(412).json({ error: 'plantilla no compilada aún — lanza la GitHub Action "Build APK Template (Bytgon Forge)" una vez', need_template: true });
        if (!Array.isArray(body.files) || !body.files.length) return res.status(400).json({ error: 'files[] (el juego) requerido' });
        const apk = await forgeSignApk({
          templateB64,
          gameFiles: body.files,
          appName: (body.app_name || 'Bytgon Game').slice(0, 24),
          pkgSuffix: (body.pkg_suffix || String(Date.now())).toLowerCase(),
          versionName: body.version_name || '1.0',
          versionCode: body.version_code || 1,
        });
        const b64 = apk.toString('base64');
        let path = null;
        if (body.save) {
          const fn = 'assets/apk/' + (body.app_name || 'juego').replace(/[^\w.\-]+/g, '_') + '_' + Date.now().toString(36) + '.apk';
          try { await ghWriteB64(repo, branch, fn, b64, 'forge: apk ' + (body.app_name || ''), ghToken); path = fn; } catch (e) {}
        }
        return res.json({ ok: true, apk_b64: b64, bytes: apk.length, path });
      }
      case 'providers': { let customs = []; try { customs = await loadCustomProviders(repo, branch, ghToken); } catch {} return res.json({ ok: true, providers: tdProvidersStatus(body.user_keys || {}, customs) }); }
      case 'provider_test': {
        let b2 = body;
        try { const customs = await loadCustomProviders(repo, branch, ghToken); const cp = customs.find(c => c.id === body.provider); if (cp) b2 = { ...body, _custom: cp }; } catch {}
        return res.json(await tdProviderTest(b2));
      }
      case 'providers_custom': return res.json({ ok: true, providers: await loadCustomProviders(repo, branch, ghToken) });
      case 'provider_add': return res.json(await providerAdd(repo, branch, ghToken, body));
      case 'provider_remove': return res.json(await providerRemove(repo, branch, ghToken, body.id || body.provider));
      case 'asset_search': return res.json(await assetSearch(repo, branch, ghToken, body));
      case 'project_list': return res.json({ ok: true, projects: await list3DProjects(repo, branch, ghToken), templates: Object.entries(TEMPLATES).map(([k, v]) => ({ id: k, ...v })) });
      case 'project_get': {
        const p = await loadProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error: 'no encontrado' });
        if (body.brief) return res.json({ ok: true, id: p.id, name: p.name, rev: p.rev, updatedAt: p.updatedAt, objects: p.objects.length });
        return res.json({ ok: true, project: p });
      }
      case 'project_describe': {
        const p = await loadProject(repo, branch, ghToken, body.id);
        if (!p) return res.status(404).json({ error: 'no encontrado' });
        return res.json({ ok: true, id: p.id, rev: p.rev, describe: describe3DProject(p) });
      }
      case 'project_create': {
        const p = newProject(body.name, body.template);
        await saveProject(repo, branch, ghToken, p, 'creado' + (body.template ? ' (' + body.template + ')' : ''));
        return res.json({ ok: true, project: p });
      }
      case 'project_save': {
        const id = body.id || body.project?.id;
        if (!id || !body.project) return res.status(400).json({ error: 'id + project requeridos' });
        const current = await loadProject(repo, branch, ghToken, id);
        if (current && body.if_rev != null && Number(body.if_rev) !== current.rev) {
          return res.status(409).json({ error: 'conflicto de revisión', rev: current.rev });
        }
        const p = body.project;
        p.id = id; p.rev = current?.rev ?? p.rev ?? 0;
        await saveProject(repo, branch, ghToken, p, body.note || 'UI');
        return res.json({ ok: true, rev: p.rev });
      }
      case 'project_ops': {
        const out = await agent3DOps(repo, branch, ghToken, { project_id: body.id, ops: body.ops, if_rev: body.if_rev });
        if (out.error) return res.status(out.error.includes('conflicto') ? 409 : 400).json(out);
        return res.json(out);
      }
      case 'project_delete': {
        const p = await loadProject(repo, branch, ghToken, body.id);
        if (p) await ghDelete(repo, branch, projectPath(p.id), '3d-studio: eliminar ' + p.name, ghToken);
        return res.json({ ok: true });
      }
      case 'project_duplicate': return res.json(await agent3DProjects(repo, branch, ghToken, { op: 'duplicate', project_id: body.id, name: body.name }));
      case 'ops_help': return res.json({ ok: true, ops: TD_OP_NAMES, kinds_help: OBJ_KINDS_HELP, prim_types: PRIM_TYPES, proc_gens: PROC_GENS, light_types: LIGHT_TYPES, char_styles: CHAR_STYLES, char_clips: CHAR_CLIPS, prop_clips: PROP_CLIPS, mat_textures: MAT_TEX.filter(Boolean), templates: Object.keys(TEMPLATES) });
      case 'library_list': return res.json({ ok: true, files: await libraryList(repo, branch, ghToken, body) });
      case 'library_save': {
        const d = dataUrlToBuf(body.data_url || '') || (body.base64 ? { buf: Buffer.from(body.base64, 'base64') } : null);
        if (!d) return res.status(400).json({ error: 'base64 o data_url requerido' });
        if (d.buf.length > 24 * 1024 * 1024) return res.status(400).json({ error: 'archivo > 24MB' });
        const path = body.path && String(body.path).startsWith('assets/') ? String(body.path)
                   : `${MODELS_DIR}/${Date.now().toString(36)}_${safeName(body.name || 'archivo')}`;
        await ghWriteB64(repo, branch, path, d.buf.toString('base64'), body.message || '3d-studio: guardar', ghToken);
        return res.json({ ok: true, path, url: '/api/asset?path=' + encodeURIComponent(path) });
      }
      case 'library_delete': {
        if (!/^assets\/3d\//.test(body.path || '')) return res.status(400).json({ error: 'solo assets/3d/*' });
        await ghDelete(repo, branch, body.path, '3d-studio: borrar', ghToken);
        return res.json({ ok: true });
      }
      case 'asset_catalog': return res.json({ ok: true, catalog: ASSET_CATALOG });
      case 'asset_import': return res.json(await assetImport(repo, branch, ghToken, body));
      case 'gen3d': {
        try { return res.json(await gen3D(repo, branch, ghToken, body)); }
        catch (e) { return res.status(502).json({ error: e.message, tried: e.tried || [] }); }
      }
      default: return res.status(400).json({ error: 'action desconocida: ' + action });
    }
  } catch (e) {
    return res.status(500).json({ error: String(e.message || e).slice(0, 500) });
  }
}
