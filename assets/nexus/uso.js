// assets/nexus/uso.js — Bytgon Nexus · Proveedores 2 (v207) · vistas «Uso» (gasto y consumo, del libro del servidor) y «Salud»
// (¿responde cada proveedor?, últimos errores, equipos del enjambre, versión cargada). Las cifras salen de data/ai-usage/ del
// servidor: «exacto» = coste informado por el proveedor o el router; «estimado» = tokens × precio del catálogo; lo que sale de tu
// plan de ChatGPT va a 0 $ porque no gasta saldo de API.
import { $, $$, el, esc, icon, toast, confirm, download } from '/assets/studio-kit/kit.js?v=2550';
import { app, on, load, refresh, go, render, brand, prov, provLabel, connected, money, tok, dur, ago, when, plural, chip, empty, skeleton, ext, statusOf, store } from './core.js?v=2550';

const KIND_L = { chat: 'Chat y agentes', image: 'Imágenes', video: 'Vídeo', '3d': '3D', music: 'Música', tts: 'Voz', stt: 'Transcripción', utility: 'Utilidades', vision: 'Visión', embedding: 'Embeddings', moderation: 'Moderación', other: 'Otros' };
const PALETTE = ['#3b6df0', '#12a37f', '#d97757', '#f59e0b', '#7a4fd6', '#22b8cd', '#e0457b', '#64748b', '#84cc16', '#f97316'];
const colorOf = (id, i) => { const B = window.BytgonBrands; const b = B && B.of(id); const c = b && b.color; return c && !/^#0{3,6}$|^#(24292f|111827|16191e)$/i.test(c) ? c : PALETTE[i % PALETTE.length]; };
const U = () => app.usage;
async function loadUsage(force = false) {
  const u = U(); if (u.loading) return; if (!force && u.stats && u.stats.days === u.days && Date.now() - u.at < 45000) return;
  u.loading = true; const [s, p] = await Promise.all([app.call('/api/admin-providers?action=usage_stats&days=' + u.days), app.api('plan_usage&days=' + u.days)]); u.loading = false;
  if (s.ok) { u.stats = s; u.at = Date.now(); u.error = null; } else u.error = s.error || 'No se pudo leer el libro de uso';
  if (p.ok) u.plan = p;
  if (app.view === 'uso') render();
}
const table = (heads, rows, numFrom = 1) => rows.length ? `<div class="pv-tablewrap"><table class="pv-table"><thead><tr>${heads.map((h, i) => `<th class="${i >= numFrom ? 'num' : ''}">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td class="${i >= numFrom ? 'num' : 'w'}">${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '';

export function viewUso() {
  const u = U(); const st = u.stats && u.stats.days === u.days ? u.stats : null; const pl = u.plan && u.plan.days === u.days ? u.plan : null;
  const head = `<div class="pv-h"><h1>Uso</h1><span class="sub">Lo que ha consumido tu Bytgon, según el libro de tu servidor</span><span class="grow"></span>
    <div class="pv-seg">${[7, 30, 90].map((d) => `<button type="button" class="${u.days === d ? 'on' : ''}" data-act="us-days" data-d="${d}">${d} días</button>`).join('')}</div>
    <button class="sk-btn sm" data-act="us-reload" data-tip="Volver a leer el libro">${icon('refresh-cw')}</button><button class="sk-btn sm" data-act="us-csv" data-tip="Descargar las llamadas del periodo">${icon('file-spreadsheet')}CSV</button></div>`;
  if (!st) return head + (u.error ? `<div class="pv-banner bad">${icon('circle-alert')}<div class="grow">${esc(u.error)}</div></div>` : skeleton(4));
  const T = st.totals; const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);
  const provs = st.providers || []; const maxP = Math.max(1e-9, ...provs.map((p) => p.cost)); const maxC = Math.max(1, ...provs.map((p) => p.calls));
  const cards = `<div class="pv-stats">
    <div class="pv-stat"><div class="k">${icon('coins')}Gasto de API · ${u.days} días</div><div class="v">${money(T.cost)}</div><div class="s">${money(T.cost_exact)} exacto · ${money(T.cost_est)} estimado</div></div>
    <div class="pv-stat"><div class="k">${icon('activity')}Llamadas</div><div class="v">${T.calls}</div><div class="s">${T.errors ? plural(T.errors, 'con error', 'con error') : 'sin errores'} · ${pct(T.exact_calls, T.calls)} % con coste exacto</div></div>
    <div class="pv-stat"><div class="k">${icon('letter-text')}Tokens</div><div class="v">${tok(T.in + T.out)}</div><div class="s">${tok(T.in)} de entrada · ${tok(T.out)} de salida</div></div>
    <div class="pv-stat"><div class="k">${icon('timer')}Latencia media</div><div class="v">${dur(T.calls ? T.ms / T.calls : null)}</div><div class="s">por llamada</div></div>
  </div>`;
  const planBox = pl && (pl.calls || pl.errors) ? `<div class="pv-sec"><h2>${brand('openai', 15)} Con tu plan de ChatGPT</h2><div class="pv-stats" style="margin-bottom:8px">
      <div class="pv-stat"><div class="k">Llamadas sin saldo de API</div><div class="v">${pl.calls}</div><div class="s">${pl.limits ? plural(pl.limits, 'aviso de límite', 'avisos de límite') : 'sin avisos de límite'}${pl.errors - pl.limits > 0 ? ' · ' + plural(pl.errors - pl.limits, 'otro error', 'otros errores') : ''}</div></div>
      <div class="pv-stat"><div class="k">Tokens</div><div class="v">${tok(pl.in + pl.out)}</div><div class="s">${tok(pl.in)} entrada (${pct(pl.cache_read, pl.in)} % de caché) · ${tok(pl.out)} salida</div></div>
      ${pl.api_equivalent ? `<div class="pv-stat"><div class="k">Por API habría costado</div><div class="v">${money(pl.api_equivalent.usd)}</div><div class="s">estimado con ${pl.api_equivalent.calls_priced} de ${pl.api_equivalent.calls_total} llamadas</div></div>` : `<div class="pv-stat"><div class="k">Coste</div><div class="v">0 $</div><div class="s">incluido en tu plan</div></div>`}
    </div><p class="pv-small pv-muted" style="margin:0">El uso real frente a los límites de tu plan solo lo conoce OpenAI: ${ext(pl.usage_url, 'ver y gestionar mi uso en ChatGPT')}.${pl.api_equivalent ? ' La comparación con la API usa el precio público de esos mismos modelos; es orientativa.' : ''}</p></div>` : '';
  const charts = `<div class="pv-two pv-sec"><div class="pv-chartbox"><h3>Gasto diario por proveedor</h3><canvas id="pvChartDay" height="190" role="img" aria-label="Gasto diario de los últimos ${u.days} días, apilado por proveedor"></canvas><div class="pv-legend" id="pvLegDay"></div></div>
    <div class="pv-chartbox"><h3>Reparto por proveedor</h3>${provs.length ? provs.slice(0, 8).map((p, i) => `<div class="pv-row pv-small" style="margin:7px 0 2px">${brand(p.key, 16)}<span class="grow pv-ell">${esc(provLabel(p.key))}</span><span class="pv-muted">${p.calls} llam.</span><b style="min-width:64px;text-align:right">${money(p.cost)}</b></div><div style="height:6px;border-radius:99px;background:var(--soft);overflow:hidden"><i style="display:block;height:100%;width:${Math.max(2, Math.round((T.cost > 0 ? p.cost / maxP : p.calls / maxC) * 100))}%;background:${colorOf(p.key, i)};border-radius:99px"></i></div>`).join('') : '<p class="pv-muted pv-small">Sin llamadas en este periodo.</p>'}</div></div>`;
  const kinds = table(['Tipo', 'Llamadas', 'Coste', 'Exacto', 'Latencia'], (st.kinds || []).map((k) => [esc(KIND_L[k.key] || k.key), k.calls, money(k.cost), money(k.cost_exact), dur(k.avg_ms)]));
  const tprov = table(['Proveedor', 'Llamadas', 'Coste', 'Errores', 'Latencia'], provs.map((p) => [`${brand(p.key, 15)} ${esc(provLabel(p.key))}`, p.calls, money(p.cost), p.errors || 0, dur(p.avg_ms)]));
  const tmod = table(['Proveedor · modelo', 'Llamadas', 'Tokens', 'Coste', 'Latencia'], (st.models || []).slice(0, 40).map((m) => [esc(m.key), m.calls, tok(m.in) + ' / ' + tok(m.out), money(m.cost), dur(m.avg_ms)]));
  const tpur = table(['Para qué', 'Llamadas', 'Coste'], (st.purposes || []).slice(0, 20).map((x) => [esc(x.key), x.calls, money(x.cost)]));
  const tconv = table(['Conversación', 'Llamadas', 'Coste'], (st.conversations || []).slice(0, 12).map((c) => [`<span class="pv-mono" title="${esc(c.key)}">${esc(String(c.key).slice(0, 28))}</span>`, c.calls, money(c.cost)]));
  const rec = (st.recent || []).slice(0, 80);
  const trec = rec.length ? `<div class="pv-tablewrap"><table class="pv-table"><thead><tr><th>Cuándo</th><th>Proveedor · modelo</th><th>Para qué</th><th class="num">Tokens</th><th class="num">Coste</th><th></th></tr></thead><tbody>${rec.map((e) => `<tr><td class="pv-muted" style="white-space:nowrap">${esc(when(e.ts))}</td><td class="w">${brand(e.provider, 14)} ${esc(provLabel(e.provider))} · <b>${esc(e.model || '—')}</b>${e.label ? ` <span class="pv-dim">· ${esc(e.label)}</span>` : ''}</td><td class="w pv-muted">${esc(e.purpose || '')}</td><td class="num">${tok((e.in || 0) + (e.out || 0))}</td><td class="num">${money(e.cost)}</td><td style="white-space:nowrap">${e.ok === false ? `<span class="pv-chip bad" title="${esc(e.err || '')}">error</span>` : (e.meta && e.meta.plan) || e.provider === 'chatgpt_plan' ? chip('tu plan', 'blue') : e.exact ? chip('exacto', 'ok') : e.unknown ? chip('sin precio', 'warn') : chip('estimado')}</td></tr>`).join('')}</tbody></table></div>` : '';
  return head + cards + planBox + charts + `
    <div class="pv-two pv-sec"><div><h2 class="pv-xs pv-muted" style="text-transform:uppercase;letter-spacing:.07em;margin:0 0 6px">Por tipo</h2>${kinds || empty('chart-column', 'Sin datos')}</div><div><h2 class="pv-xs pv-muted" style="text-transform:uppercase;letter-spacing:.07em;margin:0 0 6px">Por proveedor</h2>${tprov || empty('chart-column', 'Sin datos')}</div></div>
    ${tmod ? `<div class="pv-sec"><h2>Por modelo</h2>${tmod}</div>` : ''}
    ${tpur || tconv ? `<div class="pv-two pv-sec"><div><h2 class="pv-xs pv-muted" style="text-transform:uppercase;letter-spacing:.07em;margin:0 0 6px">Por propósito</h2>${tpur}</div><div><h2 class="pv-xs pv-muted" style="text-transform:uppercase;letter-spacing:.07em;margin:0 0 6px">Conversaciones que más gastan</h2>${tconv || '<p class="pv-muted pv-small">—</p>'}</div></div>` : ''}
    ${trec ? `<div class="pv-sec"><h2>Últimas llamadas <span class="c">${rec.length} de ${st.count}</span></h2>${trec}</div>` : empty('receipt-text', 'Todavía no hay llamadas en este periodo.')}`;
}
export function afterUso() {
  const u = U(); if (!u.stats || u.stats.days !== u.days) return loadUsage();
  const cv = $('#pvChartDay'); if (cv) requestAnimationFrame(() => drawDaily(cv, $('#pvLegDay'), u.stats.series || []));
}
function drawDaily(cv, legend, series) {
  const dpr = Math.min(2, window.devicePixelRatio || 1); const W = cv.clientWidth || 600, H = 190; cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const cs = getComputedStyle(document.documentElement); const muted = cs.getPropertyValue('--muted').trim() || '#888', grid = cs.getPropertyValue('--grid').trim() || 'rgba(0,0,0,.08)';
  const keys = [...new Set(series.flatMap((d) => Object.keys(d.by_provider || {})))].sort((a, b) => series.reduce((s, d) => s + ((d.by_provider || {})[b] || 0) - ((d.by_provider || {})[a] || 0), 0));
  const useCost = series.some((d) => d.cost > 0); const val = (d, k) => (useCost ? (d.by_provider || {})[k] || 0 : 0); const total = (d) => (useCost ? d.cost : d.calls);
  const max = Math.max(1e-9, ...series.map(total)); const L = 38, R = 6, T = 8, B = 20; const iw = W - L - R, ih = H - T - B; const n = series.length; const bw = Math.max(2, Math.min(26, (iw / n) * 0.72));
  g.font = '10.5px system-ui'; g.fillStyle = muted; g.strokeStyle = grid; g.lineWidth = 1;
  for (let i = 0; i <= 3; i++) { const y = T + ih - (ih * i) / 3; g.beginPath(); g.moveTo(L, y + .5); g.lineTo(W - R, y + .5); g.stroke(); const v = (max * i) / 3; g.textAlign = 'right'; g.fillText(useCost ? (v < 1 ? v.toFixed(2) : v.toFixed(v < 10 ? 1 : 0)) + ' $' : String(Math.round(v)), L - 5, y + 3); }
  series.forEach((d, i) => { const x = L + (iw * (i + .5)) / n - bw / 2; let y = T + ih;
    if (useCost) keys.forEach((k, ki) => { const h = (val(d, k) / max) * ih; if (h <= 0) return; g.fillStyle = colorOf(k, ki); y -= h; g.fillRect(x, y, bw, Math.max(1, h)); });
    else { const h = (d.calls / max) * ih; g.fillStyle = PALETTE[0]; g.fillRect(x, y - h, bw, Math.max(d.calls ? 1 : 0, h)); }
    const step = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(iw / 46)))); if ((n - 1 - i) % step === 0) { g.fillStyle = muted; g.textAlign = 'center'; g.fillText(d.day.slice(8) + '/' + d.day.slice(5, 7), L + (iw * (i + .5)) / n, H - 6); } });
  if (legend) legend.innerHTML = useCost ? keys.slice(0, 8).map((k, i) => `<span><i style="background:${colorOf(k, i)}"></i>${esc(provLabel(k))}</span>`).join('') : `<span><i style="background:${PALETTE[0]}"></i>Llamadas por día (sin coste de API en el periodo)</span>`;
}

