// assets/avatar/app.js — v220 · AVATAR LAB 2: la página (/avatar-lab.html).  ·  v221: + Currículum y Carta (assets/avatar/cv.js)
// Las vistas, sobre una sola fuente de verdad (la FICHA del avatar, que escribe el usuario):
//   Mi avatar · Identidad · Poses (imagen, vídeo, GIF) · Evolución (precio antes, vista previa, adoptar o descartar)
//   · Currículum (lo que el agente ha demostrado, con pruebas) · Carta (exportable y «viva») · Pintor (en el menú «⋯»).
// Nada cuesta dinero sin haber visto el precio: «Pintar» lo lleva escrito en el propio botón.
import { icon, esc, toast, menu, dialog, confirm, theme, el, fmtAgo } from '/assets/studio-kit/kit.js?v=2550';
import { initCv, viewCurriculum, viewCard, cvClick, cvChange, cvInput, cvSeg, cvSummary } from '/assets/avatar/cv.js?v=255';

const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const AP = window.BytgonAvatarPose;
const POSES = [['base', 'En calma', 'smile'], ['thinking', 'Pensando', 'lightbulb'], ['sleeping', 'Durmiendo', 'moon']];
const POSE_NAME = Object.fromEntries(POSES.map((p) => [p[0], p[1]]));
const NAV = [['', 'Mi avatar', 'user-round', 'Avatar'], ['identidad', 'Identidad', 'id-card', 'Ficha'], ['poses', 'Poses', 'images'], ['evolucion', 'Evolución', 'sparkles'], ['curriculum', 'Currículum', 'briefcase', 'CV'], ['carta', 'Carta', 'wallet-cards']];   /* el cuarto dato: etiqueta corta, solo si la larga no cabe en la pestaña */
const ROUTES = [...NAV, ['pintor', 'Pintor', 'palette']];   /* v221 · el Pintor no ocupa pestaña: menú «⋯» */
const EGG = '/api/asset?path=memory/avatars/bytgon_sphere.png&w=512';
const S = { token: null, boot: null, route: '', pose: 'base', plan: null, edit: false, prompts: {}, painter: null, poll: null, form: null, lastNav: '', quest: undefined };
window.__av = { S };
const usd = (n) => (n == null || !isFinite(n) ? '—' : (n === 0 ? 'gratis' : (n < 0.01 ? '<0,01 $' : n.toFixed(n < 1 ? 3 : 2).replace('.', ',').replace(/0$/, '') + ' $')));
const years = (n) => (n === 1 ? '1 año' : n + ' años');
const LS = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
/* las claves que el panel guarde en este navegador (si las hay) viajan solo a TU propia API, como en el laboratorio de siempre */
function withKeys(b) { const out = { ...(b || {}) }; try { const m = JSON.parse(LS('bytgon_ai_keys_map') || '{}'); const k = {}; for (const [p, v] of Object.entries(m || {})) { if (typeof v === 'string' && v.trim()) k[p] = v.trim(); else if (v && typeof v === 'object') for (const [a, x] of Object.entries(v)) if (typeof x === 'string' && x.trim()) k[a] = x.trim(); } if (Object.keys(k).length) out.keys = k; } catch { /* sin claves locales */ } const g = LS('bytgon_ai_provider').trim(); if (g) out.general_provider = g; return out; }

async function headers(json) { const t = await S.token(); const h = { Authorization: 'Bearer ' + t }; if (json) h['Content-Type'] = 'application/json'; return h; }
async function call(url, opts = {}) { try { const r = await fetch(url, { cache: 'no-store', ...opts, headers: await headers(!!opts.body && typeof opts.body === 'string') }); let j = null; try { j = await r.json(); } catch { /* sin cuerpo */ } j = j && typeof j === 'object' ? j : {}; if (!r.ok && j.ok === undefined) j.ok = false; j.http = r.status; return j; } catch { return { ok: false, http: 0, error: 'Sin conexión con tu Bytgon.' }; } }   /* el código HTTP va en `http`: `status` es un campo del propio servidor (el estado de la evolución) */
const get = (action) => call('/api/avatar?action=' + action);
const post = (body) => call('/api/avatar', { method: 'POST', body: JSON.stringify(body) });
const fail = (r, what) => { toast((r && r.error) || what || 'No se ha podido.', { kind: 'bad', ms: 6500 }); return null; };
async function reload() { const b = await get('boot'); if (b.ok) S.boot = b; return b; }
const B = () => S.boot; const P = () => S.boot.profile; const V = () => S.boot.view; const ST = () => S.boot.status;

/* ── cromo ── */
function paintNav() {
  const props = (P().proposals || []).length; const cand = !!(ST().candidate || (ST().job && ST().job.running));
  const item = (r, top) => { const [id, label, ic] = r; const n = id === 'identidad' && props ? `<span class="n">${props}</span>` : (id === 'evolucion' && cand ? '<span class="n">1</span>' : ''); return `<a href="#/${id}"${S.route === id ? ' aria-current="page"' : ''} title="${esc(label)}">${icon(ic)}<span data-full="${esc(label)}"${r[3] ? ` data-short="${esc(r[3])}"` : ''}>${esc(label)}</span>${n}</a>`; };
  const html = NAV.map((r) => item(r, true)).join(''); if (html !== S.lastNav) { S.lastNav = html; $('#avNav').innerHTML = html; $('#avTabs').innerHTML = html; fitTabs(); }
}
/* v221 · seis pestañas abajo: se mide cada etiqueta y, si alguna no cabe entera (teléfono estrecho o letra grande), se usa su forma corta */
function fitTabs() { const tabs = $('#avTabs'); if (!tabs || getComputedStyle(tabs).display === 'none') return; const sp = $$('a span[data-full]', tabs); const over = (x) => x.scrollWidth > x.clientWidth + 0.5;
  tabs.classList.remove('tight'); for (const x of sp) x.textContent = x.dataset.full; for (const x of sp) if (x.dataset.short && over(x)) x.textContent = x.dataset.short;
  if (sp.some(over)) tabs.classList.add('tight'); }   /* último recurso: la letra un punto más pequeña */
function head(title, sub, right = '') { return `<div class="av-head"><div class="t"><h2>${esc(title)}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${right}</div>`; }
const note = (kind, ic, html) => `<div class="av-note ${kind}">${icon(ic)}<div class="grow">${html}</div></div>`;
function poseBox(pose, { cls = '', w = 512, tag = true } = {}) { return `<div class="avp ${cls}" data-pose="${pose}" data-w="${w}"></div>`; }
function fillPoses(root = document) { for (const box of $$('.avp[data-pose]', root)) { const pose = box.dataset.pose; const view = box.dataset.version ? { ...V(), poses: Object.fromEntries(POSES.map(([p]) => [p, { image: `/api/asset?path=${encodeURIComponent('memory/avatars/' + box.dataset.version + '/' + p + '.png')}${box.dataset.m ? '&m=' + box.dataset.m : ''}` }])) } : V();
    const has = view && view.poses && view.poses[pose] && view.poses[pose].image; if (!has && !box.dataset.version) { if (!box.querySelector('.empty')) box.innerHTML = `<div class="empty">${icon('image-off')}<br>Aún no hay imagen</div>`; continue; }
    const r = AP.fill(box, view, pose, { active: true, w: Number(box.dataset.w) || 512, empty: EGG, alt: 'Tu avatar: ' + (POSE_NAME[pose] || pose) });
    let tg = box.querySelector('.tag'); if (r.kind === 'video') { if (!tg) { tg = el(`<span class="tag">${icon('film')} vídeo</span>`); box.appendChild(tg); } } else if (tg) tg.remove(); } }
function seg(name, value, options) { return `<div class="av-seg" role="group" data-seg="${name}">${options.map(([v, l, ic]) => `<button type="button" data-v="${v}" aria-pressed="${String(v === value)}">${ic ? icon(ic) : ''}<span>${esc(l)}</span></button>`).join('')}</div>`; }

/* ── Mi avatar ── */
function viewHome() {
  const p = P(), st = ST(), v = V(); const bits = [p.kind ? '<span data-i18n="no">' + esc(p.kind) + '</span>' : '', ...[p.age_years && !p.age_estimated ? years(p.age_years) : '', v.version ? 'versión ' + v.version.replace(/^v/, '') : ''].filter(Boolean).map(esc)].filter(Boolean).join(' · ');
  let ident;
  if (B().needs_description) ident = note('warn', 'triangle-alert', `<b>Cuéntame cómo es tu avatar</b>Todavía no hay ninguna descripción escrita por ti, y sin ella no se pinta nada: aquí no hay un «dragón por defecto».<div class="acts"><a class="sk-btn primary" href="#/identidad">Escribir su descripción</a></div>`);
  else if (!p.confirmed) ident = note('warn', 'circle-help', `<b>Esto es lo que tengo como tu avatar${p.imported ? ' (de ' + esc(p.imported) + ')' : ((B().authors || {}).description === 'agent' ? ' (lo ha escrito el agente)' : '')}. ¿Es correcto?</b><div class="av-quote">«${esc(p.description)}»</div><div class="acts"><button class="sk-btn primary" type="button" data-act="confirm">Sí, es así</button><a class="sk-btn" href="#/identidad">Corregirlo</a></div>`);
  else ident = `<div class="av-quote">${esc(p.description.length > 520 ? p.description.slice(0, 520) + '…' : p.description)}</div>${p.traits.length ? `<div class="av-chips" style="margin-top:10px">${p.traits.map((x) => `<span class="av-chip">${esc(x)}</span>`).join('')}</div>` : ''}<div class="acts" style="margin-top:12px"><a class="sk-btn sm" href="#/identidad">${icon('pencil')} Editar la ficha</a></div>`;
  const props = (p.proposals || []).length;
  const next = st.candidate ? note('ok', 'sparkles', `<b>Tienes una evolución en vista previa (versión ${esc(st.candidate.version.replace(/^v/, ''))})</b>Mírala y decide si la adoptas.<div class="acts"><a class="sk-btn primary" href="#/evolucion">Ver la vista previa</a></div>`)
    : (st.job && st.job.running ? note('', 'loader-circle', `<b>Se está pintando una evolución…</b><div class="acts"><a class="sk-btn" href="#/evolucion">Ver cómo va</a></div>`)
      : `<div class="av-kv">${v.version ? `<span>Años a sumar: <b>${p.next.years}</b></span>` : ''}<span>Cambios pedidos: <b>${p.next.changes ? esc(p.next.changes.length > 140 ? p.next.changes.slice(0, 140) + '…' : p.next.changes) : 'ninguno todavía'}</b></span></div><div class="acts" style="margin-top:12px"><a class="sk-btn primary" href="#/evolucion">${icon('sparkles')} ${v.version ? 'Preparar la evolución' : 'Darle forma por primera vez'}</a></div>`);
  $('#avMain').innerHTML = head(p.name || 'Tu avatar', bits).replace('<h2>', p.name ? '<h2 data-i18n="no">' : '<h2>') + `<div class="av-grid"><div class="av-card"><div class="av-stage">${poseBox(S.pose, { w: 1024 })}</div><div style="margin-top:12px">${seg('pose', S.pose, POSES.map(([id, l, ic]) => [id, l, ic]))}</div>
      <h3 style="margin:16px 0 8px">${icon('eye')} Qué se ve</h3>${seg('display', v.display, [['auto', 'Imagen y vídeo'], ['image', 'Solo imagen'], ['video', 'Solo vídeo']])}<p class="av-dim" style="font-size:12.5px;margin-top:8px">Vale para todos los sitios donde sale tu avatar. Cada pose puede llevar su vídeo: ponlos en <a href="#/poses" style="color:var(--blue-ink);font-weight:650">Poses</a>.</p></div>
    <div><div class="av-card"><h3>${icon('id-card')} Quién es</h3>${ident}</div>
      ${props ? `<div class="av-card"><h3>${icon('inbox')} ${props === 1 ? 'Una propuesta' : props + ' propuestas'} para la ficha</h3><p>Ideas del agente o recogidas de lo que has dicho en el chat. No cambian nada hasta que las aceptes.</p><div class="acts" style="margin-top:12px"><a class="sk-btn sm" href="#/identidad">Verlas</a></div></div>` : ''}
      <div class="av-card"><h3>${icon('sparkles')} Próxima evolución</h3>${next}</div>
      <div id="avCv"></div>
      <div id="avLevel">${levelCard()}</div></div></div>`;
  fillPoses(); loadQuest(); cvSummary($('#avCv'));
}
/* el nivel y las medallas siguen en el laboratorio clásico: aquí, un resumen que se pide una vez y no bloquea nada */
function levelCard() { const q = S.quest; if (!q) return ''; const name = String(q.level_name || '').replace(/^[^\p{L}\p{N}]+/u, ''); const pct = Math.max(0, Math.min(100, Number(q.progress_pct) || 0));
  return `<div class="av-card"><h3>${icon('trophy')} Nivel</h3><div class="av-kv"><span>Nivel <b>${esc(String(q.level))}</b>${name ? ' · <b>' + esc(name) + '</b>' : ''}</span><span><b>${pct} %</b> hacia el siguiente</span></div><div class="av-prog" style="margin-top:10px"><i style="width:${pct}%"></i></div><div class="acts" style="margin-top:12px"><a class="sk-btn sm" href="/avatar-lab-classic.html">${icon('medal')} Niveles y medallas</a></div></div>`; }
async function loadQuest() { if (S.quest !== undefined) return; S.quest = null; const r = await call('/api/avatar-quest'); if (r && r.level) { S.quest = { level: r.level, level_name: r.level_name, progress_pct: r.progress_pct }; const box = $('#avLevel'); if (box && S.route === '') box.innerHTML = levelCard(); } }

/* ── Identidad ── */
const F = [['name', 'Nombre', 'input', 'Cómo se llama (si tiene nombre)'], ['kind', 'Qué es', 'input', 'Un dragón, un fénix, un búho mecánico… lo que tú digas'],
  ['description', 'Cómo es', 'textarea', 'Descríbelo con tus palabras: forma, colores, materiales, carácter, lo que lo hace único. Esto es lo que se le pide al pintor, tal cual.'],
  ['style', 'Estilo de dibujo', 'input', 'Acuarela, 3D suave, pixel art…', 'Vacío: al evolucionar se mantiene el de tus imágenes actuales.'], ['traits', 'Rasgos que no deben faltar', 'list', 'Separados por comas: ojos ámbar, cicatriz en el ala izquierda…'], ['palette', 'Colores', 'list', 'Separados por comas: azul eléctrico, dorado…']];