/* ───────── Salud ───────── */
export async function runHealth(deep) {
  if (app.health.running) return;
  if (deep && !await confirm({ title: 'Comprobar con prueba de respuesta', text: 'Además de validar cada credencial, se hace una pregunta de una palabra al modelo por defecto de cada proveedor conectado.', detail: 'Gasta unos pocos tokens en cada proveedor de pago y una petición mínima de tu plan de ChatGPT si está conectado.', ok: 'Comprobar' })) return;
  app.health.running = true; render();
  const r = await app.api('health_run', { deep: !!deep });
  app.health.running = false;
  if (!r.ok) toast(r.error || 'No se pudo comprobar', { kind: 'bad' });
  else { const h = r.health; toast(h.failed ? `${plural(h.failed, 'proveedor no responde', 'proveedores no responden')} de ${h.ok + h.failed}` : `Todo responde (${plural(h.ok, 'proveedor', 'proveedores')}, ${dur(h.ms)})`, { kind: h.failed ? 'warn' : 'ok', ms: 5000 }); }
  await load({ quiet: true }); render();
}
export function viewSalud() {
  const d = app.data; const on = connected(); const h = d.health; const u = d.usage.by_provider;
  const row = (p) => { const hh = p.health; const s = statusOf(p); const us = u[p.id];
    const msg = hh && hh.ok === false ? esc(hh.error || 'sin respuesta') : hh && hh.reply ? (hh.reply.ok ? `Responde a una pregunta en ${dur(hh.reply.ms)} con ${esc(hh.reply.model)}` : `La credencial vale, pero la pregunta de prueba falló: ${esc(hh.reply.error || '')}`) : us && us.last_error ? `Último error en el uso real (${esc(ago(us.last_error_ts))}): ${esc(us.last_error)}` : hh ? 'Credencial válida' + (hh.note ? ' · ' + esc(hh.note) : '') : 'Sin comprobar todavía';
    return `<div class="pv-health"><span class="pv-dot ${s.kind}"></span><div class="nm">${brand(p.id, 20)}<b>${esc(p.label)}</b></div><div class="num">${hh && hh.ok ? dur(hh.ms) : '—'}</div><div class="num mods pv-muted">${hh && hh.models != null ? plural(hh.models, 'modelo', 'modelos') : ''}</div><div class="msg" ${hh && hh.ok === false ? 'style="color:var(--bad-ink)"' : ''}>${msg}${hh ? ` <span class="pv-dim">· ${esc(ago(hh.at))}</span>` : ''}${us ? ` <span class="pv-dim">· ${us.calls} llamadas en 30 días${us.errors ? ', ' + us.errors + ' con error' : ''}</span>` : ''}</div></div>`; };
  const G = app.grid;
  return `
    <div class="pv-h"><h1>Salud</h1><span class="sub">${h ? 'Última comprobación ' + esc(ago(h.at)) + (h.deep ? ' (con prueba de respuesta)' : '') : 'Todavía no se ha comprobado'}</span><span class="grow"></span>
      <button class="sk-btn sm primary" data-act="health-run" ${app.health.running ? 'disabled' : ''}>${icon(app.health.running ? 'loader-circle' : 'activity')}${app.health.running ? 'Comprobando…' : 'Comprobar todo'}</button>
      <button class="sk-btn sm" data-act="health-deep" ${app.health.running ? 'disabled' : ''} data-tip="Además hace una pregunta mínima a cada uno: gasta unos tokens">${icon('flask-conical')}Con prueba de respuesta</button></div>
    ${!d.agent_build ? `<div class="pv-banner">${icon('triangle-alert')}<div class="grow"><b>El agente aún no lleva los cambios de esta versión.</b> Reinicia el servicio de Bytgon para que el chat y las tareas usen el plan de ChatGPT, el respaldo y las correcciones.</div></div>` : ''}
    <div class="pv-sec"><h2>Proveedores conectados <span class="c">${on.length}</span></h2>${on.length ? on.map(row).join('') : empty('plug', 'No hay proveedores conectados que comprobar.', `<div style="margin-top:10px"><button class="sk-btn sm blue" data-go="cuentas">Conectar una cuenta</button></div>`)}
      <p class="pv-xs pv-dim" style="margin-top:8px">«Comprobar todo» pide a cada proveedor su lista de modelos con tu credencial: valida la key o la sesión y mide la latencia sin generar nada, así que no gasta.</p></div>
    <div class="pv-sec"><h2>${icon('waypoints')} Equipos del enjambre</h2><div id="pvGrid">${G ? gridHtml(G) : skeleton(1)}</div></div>
    <div class="pv-sec"><h2>Versión cargada</h2><div class="pv-card"><dl class="pv-kv"><dt>Panel de proveedores</dt><dd>${esc(app.build)}</dd><dt>API del servidor</dt><dd>${esc(d.build || '—')}</dd><dt>Agente</dt><dd>${d.agent_build ? esc(d.agent_build) : 'anterior a la 207 (falta reiniciar)'}</dd><dt>Orden de preferencia en «automático»</dt><dd class="pv-small">${esc((d.priority || []).filter((id) => prov(id)).map((id) => provLabel(id)).slice(0, 8).join(' → '))}…</dd></dl></div></div>`;
}
function gridHtml(g) {
  if (!g || g.error) return `<p class="pv-muted pv-small">El enjambre no responde: ${esc((g && g.error) || 'sin datos')}</p>`;
  const t = g.totals || {}, nodes = g.nodes || [];
  return `<div class="pv-stats" style="margin-bottom:8px"><div class="pv-stat"><div class="k">Memoria sumada</div><div class="v">${t.ramGB || 0} GB</div><div class="s">para repartir trabajos entre tus equipos</div></div><div class="pv-stat"><div class="k">Techo de un equipo</div><div class="v">${t.maxSingleRamGB || 0} GB</div><div class="s">un modelo local corre entero en uno</div></div><div class="pv-stat"><div class="k">Compartiendo</div><div class="v">${g.workers || 0}</div><div class="s">${t.busyLLMNodes ? t.busyLLMNodes + ' generando ahora' : 'ninguno generando'}</div></div></div>
    ${nodes.length ? `<div class="pv-tablewrap"><table class="pv-table"><thead><tr><th>Equipo</th><th>Motor</th><th class="num">Memoria</th><th>Estado</th></tr></thead><tbody>${nodes.map((n) => `<tr><td class="w">${icon(n.kind === 'movil' ? 'smartphone' : n.kind === 'vps' ? 'server' : 'laptop')} ${esc(n.name || n.wid)}</td><td class="w">${esc(n.backend || '—')}${n.gpu ? ' · ' + esc(n.gpu) : ''}</td><td class="num">${n.ramGB || '—'} GB</td><td>${n.busyLLM ? chip('generando', 'blue') : n.sharing ? chip('compartiendo', 'ok') : chip('presente')}</td></tr>`).join('')}</tbody></table></div>` : '<p class="pv-muted pv-small">Sin equipos conectados ahora. Los modelos locales y el reparto entre tus dispositivos se gestionan en «Modelos locales» del panel.</p>'}`;
}
export function afterSalud() { if (app.grid === null || (app.grid && Date.now() - (app.grid._at || 0) > 20000)) app.call('/api/grid?action=grid_status').then((g) => { app.grid = g && typeof g === 'object' ? Object.assign(g, { _at: Date.now() }) : { error: 'sin datos', _at: Date.now() }; const b = $('#pvGrid'); if (b) b.innerHTML = gridHtml(app.grid); }); }

on('us-days', (b) => { U().days = Number(b.dataset.d) || 30; store.set('pv_usage_days', U().days); render(); loadUsage(true); });
on('us-reload', () => loadUsage(true));
on('us-csv', async () => { const r = await app.call('/api/admin-providers?action=usage_recent&days=' + U().days + '&limit=2000'); const evs = (r && r.events) || []; if (!evs.length) return toast('No hay llamadas en este periodo.', { kind: 'info' });
  const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const csv = 'fecha,tipo,proveedor,modelo,proposito,tokens_entrada,tokens_salida,coste_usd,exacto,plan,ms,ok,conversacion,id_peticion\n' + evs.map((e) => [new Date(e.ts).toISOString(), e.kind || '', e.provider || '', q(e.model), q(e.purpose), e.in || 0, e.out || 0, e.cost || 0, e.exact ? 1 : 0, (e.meta && e.meta.plan) || '', e.ms || 0, e.ok === false ? 0 : 1, q(e.conv), q(e.request_id)].join(',')).join('\n');
  download(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `bytgon-uso-ia-${U().days}d.csv`); });
on('health-deep', () => runHealth(true));