function viewIdentity() {
  const p = P(); const val = (k) => (Array.isArray(p[k]) ? p[k].join(', ') : p[k] || '');
  const field = ([k, label, type, ph, help]) => `<div class="av-f"><label for="f_${k}">${esc(label)}</label>${type === 'textarea' ? `<textarea class="av-in" id="f_${k}" data-k="${k}" rows="7" placeholder="${esc(ph)}">${esc(val(k))}</textarea>` : `<input class="av-in" id="f_${k}" data-k="${k}" value="${esc(val(k))}" placeholder="${esc(ph)}" autocomplete="off">`}${help ? `<div class="help">${esc(help)}</div>` : ''}</div>`;
  const props = (p.proposals || []).map((x) => `<div class="av-prop"><div class="who">${x.by === 'capture' ? 'De lo que dijiste en el chat' : (x.by === 'import' ? 'Del huevo que elegiste' : 'Propone el agente')} · ${esc(FIELD_NAME[x.field] || x.field)}</div><div class="val">${esc(Array.isArray(x.value) ? x.value.join(', ') : String(x.value))}</div>${x.why ? `<div class="why">${esc(x.why)}</div>` : ''}<div class="acts"><button class="sk-btn sm primary" type="button" data-prop="${esc(x.id)}" data-ok="1">Aceptar</button><button class="sk-btn sm" type="button" data-prop="${esc(x.id)}">Descartar</button></div></div>`).join('');
  const hist = (p.history || []).slice(-10).reverse().map((h) => `<div><b>${esc(FIELD_NAME[h.field] || h.field)}</b><span>${esc(WHO[h.by] || h.by)}${h.note ? ' · ' + esc(h.note) : ''} · ${esc(short(h.after))}</span><small>${esc(fmtAgo(h.at))}</small></div>`).join('');
  $('#avMain').innerHTML = head('Identidad', 'La ficha de tu avatar. Es lo único que lee el pintor: lo que escribas aquí manda, entero y tal cual.') +
    (B().imported && !B().profile_exists && p.description ? note('warn', 'circle-help', `<b>He traído esta descripción de ${esc(p.imported || 'lo que había')}.</b>Revísala y guárdala (o cámbiala): hasta entonces no la doy por buena.`) + '<div style="height:14px"></div>' : '') +
    (props ? `<div class="av-card"><h3>${icon('inbox')} Propuestas</h3>${props}</div>` : '') +
    `<div class="av-card"><h3>${icon('id-card')} La ficha</h3><div class="av-row">${field(F[0])}${field(F[1])}</div>${field(F[2])}<div class="av-row">${field(F[3])}<div class="av-f"><label for="f_age">Edad (años)</label><input class="av-in" id="f_age" data-k="age_years" type="number" min="0" inputmode="numeric" value="${p.age_estimated ? '' : p.age_years}" placeholder="Sin decir"><div class="help">${p.age_estimated ? 'No la has dicho. Si la pones, cada evolución le sumará sus años.' : 'Cada evolución le suma los años que elijas.'}</div></div></div><div class="av-row">${field(F[4])}${field(F[5])}</div></div>
     <div class="av-card"><h3>${icon('images')} Cómo es cada pose (opcional)</h3><p class="av-dim" style="margin-bottom:12px">Si lo dejas vacío, la pose es neutra: sin objetos ni efectos añadidos.</p>${POSES.map(([id, l]) => `<div class="av-f"><label for="f_p_${id}">${esc(l)}</label><textarea class="av-in small" id="f_p_${id}" data-k="poses.${id}" rows="2" placeholder="${esc(POSE_PH[id])}">${esc(p.poses[id] || '')}</textarea></div>`).join('')}</div>
     <div class="av-card"><h3>${icon('lock')} Quién puede cambiarla</h3><label class="av-switch"><input type="checkbox" id="f_lock" ${p.locked ? 'checked' : ''}><span><b>Que el agente solo proponga</b><small>Con esto activado, el agente y lo recogido del chat dejan propuestas aquí y tú decides.</small></span></label>
       <div class="acts" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><button class="sk-btn sm" type="button" data-act="preview">${icon('eye')} Ver cómo se le pedirá al pintor</button><button class="sk-btn sm" type="button" data-act="undo" ${p.history && p.history.length ? '' : 'disabled'}>${icon('undo-2')} Deshacer el último cambio</button></div></div>
     ${hist ? `<div class="av-card"><h3>${icon('history')} Últimos cambios</h3><div class="av-hist">${hist}</div></div>` : ''}
     <div class="av-save" id="avSave" hidden><span class="grow">Hay cambios sin guardar.</span><button class="sk-btn" type="button" data-act="revert">Descartar</button><button class="sk-btn primary" type="button" data-act="save">Guardar la ficha</button></div>`;
}
const FIELD_NAME = { name: 'Nombre', kind: 'Qué es', description: 'Cómo es', style: 'Estilo', traits: 'Rasgos', palette: 'Colores', age_years: 'Edad', 'poses.base': 'Pose en calma', 'poses.thinking': 'Pose pensando', 'poses.sleeping': 'Pose durmiendo', 'next.years': 'Años de la próxima evolución', 'next.changes': 'Cambios de la próxima evolución', locked: 'Bloqueo', confirmed: 'Confirmada' };
const WHO = { user: 'tú', chat: 'tú, en el chat', agent: 'el agente', capture: 'del chat', import: 'importado' };
const POSE_PH = { base: 'Por ejemplo: de pie, mirando al frente, con las alas recogidas', thinking: 'Por ejemplo: con una garra en la barbilla, mirando un mapa', sleeping: 'Por ejemplo: hecho un ovillo sobre un montón de libros' };
const short = (v) => { const s = Array.isArray(v) ? v.join(', ') : String(v == null ? '' : v); return s.length > 70 ? s.slice(0, 70) + '…' : (s || '(vacío)'); };
function formPatch() { const p = P(); const patch = {}; for (const i of $$('#avMain [data-k]')) { const k = i.dataset.k; let v = i.value; const cur = k.startsWith('poses.') ? p.poses[k.slice(6)] : p[k];
    if (k === 'traits' || k === 'palette') { const arr = v.split(/[,\n;]+/).map((x) => x.trim()).filter(Boolean); if (JSON.stringify(arr) !== JSON.stringify(cur || [])) patch[k] = arr; }
    else if (k === 'age_years') { if (v !== '' && (Number(v) !== Number(cur) || p.age_estimated)) patch[k] = Number(v); }   /* decirla la deja dicha, aunque coincida con la estimada */
    else if (k.startsWith('poses.')) { if (v.trim() !== (cur || '')) { patch.poses = patch.poses || {}; patch.poses[k.slice(6)] = v; } }
    else if (v.trim() !== (cur || '')) patch[k] = v; }
  const lock = $('#f_lock'); if (lock && lock.checked !== !!p.locked) patch.locked = lock.checked; return patch; }
const dirty = () => { const s = $('#avSave'); if (s) s.hidden = Object.keys(formPatch()).length === 0; };
async function saveIdentity() { const patch = formPatch(); if (!Object.keys(patch).length) return; const r = await post({ action: 'profile_save', patch }); if (!r.ok) return fail(r); await reload(); toast('Ficha guardada.', { kind: 'ok', ms: 2200 }); render(); }
async function previewPrompt() { const patch = formPatch(); if (Object.keys(patch).length) { toast('Guarda antes la ficha para ver el resultado con los cambios.', { kind: 'warn' }); return; }
  const r = await post(withKeys({ action: 'evolve_prepare' })); if (!r.ok) return fail(r); dialog({ title: 'Así se le pedirá al pintor', sub: 'Pose en calma. En amarillo, lo que has escrito tú.', width: 760, body: partsHtml(r.parts.base) }); }
const MINE = new Set(['who', 'traits', 'palette', 'changes']);
function partsHtml(parts) { const p = P(); return (parts || []).map((x) => `<div class="av-part${MINE.has(x.k) || (x.k === 'style' && p.style) || (x.k === 'pose' && /Pose \(«/.test(x.text) && Object.values(p.poses || {}).some((t) => t && x.text.includes(t))) ? ' mine' : ''}"><b>${esc(x.label)}</b><div>${esc(x.text)}</div></div>`).join(''); }

/* ── Poses ── */
function viewPoses() {
  const v = V(); const none = !v.version;
  $('#avMain').innerHTML = head('Poses', 'Cada pose tiene su imagen y, si quieres, un vídeo corto o un GIF. Arrastra un archivo sobre la pose o usa los botones.') +
    (none ? `<div class="av-card" style="margin-bottom:14px">${note('', 'info', `<b>Todavía no hay ninguna versión de tu avatar.</b>Puedes ponerle tú las imágenes aquí mismo (no se pinta ni se gasta nada), o pintarlas en <a href="#/evolucion" style="color:var(--blue-ink);font-weight:650">Evolución</a>.`)}</div>` : '') +
    `<div class="av-cols">${POSES.map(([id, l, ic]) => { const p = v.poses[id]; const has = !!(p.video || p.webm);
      return `<div class="av-card av-pose" data-pose-card="${id}">${poseBox(id)}<h4>${icon(ic)} ${esc(l)}${p.pinned ? ` <span class="av-chip" title="Imagen puesta por ti">${icon('pin')} fijada</span>` : ''}</h4>
        <div class="meta">${has ? `Vídeo de ${String(p.dur || 0).replace('.', ',')} s${p.alpha ? ' con transparencia' : ''} · ${p.src === 'agent' ? 'lo puso el agente' : (p.src === 'generated' ? 'generado' : 'subido por ti')}` : (p.image ? (p.image_from === 'manual' ? 'Tu foto (modo manual de antes)' : (p.image_from === 'egg' ? 'El huevo (modo local de antes)' : 'Solo imagen')) : 'Sin imagen todavía')}</div>
        ${has ? `<div style="margin-bottom:10px">${seg('show:' + id, p.show, [['auto', 'Como el resto'], ['image', 'Imagen'], ['video', 'Vídeo']])}</div>` : ''}
        <div class="acts"><button class="sk-btn sm" type="button" data-up="image" data-pose="${id}">${icon('image-up')} ${p.image && !none ? 'Cambiar imagen' : 'Poner mi imagen'}</button>${none ? '' : `<button class="sk-btn sm" type="button" data-up="video" data-pose="${id}">${icon('film')} ${has ? 'Cambiar vídeo' : 'Poner vídeo o GIF'}</button>`}${has ? `<button class="sk-btn sm" type="button" data-rm="${id}">${icon('trash-2')} Quitar vídeo</button>` : ''}${none ? '' : `<button class="sk-btn sm" type="button" data-ask="${id}">${icon('wand-sparkles')} Pedir un vídeo al agente</button>`}</div>
        <div class="av-prog" hidden><i></i></div></div>`; }).join('')}</div>
     <div class="av-card" style="margin-top:14px">${note('', 'info', `<b>Qué sirve</b>Imágenes PNG, JPG o WebP (mejor con fondo transparente). Vídeos MP4, MOV o WebM y GIF de hasta ${B().limits.seconds} s: se convierten a un formato que todos los navegadores reproducen, sin sonido. Si el archivo trae transparencia se conserva (se ve animado en Chrome, Edge y Android; en el resto, la imagen).`)}</div>`;
  fillPoses();
}
async function uploadTo(pose, kind, file) {
  if (!file) return; const card = $(`[data-pose-card="${pose}"]`); const bar = card && $('.av-prog', card); const fillBar = (n) => { if (bar) { bar.hidden = false; $('i', bar).style.width = Math.round(n * 100) + '%'; } };
  const isVid = /^video\//.test(file.type) || /\.(mp4|m4v|mov|webm|mkv|gif)$/i.test(file.name); const isGif = /gif$/i.test(file.type) || /\.gif$/i.test(file.name);
  const action = kind === 'video' || (kind === 'auto' && isVid) ? 'pose_video' : 'pose_image';
  if (action === 'pose_image' && isVid && !isGif) { toast('Eso es un vídeo: ponlo con «Poner vídeo o GIF».', { kind: 'warn' }); return; }
  const pl = await post({ action: 'upload_plan', name: file.name, size: file.size }); if (!pl.ok) return fail(pl);
  try { fillBar(0.02); const h = await headers(true);
    const b = await (await fetch('/api/upload-stream?op=begin', { method: 'POST', headers: h, body: JSON.stringify({ path: pl.upload, size: file.size }) })).json(); if (!b.ok) throw new Error(b.error || 'No se pudo empezar la subida.');
    const step = Math.min(b.chunk_hint || 4194304, 4194304); let off = 0;
    while (off < file.size) { const r = await (await fetch('/api/upload-stream?op=chunk&id=' + b.id + '&offset=' + off, { method: 'POST', headers: { Authorization: h.Authorization }, body: file.slice(off, off + step) })).json(); if (!r.ok) throw new Error(r.error || 'La subida se ha cortado.'); off = r.received; fillBar(0.02 + 0.68 * (off / file.size)); }
    const fin = await (await fetch('/api/upload-stream?op=finish&id=' + b.id, { method: 'POST', headers: h })).json(); if (!fin.ok) throw new Error(fin.error || 'No se pudo terminar la subida.');
    fillBar(0.78); let r = await post({ action, pose, incoming: pl.incoming, name: file.name });
    if (!r.ok && r.code === 'is_video' && action === 'pose_image') { toast('Es un GIF animado: súbelo con «Poner vídeo o GIF».', { kind: 'warn', ms: 6000 }); return; }
    if (!r.ok) return fail(r); fillBar(1); S.boot.view = r.view; if (r.created_version) await reload(); for (const n of (r.notes || [])) toast(n, { ms: 7000 }); if (r.filled && r.filled.length) toast('Las otras poses usan de momento esta misma imagen: cámbialas cuando quieras.', { ms: 6500 }); toast(action === 'pose_video' ? 'Vídeo puesto en «' + POSE_NAME[pose] + '».' : 'Imagen cambiada y fijada.', { kind: 'ok' }); render();
  } catch (e) { toast(String(e.message || e), { kind: 'bad', ms: 7000 }); } finally { if (bar) setTimeout(() => { bar.hidden = true; }, 600); }
}
function pickFile(pose, kind) { const inp = $('#avFile'); inp.value = ''; inp.accept = kind === 'video' ? 'video/mp4,video/quicktime,video/webm,image/gif,.mp4,.mov,.webm,.m4v,.gif' : 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp'; inp.onchange = () => uploadTo(pose, kind, inp.files && inp.files[0]); inp.click(); }
function askAgent(pose) { const text = `Genera un vídeo corto en bucle (unos 4 segundos, sin sonido) de mi avatar en su pose «${POSE_NAME[pose].toLowerCase()}», partiendo de la imagen actual de esa pose como primer y último fotograma, y ponlo como vídeo de esa pose con avatar_pose. Antes dime cuánto cuesta.`; location.href = '/admin.html?nueva=1&ask=' + encodeURIComponent(text); }

/* ── Evolución ── */
function viewEvolve() {
  const st = ST(), v = V(), p = P(); const first = !v.version;
  let body;
  if (st.job && st.job.running) body = `<div class="av-card"><h3>${icon('loader-circle')} Pintando la versión ${esc(String(st.job.version || '').replace(/^v/, ''))}…</h3>${POSES.filter(([id]) => st.job.poses[id]).map(([id, l]) => { const s = st.job.poses[id]; return `<div class="av-step" data-s="${s}"><span class="dot">${s === 'done' ? icon('check') : (s === 'failed' ? icon('x') : (s === 'painting' ? '<span class="sk-spin"></span>' : ''))}</span>${esc(l)} <span class="av-dim">${{ done: 'lista', failed: 'no ha salido', painting: 'pintando…', pending: 'en cola' }[s] || ''}</span></div>`; }).join('')}<p class="av-dim" style="margin-top:8px">Puedes salir de esta página: sigue sola y la encontrarás aquí al volver.</p></div>`;
  else if (st.candidate) { const c = st.candidate; const m = Date.parse(c.createdAt) || Date.now();
    body = `${st.job && st.job.error ? note('warn', 'triangle-alert', esc(st.job.error.message)) + '<div style="height:12px"></div>' : ''}<div class="av-card"><h3>${icon('sparkles')} Vista previa · versión ${esc(c.version.replace(/^v/, ''))}</h3>
      <div class="av-kv" style="margin-bottom:14px">${c.first ? '' : `<span>Años sumados: <b>${c.years || 0}</b></span>`}${c.changes ? `<span>Cambios pedidos: <b>${esc(c.changes)}</b></span>` : ''}<span>Gastado: <b>${c.costs && !c.costs.unknown ? usd(c.costs.total) : (c.costs ? usd(c.costs.total) + ' (alguna imagen sin precio conocido)' : '—')}</b></span></div>
      ${(c.notes || []).length ? note('', 'info', c.notes.map(esc).join('<br>')) + '<div style="height:12px"></div>' : ''}
      <div class="av-cols">${POSES.map(([id, l]) => `<div class="av-pose"><h4>${esc(l)}</h4><div class="av-cmp">${first ? '' : `<figure>${poseBox(id, { w: 512 })}<figcaption>Ahora</figcaption></figure>`}<figure><div class="avp" data-pose="${id}" data-version="${esc(c.version)}" data-m="${m}" data-w="512"></div><figcaption>${c.poses.includes(id) ? 'Nueva' : 'No salió: repítela'}</figcaption></figure></div><div class="acts" style="margin-top:8px"><button class="sk-btn sm" type="button" data-regen="${id}">${icon('refresh-cw')} Repintar esta</button></div></div>`).join('')}</div>
      ${first ? '' : `<label class="av-switch" style="margin-top:16px"><input type="checkbox" id="evKeep" checked><span><b>Llevar a la nueva versión los vídeos de las poses</b><small>Los que tengas puestos ahora (son del mismo avatar, de más joven). Podrás cambiarlos después.</small></span></label>`}
      <div class="acts" style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px"><button class="sk-btn primary" type="button" data-act="adopt">${icon('check')} Adoptar esta versión</button><button class="sk-btn" type="button" data-act="discard">${icon('trash-2')} Descartarla</button></div>
      <p class="av-dim" style="margin-top:10px;font-size:12.5px">Hasta que la adoptes, tu avatar sigue siendo el de siempre. La versión anterior no se borra: se puede volver a ella.</p></div>`; }
  else { const plan = S.plan;
    body = `${st.job && st.job.error ? note('warn', 'triangle-alert', `<b>La última vez no se pudo pintar.</b>${esc(st.job.error.message)}`) + '<div style="height:12px"></div>' : ''}
      ${B().needs_description && !v.version ? note('warn', 'triangle-alert', `<b>Antes hace falta su descripción.</b>Escríbela en <a href="#/identidad" style="color:var(--blue-ink);font-weight:650">Identidad</a>: sin ella no se pinta nada.`) : `<div class="av-card"><h3>${icon('sparkles')} ${first ? 'Darle forma por primera vez' : 'La próxima evolución'}</h3>
        ${first ? `<p style="margin-bottom:14px">Se pintarán sus tres poses a partir de lo que has escrito en la ficha.</p>` : `<div class="av-row"><div class="av-f"><label for="evYears">Años que le sumas</label><input class="av-in" id="evYears" type="number" min="0" max="1000" inputmode="numeric" value="${plan ? plan.years : p.next.years}"><div class="help">${p.age_estimated ? 'No has dicho su edad (puedes ponerla en Identidad): al pintor solo se le pide que se vea esos años mayor.' : (p.age_years ? 'Ahora tiene ' + years(p.age_years) + '.' : 'Acaba de nacer: todavía no tiene años.')}</div></div>
          <div class="av-f"><label>De dónde parte</label><label class="av-switch"><input type="checkbox" id="evRefs" ${!plan || plan.use_refs ? 'checked' : ''}><span><b>De mis tres poses actuales</b><small>Se le envían al pintor para que sea el mismo avatar, más mayor.</small></span></label></div></div>`}
        <div class="av-f"><label for="evChanges">${first ? 'Algo más que deba verse (opcional)' : 'Cambios que quieres ver en esta evolución'}</label><textarea class="av-in" id="evChanges" rows="4" placeholder="Por ejemplo: cuernos más largos y curvos, una cicatriz en el ala izquierda, una bufanda roja…">${esc(plan ? plan.changes : p.next.changes)}</textarea><div class="help">Van al pintor tal cual y como obligatorios.</div></div>
        <div class="acts"><button class="sk-btn ${plan ? '' : 'primary'}" type="button" data-act="plan">${icon('eye')} ${plan ? 'Volver a calcular' : 'Ver qué se va a pedir y cuánto cuesta'}</button></div></div>
        ${plan ? planHtml(plan) : ''}`}`; }
  const line = (st.versions || []).length ? `<div class="av-card"><h3>${icon('history')} Línea evolutiva</h3><div class="av-line">${st.versions.map((x) => `<div class="av-ver" data-cur="${x.version === st.current ? 1 : 0}"><div class="avp" data-pose="base" data-version="${esc(x.version)}" data-w="256"></div><b>Versión ${esc(x.version.replace(/^v/, ''))}</b><small>${x.age != null ? years(x.age) + ' · ' : ''}${x.createdAt ? esc(new Date(x.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })) : ''}</small>${x.version === st.current ? '<small style="color:var(--blue-ink);font-weight:700">la actual</small>' : `<button type="button" data-back="${esc(x.version)}">Volver a esta</button>`}</div>`).join('')}</div></div>` : '';
  $('#avMain').innerHTML = head('Evolución', first ? 'El nacimiento de tu avatar: verás el precio antes y el resultado antes de darlo por bueno.' : 'Mismo avatar, más mayor y con los cambios que pidas. Verás el precio antes de pintar y el resultado antes de adoptarlo.') + body + line;
  fillPoses();
  { const ln = $('.av-line'), cur = ln && $('.av-ver[data-cur="1"]', ln); if (cur) ln.scrollLeft = Math.max(0, cur.offsetLeft - (ln.clientWidth - cur.offsetWidth) / 2); }   /* la línea se abre con la versión actual a la vista */
  if (st.job && st.job.running) watchJob();
}
function planHtml(plan) {
  const e = plan.estimate; const who = e ? `${esc(PROV[e.provider] || e.provider)}${e.model ? ' · ' + esc(e.model) : ''}` : 'ningún pintor listo';
  const price = !e ? '' : (e.free ? '<b>Gratis</b>' : (e.known ? `<b>≈ ${usd(e.total)}</b><span class="av-dim">${e.images} imágenes × ${usd(e.per_image)}</span>` : '<b>Precio no publicado</b><span class="av-dim">el pintor dirá el coste exacto al terminar</span>'));
  return `<div class="av-card"><h3>${icon('coins')} Lo que va a costar</h3><div class="av-price">${price}</div><p class="av-dim" style="margin:6px 0 12px">Pinta: <b style="color:var(--ink)">${who}</b>. <a href="#/pintor" style="color:var(--blue-ink);font-weight:650">Cambiar de pintor</a></p>
      ${(plan.notes || []).length ? note(e ? '' : 'warn', e ? 'info' : 'triangle-alert', plan.notes.map(esc).join('<br>')) + '<div style="height:12px"></div>' : ''}
      <div class="acts" style="display:flex;gap:10px;flex-wrap:wrap"><button class="sk-btn primary" type="button" data-act="run" ${e ? '' : 'disabled'}>${icon('paintbrush')} Pintar ahora${e && e.known && !e.free ? ' · ' + usd(e.total) : ''}</button><button class="sk-btn" type="button" data-act="toggle-edit">${icon('pencil')} ${S.edit ? 'Dejar los prompts como estaban' : 'Editar los prompts a mano'}</button></div></div>
    <div class="av-card"><h3>${icon('scroll-text')} Lo que se le va a pedir, palabra por palabra</h3><p class="av-dim" style="margin-bottom:12px">En amarillo, lo que has escrito tú. ${plan.use_refs && Object.values(plan.refs).some((r) => r.length) ? 'A cada pose se le envían tus tres poses actuales, la suya la primera.' : ''}</p>
      <div class="av-cols">${plan.poses.map((id) => `<div><h4 style="margin:0 0 8px;font-size:14px;font-weight:800">${esc(POSE_NAME[id])}</h4>${S.edit ? `<textarea class="av-in mono" data-prompt="${id}" rows="12">${esc(S.prompts[id] != null ? S.prompts[id] : plan.prompts[id])}</textarea>` : partsHtml(plan.parts[id])}</div>`).join('')}</div></div>`;
}
const PROV = { bytgon_router: 'Bytgon Router', openai: 'OpenAI', gemini: 'Gemini', openrouter: 'OpenRouter', pollinations: 'Pollinations (gratis)', replicate: 'Replicate', fal: 'fal', together: 'Together', stability: 'Stability', huggingface: 'Hugging Face' };
function evArgs() { const y = $('#evYears'), c = $('#evChanges'), r = $('#evRefs'); return withKeys({ years: y ? Number(y.value) || 0 : undefined, changes: c ? c.value : undefined, use_refs: r ? r.checked : true }); }
async function doPlan() { const a = evArgs(); const patch = { next: { ...(a.years != null ? { years: a.years } : {}), ...(a.changes != null ? { changes: a.changes } : {}) } }; if (ST().current) await post({ action: 'profile_save', patch });   /* lo pedido para la próxima queda en la ficha: lo ven también el agente y el chat */
  const r = await post({ action: 'evolve_prepare', ...a }); if (!r.ok) return fail(r); S.plan = r; S.prompts = {}; await reload(); render(); }
async function doRun() { const plan = S.plan; if (!plan) return; const body = { action: 'evolve_run', confirm: true, years: plan.years, changes: plan.changes, use_refs: plan.use_refs, ...withKeys({}) };
  if (S.edit) { const pr = {}; for (const ta of $$('[data-prompt]')) pr[ta.dataset.prompt] = ta.value; body.prompts = pr; }
  const r = await post(body); if (!r.ok) return fail(r); S.plan = null; S.edit = false; await reload(); render(); }
function watchJob() { clearTimeout(S.poll); S.poll = setTimeout(async () => { const s = await get('status'); if (s.ok) { const was = JSON.stringify(ST().job); S.boot.status = s; if (!s.job || !s.job.running) { await reload(); if (s.job && s.job.result) toast('Lista la vista previa.', { kind: 'ok' }); paintNav(); if (S.route === 'evolucion') render(); return; } if (JSON.stringify(s.job) !== was && S.route === 'evolucion') render(); else watchJob(); } else watchJob(); }, 1200); }
async function doRegen(pose) { const plan = await post({ action: 'evolve_prepare', poses: [pose], ...withKeys({}) }); const e = plan.ok ? plan.estimate : null;
  if (!(await confirm({ title: 'Repintar «' + POSE_NAME[pose] + '»', text: 'Se pinta otra vez solo esta pose' + (e && e.known && !e.free ? ' (≈ ' + usd(e.per_image) + ')' : '') + '. La que hay ahora queda en la copia de seguridad.', ok: 'Repintar' }))) return;
  const t = toast('Pintando «' + POSE_NAME[pose] + '»…', { sticky: true }); const r = await post({ action: 'evolve_regen', pose, confirm: true, ...withKeys({}) }); t.close(); if (!r.ok) return fail(r); await reload(); toast('Repintada.', { kind: 'ok' }); render(); }
async function doAdopt() { const keep = $('#evKeep'); const c = ST().candidate; const r = await post({ action: 'evolve_adopt', keep_videos: keep ? keep.checked : true }); if (!r.ok) return fail(r);
  /* el nivel queda «reclamado», como hacía la evolución de antes (contabilidad de niveles; si falla no pasa nada) */
  call('/api/avatar-quest?action=evolve', { method: 'POST', body: JSON.stringify({ reason: (c && c.changes) || 'Evolución', ageDelta: (c && c.years) || undefined }) }).then(() => { S.quest = undefined; }, () => {});
  await reload(); toast('Adoptada: tu avatar es ahora la versión ' + r.current.replace(/^v/, '') + '.', { kind: 'ok', ms: 5000 }); location.hash = '#/'; render(); }
async function doDiscard() { if (!(await confirm({ title: 'Descartar la vista previa', text: 'Tu avatar se queda como está. Lo que haya costado pintarla no se recupera.', ok: 'Descartar', danger: true }))) return; const r = await post({ action: 'evolve_discard' }); if (!r.ok) return fail(r); await reload(); render(); }
async function doBack(version) { if (!(await confirm({ title: 'Volver a la versión ' + version.replace(/^v/, ''), text: 'Pasa a ser tu avatar actual. No se borra ninguna versión: puedes volver a la de ahora cuando quieras.', ok: 'Volver a esta' }))) return; const r = await post({ action: 'set_current', version }); if (!r.ok) return fail(r); await reload(); toast('Hecho.', { kind: 'ok' }); render(); }

/* ── Pintor ── */
async function loadPainter() { const r = await call('/api/admin-avatar?action=options', { method: 'POST', body: JSON.stringify(withKeys({})) }); if (r.ok) S.painter = r; return r; }
function viewPainter() {
  const o = S.painter; if (!o) { $('#avMain').innerHTML = head('Pintor', 'Quién dibuja a tu avatar, con qué calidad y hasta cuánto puede costar cada imagen.') + `<div class="av-load"><span class="sk-spin"></span> Mirando los pintores disponibles…</div>`; loadPainter().then((r) => { if (S.route === 'pintor') { if (r.ok) render(); else $('#avMain').innerHTML = head('Pintor', '') + `<div class="av-card">${note('warn', 'triangle-alert', esc(r.error || 'No se ha podido leer la lista de pintores.'))}</div>`; } }); return; }
  const c = o.config || {}; const io = c.image_options || {}; const models = (o.router && o.router.models) || []; const e = o.estimate; const mode = o.painter || 'chat';
  const opt = (v, l, cur) => `<option value="${esc(v)}"${String(v) === String(cur || '') ? ' selected' : ''}>${esc(l)}</option>`;
  $('#avMain').innerHTML = head('Pintor', 'Quién dibuja a tu avatar, con qué calidad y hasta cuánto puede costar cada imagen.') +
    `<div class="av-card"><h3>${icon('palette')} Quién pinta</h3>${seg('painter', mode, [['manual', 'Yo elijo'], ['chat', 'El del chat'], ['auto', 'Automático']])}
       <p class="av-dim" style="margin:10px 0 0">${mode === 'manual' ? 'Tú eliges el modelo. Se usa siempre ese.' : (mode === 'chat' ? esc((o.chat && o.chat.note) || 'El mismo proveedor con el que hablas, si sabe pintar.') : 'Bytgon elige el mejor pintor que tengas conectado.')}</p>
       ${mode === 'manual' ? `<div class="av-f" style="margin-top:14px"><label for="ptModel">Modelo</label>${models.length ? `<select class="av-in" id="ptModel">${models.map((m) => opt(m.id, (m.name || m.id) + (m.price_hint ? ' — ' + m.price_hint : '') + (m.refs ? '' : ' (sin referencias)'), c.image_model || (c.image_models || {}).bytgon_router)).join('')}</select><div class="help">Modelos de imagen del Bytgon Router. Los que admiten referencias conservan mejor a tu avatar al evolucionar.</div>` : note('warn', 'triangle-alert', `${esc((o.router && o.router.note) || 'El Bytgon Router no está conectado.')} Conéctalo en <a href="/nexus.html" style="color:var(--blue-ink);font-weight:650">Proveedores</a>.`)}</div>` : ''}</div>
     <div class="av-card"><h3>${icon('sliders-horizontal')} Cómo sale</h3><div class="av-row"><div class="av-f"><label for="ptQ">Calidad</label><select class="av-in" id="ptQ">${[['', 'La del modelo'], ['low', 'Baja (más barata)'], ['medium', 'Media'], ['high', 'Alta'], ['max', 'Máxima']].map(([v, l]) => opt(v, l, io.quality)).join('')}</select></div>
       <div class="av-f"><label for="ptR">Tamaño</label><select class="av-in" id="ptR">${[['', 'El del modelo'], ['1K', '1K'], ['2K', '2K'], ['4K', '4K']].map(([v, l]) => opt(v, l, io.resolution)).join('')}</select></div></div>
       <label class="av-switch"><input type="checkbox" id="ptT" ${io.background === 'opaque' ? '' : 'checked'}><span><b>Fondo transparente</b><small>Para que tu avatar se vea recortado sobre cualquier fondo.</small></span></label>
       <label class="av-switch"><input type="checkbox" id="ptRef" ${c.use_reference === false ? '' : 'checked'}><span><b>Partir de mis imágenes actuales al evolucionar</b><small>Se le envían al pintor tus tres poses para que sea el mismo avatar.</small></span></label>
       <div class="av-f" style="margin-top:10px"><label for="ptB">Tope por imagen (en dólares; vacío = sin tope)</label><input class="av-in" id="ptB" type="number" min="0" max="5" step="0.01" inputmode="decimal" value="${c.budget_usd || ''}" placeholder="Por ejemplo 0,25"></div></div>
     <div class="av-card"><h3>${icon('coins')} Con esto, una evolución costaría</h3><div class="av-price">${!e ? '<b>—</b><span class="av-dim">no hay ningún pintor listo</span>' : (e.free ? '<b>Gratis</b>' : (e.known ? `<b>≈ ${usd(e.total)}</b><span class="av-dim">3 imágenes × ${usd(e.per_image)}</span>` : '<b>Precio no publicado</b>'))}</div>${e ? `<p class="av-dim" style="margin-top:6px">Pintaría: <b style="color:var(--ink)">${esc(PROV[e.provider] || e.provider)}${e.model ? ' · ' + esc(e.model) : ''}</b>${e.refs ? '' : ' · este modelo no admite imágenes de referencia'}</p>` : ''}</div>
     <div class="av-save"><span class="grow">Los cambios se aplican al guardar.</span><button class="sk-btn primary" type="button" data-act="painter-save">Guardar</button></div>`;
}
async function savePainter(extra = {}) { const o = S.painter; const mode = extra.painter_mode || (o && o.painter) || 'chat'; const model = $('#ptModel'); const q = $('#ptQ'), r = $('#ptR'), t = $('#ptT'), ref = $('#ptRef'), b = $('#ptB');
  const body = { action: 'config', painter_mode: mode, ...(mode === 'manual' ? { image_provider: 'bytgon_router', provider_chain: ['bytgon_router'], ...(model ? { image_model: model.value, image_models: { bytgon_router: model.value } } : {}) } : { image_provider: 'auto', provider_chain: [] }),
    ...(q ? { image_options: { ...(((o && o.config) || {}).image_options || {}), quality: q.value || undefined, resolution: r.value || undefined, background: t.checked ? 'transparent' : 'opaque', aspect_ratio: '1:1' }, use_reference: ref.checked, budget_usd: b.value === '' ? null : Number(String(b.value).replace(',', '.')) } : {}) };
  const res = await call('/api/avatar-quest?action=config', { method: 'POST', body: JSON.stringify(body) });   /* esta API lee la acción de la dirección */ if (!res.ok && res.http !== 200) return fail(res, 'No se pudo guardar el pintor.'); S.painter = null; S.plan = null; await loadPainter(); if (!extra.quiet) toast('Pintor guardado.', { kind: 'ok', ms: 2200 }); if (S.route === 'pintor') render(); }

/* ── rutas y eventos ── */
function render() {
  const r = (location.hash.replace(/^#\/?/, '').split('/')[0] || '').toLowerCase(); S.route = ROUTES.some((n) => n[0] === r) ? r : '';
  paintNav(); clearTimeout(S.poll);
  if (S.route === 'identidad') viewIdentity(); else if (S.route === 'poses') viewPoses(); else if (S.route === 'evolucion') viewEvolve(); else if (S.route === 'pintor') viewPainter(); else if (S.route === 'curriculum') viewCurriculum(); else if (S.route === 'carta') viewCard(); else viewHome();
  document.title = (S.route ? ROUTES.find((n) => n[0] === S.route)[1] + ' · ' : '') + 'Avatar Lab · Bytgon';
}
function wire() {
  $('#avTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); $('#avTheme').onclick = () => { theme.toggle(); $('#avTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); };
  $('#avMore').innerHTML = icon('ellipsis-vertical'); $('#avMore').onclick = () => menu([{ label: theme.isNight() ? 'Pasar a modo día' : 'Pasar a modo noche', icon: theme.isNight() ? 'sun' : 'moon', run: () => { theme.toggle(); $('#avTheme').innerHTML = icon(theme.isNight() ? 'sun' : 'moon'); } }, { label: 'Pintor: quién dibuja y cuánto puede costar', icon: 'palette', run: () => { location.hash = '#/pintor'; } }, { label: 'Niveles y medallas (laboratorio clásico)', icon: 'trophy', run: () => { location.href = '/avatar-lab-classic.html'; } }, ...(window.BytgonHuevos && window.BytgonHuevos.puedeCambiar && window.BytgonHuevos.puedeCambiar() ? [{ label: 'Cambiar de huevo', icon: 'egg', run: () => { window.BytgonHuevos.cambiar(); } }] : []) /* v260 · assets/avatar/huevos.js */, { sep: true }, { label: 'Inicio de Bytgon', icon: 'home', run: () => { location.href = '/home.html'; } }, { label: 'Ir al chat', icon: 'message-square', run: () => { location.href = '/admin.html?chat=1'; } }], { anchor: $('#avMore'), align: 'end' });
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
  let fitT = 0; window.addEventListener('resize', () => { clearTimeout(fitT); fitT = setTimeout(fitTabs, 120); });
  /* salir de Identidad con la ficha a medio guardar: se pregunta (nunca se pierde lo escrito en silencio) */
  document.addEventListener('click', async (e) => {
    const a = e.target.closest && e.target.closest('a[href]'); if (!a || S.route !== 'identidad' || !S.boot || !$('#avSave') || !Object.keys(formPatch()).length) return;
    const href = a.getAttribute('href') || ''; if (href === '#/identidad' || a.target === '_blank') return;
    e.preventDefault(); e.stopPropagation();
    if (await confirm({ title: 'La ficha tiene cambios sin guardar', text: 'Guárdalos antes de salir, o sigue editando (para tirarlos, usa «Descartar»).', ok: 'Guardar y seguir', cancel: 'Seguir editando' })) { await saveIdentity(); if (!Object.keys(formPatch()).length || S.route !== 'identidad') { if (href.startsWith('#')) location.hash = href; else location.href = href; } }
  }, true);
  const main = $('#avMain');
  main.addEventListener('input', (e) => { if (S.route === 'identidad' && (e.target.closest('[data-k]') || e.target.id === 'f_lock')) dirty(); if (e.target.dataset && e.target.dataset.prompt) S.prompts[e.target.dataset.prompt] = e.target.value; if (S.route === 'carta') cvInput(e); });
  main.addEventListener('change', (e) => { if (S.route === 'identidad' && e.target.id === 'f_lock') dirty(); if (S.route === 'carta') cvChange(e); });
  main.addEventListener('click', async (e) => {
    if (e.target.closest('[data-cv]')) { await cvClick(e); return; }   /* v221 · Currículum y Carta */
    const sg = e.target.closest('.av-seg button'); if (sg) { const name = sg.parentNode.dataset.seg, v = sg.dataset.v;
      if (await cvSeg(name, v)) return;
      if (name === 'pose') { S.pose = v; render(); }
      else if (name === 'display') { const r = await post({ action: 'display', display: v }); if (!r.ok) return fail(r); S.boot.view = r.view; render(); }
      else if (name.startsWith('show:')) { const r = await post({ action: 'display', show: { [name.slice(5)]: v } }); if (!r.ok) return fail(r); S.boot.view = r.view; render(); }
      else if (name === 'painter') { await savePainter({ painter_mode: v, quiet: true }); }
      return; }
    const act = e.target.closest('[data-act]'); if (act) { const a = act.dataset.act;
      if (a === 'confirm') { const r = await post({ action: 'profile_save', patch: { confirmed: true } }); if (!r.ok) return fail(r); await reload(); toast('Anotado: así es tu avatar.', { kind: 'ok' }); render(); }
      else if (a === 'save') await saveIdentity(); else if (a === 'revert') render(); else if (a === 'preview') await previewPrompt();
      else if (a === 'undo') { const r = await post({ action: 'profile_undo' }); if (!r.ok) return fail(r); await reload(); toast('Deshecho: ' + (FIELD_NAME[r.field] || r.field) + '.', { kind: 'ok' }); render(); }
      else if (a === 'plan') await doPlan(); else if (a === 'run') await doRun(); else if (a === 'toggle-edit') { S.edit = !S.edit; if (!S.edit) S.prompts = {}; render(); }
      else if (a === 'adopt') await doAdopt(); else if (a === 'discard') await doDiscard(); else if (a === 'painter-save') await savePainter();
      return; }
    const pr = e.target.closest('[data-prop]'); if (pr) { const r = await post({ action: 'proposal', id: pr.dataset.prop, accept: pr.dataset.ok === '1' }); if (!r.ok) return fail(r); await reload(); toast(r.applied ? 'Aceptada.' : 'Descartada.', { kind: 'ok', ms: 1800 }); render(); return; }
    const up = e.target.closest('[data-up]'); if (up) { pickFile(up.dataset.pose, up.dataset.up); return; }
    const rm = e.target.closest('[data-rm]'); if (rm) { if (!(await confirm({ title: 'Quitar el vídeo de «' + POSE_NAME[rm.dataset.rm] + '»', text: 'Se queda la imagen. El vídeo va a la copia de seguridad.', ok: 'Quitar' }))) return; const r = await post({ action: 'pose_video_remove', pose: rm.dataset.rm }); if (!r.ok) return fail(r); S.boot.view = r.view; render(); return; }
    const ask = e.target.closest('[data-ask]'); if (ask) { askAgent(ask.dataset.ask); return; }
    const rg = e.target.closest('[data-regen]'); if (rg) { await doRegen(rg.dataset.regen); return; }
    const bk = e.target.closest('[data-back]'); if (bk) { await doBack(bk.dataset.back); return; }
  });
  /* arrastrar un archivo sobre una pose */
  main.addEventListener('dragover', (e) => { const c = e.target.closest('[data-pose-card]'); if (!c) return; e.preventDefault(); c.classList.add('drop'); });
  main.addEventListener('dragleave', (e) => { const c = e.target.closest('[data-pose-card]'); if (c && !c.contains(e.relatedTarget)) c.classList.remove('drop'); });
  main.addEventListener('drop', (e) => { const c = e.target.closest('[data-pose-card]'); if (!c) return; e.preventDefault(); c.classList.remove('drop'); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) uploadTo(c.dataset.poseCard, 'auto', f); });
  window.addEventListener('beforeunload', (e) => { if (S.route === 'identidad' && S.boot && Object.keys(formPatch()).length) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.boot && (S.route === 'evolucion' || S.route === '')) reload().then((b) => { if (b.ok && !(S.route === 'evolucion' && S.plan)) render(); }); });
}

window.AvatarLabBoot = async function ({ token }) {
  S.token = token; initCv({ S, $, $$, call, head, note, seg, usd, withKeys }); wire();
  const b = await reload();
  if (b.http === 401) { location.replace('/admin.html?chat=1'); return; }
  if (b.http === 404) { $('#avMain').innerHTML = `<div class="av-load" style="flex-direction:column"><b>Tu Bytgon aún no tiene el Avatar Lab nuevo.</b><a class="sk-btn" href="/avatar-lab-classic.html">Abrir el de siempre</a></div>`; return; }
  if (!b.ok) { $('#avMain').innerHTML = `<div class="av-load">${esc(b.error || 'No se ha podido abrir.')}</div>`; return; }
  document.body.classList.add('ready'); render();
};
